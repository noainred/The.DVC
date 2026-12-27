// 앞 판(3.123 까지)이 만든 회차 — 대상의 굳은 재료(ref)에 겹침 표지(sameIp)와 등록 SSH 포트(sshPort) 칸이 없다. 칸이 없는 것을 ‘겹치지 않는다’ 로 읽던 판은 준비해 둔 회차를 업그레이드 뒤에 시작하거나 재검증하면
//   복제본의 새 비밀번호로 운영 서버의 저장 값을 덮었다(실제 3.123 코드로 재현). 회차를 처음 만질 때 지금 목록으로 다시 계산해 채우고, 계산할 수 없는 동안은 모름(‘?’)으로 보고 막는다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, vm, ready, go, again, raw, box, stateOf, unsaved, BM, SHARED, T, R, U, O, db } = K;
const DC = await import('../src/datacenter/store.js'); const OR = await import('../src/pwrotate/oldRefs.js'); const { store } = await import('../src/store.js');
// vcA · vcC = 중앙이 실행(한국) · vcB = 법인 엣지가 실행(폴란드)
fs.writeFileSync(path.join(K.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: 'a' }, { id: 'vcC', name: 'KR-PUS', host: 'c' }, { id: 'vcB', name: 'PL-WAW', host: 'b', collectMode: 'site', remoteAgent: 'edge-a' }] }));
for (const id of ['kr', 'pl']) DC.addDatacenter({ id, name: id }); for (const [vc, dc] of [['vcA', 'kr'], ['vcC', 'kr'], ['vcB', 'pl']]) DC.setVcenterDatacenter(vc, dc); const { config } = await import('../src/config.js'); config.dataSource = 'live';
/** 지금의 인벤토리 — st = vCenter 마다의 수집 상태(기본은 모두 정상) */
const inv = (vms, st = {}) => { store.snapshot = { ...store.get(), source: 'live', vcenters: ['vcA', 'vcC', 'vcB'].map((id) => ({ id, name: id, status: 'connected', ...(st[id] || {}) })).filter((v) => v.status), vms }; OR._resetOldRefsForTest(); };
const rowsOf = async (...names) => (await T.loadTargets('os')).rows.filter((r) => names.includes(r.name));
/** 앞 판이 만든 회차로 되돌린다 */
const legacy = (op) => { db.run("UPDATE op_targets SET ref = json_remove(ref, '$.sameIp', '$.sshPort') WHERE op_id = ?", op.id); OR._resetOldRefsForTest(); }; const refOf = (op, key) => JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', op.id, key).ref);
const mon = (n, over) => add(n, { username: 'monitor', password: SHARED, ...over }); const k = (n, vc = 'vcA') => `vm:${vc}:vm-${n}`;

test('칸 없음과 빈 값을 가른다 — VM 대상에 칸이 없으면 모름이고, 겹치지 않는다는 답은 빈 글자다. 통로가 VM 이 아니면 그대로다', () => {
  assert.deepEqual([K.SE.sameIpOf('vm:a:1', {}), K.SE.sameIpOf('vm:a:1', { sameIp: '' }), K.SE.sameIpOf('vm:a:1', { sameIp: 'vc' }), K.SE.sameIpOf('bm:1', {})], ['?', '', 'vc', undefined]);
  const t = (ref) => ({ key: 'vm:a:1', channel: 'guest', exec: 'local', ref: JSON.stringify(ref) }); assert.equal(U.lightRow(t({ host: 'h' })).sameIp, '?'); assert.equal(U.lightRow(t({ host: 'h', sameIp: '' })).sameIp, '');
});

test('앞 판이 준비만 해 둔 회차를 시작한다 — 복제본의 새 비밀번호로 운영 서버의 저장 값을 덮지 않고, 채운 표지는 파일에 남는다', async () => {
  const prod = mon(1); inv([vm(1), vm(101, '10.8.0.1')]); const op = await ready('준비만', await rowsOf('vm101')); legacy(op); assert.equal(refOf(op, k(101)).sameIp, undefined, '전제');
  await go(op); assert.equal(stateOf(op, k(101)), 'changed'); assert.equal(raw(prod).password, SHARED); assert.equal((await unsaved(op)).hold, 1); assert.equal(refOf(op, k(101)).sameIp, 'vc');
});

test('앞 판이 바꾼 뒤의 재검증 — 운영 서버의 저장 값을 덮지 않는다(예전에는 업그레이드 뒤 첫 재검증이 덮었다)', async () => {
  const prod = mon(2); inv([vm(2), vm(102, '10.8.0.2')]); const op = await ready('이미 바꿈', await rowsOf('vm102')); await go(op); legacy(op); db.run("UPDATE ledger SET seen = NULL WHERE key = ?", k(102));   // 저장했는지 모르는 옛 기록(칸이 없던 판)
  await again(op); assert.equal(raw(prod).password, SHARED); assert.equal((await unsaved(op)).hold, 1);
  legacy(op); assert.equal((await unsaved(op)).hold, 1); assert.equal(refOf(op, k(102)).sameIp, 'vc', '실행하지 않고 화면만 열어도 채운다');
});

test('겹치지 않는 평범한 VM 은 막지 않는다 — 앞 판의 회차여도 새 비밀번호를 적는다(자기 비밀번호 · 공통 계정의 줄 · 법인을 모르는 항목)', async () => {
  const own = mon(3); const ref = byRef(4, acct()); const none = mon(5, { vcenterId: '' }); inv([vm(3), vm(4), vm(5)]); const op = await ready('평범', await rowsOf('vm3', 'vm4', 'vm5')); legacy(op); await go(op);
  assert.deepEqual([raw(own).password, raw(ref).split?.password, raw(none).password], ['10.8.0.3', '10.8.0.4', '10.8.0.5'].map((h) => box.get(h))); assert.equal(refOf(op, k(3)).sameIp, ''); assert.deepEqual((await unsaved(op)).lines, []);
});

test('계산할 수 없는 동안은 모름으로 두고 막는다 — 재시작 직후(인벤토리가 비었거나 다른 vCenter 가 아직) · 끊김 · 점검 · 오래된 값 · 목록에 없는 VM. 파일에는 적지 않고, 나아지면 채운다', async () => {
  const prod = mon(6); inv([vm(6), vm(106, '10.8.0.6')]); const op = await ready('모르는 동안', await rowsOf('vm106')); await go(op); const back = () => { assert.equal(BM.saveBmServer({ ...raw(prod), password: SHARED }).ok, true); db.run('UPDATE ledger SET seen = ? WHERE key = ?', `${op.id}|zzz`, k(106)); };   // 적지 못한 채 남은 서버처럼
  const all = [vm(6), vm(106, '10.8.0.6')]; const alone = [vm(106, '10.8.0.6')];
  for (const [why, vms, st] of [['빈 스냅숏', [], { vcA: { status: '' }, vcC: { status: '' }, vcB: { status: '' } }], ['아직 수집 전', [], { vcA: { status: 'pending' } }], ['끊김', all, { vcA: { status: 'unreachable', stale: true } }], ['점검', all, { vcA: { status: 'maintenance' } }], ['오래된 값', all, { vcA: { stale: true } }], ['목록에 없음', [vm(6)], {}], ['같은 곳에서 도는 다른 vCenter 가 아직', alone, { vcC: { status: 'pending' } }]]) {
    legacy(op); back(); inv(vms, st); await again(op); assert.equal(raw(prod).password, SHARED, why); assert.equal(refOf(op, k(106)).sameIp, undefined, `${why} — 적지 않는다`); assert.equal((await unsaved(op)).hold, 1, `${why} — 말은 한다`);
  }
  // 해 봤는데 닿지 않는 vCenter 는 기다리지 않는다(그 VM 의 저장까지 막지 않는다)
  for (const status of ['unreachable', 'maintenance', 'disabled']) { legacy(op); inv(alone, { vcC: { status } }); await U.unsavedOf(await O.opRow(op.id)); assert.equal(refOf(op, k(106)).sameIp, '', status); }
  // 다른 곳(엣지)에서 도는 vCenter 가 아직인 것은 이 VM 과 상관없다 · 오래 기다려도 오지 않는 vCenter 때문에 영영 막지 않는다
  legacy(op); inv(alone, { vcB: { status: 'pending' } }); await U.unsavedOf(await O.opRow(op.id)); assert.equal(refOf(op, k(106)).sameIp, '');
  legacy(op); inv(alone, { vcC: { status: 'pending' } }); const up = process.uptime; process.uptime = () => 3_600; try { await U.unsavedOf(await O.opRow(op.id)); } finally { process.uptime = up; } assert.equal(refOf(op, k(106)).sameIp, '');
  legacy(op); inv(all); await again(op); assert.equal(refOf(op, k(106)).sameIp, 'vc'); assert.equal(raw(prod).password, SHARED);
  // 화면이 방금 물어 못 채운 뒤라도, 사람이 재검증을 누르면 지금 목록으로 바로 채운다(다시 보는 사이를 기다리지 않는다)
  legacy(op); inv(all, { vcA: { status: 'pending' } }); await U.unsavedOf(await O.opRow(op.id)); store.snapshot = { ...store.snapshot, vcenters: store.snapshot.vcenters.map((x) => ({ ...x, status: 'connected' })) }; await again(op); assert.equal(refOf(op, k(106)).sameIp, 'vc');
});

test('그 회차가 로그인한 주소로 본다 — 그 사이 VM 의 주소가 바뀌고 다른 VM 이 옛 주소를 쓰면 겹친 것이다', async () => {
  mon(7); inv([vm(7)]); const op = await ready('주소 바뀜', await rowsOf('vm7')); legacy(op); inv([vm(7, '10.8.0.77'), vm(107, '10.8.0.7')]); await unsaved(op); assert.equal(refOf(op, k(7)).sameIp, 'vc'); legacy(op); inv([vm(7, '10.8.0.77')]); await unsaved(op); assert.equal(refOf(op, k(7)).sameIp, '');
});

test('물리 Windows(WinRM) — 등록부의 지금 SSH 포트를 채운다. 주소가 바뀌었거나 지운 항목이면 채우지 않는다', async () => {
  const id = add(8, { os: 'windows', port: 2222, username: 'monitor', password: SHARED }); const gone = add(9, { os: 'windows', port: 2222, username: 'monitor', password: SHARED }); inv([]); const op = await ready('윈도', await rowsOf('s8', 's9')); assert.equal(refOf(op, `bm:${id}`).sshPort, 2222); legacy(op); assert.equal(BM.saveBmServer({ ...raw(gone), host: '10.8.0.90' }).ok, true);
  await unsaved(op); assert.equal(refOf(op, `bm:${id}`).sshPort, 2222); assert.equal(refOf(op, `bm:${gone}`).sshPort, undefined);
});

test('엣지로 싣는 표지 — 겹치지 않으면 빈 글자를, 모르면 언제나 막는 표지를 보낸다(옛 엣지도 막는 글자여야 한다)', async () => {
  const far = [vm(11, '10.8.0.11', { vcenterId: 'vcB' }), vm(12, '10.8.0.12', { vcenterId: 'vcB' }), vm(112, '10.8.0.12', { vcenterId: 'vcB' })]; const none = mon(11, { vcenterId: '' }); const sent = (key) => K.wire.flatMap((o) => (o.args || o).targets || []).filter((t) => t.key === key).map((t) => t.sameIp);
  inv(far); const op = await K.withEdge(async () => ready('엣지 표지', await rowsOf('vm11', 'vm12'))); K.wire.length = 0; await K.withEdge(() => go(op)); assert.deepEqual([[...new Set(sent(k(11, 'vcB')))], [...new Set(sent(k(12, 'vcB')))]], [[''], ['vc']]); assert.equal(raw(none).password, box.get('10.8.0.11'));
  legacy(op); inv(far, { vcB: { status: 'unreachable', stale: true } }); K.wire.length = 0; await K.withEdge(() => again(op)); assert.ok(sent(k(11, 'vcB')).length > 0); assert.deepEqual([...new Set([...sent(k(11, 'vcB')), ...sent(k(12, 'vcB'))])], ['vc'], '모름(?)을 그대로 보내면 옛 엣지가 vCenter 가 같은 항목을 덮는다');
});

test('회차마다 한 번 — 채운 뒤에는 목록을 다시 만들지 않는다. 채우지 못한 회차도 화면을 볼 때마다 만들지 않고, 실행을 시작하면 바로 다시 본다. 큰 회차도 모두 채운다', async () => {
  const many = Array.from({ length: 1_300 }, (_, i) => ({ ...vm(5_000 + i, `10.77.${Math.floor(i / 250)}.${(i % 250) + 1}`) })); inv(many); const op = await O.createOp({ campaign: '큰 회차', kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], root: false }, pilotCount: 5 }, { by: 'alice' });
  const lack = () => db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND key LIKE 'vm:%' AND ref NOT LIKE '%\"sameIp\":%'", op.id).n; let n = 0; const { pwDb } = await import('../src/pwrotate/db.js'); const real$ = await pwDb(); const all = real$.all; real$.all = (q, ...a) => { if (/FROM marks\b/.test(q)) n += 1; return all.call(real$, q, ...a); }; const row = await O.opRow(op.id);   // 목록을 만들 때 한 번 읽는 표로 센다(스냅샷은 저장 판정도 읽는다)
  try {
    legacy(op); assert.equal(lack(), 1_300); n = 0; await Promise.all([U.unsavedOf(row), U.unsavedOf(row)]); assert.equal(lack(), 0); assert.equal(n, 1, '동시에 물어도 한 번'); await U.unsavedOf(row); assert.equal(n, 1);
    legacy(op); inv(many, { vcA: { status: 'pending' } }); n = 0; for (let i = 0; i < 5; i += 1) await U.unsavedOf(row); assert.equal(n, 1, '채우지 못한 회차 — 화면은 몇 초마다 다시 읽는다'); assert.equal(lack(), 1_300);
    // 채우지 못한 회차를 다시 보는 사이는 늘어난다(30초 → 60초 …)
    const real = Date.now; const t0 = real(); const after = async (s) => { Date.now = () => t0 + s * 1000; try { await U.unsavedOf(row); } finally { Date.now = real; } return n; }; assert.deepEqual([await after(25), await after(35), await after(70), await after(100), await after(200), await after(230)], [1, 2, 2, 3, 3, 4]);
    const p = await K.quiet(async () => { const x = await R.startPrecheck(op.id, { keys: [k(5_000)] }); await x.done; return x; }); assert.equal(p.started, 1); assert.ok(n > 4, '사람이 시작하면 바로 다시 본다');
  } finally { real$.all = all; }
});

test('목록을 만들지 못하면(vCenter 등록부를 못 읽음) 모름으로 둔다 — 던지지 않는다', async () => {
  const prod = mon(14); inv([vm(14)]); const op = await ready('등록부 못 읽음', await rowsOf('vm14')); legacy(op); const get = store.get; store.get = () => { throw new Error('boom'); }; try { await K.quiet(() => U.unsavedOf({ id: op.id, cfg: op.cfg || {} })); } finally { store.get = get; } assert.equal(refOf(op, k(14)).sameIp, undefined);
  inv([vm(14)]); await go(op); assert.equal(raw(prod).password, box.get('10.8.0.14'));
});

test('재시작 직후에 만든 회차 — 같은 곳에서 도는 다른 vCenter 의 목록이 아직 없으면 ‘겹치지 않는다’ 고 적지 않는다', async () => {
  inv([vm(15)], { vcC: { status: 'pending' } }); const rows = await rowsOf('vm15'); assert.equal(rows[0].sameIp, '?'); const op = await ready('재시작 직후', rows); assert.equal(refOf(op, k(15)).sameIp, undefined);
  inv([vm(15)], { vcC: { status: 'disabled' } }); assert.equal((await rowsOf('vm15'))[0].sameIp, undefined, '쓰지 않는 vCenter 는 기다리지 않는다'); inv([vm(15), vm(115, '10.8.0.15')], { vcC: { status: 'pending' } }); assert.equal((await rowsOf('vm15'))[0].sameIp, 'vc', '이미 겹친 것은 기다리지 않아도 안다');
});

/* ── 기다리면 풀리는 모름 ─────────────────────────────────────────────── */
const idle = async (op) => { for (let i = 0; i < 400; i += 1) { const o = await O.opRow(op.id); if (o.status !== 'running') return o; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error('끝나지 않음'); };
const due = async (op) => { const o = await O.opRow(op.id); db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...o.cfg, reverifyAt: Date.now() - 1_000, reverifiedAt: null }), op.id); db.run('UPDATE op_targets SET re_at = re_at - 60000 WHERE op_id = ?', op.id); };   // 앞서 본 재검증은 예약한 때보다 앞의 일이다(예약은 그 뒤로 결론나지 않은 서버만 본다)
 const tick = async (op) => { await K.quiet(() => R.tick()); return (await idle(op)).cfg.reverifiedAt; };
/** 저장하지 못한 채 업그레이드한 회차 — 장비는 새 비밀번호, 등록 항목은 옛 비밀번호 */
const upgraded = async (n) => { const id = mon(n); inv([vm(n)]); const op = await ready(`업그레이드 ${n}`, await rowsOf(`vm${n}`)); await go(op); assert.equal(BM.saveBmServer({ ...raw(id), password: SHARED }).ok, true); db.run('UPDATE ledger SET seen = NULL WHERE key = ?', k(n)); legacy(op); await due(op); return { id, op }; };

test('주기 재검증은 vCenter 의 첫 수집을 기다린다 — 모르는 채로 돌고 ‘재검증함’ 으로 적으면 주기 재검증은 다시 오지 않는다. 기다림에는 끝이 있고, 닿지 않는 vCenter · 다른 곳의 vCenter 는 기다리지 않는다. 뒤 회차를 막지 않는다', async () => {
  const a = await upgraded(20); inv([vm(20)], { vcC: { status: 'pending' } }); assert.equal(await tick(a.op), null); assert.equal(raw(a.id).password, SHARED); inv([vm(20)]); assert.ok(await tick(a.op)); assert.equal(raw(a.id).password, box.get('10.8.0.20'), '목록이 올라오면 다음 틱이 저장한다');
  // 기다리는 회차가 앞에 있어도 뒤 회차는 돈다
  const b = await upgraded(21); const c = await upgraded(22); db.run("UPDATE op_targets SET ref = json_set(ref, '$.sameIp', '') WHERE op_id = ?", c.op.id); db.run('UPDATE ops SET created_at = created_at - 5000 WHERE id = ?', b.op.id); inv([vm(21), vm(22)], { vcC: { status: 'pending' } }); assert.equal(await tick(b.op), null); assert.ok((await idle(c.op)).cfg.reverifiedAt); assert.equal(raw(c.id).password, box.get('10.8.0.22'));
  // 기다려도 오지 않으면 모르는 채로 한다 · 사람이 누른 재검증은 기다리지 않는다
  await again(b.op); assert.ok((await O.opRow(b.op.id)).cfg.reverifiedAt); await due(b.op); OR._resetOldRefsForTest(); const up = process.uptime; process.uptime = () => 3_600; try { assert.ok(await tick(b.op)); } finally { process.uptime = up; } assert.equal(raw(b.id).password, box.get('10.8.0.21'));
  for (const [n, st] of [[23, { vcC: { status: 'unreachable' } }], [24, { vcB: { status: 'pending' } }], [25, { vcA: { status: 'unreachable', stale: true } }]]) { const x = await upgraded(n); inv([vm(n)], st); assert.ok(await tick(x.op), JSON.stringify(st)); }
  // vCenter 등록부를 못 읽는 것은 언제 풀릴지 모른다 — 기다리지 않는다
  const y = await upgraded(26); const REG = path.join(K.tmp, 'vcenters.json'); const keep = fs.readFileSync(REG); OR._resetOldRefsForTest(); fs.writeFileSync(REG, '{'); try { assert.ok(await tick(y.op)); } finally { fs.writeFileSync(REG, keep); }
});

test('시작 전 안내 — 겹치는지 아직 모를 뿐인 등록 서버를 따로 센다(잠시 뒤에 시작하면 새 비밀번호를 적는다). 그대로 바꾸면 ‘같은 서버인지 알 수 없다’ 가 아니라 ‘아직 확인하지 못했다’ 고 말하고, 목록이 올라온 뒤 재검증하면 적는다', async () => {
  const own = mon(30); const ref = byRef(31, acct()); mon(33, { password: 'Own#Else-33' }); const all = [vm(30), vm(31), vm(32), vm(33)]; inv(all, { vcC: { status: 'pending' } }); const op = await ready('기다리는 중', await rowsOf('vm30', 'vm31', 'vm32')); const n = async () => { const s = await K.shared(op); return [s.unsureN, s.waitN]; };
  assert.deepEqual(await n(), [2, 2], '등록 항목이 없는 VM 은 세지 않는다'); inv(all, { vcA: { status: 'unreachable', stale: true } }); assert.deepEqual(await n(), [2, 0], '닿지 않는 vCenter 는 기다린다고 풀리지 않는다'); inv(all); assert.deepEqual(await n(), [0, 0]);
  const late = await ready('기다리는 중 시작', await (async () => { await R.closeOp(op.id, { cancel: true }); inv(all, { vcC: { status: 'pending' } }); return rowsOf('vm30', 'vm31'); })()); await go(late); assert.deepEqual([raw(own).password, raw(ref).split?.password], [SHARED, SHARED]);
  const u = await unsaved(late); assert.equal(u.hold, 2); assert.equal(u.lines.length, 1); assert.match(u.text, /아직 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있는 서버 2대/); assert.doesNotMatch(u.text, /같은 서버인지 알 수 없어|[`*]/); const note = (await U.unsavedOf(await O.opRow(late.id))).get(k(30)).notes.join(' '); assert.match(note, /아직 확인하지 못해.*‘재검증’/);
  inv(all); await again(late); assert.deepEqual([raw(own).password, raw(ref).split?.password], [box.get('10.8.0.30'), box.get('10.8.0.31')]); assert.deepEqual((await unsaved(late)).lines, []);
});

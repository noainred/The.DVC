// 랙 실장도 — 2026-12-22 73회차 W 축(화면 · 시험): 화면의 말이 지금 상태와 맞는가.
//   R73W-2(72회차가 화면 대수로 만든 것): '새 비밀번호를 포탈에 저장하지 못한 서버' 가 다른 계정으로 수집하는 서버 · 공통 계정 서버까지 셌다.
//   R73W-3(72회차): 저장하지 못한 서버를 다시 변경하면 메모와 대수가 말없이 사라졌다.   R73W-4(72회차): 풀린 뒤에도 영영 한 대로 남았다.
//      → 대상 메모(글자)에서 세지 않고 대상 행의 `unsaved` 칸 하나에 두고, 닫을 때 등록부의 지금 값으로 다시 본다(pwrotate/unsaved.js).
//   R73W-6(7b · 72회차): 안내 문구가 없는 메뉴 이름을 가리켰다.   R73W-7(main): 아이실론 변경용 계정을 지웠는데 '비밀번호를 폐기했습니다' 라고 했다.   R73W-8: 시험 공백.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';
import { stripComments } from './_stripComments.js';

const G = await pwRig('rackr73w', { edge: 'Edge-A' });
const { S, E, L, R, O, C, U, V, DB, KS, BM, IDR, store, fleet, sent, targets, note, mk, wait, run, close, reverify, addI, addB, osOf, idracOf, acct } = G;
after(G.done);
const COUNT = /새 비밀번호를 포탈에 저장하지 못한 서버 (\d+)대/; const count = async (op) => Number(COUNT.exec(await note(op))?.[1] || 0);
const move = (id, host, o = {}) => assert.equal(IDR.updateServer(id, { host: `https://${host}`, ...o }).ok, true);
const one = async (op, key) => (await targets(op)).get(key);
const cur = async (key, a = 'root') => (await L.currentValue(key, a)).value;

test('R73W-2 회차 도중 주소가 바뀌어도 저장할 까닭이 없는 서버(다른 계정 · 공통 계정)는 세지 않는다 — 저장했어야 할 서버만', async () => {
  const cred = acct('co', 'os', 'root', 'OLD-1'); const a = addB('w2a', '10.51.0.1'); const b = addB('w2b', '10.51.0.2', { username: 'mon' }); const c = addB('w2c', '10.51.0.3', { password: '', credRef: cred });
  const mv = (key, host) => { const e = osOf(key); const r = BM.saveBmServer({ ...e, host, password: e.password || '', bindApproved: true }); assert.equal(r.ok, true, JSON.stringify(r)); };
  const op = await run('w2', [a, b, c], { between: () => { mv(a, '10.51.0.91'); mv(b, '10.51.0.92'); mv(c, '10.51.0.93'); } });
  assert.deepEqual([...(await targets(op)).values()].map((t) => t.state), ['changed', 'changed', 'changed']); assert.equal(await count(op), 1, await note(op));
  assert.match((await one(op, a)).detail, /저장 계정 갱신 안 함\(OS 계정\(서버 등록\)/); assert.doesNotMatch((await one(op, c)).detail, /주소/); await close(op);
});

test('R73W-3 저장하지 못한 서버의 남은 계정을 다시 변경해도 앞 계정의 대수와 까닭이 남는다', async () => {
  const h = '10.51.1.1'; const a = addB('w3', h, { username: 'admin' }); fleet.get(h).admin = 'OLD-1'; const mv = (host) => assert.equal(BM.saveBmServer({ ...osOf(a), host, password: 'OLD-1', bindApproved: true }).ok, true);
  G.hook.change = (host, who) => !(host === h && who === 'root');   // 로그인 계정(root)은 마지막에 바꾼다 — admin 만 바뀌고 root 는 장비가 거절
  const op = await run('w3', [a], { accounts: { linuxLogin: ['root'], extra: ['admin'] }, between: () => mv('10.51.1.9') }); const t1 = await one(op, a); assert.deepEqual([t1.state, await count(op)], ['failed', 1], JSON.stringify(t1)); assert.notEqual(fleet.get(h).admin, 'OLD-1'); assert.equal(fleet.get(h).root, 'OLD-1');
  mv(h); G.hook.change = null; await R.retryTargets(op, [a]); await wait(R.startWave(op, { by: 'alice', ackAttention: true })); const t2 = await one(op, a); assert.equal(t2.state, 'changed', JSON.stringify(t2)); assert.notEqual(fleet.get(h).root, 'OLD-1');
  assert.equal(await count(op), 1, await note(op)); assert.match(t2.detail, /저장 계정 갱신 안 함\(OS 계정\(서버 등록\)/); await close(op); assert.equal(await count(op), 1); assert.equal(osOf(a).password, 'OLD-1');
});

test('R73W-4 사람이 등록부를 원장의 값으로 고치면 닫을 때 대수에서 빠진다 — 다른 값으로 고친 것은 남는다', async () => {
  const a = addI('w4a', '10.51.2.1'); const b = addI('w4b', '10.51.2.2'); const op = await run('w4', [a, b], { between: () => { move('w4a', '10.51.2.8'); move('w4b', '10.51.2.9'); } }); assert.equal(await count(op), 2);
  IDR.updateServer('w4a', { host: 'https://10.51.2.1', password: await cur(a) }); IDR.updateServer('w4b', { password: 'HAND-9' }); await close(op);
  assert.equal(await count(op), 1, await note(op)); assert.doesNotMatch((await one(op, a)).detail, /갱신 안 함|갱신 실패/); assert.match((await one(op, b)).detail, /갱신 안 함/);
  IDR.removeServer('w4b'); await reverify(op); assert.equal(await count(op), 0, '항목을 지웠으면 저장할 곳이 없다'); assert.doesNotMatch(await note(op), /저장하지 못한/);
});

test('저장 못 함 칸 — 계정마다 따로 · 결과가 새로 나오면 그 계정만 바꾼다 · 못 읽으면 그대로', () => {
  const bad = { failed: [{ where: 'idrac' }], skipped: [{ where: 'bmstor', code: 'endpoint-moved' }, { where: 'gpu-guest', code: 'endpoint-moved' }, { where: 'idrac', code: 'other-account' }] };
  const x = U.putUnsaved(null, 'root', bad); assert.deepEqual(JSON.parse(x), [['root', [['idrac', ''], ['bmstor', 'endpoint-moved']]]]); const y = U.putUnsaved(x, 'mon', { failed: [{ where: 'bmstor' }] });
  assert.deepEqual(JSON.parse(U.putUnsaved(y, 'root', { updated: ['idrac'] })), [['mon', [['bmstor', '']]]]); assert.equal(U.putUnsaved(x, 'root', {}), null); assert.equal(U.putUnsaved('깨진 글', 'root', {}), null);
  assert.deepEqual(U.unsavedNotes(y), ['저장 계정 갱신 실패(iDRAC 계정)', `저장 계정 갱신 안 함(OS 계정(서버 등록) — ${C.SHARED_TEXT['endpoint-moved']})`, '저장 계정 갱신 실패(OS 계정(서버 등록))']); assert.deepEqual(U.unsavedNotes(null), []);
  assert.equal(U.noteWithCount('가 · 새 비밀번호를 포탈에 저장하지 못한 서버 3대(‘사유’ 칸) · 나 · 가', ''), '가 · 나'); assert.equal(U.noteWithCount('', '새 비밀번호를 포탈에 저장하지 못한 서버 1대(‘사유’ 칸)'), '새 비밀번호를 포탈에 저장하지 못한 서버 1대(‘사유’ 칸)');
});

test('칸이 없던 저장소도 열 때 더한다', async () => {
  (await DB.pwDb()).conn.exec('ALTER TABLE op_targets DROP COLUMN unsaved'); DB._closePwDbForTest(); const db = await DB.pwDb();
  assert.equal(db.all('PRAGMA table_info(op_targets)').some((c) => c.name === 'unsaved'), true); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_targets WHERE unsaved IS NOT NULL').n, 0);
});

test('R73W-6 안내 문구의 메뉴 이름 — 있는 이름만 말한다', () => {
  const root = path.resolve(import.meta.dirname, '../..'); const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|jsx)$/.test(e.name) && !/\.test\.jsx?$/.test(e.name)) files.push(p); } };
  for (const d of ['server/src', 'web/src']) walk(path.join(root, d)); assert.ok(files.length > 500); const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  for (const [f, names] of [['web/src/views/Settings.jsx', ["label: 'iDRAC 서버 등록'", "label: '서버 접속(SSH · Windows)'"]], ['web/src/views/specialToolsList.js', ["label: '베어메탈 스토리지'", "label: '베어메탈 사용률'"]]]) for (const n of names) assert.ok(read(f).includes(n), `${n} — 메뉴 이름이 바뀌었으면 안내 문구도 함께`);
  const gone = /설정 › (iDRAC 등록|SSH 공용 접속|베어메탈 (성능|사용률|스토리지))/; const hit = files.flatMap((f) => stripComments(fs.readFileSync(f, 'utf8')).split('\n').filter((l) => gone.test(l)).map((l) => `${path.relative(root, f)}: ${gone.exec(l)[0]}`));
  assert.deepEqual(hit, []);
});

test('R73W-7 아이실론 변경용 계정 — 사람이 비운 것은 폐기로 알리지 않고, 주소 · 계정 이름이 바뀌어 버린 것은 알린다', async () => {
  const ST = await import(`${S}/storage/registry.js`); let id; const save = (o) => ST.saveDevice({ id, name: 'isi', type: 'isilon', host: '10.52.0.1', username: 'mon', vcenterId: 'vcC', ...o }); id = save({ password: 'P-1', opUsername: 'op', opPassword: 'Q-1' }).id;
  const x = save({ opUsername: '' }); assert.deepEqual(x.droppedSecrets || [], []); assert.equal(ST.getDeviceWithSecret(id).opAccount, undefined, '계정과 비밀번호는 지운다');
  save({ opUsername: 'op', opPassword: 'Q-2' }); assert.deepEqual(save({ opUsername: 'op2' }).droppedSecrets, ['opPassword']);
  save({ opUsername: 'op2', opPassword: 'Q-3' }); assert.equal(save({ host: '10.52.0.9', opUsername: 'op2', password: 'P-1' }).droppedSecrets.includes('opPassword'), true);
});

/* ── R73W-8 시험 공백 — 접속처 · 원장 · 재검증 ── */
const seed = async (n, host) => { const row = { key: `idrac:${n}`, kind: 'idrac', family: 'device', channel: 'idrac', noChannel: '', name: n, hostName: n, ip: `https://${host}`, port: 0, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root' };
  const op = await O.createOp({ campaign: `cp-${n}-${host}`, kind: 'idrac', method: 'random', candidates: ['x-1'], accounts: { device: 'root' }, pilotCount: 1 }, { by: 'a', _targets: { rows: [row] } }); return { op: op.id, key: row.key }; };
const plan = async (s, value) => { await L.planValues(s.op, 'c', [{ key: s.key, account: 'root', value, name: 'n', ip: '', corp: 'vcC', kind: 'x' }], { by: 'a' }); await L.markSent(s.op, s.key, 'root'); };
const off = (s) => R.closeOp(s.op, { cancel: true }).catch(() => {}); const epI = (n, h) => E.endpointOf(`idrac:${n}`, 'idrac', { host: `https://${h}` }); const at = async (n, h) => { const r = await L.currentValueAt(`idrac:${n}`, 'root', epI(n, h)); return [r.ok, r.value]; };

test('R73W-8 접속처 — 목록 행의 고유 번호 · 한쪽만 WinRM 이면 포트를 견주지 않는다 · ESXi 태그를 못 읽은 때', () => {
  const vm = (u) => E.endpointOfRow({ key: 'vm:a', channel: 'guest', ip: '10.0.0.1', port: 0, uuid: u }); assert.equal(E.endpointDiffers(vm('U-1'), vm('U-2')), true); assert.equal(E.endpointDiffers(vm('U-1'), vm('u-1')), false);
  const b = (c, p) => E.endpointOf('bm:a', c, { host: 'h1', port: p }); assert.equal(E.endpointDiffers(b('ssh', 22), b('winrm', 5986)), false); assert.equal(E.endpointDiffers(b('ssh', 22), b('ssh', 2222)), true);
  const x = (u) => E.endpointOf('esxi:a', 'esxi', { host: '10.0.0.1', uuid: u }); assert.equal(E.sameServer(x('SVC1'), x('')), true); assert.equal(E.sameServer(x('SVC1'), x('SVC2')), false);
});

test('R73W-8 확인 필요로 적은 현재 값 — 처음 적은 값도 · 바꿔 넣은 값도 그 회차의 접속처를 갖는다 · 앞 값의 접속처를 몰라도 이전 값으로 남긴다', async () => {
  let s = await seed('ga', '10.53.0.1'); await plan(s, 'NEW-1'); await L.markCheck(s.op, s.key, 'root', { oldValue: 'OLD-9' }); assert.deepEqual(await at('ga', '10.53.0.1'), [true, 'OLD-9']);
  s = await seed('gb', '10.53.0.2'); await plan(s, 'V1-1'); await L.commitVerified(s.op, 'c', s.key, 'root', {}); await off(s); s = await seed('gb', '10.53.0.3'); await plan(s, 'V2-2'); await L.markCheck(s.op, s.key, 'root', { oldValue: 'X-7' }); assert.deepEqual(await at('gb', '10.53.0.3'), [true, 'X-7']);
  s = await seed('gc', '10.53.0.4'); await plan(s, 'V1-1'); await L.commitVerified(s.op, 'c', s.key, 'root', {}); (await DB.pwDb()).run("UPDATE ledger SET cur_ep = '' WHERE key = 'idrac:gc'"); await off(s); s = await seed('gc', '10.53.0.4'); await plan(s, 'V2-2'); await L.commitVerified(s.op, 'c', s.key, 'root', {});
  assert.equal((await L.revealValue('idrac:gc', 'root', 'prev', { by: 't' })).value, 'V1-1');
});

test('R73W-8 대상 목록 — 계정 여럿 가운데 하나만 앞 주소의 값이어도 표시한다 · 이름으로만 보이는 ESXi 는 태그가 같으면 옮긴 것이 아니다', async () => {
  addI('gd', '10.53.0.6'); const db = await DB.pwDb(); const ins = (k, a, ep) => db.run("INSERT INTO ledger (key, account, cur, phase, updated_at, cur_ep) VALUES (?, ?, 'x', 'verified', 1, ?)", k, a, JSON.stringify(ep)); ins('idrac:gd', 'root', epI('gd', '10.53.0.5')); ins('idrac:gd', 'admin', epI('gd', '10.53.0.6'));
  assert.equal((await V.targetsWithStatus('idrac')).rows.find((r) => r.key === 'idrac:gd').ledger.moved, 'addr');
  const snap = store.snapshot; store.snapshot = { ...snap, hosts: [{ id: 'vcC:host-9', name: 'esx9', vcenterId: 'vcC', serviceTag: 'TG9' }] }; ins('esxi:vcC:host-9', 'root', E.endpointOf('esxi:vcC:host-9', 'esxi', { host: '10.0.0.9', uuid: 'TG9' }));
  const r = (await V.targetsWithStatus('esxi')).rows.find((x) => x.key === 'esxi:vcC:host-9'); store.snapshot = snap; assert.ok(r); assert.equal(r.ledger.moved, undefined);
});

test('R73W-8 재검증 — 일부만 옮겼으면 본 대수와 뺀 대수를 함께 말한다', async () => {
  const a = addI('rv1', '10.53.1.1'); const b = addI('rv2', '10.53.1.2'); const op = await run('rv', [a, b]); await close(op); move('rv1', '10.53.1.9'); sent.length = 0; const r = await reverify(op); assert.deepEqual([r.started, r.moved], [1, 1]); assert.deepEqual([...new Set(sent.map((x) => x[0]))], ['10.53.1.2']);
});

test('R73W-8 이미 끝난 계정 — 앞 주소에서 끝난 계정은 옮긴 서버의 끝난 계정이 아니다(앞 값도 보내지 않는다)', async () => {
  const a = addI('dn1', '10.53.2.1'); const op1 = await run('dn', [a]); await close(op1); const first = await cur(a); move('dn1', '10.53.2.9'); fleet.set('10.53.2.9', { root: 'BOX-9' }); sent.length = 0;
  const op2 = await run('dn', [a], { candidates: ['BOX-9'] }); assert.equal((await one(op2, a)).state, 'changed'); assert.equal(sent.some(([h, , p]) => h === '10.53.2.9' && p === first), false); assert.notEqual(fleet.get('10.53.2.9').root, 'BOX-9'); await close(op2);
});

test('R73W-8 옛 저장소 — 마지막으로 바꿔 넣은 회차의 접속처로 되짚는다', async () => {
  let s = await seed('gf', '10.53.0.7'); await plan(s, 'V1-1'); await L.commitVerified(s.op, 'c', s.key, 'root', {}); await off(s); s = await seed('gf', '10.53.0.8'); await plan(s, 'V2-2'); await L.markCheck(s.op, s.key, 'root', { oldValue: 'X-7' });
  (await DB.pwDb()).conn.exec('ALTER TABLE ledger DROP COLUMN cur_ep'); DB._closePwDbForTest(); const db = await DB.pwDb(); assert.equal(JSON.parse(db.get("SELECT cur_ep FROM ledger WHERE key = 'idrac:gf'").cur_ep).h, 'https://10.53.0.8');
});

test('R73W-8 실행 직전의 끝난 계정 — 앞 주소에서 끝난 계정이 점검 뒤에 새 서버에 생기면, 끝났다고 넘기지 않고 새 값이 없다고 남긴다', async () => {
  const a = addB('dn2', '10.53.3.1'); const h2 = '10.53.3.9'; const o = { accounts: { linuxLogin: ['root'], extra: ['admin'] } }; fleet.get('10.53.3.1').admin = 'OLD-1'; const op1 = await run('dn2', [a], o); assert.equal((await one(op1, a)).state, 'changed'); await close(op1);
  assert.equal(BM.saveBmServer({ ...osOf(a), host: h2, password: 'BOX-9', bindApproved: true }).ok, true); fleet.set(h2, { root: 'BOX-9' });
  const op2 = await run('dn2', [a], { ...o, candidates: ['BOX-9'], between: () => { fleet.get(h2).admin = 'BOX-A'; } }); const t = await one(op2, a); assert.deepEqual([t.state, t.reason, fleet.get(h2).root], ['failed', 'plan-missing', 'BOX-9'], JSON.stringify(t)); await close(op2);
});

test('R73W-2 저장 판정 — 저장할 까닭이 없는 서버(다른 계정 · 공통 계정)는 주소가 바뀌었어도 그 까닭을 말한다 · 포트까지 같은 접속처다', async () => {
  const cred = acct('co-ord', 'os', 'root', 'OLD-1'); const row = (key, host, port = 22) => ({ key, channel: key.startsWith('bm:') ? 'ssh' : 'idrac', host, port, family: 'linux', vcenterId: 'vcC' }); const ask = async (...a) => { const r = await C.syncStored(row(...a), 'root', 'NEW-9'); return [r.updated, r.failed.length, r.skipped.map((x) => x.code)]; };
  const b = [addB('or1', '10.54.0.1', { username: 'mon' }), addB('or2', '10.54.0.2', { password: '', credRef: cred }), addB('or3', '10.54.0.3'), addB('or4', '10.54.0.4', { port: 2222 })]; const i = [addI('oi1', '10.54.1.1', { username: 'mon' }), addI('oi2', '10.54.1.2')];
  assert.deepEqual(await ask(b[0], '10.54.9.1'), [[], 0, []]); assert.deepEqual(await ask(b[1], '10.54.9.2'), [[], 0, ['shared-cred']]); assert.deepEqual(await ask(b[2], '10.54.9.3'), [[], 0, ['endpoint-moved']]);
  assert.deepEqual(await ask(b[3], '10.54.0.4'), [[], 0, ['endpoint-moved']]); assert.deepEqual(await ask(b[3], '10.54.0.4', 2222), [['bmstor'], 0, []]);
  assert.deepEqual(await ask(i[0], 'https://10.54.9.4'), [[], 0, []]); assert.deepEqual(await ask(i[1], 'https://10.54.9.5'), [[], 0, ['endpoint-moved']]); assert.deepEqual(await ask(i[1], 'https://10.54.1.2'), [['idrac'], 0, []]);
  fleet.set('10.54.0.5', { root: 'OLD-1' }); const p = addB('or5', '10.54.0.5', { port: 2222 }); const op = await run('or5', [p]); assert.deepEqual([(await one(op, p)).state, await count(op), osOf(p).password], ['changed', 0, fleet.get('10.54.0.5').root]); await close(op);
});

test('R73W-4 저장하지 못한 서버의 등록을 지우거나 공통 계정으로 바꾸면 닫을 때 대수에서 빠진다', async () => {
  const cred = acct('co-w4', 'os', 'root', 'OLD-1'); const k = ['10.51.5.1', '10.51.5.2', '10.51.5.3'].map((h, n) => addB(`w4x${n}`, h)); const mv = (key, o) => assert.equal(BM.saveBmServer({ ...osOf(key), bindApproved: true, ...o }).ok, true);
  const op = await run('w4x', k, { between: () => k.forEach((x, n) => mv(x, { host: `10.51.5.9${n}`, password: 'OLD-1' })) }); assert.equal(await count(op), 3);
  assert.equal(BM.removeBmServer(k[0].slice(3)).ok, true); mv(k[1], { credRef: cred, password: '' }); await close(op); assert.equal(await count(op), 1, await note(op)); assert.match((await one(op, k[2])).detail, /저장 계정 갱신 안 함/); assert.doesNotMatch((await one(op, k[0])).detail, /저장 계정/);
});

test('R73W-8 대상 목록 — 주소도 장비도 바뀐 값이 함께 있으면 주소를 말한다', async () => {
  addI('ge', '10.53.0.16', { serviceTag: 'GE00002' }); const db = await DB.pwDb(); const ins = (a, h, u) => db.run("INSERT INTO ledger (key, account, cur, phase, updated_at, cur_ep) VALUES ('idrac:ge', ?, 'x', 'verified', 1, ?)", a, JSON.stringify(E.endpointOf('idrac:ge', 'idrac', { host: `https://${h}`, uuid: u })));
  const moved = async () => (await V.targetsWithStatus('idrac')).rows.find((r) => r.key === 'idrac:ge').ledger.moved; ins('admin', '10.53.0.16', 'GE00001'); assert.equal(await moved(), 'device'); ins('root', '10.53.0.15', 'GE00002'); assert.equal(await moved(), 'addr');
});

test('R73W-8 뒤늦은 검증의 메모 — 엣지가 실행한 서버면 보관한 항목만 갱신했다고 하지 않는다', async () => {
  const EDGE = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); EDGE._resetForTest();
  const pump = setInterval(() => { for (const j of EDGE.takeEdgeJobs('Edge-A')) W.runPwRotateJob(j, { _syncEdge: async () => ({ updated: 1, skipped: 0, failed: 0, reasons: {} }) }).then((r) => EDGE.completeEdgeJob(j.id, 'Edge-A', r)); }, 10);
  try {
    for (const [name, vc, exec, text] of [['lv1', 'vcE', 'edge:Edge-A', /보관한 중앙 항목 갱신, 엣지 등록부는 회차 메모의 갱신 수를 보세요/], ['lv2', 'vcC', 'local', /보관한 중앙 항목만 갱신, 엣지의 저장 값은 그대로/]]) {
      const k = addI(name, name === 'lv1' ? '10.55.0.1' : '10.55.0.2', { vcenterId: vc }); G.hook.login = (h, u, p) => (p === 'OLD-1' ? '' : 'unreachable'); const op = await run(name, [k]); let t = await one(op, k); assert.deepEqual([t.exec, t.state], [exec, 'verify-pending'], JSON.stringify(t));
      G.hook.login = null; G.hold(name, { idrac: k }); await wait(R.startVerify(op, {})); t = await one(op, k); assert.equal(t.state, 'changed', JSON.stringify(t)); assert.match(t.detail, text); await close(op); G.giveBack(name);
    }
  } finally { clearInterval(pump); G.hook.login = null; EDGE._resetForTest(); }
});

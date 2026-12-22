// 랙 실장도 — 2026-12-22 73회차 L 축(원장 · 등록부 · 이동 보관): 두 서버를 하나로 보지 않고, 하나뿐인 서버를 잃지 않는다.
//   R73L-1(main 병합 — 72회차의 '접속처' 와 main 의 '작전 단위' 판정이 만나며): 주소를 바꾼 서버를 안내대로 원장 값으로 다시 확인해도 공통 계정이 옛 값으로 남았고(말도 없이), 다시 볼 길이 없었다.
//   R73L-2(72회차가 닿게 한 것): 엣지로 옮기는 중인 서버의 원래 법인에 같은 이름의 다른 서버가 등록되면 이동을 취소할 때 앞 서버가 어디에도 남지 않았다.
//   R73L-3(같다): 다른 법인의 같은 이름 서버 둘 가운데 하나가 통합 서버 인벤토리 · 베어메탈 사용률에서 말없이 빠졌다.   R73L-4(같다): OS 만 등록한 서버의 '수집되지 않음' 경고 · 누락 점검이 빠졌다.
//   R73L-5(main 병합): '쓰기 전에 서버 한 대로 로그인을 본다' 던 다시 판정이, 쓰는 서버가 전부 보관 중이면 확인 없이 저장했다.
//   곁가지: 공통 iDRAC 계정의 사본 표지가 id 만 같은 다른 서버에 붙었다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr73l');
const { S, KS, BM, IDR, ED, HOLD, R, C, L, fleet, sent, targets, note, run, close, addI, addB, scan, osOf, idracOf, acct, look, up, hold, giveBack } = G;
after(G.done);
const NEW = 'New#Single-Value-77'; const pwOf = (id) => KS.accountById(id).password;

test('R73L-1 주소를 바꾼 서버를 원장의 값으로 다시 확인한 회차를 닫으면 공통 계정이 갱신된다', async () => {
  const id = acct('ci1', 'idrac', 'root', 'OLD-1'); const a = addI('LA1', '10.41.0.1', { serviceTag: 'LA1TAG' }); const b = addI('LA2', '10.41.0.2', { serviceTag: 'LA2TAG' }); KS.noteAccountCopies(id, ['LA1', 'LA2']);
  const s1 = await close(await run('camp-a', [a], { value: NEW })); assert.equal(s1.idracAccounts.updated, 0);
  assert.equal(IDR.updateServer('LA1', { host: 'https://10.41.0.91', password: NEW }).ok, true); fleet.set('10.41.0.91', { root: NEW }); fleet.delete('10.41.0.1');
  const s2 = await close(await run('camp-a', [b], { value: NEW })); assert.deepEqual([s2.idracAccounts.updated, s2.idracAccounts.stale, pwOf(id)], [0, 1, 'OLD-1'], '확인하지 않은 주소의 서버가 있다');
  const op3 = await run('camp-a', [a], { value: NEW, candidates: [NEW] }); assert.deepEqual([(await targets(op3)).get(a).state, G.db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE op_id = ? AND event = 'verified'", op3).n], ['skipped', 0], '바꿀 것이 없어 새로 검증한 이력이 없다');
  const s3 = await close(op3); assert.deepEqual([s3.idracAccounts.updated, s3.idracAccounts.stale, pwOf(id)], [1, 0, NEW]);
});

test('R73L-1 이 회차가 확인한 값이 원장의 값일 때만 공통 계정을 본다 — 다른 값으로 들어갔거나 다른 서버만 바꾼 회차는 건드리지 않는다', async () => {
  const id = acct('ci2', 'idrac', 'root', 'OLD-1'); const a = addI('LB1', '10.41.0.11'); const b = addI('LB2', '10.41.0.12'); KS.noteAccountCopies(id, ['LB1']);
  await close(await run('camp-b', [a], { value: NEW })); assert.equal(pwOf(id), NEW); const before = KS.accountById(id); assert.equal(KS.saveAccount({ id, name: before.name, kind: 'idrac', username: 'root', password: 'HAND-1' }, { by: 't' }).ok, true);
  const other = await close(await run('camp-b', [b], { value: NEW })); assert.deepEqual([other.idracAccounts.updated, pwOf(id)], [0, 'HAND-1'], '이 계정을 쓰지 않는 서버만 바꾼 회차');
  const op = await G.mk('camp-b', [a], { method: 'single', singleScope: 'all' }); const ok = async (v) => G.db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?, ?, 'root', ?, 'ok', ?)", Date.now(), a, await L.fingerprint(v), op.id);
  await ok('OUT-9'); let s = await close(op.id); assert.deepEqual([s.idracAccounts.updated, pwOf(id)], [0, 'HAND-1'], '원장의 값이 아니다'); await ok(NEW); s = await C.syncSharedForOp(op.id, { by: 't' }); assert.deepEqual([s.idracAccounts.updated, pwOf(id)], [1, NEW]);
});

test('R73L-1 회차가 직접 바꾼 서버의 주소가 닫기 전에 바뀌면 말없이 넘기지 않고 건너뜀으로 센다', async () => {
  const id = acct('ci3', 'idrac', 'root', 'OLD-1'); const a = addI('LC1', '10.41.0.21', { serviceTag: 'LC1TAG' }); const b = addI('LC2', '10.41.0.22', { serviceTag: 'LC2TAG' }); KS.noteAccountCopies(id, ['LC1', 'LC2']);
  await close(await run('camp-c', [a], { value: NEW })); const op = await run('camp-c', [b], { value: NEW }); IDR.updateServer('LC2', { host: 'https://10.41.0.92', password: NEW });
  const s = await close(op); assert.deepEqual([s.idracAccounts.updated, s.idracAccounts.stale], [0, 1]); assert.match(C.sharedSyncNote(s), /건너뜀 1/); assert.equal(pwOf(id), 'OLD-1');
});

test('R73L-2 옮기는 중인 서버의 원래 법인에 이름만 같은 다른 서버가 있으면 둘 다 남긴다(iDRAC · OS) — 이름이 겹친다고 말한다', async () => {
  acct('ci', 'idrac', 'root', 'P1-common'); acct('co', 'os', 'mon', 'O1-common');
  await up('db01,vcC,https://10.42.1.1,ci,TAGAA1,10.42.2.1,,co,central'); const mine = IDR.loadRegistry().find((e) => e.serviceTag === 'TAGAA1'); IDR.updateServer(mine.id, { password: 'ONLY-COPY-1' });
  await up('db01,vcE,https://10.42.1.1,ci,TAGAA1,10.42.2.1,,co,edge'); assert.equal(HOLD.heldEntries('idrac').some((e) => e.serviceTag === 'TAGAA1'), true);
  const { ap } = await up('db01,vcC,https://10.42.1.9,ci,TAGBB2,10.42.2.9,,co,central'); assert.equal(ap.ok, true);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'db01' }] }, { by: 't' }); const r = giveBack('db01'); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(r.twins >= 1, JSON.stringify(r));
  assert.deepEqual(IDR.loadRegistry().filter((e) => e.name === 'db01').map((e) => e.serviceTag).sort(), ['TAGAA1', 'TAGBB2']); assert.equal(IDR.loadRegistry().find((e) => e.serviceTag === 'TAGAA1').password, 'ONLY-COPY-1');
  assert.deepEqual(BM.listBmServersRaw().filter((e) => e.name === 'db01').map((e) => e.host).sort(), ['10.42.2.1', '10.42.2.9']);
});

test('R73L-2 대조 — 같은 법인에 같은 서버(태그가 같거나 모름)가 다시 등록되어 있으면 하나 더 만들지 않는다', () => {
  const a = addI('LD1', '10.42.3.1', { name: 'app1', serviceTag: 'TAGCC1', vcenterId: 'vcC' }); hold('app1', { idrac: a }); addI('LD1x', '10.42.3.9', { name: 'app1', serviceTag: 'tagcc1', vcenterId: 'vcC' });
  let r = giveBack('app1'); assert.deepEqual([r.ok, r.twins || 0, IDR.loadRegistry().filter((e) => e.name === 'app1').length], [true, 0, 1]);
  const b = addI('LD2', '10.42.3.2', { name: 'app2', serviceTag: 'TAGDD1' }); hold('app2', { idrac: b }); addI('LD2x', '10.42.3.8', { name: 'app2', serviceTag: 'To Be Filled By O.E.M.' });
  r = giveBack('app2'); assert.deepEqual([r.twins || 0, IDR.loadRegistry().filter((e) => e.name === 'app2').length], [0, 1], '화이트박스 기본 태그는 다른 서버라는 근거가 아니다');
});

test('R73L-3 다른 법인의 같은 이름 서버 — 한쪽만 전력을 읽어도 둘 다 물리 서버로 센다 · 태그를 모르면 예전처럼 하나로 본다', async () => {
  const F = await import(`${S}/insights/fleetInventory.js`); const vcenters = [{ id: 'vcC', name: 'KR' }, { id: 'vcD', name: 'DE' }];
  addI('LEKR', '10.43.1.1', { name: 'web77', serviceTag: 'KRTAG77', vcenterId: 'vcC' }); addI('LEDE', '10.43.2.1', { name: 'web77', serviceTag: 'DETAG77', vcenterId: 'vcD' }); addI('LENO', '10.43.3.1', { name: 'web77', vcenterId: 'vcD' });
  const { getDb } = await import(`${S}/idrac/db.js`); const p = await getDb(); p.insertMany([{ serverId: 'LEKR', ts: Date.now(), watts: 300 }]);
  const inv = await F.getFleetInventory({ hosts: [], vcenters }); const names = inv.bareMetal.filter((b) => b.name === 'web77').map((b) => b.serviceTag);
  assert.equal(names.includes('KRTAG77') && names.includes('DETAG77'), true, JSON.stringify(names)); assert.equal(names.length, 2, '태그를 적지 않은 등록은 이름으로 겹침을 본다');
  // 앞서 잡힌 쪽의 태그를 모르면(호스트명이 이 이름) 다른 장비라고 말하지 않는다 — 예전처럼 하나로 보고 '식별 키가 겹치는 서버' 에 남긴다
  addI('LFKR', '10.43.4.1', { name: 'unit78', hostNames: ['web78'], vcenterId: 'vcC' }); addI('LFDE', '10.43.4.2', { name: 'web78', serviceTag: 'DETAG78', vcenterId: 'vcD' }); p.insertMany([{ serverId: 'LFKR', ts: Date.now(), watts: 200 }]);
  const two = await F.getFleetInventory({ hosts: [], vcenters }); assert.deepEqual(two.bareMetal.filter((b) => ['unit78', 'web78'].includes(b.name)).map((b) => b.name), ['unit78'], JSON.stringify(two.bareMetal.map((b) => b.name))); assert.equal(two.bareMetalDupes.some((d) => d.serverId === 'LFDE'), true);
});

test('R73L-4 이름만 같은 다른 법인의 서버가 있어도 OS 만 등록한 서버의 경고 · 누락 점검은 남는다', async () => {
  const M = await import(`${S}/bmusage/onboard/missing.js`); const has = M.fleetNames([{ name: 'DB9', vcenterId: 'vcC' }, { name: 'any', vcenterId: '' }, { name: '' }]);
  assert.deepEqual([has('db9', 'vcC'), has('db9', 'vcD'), has('db9', ''), has('any', 'vcD'), has('zz', 'vcC'), has('', '')], [true, false, true, true, false, false]);
  const row = (vc) => ({ name: 'db9', vcenterId: vc, id: `o-${vc}`, enabled: true, host: '10.0.0.1' }); const m = (vc) => M.missingCheck({ targets: [{ name: 'db9', vcenterId: 'vcC' }], skipped: [], osRegistry: [row(vc)] }).rows.map((r) => r.bucket);
  assert.equal(m('vcD').includes('untracked'), true, JSON.stringify(m('vcD'))); assert.equal(m('vcC').includes('untracked'), false);
  const line = 'db9,vcD,,,,10.43.9.1,,co,central'; const fleetHas = M.fleetNames([{ name: 'db9', vcenterId: 'vcC' }]); const codes = async (f) => (await look(line, { fleetHas: ({ name, vc }) => f(name, vc) })).rows[0].warnings.map((w) => w.code);
  assert.equal((await codes(fleetHas)).includes('os-only-untracked'), true); assert.equal((await codes(M.fleetNames([{ name: 'db9', vcenterId: 'vcD' }]))).includes('os-only-untracked'), false);
});

test('R73L-5 쓰는 서버가 전부 옮기는 중이면 다시 판정은 확인 없이 저장하지 않는다', async () => {
  const id = acct('co5', 'os', 'root', 'OLD-1'); await up(['h51,vcC,,,,10.44.0.1,,co5,central', 'h52,vcC,,,,10.44.0.2,,co5,central']); for (const h of ['10.44.0.1', '10.44.0.2']) fleet.set(h, { root: 'OLD-1' });
  const keys = BM.listBmServersRaw().filter((e) => e.credRef === id).map((e) => `bm:${e.id}`); assert.equal(keys.length, 2); const op = await run('camp-5', keys, { value: NEW }); assert.equal([...(await targets(op)).values()].every((t) => t.state === 'changed'), true); await R.closeOp(op, {});
  const names = keys.map((k) => osOf(k).name); names.forEach((n, i) => hold(n, { os: keys[i] }));
  const { saveAccountChecked } = await import(`${S}/sshaccess/service.js`); const seen = []; const save = async (x) => { const r = await saveAccountChecked(x); seen.push(r.code); return r; };
  const r = await C.rejudgeShared('camp-5', { by: 't', _deps: { saveAccountChecked: save } }); assert.deepEqual([seen, r.updated, r.skipped, pwOf(id)], [['no-verify-server'], 0, 1, 'OLD-1']); assert.equal(JSON.stringify(r.reasons).includes('unchecked-store'), true);
  // 화면에서 손으로 저장하는 길은 예전과 같다(확인할 서버가 없으면 그대로 저장)
  assert.equal((await saveAccountChecked({ input: { id, password: 'HAND-5' }, by: 't' })).ok, true); names.forEach((n) => giveBack(n));
});

test('사본 표지 — 보관 중인 사본과 id 만 같은 다른 서버(자기 비밀번호)에 붙지 않고, 되살리면 새 id 를 따라간다', async () => {
  const REFS = await import(`${S}/bmusage/onboard/refs.js`); const id = acct('ci9', 'idrac', 'root', 'Shared-1'); const ip = '10.45.0.1'; const key = scan(ip, 'TAGKR9', 'vcE', 'Shared-1'); KS.noteAccountCopies(id, [ip]); hold(ip, { idrac: key });
  scan(ip, 'TAGPL9', 'vcC', 'PL-OWN-1'); assert.deepEqual([...IDR.idsOfOtherServer(HOLD.heldEntries('idrac'))], [ip]);
  const before = KS.accountById(id); const input = { id, name: 'ci9', kind: 'idrac', username: 'root', password: 'Shared-2' }; REFS.markBeforeIdracSave(before, input); assert.equal(KS.saveAccount(input, { by: 't' }).ok, true);
  assert.equal(idracOf(key).credCopy || '', '', '남의 서버에 사본 표지가 붙었다'); assert.deepEqual(REFS.idracCopyCounts(id), { copiesMoving: 1 }, '보관한 것 하나만 센다');
  assert.equal(giveBack(ip).ok, true); const back = IDR.loadRegistry().find((e) => e.serviceTag === 'TAGKR9'); assert.notEqual(back.id, ip); assert.deepEqual(KS.accountById(id).copies, [back.id]);
});

test('사본 표지 — 보관 중인 서버와 id 가 같은 다른 서버도 이 계정의 사본이면 둘 다 센다 · 공통 계정을 지정해 올리면 그 서버에도 저장된다', async () => {
  const id = acct('ci10', 'idrac', 'root', 'Shared-3'); const [p, q] = ['10.45.1.1', '10.45.1.2']; const [kp, kq] = [p, q].map((ip, n) => scan(ip, `TAGKR1${n}`, 'vcE', 'Shared-3')); KS.noteAccountCopies(id, [p, q]); hold(p, { idrac: kp }); hold(q, { idrac: kq });
  scan(p, 'TAGPL10', 'vcC', 'Shared-3'); scan(q, 'TAGPL11', 'vcC', 'PL-OWN-2');
  const { ap, rows } = await up(`${q},vcC,https://${q},ci10,TAGPL11,,,,central`); assert.equal(ap.ok, true, JSON.stringify(ap)); assert.deepEqual([rows[0].action, idracOf(kq).password], ['update', 'Shared-3'], JSON.stringify(rows[0].warnings));
  for (const ip of [p, q]) assert.equal(giveBack(ip).ok, true); const back = (tag) => IDR.loadRegistry().find((e) => e.serviceTag === tag).id;
  assert.deepEqual([...KS.accountById(id).copies].sort(), [p, back('TAGKR10'), q, back('TAGKR11')].sort());
});

test('R73L-2 id 까지 같은 다른 서버(이름으로 등록) — 태그가 서로 다르면 둘 다 남긴다', () => {
  const a = addI('app5', '10.42.4.1', { serviceTag: 'TAGEE1', password: 'ONLY-5' }); hold('app5', { idrac: a }); addI('app5', '10.42.4.9', { serviceTag: 'TAGEE2' }); const r = giveBack('app5');
  assert.deepEqual([r.ok, r.twins, IDR.loadRegistry().filter((e) => e.name === 'app5').map((e) => [e.serviceTag, e.password])], [true, 1, [['TAGEE2', 'OLD-1'], ['TAGEE1', 'ONLY-5']]], JSON.stringify(r));
});

test('R73M-2 같은 이름이 둘인 법인 — OS 주소를 바꾸는 행의 안내는 이미 적은 service_tag 를 적으라고 하지 않는다', async () => {
  acct('co6', 'os', 'root', 'O1'); addB('tw6', '10.46.2.1'); addB('tw6', '10.46.2.2'); addI('TW6A', '10.46.1.1', { name: 'tw6', serviceTag: 'TW6A' }); addI('TW6B', '10.46.1.2', { name: 'tw6', serviceTag: 'TW6B' });
  const r = (await look('tw6,vcC,,,TW6B,10.46.2.9,22,co6,central')).rows[0]; assert.equal(r.code, 'existing-conflict'); assert.match(r.reason, /같은 이름의 OS 등록이 둘 이상.*지금 등록된 OS 주소로 적거나/); assert.doesNotMatch(r.reason, /주소나 service_tag/);
  const i = (await look('tw6,vcC,https://10.46.1.9,,,,,,central')).rows[0]; assert.match(i.reason, /같은 이름의 iDRAC 등록이 둘 이상.*지금 주소나 service_tag 를 적거나, 한쪽의 이름을/, JSON.stringify(i));
});

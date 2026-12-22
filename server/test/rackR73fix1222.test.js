// 랙 실장도 — 2026-12-22 73회차 S 축(보안 · 가림): 원장의 비밀번호는 그 값을 확인한 **장비**의 것이다 · 볼 수 없는 법인의 등록이 자기 서버의 판정을 바꾸지 않는다.
//   R73S-1(main v3.92 부터 — 72회차가 덜 덮은 것): 스캔 등록은 id 가 곧 주소라, 장비를 바꿔도(서비스 태그가 다르다) 앞 장비의 원장이 붙었다 — 바꾼 적 없는 장비가 '변경 · 검증됨' 이고, 앞 장비의
//      비밀번호가 새 장비로 갔고, 회차 도중 바뀌면 앞 장비의 새 비밀번호가 다른 법인 서버의 저장 비밀번호를 덮었다.
//   R73S-2(70회차): id = 이름 = 주소인 항목은 엣지 이동을 취소하면 태그가 다른 남의 서버를 '이미 있다' 로 보고 앞 서버와 비밀번호를 버렸다.
//   R73S-3(main v3.92 부터): 재검증이 지운 등록의 옛 주소로 비밀번호를 보냈다.
//   R73S-4(7b 부터): 볼 수 없는 법인에 이름 · 주소가 같은 서버가 있으면 자기 서버의 이름을 바꾸지 못하고 '다른 법인의 서버' 라는 말을 들었다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr73s');
const { E, L, R, O, C, V, DB, IDR, HOLD, store, fleet, sent, targets, run, close, reverify, addI, addB, scan, idracOf, look, hold, giveBack } = G;
after(G.done);
const got = (host) => [...new Set(sent.filter(([h]) => h === host).map((x) => x[2]))];
const cur = async (key) => (await L.currentValue(key, 'root')).value;
const ledgerOf = async (key) => (await V.targetsWithStatus('idrac')).rows.find((r) => r.key === key)?.ledger;

test('R73S-1 접속처 판정 — iDRAC 은 서비스 태그까지, 화이트박스 기본 태그 · 한쪽 없음은 근거가 아니다', () => {
  const ep = (uuid, host = 'https://10.0.0.1') => E.endpointOf('idrac:x', 'idrac', { host, uuid });
  assert.equal(E.endpointChange(ep('TAG1'), ep('TAG2')), 'device'); assert.equal(E.endpointChange(ep('TAG1'), ep('tag1')), '');
  assert.equal(E.endpointChange(ep('TAG1'), ep('')), ''); assert.equal(E.endpointChange(ep('To Be Filled By O.E.M.'), ep('TAG2')), '');
  assert.equal(E.endpointChange(ep('TAG1'), ep('TAG2', 'https://10.0.0.2')), 'addr');
  assert.equal(E.endpointDiffers(ep('TAG1'), ep('TAG2')), true); assert.equal(E.endpointChange(null, ep('TAG1')), null);
});

test('R73S-1 장비를 바꾼 뒤 같은 작전 — 새 장비를 건너뛰지 않고 · 앞 장비의 비밀번호를 보내지 않고 · 앞 값은 이력에 남는다', async () => {
  const ip = '10.31.0.1'; fleet.set(ip, { root: 'OLD-1' }); const key = scan(ip, 'TAGOLD1', 'vcC');
  const op1 = await run('swap', [key]); await close(op1); const first = await cur(key); assert.equal((await targets(op1)).get(key).state, 'changed'); assert.ok(first && first !== 'OLD-1');
  fleet.set(ip, { root: 'NEWBOX-1' }); scan(ip, 'TAGNEW1', 'vcC', 'NEWBOX-1'); sent.length = 0;
  assert.equal((await ledgerOf(key)).moved, 'device');
  const no = await run('swap', [key], { candidates: ['NOPE-1'] }); const x = (await targets(no)).get(key); assert.equal(x.state, 'mismatch'); assert.match(x.detail, /서비스 태그가 다른 장비에서 확인한 값입니다/); await R.closeOp(no, { cancel: true });
  const op2 = await run('swap', [key], { candidates: ['NEWBOX-1'] }); assert.equal((await targets(op2)).get(key).state, 'changed', '한 번도 바꾸지 않은 장비를 이미 끝난 것으로 건너뛰었다');
  assert.equal(got(ip).includes(first), false, '앞 장비의 지금 비밀번호가 새 장비로 갔다');
  assert.equal(idracOf(key).password, await cur(key)); await close(op2);
  assert.ok((await L.ledgerHistory(key, 'root')).some((h) => h.event === 'cur-moved'));
});

test('R73S-1 회차 도중 그 주소에 다른 법인의 장비가 등록되면 그 서버의 저장 비밀번호를 덮지 않는다', async () => {
  const ip = '10.31.0.2'; fleet.set(ip, { root: 'OLD-1' }); const key = scan(ip, 'TAGKR01', 'vcC');
  const op = await run('mid', [key], { during: () => { assert.equal(IDR.removeServer(ip).ok, true); scan(ip, 'TAGPL99', 'vcD', 'PL-OWN-9'); } });
  assert.equal(idracOf(key).password, 'PL-OWN-9'); assert.equal(idracOf(key).vcenterId, 'vcD');
  const t = (await targets(op)).get(key); assert.equal(t.state, 'changed'); assert.match(t.detail, /저장 계정 갱신 안 함\(iDRAC 계정/); await close(op);
});

test('R73S-2 이름이 주소 그대로인 항목 — 태그가 다른 서버가 그 주소에 있어도 되살린 서버와 비밀번호가 남는다', () => {
  const ip = '10.31.0.3'; const key = scan(ip, 'TAGKR03', 'vcE', 'PW-KR-3'); hold(ip, { idrac: key }); scan(ip, 'TAGPL03', 'vcC', 'PW-PL-3');
  const r = giveBack(ip); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.idrac, 1); assert.equal(HOLD.heldEntries('idrac').length, 0);
  assert.deepEqual(IDR.loadRegistry().filter((e) => e.host.endsWith(ip)).map((e) => [e.serviceTag, e.vcenterId, e.password]).sort(), [['TAGKR03', 'vcE', 'PW-KR-3'], ['TAGPL03', 'vcC', 'PW-PL-3']]);
  // 대조: 같은 태그면 같은 서버다 — 하나 더 만들지 않는다
  const ip2 = '10.31.0.4'; const k2 = scan(ip2, 'TAGKR04', 'vcE', 'PW-KR-4'); hold(ip2, { idrac: k2 }); scan(ip2, 'TAGKR04', 'vcC', 'PW-KR-4b');
  giveBack(ip2); assert.equal(IDR.loadRegistry().filter((e) => e.host.endsWith(ip2)).length, 1);
  // 태그를 못 읽은 둘 — 법인이 다르면 이름(= 주소)이 같은 것은 근거가 아니다
  const ip3 = '10.31.0.41'; const k3 = scan(ip3, '', 'vcE', 'PW-KR-41'); hold(ip3, { idrac: k3 }); scan(ip3, '', 'vcC', 'PW-PL-41');
  giveBack(ip3); assert.deepEqual(IDR.loadRegistry().filter((e) => e.host.endsWith(ip3)).map((e) => e.password).sort(), ['PW-KR-41', 'PW-PL-41']);
});

test('R73S-3 재검증 — 지운 등록의 주소로 보내지 않는다 · 엣지로 옮기는 중(보관)인 서버는 본다', async () => {
  const gone = scan('10.31.0.5', 'TAGGONE', 'vcC'); const held = scan('10.31.0.6', 'TAGHELD', 'vcE'); fleet.set('10.31.0.5', { root: 'OLD-1' }); fleet.set('10.31.0.6', { root: 'OLD-1' });
  const op = await run('gone', [gone, held]); await close(op); const mine = await cur(gone);
  IDR.removeServer('10.31.0.5'); addI('TAGNEXT', '10.31.0.5', { password: 'NEXT-1' }); fleet.set('10.31.0.5', { root: 'NEXT-1' }); hold('10.31.0.6', { idrac: held }); sent.length = 0;
  const r = await reverify(op); assert.deepEqual([r.started, r.moved], [1, 1], JSON.stringify(r)); assert.deepEqual(got('10.31.0.5'), [], '지운 서버의 비밀번호가 새 장비로 갔다'); assert.equal(got('10.31.0.6').length, 1);
  const t = await targets(op); assert.equal(t.get(gone).state, 'changed'); assert.match(t.get(gone).detail, /재검증 안 함 — 지금 대상 목록에 없는 서버입니다/); assert.match(t.get(held).detail, /재검증 통과/);
  assert.equal(await L.isStale(gone, 'root'), false); assert.equal(await cur(gone), mine);
  // 뺀 것뿐이면 그 까닭과 대수를 말한다
  HOLD.clearHold?.(); IDR.removeServer('TAGNEXT'); const op2 = await run('gone2', [addI('G2', '10.31.0.7')]); await close(op2); IDR.removeServer('G2');
  assert.match((await reverify(op2)).err, /재검증할 서버가 없습니다 — .*1대는 비밀번호를 보내지 않으려고 뺐습니다/);
});

test('R73S-3 재검증 — 같은 주소의 장비만 바뀌었으면 까닭도 장비라고 말한다', async () => {
  const ip = '10.31.0.8'; fleet.set(ip, { root: 'OLD-1' }); const key = scan(ip, 'TAGDEV1', 'vcC'); const op = await run('dev', [key]); await close(op); scan(ip, 'TAGDEV2', 'vcC', 'X-2'); sent.length = 0;
  assert.ok((await reverify(op)).err); assert.deepEqual(got(ip), []); assert.match((await targets(op)).get(key).detail, /재검증 안 함 — 회차를 만들 때와 장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/);
});

test('R73S-4 볼 수 없는 법인의 같은 이름 · 주소 — 자기 서버의 이름을 바꿀 수 있고, 자기 서버를 남의 것이라고 하지 않는다', async () => {
  const kr = { fullScope: false, ownerTier: false, canView: (v) => v === 'vcC', canWrite: (v) => v === 'vcC' };
  addB('s2', '10.31.1.2'); const line = 's1,vcC,,,,10.31.1.2,22,개별:root,central'; const alone = (await look(line, kr)).rows[0]; assert.equal(alone.action, 'update', JSON.stringify(alone));
  addB('s1', '10.31.1.2', { vcenterId: 'vcD' }); const r = (await look(line, kr)).rows[0];
  assert.deepEqual([r.action, r.code, r.changes, r.warnings.map((w) => w.code)], [alone.action, alone.code, alone.changes, alone.warnings.map((w) => w.code)]); assert.equal(!!r.plan?.hidden, false);
  assert.equal(JSON.stringify(r).includes('다른 법인'), JSON.stringify(alone).includes('다른 법인'));
});

test('VM — 번호가 다른 VM 을 가리키게 되면(vCenter 를 다시 지음) 그 VM 의 전용 계정을 덮지 않는다', async () => {
  const S = await import('../src/gpu/settings.js'); S.saveGpuGuestSettings({ vcenters: { vcC: { username: '', password: '', vms: { 'vcC:vm-9': { username: 'root', password: 'KEEP-1' } } } } });
  const vm = (u) => { store.snapshot = { ...store.snapshot, vms: [{ id: 'vcC:vm-9', name: 'g9', vcenterId: 'vcC', instanceUuid: u }] }; };
  const row = { key: 'vm:vcC:vm-9', vcenterId: 'vcC', family: 'linux', uuid: 'AAAA-1' };
  vm('bbbb-2'); const no = await C.syncStored(row, 'root', 'NEW-1', { opId: 'op-x' }); assert.deepEqual([no.updated, no.skipped.map((s) => s.code)], [[], ['endpoint-moved']]);
  vm('aaaa-1'); assert.deepEqual((await C.syncStored(row, 'root', 'NEW-1', { opId: 'op-x' })).updated.slice(0, 1), ['gpu-guest']);
  vm(''); assert.deepEqual((await C.syncStored(row, 'root', 'NEW-1', { opId: 'op-x' })).updated.slice(0, 1), ['gpu-guest'], '번호를 못 읽은 VM 은 예전처럼');
  store.snapshot = { ...store.snapshot, vms: [] };
});

test('R73S-3 재검증 — VM 은 vCenter 를 거치므로 목록에 잠깐 없어도 본다(번호가 다른 VM 이 되었으면 뺀다)', async () => {
  const at = (u) => { store.snapshot = { ...store.snapshot, vms: u === null ? [] : [{ id: 'vcC:vm-8', name: 'g8', vcenterId: 'vcC', moref: 'vm-8', guestOS: 'Ubuntu Linux (64-bit)', ipAddress: '10.40.9.8', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', instanceUuid: u }] }; };
  at('CCCC-1'); fleet.set('10.40.9.8', { root: 'OLD-1' }); const k = 'vm:vcC:vm-8'; const op = await run('vmre', [k]); assert.equal((await targets(op)).get(k)?.state, 'changed', JSON.stringify((await targets(op)).get(k))); await close(op);
  at(null); assert.deepEqual([(await reverify(op)).started, (await targets(op)).get(k).state], [1, 'changed']); at('DDDD-2'); assert.match((await reverify(op)).err, /지금 재검증할 수 없는 1대/); at(null);
});

test('옛 저장소 되짚기 — 현재 값을 적은 사건이 여럿이고 접속처가 다르면 모름이다', async () => {
  const seed = async (n, host) => { const row = { key: `idrac:${n}`, kind: 'idrac', family: 'device', channel: 'idrac', noChannel: '', name: n, hostName: n, ip: `https://${host}`, port: 0, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root' }; const op = await O.createOp({ campaign: `old-${n}-${host}`, kind: 'idrac', method: 'random', candidates: ['x-1'], accounts: { device: 'root' }, pilotCount: 1 }, { by: 'a', _targets: { rows: [row] } });
    await L.planValues(op.id, 'c', [{ key: row.key, account: 'root', value: 'N-1', name: n, ip: '', corp: 'vcC', kind: 'x' }], { by: 'a' }); await L.markSent(op.id, row.key, 'root'); await L.markCheck(op.id, row.key, 'root', { oldValue: 'O-1' }); await R.closeOp(op.id, { cancel: true }).catch(() => {}); (await DB.pwDb()).run("UPDATE ledger SET phase = 'verified', plan = NULL WHERE key = ?", row.key); };
  await seed('two', '10.31.2.1'); await seed('two', '10.31.2.2'); await seed('one', '10.31.2.3'); await seed('one', '10.31.2.3');
  (await DB.pwDb()).conn.exec('ALTER TABLE ledger DROP COLUMN cur_ep'); DB._closePwDbForTest(); const db = await DB.pwDb();
  const ep = (k) => db.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep; assert.equal(ep('idrac:two'), ''); assert.equal(JSON.parse(ep('idrac:one')).h, 'https://10.31.2.3');
});

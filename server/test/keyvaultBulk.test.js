// 키볼트 단계 3 — 여러 대상을 한 번에 쓰는 길(가져오기의 바탕): ops.bulkOwn · adapters/{vm,idrac,network}.bulk · util/fileUndo.js. 규칙: 판정은 화면의 저장과 같은 함수 · 저장처마다 한 번 쓰기 · 하나라도 거절되거나 못 쓰면 **아무것도 바뀌지 않는다**(파일 바이트까지).
//   B1 베어메탈 · B2 VM(중앙 설정 + 엣지 사본) · B3 iDRAC · B4 네트워크 · B5 파일 되돌리기 · B6 쓰기 횟수
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL; const DIR = process.env.CONFIG_DIR; const at = (f) => path.join(DIR, f);
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const OPS = await import('../src/keyvault/ops.js'); const V = await import('../src/keyvault/view.js'); const VM = await import('../src/keyvault/adapters/vm.js'); const ID = await import('../src/keyvault/adapters/idrac.js'); const NET = await import('../src/keyvault/adapters/network.js'); let poked = 0; ID._setPokeForTest(() => { poked += 1; });
const SPLIT = await import('../src/pwrotate/splitShared.js'); const BM = await import('../src/bmstor/registry.js'); const REG = await import('../src/idrac/registry.js'); const CVP = await import('../src/cvp/registry.js'); const SAN = await import('../src/sanswitch/registry.js'); const G = await import('../src/gpu/settings.js'); const AG = await import('../src/central/agentGpuGuestConfig.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js'); const { fileUndoPoint } = await import('../src/util/fileUndo.js');
DC.addDatacenter({ id: 'dca', name: '한국' }); DC.setVcenterDatacenter('vcA', 'dca'); DC.setVcenterDatacenter('vcE', 'dca');
const vm = (vc, n, guestOS = 'Rocky Linux 9 (64-bit)') => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${n}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS, ipAddress: `10.9.${vc === 'vcA' ? 1 : 2}.${n}` });
fs.writeFileSync(at('vcenters.json'), JSON.stringify({ vcenters: ['vcA', 'vcE'].map((id) => ({ id, name: id, host: 'http://127.0.0.1:9', username: 'a', password: 'b', enabled: true, ...(id === 'vcE' ? { collectMode: 'site', remoteAgent: 'e1' } : {}) })) }));
store.snapshot = { ...store.get(), source: 'live', vcenters: [{ id: 'vcA', name: 'vCenter A', status: 'connected' }, { id: 'vcE', name: 'vCenter E', status: 'connected', collectSource: 'site', collectedBy: 'e1' }], vms: [1, 2, 3].flatMap((n) => [vm('vcA', n), vm('vcE', n)]) };
const bytes = (f) => (fs.existsSync(at(f)) ? fs.readFileSync(at(f), 'latin1') : null); const rowsOf = async (kind) => { V.invalidate(); return (await V.buildScope({ corp: 'dca', kind })).rows; }; const itemsOf = async (kind, inputOf) => (await rowsOf(kind)).map((r) => ({ id: r.ref.slice(r.ref.indexOf(':') + 1), expectAddr: r.expectAddr, input: inputOf(r) }));
/** 이 이름의 파일을 바꿔 넣는 순간 실패시킨다(디스크 가득) · 센다. */
const writes = {}; const failOn = new Set(); const rename = fs.renameSync; fs.renameSync = (a, b) => { const n = path.basename(String(b)); writes[n] = (writes[n] || 0) + 1; if (failOn.has(n)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return rename(a, b); };
const count = (fn) => { for (const k of Object.keys(writes)) delete writes[k]; const r = fn(); return [r, { ...writes }]; };

const bm = [1, 2, 3].map((n) => BM.saveBmServer({ name: `b${n}`, host: `10.80.0.${n}`, username: 'root', password: `Bm#Old${n}`, mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server.id);
test('B1 베어메탈 — 한 번에 저장하고 되돌린다. 한 대라도 거절되면 아무것도 바뀌지 않는다(키볼트의 값까지)', async () => {
  const items = await itemsOf('bm-linux', (r) => ({ auth: 'password', username: 'root', password: `Bm#New-${r.name}` })); assert.equal(items.length, 3); const pw = () => BM.listBmServersRaw().map((s) => s.password); const was = pw();
  assert.throws(() => OPS.bulkOwn(), /busyGate/, '바꾸는 중인지 모르는 채로 쓰지 않는다'); await OPS.readyBusy();
  const b = OPS.bulkOwn(); assert.equal(b.ok, true); for (const it of items) assert.equal(b.judge(it).ok, true); assert.deepEqual(pw(), was, '판정은 쓰지 않는다');
  const [w, n] = count(() => b.commit(items)); assert.equal(w.ok, true); assert.deepEqual(pw(), ['Bm#New-b1', 'Bm#New-b2', 'Bm#New-b3']); assert.ok((n['bm-storage.json'] || 0) <= 1, `등록부는 한 번만 쓴다 — ${n['bm-storage.json']}`);
  assert.equal(w.undo().ok, true); assert.deepEqual(pw(), was);
  for (const [bad, code] of [[{ ...items[1], expectAddr: '10.80.0.99|22|root' }, 'moved'], [{ ...items[1], id: 'nope' }, 'not-found'], [{ ...items[1], input: { auth: 'password', username: 'other', password: '' } }, null], [items[0], 'duplicate'], [{ ...items[1], input: { auth: 'token', token: 'x' } }, null]]) { const r = OPS.bulkOwn().commit([items[0], bad, items[2]]); assert.equal(r.ok, false, JSON.stringify(bad)); if (code) assert.equal(r.code, code); assert.deepEqual(pw(), was, String(code)); }
  failOn.add('bm-storage.json'); try { const r = OPS.bulkOwn().commit(items); assert.equal(r.ok, false); assert.deepEqual(pw(), was, '못 쓰면 그대로'); } finally { failOn.clear(); }
  // 일괄 비밀번호 변경이 바꾸는 중인 서버 — 판정도 쓰기도 거절하고 아무것도 바뀌지 않는다. 판정한 뒤에 시작한 변경도 쓰기가 다시 본다
  const early = OPS.bulkOwn(); assert.equal(early.judge(items[1]).ok, true); const free = await SPLIT.holdServers([{ key: `bm:${items[1].id}` }]);
  try { assert.equal(early.judge(items[1]).code, 'busy'); assert.equal(early.judge(items[0]).ok, true); const r = early.commit(items); assert.equal(r.code, 'busy'); assert.equal(r.id, items[1].id); assert.deepEqual(pw(), was); } finally { free(); }
  assert.equal(OPS.bulkOwn().commit(items).ok, true); assert.deepEqual(pw(), ['Bm#New-b1', 'Bm#New-b2', 'Bm#New-b3']);
  // 묶음에서는 새 키 본문을 받지 않는다(저장된 키의 이름만)
  assert.equal(OPS.bulkOwn().judge({ ...items[0], input: { auth: 'ssh-key', username: 'root', newKey: { privateKey: 'x' } } }).ok, false);
});

test('B2 VM — 중앙 설정과 엣지 배포 사본에 한 번씩. 뒤의 저장처가 실패하면 앞 저장처를 바이트 그대로 되돌리고, 엣지 사본의 메모리도 되돌린다', async () => {
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true, username: 'svc', password: 'Grp#A' }, vcE: { enabled: true, username: 'svc', password: 'Grp#E' } } }); AG.setAssignedGpuGuest('e1', { enabled: true, vcenters: { vcE: { enabled: true, username: 'svc', password: 'Grp#E' } } });
  const items = await itemsOf('vm-linux', (r) => ({ auth: 'password', username: 'svc', password: `Vm#${r.name}` })); assert.equal(items.length, 6); const L0 = bytes('gpu-guest.json'); const E0 = bytes('central-agent-gpu-guest.json'); const mem = () => JSON.stringify(AG.getAssignedGpuGuest('e1')); const M0 = mem();
  const b = VM.bulk(); assert.equal(b.ok, true); for (const it of items) assert.equal(b.judge(it).ok, true, b.judge(it).reason); assert.deepEqual([bytes('gpu-guest.json'), bytes('central-agent-gpu-guest.json')], [L0, E0]);
  const [w, n] = count(() => VM.bulk().commit(items)); assert.equal(w.ok, true, w.reason); assert.equal(n['gpu-guest.json'] <= 1 && n['central-agent-gpu-guest.json'] === 1, true, JSON.stringify(n));
  assert.equal(AG.getAssignedGpuGuest('e1').vcenters.vcE.vms['vcE:vm-1'].password, 'Vm#vcE-g1'); assert.equal(G.loadGpuGuestSettings().vcenters.vcA.vms['vcA:vm-2'].password, 'Vm#vcA-g2');
  assert.equal(w.undo().ok, true); assert.deepEqual([bytes('gpu-guest.json'), bytes('central-agent-gpu-guest.json'), mem()], [L0, E0, M0], '되돌리면 바이트까지 같다');
  for (const f of ['central-agent-gpu-guest.json', 'gpu-guest.json']) { failOn.add(f); let r; try { const once = fs.renameSync; let left = 1; fs.renameSync = (a, z) => { if (path.basename(String(z)) === f && left-- > 0) return once(a, z); return rename(a, z); }; try { r = VM.bulk().commit(items); } finally { fs.renameSync = once; } } finally { failOn.clear(); } assert.equal(r.ok, false, f); assert.match(r.reason, /쓰지 못해 저장하지 않았습니다\.$/); assert.deepEqual([bytes('gpu-guest.json'), bytes('central-agent-gpu-guest.json'), mem()], [L0, E0, M0], f); }
  const r = VM.bulk().commit([items[0], { ...items[1], id: 'vcA:vm-999' }]); assert.deepEqual([r.ok, r.code, r.id], [false, 'not-found', 'vcA:vm-999']); assert.deepEqual([bytes('gpu-guest.json'), bytes('central-agent-gpu-guest.json')], [L0, E0]);
  assert.equal(VM.bulk().commit([]).ok, true);
});

test('B3 iDRAC — 등록부는 한 번만 쓰고 수집도 한 번만 깨운다. 등록부가 한 대라도 받지 않으면 되돌리고 그 장비를 말한다', async () => {
  for (const n of [1, 2, 3]) assert.equal(REG.addServer({ id: `i${n}`, name: `i${n}`, host: `10.70.0.${n}`, username: 'root', password: `Idr#Old${n}`, datacenterId: 'dca' }).ok, true); const items = await itemsOf('idrac', (r) => ({ auth: 'password', username: 'root', password: `Idr#${r.name}` })); assert.equal(items.length, 3); const F0 = bytes('idrac.json'); const pw = () => REG.loadRegistryShared().map((s) => s.password);
  poked = 0; const [w, n] = count(() => ID.bulk().commit(items)); assert.equal(w.ok, true, w.reason); assert.deepEqual([pw(), n['idrac.json'], poked], [['Idr#i1', 'Idr#i2', 'Idr#i3'], 1, 0], '되돌릴 수 있는 동안에는 수집을 깨우지 않는다'); w.done(); assert.equal(poked, 1, '저장이 모두 확정된 뒤에 한 번'); assert.equal(w.undo().ok, true); assert.deepEqual([bytes('idrac.json'), pw()], [F0, ['Idr#Old1', 'Idr#Old2', 'Idr#Old3']]);
  poked = 0; const same = ID.bulk().commit(await itemsOf('idrac', () => ({ auth: 'password', username: 'root', password: 'Idr#Old1' })).then((l) => l.slice(0, 1))); assert.deepEqual([same.ok, bytes('idrac.json')], [true, F0]);
  failOn.add('idrac.json'); try { const r = ID.bulk().commit(items); assert.equal(r.ok, false); assert.deepEqual([bytes('idrac.json'), pw()], [F0, ['Idr#Old1', 'Idr#Old2', 'Idr#Old3']]); } finally { failOn.clear(); }
  const r = ID.bulk().commit([items[0], { ...items[1], expectAddr: 'x' }]); assert.deepEqual([r.code, r.id, bytes('idrac.json')], ['moved', items[1].id, F0]);
});

test('B4 네트워크 — CVP · SAN 을 이어 쓰고, 뒤의 등록부가 실패하면 앞의 것도 되돌린다', async () => {
  CVP.saveServer({ name: 'c1', host: '10.91.0.1', authMode: 'token', token: 'tok-1', agent: '', verifyTls: true, enabled: false, datacenterId: 'dca' }); SAN.saveDevice({ name: 's1', host: '10.92.0.1', type: 'brocade', username: 'admin', password: 'San#1', agent: '', enabled: false, datacenterId: 'dca' });
  const items = await itemsOf('network', (r) => (/^cvp\./.test(r.ref.slice(8)) ? { auth: 'token', token: 'tok-2' } : { auth: 'password', username: 'admin', password: 'San#2' })); assert.equal(items.length, 2); const files = fs.readdirSync(DIR).filter((f) => /cvp|san/i.test(f) && f.endsWith('.json')); const B0 = Object.fromEntries(files.map((f) => [f, bytes(f)])); const now = () => Object.fromEntries(files.map((f) => [f, bytes(f)])); const secrets = () => [CVP.getServerWithSecret(CVP.listServers()[0].id).token, SAN.getDeviceWithSecret(SAN.listDevices()[0].id).password];
  for (const it of items) assert.equal(NET.bulk().judge(it).ok, true); const w = NET.bulk().commit(items); assert.equal(w.ok, true, w.reason); assert.deepEqual(secrets(), ['tok-2', 'San#2']); assert.equal(w.undo().ok, true); assert.deepEqual([now(), secrets()], [B0, ['tok-1', 'San#1']]);
  const sanFile = files.find((f) => /san/i.test(f)); const cvpFile = files.find((f) => /cvp/i.test(f)); const order = items[0].id.startsWith('cvp') ? [cvpFile, sanFile] : [sanFile, cvpFile]; failOn.add(order[1]); try { const r = NET.bulk().commit(items); assert.equal(r.ok, false); } finally { failOn.clear(); } assert.deepEqual([bytes(order[0]), secrets()], [B0[order[0]], ['tok-1', 'San#1']]);
});

test('B5 파일 되돌리기 — 없던 파일은 지우고, 권한과 바이트를 그대로 돌려놓는다. 읽을 수 없으면 시작하지 않는다 · DB 파일은 거절한다', () => {
  const f = at('undo-x.json'); const un = fileUndoPoint(f); fs.writeFileSync(f, 'x'); un(); assert.equal(fs.existsSync(f), false); fs.writeFileSync(f, Buffer.from([0, 255, 10, 13]), { mode: 0o640 }); fs.chmodSync(f, 0o640); const u2 = fileUndoPoint(f); fs.writeFileSync(f, 'yy'); fs.chmodSync(f, 0o600); u2(); assert.deepEqual([...fs.readFileSync(f)], [0, 255, 10, 13]); assert.equal(fs.statSync(f).mode & 0o777, 0o640);
  assert.throws(() => fileUndoPoint(at('keyvault.db')), /SQLite/); fs.rmSync(f); fs.mkdirSync(f); assert.throws(() => fileUndoPoint(f), { code: 'EISDIR' }); fs.rmdirSync(f);
});

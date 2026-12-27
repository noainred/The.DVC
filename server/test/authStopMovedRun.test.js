/**
 * test/authStopMovedRun.test.js — **도는 중에** 접속처를 고쳤을 때(util/authGuard.js '접속처를 고치면').
 *
 *   ⓐ 차례를 기다리던 대상은 고친 접속처로 붙는다 — 주기 시작 때의 목록으로 물으면 한 주기를 건너뛰었다(점검 회차는 일주일).
 *   ⓑ 이미 붙어 있던 대상의 늦은 거부는 새 접속처를 멈추지 않고, 화면에도 '인증 정지' 로 싣지 않는다.
 *   ⓒ 저장에 실패하면(쓰기 오류) 풀리지 않는다 · 자격 지문을 쓰는 다른 자리(진행 중 수집의 열쇠 · 증분 수집 세션)도 겹치는 비밀번호를 가른다.
 * 실제 폴러를 돌린다. 장비는 문서용 주소이고, 그 주소로 가는 연결은 이 파일이 띄운 로컬 SSH 서버(모든 로그인을 거부)로 돌린다 — 바깥 망으로 나가지 않는다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'live'; process.env.SANSW_CONCURRENCY = '1';   // 스위치는 한 대씩 — 뒤의 것이 차례를 기다리게
const DIR = process.env.CONFIG_DIR; const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const PW = 'Right#12345'; const base = { username: 'admin', password: PW };
const P1 = 'Example#00662'; const P2 = 'Example#02000';   // 짧은 지문이 겹치는 짝(지어낸 값 — authStopMoved.test.js 의 전제가 확인한다)
const must = (r) => { assert.ok(r && r.ok !== false, JSON.stringify(r)); return r; };

/* ── 로그인을 모두 거부하는 로컬 SSH 서버 + 문서용 주소를 그리로 돌리는 연결 ── */
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {}); c.on('authentication', (ctx) => (ctx.method === 'none' ? ctx.reject(['password', 'keyboard-interactive']) : ctx.reject())); });
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); }); const PORT = srv.address().port;
// 로그인을 받아 주는 장비 하나 — 문서용 주소의 2022 포트만 이리로 온다(아이실론 `isi status` 에 답한다)
const okSrv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {}); c.on('authentication', (ctx) => (ctx.method === 'password' && ctx.password === PW ? ctx.accept() : ctx.reject(['password']))); c.on('ready', () => c.on('session', (accept) => accept().on('exec', (acc, _no, info) => { const ch = acc(); ch.write(info.command === 'isi status' ? ISI_STATUS : ''); ch.exit(0); ch.end(); }))); });
const ISI_STATUS = `Cluster Name: isi-demo
Cluster Health:     [  OK ]
Cluster Storage:  HDD                 SSD Storage
Size:             100.0T (100.0T Raw) 0 (0 Raw)
Used:             40.0T (40%)         0 (n/a)
Avail:            60.0T (60%)         0 (n/a)

                   Health  Throughput (bps)  HDD Storage      SSD Storage
ID |IP Address     |DASR |  In   Out  Total| Used / Size     |Used / Size
---+---------------+-----+-----+-----+-----+-----------------+-----------------
  1|192.0.2.91     | OK  |  0  |  0  |  0  |40.0T/100.0T( 40%)|(No Storage SSDs)
`;
await new Promise((r) => { okSrv.listen(0, '127.0.0.1', r); }); const OK_PORT = okSrv.address().port;
const tries = []; let onTry = () => {}; const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = (Array.isArray(args[0]) ? args[0][0] : args[0]) || {}; const host = String(o.host || args[1] || '');
  if (!/^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(host)) return real.apply(this, args);
  const at = `${host}:${o.port}`; tries.push(at); onTry(at);
  return real.call(this, { host: '127.0.0.1', port: Number(o.port) === 2022 ? OK_PORT : PORT });
};
after(() => { net.Socket.prototype.connect = real; return Promise.all([srv, okSrv].map((x) => new Promise((r) => { x.close(r); }))); });
/** fn 을 도는 동안 간 접속처(같은 곳은 한 번만). */
const placesOf = async (fn, hook = () => {}) => { tries.length = 0; onTry = hook; const w = console.warn; const said = []; console.warn = (m) => said.push(String(m)); try { await fn(); } finally { console.warn = w; onTry = () => {}; } return { at: [...new Set(tries)], said: said.join('\n') }; };

test('① GPU 물리 서버 — 도는 사이 고친 접속처: 차례를 기다리던 서버는 새 주소로 한 번 · 이미 붙은 서버의 늦은 거부는 새 포트를 멈추지 않는다', async () => {
  const GR = await import('../src/gpu/physicalRegistry.js'); const GP = await import('../src/gpu/physicalPoller.js'); const { getPhysicalGpu } = await import('../src/gpu/physicalStore.js'); const { gpuAuthGuard: G } = await import('../src/gpu/sshCollect.js');
  (await import('../src/gpu/settings.js')).saveGpuGuestSettings({ concurrency: 1 });
  must(GR.addPhysical({ id: 'g-a', name: 'a', host: '192.0.2.41', port: 22, ...base })); must(GR.addPhysical({ id: 'g-b', name: 'b', host: '192.0.2.42', port: 22, ...base }));
  const stop = (id) => { const s = GR.getPhysicalRaw(id); return G.peekAuthStop({ id: `phys|${id}`, username: s.username, password: s.password, host: s.host, port: s.port })?.attempts ?? null; };
  const b = GR.getPhysicalRaw('g-b'); G.markAuthStopped('phys|g-b', { id: 'phys|g-b', username: b.username, password: b.password, host: b.host, port: b.port }, '거부'); assert.equal(stop('g-b'), 1);
  let moved = false; const r = await placesOf(() => GP.pollPhysicalOnce(), () => { if (moved) return; moved = true; must(GR.updatePhysical('g-a', { port: 2222, ...base })); must(GR.updatePhysical('g-b', { host: '192.0.2.44', ...base })); });
  assert.deepEqual(r.at, ['192.0.2.41:22', '192.0.2.44:22'], '기다리던 서버는 이번 주기에 새 주소로 붙는다'); assert.equal(stop('g-a'), null, '옛 포트의 늦은 거부'); assert.equal(getPhysicalGpu('g-a')?.authStopped, undefined, '멈추지 않았는데 멈췄다고 하지 않는다'); assert.match(r.said, /고치기 전 접속처의 인증 거부/); assert.doesNotMatch(r.said, /정지\(0회\)/);
  assert.equal(stop('g-b'), 1, '새 주소에서도 거부됐다'); assert.equal(getPhysicalGpu('g-b')?.authStopped?.attempts, 1);
  assert.deepEqual((await placesOf(() => GP.pollPhysicalOnce())).at, ['192.0.2.41:2222'], '다음 주기 — 고친 포트로'); assert.deepEqual((await placesOf(() => GP.pollPhysicalOnce())).at, [], '둘 다 거부됐다 — 저장이 없으면 다시 붙지 않는다');
  // 도는 사이 지운 서버 — 이미 뺀 접속처로 로그인하지 않고 '인증 정지' 도 아니다
  must(GR.updatePhysical('g-a', { host: '192.0.2.45', ...base })); must(GR.updatePhysical('g-b', { host: '192.0.2.46', ...base })); let gone = false; let last;
  assert.deepEqual((await placesOf(async () => { last = await GP.pollPhysicalOnce(); }, () => { if (!gone) { gone = true; must(GR.removePhysical('g-b')); } })).at, ['192.0.2.45:2222']); assert.equal(last.authStopped, 0, JSON.stringify(last));
  must(GR.removePhysical('g-a'));
});

test('② 스토리지 — 도는 사이 고친 접속처: 기다리던 장비는 새 주소로 한 번 · 늦은 거부는 새 주소를 멈추지 않고 스냅샷에 인증 정지를 싣지 않는다', async () => {
  const R = await import('../src/storage/registry.js'); const P = await import('../src/storage/poller.js'); const { storageAuthGuard: G } = await import('../src/storage/authGuard.js'); const { localSnapshots } = await import('../src/storage/store.js'); const getSnapshot = (id) => localSnapshots().find((s) => s.deviceId === id);
  const save = (o) => { const r = must(R.saveDevice({ type: 'isilon', collectMethod: 'ssh', sshPort: 22, ...base, ...o })); return o.id || r.id || r.device?.id || R.listDevices().at(-1).id; };
  const [a, x, y, z] = [51, 52, 53, 54].map((n) => save({ name: `n${n}`, host: `192.0.2.${n}` })); const cur = (id) => R.getDeviceWithSecret(id); const stop = (id) => G.peekAuthStop(cur(id))?.attempts ?? null;
  G.markAuthStopped(z, cur(z), '거부'); let moved = false;
  const r = await placesOf(() => P.pollStorageOnce(), () => { if (moved) return; moved = true; save({ id: a, name: 'n51', host: '192.0.2.61' }); save({ id: z, name: 'n54', host: '192.0.2.64' }); });
  assert.deepEqual(r.at.sort(), ['192.0.2.51:22', '192.0.2.52:22', '192.0.2.53:22', '192.0.2.64:22'], '기다리던 장비는 이번 주기에 새 주소로 붙는다');
  assert.deepEqual([a, x, y, z].map(stop), [null, 1, 1, 1]); assert.equal(getSnapshot(a)?.extra?.authStopped, undefined, '멈추지 않은 장비'); assert.equal(getSnapshot(x)?.extra?.authStopped?.attempts, 1);
  assert.deepEqual((await placesOf(() => P.pollStorageOnce())).at, ['192.0.2.61:22']); assert.deepEqual((await placesOf(() => P.pollStorageOnce())).at, []);
  // 진행 중 수집의 열쇠 — 겹치는 비밀번호로 고친 뒤 '지금 수집' 이 낡은 수집을 새 결과로 읽지 않게
  assert.notEqual(P.collectKeyOf({ ...cur(a), password: P1 }), P.collectKeyOf({ ...cur(a), password: P2 })); assert.equal(P.collectKeyOf(cur(a)), P.collectKeyOf({ ...cur(a) }));
  for (const id of [a, x, y, z]) R.deleteDevice(id);
  // 기다리는 사이 지운 장비 — 로그인하지 않고, 인증 정지로도 실패로도 세지 않는다
  const four = [71, 72, 73, 74].map((n) => save({ name: `n${n}`, host: `192.0.2.${n}` })); let gone = false; let last;
  const q = await placesOf(async () => { last = await P.pollStorageOnce(); }, () => { if (!gone) { gone = true; R.deleteDevice(four[3]); } }); assert.ok(!q.at.includes('192.0.2.74:22'), JSON.stringify(q.at)); assert.deepEqual([last.authStopped || 0, last.movedSkipped], [0, 1], JSON.stringify(last)); for (const id of four) R.deleteDevice(id);
});

test('②-2 SAN 스위치 — 기다리는 사이 지운 스위치는 로그인하지 않고, 인증 정지로도 실패로도 세지 않는다 · 실패한 연결 시험은 정지를 풀지 않는다', async () => {
  const R = await import('../src/sanswitch/registry.js'); const P = await import('../src/sanswitch/poller.js'); const { sanAuthGuard: G } = await import('../src/sanswitch/authGuard.js');
  const [a, b] = [75, 76].map((n) => { const r = must(R.saveDevice({ name: `s${n}`, type: 'brocade', host: `192.0.2.${n}`, sshPort: 22, ...base })); return r.id || r.device?.id || R.listDevices().at(-1).id; }); let gone = false; let last;
  const r = await placesOf(async () => { last = await P.pollSanSwitchOnce(); }, () => { if (!gone) { gone = true; R.deleteDevice(b); } }); assert.deepEqual(r.at, ['192.0.2.75:22']); const st = last?.at ? last : P.sanSwitchPollerStatus?.() || last; assert.deepEqual([st.authStopped, st.movedSkipped], [0, 1], JSON.stringify(st));
  assert.equal(G.peekAuthStop(R.getDeviceWithSecret(a))?.attempts, 1); let t; await placesOf(async () => { t = await P.testDeviceConnection(R.getDeviceWithSecret(a)); }); assert.equal(t.ok, false); assert.equal(t.authStopCleared, undefined); assert.ok(G.peekAuthStop(R.getDeviceWithSecret(a)), '거부된 시험'); R.deleteDevice(a);
});

test('②-5 스토리지 · SAN — 수집 방식을 바꿔 연결 테스트가 통한 뒤 그대로 저장하면 다음 주기부터 수집한다(화면이 부르는 라우트 그대로) · 시험하지 않았거나 실패했으면 그대로 멈춘다', async () => {
  const express = (await import('express')).default; const { registerStorageMon } = await import('../src/routes/api/storageMon.js'); const R = await import('../src/storage/registry.js'); const { storageAuthGuard: G } = await import('../src/storage/authGuard.js'); const P = await import('../src/storage/poller.js');
  const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = { username: 'a', role: 'admin', scope: { all: true, vcenterIds: null } }; next(); }); const api = express.Router(); registerStorageMon(api); app.use('/api', api);
  const web = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); }); const post = async (p, body) => { const r = await fetch(`http://127.0.0.1:${web.address().port}/api${p}`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; };
  const form = { type: 'isilon', name: 'iso', host: '192.0.2.91', username: 'admin', agent: '', collectMethod: 'api', sshPort: 2022 }; const ssh = { ...form, collectMethod: 'ssh' };
  try {
    for (const [why, tested, resumes] of [['시험하지 않고 저장', null, false], ['실패한 시험 뒤 저장', { ...ssh, sshPort: 22 }, false], ['통한 시험 뒤 저장', ssh, true]]) {
      G._resetForTest(); const made = await post('/tools/storage/devices', { ...form, password: PW }); assert.equal(made.s, 201, JSON.stringify(made)); const { id } = made.j.device; const cur = () => R.getDeviceWithSecret(id);
      G.markAuthStopped(id, cur(), 'HTTP 401'); assert.deepEqual((await placesOf(() => P.pollStorageOnce())).at, [], '전제 — 멈췄다');
      // 수정 화면은 비밀번호 칸을 비워 보낸다(기존 유지)
      if (tested) { let t; await placesOf(async () => { t = await post('/tools/storage/test', { ...tested, id, password: '' }); }); assert.equal(t.j.ok, resumes, JSON.stringify(t.j)); assert.equal(t.j.authStopCleared, undefined, '아직 저장하지 않았다'); assert.equal(G.peekAuthStop(cur())?.attempts, 1, '시험만으로는 저장된 값의 정지를 풀지 않는다'); }
      const saved = await post('/tools/storage/devices', { ...ssh, id, password: '' }); assert.equal(saved.s, 201, JSON.stringify(saved)); assert.deepEqual([cur().collectMethod, cur().password], ['ssh', PW]);
      const went = (await placesOf(() => P.pollStorageOnce())).at; assert.deepEqual(resumes ? went.filter((x) => x === '192.0.2.91:2022') : went, resumes ? ['192.0.2.91:2022'] : [], why); assert.equal(G.peekAuthStop(cur())?.attempts ?? null, resumes ? null : 1, why); R.deleteDevice(id);
    }
  } finally { await new Promise((r) => { web.close(r); web.closeAllConnections?.(); }); G._resetForTest(); }
  // SAN — 연결 테스트가 쓰는 정규화(normalizeDeviceInput)와 등록부에 저장된 모양이 같은 값으로 읽힌다
  const SW = await import('../src/sanswitch/registry.js'); const { sanAuthGuard: SG } = await import('../src/sanswitch/authGuard.js'); const f = { type: 'brocade', name: 'sw', host: '192.0.2.92', username: 'admin', agent: '', collectMethod: 'rest', httpsPort: '8443', sshPort: '' };
  must(SW.saveDevice({ ...f, password: PW })); const { id } = SW.listDevices().at(-1); const cur = () => SW.getDeviceWithSecret(id); const to = { ...f, collectMethod: 'ssh' };
  for (const [tested, stays] of [[false, true], [true, false]]) { SG._resetForTest(); must(SW.saveDevice({ ...f, id })); SG.markAuthStopped(id, cur(), 'HTTP 401'); if (tested) assert.equal(SG.clearByTest({ ...SW.normalizeDeviceInput(to), id, password: PW }, cur()), false); must(SW.saveDevice({ ...to, id })); assert.equal(cur().collectMethod === 'rest', false); assert.equal(!!SG.authStopFor(cur()), stays, `시험 ${tested}`); }
  SW.deleteDevice(id); SG._resetForTest();
});

test('②-3 CVP — 기다리는 사이 지운 서버는 붙지 않고, 인증 정지로도 실패로도 세지 않는다', async () => {
  const R = await import('../src/cvp/registry.js'); const P = await import('../src/cvp/poller.js'); const { saveSettings } = await import('../src/cvp/settings.js'); must(saveSettings({ enabled: true, concurrency: 1 }));
  for (const n of [77, 78]) must(R.saveServer({ name: `c${n}`, authMode: 'password', host: `192.0.2.${n}`, ...base })); const [a, b] = R.listServers().map((s) => s.id); let gone = false; let last;
  const r = await placesOf(async () => { last = await P.pollCvpOnce(); }, () => { if (!gone) { gone = true; R.deleteServer(b); } });
  assert.deepEqual(r.at, ['192.0.2.77:443']); assert.deepEqual([last.total, last.failed, last.authStopped, last.movedSkipped], [2, 1, 0, 1], JSON.stringify(last)); assert.equal(P.cvpPollerStatus().movedSkipped, 1); R.deleteServer(a);
  await P.pollCvpOnce(); assert.equal(P.cvpPollerStatus().movedSkipped, undefined, '다음 주기에는 남지 않는다');
});

test('②-4 아이실론 디렉터리 — 조사하는 사이 접속처를 고쳤으면 인증 정지로 적지 않는다(메일이 멈췄다고 하지 않게) · 진짜 거부는 그대로 멈춘다', async () => {
  const C = await import('../src/isidu/collect.js'); const R = await import('../src/storage/registry.js'); C.authGuard._resetForTest(); const save = (host, id) => { const r = must(R.saveDevice({ ...(id ? { id } : {}), name: 'iso', type: 'isilon', host, ...base })); return id || r.id || r.device?.id || R.listDevices().at(-1).id; };
  const dev = save('192.0.2.81'); const S = await import('../src/isidu/settings.js'); const { ssrfBlockReason } = await import('../src/util/ssrfBlock.js');
  const put = (port = 22) => must(S.saveSettings({ targets: [{ id: 't-run', auth: 'device', deviceId: dev, port, path: '/ifs/a' }] }, { devices: R.listDevices(), agents: [], dcs: [], pickAgent: () => ({ value: '' }), pickDatacenter: () => ({ value: '' }), ssrfBlockReason })); put();
  const t = (o = {}) => ({ ...S.resolveTarget(S.loadSettings().targets.find((x) => x.id === 't-run'), { devices: R.listDevices() }), ...o }); const collect = async (x, hook, o = {}) => { let out; const r = await placesOf(async () => { out = await C.collectTarget(x, o); }, hook); return { ...r, out }; };
  for (const detach of [true, false]) {
    save('192.0.2.81', dev); C.authGuard._resetForTest(); const late = await collect(t({ detach }), () => save('192.0.2.82', dev)); assert.deepEqual(late.at, ['192.0.2.81:22']); assert.deepEqual([late.out.ok, late.out.kind, late.out.authStopped], [false, 'moved', undefined], JSON.stringify(late.out)); assert.doesNotMatch(late.out.error, /멈췄/); assert.equal(await C.authStopOf(t()), null);
    const real = await collect(t({ detach })); assert.deepEqual([real.at[0], real.out.kind], ['192.0.2.82:22', 'auth'], '새 주소로 붙어 거부됐다'); assert.equal((await C.authStopOf(t())).attempts, 1); const stop = await collect(t({ detach })); assert.deepEqual([stop.at, stop.out.kind, stop.out.authStopped], [[], 'auth', true]);
  }
  // 실행이 쥔 사본이 고치기 전 포트다 — 로그인하지 않는다(예전에는 '인증 정지' 로 적었다)
  C.authGuard._resetForTest(); put(2222); const held = t(); put(22); const skip = await collect(held); assert.deepEqual([held.port, skip.at, skip.out.kind, skip.out.authStopped], [2222, [], 'moved', undefined]); assert.equal((await collect(held, undefined, { manual: true })).at[0], '192.0.2.82:2222', '수동 실행은 막지 않는다');
  S.saveSettings({ targets: [] }, {}); R.deleteDevice(dev); assert.ok(C.FAIL_KINDS.includes('moved'));
});

test('③ vCenter 증분 수집 세션 — 실패 뒤 쉬는 동안 겹치는 비밀번호로 고쳐도 바로 다시 연다', async () => {
  const U = await import('../src/vcenter/updateSession.js'); const vc = { id: 'vc-u', host: 'https://192.0.2.70', username: 'mon', password: P1 }; let made = 0; const open = (v) => U.inventoryViaUpdates(v, ['VirtualMachine'], [{ type: 'VirtualMachine', paths: ['name'] }], { makeClient: () => { made += 1; throw new Error('열기 실패'); } });
  await assert.rejects(open(vc)); const n = made; assert.ok(n >= 1); await assert.rejects(open(vc)); assert.equal(made, n, '같은 값 — 쉰다'); await assert.rejects(open({ ...vc, password: P2 })); assert.ok(made > n, '고친 값 — 다시 연다'); await U.closeAllUpdateSessions();
});

test('④ iDRAC 대역 스캔 — 등록된 장비의 주소를 고쳤으면 옛 주소에서 멈춘 기록으로 새 주소를 건너뛰지 않는다', async () => {
  const REG = await import('../src/idrac/registry.js'); const { idracAuthDev } = await import('../src/idrac/authDev.js'); const { createAuthGuard } = await import('../src/util/authGuard.js');
  const entry = (host) => { const cur = REG.loadRegistry().map((s) => s.id); if (cur.length) must(REG.removeServersBatch(cur)); must(REG.importServers([{ id: 'srv-1', name: 's', host, ...base }])); return REG.loadRegistry().find((s) => s.id === 'srv-1'); };
  // 폴러가 멈춘 기록 — 폴러의 가드는 처음 물을 때 파일을 읽는다(이 파일의 다른 시험은 iDRAC 을 쓰지 않는다)
  const old = entry('192.0.2.80'); const G = createAuthGuard({ file: 'idrac-auth-stops.json' }); G.markAuthStopped('srv-1', idracAuthDev(old), '거부');
  const SA = await import('../src/idrac/scanAuth.js'); const skip = (ip) => SA.makeScanAuthPolicy({ rangeId: 'r1', ...base, periodic: true }).skip(ip);
  assert.equal(skip('192.0.2.80'), 'registered', '전제 — 멈춘 장비는 건너뛴다'); entry('192.0.2.81'); assert.equal(skip('192.0.2.81'), null, '주소를 고쳤다');
});

test('⑤ 쓰기에 실패한 저장은 정지를 풀지 않는다 — 등록부에는 옛 접속처가 남아 있다', async () => {
  const SW = await import('../src/sanswitch/registry.js'); const { sanAuthGuard } = await import('../src/sanswitch/authGuard.js'); const PR = await import('../src/pdu/registry.js'); const { pduAuthGuard } = await import('../src/pdu/authGuard.js'); const CR = await import('../src/cvp/registry.js'); const CP = await import('../src/cvp/poller.js');
  const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard } = await import('../src/vcenter/restClient.js'); const { loadVcenterConfig } = await import('../src/config.js'); const NR = await import('../src/nsx/registry.js'); const { nsxAuthGuard } = await import('../src/nsx/client.js'); const HZ = await import('../src/horizon/horizon.js'); const { horizonAuthGuard } = await import('../src/horizon/authGuard.js');
  const GR = await import('../src/gpu/physicalRegistry.js'); const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
  const loc = { location: { city: 'x', country: 'KR', lat: 1, lng: 1 } }; const url = (h) => `https://${h}`;
  const T = [
    ['SAN', sanAuthGuard, (h, id) => SW.saveDevice({ ...(id ? { id } : {}), name: 'n', type: 'brocade', host: h, ...base }), () => SW.getDeviceWithSecret(SW.listDevices()[0].id)],
    ['PDU', pduAuthGuard, (h, id) => PR.saveDevice({ ...(id ? { id } : {}), name: 'n', host: h, ...base }), () => PR.getDeviceWithSecret(PR.listDevices()[0].id)],
    ['CVP', CP.cvpAuthGuard, (h, id) => CR.saveServer({ ...(id ? { id } : {}), name: 'n', authMode: 'password', host: h, ...base }), () => CP.credOf(CR.getServerWithSecret(CR.listServers()[0].id))],
    ['vCenter', vcAuthGuard, (h, id) => (id ? VR.updateVcenter(id, { id, name: 'n', host: url(h), ...base, ...loc }) : VR.addVcenter({ id: 'vc-w', name: 'n', host: url(h), ...base, ...loc })), () => loadVcenterConfig().vcenters.find((v) => v.id === 'vc-w')],
    ['NSX', nsxAuthGuard, (h, id) => (id ? NR.updateManager(id, { id, name: 'n', host: url(h), ...base }) : NR.addManager({ id: 'nsx-w', name: 'n', host: url(h), ...base })), () => NR.loadRegistry().find((m) => m.id === 'nsx-w')],
    ['Horizon', horizonAuthGuard, (h) => HZ.upsertHorizon({ id: 'hz-w', name: 'n', host: url(h), domain: 'corp', ...base }), () => HZ.loadHorizon().find((s) => s.id === 'hz-w')],
    ['GPU 물리 서버', gpuAuthGuard, (h, id) => (id ? GR.updatePhysical('g-w', { host: h, ...base }) : GR.addPhysical({ id: 'g-w', name: 'n', host: h, port: 22, ...base })), () => { const s = GR.getPhysicalRaw('g-w'); return { ...s, id: 'phys|g-w', rawId: 'g-w' }; }],
  ];
  for (const [name, G, save, now] of T) {
    must(save('192.0.2.91')); const d = now(); G.markAuthStopped(d.id, d, '거부'); const rename = fs.renameSync; fs.renameSync = () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); };
    let ok = false; try { const r = save('192.0.2.92', d.rawId || d.id); ok = r?.ok !== false; } catch { /* 저장 실패 */ } finally { fs.renameSync = rename; }
    assert.equal(ok, false, `${name} 전제 — 저장이 실패했다`); assert.match(String(now().host), /192\.0\.2\.91/, name); assert.equal(G.authStopFor(now())?.attempts, 1, `${name} — 저장 실패로는 풀리지 않는다`);
    must(save('192.0.2.92', d.rawId || d.id)); assert.equal(G.authStopFor(now()), null, `${name} — 다시 저장하면 풀린다`);
  }
});

test('⑥ 차례가 온 순간의 등록부 — 목록을 오래 쥐는 수집기는 currentVcenter 로 다시 읽는다', async () => {
  const { currentVcenter, loadVcenterConfig } = await import('../src/config.js'); const F = path.join(DIR, 'vcenters.json'); const put = (...v) => fs.writeFileSync(F, JSON.stringify({ vcenters: v }));
  put({ id: 'v1', name: 'n', host: 'https://192.0.2.95', ...base }); const old = loadVcenterConfig().vcenters[0]; put({ id: 'v1', name: 'n', host: 'https://192.0.2.96', ...base }); assert.equal(currentVcenter(old).host, 'https://192.0.2.96'); put({ id: 'v2', name: 'n', host: 'https://192.0.2.97', ...base }); assert.equal(currentVcenter(old), old, '빠졌으면 받은 사본'); assert.equal(currentVcenter(null), null);
  for (const [f, ask] of [['logs/poller.js', 'vcAuthGuard.authStopFor(vc)'], ['veeam/snapCollector.js', 'vcAuthGuard.authStopFor(vc)'], ['inventory/osScanner.js', 'await scanVcenter(vc,']]) { const c = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')); const i = c.indexOf('currentVcenter(listed)'); assert.ok(i > 0 && c.lastIndexOf(ask) > i, `${f} — 다시 읽은 뒤에 정지를 묻는다`); }
  for (const f of ['storage/inspect/runner.js', 'storage/nodeLoadPoller.js', 'storage/poller.js']) { const c = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')); for (const m of c.matchAll(/(?<![\w.])authStopFor\(([^;]*?)\)(?:\)|;)/g)) assert.match(m[1], /^getDeviceWithSecret\(/, `${f} — ${m[0]}`); }
});

test('⑦ vCenter 주 수집 — 도는 사이 주소를 고치고 옛 주소의 연결이 끊겨도 스냅샷에 인증 정지를 싣지 않는다(연결 실패를 인증 정지로 부르지 않게)', async () => {
  const { store } = await import('../src/store.js'); const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { loadVcenterConfig } = await import('../src/config.js'); const F = path.join(DIR, 'vcenters.json'); fs.rmSync(F, { force: true });
  const b = (h) => ({ id: 'vc-r', name: 'n', host: `https://${h}`, ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } }); must(VR.addVcenter(b('192.0.2.98'))); const now = () => loadVcenterConfig().vcenters.find((v) => v.id === 'vc-r'); let moved = false;
  const r = await placesOf(() => store.refresh(), () => { if (moved) return; moved = true; must(VR.updateVcenter('vc-r', b('192.0.2.99'))); }); assert.ok(r.at.includes('192.0.2.98:443'), JSON.stringify(r.at));
  const row = () => store.get().vcenters.find((v) => v.id === 'vc-r'); assert.equal(row()?.authStopped, undefined, JSON.stringify(row()?.authStopped)); assert.doesNotMatch(r.said, /정지\(0회\)|인증 실패로 주기 수집 정지/); assert.equal(G.peekAuthStop(now()), null);
  store.vcLast.delete('vc-r');   // 주기가 돌아왔다
  const n = await placesOf(() => store.refresh()); assert.ok(n.at.includes('192.0.2.99:443'), `다음 주기 — 새 주소로: ${JSON.stringify(n.at)}`); must(VR.removeVcenter('vc-r')); fs.rmSync(F, { force: true });
});

test('⑧ 보조 수집기(부하 추이 · 현재 사용자 · 게스트 디스크 · GPU 게스트) — 차례가 온 순간의 vCenter 로 붙고, 옛 주소의 늦은 거부는 새 주소를 멈추지 않는다', async () => {
  const { vcTurn, noteVcRejected } = await import('../src/vcenter/authStopGate.js'); const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { loadVcenterConfig } = await import('../src/config.js'); const F = path.join(DIR, 'vcenters.json');
  fs.writeFileSync(F, JSON.stringify({ vcenters: [] })); G._resetForTest(); const loc = { location: { city: 'x', country: 'KR', lat: 1, lng: 1 } }; const b = (h, o = {}) => ({ id: 'vc-t', name: 'n', host: `https://${h}`, ...base, ...loc, ...o }); const now = () => loadVcenterConfig().vcenters.find((v) => v.id === 'vc-t');
  must(VR.addVcenter(b('192.0.2.101'))); const listed = now(); assert.equal(vcTurn(listed).vc.host, 'https://192.0.2.101');
  must(VR.updateVcenter('vc-t', b('192.0.2.102'))); const turn = vcTurn(listed); assert.equal(turn.vc?.host, 'https://192.0.2.102', '기다리는 사이 고쳤다 — 새 주소로');
  const late = noteVcRejected(listed, '거부'); assert.equal(late.authStopped, undefined); assert.ok(late.error && late.log); assert.equal(G.peekAuthStop(now()), null, '옛 주소의 늦은 거부');
  const rej = noteVcRejected(turn.vc, '거부'); assert.equal(rej.authStopped.attempts, 1); assert.equal(vcTurn(listed).why, 'auth-stopped'); assert.equal(vcTurn(listed).stop.attempts, 1); assert.equal(vcTurn(listed, { manual: true }).vc?.host, 'https://192.0.2.102', '수동은 막지 않는다');
  must(VR.updateVcenter('vc-t', b('192.0.2.102', { enabled: false }))); assert.equal(vcTurn(listed, { manual: true }).why, 'disabled'); must(VR.removeVcenter('vc-t')); assert.equal(vcTurn(listed, { manual: true }).why, 'not-registered', '빠진 vCenter 에는 붙지 않는다');
  // 등록부를 못 읽는 동안 — 받은 사본 그대로 간다(빠진 것이 아니다) · 그 사본이 고치기 전 접속처면 붙지 않되 인증 정지가 아니다
  must(VR.addVcenter(b('192.0.2.103'))); const was = now(); must(VR.updateVcenter('vc-t', b('192.0.2.104'))); const cur = now(); const read = fs.readFileSync; fs.readFileSync = (f, ...o) => { if (String(f) === F) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return read(f, ...o); };
  try { const { lastVcenterConfigText, noteVcenterConfigText } = await import('../src/config.js'); const text = lastVcenterConfigText(F); noteVcenterConfigText(F, null); assert.equal(vcTurn(cur).vc, cur); assert.deepEqual(vcTurn(was), { why: 'moved' }); if (text) noteVcenterConfigText(F, text); } finally { fs.readFileSync = read; }
  must(VR.removeVcenter('vc-t')); fs.rmSync(F, { force: true });
  // 네 수집기 모두 로그인 바로 앞에서 다시 읽는다
  for (const f of ['vmseries/poller.js', 'curuser/poller.js', 'guestdisk/poller.js']) { const c = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')); assert.match(c, /vcTurn\(/, f); assert.doesNotMatch(c, /vcAuthGuard\.markAuthStopped/, `${f} — 거부는 noteVcRejected 로`); }
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'gpu/poller.js'), 'utf8')), /isMovedStop\(vcStop\)/); assert.match(stripComments(fs.readFileSync(path.join(SRC, 'gpu/poller.js'), 'utf8')), /const regNow = loadVcenterConfig\(\);\s*const vc = \(regNow\.readError \? reg : regNow\.vcenters \|\| \[\]\)\.find/, 'GPU 게스트 — vCenter 마다 다시 읽는다');
});

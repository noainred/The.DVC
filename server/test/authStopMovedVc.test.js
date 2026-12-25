/**
 * test/authStopMovedVc.test.js — 주 수집과 같은 vCenter 계정을 쓰는 보조 수집기(부하 추이 · 현재 사용자 · 게스트 디스크 · 이벤트 로그)가 **도는 중에** 주소를 고쳤을 때(vcenter/authStopGate.js vcTurn).
 *
 *   주기 시작 때의 목록으로 붙으면, 기다리는 사이 고친 vCenter 의 **옛 주소**에 로그인하고 그 거부가 새 주소까지 멈췄다(재현).
 * 실제 수집 함수를 돌린다(한 번에 한 vCenter — 뒤의 것이 기다리게). 문서용 주소로 가는 연결은 이 파일이 띄운 가짜 vCenter(모든 로그인을 거부)로 돌린다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fault, startFakeVcenter } from './_fakeVcenter.js';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; process.env.VMSERIES_MIN_FREE_GB = '0';
for (const k of ['VMSERIES_CONCURRENCY', 'GUESTDISK_CONCURRENCY', 'VCLOGS_CONCURRENCY']) process.env[k] = '1';
const F = path.join(process.env.CONFIG_DIR, 'vcenters.json');
const fake = await startFakeVcenter({ login: () => [500, fault('Cannot complete login due to an incorrect user name or password.', 'InvalidLogin')] });
const tries = []; let onTry = () => {}; const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = (Array.isArray(args[0]) ? args[0][0] : args[0]) || {}; const host = String(o.host || args[1] || '');
  if (!host.startsWith('192.0.2.')) return real.apply(this, args);
  if (!tries.includes(host)) tries.push(host);
  onTry(host); return real.call(this, { host: '127.0.0.1', port: fake.port });
};
after(async () => { net.Socket.prototype.connect = real; await fake.close(); });

const { loadVcenterConfig } = await import('../src/config.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { store } = await import('../src/store.js');
const VR = await import('../src/vcenter/registry.js');
const body = (id, host) => ({ id, name: id, host: `http://${host}`, username: 'admin', password: 'Right#12345', location: { city: 'x', country: 'KR', lat: 1, lng: 1 } });
const must = (r) => { assert.ok(r && r.ok !== false, JSON.stringify(r)); return r; };
const now = (id) => loadVcenterConfig().vcenters.find((v) => v.id === id); const stop = (id) => G.peekAuthStop(now(id))?.attempts ?? null;
const vm = (vc) => ({ id: `${vc}:vm-1`, name: `w-${vc}`, vcenterId: vc, folder: '/F', guestOS: 'Microsoft Windows 11 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'toolsOk', toolsRunningStatus: 'guestToolsRunning', cpuCount: 2, memMB: 4096, host: 'h' });
const ids = ['vc-a', 'vc-b']; store.get = () => ({ source: 'live', vcenters: ids.map((id) => ({ id, name: id, collectSource: 'direct' })), vms: ids.map(vm), hosts: [] });
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };

let net10 = 0;   // 돌릴 때마다 다른 주소 — 같은 주소면 남아 있는 연결(keep-alive)을 다시 써서 붙은 곳을 셀 수 없다
/** 두 vCenter 로 한 번 돌린다 — 앞의 것이 붙는 순간 둘 다 주소를 고친다. */
const movedRun = async (name, run) => {
  net10 += 10; const h = (n) => `192.0.2.${net10 + n}`;
  fs.writeFileSync(F, JSON.stringify({ vcenters: [] })); G._resetForTest(); must(VR.addVcenter(body('vc-a', h(1)))); must(VR.addVcenter(body('vc-b', h(2))));
  tries.length = 0; let moved = false; onTry = () => { if (moved) return; moved = true; must(VR.updateVcenter('vc-a', body('vc-a', h(3)))); must(VR.updateVcenter('vc-b', body('vc-b', h(4)))); };
  const r = await quiet(run); onTry = () => {};
  assert.deepEqual(tries, [h(1), h(4)], `${name} — 기다리던 vCenter 는 고친 주소로 붙는다: ${JSON.stringify(r)?.slice(0, 400)}`);
  assert.equal(stop('vc-a'), null, `${name} — 옛 주소의 늦은 거부는 새 주소를 멈추지 않는다`); assert.equal(stop('vc-b'), 1, `${name} — 새 주소에서도 거부됐다`);
  return { r, next: h(3) };
};
const errOf = (r, id) => r.errors.find((e) => e.vcenterId === id);

test('① 부하 추이 · 현재 사용자 · 게스트 디스크 — 기다리던 vCenter 는 고친 주소로 붙고, 옛 주소의 늦은 거부는 인증 정지로 싣지 않는다', async () => {
  const VS = await import('../src/vmseries/settings.js'); const CU = await import('../src/curuser/settings.js'); VS.saveVmSeriesSettings({ enabled: true, scope: 'all' });
  CU.save({ enabled: true, concurrency: 1, vcenters: Object.fromEntries(ids.map((id) => [id, { enabled: true, folders: ['/F'], includeSubfolders: true }])) });
  for (const [name, run] of [['부하 추이', (await import('../src/vmseries/poller.js')).runVmSeriesNow], ['현재 사용자', (await import('../src/curuser/poller.js')).runCurUserNow], ['게스트 디스크', (await import('../src/guestdisk/poller.js')).runGuestDiskNow]]) {
    const { r, next } = await movedRun(name, () => run('schedule')); assert.equal(errOf(r, 'vc-a').authStopped, undefined, `${name} ${JSON.stringify(r.errors)}`); assert.match(errOf(r, 'vc-a').error, /고치기 전 접속처/); assert.equal(errOf(r, 'vc-b').authStopped.attempts, 1, name);
    tries.length = 0; await quiet(() => run('schedule')); assert.deepEqual(tries, [next], `${name} 다음 주기 — 고친 주소로 한 번 · 거부된 쪽은 붙지 않는다`);
  }
});

test('② 이벤트 로그 — 고친 주소로 붙고, 기다리는 사이 빠진 vCenter 를 인증 정지로 세지 않는다', async () => {
  const L = await import('../src/logs/poller.js'); const S = await import('../src/logs/settings.js'); S.saveLogSettings({ enabled: true });
  const { r } = await movedRun('이벤트 로그', () => L.pollLogsOnce()); assert.deepEqual((r.authRejected || []).map((x) => x.vcenterId), ['vc-b'], JSON.stringify(r).slice(0, 600));
  fs.writeFileSync(F, JSON.stringify({ vcenters: [] })); G._resetForTest(); must(VR.addVcenter(body('vc-a', '192.0.2.201'))); must(VR.addVcenter(body('vc-b', '192.0.2.202'))); let gone = false; tries.length = 0;
  onTry = () => { if (!gone) { gone = true; must(VR.removeVcenter('vc-b')); } }; const q = await quiet(() => L.pollLogsOnce()); onTry = () => {}; assert.deepEqual(tries, ['192.0.2.201']); assert.equal((q.authStopped || []).includes('vc-b'), false, JSON.stringify(q).slice(0, 600));
});

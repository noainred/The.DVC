/**
 * iDRAC 대역 스캔이 서버마다 다른 비밀번호로 바꾼 장비의 저장된 계정을 덮지 않는다.
 *  수정 전: 서비스 루트는 답하고 로그인 단계에서 답하지 않거나 끊긴 장비를 ‘로그인 성공’ 으로 읽어, 병합 등록이 그 장비의 계정을 대역 공통 계정으로 덮었다(재현).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RF = await import('../src/idrac/redfish.js');
const REG = await import('../src/idrac/registry.js');
const JOBS = await import('../src/central/idracScanJobs.js');
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const servers = []; const dirs = [];
after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 임시 폴더 — 정리 실패가 시험 결과를 바꾸지 않는다 */ } } });

/** 서비스 루트는 늘 답하고, 로그인이 필요한 경로는 mode 대로 답하는 가짜 iDRAC. */
async function bmc(mode, hpe = false) {
  const srv = http.createServer((q, s) => {
    s.setHeader('content-type', 'application/json');
    if (q.url.replace(/\/$/, '') === '/redfish/v1') return s.end(JSON.stringify(hpe ? { Oem: { Hpe: {} }, Product: 'ProLiant DL380 Gen10' } : { Vendor: 'Dell', Oem: { Dell: {} }, Name: 'iDRAC' }));
    if (mode === 'reset') return q.socket.destroy();
    if (mode === 'slow') return undefined;
    if (mode === 'deny') { s.statusCode = 401; return s.end('{}'); }
    if (mode === '503') { s.statusCode = 503; return s.end('{}'); }
    if (q.url.startsWith('/redfish/v1/Systems/')) { if (mode === 'half') { s.statusCode = 500; return s.end('{}'); } return s.end(JSON.stringify({ Model: 'PowerEdge R750', Manufacturer: 'Dell Inc.', SKU: 'TAG1', HostName: 'esx-1' })); }
    return s.end(JSON.stringify({ Members: [{ '@odata.id': '/redfish/v1/Systems/1' }] }));
  });
  servers.push(srv); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${srv.address().port}`;
}

test('식별: 로그인 단계에서 답하지 않음 · 끊김 · 503 은 발견이지만 ‘로그인 확인 못 함’ 이다', async () => {
  for (const mode of ['slow', 'reset', '503']) {
    const r = await RF.probeIdrac(await bmc(mode), 'root', 'Range-Common#1', 400);
    assert.equal(r.ok, true, mode); assert.equal(r.isIdrac, true, mode); assert.equal(r.authFailed, false, mode);
    assert.equal(r.loginUnknown, true, `${mode}: 수정 전에는 통과한 것과 구분할 수 없었다`);
  }
  const ok = await RF.probeIdrac(await bmc('ok'), 'root', 'x', 2000);
  assert.equal('loginUnknown' in ok, false); assert.equal(ok.serviceTag, 'TAG1');
  const half = await RF.probeIdrac(await bmc('half'), 'root', 'x', 2000);
  assert.equal('loginUnknown' in half, false, '로그인은 통했고 상세만 못 읽었다');
  const deny = await RF.probeIdrac(await bmc('deny'), 'root', 'x', 2000);
  assert.equal(deny.authFailed, true); assert.equal('loginUnknown' in deny, false, '거부는 거부다');
});

const row = (id) => REG.loadRegistry().find((s) => s.id === id);
const seed = () => REG.importServers([{ id: '10.9.0.5', name: 'esx-5', host: '10.9.0.5', username: 'root', password: 'Rand0m-A!', serviceTag: 'KEEP5', hostNames: ['esx-5'], datacenterId: 'DC1' }], 'replace');

test('등록: 로그인을 확인하지 못한 발견은 저장된 계정 · 이름 · 서비스태그를 바꾸지 않는다(병합 · 법인 교체 · 전체 교체)', () => {
  for (const mode of ['merge', 'replace-datacenter', 'replace']) {
    seed();
    const r = REG.registerScanned([{ ip: '10.9.0.5', vendor: 'dell', loginUnknown: true }, { ip: '10.9.0.6', vendor: 'dell', loginUnknown: true }], 'root', 'Range-Common#1', mode, '', 'DC1', { scanRangeId: 'r1', scanRanges: '10.9.0.0/24' });
    assert.equal(r.ok, true, mode); assert.equal(r.keptCreds, 1, mode);
    const a = row('10.9.0.5');
    assert.equal(a.password, 'Rand0m-A!', `${mode}: 수정 전에는 대역 공통 비밀번호로 덮였다`);
    assert.equal(a.username, 'root'); assert.equal(a.name, 'esx-5'); assert.equal(a.serviceTag, 'KEEP5'); assert.deepEqual(a.hostNames, ['esx-5']);
    assert.equal(a.scanRangeId, 'r1', '발견했다는 것(대역 표지)은 적는다');
    assert.equal(row('10.9.0.6').password, 'Range-Common#1', '처음 보는 장비는 대역 계정으로 등록한다(지금처럼)');
  }
});

test('등록: 로그인이 확인된 발견은 지금처럼 대역 계정으로 바꾼다(대역 계정을 새로 정한 경우)', () => {
  seed();
  const r = REG.registerScanned([{ ip: '10.9.0.5', vendor: 'dell', serviceTag: 'NEW5', hostName: 'esx-5' }], 'svc', 'New-Range#2', 'merge', '', 'DC1', { scanRangeId: 'r1' });
  assert.equal(r.ok, true); assert.equal('keptCreds' in r, false);
  const a = row('10.9.0.5'); assert.equal(a.username, 'svc'); assert.equal(a.password, 'New-Range#2'); assert.equal(a.serviceTag, 'NEW5');
});

test('엣지 회신 정제: 표지와 대수가 남는다(빠지면 중앙에서 누른 등록이 계정을 덮는다)', () => {
  const o = JOBS.sanitizeIdracScanData({ found: [{ ip: '10.9.0.5', vendor: 'dell', loginUnknown: true }, { ip: '10.9.0.6', vendor: 'dell', loginUnknown: 'yes' }], loginUnknown: 1, loginUnknownIps: ['10.9.0.5', { x: 1 }] });
  assert.equal(o.found[0].loginUnknown, true); assert.equal('loginUnknown' in o.found[1], false, '참(true)만 받는다');
  assert.equal(o.loginUnknown, 1); assert.deepEqual(o.loginUnknownIps, ['10.9.0.5']);
  assert.equal(JOBS.sanitizeIdracScanData({ found: [] }).loginUnknown, null, '옛 엣지는 모름(0 이 아니다)');
});

test('실제 스캔 → 등록: 로그인 못 본 장비는 계정이 그대로고, 인증 정지 기록도 풀리지 않는다', async () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'scanlu-')); dirs.push(cfg);
  const u = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href);
  const names = Object.keys(await import('../src/idrac/redfish.js'));
  const stub = '{' + names.map((n) => `${JSON.stringify(n)}: ${n === 'probeIdrac' ? 'async (ip) => globalThis.__probe[ip]' : (/^[A-Z_]+$/.test(n) ? '0' : "() => { throw new Error('stub'); }")}`).join(', ') + '}';
  const script = `
    import { mock } from 'node:test';
    const dell = { ok: true, isIdrac: true, vendor: 'dell', redfish: true, authFailed: false };
    globalThis.__probe = { '10.9.0.5': { ...dell, loginUnknown: true }, '10.9.0.6': { ...dell, serviceTag: 'T6', hostName: 'esx-6' }, '10.9.0.7': { ok: true, isIdrac: false, vendor: 'unknown', redfish: false, loginUnknown: true } };
    mock.module(${u('idrac/redfish.js')}, { namedExports: ${stub} });
    console.warn = () => {}; console.log = () => {};
    const reg = await import(${u('idrac/registry.js')});
    const { scanAuthGuard, scanStopId, makeScanAuthPolicy } = await import(${u('idrac/scanAuth.js')});
    const { scanForIdracs } = await import(${u('idrac/scan.js')});
    reg.importServers(['10.9.0.5', '10.9.0.6'].map((ip) => ({ id: ip, name: 'n' + ip, host: ip, username: 'root', password: 'Rand-' + ip })), 'merge');
    const cred = { username: 'root', password: 'Range#1' };
    for (const ip of ['10.9.0.5', '10.9.0.6', '10.9.0.7']) scanAuthGuard.markAuthStopped(scanStopId('r1', ip), { id: scanStopId('r1', ip), ...cred }, 'x');
    const scan = await scanForIdracs({ ips: '10.9.0.5\\n10.9.0.6\\n10.9.0.7', ...cred, authPolicy: makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: false }) });
    reg.registerScanned(scan.found, cred.username, cred.password, 'merge', '', '', { scanRangeId: 'r1', auto: true });
    const stops = Object.fromEntries(['10.9.0.5', '10.9.0.6', '10.9.0.7'].map((ip) => [ip, Boolean(scanAuthGuard.peekAuthStop({ id: scanStopId('r1', ip), ...cred }))]));
    process.stdout.write('\\n@@' + JSON.stringify({ n: scan.loginUnknown, ips: scan.loginUnknownIps, foundCount: scan.foundCount, pw: Object.fromEntries(reg.loadRegistry().map((s) => [s.id, s.password])), stops }));
  `;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--experimental-sqlite', '--input-type=module', '-e', script], { env: { ...process.env, CONFIG_DIR: cfg, NODE_NO_WARNINGS: '1' }, encoding: 'utf8', timeout: 60_000 });
  const i = String(res.stdout).lastIndexOf('@@'); assert.ok(i >= 0, `자식 실패: ${res.stderr}`);
  const r = JSON.parse(res.stdout.slice(i + 2));
  assert.equal(r.n, 1); assert.deepEqual(r.ips, ['10.9.0.5']); assert.equal(r.foundCount, 2);
  assert.equal(r.pw['10.9.0.5'], 'Rand-10.9.0.5'); assert.equal(r.pw['10.9.0.6'], 'Range#1');
  assert.deepEqual(r.stops, { '10.9.0.5': true, '10.9.0.6': false, '10.9.0.7': true }, '로그인이 통한 장비만 정지가 풀린다');
});

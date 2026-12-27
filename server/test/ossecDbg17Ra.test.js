/**
 * v3.12x OS 보안 점검 — 디버깅 17회차 R-a 묶음 회귀(계정 장부 코어 · GPU 수집 경로 · SSH 실행). 근거: 16회차 반증 R(R16-M1 · M2 · L2 ~ L6 · C-1) · 사용자 결정(12-22).
 *
 *  결정1 R16-M1  확인을 보내지 못한 SSH 거부는 '판정 대기'(ssh| 사유 머리) — 다음 폴은 SSH 없이 게스트 작업 확인 하나만(자리가 있을 때만) · 받아들이면 확인 통함 · 거부면 vm| ·
 *                행 글 SSH_PENDING_TEXT · 진단 sshPendingVms · sshHeldKindOf(약속).
 *  결정2 C-1     #C 멈춤에서 이 프로세스에서 SSH 로 통한 VM 은 뺀다(문은 지난다) · 멈춤 안에 들인 그 VM 이 거부하면 그때 모두 멈춘다.
 *  결정4 R16-L5  어디서도 통한 적 없는 계정은 그 vCenter 의 거부 로그온 수(되풀이 포함)가 VC_REPEAT_MAX 에 닿아도 그 vCenter 를 멈춘다.
 *  R16-M2        forgetVm(약속 — pwrotate credsync 가 부른다) · 확인 고리의 credsOf(지금 저장 계정 키가 다르면 후보에서 뺀다).
 *  P-1           acctBlockOf(약속 — 읽기 전용).
 *  R16-L2        부분 성공 뒤 k-i 는 비밀번호를 묻는 프롬프트에만 답한다(OTP · 코드 · 토큰은 보내지 않고 끝냄).
 *  R16-L3        sshPwSent 는 그 IP 의 짝(두 IP — 접속 함수를 가로채 둘째 주소를 흉내).
 *  R16-L4        변이 A3(none 로그인이 SSH 문을 엶) · Q11(받아들인 뒤에도 기다림)을 잡는다.
 *  R16-L6        같은 이름 · 다른 암호의 키마다 기록 갈래 자리(비밀번호 파생 값 없음).
 *
 * 가짜 sshd 는 이 기계의 루프백이 아닌 IPv4 에 띄운다(폴러가 루프백을 SSH 대상으로 받지 않는다) — 없으면 그 장면은 건너뛴다(사유를 남긴다).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 가짜 vCenter 가 127.0.0.1 에 산다
process.env.SSH_HOSTKEY_POLICY = 'observe';  // 가짜 sshd 의 키(관찰 모드)
const DIR = process.env.CONFIG_DIR;
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

const ACCT = await import('../src/ossec/acctGate.js');
const SC = await import('../src/gpu/sshCollect.js');
const { gpuAuthGuard, guestAccountStopDev, gpuSshStopDev } = SC;
const SX = await import('../src/proxy/sshExec.js');
const { store } = await import('../src/store.js');
const OSS = await import('../src/inventory/osScanner.js');
const GPU = await import('../src/gpu/poller.js');
const GS = await import('../src/security/guestScanScheduler.js');
const ssh2 = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');   // ssh2 가 스스로 만든 열쇠는 약 0.3% 를 읽지 못한다(16회차 W keyflake)
const { stripComments } = await import('./_stripComments.js');

/* ── 가짜 vCenter(SOAP) — VM(moref)마다 bad(계정 거부) · tools(게스트 작업 못 함) · nvOk(nvidia-smi 결과) · 확인 호출을 VM 마다 센다 ── */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
const NV_CSV = '37, 12, 2048, 81920, Disabled, 45\n';
const sv = { bad: new Set(), tools: new Set(), nvOk: new Set(), rejByUser: {}, valByVm: {}, valRejByVm: {}, valVms: [] };
const svReset = () => { sv.bad.clear(); sv.tools.clear(); sv.nvOk.clear(); sv.rejByUser = {}; sv.valByVm = {}; sv.valRejByVm = {}; sv.valVms = []; };
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const UNAVAILABLE = () => FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.');
const INVALID_LOGIN = () => FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.');
const srv = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (code, xml) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(xml); };
  if (req.url.startsWith('/up')) { res.writeHead(200); res.end(); return; }
  if (req.url.startsWith('/down')) { const q = new URL(req.url, 'http://x').searchParams; const p = q.get('p') || ''; res.writeHead(200); res.end(!p.endsWith('.out') ? '' : sv.nvOk.has(q.get('vm') || '') ? NV_CSV : OS_OUT); return; }
  if (req.url !== '/sdk') { res.writeHead(404); res.end(); return; }
  if (body.includes('<RetrieveServiceContent')) return send(200, SC_XML);
  if (body.includes('<Login ')) return send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>'));
  if (body.includes('<Logout ')) return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>'));
  const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
  const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
  if (body.includes('ValidateCredentialsInGuest')) {
    sv.valByVm[vm] = (sv.valByVm[vm] || 0) + 1; sv.valVms.push(vm);
    if (sv.tools.has(vm)) return send(500, UNAVAILABLE());
    if (sv.bad.has(vm)) { sv.valRejByVm[vm] = (sv.valRejByVm[vm] || 0) + 1; return send(500, INVALID_LOGIN()); }
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    if (sv.tools.has(vm)) return send(500, UNAVAILABLE());
    if (sv.bad.has(vm)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; return send(500, INVALID_LOGIN()); }
    const host = `http://127.0.0.1:${srv.address().port}`;
    if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?vm=${encodeURIComponent(vm)}</returnval></InitiateFileTransferToGuestResponse>`));
    if (op === 'StartProgramInGuest') return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>'));
    if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
    if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(sv.nvOk.has(vm) ? NV_CSV : OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?vm=${encodeURIComponent(vm)}&amp;p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
    return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
  }
  if (body.includes('GuestOperationsManager')) return send(200, GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

/* ── 가짜 sshd(GPU 길 — 루프백이 아닌 IPv4) — beh(username, password, method) → 'accept' | 'reject' | 'none'(none 을 받아 줌) | 'stall'(답하지 않음) ── */
const LOCAL_IP = (() => { for (const v of Object.values(os.networkInterfaces())) for (const a of v || []) if (a && a.family === 'IPv4' && !a.internal && SC.usableIp(a.address)) return a.address; return null; })();
const NO_IP = LOCAL_IP ? false : '이 기계에 루프백이 아닌 IPv4 가 없어 GPU SSH 장면을 건너뜀(폴러는 루프백을 SSH 대상으로 받지 않는다)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sd = { beh: () => 'reject', pw: 0, byUser: {}, logins: 0, inNow: 0, maxIn: 0, nvOut: NV_CSV, execMs: 0, rejMs: 0 };
const sdReset = (beh = () => 'reject') => { Object.assign(sd, { beh, pw: 0, byUser: {}, logins: 0, inNow: 0, maxIn: 0, nvOut: NV_CSV, execMs: 0, rejMs: 0 }); };
const hostKey = ed25519Key().pem;
const mkSshd = (behOf) => new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  let live = false;
  client.on('authentication', async (ctx) => {
    const b = behOf(ctx.username, ctx.password, ctx.method);
    if (ctx.method === 'none') return b === 'none' ? (sd.logins += 1, ctx.accept()) : ctx.reject(['password']);
    if (ctx.method === 'password') {
      sd.pw += 1; sd.byUser[ctx.username] = (sd.byUser[ctx.username] || 0) + 1;
      if (b === 'stall') return;
      if (b === 'accept') { sd.logins += 1; return ctx.accept(); }
      if (sd.rejMs) await sleep(sd.rejMs);
      return ctx.reject(['password']);
    }
    return ctx.reject(['password']);
  });
  client.on('ready', () => {
    live = true; sd.inNow += 1; sd.maxIn = Math.max(sd.maxIn, sd.inNow);
    client.on('session', (accept) => { const s = accept(); s.on('exec', async (acc, _r, info) => { const st = acc(); if (sd.execMs) await sleep(sd.execMs); st.write(/nvidia-smi/.test(info.command) ? sd.nvOut : ''); st.exit(0); st.end(); }); });
  });
  client.on('close', () => { if (live) { live = false; sd.inNow -= 1; } });
  client.on('error', () => {});
});
const sshd = mkSshd((u, p, m) => sd.beh(u, p, m));
if (LOCAL_IP) { await new Promise((r) => sshd.listen(0, LOCAL_IP, r)); test.after(() => new Promise((r) => sshd.close(() => r()))); }
const SSH_PORT = LOCAL_IP ? sshd.address().port : 22;

/* ── 세상 ── */
const T = 60_000;
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(3, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: `${vc}-h1`, ...o });
const gpuRow = (vc, n, o = {}) => vmRow(vc, n, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, ipAddress: LOCAL_IP || '192.0.2.250', ...o });
const moOf = (v) => v.id.split(':')[1];
/** 등록부 · GPU 게스트 설정 · 스냅샷을 한 번에. perVm — vCenter → (VM id → { username, password }). */
function world(vcs, vms, cr, { method = 'ssh', perVm = null, enabled = vcs, conc = 4 } = {}) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: method, sshPort: SSH_PORT, concurrency: conc, timeoutMs: 5000,
    vcenters: Object.fromEntries(vcs.map((vc) => [vc, { enabled: enabled.includes(vc), ...cr, ...(perVm?.[vc] ? { vms: perVm[vc] } : {}) }])) }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), vms, hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
}
const fresh = () => { gpuAuthGuard._resetForTest(); GS.guestScanAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest(); GPU._resetGpuSshHoldForTest(); svReset(); sdReset(); GPU._setGpuTargetRandomForTest(() => 0.5); };
const kindAt = (vc, cr) => ACCT.acctStopKind(ACCT.peekAcctStop(gpuAuthGuard, guestAccountStopDev, vc, cr));
const vmRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop({ id: `vm|${vc}|${vmId}`, username: cr.username, password: cr.password });
const sshRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop(gpuSshStopDev(vc, vmId, cr));
const diagOf = (vc) => GPU.getGpuGuestDiag().vcenters.find((d) => d.vcId === vc);
const rowOf = (vc, v) => diagOf(vc).results.find((x) => x.vm === v.name);
const osScanCfg = (scope) => { fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope, maxVms: 100, concurrency: 4, rescanDays: 0 })); OSS._resetOsScanSettingsCacheForTest(); };
/** 폴러의 차례(acctGate shuffleTargets · 같은 난수) — 장면의 역할을 차례로 나눈다. */
const orderOf = (vms, r) => ACCT.shuffleTargets([...vms], () => r);

/* ── 코어 하네스(가짜 가드) ── */
const BASE = Math.floor(Date.now() / 3_600_000) * 3_600_000;
function memGuard(clock) {
  const book = new Map();
  const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const p = book.get(id); const same = p?.h === hash(dev); const r = { since: same ? p.since : clock(), at: clock(), attempts: (same ? p.attempts : 0) + 1, reason, h: hash(dev) }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
const authE = () => Object.assign(new Error('게스트 로그인 실패'), { guestAuth: true });
/** 대상 하나(세 도구의 호출 차례 그대로) — ok 면 통함 · 아니면 거부. */
async function target(run, vc, vm, cr, ok, { manual = false } = {}) {
  if (!manual) run.periodic(vc, cr); else run.manualProbation(vc, cr);
  const g = run.gateOf(cr);
  const rel = await run.acquire(g, vc);
  try {
    if (!manual && run.periodic(vc, cr).skip) return 'skip';
    if (run.blockedWhy(g, vc, cr)) return 'skip';
    const gen0 = run.begin(g, vc, cr);
    try {
      if (ok) { run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); return 'ok'; }
      await run.reject(g, vc, '게스트 로그인 실패', vm); return 'rej';
    } finally { await run.end(g, vc); }
  } finally { rel(); }
}

/* ══════════════════ 사용자 결정 4 · R16-L5 — 어디서도 통한 적 없는 계정의 vCenter 멈춤(되풀이 포함 VC_REPEAT_MAX) ══════════════════ */
test('결정4 R16-L5 — VM 둘 · 수동 누름 다섯 번: 예전 [2,2,2,2,2] 합 10 → [2,2,0,0,0] 합 4 · 그 vCenter 만 멈춤 · 식힘 뒤 누르면 거부 1 에서 다시 멈춤', async () => {
  assert.equal(ACCT.VC_REPEAT_MAX, 4);
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'svc-press', password: 'bad' };
  const per = [];
  for (let press = 0; press < 5; press += 1) {
    const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, manual: true, now: () => now, validate: async () => { throw authE(); } });
    let n = 0;
    for (const vm of ['vm1', 'vm2']) if ((await target(run, 'A', vm, cr, false, { manual: true })) === 'rej') n += 1;
    run.close(); per.push(n); now += T;
  }
  assert.deepEqual(per, [2, 2, 0, 0, 0]);
  assert.equal(ACCT.acctStopKind(G.book.get('acct|A|svc-press')), 'vc-only', '그 vCenter 만(계정 전체가 아니다)');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null);
  // 식힘(30분) 뒤 수동 누름 — 첫 거부에서 다시 멈춘다(되풀이 셈이 이어진다 — 근거 없음과 같이)
  now += 31 * T;
  const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, manual: true, now: () => now, validate: async () => { throw authE(); } });
  const r = [];
  for (const vm of ['vm1', 'vm2']) r.push(await target(run, 'A', vm, cr, false, { manual: true }));
  run.close();
  assert.deepEqual(r, ['rej', 'skip']);
});

test('결정4 — 서로 다른 VM 3 규칙은 그대로 · 통한 적 있는 계정에는 되풀이 규칙을 쓰지 않는다(그 vCenter 의 셈은 서로 다른 VM)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'svc-3', password: 'bad' };
  let run = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, validate: async () => { throw authE(); } });
  const r1 = []; for (const vm of ['a1', 'a2', 'a3', 'a4']) r1.push(await target(run, 'A', vm, cr, false)); run.close();
  assert.deepEqual(r1, ['rej', 'rej', 'rej', 'skip'], '서로 다른 VM 3 → 그 vCenter 멈춤(예전과 같다)');
  // 통한 적 있는 계정 — 같은 VM 을 겹친 수동 실행이 네 번 두드려도(서로 다른 VM 1) 그 vCenter 를 멈추지 않는다(셈은 서로 다른 VM · 계정 셈은 확인으로)
  ACCT._resetAcctMemoryForTest();
  const cr2 = { username: 'svc-ok', password: 'pw' };
  run = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, sessionOf: () => ({}), validate: async () => true });
  await target(run, 'B', 'b0', cr2, true); run.close();
  for (let i = 0; i < 4; i += 1) { run = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, manual: true, now: () => now, sessionOf: () => ({}), validate: async () => true }); await target(run, 'B', 'b9', cr2, false, { manual: true }); run.close(); now += T; }
  assert.equal(ACCT.acctStopKind(G.book.get('acct|B|svc-ok')), null, '통한 적 있는 계정은 되풀이로 그 vCenter 를 멈추지 않는다');
});

/* 무작위 겹침(코어) — SSH 길(channelRejected · 확인 호출)과 게스트 길(reject)을 섞은 실행 다섯 · 수동 · 주기 섞음 · 같은 VM 되풀이 */
const lcg = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const turns = (k) => new Promise((r) => { let n = Math.max(0, k | 0); const step = () => (n-- > 0 ? setImmediate(step) : r()); step(); });
async function randScenario(seed, { single = false, ssh = 0.6 } = {}) {
  ACCT._resetAcctMemoryForTest();
  const rnd = lcg(seed);
  const now = BASE; const guard = memGuard(() => now);
  const cr = { username: 'svc-rand', password: 'bad' };
  const vcs = single ? ['A'] : ['A', 'B'];
  let fails = 0; const perVc = {};
  const bump = (vc) => { fails += 1; perVc[vc] = (perVc[vc] || 0) + 1; };
  const vmStops = new Set(); const work = [];
  for (let r = 0; r < 5; r += 1) {
    const manual = rnd() < 0.5;
    const run = ACCT.createAcctRun({ concurrency: 1 + Math.floor(rnd() * 4), guard, stopDev: stopDevOf, manual, now: () => now, validate: async () => { bump('confirm'); await turns(Math.floor(rnd() * 5)); throw authE(); }, sessionOf: () => ({}) });
    const targets = Array.from({ length: 6 }, () => ({ vc: vcs[Math.floor(rnd() * vcs.length)], vm: `vm${Math.floor(rnd() * 20)}`, viaSsh: rnd() < ssh, d1: Math.floor(rnd() * 6), d2: Math.floor(rnd() * 6) }));
    work.push((async () => {
      await turns(Math.floor(rnd() * 4));
      await Promise.all(targets.map(async (t) => {
        if (!manual) run.periodic(t.vc, cr); else run.manualProbation(t.vc, cr);
        const g = run.gateOf(cr);
        const rel = await run.acquire(g, t.vc);
        try {
          if (!manual && run.periodic(t.vc, cr).skip) return;
          if (run.blockedWhy(g, t.vc, cr)) return;
          if (!manual && vmStops.has(`${t.vc}|${t.vm}`)) return;
          run.begin(g, t.vc, cr);
          try {
            await turns(t.d1);
            vmStops.add(`${t.vc}|${t.vm}`);
            bump(t.vc);
            if (t.viaSsh) await run.channelRejected(g, t.vc, cr, { vmId: t.vm, msg: 'ssh', check: async () => { bump(t.vc); await turns(t.d2); throw authE(); } });
            else await run.reject(g, t.vc, 'guest', t.vm);
          } finally { await run.end(g, t.vc); }
        } finally { rel(); }
      }));
      run.close();
    })());
  }
  await Promise.all(work);
  return { fails, perVc };
}
test('결정4 상한(무작위 겹침 · 코어) — 어디서도 안 통하는 계정: vCenter 둘 ≤ 4 · vCenter 하나 ≤ VC_REPEAT_MAX(예전 같은 VM 되풀이로 5 — R16-L5)', { timeout: 120_000 }, async () => {
  let worst2 = 0; let worst1 = 0; let worst1g = 0;
  for (let s = 1; s <= 200; s += 1) worst2 = Math.max(worst2, (await randScenario(s)).fails);
  for (let s = 1; s <= 200; s += 1) worst1 = Math.max(worst1, (await randScenario(1000 + s, { single: true })).fails);
  for (let s = 1; s <= 200; s += 1) worst1g = Math.max(worst1g, (await randScenario(1200 + s, { single: true, ssh: 0 })).fails);   // 게스트 길만(16회차 반증 §R2 SSHP=0 — 예전 최악 5)
  assert.ok(worst2 <= 4, `vCenter 둘 최악 ${worst2}`);
  assert.ok(worst1 <= ACCT.VC_REPEAT_MAX && worst1g <= ACCT.VC_REPEAT_MAX, `vCenter 하나 최악 ${worst1} · 게스트 길만 ${worst1g}`);
});

/* ══════════════════ P-1 · R16-M2 — acctBlockOf · forgetVm(약속) ══════════════════ */
test('P-1 acctBlockOf — 굳은 끊김 acct-cut(until null) · 무른 끊김 · 메모리 식힘 acct-cool(until) · vcId 를 주면 그 vCenter 멈춤 vc-stop · 장부를 만들지 않음 · 던지지 않음', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  assert.equal(ACCT.acctBlockOf({ username: 'nobody', password: 'x' }), null);
  assert.equal(ACCT._acctMemSizesForTest().ledgers, 0, '읽기 전용 — 장부를 만들지 않는다');
  for (const bad of [null, undefined, {}, { username: '' }, 'str', 42]) assert.equal(ACCT.acctBlockOf(bad, { vcId: 'A' }), null);
  // 어디서도 안 통함 — vCenter 둘 · 거부 넷 → nobasis(굳은 끊김)
  const cr = { username: 'svc-blk', password: 'bad' };
  const run = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, validate: async () => { throw authE(); } });
  for (const [vc, vm] of [['A', 'a1'], ['A', 'a2'], ['B', 'b1'], ['B', 'b2']]) await target(run, vc, vm, cr, false);
  run.close();
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  assert.deepEqual(ACCT.acctBlockOf(cr, { now }), { why: 'acct-cut', until: null });
  assert.deepEqual(ACCT.acctBlockOf({ username: 'SVC-BLK', password: 'bad' }, { now: now + 40 * T }), { why: 'acct-cut', until: null }, '표기 무관 · 식힘이 지나도(굳은 끊김)');
  // 그 vCenter 만 멈춤 — 다른 계정 · vCenter 하나 · 서로 다른 VM 셋
  const cr2 = { username: 'svc-vc', password: 'bad' };
  const r2 = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, validate: async () => { throw authE(); } });
  for (const vm of ['c1', 'c2', 'c3']) await target(r2, 'C', vm, cr2, false);
  r2.close();
  assert.equal(ACCT.acctBlockOf(cr2, { now }), null, 'vcId 없이는 그 vCenter 멈춤을 보지 않는다');
  assert.deepEqual(ACCT.acctBlockOf(cr2, { vcId: 'C', now }), { why: 'vc-stop', until: now + ACCT.CRED_COOLDOWN_MS });
  assert.equal(ACCT.acctBlockOf(cr2, { vcId: 'D', now }), null);
  assert.equal(ACCT.acctBlockOf(cr2, { vcId: 'C', now: now + 31 * T }), null, '식힘이 지나면 풀린다');
  // 무른 끊김(판정 못 함) — acct-cool 30분
  ACCT._resetAcctMemoryForTest();
  const cr3 = { username: 'svc-soft', password: 'pw' };
  const r3 = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, sessionOf: () => ({}), validate: async () => { throw new Error('시한'); } });
  await target(r3, 'E', 'e0', cr3, true);   // 통함(후보)
  for (const vm of ['e1', 'e2', 'e3']) await target(r3, 'F', vm, cr3, false);
  r3.close();
  assert.equal(ACCT._ledgerOfForTest(cr3).cut?.kind, 'unconfirmed');
  assert.deepEqual(ACCT.acctBlockOf(cr3, { now }), { why: 'acct-cool', until: ACCT._ledgerOfForTest(cr3).cut.at + ACCT.CRED_COOLDOWN_MS });
  assert.equal(ACCT.acctBlockOf(cr3, { now: now + 31 * T }), null);
});

test('R16-M2 ① forgetVm — 그 계정 키의 확인 후보에서 그 VM 을 뺀다(vcId 없으면 모든 vCenter) · 없으면 false · 던지지 않음 · 뺀 VM 으로 확인하지 않는다', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'root', password: 'shared', source: 'vc' };
  const vals = [];
  const mk = () => ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, sessionOf: () => ({}), regIds: ['X', 'Y'],
    validate: async (s, moref) => { vals.push(moref); if (moref.startsWith('y')) throw authE(); return true; } });
  let run = mk();
  for (const vm of ['y1', 'y2', 'y3']) await target(run, 'Y', vm, cr, true);
  for (const vm of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) await target(run, 'X', vm, cr, true);
  run.close();
  for (const bad of [[null, 'X', 'y1'], [cr, 'Y', ''], [cr, 'Y', null], [{}, 'Y', 'y1']]) assert.equal(ACCT.forgetVm(...bad), false);
  assert.equal(ACCT.forgetVm({ username: 'other', password: 'x' }, 'Y', 'y1'), false, '장부가 없는 키');
  assert.equal(ACCT.forgetVm(cr, 'Y', 'y1'), true);
  assert.equal(ACCT.forgetVm(cr, 'Y', 'y1'), false, '이미 뺐다');
  assert.equal(ACCT.forgetVm({ username: 'ROOT', password: 'shared' }, null, 'y2'), true, '표기 무관 · vcId 없으면 모든 vCenter');
  assert.equal(ACCT.forgetVm(cr, 'Y', 'y3'), true);
  // X 의 거부 셋(그 VM 만 비밀번호가 다름) → 확인은 X 의 남은 후보로(Y 의 낡은 후보가 없다) → 통함
  now += 10 * T;
  run = mk();
  for (const vm of ['x1', 'x2', 'x3']) await target(run, 'X', vm, cr, false);
  run.close();
  assert.ok(!vals.some((m) => m.startsWith('y')), `뺀 VM 으로 확인하지 않는다 — ${vals}`);
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '예전(뺄 손잡이 없음): Y 의 낡은 후보가 거부 → confirmed 굳은 끊김');
});

test('R16-M2 ② credsOf — 저장 계정 출처의 후보는 그 VM 의 지금 저장 계정 키가 다르면 건너뛰고 뺀다 · 모름(null · 던짐)이면 그대로 · 손으로 넣은 계정(input) 후보는 보지 않는다', async () => {
  const scene = async ({ credsOf = null, source = 'vc' } = {}) => {
    ACCT._resetAcctMemoryForTest();
    let now = BASE; const G = memGuard(() => now);
    const cr = { username: 'root', password: 'shared', source };
    const vals = [];
    const mk = () => ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, sessionOf: () => ({}), regIds: ['X', 'Y'], credsOf,
      validate: async (s, moref) => { vals.push(moref); if (moref.startsWith('y')) throw authE(); return true; } });
    let run = mk();
    for (const vm of ['y1', 'y2', 'y3']) await target(run, 'Y', vm, cr, true);
    for (const vm of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) await target(run, 'X', vm, cr, true);
    run.close();
    now += 10 * T;
    run = mk();
    for (const vm of ['x1', 'x2', 'x3']) await target(run, 'X', vm, cr, false);
    run.close();
    const L = ACCT._ledgerOfForTest(cr);
    return { vals, cut: L?.cut?.kind ?? null, yLeft: (L?.good.get('Y') || []).length };
  };
  // pwrotate credsync 뒤: Y 의 VM 은 VM 전용 칸(같은 이름 · 새 값) — 지금 저장 계정 키가 다르다
  const rotated = (x) => (x.vcId === 'Y' ? { username: 'root', password: 'rotated-new', source: 'vm' } : { username: 'root', password: 'shared', source: 'vc' });
  let r = await scene();
  assert.equal(r.cut, 'confirmed', `손잡이가 없으면 예전과 같다(Y 의 낡은 후보 거부 → 굳은 끊김) — ${r.vals}`);
  r = await scene({ credsOf: rotated });
  assert.deepEqual([r.cut, r.vals.some((m) => m.startsWith('y')), r.yLeft], [null, false, 0], `Y 후보는 건너뛰고 뺀다 — ${r.vals}`);
  r = await scene({ credsOf: () => null });
  assert.equal(r.cut, 'confirmed', '모르면(null) 그대로');
  r = await scene({ credsOf: () => { throw new Error('설정 못 읽음'); } });
  assert.equal(r.cut, 'confirmed', '던지면 그대로');
  r = await scene({ credsOf: rotated, source: 'input' });
  assert.equal(r.cut, 'confirmed', '손으로 넣은 계정의 후보는 저장 계정과 대조하지 않는다');
  // vCenter 확인(settle 의 vcCheck)도 같은 규칙 — 저장 계정이 바뀐 X 의 후보(x4 ~ x6)로 옛 비밀번호를 보내지 않는다(그 확인의 거부도 실패 로그온이다)
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'root', password: 'shared', source: 'vc' };
  const vals = [];
  const rotX = (x) => (x.vcId === 'X' && ['x4', 'x5', 'x6'].includes(x.vmId) ? { username: 'root', password: 'rotated', source: 'vm' } : { username: 'root', password: 'shared', source: 'vc' });
  const mk = () => ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, sessionOf: () => ({}), regIds: ['X', 'Y'], credsOf: rotX,
    validate: async (sx, moref) => { vals.push(moref); if (['x4', 'x5', 'x6'].includes(moref)) throw authE(); return true; } });
  let run = mk();
  for (const vm of ['y1', 'y2', 'y3']) await target(run, 'Y', vm, cr, true);
  for (const vm of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) await target(run, 'X', vm, cr, true);
  run.close();
  now += 10 * T;
  run = mk();
  // 계정 셈은 Y 의 깨끗한 통함이 지우고 X 의 셈(서로 다른 VM 3)만 남게 — vCenter 확인만 걸린다
  await target(run, 'X', 'x1', cr, false); await target(run, 'X', 'x2', cr, false); await target(run, 'Y', 'y1', cr, true); await target(run, 'X', 'x3', cr, false);
  run.close();
  assert.ok(!vals.some((m) => ['x4', 'x5', 'x6'].includes(m)), `저장 계정이 바뀐 X 의 후보로 확인하지 않는다 — ${vals}`);
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null);
});

/* ══════════════════ 결정1 코어 — checkPending ══════════════════ */
test('결정1 코어 checkPending — 자리가 있으면 확인 하나(받아들임 = 통함 · 후보 · 깨끗한 통함 · 거부 = 장부의 거부 하나 · 판정 못 함 = 그대로) · 끊김 · 결정이 걸리면 보내지 않음 · 확인 없으면 unknown', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'core-p', password: 'pw' };
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, now: () => now, regIds: ['X', 'Y'], sessionOf: () => ({}), validate: async () => true });
  let run = mk(); let g = run.gateOf(cr);
  let rel = await run.acquire(g, 'X'); let gen = run.begin(g, 'X', cr);
  let checks = 0;
  let r = await run.checkPending(g, 'X', cr, { check: async () => { checks += 1; }, good: { vcId: 'X', moref: 'x1', creds: cr, vmId: 'x1' }, gen });
  await run.end(g, 'X'); rel();
  let L = ACCT._ledgerOfForTest(cr);
  assert.deepEqual([r.verdict, checks, L.anyOk, L.consec, (L.good.get('X') || []).map((x) => x.vmId)], ['ok', 1, true, 0, ['x1']]);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr);
  r = await run.checkPending(g, 'X', cr, { check: async () => { throw authE(); }, gen });
  await run.end(g, 'X'); rel();
  assert.deepEqual([r.verdict, ACCT._ledgerOfForTest(cr).consec], ['rejected', 1], '확인의 거부는 장부의 거부 하나');
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr);
  r = await run.checkPending(g, 'X', cr, { check: async () => { throw new Error('시한'); }, gen });
  assert.deepEqual([r.verdict, ACCT._ledgerOfForTest(cr).consec], ['unknown', 1]);
  r = await run.checkPending(g, 'X', cr, {});
  assert.deepEqual([r.verdict, r.why], ['unknown', 'no-check']);
  await run.end(g, 'X'); rel(); run.close();
  // 끊긴 계정 — 보내지 않음(장부가 막음)
  ACCT._resetAcctMemoryForTest();
  run = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, validate: async () => { throw authE(); } });
  for (const [vc, vm] of [['X', 'a'], ['X', 'b'], ['Y', 'c'], ['Y', 'd']]) await target(run, vc, vm, cr, false);
  g = run.gateOf(cr);
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  checks = 0;
  r = await run.checkPending(g, 'X', cr, { check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0]);
  run.close();
  // 안의 대상이 모두 거부해도 문턱 안일 때만 — 계정 셈 2 + 안 2 > 3 이면 보내지 않는다
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, null); await run.end(g, 'X'); rel();
  const rs = [await run.acquire(g, 'X'), await run.acquire(g, 'Y'), await run.acquire(g, 'Y'), await run.acquire(g, 'X')];
  run.begin(g, 'Y', cr); run.begin(g, 'Y', cr);
  await run.reject(g, 'Y', '거부', 'y1'); await run.reject(g, 'Y', '거부', 'y2');
  run.begin(g, 'X', cr);
  checks = 0;
  r = await run.checkPending(g, 'X', cr, { check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0], '계정 셈 2 + 안 3');
  await run.end(g, 'Y'); await run.end(g, 'Y'); await run.end(g, 'X');
  for (const x of rs) x();
  run.close();
});

/* ══════════════════ R16-L6 — 같은 이름 · 다른 암호의 기록 갈래 자리 ══════════════════ */
test('R16-L6 — 같은 vCenter · 같은 이름 · 다른 암호(VM 별 계정 둘 · 공용 자리 둘)가 기록 자리를 서로 덮지 않는다: 주기별 거부 A3/B3 · A1/B1(한 번 다시) · 그 뒤 0 · id 에 비밀번호 파생 값 없음 · 재시작 뒤에도 제 기록을 찾는다', async () => {
  for (const source of ['vm', undefined]) {
    ACCT._resetAcctMemoryForTest();
    let now = BASE; const G = memGuard(() => now);
    const A = { username: 'root', password: 'pwA', ...(source ? { source } : {}) }; const B = { username: 'root', password: 'pwB', ...(source ? { source } : {}) };
    const vmStopped = new Set(); const per = [];
    for (let period = 0; period < 6; period += 1) {
      if (period === 4) ACCT._resetAcctMemoryForTest();   // 재시작(메모리 장부 · 갈래 기억이 사라짐 — 디스크 기록은 그대로)
      const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now, regIds: ['X'] });
      const cnt = { A: 0, B: 0 };
      for (const [name, cr] of [['A', A], ['B', B]]) for (let i = 0; i < 12; i += 1) {
        const vm = `${name}${i}`; if (vmStopped.has(vm)) continue;
        run.periodic('X', cr); const g = run.gateOf(cr); const rel = await run.acquire(g, 'X');
        try {
          if (run.periodic('X', cr).skip || run.blockedWhy(g, 'X', cr)) continue;
          run.begin(g, 'X', cr); cnt[name] += 1; vmStopped.add(vm);
          try { await run.reject(g, 'X', 'x', vm); } finally { await run.end(g, 'X'); }
        } finally { rel(); }
      }
      run.close();
      per.push(`A${cnt.A}/B${cnt.B}`); now += 7 * 24 * 60 * T;
    }
    assert.deepEqual(per.slice(0, 4), ['A3/B3', 'A1/B1', 'A0/B0', 'A0/B0'], `${source}: 예전 A1/B1 이 주기마다 — ${per}`);
    assert.deepEqual(per.slice(4), ['A0/B0', 'A0/B0'], `${source}: 재시작 뒤에도 제 기록(갈래)을 찾는다 — ${per}`);
    const ids = [...G.book.keys()];
    assert.equal(ids.length, 2, JSON.stringify(ids));
    for (const id of ids) assert.ok(!/pwA|pwB/.test(id) && id.length <= `acct|X|root|vm|#${ACCT.SLOT_ALTS}`.length, id);
    assert.ok(ACCT.peekAcctStop(G, stopDevOf, 'X', A) && ACCT.peekAcctStop(G, stopDevOf, 'X', B), '둘 다 보인다');
  }
  // 재시작 뒤 쓰기는 그 키의 기록이 이미 보이는 갈래에(갈래 기억이 사라져도 다른 키의 기록을 덮지 않는다):
  //   A 가 첫째 자리 · B 는 한 주기 늦게 둘째 자리 → 재시작 → B 만 한 번 다시(다시 멈춰 씀) → A 는 그 뒤에도 멈춘 채(덮였다면 A 가 다시 셋)
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const A = { username: 'root', password: 'pwA', source: 'vm' }; const B = { username: 'root', password: 'pwB', source: 'vm' };
  const stopped = new Set();
  const period = async (who) => {
    const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now, regIds: ['X'] });
    const cnt = { A: 0, B: 0 };
    for (const [name, cr] of [['A', A], ['B', B]].filter(([n]) => who.includes(n))) for (let i = 0; i < 12; i += 1) {
      const vm = `${name}${i}`; if (stopped.has(vm)) continue;
      run.periodic('X', cr); const g = run.gateOf(cr); const rel = await run.acquire(g, 'X');
      try {
        if (run.periodic('X', cr).skip || run.blockedWhy(g, 'X', cr)) continue;
        run.begin(g, 'X', cr); cnt[name] += 1; stopped.add(vm);
        try { await run.reject(g, 'X', 'x', vm); } finally { await run.end(g, 'X'); }
      } finally { rel(); }
    }
    run.close(); now += 7 * 24 * 60 * T;
    return `A${cnt.A}/B${cnt.B}`;
  };
  const seq = [await period('A'), await period('AB')];
  ACCT._resetAcctMemoryForTest();   // 재시작
  seq.push(await period('B'), await period('AB'));
  assert.deepEqual(seq, ['A3/B0', 'A1/B3', 'A0/B3', 'A0/B0'], `재시작 뒤 B 의 쓰기가 A 의 자리를 덮지 않는다 — ${seq}`);
  // 통함이 지운 갈래는 놓는다 — 넷이 갈래를 다 쓴 뒤 하나가 통해 지우면, 다섯째 키는 그 갈래에 쓴다(놓지 않으면 첫 자리 — A 의 기록을 덮음)
  ACCT._resetAcctMemoryForTest();
  const G2 = memGuard(() => now);
  const keys = ['k1', 'k2', 'k3', 'k4', 'k5'].map((pw) => ({ username: 'root', password: pw, source: 'vm' }));
  const mk2 = () => ACCT.createAcctRun({ concurrency: 1, guard: G2, stopDev: stopDevOf, validate: async () => true, now: () => now, regIds: ['X'] });
  let run = mk2();
  for (const [i, cr] of keys.slice(0, 4).entries()) for (const n of [1, 2, 3]) await target(run, 'X', `v${i}-${n}`, cr, false);
  run.close();
  assert.equal(G2.book.size, 4);
  now += 31 * T;
  run = mk2(); await target(run, 'X', 'v3-9', keys[3], true); run.close();   // 넷째 키가 통함 — 그 기록을 지우고 갈래를 놓는다
  assert.equal(G2.book.size, 3);
  run = mk2(); for (const n of [1, 2, 3]) await target(run, 'X', `v4-${n}`, keys[4], false); run.close();
  assert.ok(ACCT.peekAcctStop(G2, stopDevOf, 'X', keys[0]), '다섯째 키가 첫째 키의 기록을 덮지 않는다');
  assert.ok(ACCT.peekAcctStop(G2, stopDevOf, 'X', keys[4]));
});

/* ══════════════════ R16-L2 — 부분 성공 뒤 OTP 를 보내지 않음(sshExec) ══════════════════ */
async function sshOnce(onAuth, password) {
  const st = { seen: [], pw: 0, otp: 0 };
  const s = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => { st.seen.push(ctx.method); onAuth(ctx, st); });
    client.on('ready', () => client.on('session', (acc) => { const x = acc(); x.on('exec', (a) => { const c = a(); c.write('ok'); c.exit(0); c.end(); }); }));
    client.on('error', () => {});
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  let sent = 0;
  try {
    const e = await SX.withSsh({ host: '127.0.0.1', port: s.address().port, username: 'u', password, readyTimeout: 4000, singlePasswordAttempt: true, onPasswordSent: () => { sent += 1; } }, async () => ({})).then(() => null, (x) => x);
    return { r: e ? (SX.isSshAuthError(e) ? 'AUTHFAIL' : `ERR:${e.code || String(e.message).slice(0, 30)}`) : 'LOGIN', seen: st.seen.join('>'), pw: st.pw, otp: st.otp, sent, e };
  } finally { await new Promise((r) => s.close(() => r())); }
}
const twoStep = (prompt) => (ctx, st) => {
  if (ctx.method === 'password') { st.pw += 1; return ctx.password === 'right' ? ctx.reject(['keyboard-interactive'], true) : ctx.reject(['password']); }
  if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt, echo: false }], (a) => { st.otp += 1; return a?.[0] === 'right' ? ctx.accept() : ctx.reject(['keyboard-interactive']); });
  return ctx.reject(['password']);
};
test('R16-L2 — 부분 성공 뒤 k-i 는 비밀번호를 묻는 프롬프트에만 답한다: OTP · Passcode · PIN 은 보내지 않고 인증 실패(SSH_SECOND_FACTOR) · Password 둘째 요소는 답함 · 첫 요소 k-i 는 그대로', async () => {
  // 26회차(반증 R26-L2): 긴 글은 앞 200자와 뒤 200자를 함께 본다(접힌 프롬프트 — 안내 + 줄바꿈 + 'Password:') · 가운데는 보지 않는다 — 길이는 400자로 묶인다(선형)
  for (const [t, want] of [['Password: ', true], ['passwd:', true], ['비밀번호:', true], ['Verification code: ', false], ['Passcode or option (1-3): ', false], ['Password and OTP code:', false], ['Enter PIN: ', false], ['Token:', false], ['', false], [null, false], ['x'.repeat(5000) + 'password', true], ['password' + 'x'.repeat(5000), true], ['x'.repeat(2500) + 'password' + 'x'.repeat(2500), false]]) {
    assert.equal(SX.isPasswordPrompt(t), want, String(t).slice(0, 40));
  }
  for (const p of ['Verification code: ', 'Passcode or option (1-3): ', 'Enter PIN: ']) {
    const o = await sshOnce(twoStep(p), 'right');
    assert.deepEqual([o.r, o.seen, o.pw, o.otp, o.sent, o.e?.code, o.e?.sshSecondFactor], ['AUTHFAIL', 'none>password>keyboard-interactive', 1, 0, 1, 'SSH_SECOND_FACTOR', true], `${p}: 16회차 판은 OTP 자리에 비밀번호(otp 1)`);
  }
  const w = await sshOnce(twoStep('Verification code: '), 'wrong');
  assert.deepEqual([w.r, w.seen, w.pw, w.otp], ['AUTHFAIL', 'none>password', 1, 0]);
  const pw2 = await sshOnce(twoStep('Password: '), 'right');
  assert.deepEqual([pw2.r, pw2.otp], ['LOGIN', 1], 'password,password 꼴 2단계는 그대로 붙는다');
  // 프롬프트가 여럿이면 모두 비밀번호를 물을 때만(하나라도 코드면 보내지 않는다)
  const multi = await sshOnce((ctx, st) => {
    if (ctx.method === 'password') { st.pw += 1; return ctx.reject(['keyboard-interactive'], true); }
    if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }, { prompt: 'Verification code: ', echo: false }], () => { st.otp += 1; ctx.reject(['keyboard-interactive']); });
    return ctx.reject(['password']);
  }, 'right');
  assert.deepEqual([multi.r, multi.otp, multi.e?.code], ['AUTHFAIL', 0, 'SSH_SECOND_FACTOR']);
  // 첫 요소가 k-i(서버가 k-i 만 받음)면 프롬프트 글과 무관하게 예전 그대로 답한다(부분 성공 뒤만 가린다)
  const kiOnly = await sshOnce((ctx, st) => (ctx.method === 'keyboard-interactive' ? ctx.prompt([{ prompt: 'Verification code: ', echo: false }], (a) => { st.otp += 1; return a?.[0] === 'right' ? ctx.accept() : ctx.reject(['keyboard-interactive']); }) : ctx.reject(['keyboard-interactive'])), 'right');
  assert.deepEqual([kiOnly.r, kiOnly.otp], ['LOGIN', 1]);
});

/* ══════════════════ sshCollect — sshHeldKindOf · sshHeldReason(약속) · R16-L3 ══════════════════ */
test('결정1 sshHeldKindOf · sshHeldReason — 확인 통함 · 판정 대기 머리 · 머리 없는 옛 기록은 대기 · 못 읽음 · 시도 0 · 없음은 null · 사유는 머리를 갈아 끼운다', () => {
  assert.equal(SC.sshHeldKindOf(null), null); assert.equal(SC.sshHeldKindOf(undefined), null); assert.equal(SC.sshHeldKindOf('x'), null);
  assert.equal(SC.sshHeldKindOf({ reason: SC.sshHeldReason('confirmed', 'm'), attempts: 1, unread: true }), null);
  assert.equal(SC.sshHeldKindOf({ reason: SC.sshHeldReason('confirmed', 'm'), attempts: 0 }), null);
  assert.equal(SC.sshHeldKindOf({ reason: SC.sshHeldReason('confirmed', 'm'), attempts: 1 }), 'confirmed');
  assert.equal(SC.sshHeldKindOf({ reason: SC.sshHeldReason('pending', 'm'), attempts: 1 }), 'pending');
  assert.equal(SC.sshHeldKindOf({ reason: 'SSH 수집 실패: SSH 인증 실패(계정/비번 또는 비밀번호 로그인 비활성)', attempts: 1 }), 'pending', '16회차 판의 기록(확인 통함 · 보내지 못함이 섞임) — 계정이 맞는지 모른다');
  const pend = SC.sshHeldReason('pending', 'SSH 수집 실패: 거부');
  assert.ok(pend.startsWith(SC.SSH_HELD_PENDING_HEAD));
  const conf = SC.sshHeldReason('confirmed', pend);
  assert.equal(conf, `${SC.SSH_HELD_CONFIRMED_HEAD} — SSH 수집 실패: 거부`, '앞 사유의 머리를 떼고 다시 단다');
  assert.ok(SC.sshHeldReason('pending', 'x'.repeat(5000)).length <= 200);
  assert.ok(!GPU.SSH_PENDING_TEXT.includes(GPU.SSH_HELD_TEXT.slice(0, 30)) && GPU.SSH_PENDING_TEXT.startsWith('SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다'), '대기 행 글의 머리(약속)');
  assert.ok(!/\d/.test(GPU.SSH_PENDING_TEXT), '수를 박지 않는다');
});

test('약속 보강 — markSshHeld(guard, dev, msg, kind) 는 sshHeldKindOf 가 읽는 꼴로 쓴다 · 모르는 kind 는 대기 · 정지 기록을 못 읽어 건너뛴 행은 acctUnread 표지', { skip: NO_IP }, async () => {
  fresh();
  const G = memGuard(() => BASE);
  const dev = { id: 'ssh|v|vm-1', username: 'u', password: 'p' };
  assert.equal(SC.sshHeldKindOf(SC.markSshHeld(G, dev, 'SSH 수집 실패: 거부', 'confirmed')), 'confirmed');
  assert.equal(SC.sshHeldKindOf(G.peekAuthStop(dev)), 'confirmed');
  assert.equal(SC.sshHeldKindOf(SC.markSshHeld(G, dev, G.peekAuthStop(dev).reason, 'pending')), 'pending', '앞 사유의 머리를 갈아 끼운다');
  assert.equal(SC.sshHeldKindOf(SC.markSshHeld(G, dev, 'x', 'whatever')), 'pending');
  assert.equal(G.peekAuthStop(dev).reason.split(SC.SSH_HELD_PENDING_HEAD).length, 2, '머리 하나');
  // 못 읽음 — 정지 기록 파일 읽기 오류(EIO)를 흉내: 지문마다 한 대상만 탐침으로 지나가고 나머지 행은 acctUnread
  const vms = Array.from({ length: 3 }, (_, i) => gpuRow('uA', 800 + i));
  const cr = { username: 'svc-u', password: 'pw-u' };
  world(['uA'], vms, cr, { method: 'auto' });
  for (const v of vms) sv.nvOk.add(moOf(v));
  sv.bad.add(moOf(orderOf(vms, 0.5)[0]));   // 못 읽는 창의 탐침(지문마다 첫 대상)이 거부 → 같은 지문의 나머지는 못 읽음으로 건너뜀(127회차)
  const real = fs.readFileSync;
  const { syncBuiltinESMExports } = await import('node:module');
  fs.readFileSync = function patched(f, ...a) { if (String(f).endsWith('gpu-auth-stops.json')) { const e = new Error('EIO: read'); e.code = 'EIO'; throw e; } return real.call(fs, f, ...a); };
  syncBuiltinESMExports();   // 이름으로 가져간 readFileSync 에도(읽기 모듈)
  try {
    gpuAuthGuard._resetForTest();
    await quietly(() => GPU.pollGpuGuestOnce());
  } finally { fs.readFileSync = real; syncBuiltinESMExports(); gpuAuthGuard._resetForTest(); }
  const rows = diagOf('uA').results;
  const un = rows.filter((x) => x.acctUnread === true);
  assert.ok(un.length >= 1 && un.every((x) => x.acctSkipped === true && x.method === 'auto'), JSON.stringify(rows.map((x) => [x.acctUnread, x.method, String(x.error).slice(0, 30)])));
  assert.equal(diagOf('uA').acctUnread, un.length);
});

test('R16-L3 두 IP — 첫 IP 는 비밀번호를 받고 답하지 않음(시한) · 둘째 IP 는 none 을 받아 줌(결과 없음): sshPwSent 는 같은 IP 의 짝으로만(예전 참 — 통함 근거)', { skip: NO_IP, timeout: 60_000 }, async () => {
  const stall = mkSshd((u, p, m) => (m === 'password' ? 'stall' : 'reject'));
  const noneOk = mkSshd((u, p, m) => (m === 'none' ? 'none' : 'reject'));
  await new Promise((r) => stall.listen(0, LOCAL_IP, r)); await new Promise((r) => noneOk.listen(0, LOCAL_IP, r));
  const map = { '192.0.2.77': stall.address().port, '192.0.2.78': noneOk.address().port };
  const orig = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function hijack(...a) { const o = a[0]; if (o && typeof o === 'object' && map[o.host]) return orig.call(this, { ...o, host: LOCAL_IP, port: map[o.host] }, ...a.slice(1)); return orig.apply(this, a); };
  sd.nvOut = '';
  try {
    const vm = { id: 'l3:vm-1', ipAddresses: ['192.0.2.77', '192.0.2.78'] };
    const e = await SC.collectVmGpuSsh(vm, { username: 'u', password: 'secret' }, { timeoutMs: 3000, port: 22 }).then(() => null, (x) => x);
    assert.ok(e && e.sshConnected === true, '둘째 IP 에 접속됨');
    assert.equal(e.sshPwSent, false, '접속된 IP 는 비밀번호를 받지 않았다 — 통함 근거가 아니다');
    const t = await SC.testVmGuestSsh(vm, { username: 'u', password: 'secret' }, { timeoutMs: 3000, port: 22 });
    assert.deepEqual([t.login, t.pwSent], [true, false]);
    // 결과가 있어도 none 을 받아 준 로그인의 결과는 '비밀번호를 받아들임' 이 아니다(그 IP 의 표지)
    sd.nvOut = NV_CSV;
    const nx = await SC.collectVmGpuSsh({ id: 'l3:vm-3', ipAddresses: ['192.0.2.78'] }, { username: 'u', password: 'secret' }, { timeoutMs: 3000, port: 22 });
    assert.deepEqual([nx.utilPct != null, nx.sshPwSent], [true, false]);
    // 한 IP 에서 비밀번호를 받아들인 로그인은 그대로 참
    const ok = mkSshd((u, p, m) => (m === 'password' ? 'accept' : 'reject'));
    await new Promise((r) => ok.listen(0, LOCAL_IP, r));
    map['192.0.2.79'] = ok.address().port;
    const x = await SC.collectVmGpuSsh({ id: 'l3:vm-2', ipAddresses: ['192.0.2.79'] }, { username: 'u', password: 'secret' }, { timeoutMs: 3000, port: 22 });
    assert.equal(x.sshPwSent, true);
    await new Promise((r) => ok.close(r));
  } finally { net.Socket.prototype.connect = orig; sd.nvOut = NV_CSV; await new Promise((r) => stall.close(r)); await new Promise((r) => noneOk.close(r)); }
});

/* ══════════════════ 결정1 · R16-M1 — 판정 대기(GPU 폴) ══════════════════ */
test('결정1 판정 대기 — SSH 없이 확인 하나: 게스트가 받아들이면 확인 통함 · 거부하면 vm| 로 바꾸고 대기는 지움 · Tools 가 없으면 대기 그대로(행 SSH_PENDING_TEXT · sshPendingVms) · 머리 없는 옛 기록도 대기로', { skip: NO_IP }, async () => {
  fresh(); sdReset(() => 'reject');
  const vms = Array.from({ length: 4 }, (_, i) => gpuRow('mA', 100 + i, i === 3 ? { toolsStatus: 'NOT_RUNNING' } : {}));
  const cr = { username: 'svc-m', password: 'pw-m' };
  world(['mA'], vms, cr, { method: 'ssh' });
  sv.bad.add(moOf(vms[2]));   // 셋째 VM 은 게스트도 그 계정을 거부(그 VM 의 비밀번호가 다름)
  const dev = (v) => gpuSshStopDev('mA', v.id, cr);
  gpuAuthGuard.markAuthStopped(dev(vms[0]).id, dev(vms[0]), SC.sshHeldReason('pending', 'SSH 수집 실패: 거부'));
  gpuAuthGuard.markAuthStopped(dev(vms[1]).id, dev(vms[1]), 'SSH 수집 실패: SSH 인증 실패(계정/비번 또는 비밀번호 로그인 비활성)');   // 16회차 판의 기록(머리 없음)
  gpuAuthGuard.markAuthStopped(dev(vms[2]).id, dev(vms[2]), SC.sshHeldReason('pending', 'SSH 수집 실패: 거부'));
  gpuAuthGuard.markAuthStopped(dev(vms[3]).id, dev(vms[3]), SC.sshHeldReason('pending', 'SSH 수집 실패: 거부'));
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pw, 0, 'SSH 는 다시 보내지 않는다');
  assert.deepEqual(vms.map((v) => sv.valByVm[moOf(v)] || 0), [1, 1, 1, 0], '대기 VM 마다 확인 하나 · Tools 가 없으면 보내지 않음');
  assert.deepEqual(vms.map((v) => SC.sshHeldKindOf(sshRec('mA', v.id, cr))), ['confirmed', 'confirmed', null, 'pending']);
  assert.deepEqual(vms.map((v) => !!vmRec('mA', v.id, cr)), [false, false, true, false], '거부한 VM 은 vm| 로 바꾼다');
  const d = diagOf('mA');
  assert.equal(d.sshPendingVms, 1);
  const rows = vms.map((v) => rowOf('mA', v).error);
  assert.ok(rows[0].includes(GPU.SSH_HELD_TEXT) && rows[1].includes(GPU.SSH_HELD_TEXT), rows[0]);
  assert.ok(rows[3].includes(GPU.SSH_PENDING_TEXT) && !rows[3].includes(GPU.SSH_HELD_TEXT), rows[3]);
  assert.ok(!rows[2].includes(GPU.SSH_PENDING_TEXT) && !rows[2].includes(GPU.SSH_HELD_TEXT), rows[2]);
  assert.ok(rowOf('mA', vms[2]).authStopped, '거부 VM 은 인증 실패 정지 행');
  assert.deepEqual(vms.map((v) => [rowOf('mA', v).method, !!rowOf('mA', v).sshPending]), [['ssh', false], ['ssh', false], ['ssh', false], ['ssh', true]], '행 표지(약속 보강) — 방식 · 대기');
  const L = ACCT._ledgerOfForTest(cr);
  assert.ok(L.anyOk === true && L.consec <= 1 && L.cut == null, `확인의 거부 하나만 장부의 거부(뒤에 깨끗한 통함이 오면 지워짐) — ${L.consec}`);
  // 다음 폴 — 확인 통함 · vm| 는 더 보내지 않는다 · Tools 없는 대기는 그대로
  const vb = Object.values(sv.valByVm).reduce((a, n) => a + n, 0);
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(Object.values(sv.valByVm).reduce((a, n) => a + n, 0), vb);
  assert.equal(sd.pw, 0);
  assert.equal(diagOf('mA').sshPendingVms, 1);
});

test('결정1 끝에서 끝 — 확인을 보내지 못한 SSH 거부가 "계정은 맞다(확인 통함)" 로 남지 않는다 · 다음 폴에 갈린다(차례 넷)', { skip: NO_IP, timeout: 300_000 }, async () => {
  const seen = [];
  for (const r of [0.2, 0.5, 0.8, 0.95]) {
    fresh();
    const vms = Array.from({ length: 10 }, (_, i) => gpuRow('nA', 200 + Math.round(r * 100) * 10 + i));
    const bad = new Set([1, 4, 7]);
    const perVm = { nA: Object.fromEntries(vms.map((v, i) => [v.id, { username: bad.has(i) ? 'OPS' : 'ops', password: 'pw' }])) };
    sdReset((u) => (u === 'ops' ? 'accept' : 'reject'));
    for (const [i, v] of vms.entries()) if (bad.has(i)) sv.bad.add(moOf(v));
    world(['nA'], vms, { username: 'ops', password: 'pw' }, { method: 'ssh', perVm });
    GPU._setGpuTargetRandomForTest(() => r);
    const credOf = (v) => perVm.nA[v.id];
    const B = vms.filter((v, i) => bad.has(i));
    await quietly(() => GPU.pollGpuGuestOnce());
    for (const v of B) {
      const k = SC.sshHeldKindOf(sshRec('nA', v.id, credOf(v)));
      assert.notEqual(k, 'confirmed', `${r}: 게스트가 거부하는 VM 에 확인 통함 기록(16회차 R16-M1)`);
      if (k === 'pending') assert.equal(sv.valByVm[moOf(v)] || 0, 0, '대기 = 확인을 보내지 않음');
      const row = rowOf('nA', v)?.error || '';
      assert.ok(!row.includes(GPU.SSH_HELD_TEXT), row);
    }
    const pend1 = B.filter((v) => SC.sshHeldKindOf(sshRec('nA', v.id, credOf(v))) === 'pending').length;
    // 병합(main v3.131.3 표기 장부): 'OPS' 는 'ops' 와 같은 계정 키 · 다른 표기(도메인 없는 이름은 대소문자를 가린다 — spellOf) — 그 표기의 장부가 따로 센다.
    //   그 표기의 장부가 문턱만큼 거부했으면(통한 적 없음) 확인 자리가 없다(두 장부가 모두 허락해야 보낸다 — 로그온이 덜 나가는 쪽) — 그때는 대기가 남고 확인도 나가지 않는다.
    const O = ACCT._ownLedgerForTest({ username: 'OPS', password: 'pw' });
    const noRoom = !!O && (O.cut != null || O.consec >= ACCT.ACCT_THRESHOLD);
    const val1 = B.map((v) => sv.valByVm[moOf(v)] || 0);
    await quietly(() => GPU.pollGpuGuestOnce());
    const pend2 = B.filter((v) => SC.sshHeldKindOf(sshRec('nA', v.id, credOf(v))) === 'pending').length;
    const L = ACCT._ledgerOfForTest({ username: 'ops', password: 'pw' });
    if (!L?.cut && !noRoom) assert.equal(pend2, 0, `${r}: 끊기지 않았으면 다음 폴에 모두 갈린다(대기 ${pend1} → ${pend2})`);
    if (noRoom) assert.deepEqual(B.map((v) => sv.valByVm[moOf(v)] || 0), val1, `${r}: 그 표기의 장부에 자리가 없으면 확인을 보내지 않는다`);
    for (const v of B) assert.notEqual(SC.sshHeldKindOf(sshRec('nA', v.id, credOf(v))), 'confirmed');
    seen.push([pend1, pend2, L?.cut?.kind ?? null, noRoom]);
  }
  assert.ok(seen.some(([p1]) => p1 > 0), `대기가 생기는 차례가 있어야 시험이 뜻이 있다 — ${JSON.stringify(seen)}`);
  // 병합 실측(차례 넷 모두): 'OPS' 표기의 장부가 문턱을 넘겨 자리가 없다 — 남은 대기는 확인 없이 남는다(로그온 0). 자리가 있을 때 갈리는 길은 위 '결정1 판정 대기' 시험(표기 하나)이 본다.
});

/* ══════════════════ 결정2 · C-1 — 통한 VM 은 멈춤에서 뺌 ══════════════════ */
async function pollsAt(vc, mins, before) {
  const t0 = Date.now(); let clock = t0; const rows = [];
  GPU._setGpuAcctClockForTest(() => clock);
  try {
    for (const min of mins) {
      clock = t0 + min * T;
      before?.(min);
      const b = sd.pw;
      await quietly(() => GPU.pollGpuGuestOnce());
      const d = diagOf(vc);
      rows.push({ min, collected: d?.collected ?? null, pw: sd.pw - b });
    }
  } finally { GPU._setGpuAcctClockForTest(null); }
  return rows;
}
test('결정2 C-1 — 첫 폴은 12대 모두 SSH 통함 · 그 뒤 3대만 sshd 가 그 계정 거부(게스트는 통함): 통하던 9대는 멈춤 동안에도 수집(예전 30분 0대)', { skip: NO_IP, timeout: 300_000 }, async () => {
  fresh();
  const vms = Array.from({ length: 12 }, (_, i) => gpuRow('cC', 300 + i));
  const perVm = { cC: Object.fromEntries(vms.map((v, i) => [v.id, { username: i % 4 === 0 ? 'GPUOP' : 'gpuop', password: 'okpw' }])) };
  let deny = false;
  sdReset((u) => (u === 'gpuop' || !deny ? 'accept' : 'reject'));
  world(['cC'], vms, { username: 'gpuop', password: 'okpw' }, { method: 'ssh', perVm });
  GPU._setGpuTargetRandomForTest(() => 0.3);
  const rows = await pollsAt('cC', [0, 1, 2, 10, 29], (min) => { deny = min >= 1; });
  assert.equal(rows[0].collected, 12);
  for (const x of rows.slice(2)) assert.equal(x.collected, 9, JSON.stringify(rows));
  assert.ok(rows.slice(1).reduce((a, x) => a + x.pw - (x.collected || 0), 0) <= 3, `거부(비밀번호 - 수집) ≤ 3 — ${JSON.stringify(rows)}`);
});

test('결정2 C-1 — 무리 전체 sshd 변경(12대 모두 거부): 폴마다 실패 ≤ 3 · 멈춤 안에 들인 통하던 VM 이 거부하면 모두 멈춤(그 뒤 0) · 재시작 직후(통한 VM 없음)는 예전처럼 모두 멈춤', { skip: NO_IP, timeout: 300_000 }, async () => {
  fresh();
  const vms = Array.from({ length: 12 }, (_, i) => gpuRow('cB', 400 + i));
  let deny = false;
  sdReset(() => (deny ? 'reject' : 'accept'));
  world(['cB'], vms, { username: 'gpuall', password: 'okpw' }, { method: 'ssh' });
  GPU._setGpuTargetRandomForTest(() => 0.3);
  const rows = await pollsAt('cB', [0, 1, 2, 3, 10, 29], (min) => { deny = min >= 1; });
  for (const x of rows.slice(1)) assert.ok(x.pw <= 3, JSON.stringify(rows));
  const window = rows.slice(1).reduce((a, x) => a + x.pw, 0);
  assert.ok(window <= 2 * 3, `멈춤 한 번(30분)에 멈춤을 낸 3 + 뺀 VM 의 문 3 까지 — ${JSON.stringify(rows)}`);
  assert.deepEqual(rows.slice(3).map((x) => x.pw), [0, 0, 0], '모두 멈춘 뒤 0');
  // 재시작 직후 — 통한 VM 기억이 없다(사용자 결정 3 과 같은 한계): 첫 폴 3 · 그 뒤 식힘 동안 0
  fresh(); sdReset(() => 'reject');
  world(['cB'], vms, { username: 'gpuall', password: 'okpw' }, { method: 'ssh' });
  const r2 = await pollsAt('cB', [0, 1, 10], null);
  assert.deepEqual(r2.map((x) => x.pw), [3, 0, 0]);
});

/* ══════════════════ R16-L4 — 변이 A3 · Q11 을 잡는 장면 ══════════════════ */
test('R16-L4 A3 — none 을 받아 준 VM 의 로그인은 그 계정의 SSH 문을 열지 않는다: 그 계정을 거부하는 VM 넷 · 동시 4 에서 sshd 에 닿은 비밀번호 ≤ 3', { skip: NO_IP, timeout: 120_000 }, async () => {
  fresh();
  const vms = Array.from({ length: 6 }, (_, i) => gpuRow('aA', 500 + i));
  const order = orderOf(vms, 0.5);
  const role = new Map(order.map((v, i) => [v.id, i === 0 ? 'warm' : i === 1 ? 'none' : 'deny']));
  // 같은 계정 키(표기 무관): warm 은 게스트 작업으로 수집(장부 문을 연다) · none 은 sshd 가 none 을 받아 줌 · deny 는 sshd 가 그 계정 거부 — 셋 다 게스트 작업은 Tools 로 못 함
  const user = { warm: 'gpua', none: 'Gpua', deny: 'GPUA' };
  const perVm = { aA: Object.fromEntries(vms.map((v) => [v.id, { username: user[role.get(v.id)], password: 'pw-a' }])) };
  for (const v of vms) { if (role.get(v.id) === 'warm') sv.nvOk.add(moOf(v)); else sv.tools.add(moOf(v)); }
  sdReset((u, p, m) => (u === 'Gpua' ? (m === 'none' ? 'none' : 'reject') : 'reject'));
  sd.rejMs = 300;
  world(['aA'], vms, { username: 'gpua', password: 'pw-a' }, { method: 'auto', perVm });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.byUser.GPUA || 0, 3, `거부하는 VM 넷 중 셋에서 멈춤(16회차 변이 A3: none 로그인이 문을 열어 넷) — ${JSON.stringify(sd.byUser)}`);
});

test('R16-L4 Q11 — 그 계정의 SSH 가 이 폴에서 받아들여지면 기다리지 않는다: 모두 통하는 12대 · 동시 4 에서 sshd 동시 접속 최대 ≥ 4', { skip: NO_IP, timeout: 120_000 }, async () => {
  fresh(); sdReset(() => 'accept');
  sd.execMs = 200;
  const vms = Array.from({ length: 12 }, (_, i) => gpuRow('qA', 600 + i));
  world(['qA'], vms, { username: 'svc-q', password: 'pw-q' }, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(diagOf('qA').collected, 12);
  assert.ok(sd.maxIn >= 4, `동시 접속 최대 ${sd.maxIn}(변이 Q11: 받아들인 뒤에도 문 셈으로 3)`);
});

/* ══════════════════ R16-M2 ② — GPU 폴 · credsync 흉내 ══════════════════ */
test('R16-M2 ② GPU 폴 — pwrotate credsync 흉내(Y 의 VM 저장 계정을 VM 전용 칸 · 새 값으로 · Y 수집 끔) 뒤 X 의 일부 VM 거부: 끊김 없음 · OS 판별 X 3/3(예전 confirmed · 0/3)', async () => {
  fresh();
  const vcs = ['zX', 'zY'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => gpuRow(vc, 700 + k * 100 + i)));
  const cr = { username: 'root', password: 'shared-old' };
  world(vcs, vms, cr, { method: 'guestops', conc: 1 });
  for (const v of vms) sv.nvOk.add(moOf(v));
  GPU._setGpuTargetRandomForTest(() => 0.999);   // 섞지 않음 — 확인 후보는 vCenter 마다 마지막 셋
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(ACCT._ledgerOfForTest(cr).good.get('zY').length, 3);
  const Y = vms.filter((v) => v.vcenterId === 'zY'); const X = vms.filter((v) => v.vcenterId === 'zX');
  for (const v of Y) sv.bad.add(moOf(v));             // 옛 비밀번호는 Y 에서 거부(이 가짜 vCenter 는 VM 단위)
  for (const v of X.slice(0, 3)) sv.bad.add(moOf(v));  // X 의 VM 셋은 공용 값을 거부(그 VM 만 비밀번호가 다름)
  world(vcs, vms, cr, { method: 'guestops', conc: 1, enabled: ['zX'], perVm: { zY: Object.fromEntries(Y.map((v) => [v.id, { username: 'root', password: 'rotated-new' }])) } });
  await quietly(() => GPU.pollGpuGuestOnce());
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.cut, null, `예전: Y 의 낡은 후보 거부 → confirmed — 확인 ${sv.valVms}`);
  assert.ok(!sv.valVms.some((m) => Y.some((v) => moOf(v) === m)), `Y 후보로 확인하지 않는다 — ${sv.valVms}`);
  assert.equal((L.good.get('zY') || []).length, 0, '낡은 후보는 뺐다');
  sv.nvOk.clear();   // OS 판별은 OS 출력을 받는다(이 가짜 vCenter 는 nvOk VM 에 nvidia-smi 출력을 준다)
  osScanCfg('zX');
  const o = await quietly(() => OSS.runOsScanNow('zX', { trigger: 'auto' }));
  assert.equal(o.found, 3, JSON.stringify(o));
});

/* ══════════════════ 스윕 — 손잡이 연결 ══════════════════ */
test('연결 스윕 — GPU 폴 · 게스트 조사가 credsOf(gpuStoredCredsOf) 를 넘긴다 · 폴러의 SSH 문이 VM 을 넘긴다 · 판정 대기는 checkPending 으로만', () => {
  const poller = stripComments(fs.readFileSync(path.join(SRC, 'gpu/poller.js'), 'utf8'));
  const gscan = stripComments(fs.readFileSync(path.join(SRC, 'security/guestScanScheduler.js'), 'utf8'));
  const sshc = stripComments(fs.readFileSync(path.join(SRC, 'gpu/sshCollect.js'), 'utf8'));
  assert.match(poller, /credsOf:\s*gpuStoredCredsOf/);
  assert.match(gscan, /credsOf:\s*gpuStoredCredsOf/);
  assert.match(poller, /sshSlot\(creds,\s*v\.id\)/);
  assert.match(sshc, /acct\.checkPending\(/);
  assert.doesNotMatch(sshc, /anyPwSent/, 'R16-L3: IP 를 가로지른 표지는 없앴다');
});

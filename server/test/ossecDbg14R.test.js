/**
 * v3.87.x OS 보안 점검 — 디버깅 14회차 R 묶음 회귀(반증 중간 3건 · 사용자 · 메인 결정).
 *
 *  M1  GPU 게스트 수집의 SSH 실패를 장부의 거부(계정 · 공용 vm| 기록)로 넘기는 것은 **비밀번호가 실제로 서버에 닿아 거부됐을 때만** —
 *      sshd 가 비밀번호 로그인을 받지 않으면(publickey 만) 그 VM 의 SSH 수집 실패(계정 거부가 아니다 · 비밀번호를 보내지 않음).
 *      ② 공용 VM 단위 기록은 어느 방식도 계정을 받아들이지 않았을 때만 — 게스트 작업이 받아들인 뒤 SSH 만 거부하면 SSH 폴백 전용 기록(ssh|).
 *  M2  SSH 비밀번호는 로그인 한 번에 한 번(sshExec 한 번만 모드 — none 으로 방식을 묻고 한 번) · 장부 · 계정 단위 정지를 쓰는 SSH 호출 스윕.
 *  M3  게스트 테스트(일괄) · 게스트 계정 추가도 장부(수동 실행 — 식힘 안 0 · 그 뒤 누를 때마다 1) · 대상 준비 공용 · 건너뜀 사유 · 테스트 성공은 장부의 통함 ·
 *      auto 테스트는 게스트 작업이 계정을 거부하면 SSH 로 다시 보내지 않는다.
 *  L2 · L3 · L7(같은 줄) SSH 로 통함은 통함이되 확인 후보가 아니다 · SSH 로그인 뒤 결과 없음도 통함 · 정지 기록을 못 읽는 동안은 인증 실패가 아니다.
 *
 * 가짜 sshd 는 이 기계의 루프백이 아닌 IPv4 에 띄운다(폴러가 루프백을 SSH 대상으로 받지 않는다) — 그런 주소가 없으면 SSH 장면은 건너뛴다(사유를 남긴다).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 가짜 vCenter 가 127.0.0.1 에 산다
process.env.SSH_HOSTKEY_POLICY = 'observe';  // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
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
const MAN = await import('../src/guest/acctManual.js');
const { addUsersToVms } = await import('../src/guest/accountService.js');
const { registerGpuGuest } = await import('../src/routes/admin/gpuGuest.js');
const { Router } = (await import('express')).default;
const ssh2 = (await import('ssh2')).default;
// 17회차: 열쇠는 저장소 고정물로(ssh2 가 스스로 만든 ed25519 열쇠의 약 0.3% 를 ssh2.Server 가 읽지 못해 파일이 드물게 적재 실패 — 16회차 W 반증 keyflake)
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const { stripComments } = await import('./_stripComments.js');

/* ── 가짜 vCenter(SOAP) — VM(moref)마다 bad(계정 거부) · nvOk(nvidia-smi 결과를 줌) · 호출을 센다 ── */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const GOM_PROPS_NOAUTH = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
const NV_CSV = '37, 12, 2048, 81920, Disabled, 45\n';
const sv = { bad: new Set(), nvOk: new Set(), rejByUser: {}, valRejByUser: {}, valByUser: {}, startByVm: {}, calls: 0, noAuthMgr: false };
const svReset = () => { sv.bad.clear(); sv.nvOk.clear(); sv.rejByUser = {}; sv.valRejByUser = {}; sv.valByUser = {}; sv.startByVm = {}; sv.calls = 0; sv.noAuthMgr = false; };
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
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
    sv.valByUser[user] = (sv.valByUser[user] || 0) + 1;
    if (sv.bad.has(vm)) { sv.valRejByUser[user] = (sv.valRejByUser[user] || 0) + 1; return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.')); }
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    sv.calls += 1;
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    if (sv.bad.has(vm)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.')); }
    const host = `http://127.0.0.1:${srv.address().port}`;
    if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?vm=${encodeURIComponent(vm)}</returnval></InitiateFileTransferToGuestResponse>`));
    if (op === 'StartProgramInGuest') { sv.startByVm[vm] = (sv.startByVm[vm] || 0) + 1; return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>')); }
    if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
    if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(sv.nvOk.has(vm) ? NV_CSV : OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?vm=${encodeURIComponent(vm)}&amp;p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
    return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
  }
  if (body.includes('GuestOperationsManager')) return send(200, sv.noAuthMgr ? GOM_PROPS_NOAUTH : GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

/* ── 가짜 sshd — mode 'pubkey'(비밀번호 방식 불허 — publickey 만 내밂) · 'pw'(password + keyboard-interactive — SSSD/AD 흉내) ── */
const LOCAL_IP = (() => { for (const v of Object.values(os.networkInterfaces())) for (const a of v || []) if (a && a.family === 'IPv4' && !a.internal && SC.usableIp(a.address)) return a.address; return null; })();
const NO_IP = LOCAL_IP ? false : '이 기계에 루프백이 아닌 IPv4 가 없어 SSH 장면을 건너뜀(폴러는 루프백을 SSH 대상으로 받지 않는다)';
const sd = { mode: 'pubkey', goodPw: '', nvOut: '', seen: [], pwHits: 0, logins: 0 };
const sdReset = (mode = 'pubkey', goodPw = '', nvOut = '') => { Object.assign(sd, { mode, goodPw, nvOut, seen: [], pwHits: 0, logins: 0 }); };
const hostKey = ed25519Key().pem;
const sshd = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  client.on('authentication', (ctx) => {
    sd.seen.push(ctx.method);
    const methods = sd.mode === 'pubkey' ? ['publickey'] : ['password', 'keyboard-interactive'];
    if (ctx.method === 'password') { sd.pwHits += 1; if (sd.mode === 'pw' && sd.goodPw && ctx.password === sd.goodPw) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); }
    if (ctx.method === 'keyboard-interactive' && sd.mode === 'pw') {
      return ctx.prompt([{ prompt: 'Password: ', echo: false }], (ans) => { sd.pwHits += 1; if (sd.goodPw && ans?.[0] === sd.goodPw) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); });
    }
    return ctx.reject(methods);
  });
  client.on('ready', () => client.on('session', (accept) => { const s = accept(); s.on('exec', (acc, _rej, info) => { const st = acc(); st.write(/nvidia-smi/.test(info.command) && sd.nvOut ? sd.nvOut : ''); st.exit(0); st.end(); }); }));
  client.on('error', () => {});
});
if (LOCAL_IP) { await new Promise((r) => sshd.listen(0, LOCAL_IP, r)); test.after(() => new Promise((r) => sshd.close(() => r()))); }
const SSH_PORT = LOCAL_IP ? sshd.address().port : 22;

/* ── 세상 ── */
const T = 60_000;
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(3, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: `${vc}-h1`, ...o });
const gpuRow = (vc, n, o = {}) => vmRow(vc, n, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, ipAddress: LOCAL_IP || '192.0.2.250', ...o });
/** 등록부 · GPU 게스트 설정 · 스냅샷을 한 번에. gset: vCenter 마다 { username, password, winUsername?, vms? }. */
function world(vcs, vms, gset, { method = 'ssh' } = {}) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: method, sshPort: SSH_PORT, concurrency: 4, timeoutMs: 5000, vcenters: Object.fromEntries(vcs.map((vc) => [vc, { enabled: true, ...gset }])) }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), vms, hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
}
const fresh = () => { gpuAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GPU._resetGpuSshHoldForTest(); svReset(); sdReset(); GPU._setGpuTargetRandomForTest(() => 0.5); MAN._setManualTargetRandomForTest(() => 0.5); };
const kindAt = (vc, cr) => ACCT.acctStopKind(ACCT.peekAcctStop(gpuAuthGuard, guestAccountStopDev, vc, cr));
const vmRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop({ id: `vm|${vc}|${vmId}`, username: cr.username, password: cr.password });
const sshRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop(gpuSshStopDev(vc, vmId, cr));
const diagOf = (vc) => GPU.getGpuGuestDiag().vcenters.find((d) => d.vcId === vc);
const osScanCfg = (scope) => { fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope, maxVms: 100, concurrency: 4, rescanDays: 0 })); OSS._resetOsScanSettingsCacheForTest(); };
const router = Router(); registerGpuGuest(router);
const testRoute = router.stack.find((l) => l.route?.path === '/gpu-guest/test' && l.route.methods.post).route.stack.at(-1).handle;
const callTest = (body) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(x) { resolve({ code: this.code, body: x }); } };
  testRoute({ body, user: { username: 'admin', role: 'admin' }, query: {} }, res, (e) => resolve({ code: 500, body: String(e) }));
});
const manualAt = async (min, fn) => { MAN._setManualAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { MAN._setManualAcctClockForTest(null); } };

/* ══════════════════ M2 — 한 번만 모드(sshExec): 방식을 먼저 묻고 비밀번호는 한 번 ══════════════════ */
test('M2 sshExec 한 번만 — none 으로 방식을 묻고: publickey 만이면 비밀번호를 보내지 않음(onPasswordSent 없음) · password+k-i 면 틀린 비밀번호 한 번 · k-i 만이면 k-i 로 한 번', { skip: NO_IP }, async () => {
  const go = async (o) => { let sent = 0; const e = await SX.withSsh({ host: LOCAL_IP, port: SSH_PORT, username: 'u', password: 'pw-1', readyTimeout: 5000, singlePasswordAttempt: true, onPasswordSent: () => { sent += 1; }, ...o }, async () => ({})).then(() => null, (x) => x); return { e, sent }; };
  sdReset('pubkey');
  let r = await go();
  assert.equal(SX.isSshAuthError(r.e), true, '인증 실패(같은 client-authentication)');
  assert.equal(r.sent, 0, '비밀번호를 보내지 않았다');
  assert.deepEqual(sd.seen, ['none'], `서버에 닿은 방식 — ${sd.seen}`);
  assert.equal(sd.pwHits, 0);
  sdReset('pw', 'right');
  r = await go();
  assert.equal(SX.isSshAuthError(r.e), true);
  assert.equal(r.sent, 1);
  assert.deepEqual(sd.seen, ['none', 'password'], '틀린 비밀번호 뒤 k-i 로 다시 보내지 않는다');
  assert.equal(sd.pwHits, 1);
  sdReset('pw', 'right');
  r = await go({ password: 'right' });
  assert.equal(r.e, null, '맞는 비밀번호는 통한다');
  assert.equal(sd.logins, 1);
  // k-i 만 내미는 서버 — k-i 로 한 번(빈 비밀번호여도 '보냄' — 서버가 확인한다)
  sdReset('pw', 'right');
  const kiOnly = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => { sd.seen.push(ctx.method); if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'P: ', echo: false }], (a) => { sd.pwHits += 1; return a?.[0] === 'right' ? ctx.accept() : ctx.reject(['keyboard-interactive']); }); return ctx.reject(['keyboard-interactive']); });
    client.on('ready', () => {}); client.on('error', () => {});
  });
  await new Promise((res) => kiOnly.listen(0, LOCAL_IP, res));
  try {
    let sent = 0;
    const e = await SX.withSsh({ host: LOCAL_IP, port: kiOnly.address().port, username: 'u', password: '', readyTimeout: 5000, singlePasswordAttempt: true, onPasswordSent: () => { sent += 1; } }, async () => ({})).then(() => null, (x) => x);
    assert.equal(SX.isSshAuthError(e), true);
    assert.deepEqual(sd.seen, ['none', 'keyboard-interactive']);
    assert.equal(sent, 1, '빈 비밀번호를 k-i 로 보냈다 — 보냄');
    assert.equal(sd.pwHits, 1);
  } finally { await new Promise((res) => kiOnly.close(() => res())); }
});

/* ══════════════════ M2 — 호출부 스윕: 장부 · 계정 단위 정지를 쓰는 SSH 호출은 모두 singlePasswordAttempt ══════════════════ */
test('M2 스윕 — withSsh 호출부 표(한 번만 / 예외 · 사유) · 장부를 쓰는 파일은 직접 SSH 하지 않고 한 번만 파일을 거친다', () => {
  // 'single' = 그 파일의 withSsh 호출은 모두 첫 인자가 객체이고 singlePasswordAttempt: true. 예외 = 장부 · 계정 단위 정지를 쓰지 않는 장비 수집 · 배포(v3.25 F1 '다른 장비 수집기는 예전 그대로').
  const DEVICE = '장비 수집 · 배포 — 장부 · 계정 단위 정지(acctGate · sshaccess/accountGate)를 쓰지 않음(v3.25 F1 범위 밖)';
  const TABLE = {
    'gpu/sshCollect.js': [2, 'single'],              // GPU 게스트 수집 · 게스트 테스트(장부) · 물리 서버 탐지(장부는 아니지만 IP 대역 전체에 같은 계정 — 14회차에 함께 켬)
    'sshaccess/readServer.js': [1, 'single'], 'sshaccess/service.js': [1, 'single'], 'sshaccess/loginOnce.js': [1, 'single'],
    'bmusage/collectors/osSsh.js': [1, 'single'], 'bmusage/onboard/connTest.js': [1, 'single'], 'bmusage/snapshot/run.js': [1, 'single'], 'bmstor/collect.js': [1, 'single'], 'hyperv/collect.js': [1, 'single'],   // v3.136 Hyper-V — AD 도메인 계정(잠금)
    'rma/exec.js': [1, 'single'],                    // 예약 SSH 점검의 인증 거부 정지(rma/testRunner.js openSshLogin)가 '거부 한 번 = 틀린 로그인 한 번' 으로 센다(v3.141)
    'agent/deploy.js': [5, DEVICE], 'isidu/collect.js': [3, DEVICE], 'llm/ollamaDeploy.js': [1, DEVICE], 'net/tcpdump.js': [2, DEVICE], 'pdu/collectors/apcSsh.js': [1, DEVICE],
    'proxy/deploy.js': [3, DEVICE], 'relaytopo/ops.js': [2, DEVICE], 'rma/deploy.js': [3, DEVICE], 'routes/remote.js': [1, DEVICE],
    'sanswitch/collectors/fosSsh.js': [1, DEVICE], 'sanswitch/flowJobs.js': [1, DEVICE], 'sanswitch/perfPoller.js': [1, DEVICE],
    'storage/collectors/cliSsh.js': [1, DEVICE], 'storage/collectors/isilonSsh.js': [1, DEVICE], 'storage/inspect/runner.js': [1, DEVICE], 'storage/nodeLoadPoller.js': [1, DEVICE],
  };
  const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p); } return out; };
  /** withSsh( 뒤 첫 인자 — 객체 글자면 그 본문(괄호 짝 맞춤), 아니면 null. */
  const firstArg = (code, at) => {
    let i = at; while (/\s/.test(code[i])) i += 1;
    if (code[i] !== '{') return null;
    let depth = 0;
    for (let j = i; j < code.length; j += 1) { if (code[j] === '{') depth += 1; else if (code[j] === '}') { depth -= 1; if (depth === 0) return code.slice(i, j + 1); } }
    return null;
  };
  const got = {}; const bad = []; const ledgerFiles = [];
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    const code = stripComments(fs.readFileSync(f, 'utf8'));
    if (/from '[./]*(?:ossec\/)?acctGate\.js'|from '[./]*(?:guest\/)?acctManual\.js'/.test(code) && rel !== 'ossec/acctGate.js') ledgerFiles.push(rel);
    if (rel === 'proxy/sshExec.js') continue;
    const calls = [...code.matchAll(/(?<![\w$])(?:[\w$]+\.)?withSsh\(/g)];
    if (!calls.length) continue;
    got[rel] = calls.length;
    const want = TABLE[rel];
    if (!want) { bad.push(`${rel}: 표에 없는 withSsh 호출 ${calls.length}건 — 한 번만(singlePasswordAttempt)인지 예외인지 가를 것`); continue; }
    if (want[1] !== 'single') continue;
    for (const m of calls) {
      const arg = firstArg(code, m.index + m[0].length);
      if (!arg || !/singlePasswordAttempt:\s*true/.test(arg)) bad.push(`${rel}: withSsh 호출에 singlePasswordAttempt: true 없음 — ${code.slice(m.index, m.index + 120).replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(got, Object.fromEntries(Object.entries(TABLE).map(([k, v]) => [k, v[0]])), '호출 수가 바뀌면 표를 다시 가를 것');
  // 장부를 쓰는 파일(일곱 도구 + 손잡이)은 직접 SSH 하지 않는다 — SSH 는 한 번만 파일(gpu/sshCollect.js)을 거친다
  //   19회차(R18-M2 ②): gpu/settings.js — 저장 계정이 바뀐 VM · vCenter 를 옛 키의 확인 후보에서 뺀다(forgetVm · forgetShared — 장부 메모리만 · SSH 없음)
  assert.deepEqual(ledgerFiles.sort(), ['gpu/poller.js', 'gpu/settings.js', 'guest/accountService.js', 'guest/acctManual.js', 'inventory/osScanner.js', 'keyvault/adapters/vm.js', 'ossec/runner.js', 'pwrotate/acctHold.js', 'routes/admin/gpuGuest.js', 'search/deepSearch.js', 'security/guestScanScheduler.js'].sort());
  for (const rel of ledgerFiles) assert.ok(!(rel in got), `${rel} 은 장부를 쓰면서 withSsh 를 직접 부른다`);
  const viaCollect = ['gpu/poller.js', 'routes/admin/gpuGuest.js'].filter((rel) => /collectVmGpuSsh|testVmGuestSsh/.test(stripComments(fs.readFileSync(path.join(SRC, rel), 'utf8'))));
  assert.deepEqual(viaCollect, ['gpu/poller.js', 'routes/admin/gpuGuest.js']);
});

/* ══════════════════ M1 — 비밀번호 로그인을 받지 않는 sshd 는 계정 거부가 아니다 ══════════════════ */
test('M1 ① SSH 방식 · sshd 가 publickey 만 — 장부 · 계정 기록 · VM 기록 없음 · 비밀번호를 보내지 않음 · 다른 도구(OS 판별 주기)는 그 vCenter 의 VM 을 모두 본다', { skip: NO_IP }, async () => {
  fresh(); sdReset('pubkey');
  const vcs = ['pA', 'pB'];
  const gvms = vcs.flatMap((vc, k) => Array.from({ length: 3 }, (_, i) => gpuRow(vc, 100 + k * 10 + i)));
  const others = vcs.flatMap((vc, k) => Array.from({ length: 3 }, (_, i) => vmRow(vc, 200 + k * 10 + i)));
  const cr = { username: 'root', password: 'right-1' };
  world(vcs, [...gvms, ...others], cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, 0, `비밀번호가 sshd 에 닿지 않는다 — ${sd.seen}`);
  assert.deepEqual([...new Set(sd.seen)], ['none']);
  const L = ACCT._ledgerOfForTest(cr);
  assert.ok(!L || (!L.cut && !L.consec), `장부에 거부가 없다 — ${JSON.stringify({ cut: L?.cut, consec: L?.consec })}`);
  assert.deepEqual(vcs.map((vc) => kindAt(vc, cr)), [null, null], '계정 단위 기록 없음');
  assert.equal(gvms.filter((v) => vmRec(v.vcenterId, v.id, cr)).length, 0, '공용 VM 단위 기록 없음');
  for (const vc of vcs) {
    const d = diagOf(vc);
    assert.equal(d.authStoppedVms || 0, 0);
    assert.equal(d.results.length, 3);
    for (const r of d.results) { assert.equal(r.ok, false); assert.ok(r.error.includes(SC.SSH_PW_REFUSED_TEXT), r.error); assert.doesNotMatch(r.error, /인증 실패|게스트 로그인 실패/); }
  }
  // 다른 도구: OS 판별 주기 — 같은 계정 · 게스트 작업으로는 6대 모두 통함
  osScanCfg('pA');
  const r = await quietly(() => OSS.runOsScanNow('pA', { trigger: 'auto' }));
  assert.equal(r.found, 6, `OS 판별이 그 vCenter 의 VM 을 모두 본다 — ${JSON.stringify(r)}`);
  // 다음 GPU 폴도 '인증 실패로 정지' 가 아니다(그대로 SSH 를 묻고 — 비밀번호는 여전히 보내지 않음)
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, 0);
  assert.ok(diagOf('pA').results.every((x) => !x.authStopped && !/주기 수집 정지/.test(x.error)));
});

test('M1 ① 대조 — 개인키 로그인이 거부되면 그 키가 판정된 것(계정 거부 표지) · 비밀번호 길의 \'받지 않음\' 과 가른다(빠른 SSH 테스트 · 개인키)', { skip: NO_IP }, async () => {
  sdReset('pubkey');
  const key = ed25519Key().pem;
  const r = await SC.testVmGuestSsh({ ipAddresses: [LOCAL_IP] }, { username: 'u', password: '', privateKey: key }, { timeoutMs: 5000, port: SSH_PORT });
  assert.equal(r.login, false);
  assert.equal(r.authFailed, true, JSON.stringify(r));
  assert.equal(r.sshPwRefused, undefined);
  assert.ok(sd.seen.includes('publickey'), sd.seen.join(','));
  const r2 = await SC.testVmGuestSsh({ ipAddresses: [LOCAL_IP] }, { username: 'u', password: 'pw' }, { timeoutMs: 5000, port: SSH_PORT });
  assert.equal(r2.sshPwRefused, true); assert.equal(r2.authFailed, undefined);
  assert.ok(r2.error.includes(SC.SSH_PW_REFUSED_TEXT));
});

test('M1 ② auto · 게스트 작업은 계정을 받아들였는데(결과를 못 읽음) SSH 가 그 비밀번호를 거부 — 공용 VM 기록 없음 · SSH 폴백 전용 기록 · 다음 폴은 SSH 로 넘어가지 않음 · 장부는 통함', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'not-this');   // sshd 는 비밀번호 방식을 받지만 이 계정의 비밀번호를 거부(AllowUsers · PAM 설정 흉내)
  const vc = 'qA';
  const gvms = Array.from({ length: 2 }, (_, i) => gpuRow(vc, 300 + i));
  const others = Array.from({ length: 3 }, (_, i) => vmRow(vc, 320 + i));
  const cr = { username: 'root', password: 'right-2' };
  world([vc], [...gvms, ...others], cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, 2, 'VM 마다 SSH 비밀번호 한 번');
  assert.deepEqual(gvms.map((v) => !!vmRec(vc, v.id, cr)), [false, false], '공용 VM 단위 기록 없음(다섯 도구가 그 VM 을 건너뛰지 않게)');
  assert.deepEqual(gvms.map((v) => !!sshRec(vc, v.id, cr)), [true, true], 'SSH 폴백 전용 기록');
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.anyOk, true); assert.equal(L.consec, 0); assert.equal(L.cut, null);
  assert.equal(diagOf(vc).authStoppedVms || 0, 0);
  // 다른 도구 — OS 판별 주기는 GPU VM 도 본다
  osScanCfg(vc); sv.startByVm = {};
  const r = await quietly(() => OSS.runOsScanNow(vc, { trigger: 'auto' }));
  assert.equal(r.found, 5, JSON.stringify(r));
  // 다음 GPU 폴 — SSH 로 넘어가지 않는다(폴마다 SSH 실패 로그온이 쌓이지 않게) · 사유를 진단에
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, 2, 'SSH 로 다시 보내지 않았다');
  for (const x of diagOf(vc).results) assert.ok(x.error.includes(GPU.SSH_HELD_TEXT), x.error);
  // 16회차: ssh| 는 방식 'ssh' 의 폴에도 듣는다(결정 2 로 그 방식에서도 ssh| 를 남긴다 — 폴마다 SSH 실패 로그온이 쌓이지 않게) — 관리자가 sshd 쪽을 고쳐도 폴은 다시 가지 않는다
  sd.goodPw = cr.password; sd.nvOut = NV_CSV;
  world([vc], [...gvms, ...others], cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, 2, '방식 ssh 의 폴도 ssh| 가 있는 VM 에는 SSH 로 가지 않는다');
  assert.equal(diagOf(vc).collected || 0, 0);
  for (const x of diagOf(vc).results) assert.ok(x.error.includes(GPU.SSH_HELD_TEXT), x.error);
  // 푸는 길(글이 가리킴 — R15-L4): 방식 SSH 로 게스트 테스트가 성공하면 ssh| 를 지운다 → 그 뒤 폴은 SSH 로 수집
  for (const v of gvms) { const t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'ssh' })); assert.equal(t.body.results[0].read, true); }
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(diagOf(vc).collected, 2);
  assert.deepEqual(gvms.map((v) => !!sshRec(vc, v.id, cr)), [false, false], 'SSH 로 통하면 ssh| 기록을 지운다');
  // 비밀번호를 고치면(지문이 바뀜) 다시 SSH 로 넘어간다(옛 지문의 기록은 새 계정을 막지 않는다)
  sd.goodPw = 'not-this'; sd.nvOut = '';
  world([vc], [...gvms, ...others], cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.deepEqual(gvms.map((v) => !!sshRec(vc, v.id, cr)), [true, true]);
  const hits = sd.pwHits;
  const cr2 = { username: 'root', password: 'right-2b' };
  world([vc], [...gvms, ...others], cr2, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, hits + 2);
});

test('M1 ② 대조 — SSH 방식에서 SSH 가 비밀번호를 거부하고 게스트도 그 계정을 거부하면(계정이 틀림) 장부의 거부 · 상한 4 = 실패 로그온 4(M2 · 16회차: 확인 호출 포함)', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'right-ad');
  const vcs = ['kA', 'kB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => gpuRow(vc, 400 + k * 10 + i)));
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);   // 16회차(결정 2): 게스트 작업 확인도 거부 — 계정이 틀렸다
  const cr = { username: 'svc-ad', password: 'wrong' };
  world(vcs, vms, cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.consec, 4); assert.equal(L.cut?.kind, 'nobasis');
  const valRej = sv.valRejByUser['svc-ad'] || 0;
  assert.equal(sd.pwHits + valRej, 4, `실패 로그온(sshd 에 닿은 틀린 비밀번호 + 확인 호출 거부) = 장부가 센 거부(예전 8) — ${sd.seen.join(',')} · 확인 거부 ${valRej}`);
  assert.equal(valRej, 1, '확인 호출은 상한 안에서 첫 거부에만');
  // 게스트가 거부한 VM(확인 거부)은 공용 VM 기록 · 확인을 보내지 못한 SSH 거부는 SSH 전용 기록(게스트가 거부한 적이 없다)
  assert.equal(vms.filter((v) => vmRec(v.vcenterId, v.id, cr)).length, 1);
  assert.equal(vms.filter((v) => sshRec(v.vcenterId, v.id, cr)).length, sd.pwHits - 1);
});

test('L2 — SSH 로 받아들여진 VM 은 장부의 통함이되 확인 후보가 아니다(게스트 작업으로 통한 VM 만) · 16회차: SSH 로그인 뒤 결과 없음도 통함(L3 — 결정 2 로 닫음)', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'right-3', NV_CSV);   // SSH 로 결과까지
  const cr = { username: 'root', password: 'right-3' };
  world(['lA'], [gpuRow('lA', 500)], cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  let L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.anyOk, true);
  assert.equal((L.good.get('lA') || []).length, 0, 'SSH 로 통한 VM 은 확인 후보가 아니다');
  assert.equal(GPU.getGpuGuestDiag().vcenters[0].collected, 1);
  // 게스트 작업으로 통함 → 후보
  fresh();
  world(['lA'], [gpuRow('lA', 510)], cr, { method: 'guestops' });
  sv.nvOk.add('vm-510');
  await quietly(() => GPU.pollGpuGuestOnce());
  L = ACCT._ledgerOfForTest(cr);
  assert.deepEqual((L.good.get('lA') || []).map((x) => x.vmId), ['lA:vm-510']);
  // L3(16회차 — 사용자 결정 2 로 닫음) — SSH 로그인은 통했는데 결과 없음: 서버가 비밀번호를 받아들였다 → 장부의 통함(확인 후보는 아님)
  fresh(); sdReset('pw', 'right-3', '');
  world(['lA'], [gpuRow('lA', 520)], cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  L = ACCT._ledgerOfForTest(cr);
  assert.equal(L?.anyOk, true, JSON.stringify({ anyOk: L?.anyOk, consec: L?.consec }));
  assert.equal((L.good.get('lA') || []).length, 0);
  assert.equal(sd.logins, 1);
});

test('L7 — GPU 폴러: 정지 기록 파일을 못 읽는 동안의 VM 은 인증 실패가 아니다(acctUnread · 건너뜀 행 · 인증 실패 수에 넣지 않음)', async () => {
  fresh();
  const cr = { username: 'root', password: 'right-7' };
  const vms = Array.from({ length: 3 }, (_, i) => gpuRow('uA', 600 + i));
  world(['uA'], vms, cr, { method: 'guestops' });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);   // 탐침으로 지나간 한 대가 거부 → 그 지문은 못 읽는 동안 멈춤(나머지는 '못 읽음' 정지)
  const f = path.join(DIR, 'gpu-auth-stops.json');
  fs.rmSync(f, { force: true }); fs.mkdirSync(f);   // 읽기 오류(EISDIR)
  try {
    gpuAuthGuard._resetForTest();
    await quietly(() => GPU.pollGpuGuestOnce());
    const d = diagOf('uA');
    assert.ok(gpuAuthGuard.unreadable(), '못 읽는 중');
    assert.equal(sv.rejByUser.root, 1, '지문마다 한 대만 탐침으로 지나간다');
    assert.equal(d.authStoppedVms, 1, '실제 거부 한 대만 인증 실패로 센다(예전: 못 읽음 정지 둘도 셌다 — 3)');
    const skipped = d.results.filter((x) => x.acctSkipped === true);
    assert.equal(skipped.length, 2);
    assert.equal(d.acctUnread, 2);
    for (const x of skipped) { assert.match(x.error, /정지 기록 파일을 읽지 못해/); assert.match(x.error, /인증 실패가 확인된 것이 아닙니다/); assert.equal(x.authStopped, undefined); }
    assert.equal(d.acctSkippedVms || 0, 0, '계정 판정의 건너뜀 수에 넣지 않는다(화면 글이 따로 말한다)');
  } finally { fs.rmSync(f, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
  // 못 읽는 동안 탐침으로 지나간 한 대를 게스트가 **받아들이면**(결과는 못 읽음) 그 지문은 통한다 — 나머지도 돈다(예전: 결과가 왔을 때만 지워 탐침이 10분 붙잡혔다)
  fresh();
  world(['uA'], vms, cr, { method: 'guestops' });
  fs.rmSync(f, { force: true }); fs.mkdirSync(f);
  try {
    gpuAuthGuard._resetForTest();
    await quietly(() => GPU.pollGpuGuestOnce());
    const d = diagOf('uA');
    assert.equal(Object.keys(sv.startByVm).length, 3, `받아들임이 탐침을 푼다 — ${JSON.stringify(d.results.map((x) => x.error))}`);
    assert.equal(d.acctUnread || 0, 0);
  } finally { fs.rmSync(f, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
});

/* ══════════════════ M3 — 게스트 테스트 · 게스트 계정 추가도 장부 ══════════════════ */
test('M3 게스트 테스트 — 장부가 끊은 계정: 식힘 안 0(행마다 사유) · 그 뒤 누를 때마다 1 · auto 는 게스트 작업 거부 뒤 SSH 로 다시 보내지 않음', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'x');
  const vcs = ['tA', 'tB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 8 }, (_, i) => gpuRow(vc, 700 + k * 10 + i)));
  const cr = { username: 'svc-ad', password: 'wrong' };
  world(vcs, vms, cr, { method: 'guestops' });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  const items = vms.filter((v) => v.vcenterId === 'tA').map((v) => ({ vmId: v.id, useShared: true }));
  const base = () => ({ val: sv.valRejByUser['svc-ad'] || 0, guest: sv.rejByUser['svc-ad'] || 0, ssh: sd.pwHits });
  // ① 식힘 안 — 로그온 0 · 모든 행이 건너뜀(사유)
  let b0 = base();
  let t = await quietly(() => callTest({ vcenterId: 'tA', items, method: 'auto' }));
  assert.equal(t.code, 200);
  assert.deepEqual(base(), b0, '식힘 안에는 로그온하지 않는다');
  assert.equal(t.body.results.length, 8);
  for (const x of t.body.results) { assert.equal(x.acctSkipped, true); assert.equal(x.login, false); assert.match(x.error, /멈춘 지 30분이 안 되어/); }
  assert.equal(t.body.auth.acctSkipped, 8);
  // ② 식힘 뒤 — 누를 때마다 1(거부면 바로 다시 끊김 · 남은 VM 은 건너뜀) · 게스트 작업 거부 뒤 SSH 로 다시 보내지 않음
  for (const min of [31, 62]) {
    b0 = base();
    t = await manualAt(min, () => callTest({ vcenterId: 'tA', items, method: 'auto' }));
    const d = base();
    assert.equal((d.val - b0.val) + (d.guest - b0.guest), 1, `누름 한 번에 실패 로그온 1 — ${JSON.stringify([b0, d])}`);
    assert.equal(d.ssh - b0.ssh, 0, '게스트 작업 거부 뒤 SSH 로 다시 보내지 않는다(예전 VM 마다 2)');
    const tried = t.body.results.filter((x) => !x.acctSkipped);
    assert.equal(tried.length, 1); assert.equal(tried[0].authFailed, true);
    assert.ok(t.body.results.filter((x) => x.acctSkipped).every((x) => /그 계정을 멈췄습니다/.test(x.error)));
  }
});

test('M3 게스트 테스트 — 대상 준비(vCLS · Windows VM 에 Linux 공용 계정 금지) · 성공은 장부의 통함(계정 · vCenter 기록이 풀려 다른 도구가 다시 돈다) · 손으로 넣은 계정은 |input · VM 기록은 설정 계정만', { skip: NO_IP }, async () => {
  fresh();
  const vc = 'wA';
  const lin = Array.from({ length: 5 }, (_, i) => gpuRow(vc, 800 + i));
  const win = gpuRow(vc, 820, { guestOS: 'Microsoft Windows Server 2022 (64-bit)' });
  const cls = gpuRow(vc, 821, { name: 'vCLS-abc' });
  const cr = { username: 'root', password: 'pw-a' };
  world([vc, 'wB'], [...lin, win, cls, vmRow('wB', 830), vmRow('wB', 831)], cr, { method: 'guestops' });
  // 대상 준비 — 로그온 없이 사유
  let t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: win.id, useShared: true }, { vmId: cls.id, useShared: true }] }));
  assert.equal(sv.valByUser.root || 0, 0, '로그온하지 않음');
  assert.match(t.body.results[0].error, /Windows VM 에 Linux 공용 계정을 쓰지 않습니다/);
  assert.equal(t.body.results[1].acctSkipped, true); assert.match(t.body.results[1].error, /vCLS/);
  // 계정이 끊긴 상태(어디서도 안 통함 — 계정 단위 기록 account) — 관리자가 게스트 쪽에서 고친 뒤 테스트가 통하면 계정 기록이 풀린다
  for (const v of lin) sv.bad.add(v.id.split(':')[1]);
  sv.bad.add('vm-830'); sv.bad.add('vm-831');
  osScanCfg('');
  await quietly(() => OSS.runOsScanNow('', { trigger: 'auto' }));
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  assert.equal(kindAt(vc, cr), 'account');
  sv.bad.clear();
  t = await manualAt(31, () => callTest({ vcenterId: vc, items: [{ vmId: lin[4].id, useShared: true }] }));
  assert.equal(t.body.results[0].login, true);
  assert.equal(kindAt(vc, cr), null, '계정 단위 기록이 풀렸다(테스트 성공 = 장부의 통함 — 다른 도구와 같은 근거)');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null);
  assert.deepEqual((ACCT._ledgerOfForTest(cr).good.get(vc) || []).map((x) => x.vmId), [lin[4].id], '게스트 작업으로 통함 → 확인 후보');
  // 그 뒤(식힘 뒤 시각)의 OS 판별 주기 — 이 vCenter 에서 계정이 풀려 다시 돈다(그 VM 의 기록도 테스트가 지웠다)
  osScanCfg(vc);
  OSS._setAcctClockForTest(() => Date.now() + 32 * T);
  let r; try { r = await quietly(() => OSS.runOsScanNow(vc, { trigger: 'auto' })); } finally { OSS._setAcctClockForTest(null); }
  assert.ok(r.found >= 1, `계정이 풀려 OS 판별 주기가 다시 돈다 — ${JSON.stringify(r)}`);
  assert.equal(r.auth?.breakerSkipped || 0, 0, JSON.stringify(r.auth));
  // 손으로 넣은 다른 계정의 거부 — VM 단위 기록은 쓰지 않는다 · 계정 기록은 |input 자리
  fresh();
  world([vc], lin, cr, { method: 'guestops' });
  for (const v of lin) sv.bad.add(v.id.split(':')[1]);
  const typed = { username: 'ops', password: 'typed-pw' };
  t = await quietly(() => callTest({ vcenterId: vc, items: lin.map((v) => ({ vmId: v.id, username: typed.username, password: typed.password })) }));
  assert.equal(sv.valRejByUser.ops, 3, 'vCenter 하나 — 3 에서 그곳만 멈춤');
  assert.equal(lin.filter((v) => vmRec(vc, v.id, typed)).length, 0, '손으로 넣은 계정은 VM 단위 기록을 쓰지 않는다');
  assert.ok(gpuAuthGuard.peekAuthStop({ ...guestAccountStopDev(vc, typed), id: `${guestAccountStopDev(vc, typed).id}|input` }), '계정 기록은 |input 자리');
  assert.equal(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, typed)), null);
  // 설정 계정의 거부는 VM 단위 기록
  fresh();
  world([vc], lin, cr, { method: 'guestops' });
  sv.bad.add('vm-800');
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: lin[0].id, useShared: true }] }));
  assert.equal(t.body.results[0].authFailed, true);
  assert.ok(vmRec(vc, lin[0].id, cr), '설정 계정의 거부는 그 VM 의 주기 기록');
});

test('M3 게스트 테스트 — 확인 호출이 없는 vCenter(GuestAuthManager 모름): 로그인 성공을 미리 말하지 않고 읽기 단계의 거부를 장부의 거부로 · 받아들이면 통함', async () => {
  fresh(); sv.noAuthMgr = true;
  const vc = 'nA';
  const cr = { username: 'root', password: 'pw-n' };
  const [a, b] = [gpuRow(vc, 950), gpuRow(vc, 951)];
  world([vc], [a, b], cr, { method: 'guestops' });
  sv.bad.add('vm-950');
  let t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: a.id, useShared: true }], method: 'guestops' }));
  assert.equal(t.body.results[0].login, false, '거부된 계정에 로그인 성공(✓)을 보이지 않는다');
  assert.equal(t.body.results[0].authFailed, true);
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 1);
  assert.ok(vmRec(vc, a.id, cr));
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: b.id, useShared: true }], method: 'guestops' }));
  assert.equal(t.body.results[0].login, true, '읽기 단계가 계정을 받아들였다');
  assert.equal(ACCT._ledgerOfForTest(cr).anyOk, true);
});

test('M3 게스트 테스트 auto — 게스트 작업이 받아들이고 SSH 만 거부: ssh| 기록 · 다음 누름은 SSH 로 넘어가지 않음 · 방식 ssh 로는 다시 확인', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'other');
  const vc = 'xA';
  const v = gpuRow(vc, 900);
  const cr = { username: 'root', password: 'pw-x' };
  world([vc], [v], cr, { method: 'auto' });
  let t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'auto' }));
  assert.equal(t.body.results[0].login, true, '게스트 작업은 받아들였다');
  assert.equal(sd.pwHits, 1);
  assert.ok(sshRec(vc, v.id, cr)); assert.equal(vmRec(vc, v.id, cr), null);
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'auto' }));
  assert.equal(sd.pwHits, 1, 'SSH 로 다시 보내지 않았다');
  assert.ok(t.body.results[0].error.includes(GPU.SSH_HELD_TEXT));
  sd.goodPw = 'pw-x'; sd.nvOut = NV_CSV;
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'ssh' }));
  assert.equal(t.body.results[0].read, true);
  assert.equal(sshRec(vc, v.id, cr), null, 'SSH 로 통하면 ssh| 기록을 지운다');
  // SSH 로만 받아들여진 테스트는 장부의 통함이되 확인 후보가 아니다(폴러 R14-L2 와 같다)
  fresh(); sdReset('pw', 'pw-x', NV_CSV);
  const w = gpuRow(vc, 901);
  world([vc], [w], cr, { method: 'ssh' });
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: w.id, useShared: true }], method: 'ssh' }));
  assert.equal(t.body.results[0].read, true);
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.anyOk, true); assert.equal((L.good.get(vc) || []).length, 0);
});

test('M3 게스트 계정 추가 — 식힘 안 0 · 그 뒤 누를 때마다 1 · 건너뜀은 실패가 아니다 · 정지된 VM(설정 계정)은 시도하지 않음 · Windows VM 에 Linux 공용 계정 금지 · 손으로 넣은 계정은 VM 기록 없음', async () => {
  fresh();
  const vc = 'aA';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 1000 + i));
  const win = vmRow(vc, 1010, { guestOS: 'Microsoft Windows Server 2022 (64-bit)' });
  const cr = { username: 'svc', password: 'wrong-a' };
  world([vc, 'aB'], [...vms, win, vmRow('aB', 1020), vmRow('aB', 1021)], cr);
  for (const v of [...vms, vmRow('aB', 1020), vmRow('aB', 1021)]) sv.bad.add(v.id.split(':')[1]);
  osScanCfg('');
  await quietly(() => OSS.runOsScanNow('', { trigger: 'auto' }));   // 다른 도구가 계정을 끊음
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  const stopped = vms.filter((v) => vmRec(vc, v.id, cr)).map((v) => v.id);
  const add = (o = {}) => addUsersToVms({ vcenterId: vc, vmIds: [...vms, win].map((v) => v.id), username: 'newops', password: 'N3w-pass!', sudo: true, ...o });
  let b0 = sv.rejByUser.svc || 0;
  let a = await quietly(() => add());
  assert.equal((sv.rejByUser.svc || 0) - b0, 0, '식힘 안 0');
  assert.equal(a.fail, 1, `Windows VM 만 실패(계정 없음) — ${JSON.stringify(a.results.map((x) => x.error))}`);
  assert.match(a.results.at(-1).error, /Windows VM 에 Linux 공용 계정을 쓰지 않습니다/);
  assert.equal(a.skipped, 6);
  for (const id of stopped) assert.match(a.results.find((x) => x.vmId === id).error, /거부된 기록이 있어 시도하지 않았습니다/);
  b0 = sv.rejByUser.svc || 0;
  a = await manualAt(31, () => add());
  const tried = a.results.filter((x) => !x.skipped && x.authFailed);
  assert.equal((sv.rejByUser.svc || 0) - b0, stopped.length < vms.length ? 1 : 0, '식힘 뒤 누름 한 번에 1');
  assert.equal(tried.length, stopped.length < vms.length ? 1 : 0);
  // 손으로 넣은 다른 계정 — 거부돼도 VM 단위 기록 없음 · 정지된 VM 도 시도(그 계정의 기록이 아니다)
  fresh();
  world([vc], vms, cr);
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const typed = { username: 'root', password: 'typed-root' };
  a = await quietly(() => addUsersToVms({ vcenterId: vc, vmIds: vms.map((v) => v.id), username: 'newops', password: 'N3w-pass!', guestUser: typed.username, guestPass: typed.password }));
  assert.equal(sv.rejByUser.root, 3, 'vCenter 하나 — 3 에서 그곳만 멈춤(예전 6)');
  assert.equal(a.skipped, 3); assert.equal(a.fail, 3);
  assert.equal(vms.filter((v) => vmRec(vc, v.id, typed)).length, 0);
  // 통함은 장부의 통함
  fresh();
  world([vc], vms, cr);
  a = await quietly(() => addUsersToVms({ vcenterId: vc, vmIds: [vms[0].id], username: 'newops', password: 'N3w-pass!' }));
  assert.equal(a.ok, 1);
  assert.equal(ACCT._ledgerOfForTest(cr).anyOk, true);
});

test('상한 표(14회차 줄) — SSH 길 어디서도 안 통함 4(실패 로그온 4) · 게스트 테스트 · 계정 추가는 식힘 안 0 · 그 뒤 누를 때마다 1 — 문서 · 머리말과 대조', () => {
  const head = fs.readFileSync(path.join(SRC, 'ossec/acctGate.js'), 'utf8');
  assert.match(head, /장부에 붙는 도구는 \*\*일곱\*\*/);
  const man = fs.readFileSync(path.join(SRC, 'guest/acctManual.js'), 'utf8');
  assert.match(man, /식힘\(30분\) 안 0 · 그 뒤 누를 때마다 1/);
  assert.equal(MAN.manualBlockedText({ why: 'acct-cool' }).includes(`${ACCT.COOL_MIN}분`), true);
  assert.doesNotMatch(SC.SSH_PW_REFUSED_TEXT, /인증 실패|게스트 로그인 실패|InvalidGuestLogin/, '계정 거부 판정 낱말을 쓰지 않는다(글로 다시 읽혀 거부로 세지 않게)');
  assert.equal(SC.isGpuAuthError(new Error(`SSH 수집 실패: ${SC.SSH_PW_REFUSED_TEXT}`)), false);
});

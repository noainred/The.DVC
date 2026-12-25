/**
 * v3.108.x OS 보안 점검 — 디버깅 16회차 R-a 묶음 회귀(GPU 게스트 수집 경로 · SSH 실행 · 계정 장부 코어).
 *
 *  결정2  사용자 결정 2(15회차 남긴 것 #A · #B = R14-L3): GPU 수집의 SSH 가 비밀번호를 받고 그 계정을 거부하면 같은 VM 의 게스트 작업(ValidateCredentialsInGuest)으로 한 번 확인 —
 *         받아들이면 SSH 쪽 문제로만(ssh| — 장부의 거부 · vm| 아님) · 거부하면 장부의 거부 하나 더 + vm| · 확인하지 못하면 지금처럼. 확인 호출도 장부 상한 안(acctGate channelRejected).
 *         SSH 먼저 차례의 SSH 수락(결과 없음 포함)은 장부의 통함 · 그때 게스트 작업의 거부는 vm|.
 *  #C     같은 폴에서 같은 계정의 SSH 거부가 문턱(3)에 닿으면 그 계정의 SSH 를 그 폴 · 식힘 동안 멈춤(첫 폴 12 → 3 이하 — 동시 시도는 앞선 시도의 결과를 기다림).
 *  L5     한 번만 모드(none 먼저)의 가장자리 — ⓐ 비밀번호를 받기 전에 받아 준 로그인은 인증 실패가 아닌 오류(통함 근거로 쓰지 않음) ⓑ 부분 성공이면 다음 방식 한 번
 *         ⓒ 비밀번호가 문자열이 아니면 보내지 않음 ⓓ 'SSH 비밀번호 로그인을 받지 않음' 글은 '묻지 않아'. 표준 서버의 동작은 그대로.
 *  L1     계정 후보가 한 vCenter 에만 있으면 맨 앞 후보 하나의 거부로 계정 전체를 끊지 않고 같은 vCenter 의 다음 후보를 한 번 더(확인 ≤ 2 안).
 *  L6     작업 계정 무리의 VM 기록 보기는 다른 작업의 원래 표기로(DOM\job · job@dom).
 *
 * 가짜 sshd 는 이 기계의 루프백이 아닌 IPv4 에 띄운다(폴러가 루프백을 SSH 대상으로 받지 않는다) — 그런 주소가 없으면 GPU SSH 장면은 건너뛴다(사유를 남긴다).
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
// 17회차: 열쇠는 저장소 고정물로(ssh2 가 스스로 만든 ed25519 열쇠의 약 0.3% 를 ssh2.Server 가 읽지 못해 파일이 드물게 적재 실패 — 16회차 W 반증 keyflake)
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const { stripComments } = await import('./_stripComments.js');

/* ── 가짜 vCenter(SOAP) — VM(moref)마다 bad(계정 거부) · tools(게스트 작업 못 함) · nvOk(nvidia-smi 결과) · 호출을 센다 ── */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
const NV_CSV = '37, 12, 2048, 81920, Disabled, 45\n';
const sv = { bad: new Set(), tools: new Set(), nvOk: new Set(), valUnknown: false, rejByUser: {}, valByUser: {}, valRejByUser: {}, vmCalls: {} };
const svReset = () => { sv.bad.clear(); sv.tools.clear(); sv.nvOk.clear(); sv.valUnknown = false; sv.rejByUser = {}; sv.valByUser = {}; sv.valRejByUser = {}; sv.vmCalls = {}; };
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
    sv.valByUser[user] = (sv.valByUser[user] || 0) + 1;
    if (sv.valUnknown || sv.tools.has(vm)) return send(500, UNAVAILABLE());
    if (sv.bad.has(vm)) { sv.valRejByUser[user] = (sv.valRejByUser[user] || 0) + 1; return send(500, INVALID_LOGIN()); }
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    sv.vmCalls[vm] = (sv.vmCalls[vm] || 0) + 1;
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

/* ── 가짜 sshd(GPU 길 — 루프백이 아닌 IPv4) ──
 *  'pw'     password + keyboard-interactive · goodPw 면 받아들임(그 밖은 거부 — 틀린 비밀번호 · AllowUsers 꼴)
 *  'deny'   password + keyboard-interactive 를 내밀되 그 계정은 늘 거부(비밀번호가 맞아도 — PermitRootLogin prohibit-password · AllowUsers 꼴)
 *  'none'   none 을 받아 줌(비밀번호 확인 없이 로그인 — R15-L5 ⓐ)
 *  'kizero' keyboard-interactive 만 내밀고 프롬프트 0개로 거부(R15-L5 ⓓ) */
const LOCAL_IP = (() => { for (const v of Object.values(os.networkInterfaces())) for (const a of v || []) if (a && a.family === 'IPv4' && !a.internal && SC.usableIp(a.address)) return a.address; return null; })();
const NO_IP = LOCAL_IP ? false : '이 기계에 루프백이 아닌 IPv4 가 없어 GPU SSH 장면을 건너뜀(폴러는 루프백을 SSH 대상으로 받지 않는다)';
const sd = { mode: 'pw', goodPw: '', nvOut: '', seen: [], pwHits: 0, logins: 0 };
const sdReset = (mode = 'pw', goodPw = '', nvOut = '') => { Object.assign(sd, { mode, goodPw, nvOut, seen: [], pwHits: 0, logins: 0 }); };
const hostKey = ed25519Key().pem;
const sshd = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  client.on('authentication', (ctx) => {
    sd.seen.push(ctx.method);
    if (sd.mode === 'none') return ctx.method === 'none' ? (sd.logins += 1, ctx.accept()) : ctx.reject(['password']);
    if (sd.mode === 'kizero') return ctx.method === 'keyboard-interactive' ? ctx.prompt([], () => ctx.reject(['keyboard-interactive'])) : ctx.reject(['keyboard-interactive']);
    const methods = ['password', 'keyboard-interactive'];
    const ok = (pw) => sd.mode === 'pw' && sd.goodPw && pw === sd.goodPw;
    if (ctx.method === 'password') { sd.pwHits += 1; if (ok(ctx.password)) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); }
    if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], (ans) => { sd.pwHits += 1; if (ok(ans?.[0])) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); });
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
const morefOfRow = (v) => v.id.split(':')[1];
/** 등록부 · GPU 게스트 설정 · 스냅샷을 한 번에. */
function world(vcs, vms, gset, { method = 'ssh' } = {}) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: method, sshPort: SSH_PORT, concurrency: 4, timeoutMs: 5000, vcenters: Object.fromEntries(vcs.map((vc) => [vc, { enabled: true, ...gset }])) }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), vms, hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
}
const fresh = () => { gpuAuthGuard._resetForTest(); GS.guestScanAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest(); GPU._resetGpuSshHoldForTest(); svReset(); sdReset(); GPU._setGpuTargetRandomForTest(() => 0.5); };
const kindAt = (vc, cr) => ACCT.acctStopKind(ACCT.peekAcctStop(gpuAuthGuard, guestAccountStopDev, vc, cr));
const vmRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop({ id: `vm|${vc}|${vmId}`, username: cr.username, password: cr.password });
const sshRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop(gpuSshStopDev(vc, vmId, cr));
const countRecs = (vms, cr, rec) => vms.filter((v) => rec(v.vcenterId, v.id, cr)).length;
const diagOf = (vc) => GPU.getGpuGuestDiag().vcenters.find((d) => d.vcId === vc);
const osScanCfg = (scope) => { fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope, maxVms: 100, concurrency: 4, rescanDays: 0 })); OSS._resetOsScanSettingsCacheForTest(); };
const gpuAt = async (min, fn) => { GPU._setGpuAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { GPU._setGpuAcctClockForTest(null); } };

/* ══════════════════ L5 — 한 번만 모드(sshExec)의 가장자리 넷 · 표준 서버는 그대로 ══════════════════ */
/** 루프백 sshd 하나를 띄워 withSsh 한 번 — 결과 · 서버가 본 방식 · 서버에 닿은 비밀번호 수 · onPasswordSent 수. */
async function once(onAuth, password, { key = null } = {}) {
  const st = { seen: [], pw: 0, otp: 0 };
  const s = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => { st.seen.push(ctx.method); onAuth(ctx, st); });
    client.on('ready', () => client.on('session', (acc) => { const x = acc(); x.on('exec', (a) => { const c = a(); c.write('ok'); c.exit(0); c.end(); }); }));
    client.on('error', () => {});
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  let sent = 0;
  try {
    const e = await SX.withSsh({ host: '127.0.0.1', port: s.address().port, username: 'u', password, privateKey: key || undefined, readyTimeout: 4000, singlePasswordAttempt: true, onPasswordSent: () => { sent += 1; } }, async () => ({})).then(() => null, (x) => x);
    return { r: e ? (SX.isSshAuthError(e) ? 'AUTHFAIL' : `ERR:${e.code || String(e.message).slice(0, 30)}`) : 'LOGIN', seen: st.seen.join('>'), pw: st.pw, otp: st.otp, sent, e };
  } finally { await new Promise((r) => s.close(() => r())); }
}
const GOOD = 'right';
const pwOnly = (ctx, st) => { const m = ['password']; if (ctx.method === 'password') { st.pw += 1; return ctx.password === GOOD ? ctx.accept() : ctx.reject(m); } return ctx.reject(m); };
const pwKi = (ctx, st) => { const m = ['password', 'keyboard-interactive']; if (ctx.method === 'password') { st.pw += 1; return ctx.password === GOOD ? ctx.accept() : ctx.reject(m); } if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], (a) => { st.pw += 1; return a?.[0] === GOOD ? ctx.accept() : ctx.reject(m); }); return ctx.reject(m); };
const kiOnly = (ctx, st) => { const m = ['keyboard-interactive']; if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], (a) => { st.pw += 1; return a?.[0] === GOOD ? ctx.accept() : ctx.reject(m); }); return ctx.reject(m); };
const pubOnly = (ctx) => ctx.reject(['publickey']);
const twoStep = (otpPrompt) => (ctx, st) => {
  if (ctx.method === 'password') { st.pw += 1; return ctx.password === GOOD ? ctx.reject(['keyboard-interactive'], true) : ctx.reject(['password']); }
  if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: otpPrompt ? 'Verification code: ' : 'Password: ', echo: false }], (a) => { if (otpPrompt) { st.otp += 1; return ctx.reject(['keyboard-interactive']); } st.pw += 1; return a?.[0] === GOOD ? ctx.accept() : ctx.reject(['keyboard-interactive']); });
  return ctx.reject(['password']);
};

test('L5 표준 서버 그대로 — none 으로 방식을 묻고 비밀번호는 한 번(password · password+k-i · k-i 만 · publickey 만)', async () => {
  assert.deepEqual(await once(pwOnly, GOOD).then(({ r, seen, pw, sent }) => [r, seen, pw, sent]), ['LOGIN', 'none>password', 1, 1]);
  assert.deepEqual(await once(pwOnly, 'bad').then(({ r, seen, pw, sent }) => [r, seen, pw, sent]), ['AUTHFAIL', 'none>password', 1, 1]);
  assert.deepEqual(await once(pwKi, 'bad').then(({ r, seen, pw, sent }) => [r, seen, pw, sent]), ['AUTHFAIL', 'none>password', 1, 1], 'password 거부 뒤 k-i 로 다시 보내지 않는다(v3.25 F1)');
  assert.deepEqual(await once(pwKi, '').then(({ r, pw, sent }) => [r, pw, sent]), ['AUTHFAIL', 1, 1], '빈 비밀번호도 서버가 확인한다(보냄 — 14회차)');
  assert.deepEqual(await once(kiOnly, GOOD).then(({ r, seen, pw, sent }) => [r, seen, pw, sent]), ['LOGIN', 'none>keyboard-interactive', 1, 1]);
  assert.deepEqual(await once(kiOnly, 'bad').then(({ r, pw, sent }) => [r, pw, sent]), ['AUTHFAIL', 1, 1]);
  assert.deepEqual(await once(pubOnly, GOOD).then(({ r, seen, pw, sent }) => [r, seen, pw, sent]), ['AUTHFAIL', 'none', 0, 0], 'publickey 만이면 비밀번호를 보내지 않는다(14회차 R14-M1)');
});

test('L5 ⓐ 비밀번호를 받기 전에 받아 준 로그인(none 수락 · 질문 없는 k-i 수락)은 로그인이되 \'보냄\' 이 울리지 않는다(호출부가 통함 근거에서 뺀다) · 개인키 길은 그대로', async () => {
  const a = await once((ctx) => (ctx.method === 'none' ? ctx.accept() : ctx.reject(['password'])), 'whatever');
  assert.deepEqual([a.r, a.seen, a.sent], ['LOGIN', 'none', 0]);
  const k = await once((ctx) => (ctx.method === 'keyboard-interactive' ? ctx.prompt([], () => ctx.accept()) : ctx.reject(['keyboard-interactive'])), GOOD);
  assert.deepEqual([k.r, k.sent], ['LOGIN', 0], '프롬프트 0개 — ssh2 가 처리기를 부르지 않고 답한다(비밀번호를 보내지 않음)');
  // 개인키 길은 처리기를 달지 않는다(그대로) — 키를 받아 준 로그인은 키가 판정된 것
  const kp = { private: ed25519Key().pem };
  const p = await once((ctx) => (ctx.method === 'publickey' ? ctx.accept() : ctx.reject(['publickey'])), undefined, { key: kp.private });
  assert.equal(p.r, 'LOGIN');
});

test('L5 ⓑ 2단계 인증(부분 성공) 뒤에는 아직 쓰지 않은 방식으로 한 번 · 완전한 거부 뒤에는 가지 않는다 · ⓒ 비밀번호가 문자열이 아니면 보내지 않는다', async () => {
  const e = await once(twoStep(false), GOOD);
  assert.deepEqual([e.r, e.seen, e.pw, e.sent], ['LOGIN', 'none>password>keyboard-interactive', 2, 1], '부분 성공(비밀번호가 맞음) 뒤 k-i 로 한 번');
  const w = await once(twoStep(false), 'bad');
  assert.deepEqual([w.r, w.seen, w.pw], ['AUTHFAIL', 'none>password', 1], '비밀번호가 완전히 거부되면 다른 방식으로 다시 보내지 않는다');
  const o = await once(twoStep(true), GOOD);
  // 17회차(반증 R16-L2): 두 번째 요소가 OTP 면 **답하지 않고** 끝낸다(16회차 판은 OTP 자리에 비밀번호를 보내 OTP 실패 1 이 더해졌다) — 결과는 같은 인증 실패
  assert.deepEqual([o.r, o.seen, o.pw, o.otp, o.e?.code], ['AUTHFAIL', 'none>password>keyboard-interactive', 1, 0, 'SSH_SECOND_FACTOR'], '두 번째 요소가 OTP 면 보내지 않고 인증 실패');
  // 부분 성공을 되풀이하는 서버(어긋난 구현) — 방식마다 한 번(같은 방식으로 비밀번호를 거듭 보내지 않는다)
  const loop = await once((ctx, st) => {
    const m = ['password', 'keyboard-interactive'];
    if (ctx.method === 'password') { st.pw += 1; return ctx.reject(m, true); }
    if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], () => { st.pw += 1; ctx.reject(m, true); });
    return ctx.reject(m);
  }, GOOD);
  assert.deepEqual([loop.r, loop.seen, loop.pw], ['AUTHFAIL', 'none>password>keyboard-interactive', 2], '방식마다 한 번 — 부분 성공이 되풀이돼도 password · k-i 를 다시 고르지 않는다');
  for (const srvFn of [pwOnly, pwKi, kiOnly]) {
    const u = await once(srvFn, undefined);
    assert.deepEqual([u.r, u.seen, u.pw, u.sent], ['AUTHFAIL', 'none', 0, 0], '비밀번호가 없으면 password · k-i 를 고르지 않고 보냄 알림도 없다');
  }
});

test('L5 ⓐ ⓓ GPU 길 — none 수락 sshd: 읽은 값은 싣되 장부의 통함 · 기록 지우기의 근거가 아니다(sshPwSent 거짓) · 프롬프트 0개 거부는 \'비밀번호를 묻지 않아\'', { skip: NO_IP }, async () => {
  fresh(); sdReset('none', '', NV_CSV);
  const v = gpuRow('nA', 10);
  const cr = { username: 'root', password: 'pw' };
  const x = await SC.collectVmGpuSsh(v, cr, { port: SSH_PORT, timeoutMs: 4000 });
  assert.equal(x.utilPct, 37); assert.equal(x.sshPwSent, false);
  const t = await SC.testVmGuestSsh(v, cr, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.read, t.pwSent], [true, true, false], '로그인은 됐지만 비밀번호를 보내지 않았다(게스트 테스트 라우트는 통함 근거로 세지 않음)');
  // 폴러 — 값은 싣고 장부는 통함이 아니다 · 앞선 VM 기록(vm|)도 풀지 않는다
  world(['nA'], [v], cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(diagOf('nA').collected, 1);
  const L = ACCT._ledgerOfForTest(cr);
  assert.ok(!L || L.anyOk === false, '비밀번호 확인이 아닌 로그인은 장부의 통함이 아니다');
  // 결과 없는 로그인(접속만 됨)도 같다
  ACCT._resetAcctMemoryForTest(); sd.nvOut = '';
  await quietly(() => GPU.pollGpuGuestOnce());
  const L2 = ACCT._ledgerOfForTest(cr);
  assert.ok(!L2 || L2.anyOk === false, '결과 없는 none 로그인도 통함이 아니다');
  // 프롬프트 0개 거부(ⓓ)
  sdReset('kizero');
  const z = await SC.collectVmGpuSsh(v, cr, { port: SSH_PORT, timeoutMs: 4000 }).then(() => null, (e) => e);
  assert.ok(z.sshPwRefused === true && !z.authFailed, z.message);
  assert.ok(z.message.includes(SC.SSH_PW_REFUSED_TEXT));
  assert.match(SC.SSH_PW_REFUSED_TEXT, /묻지 않아/); assert.doesNotMatch(SC.SSH_PW_REFUSED_TEXT, /내밀지/);
  assert.equal(SC.isGpuAuthError(z), false);
});

/* ══════════════════ 결정 2 — SSH 거부를 같은 VM 의 게스트 작업으로 한 번 확인 ══════════════════ */
test('결정 2 ⓐ sshd 가 그 계정만 거부(게스트 작업은 통함) · 재시작 직후 vCenter 둘 × GPU VM 2 — 계정 끊김 없음 · vm| 0 · ssh| · 장부 통함 · 다른 도구는 그 VM 을 본다', { skip: NO_IP }, async () => {
  fresh(); sdReset('deny');
  const vcs = ['dA', 'dB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 2 }, (_, i) => gpuRow(vc, 100 + k * 10 + i)));
  const cr = { username: 'root', password: 'right-d' };
  world(vcs, vms, cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.cut, null, '예전: 4대로 nobasis 굳은 끊김');
  assert.equal(L.anyOk, true, '확인 호출이 받아들인 VM 은 확인한 통함');
  assert.deepEqual(vcs.map((vc) => kindAt(vc, cr)), [null, null]);
  assert.equal(countRecs(vms, cr, vmRec), 0, '게스트가 거부한 적이 없으니 공용 VM 기록 없음(다른 도구가 그 VM 을 건너뛰지 않게)');
  assert.equal(countRecs(vms, cr, sshRec), sd.pwHits, 'SSH 가 거부한 VM 은 SSH 전용 기록');
  assert.ok(sd.pwHits <= 3, `같은 폴 · 같은 계정의 SSH 거부는 문턱 안(#C) — ${sd.pwHits}`);
  assert.ok((sv.valByUser.root || 0) >= 1 && !(sv.valRejByUser.root), JSON.stringify(sv.valByUser));
  assert.ok(L.good.size >= 1, '확인으로 받아들인 VM 은 확인 후보');
  osScanCfg(vcs[0]);
  const o = await quietly(() => OSS.runOsScanNow(vcs[0], { trigger: 'auto' }));
  assert.equal(o.found, 2, JSON.stringify(o));
  const b = sd.pwHits; const bv = sv.valByUser.root || 0;
  // 17회차(사용자 결정 1 · R16-M1): 첫 폴에서 자리가 없어 확인을 보내지 못한 SSH 거부는 '판정 대기' — 다음 폴은 SSH 없이 그 VM 들에 게스트 작업 확인 하나씩만
  const pendingBefore = vms.filter((v) => SC.sshHeldKindOf(sshRec(v.vcenterId, v.id, cr)) === 'pending').length;
  assert.equal(pendingBefore, sd.pwHits - bv, '확인을 받은 VM 만 확인 통함 · 나머지는 대기');
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, b, '다음 폴은 SSH 로 가지 않는다(ssh| · 계정 멈춤)');
  assert.equal((sv.valByUser.root || 0) - bv, pendingBefore, '대기 VM 마다 확인 하나');
  assert.ok(!(sv.valRejByUser.root), '게스트는 받아들임');
  assert.equal(vms.filter((v) => SC.sshHeldKindOf(sshRec(v.vcenterId, v.id, cr)) === 'confirmed').length, sd.pwHits, '모두 확인 통함으로');
  for (const d of GPU.getGpuGuestDiag().vcenters) for (const x of d.results) assert.ok(x.error.includes(GPU.SSH_HELD_TEXT) || x.error.includes(GPU.SSH_ACCT_HELD_TEXT), x.error);
  const bv2 = sv.valByUser.root || 0;
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal([sd.pwHits, sv.valByUser.root || 0].join(), [b, bv2].join(), '그다음 폴은 SSH 도 확인도 없다');
});

test('결정 2 ⓐ vCenter 하나 × GPU VM 6 — 그 vCenter 만 멈춤(vc-only)도 없다 · 다른 도구가 모두 본다', { skip: NO_IP }, async () => {
  fresh(); sdReset('deny');
  const vms = Array.from({ length: 6 }, (_, i) => gpuRow('dC', 200 + i));
  const cr = { username: 'root', password: 'right-c' };
  world(['dC'], vms, cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(kindAt('dC', cr), null, '예전: vc-only 멈춤 · OS 판별 found 0');
  assert.equal(countRecs(vms, cr, vmRec), 0);
  osScanCfg('dC');
  const o = await quietly(() => OSS.runOsScanNow('dC', { trigger: 'auto' }));
  assert.equal(o.found, 6, JSON.stringify(o));
});

test('결정 2 ⓑ 계정이 틀림(SSH · 게스트 둘 다 거부) — 확인 호출도 장부 상한 안: vCenter 둘 4 · 하나 3(SSH + 확인 호출 = 실패 로그온)', { skip: NO_IP }, async () => {
  for (const [vcs, cap, kind] of [[['eA', 'eB'], 4, 'nobasis'], [['eC'], 3, 'vc-only']]) {
    for (const seed of [0.1, 0.5, 0.9]) {
      fresh(); sdReset('pw', 'not-this');
      const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => gpuRow(vc, 300 + k * 10 + i)));
      for (const v of vms) sv.bad.add(morefOfRow(v));
      const cr = { username: 'svc-e', password: 'wrong' };
      world(vcs, vms, cr, { method: 'ssh' });
      GPU._setGpuTargetRandomForTest(() => seed);
      await quietly(() => GPU.pollGpuGuestOnce());
      const fails = sd.pwHits + (sv.valRejByUser['svc-e'] || 0) + (sv.rejByUser['svc-e'] || 0);
      assert.equal(fails, cap, `${vcs} seed ${seed}: SSH ${sd.pwHits} · 확인 거부 ${sv.valRejByUser['svc-e'] || 0}`);
      if (kind === 'nobasis') assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
      else assert.equal(kindAt('eC', cr), 'vc-only');
      assert.ok(countRecs(vms, cr, vmRec) >= 1, '게스트 작업 확인이 거부한 VM 은 공용 VM 기록');
      // 둘째 폴 — 더 보내지 않는다
      const b = fails;
      await quietly(() => GPU.pollGpuGuestOnce());
      assert.equal(sd.pwHits + (sv.valRejByUser['svc-e'] || 0) + (sv.rejByUser['svc-e'] || 0), b);
    }
  }
});

test('결정 2 ⓒ 게스트 작업으로 확인하지 못함(Tools · 시한) — 지금처럼 장부의 거부 + vm| · Tools 가 꺼진 VM 은 확인 호출을 보내지 않는다', { skip: NO_IP }, async () => {
  fresh(); sdReset('deny');
  const vms = Array.from({ length: 2 }, (_, i) => gpuRow('fA', 400 + i));
  for (const v of vms) sv.tools.add(morefOfRow(v));   // 게스트 작업이 로그온 전에 실패 · 확인 호출도 GuestOperationsUnavailable
  const cr = { username: 'root', password: 'right-f' };
  world(['fA'], vms, cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());
  let L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.consec, 2); assert.equal(L.anyOk, false);
  assert.equal(countRecs(vms, cr, vmRec), 2); assert.equal(countRecs(vms, cr, sshRec), 0);
  assert.equal(sv.valByUser.root, 2, '확인 호출은 보냈다(판정 못 함)');
  // Tools 가 꺼진 VM(SSH 방식만 가능) — 확인 호출 없이 지금처럼
  fresh(); sdReset('deny');
  const w = [gpuRow('fB', 410, { toolsStatus: 'NOT_RUNNING' })];
  world(['fB'], w, cr, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.consec, 1); assert.equal(sv.valByUser.root || 0, 0);
  assert.ok(vmRec('fB', w[0].id, cr));
});

test('결정 2 · R14-L3 — SSH 먼저 차례에서 SSH 가 받아들이고(결과 없음) 게스트 작업이 거부: 장부는 통함(거부 아님) · 게스트 작업의 거부는 vm| · 방식 ssh 의 결과 없는 로그인도 통함', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'right-g', NV_CSV);
  const v = gpuRow('gA', 500);
  const cr = { username: 'root', password: 'right-g' };
  world(['gA'], [v], cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());   // 게스트 작업은 받아들이되 결과 없음 → SSH 로 결과(학습: ssh 먼저)
  assert.equal(diagOf('gA').collected, 1);
  sd.nvOut = ''; sv.bad.add(morefOfRow(v));      // 이제 SSH 는 받아들이되 nvidia-smi 결과 없음 · 게스트 작업은 계정 거부(VGAuth 설정 등)
  ACCT._resetAcctMemoryForTest();
  await quietly(() => GPU.pollGpuGuestOnce());
  const L = ACCT._ledgerOfForTest(cr);
  assert.ok(L && L.anyOk === true && L.consec === 0 && L.cut == null, JSON.stringify({ anyOk: L?.anyOk, consec: L?.consec }));
  assert.equal(sv.rejByUser.root, 1, '게스트 작업이 거부했다');
  assert.ok(vmRec('gA', v.id, cr), '게스트 작업의 거부는 vm| 기록');
  assert.equal(sshRec('gA', v.id, cr), null);
  assert.equal(sv.valByUser.root || 0, 0, 'SSH 가 받아들였으니 확인 호출은 없다');
});

/* ══════════════════ #C — 같은 폴 · 같은 계정의 SSH 거부는 문턱에서 멈춤 ══════════════════ */
test('#C auto · 게스트 작업은 받아들이고 SSH 만 거부(vCenter 둘 × 6) — 첫 폴 SSH 실패 로그온 ≤ 3 · 그 폴의 나머지 · 식힘 동안 0 · 식힘 뒤 다시 ≤ 3', { skip: NO_IP }, async () => {
  fresh(); sdReset('pw', 'not-this');
  const vcs = ['hA', 'hB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => gpuRow(vc, 600 + k * 10 + i)));
  const cr = { username: 'svc-h', password: 'right-for-guest' };
  world(vcs, vms, cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.ok(sd.pwHits >= 1 && sd.pwHits <= 3, `예전 12 — ${sd.pwHits}`);
  assert.equal(countRecs(vms, cr, sshRec), sd.pwHits); assert.equal(countRecs(vms, cr, vmRec), 0);
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.anyOk, true); assert.equal(L.consec, 0, '게스트 작업이 받아들였으니 장부의 거부가 아니다');
  const rows = GPU.getGpuGuestDiag().vcenters.flatMap((d) => d.results);
  assert.ok(rows.some((x) => x.error.includes(GPU.SSH_ACCT_HELD_TEXT)), '멈춘 VM 은 사유를 남긴다');
  const b = sd.pwHits;
  await gpuAt(5, () => GPU.pollGpuGuestOnce());
  assert.equal(sd.pwHits, b, '식힘 안에는 0');
  await gpuAt(31, () => GPU.pollGpuGuestOnce());
  assert.ok(sd.pwHits - b >= 1 && sd.pwHits - b <= 3, `식힘 뒤 ssh| 없는 VM 이 다시 — ≤ 3 (${sd.pwHits - b})`);
  // 모두 통하는 무리는 기다림 없이 그대로(처리량)
  fresh(); sdReset('pw', 'ok-h', NV_CSV);
  const cr2 = { username: 'svc-h2', password: 'ok-h' };
  world(vcs, vms, cr2, { method: 'ssh' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(GPU.getGpuGuestDiag().vcenters.reduce((a, d) => a + (d.collected || 0), 0), 12);
});

test('상한 겹침 — 계정이 틀림 · GPU 수집(방식 ssh — SSH 거부 + 확인 호출)과 OS 판별 주기를 동시에: 실패 로그온 합 4(차례 넷)', { skip: NO_IP }, async () => {
  const seen = [];
  for (const seed of [0.05, 0.35, 0.65, 0.95]) {
    fresh(); sdReset('pw', 'not-this');
    const vcs = ['pA', 'pB'];
    const vms = vcs.flatMap((vc, k) => Array.from({ length: 5 }, (_, i) => gpuRow(vc, 700 + k * 10 + i)));
    const plain = vcs.flatMap((vc, k) => Array.from({ length: 4 }, (_, i) => vmRow(vc, 750 + k * 10 + i)));
    for (const v of [...vms, ...plain]) sv.bad.add(morefOfRow(v));
    const cr = { username: 'svc-p', password: 'wrong' };
    world(vcs, [...vms, ...plain], cr, { method: 'ssh' });
    osScanCfg('all');
    GPU._setGpuTargetRandomForTest(() => seed);
    await quietly(() => Promise.all([GPU.pollGpuGuestOnce(), OSS.runOsScanNow('pA', { trigger: 'auto' }), OSS.runOsScanNow('pB', { trigger: 'auto' })]));
    const fails = sd.pwHits + (sv.valRejByUser['svc-p'] || 0) + (sv.rejByUser['svc-p'] || 0);
    assert.ok(fails <= 4, `seed ${seed}: SSH ${sd.pwHits} · 확인 거부 ${sv.valRejByUser['svc-p'] || 0} · 게스트 작업 거부 ${sv.rejByUser['svc-p'] || 0}`);
    seen.push([sd.pwHits, sv.valRejByUser['svc-p'] || 0, sv.rejByUser['svc-p'] || 0]);
  }
  if (process.env.DBG16) console.log('겹침', JSON.stringify(seen));
  assert.ok(seen.some(([s1]) => s1 > 0) && seen.every(([s1, v1, g1]) => s1 + v1 + g1 === 4), `두 도구가 함께 돌아 4 에서 끊는다 — ${JSON.stringify(seen)}`);
});

/* ══════════════════ 코어 — channelRejected(결정 2) · R14-L1 ══════════════════ */
const BASE = Math.floor(Date.now() / 3_600_000) * 3_600_000;
function memGuard(clock) {
  const book = new Map();
  const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const r = { since: clock(), at: clock(), attempts: 1, reason, h: hash(dev) }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
const authE = () => Object.assign(new Error('게스트 로그인 실패'), { guestAuth: true });

test('코어 channelRejected — SSH 거부를 먼저 셈 · 자리가 있으면 확인 하나(받아들임 = 확인 통함 · 거부 = 거부 하나 더 · 판정 못 함 = 그대로) · 자리가 없으면 보내지 않음', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'core-c', password: 'pw' };
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, now: () => now, regIds: ['X', 'Y'], sessionOf: () => ({}), validate: async () => true });
  // ① 받아들임 — 그 SSH 거부는 지워진다(확인 통함) · 확인 후보 · 계정 기록 없음
  let run = mk(); let g = run.gateOf(cr); let rel = await run.acquire(g, 'X'); run.begin(g, 'X', cr);
  let checks = 0;
  let r = await run.channelRejected(g, 'X', cr, { vmId: 'v1', msg: 'SSH 거부', good: { vcId: 'X', moref: 'v1', creds: cr, vmId: 'v1' }, check: async () => { checks += 1; } });
  await run.end(g, 'X'); rel(); run.close();
  let L = ACCT._ledgerOfForTest(cr);
  assert.deepEqual([r.verdict, checks, L.consec, L.anyOk, (L.good.get('X') || []).length], ['ok', 1, 0, true, 1]);
  // ② 거부 — 실패 로그온 둘(SSH + 확인)을 센다
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr); rel = await run.acquire(g, 'X'); run.begin(g, 'X', cr);
  r = await run.channelRejected(g, 'X', cr, { vmId: 'v1', msg: 'SSH 거부', check: async () => { throw authE(); } });
  await run.end(g, 'X'); rel(); run.close();
  L = ACCT._ledgerOfForTest(cr);
  assert.deepEqual([r.verdict, L.consec], ['rejected', 2]);
  // ③ 판정 못 함 · check 없음 — SSH 거부만
  for (const check of [async () => { throw new Error('시한'); }, null]) {
    ACCT._resetAcctMemoryForTest();
    run = mk(); g = run.gateOf(cr); rel = await run.acquire(g, 'X'); run.begin(g, 'X', cr);
    r = await run.channelRejected(g, 'X', cr, { vmId: 'v1', msg: 'SSH 거부', check });
    await run.end(g, 'X'); rel(); run.close();
    assert.equal(r.verdict, 'unknown'); assert.equal(ACCT._ledgerOfForTest(cr).consec, 1);
  }
  // ④ 자리 없음 — 안에 다른 대상이 셋(모두 거부할 수 있다) · 이미 거부 둘이면 보내지 않음
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  // 먼저 통함을 하나 만들어 문을 연다(통한 적 있는 계정 — 동시 4)
  rel = await run.acquire(g, 'X'); let gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, { vcId: 'X', moref: 'v0', creds: cr, vmId: 'v0' }); await run.end(g, 'X'); rel();
  const rels = []; for (let i = 0; i < 4; i += 1) { rels.push(await run.acquire(g, 'Y')); run.begin(g, 'Y', cr); }
  checks = 0;
  r = await run.channelRejected(g, 'Y', cr, { vmId: 'y1', msg: 'SSH 거부', check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0], '안에 넷 — 모두 거부하면 문턱을 넘으므로 확인을 보내지 않는다');
  for (let i = 0; i < 4; i += 1) { await run.end(g, 'Y'); rels[i](); }
  run.close();
  // ④b 자리 없음(계정) — 안에 있는 대상이 여러 vCenter 에 나뉘어 그 vCenter 자리는 남아도, 계정 셈 + 안이 문턱을 넘으면 보내지 않는다
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, { vcId: 'X', moref: 'v0', creds: cr, vmId: 'v0' }); await run.end(g, 'X'); rel();
  const spread = [await run.acquire(g, 'X'), await run.acquire(g, 'X'), await run.acquire(g, 'Y'), await run.acquire(g, 'Y')];
  run.begin(g, 'X', cr); run.begin(g, 'X', cr); run.begin(g, 'Y', cr); run.begin(g, 'Y', cr);
  checks = 0;
  r = await run.channelRejected(g, 'X', cr, { vmId: 'x9', msg: 'SSH 거부', check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0], 'X: 셈 1 + 안 2 = 3(그 vCenter 자리는 남음) · 계정: 셈 1 + 안 4 = 5 — 보내지 않는다');
  for (const [i, vc] of [[0, 'X'], [1, 'X'], [2, 'Y'], [3, 'Y']]) { await run.end(g, vc); spread[i](); }
  run.close();
  // ⑤ 끊긴 계정 — 보내지 않는다(그 거부가 끊었으면 그 자리에서)
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  for (const [vc, vm] of [['X', 'a'], ['X', 'b'], ['Y', 'c']]) { const rl = await run.acquire(g, vc); run.begin(g, vc, cr); await run.reject(g, vc, '거부', vm); await run.end(g, vc); rl(); }
  rel = await run.acquire(g, 'Y'); run.begin(g, 'Y', cr); checks = 0;
  r = await run.channelRejected(g, 'Y', cr, { vmId: 'd', msg: 'SSH 거부', check: async () => { checks += 1; } });
  await run.end(g, 'Y'); rel(); run.close();
  assert.deepEqual([r.verdict, checks, ACCT._ledgerOfForTest(cr).cut?.kind], ['skipped', 0, 'nobasis']);
  // ⑥ 그 vCenter 의 자리(셈 + 그곳 안) — 계정 셈은 작아도(다른 vCenter 의 깨끗한 통함이 계정 셈을 지움 · 그 vCenter 의 셈은 그대로) 그 vCenter 에 앞선 거부 하나 + 안에 둘이면 보내지 않는다
  //   (자리는 거부 전에 잡아 둔다 — 거부 뒤에는 거부한 자리를 채우지 않고 · 거부한 vCenter 의 줄이 닫힌다)
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, { vcId: 'X', moref: 'v0', creds: cr, vmId: 'v0' }); await run.end(g, 'X'); rel();
  const ys = [await run.acquire(g, 'Y'), await run.acquire(g, 'Y'), await run.acquire(g, 'Y')];
  const rx = await run.acquire(g, 'X');
  for (let i = 0; i < 3; i += 1) run.begin(g, 'Y', cr);
  await run.reject(g, 'Y', '거부', 'y0'); await run.end(g, 'Y'); ys[0]();
  gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, null); await run.end(g, 'X'); rx();
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 0, '깨끗한 통함이 계정 셈을 지웠다(Y 의 셈은 그대로)');
  checks = 0;
  r = await run.channelRejected(g, 'Y', cr, { vmId: 'y1', msg: 'SSH 거부', check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0], 'Y: 셈 2 + 안 2 — 확인이 거부되면 그 vCenter 3 을 넘을 수 있다(계정 자리는 1 + 2 = 3 이라 열려 있음)');
  for (const x of ys.slice(1)) { await run.end(g, 'Y'); x(); }
  run.close();
  // ⑦ 확인을 기다리는 사이 다른 대상이 거부해도(깨끗한 통함이 아님) 확인이 받아들이면 계정은 맞다(확인 통함과 같이 계정 셈을 지운다)
  ACCT._resetAcctMemoryForTest();
  run = mk(); g = run.gateOf(cr);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, { vcId: 'X', moref: 'v0', creds: cr, vmId: 'v0' }); await run.end(g, 'X'); rel();
  const ra = await run.acquire(g, 'X'); run.begin(g, 'X', cr);
  const rb = await run.acquire(g, 'Y'); run.begin(g, 'Y', cr);
  let go; const gate = new Promise((res) => { go = res; });
  const pA = run.channelRejected(g, 'X', cr, { vmId: 'x1', msg: 'SSH 거부', good: { vcId: 'X', moref: 'x1', creds: cr, vmId: 'x1' }, check: () => gate });
  await new Promise((res) => setImmediate(res));
  await run.reject(g, 'Y', '거부', 'y1');
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 2);
  go(); r = await pA;
  assert.equal(r.verdict, 'ok');
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 0, '확인이 받아들임 — 계정 셈을 지운다(예전 확인 통함과 같은 뜻)');
  await run.end(g, 'X'); ra(); await run.end(g, 'Y'); rb(); run.close();
  // ⑧ 미룬 결정이 걸려 있으면(다른 vCenter 의 멈춤 · 계정 확인 — 안에 대상이 남아 아직 내리지 않음) 계정 · vCenter 자리가 남아도 보내지 않는다(그 결정에 맡긴다)
  ACCT._resetAcctMemoryForTest();
  run = ACCT.createAcctRun({ concurrency: 8, guard: G, stopDev: stopDevOf, now: () => now, regIds: ['X', 'Y'], sessionOf: () => ({}), validate: async () => true });
  g = run.gateOf(cr);
  rel = await run.acquire(g, 'X'); gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, null); await run.end(g, 'X'); rel();
  const slots = { Y: [await run.acquire(g, 'Y'), await run.acquire(g, 'Y'), await run.acquire(g, 'Y')], X: [await run.acquire(g, 'X'), await run.acquire(g, 'X'), await run.acquire(g, 'X')] };
  for (let i = 0; i < 3; i += 1) run.begin(g, 'Y', cr);
  run.begin(g, 'X', cr); run.begin(g, 'X', cr);   // XA · XC — 거부 전에 시작
  for (const vm of ['y1', 'y2', 'y3']) await run.reject(g, 'Y', '거부', vm);   // Y 셈 3 · 계정 셈 3 — 안에 대상이 남아 결정을 미룸
  for (let i = 0; i < 3; i += 1) { await run.end(g, 'Y'); slots.Y[i](); }
  gen = run.begin(g, 'X', cr); run.succeed(g, 'X', gen, cr, null); await run.end(g, 'X'); slots.X[2]();   // XB — 거부 뒤 시작한 깨끗한 통함(계정 셈 0 · Y 의 셈 · 미룬 결정은 그대로)
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 0);
  checks = 0;
  r = await run.channelRejected(g, 'X', cr, { vmId: 'xa', msg: 'SSH 거부', check: async () => { checks += 1; } });
  assert.deepEqual([r.verdict, checks], ['skipped', 0], '계정 셈 1 + 안 2 = 3 · X 셈 1 + 안 2 = 3 이지만 Y 의 멈춤 · 계정 확인이 미뤄져 있다');
  for (let i = 0; i < 2; i += 1) { await run.end(g, 'X'); slots.X[i](); }
  run.close();
});

/** R14-L1 — 한 vCenter 에만 후보가 있는 계정(코어 + 가짜 가드). changed 의 VM 은 개별 암호(거부). */
async function singleVcCycle(changed, { goodPerVc = 3, n = 30, unknown = new Set() } = {}) {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const cr = { username: 'corpA-root', password: 'pw' };
  const valCalls = [];
  const mk = () => ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, now: () => now, regIds: ['X'], sessionOf: () => ({}),
    validate: async (s, moref) => { valCalls.push(moref); if (unknown.has(moref)) throw new Error('시한'); if (changed.has(moref)) throw authE(); return true; } });
  const vms = Array.from({ length: n }, (_, i) => `vm${i + 1}`);
  const one = async (run, vm, ok) => {
    run.periodic('X', cr);
    const g = run.gateOf(cr); const rel = await run.acquire(g, 'X');
    try {
      if (run.periodic('X', cr).skip || run.blockedWhy(g, 'X', cr)) return 'skip';
      const gen0 = run.begin(g, 'X', cr);
      try { if (ok) { run.succeed(g, 'X', gen0, cr, { vcId: 'X', moref: vm, creds: cr, vmId: vm }); return 'ok'; } await run.reject(g, 'X', '게스트 로그인 실패', vm); return 'rej'; }
      finally { await run.end(g, 'X'); }
    } finally { rel(); }
  };
  // ① 모두 통함(후보: 마지막 셋) — 이번에는 바뀐 VM 없이
  let run = mk(); for (const v of vms.slice(n - goodPerVc)) await one(run, v, true); run.close();
  // ② 그 뒤 바뀐 VM 이 생겼다 — 앞의 셋(vm1 ~ 3)이 거부 · 계정 확인
  now += 60 * T;
  for (const v of changed) if (!vms.includes(v)) throw new Error(v);
  run = mk(); const out = []; for (const v of vms.slice(0, 6)) out.push(await one(run, v, !changed.has(v))); run.close();
  return { L: ACCT._ledgerOfForTest(cr), valCalls, out, recs: [...G.book.keys()] };
}

test('R14-L1 — 후보가 한 vCenter 에만 있으면 맨 앞 후보의 거부로 끊지 않고 같은 vCenter 의 다음 후보를 한 번 더(확인 ≤ 2) · 둘 다 거부면 계정 전체 · 후보가 하나뿐이면 예전 규칙', async () => {
  // 맨 앞 후보(vm30)만 바뀜 → vm29 로 한 번 더 → 통함(계정은 맞다)
  let x = await singleVcCycle(new Set(['vm1', 'vm2', 'vm3', 'vm30']));
  assert.deepEqual(x.valCalls, ['vm30', 'vm29']);
  assert.equal(x.L.cut, null, '예전: confirmed 굳은 끊김(수동 회복)');
  assert.deepEqual(x.out, ['rej', 'rej', 'rej', 'ok', 'ok', 'ok'], '확인이 통하면 나머지 VM 은 그대로 돈다(그 vCenter 도 멈추지 않음)');
  assert.equal(x.recs.length, 0);
  // 맨 앞 둘 다 바뀜 → 계정 전체(confirmed) · 확인은 둘까지
  x = await singleVcCycle(new Set(['vm1', 'vm2', 'vm3', 'vm30', 'vm29']));
  assert.deepEqual(x.valCalls, ['vm30', 'vm29']);
  assert.equal(x.L.cut?.kind, 'confirmed');
  // 맨 앞 후보는 판정 못 함 · 둘째 후보가 거부 — 확인 자리를 다 썼으니 같은 vCenter 의 다음을 더 보지 않고 계정 전체(예전과 같은 판정 — 약하게 하지 않음)
  x = await singleVcCycle(new Set(['vm1', 'vm2', 'vm3', 'vm29']), { unknown: new Set(['vm30']) });
  assert.deepEqual(x.valCalls, ['vm30', 'vm29']);
  assert.equal(x.L.cut?.kind, 'confirmed');
  // 후보가 하나뿐 → 그 하나의 거부로 계정 전체(비교할 곳이 없다 — 예전 규칙)
  x = await singleVcCycle(new Set(['vm1', 'vm2', 'vm3', 'vm30']), { goodPerVc: 1 });
  assert.deepEqual(x.valCalls, ['vm30']);
  assert.equal(x.L.cut?.kind, 'confirmed');
});

/* ══════════════════ R14-L6 — 작업 계정 무리의 VM 기록은 다른 작업의 원래 표기로 본다 ══════════════════ */
test('R14-L6 — 같은 작업 계정을 두 작업이 다른 표기(DOM\\job · job@dom)로 같이 돌아도 한 작업이 거부된 VM 을 다른 작업이 다시 두드리지 않는다(거부 합 3)', async () => {
  for (let round = 0; round < 3; round++) {
    fresh();
    const vc = 'jL';
    const vms = Array.from({ length: 12 }, (_, i) => vmRow(vc, 800 + i));
    world([vc], vms, {}, { method: 'guestops' });
    for (const v of vms) sv.bad.add(morefOfRow(v));
    const a = GS.saveGuestScan({ name: 'L6-a', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'DOM\\job9', guestPass: 'bad' });
    const b = GS.saveGuestScan({ name: 'L6-b', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'job9@dom.local', guestPass: 'bad' });
    GS._setTargetRandomForTest(() => [0.999999, 0.5, 0.000001][round]);
    try { await quietly(() => Promise.all([GS.runGuestScanNow(a.id, { trigger: 'schedule' }), GS.runGuestScanNow(b.id, { trigger: 'schedule' })])); }
    finally { GS._setTargetRandomForTest(null); }
    const twice = Object.entries(sv.vmCalls).filter(([, n]) => n > 1).map(([m]) => m);
    const rej = (sv.rejByUser['DOM\\job9'] || 0) + (sv.rejByUser['job9@dom.local'] || 0);
    assert.deepEqual(twice, [], `round ${round} — 예전 ['vm-800'](표기가 달라 다른 작업의 VM 기록이 보이지 않았다)`);
    assert.ok(rej <= 3, `round ${round}: ${rej}`);
    for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id);
  }
});

/* ══════════════════ 14회차 생존 변이(P1 · P6 — 반증 15회차 R15-L7)의 GPU 장면 ══════════════════ */
test('GPU 다시 시도 줄(P1) — 멈춰 있던 vCenter 를 식힘 뒤 다시 볼 때 첫 통함까지 하나씩(장부 문이 열려 있고 동시 4 라도 거부 ≤ 3)', async () => {
  fresh();
  const cr = { username: 'svc-q', password: 'pw-q' };
  const vmsX = Array.from({ length: 8 }, (_, i) => gpuRow('qX', 900 + i));
  for (const v of vmsX) sv.bad.add(morefOfRow(v));   // qX 만 VM 의 로컬 암호가 다름(계정은 다른 vCenter 에서 통함)
  world(['qX'], vmsX, cr, { method: 'guestops' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(kindAt('qX', cr), 'vc-only', JSON.stringify(sv.rejByUser));
  // VM 단위 기록이 있는 VM 은 다시 시도에서 빠진다 — 지워 두고(관리자 해제 흉내) 그 vCenter 의 다시 시도만 본다
  for (const v of vmsX) gpuAuthGuard.clearAuthStop(`vm|qX|${v.id}`, { verified: false });
  // 같은 계정을 쓰는 다른 실행이 붙어 있고 다른 vCenter(qY)에서 통했다 — 장부 문이 열린 마당(그 실행이 끝날 때까지)
  const other = ACCT.createAcctRun({ concurrency: 1, guard: gpuAuthGuard, stopDev: guestAccountStopDev, validate: async () => true });
  try {
    const og = other.gateOf(cr); const orel = await other.acquire(og, 'qY'); const ogen = other.begin(og, 'qY', cr); other.succeed(og, 'qY', ogen, cr, null); await other.end(og, 'qY'); orel();
    const before = sv.rejByUser['svc-q'] || 0;
    await gpuAt(31, () => GPU.pollGpuGuestOnce());
    const added = (sv.rejByUser['svc-q'] || 0) - before;
    assert.ok(added >= 1 && added <= 3, `다시 시도한 vCenter 는 줄(한 번에 하나 · 셈 + 안 < 3 — 자리를 얻기 전에 줄을 닫는다) — ${added}`);
  } finally { other.close(); }
});

test('GPU 재시작 뒤 디스크 식힘(P6) — 다른 vCenter 의 계정 기록(account)이 식힘 안이면 기록 없는 vCenter 도 건너뛴다', async () => {
  fresh();
  const cr = { username: 'svc-r', password: 'pw-r' };
  const vms = ['rA', 'rB'].flatMap((vc, k) => Array.from({ length: 3 }, (_, i) => gpuRow(vc, 960 + k * 10 + i)));
  const vmsC = Array.from({ length: 3 }, (_, i) => gpuRow('rC', 990 + i));
  for (const v of [...vms, ...vmsC]) sv.bad.add(morefOfRow(v));
  world(['rA', 'rB'], vms, cr, { method: 'guestops' });
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  assert.deepEqual(['rA', 'rB'].map((vc) => kindAt(vc, cr)), ['account', 'account']);
  const before = sv.rejByUser['svc-r'] || 0;
  ACCT._resetAcctMemoryForTest();   // 재시작(메모리 장부가 사라짐) — 디스크 기록만 남는다
  // 등록부에는 셋 · 이번 폴은 rC 만(기록 없는 vCenter)
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: ['rA', 'rB', 'rC'].map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', sshPort: SSH_PORT, concurrency: 4, timeoutMs: 5000, vcenters: { rC: { enabled: true, ...cr } } }));
  store.snapshot = { ...store.get(), vcenters: ['rA', 'rB', 'rC'].map((id) => ({ id, name: id, status: 'connected' })), vms: [...vms, ...vmsC], hosts: ['rA', 'rB', 'rC'].map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal((sv.rejByUser['svc-r'] || 0) - before, 0, '재시작 직후에도 디스크의 계정 식힘(다른 vCenter 의 기록)을 본다');
  assert.equal(diagOf('rC').acctSkippedVms, 3);
});

/* ══════════════════ R-b 부탁(메인 전달) — testVmGuestSsh pwSent · 결과 행 상한 셈 · 확인 판정 함수 하나 · SSH_HELD_TEXT 머리 ══════════════════ */
test('부탁 ① testVmGuestSsh pwSent — 비밀번호를 실제로 보냈으면 참(받아들임 · 거부 모두) · 비밀번호를 묻지 않거나 받기 전에 받아 줬으면 거짓 · 개인키면 참', { skip: NO_IP }, async () => {
  fresh();
  const v = gpuRow('wA', 10);
  sdReset('pw', 'right-w', NV_CSV);
  let t = await SC.testVmGuestSsh(v, { username: 'root', password: 'right-w' }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.read, t.pwSent], [true, true, true]);
  sdReset('pw', 'right-w', '');
  t = await SC.testVmGuestSsh(v, { username: 'root', password: 'right-w' }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.read, t.pwSent], [true, false, true], '로그인 뒤 결과 없음');
  t = await SC.testVmGuestSsh(v, { username: 'root', password: 'wrong' }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.pwSent, t.authFailed], [false, true, true], '보냈고 거부됨');
  sdReset('none');
  t = await SC.testVmGuestSsh(v, { username: 'root', password: 'x' }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.pwSent, !!t.authFailed], [true, false, false], 'none 수락 — 로그인이되 비밀번호를 보내지 않음');
  sdReset('kizero');
  t = await SC.testVmGuestSsh(v, { username: 'root', password: 'x' }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.deepEqual([t.login, t.pwSent, !!t.authFailed], [false, false, false], '비밀번호를 묻지 않고 거부');
  // 개인키 — 서버가 키를 거부해도 그 키가 판정됐다(참)
  sdReset('pw', 'nope');
  const kp = { private: ed25519Key().pem };
  t = await SC.testVmGuestSsh(v, { username: 'root', privateKey: kp.private }, { port: SSH_PORT, timeoutMs: 4000 });
  assert.equal(t.pwSent, true);
});

test('부탁 ② 결과 행 상한(200)으로 싣지 못한 수 — diag.resultsOmitted', async () => {
  fresh();
  const cr = { username: 'svc-o', password: 'pw-o' };
  const vms = Array.from({ length: 205 }, (_, i) => gpuRow('oA', 2000 + i));
  for (const v of vms) gpuAuthGuard.markAuthStopped(`vm|oA|${v.id}`, { id: `vm|oA|${v.id}`, ...cr }, '앞선 거부');   // VM 단위 정지 — 게스트에 닿지 않고 행만 남는다
  world(['oA'], vms, cr, { method: 'guestops' });
  await quietly(() => GPU.pollGpuGuestOnce());
  const d = diagOf('oA');
  assert.equal(d.results.length, 200); assert.equal(d.resultsOmitted, 5); assert.equal(d.authStoppedVms, 205);
  fresh();
  world(['oA'], vms.slice(0, 3), cr, { method: 'guestops' });
  for (const v of vms.slice(0, 3)) sv.nvOk.add(morefOfRow(v));
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(diagOf('oA').resultsOmitted, undefined, '넘치지 않으면 싣지 않는다(예전 모양)');
});

test('부탁 ④ 확인 판정 함수 confirmSshRejection — 수동 실행에서도 같은 규칙(받아들임 ssh · 거부 vm + 거부 둘 · 판정 못 함 vm · Tools 꺼짐은 보내지 않음)', async () => {
  const { VimSoapClient } = await import('../src/gpu/guestops.js');
  fresh();
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'cA', name: 'cA', host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 }] }));
  const c = new VimSoapClient({ id: 'cA', name: 'cA', host: HOST, username: 'administrator@vsphere.local', password: 'good', timeoutMs: 5000 });
  await c.login();
  try {
    const cr = { username: 'svc-cf', password: 'pw' };
    const one = async (vm, o = {}) => {
      const run = ACCT.createAcctRun({ concurrency: 1, guard: gpuAuthGuard, stopDev: guestAccountStopDev, validate: async () => true, manual: true });
      const g = run.gateOf(cr); const rel = await run.acquire(g, 'cA'); run.begin(g, 'cA', cr);
      try { return await SC.confirmSshRejection(run, g, { vcId: 'cA', vmId: `cA:${vm}`, moref: vm, creds: cr, client: c, authManager: 'gAuth', msg: 'SSH 거부', ...o }); }
      finally { await run.end(g, 'cA'); rel(); run.close(); }
    };
    let r = await one('vm-1');
    assert.deepEqual([r.verdict, r.record, r.logonOk, ACCT._ledgerOfForTest(cr).consec], ['ok', 'ssh', true, 0]);
    sv.bad.add('vm-2');
    r = await one('vm-2');
    assert.deepEqual([r.verdict, r.record, r.logonOk, ACCT._ledgerOfForTest(cr).consec], ['rejected', 'vm', false, 2]);
    ACCT._resetAcctMemoryForTest();   // 셈 2 에서는 다음 SSH 거부(3)가 자리를 넘는다(보내지 않음 — 위 코어 시험) — 새 장부로
    sv.valUnknown = true;
    r = await one('vm-3');
    assert.deepEqual([r.verdict, r.record, r.logonOk], ['unknown', 'vm', false]);
    sv.valUnknown = false;
    ACCT._resetAcctMemoryForTest();
    const before = sv.valByUser['svc-cf'];
    r = await one('vm-4', { toolsRunning: false });
    assert.deepEqual([r.verdict, r.record, sv.valByUser['svc-cf']], ['unknown', 'vm', before], 'Tools 가 꺼진 VM 은 확인 호출을 보내지 않는다');
  } finally { await c.logout().catch(() => {}); }
});

test('부탁 ③ SSH_HELD_TEXT 머리는 그대로(웹 판정 · 시험이 이 글로 대조)', () => {
  assert.ok(GPU.SSH_HELD_TEXT.includes('SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다'), GPU.SSH_HELD_TEXT);
  assert.match(GPU.SSH_HELD_TEXT, /방식 SSH 로 게스트 테스트가 성공/, '푸는 길(R15-L4)');
});

/* ══════════════════ 소스 대조 ══════════════════ */
test('소스 — 결정 2 의 확인은 사본 없이 guestops.validateGuestCreds · 장부 손잡이 하나(channelRejected) · 한 번만 모드 처리기의 세 갈래(부분 성공 · 문자열 비밀번호 · 받기 전 로그인)', () => {
  const poller = stripComments(fs.readFileSync(path.join(SRC, 'gpu/poller.js'), 'utf8'));
  const sc = stripComments(fs.readFileSync(path.join(SRC, 'gpu/sshCollect.js'), 'utf8'));
  assert.match(poller, /confirmSshRejection\(acct, g, /, '폴러는 공용 판정 함수 하나로(게스트 테스트도 같은 함수 — R-b)');
  assert.match(sc, /acct\.channelRejected\(g, vcId, creds, /);
  assert.match(sc, /validateGuestCreds\(client, moref, creds/);
  for (const t of [poller, sc]) assert.doesNotMatch(t, /ValidateCredentialsInGuest xmlns/, '확인 호출의 사본을 만들지 않는다');
  const sx = stripComments(fs.readFileSync(path.join(SRC, 'proxy/sshExec.js'), 'utf8'));
  assert.match(sx, /step > 2 && partial !== true/);
  assert.match(sx, /typeof password === 'string'/);

  // 상한 표의 '확인 ≤ 2' — 같은 vCenter 의 다음 후보도 CONFIRM_TRIES 안
  //   병합(main v3.131.3 표기 고리): 고리가 while 로 바뀌었다 — 한 번 더(sameVcAgain)는 표기 고리의 '한 번 더'(open)가 걸리지 않을 때만 · 확인 자리가 남았을 때만(n < CONFIRM_TRIES)
  const ag = stripComments(fs.readFileSync(path.join(SRC, 'ossec/acctGate.js'), 'utf8'));
  assert.match(ag, /while \(rest\.length && n < CONFIRM_TRIES \+ \(open && rej < CONFIRM_TRIES \? 1 : 0\)\) \{\s*const x = rest\.shift\(\);\s*if \(verdict !== 'rejected' && rejVcs\.has\(x\.vcId\) && !sameVcAgain\.has\(x\.vcId\)\) continue;/);
  assert.match(ag, /if \(!opens && verdict !== 'rejected' && dirty\.has\(x\.vcId\) && rejVcs\.size < 2 && n < CONFIRM_TRIES\) \{/);
});

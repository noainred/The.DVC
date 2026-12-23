/**
 * v3.108.x OS 보안 점검 — 디버깅 16회차 Rb 묶음 회귀(수동 로그온 길 · GPU/게스트 화면 · 15회차 반증 R15-L1 ~ L7 · 14회차 남긴 것 G · H · W14-5 · W14-6).
 *
 *  L1  게스트 테스트의 SSH 로그인은 **그 VM 이 보고한 IP 에서 비밀번호를 보내 받아들여졌을 때만** 그 VM 의 계정 근거(장부의 통함 · vm| · ssh| 기록) —
 *      손으로 넣은 비밀번호 + 다른 IP 의 로그인은 응답 행에만(notEvidence) · 그 IP 의 거부는 장부의 거부로는 세되 VM 기록에는 쓰지 않음.
 *  L2  손으로 넣은 계정 = 이 vCenter 의 Linux 공용 계정 → Windows VM 에는 쓰지 않음(세 수동 길 — 게스트 테스트 · 계정 추가 · 심층 검색).
 *  L3 · L4 · L6 · W14-5 · W14-6  화면 글(웹 순수 함수 — 서버 글과 대조) · 진단 응답의 행 상한 · 식힘 값.
 *  G   심층 검색 응답 auth.cut 에 탐침 후보 밖 vCenter id 를 싣지 않음 · 수동 손잡이도 그 vCenter 만(변이 N7).
 *  L7  살아남은 변이 보강: 손잡이 regIds(N9) · planned(N10) · 게스트 테스트 · 심층 검색의 '첫 통함까지 하나씩'(N5 · D3) · 응답 authFailed(N6) ·
 *      계정 추가 수락 뒤 오류(N11) · 심층 검색 regIds(D16) · planned 거르기(D8) · 닫힌 세션(D12) · collectVmGpu 수락 전 오류(G2).
 *
 * 가짜 sshd 는 이 기계의 루프백이 아닌 IPv4 에 띄운다(폴러 · 테스트가 루프백을 SSH 대상으로 받지 않는다) — 그런 주소가 없으면 SSH 장면은 건너뛴다(사유를 남긴다).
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
const GOPS = await import('../src/gpu/guestops.js');
const { store } = await import('../src/store.js');
const GPU = await import('../src/gpu/poller.js');
const MAN = await import('../src/guest/acctManual.js');
const DEEP = await import('../src/search/deepSearch.js');
const CDIAG = await import('../src/central/gpuGuestDiag.js');
const { addUsersToVms } = await import('../src/guest/accountService.js');
const { registerGpuGuest } = await import('../src/routes/admin/gpuGuest.js');
const { Router } = (await import('express')).default;
const ssh2 = (await import('ssh2')).default;
const WEB = await import('../../web/src/views/gpuGuestAcctText.js');
const { ed25519Key } = await import('./_sshKeyFixtures.js');

/* ── 가짜 vCenter(SOAP) — VM(moref)마다 bad(계정 거부) · nvOk(nvidia-smi 결과) · tools(도구 꺼짐 — 계정을 싣기 전) · xfer(올리기 전송 실패 — 계정 수락 뒤) · slow(ms) ·
 *    세션 쿠키(sessionCheck 면 로그아웃한 세션의 호출을 NotAuthenticated 로) · onLogout(로그아웃을 받기 전에 부르는 손잡이) ── */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
const NV_CSV = '37, 12, 2048, 81920, Disabled, 45\n';
const sv = { bad: new Set(), nvOk: new Set(), tools: new Set(), xfer: new Set(), slow: new Map(), rejByUser: {}, valRejByUser: {}, valByUser: {}, callsByVm: {}, logins: 0, in: 0, maxIn: 0, sessionCheck: false, dead: new Set(), sess: 0, onLogout: null };
const svReset = () => { sv.bad.clear(); sv.nvOk.clear(); sv.tools.clear(); sv.xfer.clear(); sv.slow.clear(); sv.rejByUser = {}; sv.valRejByUser = {}; sv.valByUser = {}; sv.callsByVm = {}; sv.logins = 0; sv.in = 0; sv.maxIn = 0; sv.sessionCheck = false; sv.dead.clear(); sv.onLogout = null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const REJECT = FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.');
const srv = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (code, xml, extra = {}) => { res.writeHead(code, { 'content-type': 'text/xml', ...extra }); res.end(xml); };
  if (req.url.startsWith('/up')) { const vm = new URL(req.url, 'http://x').searchParams.get('vm') || ''; res.writeHead(sv.xfer.has(vm) ? 500 : 200); res.end(); return; }
  if (req.url.startsWith('/down')) { const q = new URL(req.url, 'http://x').searchParams; const p = q.get('p') || ''; res.writeHead(200); res.end(!p.endsWith('.out') ? '' : sv.nvOk.has(q.get('vm') || '') ? NV_CSV : OS_OUT); return; }
  if (req.url !== '/sdk') { res.writeHead(404); res.end(); return; }
  const cookie = String(req.headers.cookie || '');
  if (body.includes('<RetrieveServiceContent')) return send(200, SC_XML);
  if (body.includes('<Login ')) { sv.logins += 1; sv.sess += 1; return send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>'), { 'set-cookie': `vmware_soap_session="s${sv.sess}"; Path=/; HttpOnly` }); }
  if (body.includes('<Logout ')) { if (sv.onLogout) { const f = sv.onLogout; sv.onLogout = null; await f(); } if (cookie) sv.dead.add(cookie); return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>')); }
  if (sv.sessionCheck && cookie && sv.dead.has(cookie)) return send(500, FAULT('NotAuthenticated', 'The session is not authenticated.'));
  const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
  const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
  if (body.includes('ValidateCredentialsInGuest') || /InGuest|ToGuest|FromGuest/.test(body)) {
    sv.callsByVm[vm] = (sv.callsByVm[vm] || 0) + 1;
    sv.in += 1; sv.maxIn = Math.max(sv.maxIn, sv.in);
    try {
      await sleep(sv.slow.get(vm) || 2);
      if (body.includes('ValidateCredentialsInGuest')) {
        sv.valByUser[user] = (sv.valByUser[user] || 0) + 1;
        if (sv.tools.has(vm)) return send(500, FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.'));
        if (sv.bad.has(vm)) { sv.valRejByUser[user] = (sv.valRejByUser[user] || 0) + 1; return send(500, REJECT); }
        return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
      }
      const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
      if (sv.tools.has(vm)) return send(500, FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.'));
      if (sv.bad.has(vm)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; return send(500, REJECT); }
      const host = `http://127.0.0.1:${srv.address().port}`;
      if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?vm=${encodeURIComponent(vm)}</returnval></InitiateFileTransferToGuestResponse>`));
      if (op === 'StartProgramInGuest') return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>'));
      if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
      if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(sv.nvOk.has(vm) ? NV_CSV : OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?vm=${encodeURIComponent(vm)}&amp;p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
      return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
    } finally { sv.in -= 1; }
  }
  if (body.includes('GuestOperationsManager')) return send(200, GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

/* ── 가짜 sshd — goodPw 면 password · keyboard-interactive 로 받아 줌 · noneOk 면 none 방식(비밀번호 확인 없이)도 받아 줌 ── */
const LOCAL_IP = (() => { for (const v of Object.values(os.networkInterfaces())) for (const a of v || []) if (a && a.family === 'IPv4' && !a.internal && SC.usableIp(a.address)) return a.address; return null; })();
const NO_IP = LOCAL_IP ? false : '이 기계에 루프백이 아닌 IPv4 가 없어 SSH 장면을 건너뜀(폴러 · 테스트는 루프백을 SSH 대상으로 받지 않는다)';
const sd = { goodPw: '', nvOut: '', noneOk: false, pwHits: 0, logins: 0 };
const sdReset = (goodPw = '', nvOut = '', noneOk = false) => { Object.assign(sd, { goodPw, nvOut, noneOk, pwHits: 0, logins: 0 }); };
// 17회차: 호스트 키는 node:crypto 고정물(_sshKeyFixtures) — ssh2 의 generateKeyPairSync('ed25519') 는 드물게 자기 parseKey 가 거절하는 키를 만들어 시험이 깜빡였다(실측 3000 중 11)
const hostKey = ed25519Key().pem;
const sshd = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  client.on('authentication', (ctx) => {
    const methods = ['password', 'keyboard-interactive'];
    if (ctx.method === 'none' && sd.noneOk) { sd.logins += 1; return ctx.accept(); }
    if (ctx.method === 'password') { sd.pwHits += 1; if (sd.goodPw && ctx.password === sd.goodPw) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); }
    if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], (ans) => { sd.pwHits += 1; if (sd.goodPw && ans?.[0] === sd.goodPw) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); });
    return ctx.reject(methods);
  });
  client.on('ready', () => client.on('session', (accept) => { const s = accept(); s.on('exec', (acc, _rej, info) => { const st = acc(); st.write(/nvidia-smi/.test(info.command) && sd.nvOut ? sd.nvOut : ''); st.exit(0); st.end(); }); }));
  client.on('error', () => {});
});
if (LOCAL_IP) { await new Promise((r) => sshd.listen(0, LOCAL_IP, r)); test.after(() => new Promise((r) => sshd.close(() => r()))); }
const SSH_PORT = LOCAL_IP ? sshd.address().port : 22;

/* ── 세상 ── */
const T = 60_000;
const FAR_IP = '192.0.2.77';   // VM 이 보고한 IP(이 기계가 아님 — SSH 가 닿지 않는 문서용 대역)
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(3, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: `${vc}-h1`, ...o });
const gpuRow = (vc, n, o = {}) => vmRow(vc, n, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, ipAddress: LOCAL_IP || '192.0.2.250', ...o });
const WIN = 'Microsoft Windows Server 2022 (64-bit)';
const moref = (v) => v.id.split(':')[1];
/** 등록부 · GPU 게스트 설정 · 스냅샷을 한 번에. gset: vCenter 마다 같은 공용 계정 칸. disabled: 끈 vCenter. */
function world(vcs, vms, gset, { method = 'guestops', disabled = [], concurrency = 4 } = {}) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: !disabled.includes(id), timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: method, sshPort: SSH_PORT, concurrency, timeoutMs: 5000, vcenters: Object.fromEntries(vcs.map((vc) => [vc, { enabled: true, ...gset }])) }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), vms, hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
}
const fresh = () => { gpuAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); svReset(); sdReset(); GPU._setGpuTargetRandomForTest(() => 0.5); MAN._setManualTargetRandomForTest(() => 0.5); DEEP._setProbeTargetRandomForTest(() => 0.5); };
const kindAt = (vc, cr) => ACCT.acctStopKind(ACCT.peekAcctStop(gpuAuthGuard, guestAccountStopDev, vc, cr));
const vmRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop({ id: `vm|${vc}|${vmId}`, username: cr.username, password: cr.password });
const sshRec = (vc, vmId, cr) => gpuAuthGuard.peekAuthStop(gpuSshStopDev(vc, vmId, cr));
const router = Router(); registerGpuGuest(router);
const handleOf = (p, m = 'post') => router.stack.find((l) => l.route?.path === p && l.route.methods[m]).route.stack.at(-1).handle;
const testRoute = handleOf('/gpu-guest/test');
const callTest = (body) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(x) { resolve({ code: this.code, body: x }); } };
  testRoute({ body, user: { username: 'admin', role: 'admin' }, query: {} }, res, (e) => resolve({ code: 500, body: String(e) }));
});
const manualAt = async (min, fn) => { MAN._setManualAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { MAN._setManualAcctClockForTest(null); } };
/** 다른 실행(다른 도구 흉내)의 대상 하나 — ok 면 통함 · 아니면 계정 거부. */
async function otherTarget(run, vc, vm, cr, ok) {
  const g = run.gateOf(cr);
  const rel = await run.acquire(g, vc);
  try {
    const gen0 = run.begin(g, vc, cr);
    try { if (ok) run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); else await run.reject(g, vc, '게스트 로그인 실패(InvalidGuestLogin)', vm); }
    finally { await run.end(g, vc); }
  } finally { rel(); }
}
const otherRun = () => ACCT.createAcctRun({ concurrency: 4, guard: gpuAuthGuard, stopDev: guestAccountStopDev, validate: async () => true });

/* ══════════════════ R15-L1 — 게스트 테스트: 다른 IP 의 SSH 로그인은 그 VM 의 근거가 아니다 ══════════════════ */

test('L1 순수 — sshLogonCounts: 그 VM 이 보고한 IP 에서 받아들여졌을 때만 · 비밀번호를 보내지 않은 로그인(pwSent:false — none 수락)은 근거가 아니다', () => {
  assert.equal(MAN.sshLogonCounts({ login: true }), true, 'pwSent 를 싣지 않는 판은 예전처럼 로그인을 근거로');
  assert.equal(MAN.sshLogonCounts({ login: true, pwSent: true }), true);
  assert.equal(MAN.sshLogonCounts({ login: true, pwSent: false }), false, 'none 방식을 받아 준 서버 — 비밀번호 확인 없이 로그인');
  assert.equal(MAN.sshLogonCounts({ login: true }, { pinOk: false }), false, '그 VM 이 보고한 IP 가 아님');
  assert.equal(MAN.sshLogonCounts({ login: false }), false);
  assert.equal(MAN.sshLogonCounts(null), false);
});

test('L1 — 손으로 넣은 계정(= 설정 계정) + 고쳐 넣은 IP(그 VM 의 IP 가 아님)의 SSH 로그인: 굳은 끊김 · 계정 기록 · vm| 기록을 풀지 않는다 · 행에 notEvidence · 그 VM 의 IP 면 푼다(대조)', { skip: NO_IP }, async () => {
  fresh(); sdReset('wrong', NV_CSV);   // 이 sshd 는 그 VM 이 아니다(다른 서버) — 옛 비밀번호를 받는다
  const vcs = ['uA', 'uB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => gpuRow(vc, 100 + k * 10 + i, { ipAddress: FAR_IP, ipAddresses: [FAR_IP] })));
  const near = gpuRow('uA', 199);   // 대조 — 보고한 IP 가 이 sshd
  const cr = { username: 'svc-ad', password: 'wrong' };
  world(vcs, [...vms, near], cr);
  for (const v of [...vms, near]) sv.bad.add(moref(v));
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  assert.deepEqual(vcs.map((vc) => kindAt(vc, cr)), ['account', 'account']);
  const v0 = vms.find((v) => v.vcenterId === 'uA' && vmRec('uA', v.id, cr));
  assert.ok(v0, '폴이 VM 기록을 남겼다');
  const body = { vcenterId: 'uA', method: 'ssh', items: [{ vmId: v0.id, username: 'svc-ad', password: 'wrong', ip: LOCAL_IP }] };
  const t1 = await manualAt(31, () => callTest(body));
  const row = t1.body.results[0];
  assert.equal(sd.logins, 1, '그 서버에는 로그인했다');
  assert.equal(row.login, true, '행에는 사실대로(로그인 ✓)');
  assert.equal(row.notEvidence, true);
  assert.equal(row.authStopCleared, undefined);
  assert.ok(row.trace.some((e) => e.msg.includes(MAN.SSH_NOT_EVIDENCE_TEXT)));
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis', '굳은 끊김이 그대로(예전: 풀림 — §Q3 cut null)');
  assert.deepEqual(vcs.map((vc) => kindAt(vc, cr)), ['account', 'account'], '계정 기록 그대로(예전: uA 만 풀림)');
  assert.ok(vmRec('uA', v0.id, cr), '그 VM 의 vm| 기록 그대로');
  // 대조 — 그 VM 이 보고한 IP 의 로그인은 근거(장부의 통함 · 기록을 푼다)
  sd.nvOut = NV_CSV;
  const nearRec = vmRec('uA', near.id, cr) || gpuAuthGuard.markAuthStopped(`vm|uA|${near.id}`, { id: `vm|uA|${near.id}`, ...cr }, '앞선 거부');
  assert.ok(nearRec);
  const t2 = await manualAt(31, () => callTest({ vcenterId: 'uA', method: 'ssh', items: [{ vmId: near.id, username: 'svc-ad', password: 'wrong', ip: LOCAL_IP }] }));
  assert.equal(t2.body.results[0].login, true);
  assert.equal(t2.body.results[0].notEvidence, undefined);
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '그 VM 의 IP — 통함');
  assert.equal(kindAt('uA', cr), null);
  assert.equal(vmRec('uA', near.id, cr), null);
});

test('L1 · R15-L5 ⓐ — sshd 가 none 방식으로 받아 준 로그인(비밀번호를 보내지 않음 · pwSent 거짓)은 그 VM 의 IP 여도 근거가 아니다 — vm| 기록 · 장부 그대로', { skip: NO_IP }, async () => {
  fresh(); sdReset('', NV_CSV, true);
  const vc = 'zA';
  const v = gpuRow(vc, 340);
  const cr = { username: 'root', password: 'pw-z' };
  world([vc], [v], cr);
  gpuAuthGuard.markAuthStopped(`vm|${vc}|${v.id}`, { id: `vm|${vc}|${v.id}`, ...cr }, '앞선 거부');
  const t = await quietly(() => callTest({ vcenterId: vc, method: 'ssh', items: [{ vmId: v.id, useShared: true }] }));
  const row = t.body.results[0];
  assert.equal(sd.pwHits, 0, '비밀번호는 서버에 가지 않았다');
  assert.equal(row.login, true);
  assert.equal(row.pwSent, false);
  assert.equal(row.notEvidence, true);
  assert.ok(vmRec(vc, v.id, cr), 'vm| 기록 그대로');
  assert.equal(ACCT._ledgerOfForTest(cr)?.anyOk ?? false, false, '장부의 통함이 아니다');
});

test('L1 · 결정 2 ⓒ — 다른 IP 의 SSH 거부: 장부의 거부로는 세되(실제 실패 로그온) 그 VM 의 vm| · ssh| 기록에는 쓰지 않고 게스트 작업 확인도 보내지 않는다 · 행에 사유', { skip: NO_IP }, async () => {
  fresh(); sdReset('other-pw');
  const vc = 'fA';
  const vms = Array.from({ length: 2 }, (_, i) => gpuRow(vc, 300 + i, { ipAddress: FAR_IP, ipAddresses: [FAR_IP] }));
  const cr = { username: 'root', password: 'pw-f' };
  world([vc], vms, cr);
  const t = await quietly(() => callTest({ vcenterId: vc, method: 'ssh', items: [{ vmId: vms[0].id, username: 'root', password: 'pw-f', ip: LOCAL_IP }] }));
  const row = t.body.results[0];
  assert.equal(sd.pwHits, 1);
  assert.equal(row.authFailed, true);
  assert.equal(vmRec(vc, vms[0].id, cr), null, '다른 서버의 거부를 그 VM 의 기록으로 남기지 않는다');
  assert.equal(sshRec(vc, vms[0].id, cr), null);
  assert.equal(sv.valByUser.root || 0, 0, '그 VM 의 거부가 아니라 그 VM 의 게스트 작업 확인을 보내지 않는다(ⓒ)');
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 1, '장부의 거부로는 센다(잠금 쪽으로 보수적)');
  assert.ok(row.trace.some((e) => e.msg.includes(MAN.SSH_FOREIGN_FAIL_TEXT)));
  assert.equal(row.trace.some((e) => e.msg.includes('SSH 거부 뒤 게스트 작업 확인')), false);
});

/* ══════════════════ 결정 2(메인 연결 — confirmSshRejection 하나) — 게스트 테스트 방식 'SSH 직접' 의 SSH 거부는 같은 VM 의 게스트 작업 확인으로 가른다 ══════════════════ */

test('결정 2 — 방식 SSH 직접 · 그 VM 의 IP 에서 SSH 가 비밀번호를 받고 거부: ⓐ 확인이 받아들이면 ssh| 만(행 authFailed 없음 · vm| 없음 · 장부는 확인 통함) ⓑ 확인도 거부하면 vm| + 거부 둘 · Tools 가 안 돼 확인 못 하면 vm|(지금처럼) · 장부가 막아 보내지 않으면 ssh|', { skip: NO_IP }, async () => {
  const vc = 'cA';
  const cr = { username: 'root', password: 'pw-c' };
  const v = gpuRow(vc, 330);
  const run = async (prep = () => {}) => {
    fresh(); sdReset('other-pw');   // sshd 는 그 계정을 거부(비밀번호는 맞다 — 게스트 작업은 받아들일 수 있음)
    world([vc, 'cY', 'cZ'], [v], cr);
    await prep();
    const t = await quietly(() => callTest({ vcenterId: vc, method: 'ssh', items: [{ vmId: v.id, useShared: true }] }));
    return { row: t.body.results[0], auth: t.body.auth, L: ACCT._ledgerOfForTest(cr) };
  };
  const note = (row, re) => row.trace.some((e) => /SSH 거부 뒤 게스트 작업 확인 — /.test(e.msg) && re.test(e.msg));
  // ⓐ 확인이 받아들임 — sshd 가 그 계정만 막는다(SSH 전용 기록)
  let x = await run();
  assert.equal(sd.pwHits, 1);
  assert.equal(sv.valByUser.root, 1, '확인 호출 하나');
  assert.equal(x.row.authFailed, undefined, '계정 거부가 아니다');
  assert.ok(sshRec(vc, v.id, cr), 'SSH 전용 기록');
  assert.equal(vmRec(vc, v.id, cr), null, '공용 VM 기록은 남기지 않는다(다른 도구는 그 VM 을 계속 본다)');
  assert.deepEqual([x.L.consec, x.L.anyOk, (x.L.good.get(vc) || []).map((y) => y.vmId)], [0, true, [v.id]], 'SSH 거부 1 을 센 뒤 확인 통함이 계정 셈을 지운다(R-a 규칙)');
  assert.equal(x.auth.vmAuthFailed, 0);
  assert.ok(note(x.row, /받아들임/));
  assert.match(x.row.error, /게스트 작업 확인으로는 계정을 받아들임/, '결과 칸도 확인 결과를 말한다(계정/비번 실패로만 보이지 않게 — 메인 16회차)');
  // ⓑ 확인도 거부 — 계정이 틀렸다(공용 VM 기록 · 장부 거부 둘 — SSH 거부 + 확인 로그온)
  x = await run(() => { sv.bad.add(moref(v)); });
  assert.equal(sv.valRejByUser.root, 1);
  assert.equal(x.row.authFailed, true);
  assert.ok(vmRec(vc, v.id, cr));
  assert.equal(sshRec(vc, v.id, cr), null);
  assert.deepEqual([x.L.consec, x.L.anyOk], [2, false]);
  assert.equal(x.auth.vmAuthFailed, 1);
  assert.ok(note(x.row, /거부/));
  // Tools 가 안 돼 확인하지 못함 — 지금처럼(공용 VM 기록 · 장부 거부 하나)
  x = await run(() => { sv.tools.add(moref(v)); });
  assert.equal(sv.valByUser.root, 1, '확인은 보냈다(판정 못 함)');
  assert.equal(x.row.authFailed, true);
  assert.ok(vmRec(vc, v.id, cr));
  assert.equal(sshRec(vc, v.id, cr), null);
  assert.equal(x.L.consec, 1);
  assert.ok(note(x.row, /확인하지 못함/));
  // 장부가 막아 확인을 보내지 않음(같은 계정의 거부가 이어져 이 SSH 거부로 끊김) — SSH 전용 기록 · 공용 VM 기록 없음(계정 단위 기록이 막는다)
  x = await run(async () => { const o = otherRun(); try { for (const [w, m] of [['cY', 'y1'], ['cY', 'y2'], ['cZ', 'z1']]) await otherTarget(o, w, m, cr, false); } finally { o.close(); } });
  assert.equal(sv.valByUser.root || 0, 0, '확인 호출을 보내지 않았다');
  assert.equal(x.L.cut?.kind, 'nobasis', '넷째 거부(이 SSH 거부)로 끊김');
  assert.equal(x.row.authFailed, true);
  assert.ok(sshRec(vc, v.id, cr));
  assert.equal(vmRec(vc, v.id, cr), null);
  assert.ok(note(x.row, /보내지 않음/));
});

test('L1 — auto: 게스트 작업이 받아들이고(결과 없음) 다른 IP 의 SSH 가 거부하면 그 VM 의 SSH 폴백 기록(ssh|)을 남기지 않는다 · 장부는 게스트 작업의 통함', { skip: NO_IP }, async () => {
  fresh(); sdReset('other-pw');
  const vc = 'eA';
  const v = gpuRow(vc, 320, { ipAddress: FAR_IP, ipAddresses: [FAR_IP] });
  const cr = { username: 'root', password: 'pw-e' };
  world([vc], [v], cr, { method: 'auto' });
  const t = await quietly(() => callTest({ vcenterId: vc, method: 'auto', items: [{ vmId: v.id, username: 'root', password: 'pw-e', ip: LOCAL_IP }] }));
  const row = t.body.results[0];
  assert.equal(sd.pwHits, 1, 'SSH 폴백이 그 IP 로 갔다');
  assert.equal(row.login, true, '게스트 작업은 받아들였다');
  assert.equal(sshRec(vc, v.id, cr), null, '다른 서버의 SSH 거부를 그 VM 의 SSH 폴백 기록으로 남기지 않는다');
  assert.equal(vmRec(vc, v.id, cr), null);
  assert.equal(ACCT._ledgerOfForTest(cr).anyOk, true);
  // 대조 — 그 VM 의 IP 에서의 SSH 거부는 ssh| 기록(14회차 M1 ②)
  const near = gpuRow(vc, 321);
  world([vc], [v, near], cr, { method: 'auto' });
  await quietly(() => callTest({ vcenterId: vc, method: 'auto', items: [{ vmId: near.id, username: 'root', password: 'pw-e', ip: LOCAL_IP }] }));
  assert.ok(sshRec(vc, near.id, cr));
});

/* ══════════════════ R15-L2 = R14-L5 — 손으로 넣은 계정 = Linux 공용 계정 → Windows VM 에 쓰지 않음 ══════════════════ */

test('L2 순수 — typedCredsFor: Windows VM 에 Linux 공용 계정과 같은 계정(표기 무관)은 막음 · 그 VM 의 설정 계정과 같으면(Windows 공용 = 같은 AD 계정 · VM 별) 막지 않음 · Linux VM 은 막지 않음', () => {
  const vcShared = { username: 'root', password: 'lin' };
  const r1 = MAN.typedCredsFor(null, { username: 'root', password: 'lin' }, { isWindows: true, vcShared });
  assert.equal(r1.creds, null); assert.equal(r1.why, MAN.TYPED_LINUX_ON_WINDOWS);
  assert.equal(MAN.typedCredsFor(null, { username: 'ROOT', password: 'lin' }, { isWindows: true, vcShared }).creds, null, '장부 키(소문자)가 같다');
  assert.equal(MAN.typedCredsFor(null, { username: 'root', password: 'other' }, { isWindows: true, vcShared }).creds?.source, 'input', '비밀번호가 다르면 다른 계정');
  const lin = MAN.typedCredsFor({ username: 'root', password: 'lin', source: 'vc' }, { username: 'root', password: 'lin' }, { isWindows: false, vcShared });
  assert.equal(lin.isCfg, true, 'Linux VM 은 설정 계정 그대로');
  // 같은 AD 계정을 두 공용 칸에 넣은 경우 — Windows VM 의 설정 계정(vc-win)과 같으면 막지 않는다(표기가 달라도 장부 키가 같으면)
  const ad = { username: 'svc', password: 'p' };
  const win = MAN.typedCredsFor({ username: 'CORP\\svc', password: 'p', source: 'vc-win' }, ad, { isWindows: true, vcShared: { username: 'svc', password: 'p' } });
  assert.ok(win.creds); assert.equal(win.why, '');
  // VM 별 계정과 같으면 설정 계정
  const vmc = { username: 'root', password: 'lin', source: 'vm' };
  assert.equal(MAN.typedCredsFor(vmc, { username: 'root', password: 'lin' }, { isWindows: true, vcShared }).isCfg, true);
  assert.equal(MAN.typedCredsFor(null, { username: '', password: 'x' }, { isWindows: true, vcShared }).creds, null);
  assert.doesNotMatch(MAN.TYPED_LINUX_ON_WINDOWS, /`/);
});

test('L2 — 세 수동 길(계정 추가 · 게스트 테스트 · 심층 검색): 입력 = Linux 공용 계정 · Windows 8 + Linux 6 → Windows VM 에 로그온 0 · 공용 계정 장부에 거부 0 · Linux VM 은 설정 계정으로 통함', async () => {
  const vc = 'wJ';
  const win = Array.from({ length: 8 }, (_, i) => gpuRow(vc, 600 + i, { guestOS: WIN, name: `win-${i}` }));
  const lin = Array.from({ length: 6 }, (_, i) => gpuRow(vc, 650 + i));
  const cr = { username: 'root', password: 'linux-shared' };
  const setup = () => { fresh(); world([vc], [...win, ...lin], cr); for (const v of win) sv.bad.add(moref(v)); };
  const winCalls = () => win.reduce((a, v) => a + (sv.callsByVm[moref(v)] || 0), 0);
  // ① 계정 추가(예전 §W2-1: 거부 3 · vcStopped · Linux 6 건너뜀)
  setup();
  const a = await quietly(() => addUsersToVms({ vcenterId: vc, vmIds: [...win, ...lin].map((v) => v.id), username: 'newops', password: 'N3w-pass!', guestUser: cr.username, guestPass: cr.password }));
  assert.equal(winCalls(), 0, 'Windows VM 에 로그온하지 않는다');
  assert.equal(sv.rejByUser.root || 0, 0);
  assert.equal(a.ok, 6, `Linux 6대는 통함 — ${JSON.stringify(a.results.map((x) => x.error))}`);
  for (const x of a.results.filter((r) => /^win-/.test(r.name))) assert.equal(x.error, MAN.TYPED_LINUX_ON_WINDOWS);
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 0);
  // ② 게스트 테스트
  setup();
  const t = await quietly(() => callTest({ vcenterId: vc, method: 'guestops', items: [...win, ...lin].map((v) => ({ vmId: v.id, username: cr.username, password: cr.password })) }));
  assert.equal(winCalls(), 0);
  assert.equal(t.body.auth.vmAuthFailed, 0);
  assert.equal(t.body.results.filter((x) => x.error === MAN.TYPED_LINUX_ON_WINDOWS).length, 8);
  assert.equal(t.body.results.filter((x) => x.login === true).length, 6);
  // ③ 심층 검색(예전 §W1: 거부 3 · Linux 6 건너뜀)
  setup();
  const r = await quietly(() => DEEP.guestProbe([...win, ...lin], { type: 'gpuDriver' }, { guestUser: cr.username, guestPass: cr.password, maxVms: 50 }));
  assert.equal(winCalls(), 0);
  assert.equal(r.auth.vmAuthFailed, 0);
  assert.equal(r.checked, 6);
  assert.equal(r.errors.filter((e) => e.vm && e.error.includes(MAN.TYPED_LINUX_ON_WINDOWS)).length, 8);
  // 심층 검색도 입력 = 그 VM 의 설정 계정이면 설정 계정 규칙(정지된 VM 은 시도하지 않음 · 통하면 기록을 지움)
  setup();
  gpuAuthGuard.markAuthStopped(`vm|${vc}|${lin[0].id}`, { id: `vm|${vc}|${lin[0].id}`, ...cr }, '앞선 거부');
  const r2 = await quietly(() => DEEP.guestProbe(lin, { type: 'gpuDriver' }, { guestUser: cr.username, guestPass: cr.password, maxVms: 50 }));
  assert.equal(sv.callsByVm[moref(lin[0])] || 0, 0, '설정 계정으로 정지된 VM 은 시도하지 않는다');
  assert.equal(r2.auth.vmStopped, 1);
});

/* ══════════════════ G = R14-L4 · N7 — 끊김 알림은 그 탐침 · 그 vCenter 의 것만 ══════════════════ */

test('G — 심층 검색: 탐침 도중 다른 실행이 후보 밖 vCenter 에서 낸 넷째 거부로 끊기면 응답에 그 vCenter id 가 없다(끊김 kind 는 남김)', async () => {
  fresh();
  const vms = Array.from({ length: 4 }, (_, i) => vmRow('scA', 900 + i));
  const cr = { username: 'svcScope', password: 'wrong' };
  world(['scA'], vms, cr);
  for (const v of vms) sv.bad.add(moref(v));
  const other = otherRun();
  sv.onLogout = async () => { await otherTarget(other, 'outB-secret-corp', 'o1', cr, false); };   // 탐침이 scA 를 끝내고 로그아웃할 때(아직 붙어 있음)
  let r;
  try { r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 50 })); } finally { other.close(); }
  assert.equal(r.auth.vmAuthFailed, 3);
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis', '끊김은 났다');
  assert.ok(r.auth.cut.some((x) => x.kind === 'nobasis' && x.vcenterId === undefined), JSON.stringify(r.auth.cut));
  assert.equal(JSON.stringify(r).includes('outB-secret-corp'), false, '응답 어디에도 후보 밖 vCenter id 가 없다');
});

test('G · N7 · N10 — 수동 손잡이: 끊김 알림은 그 vCenter 것만 · 계획(planned)한 vCenter 는 손대기 전이어도 굳은 끊김 기록(D5)', async () => {
  fresh();
  const cr = { username: 'svcH', password: 'wrong' };
  world(['hX', 'hY', 'hZ', 'hW'], [], cr);
  // N7: 손잡이 실행이 hX 에서 거부 하나 → 다른 실행이 hY 둘 · hZ 하나 → 넷째 거부(hZ)로 끊김 — 손잡이 응답에는 hZ 가 없다
  const made = MAN.createManualAcctRun({ vcId: 'hX', session: null, managers: null, targets: [{ creds: cr }] });
  const other = otherRun();
  try {
    await otherTarget(made.run, 'hX', 'x1', cr, false);
    await otherTarget(other, 'hY', 'y1', cr, false);
    await otherTarget(other, 'hY', 'y2', cr, false);
    await otherTarget(other, 'hZ', 'z1', cr, false);
  } finally { other.close(); made.run.close(); }
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  assert.deepEqual(made.out.cut, [], `손잡이는 그 vCenter(hX) 것만 — ${JSON.stringify(made.out.cut)}`);
  // N10: 손대기 전(대상이 자리를 기다리는 중 — 손잡이만 열림)에 다른 실행이 굳은 끊김을 내면 계획한 vCenter(hW)에도 계정 기록
  fresh();
  world(['hX', 'hY', 'hZ', 'hW'], [], cr);
  const made2 = MAN.createManualAcctRun({ vcId: 'hW', session: null, managers: null, targets: [{ creds: cr }] });
  const other2 = otherRun();
  try {
    made2.run.gateOf(cr);
    for (const [vc, vm] of [['hY', 'y1'], ['hY', 'y2'], ['hZ', 'z1'], ['hZ', 'z2']]) await otherTarget(other2, vc, vm, cr, false);
  } finally { other2.close(); }
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.hard, true);
  assert.equal(kindAt('hW', cr), 'account', '계획한 vCenter 에도 굳은 끊김 기록(D5 — 손대기 전)');
  made2.run.close();
});

test('N9 · D16 — 재시작 뒤(메모리 장부 비움) 디스크의 계정 식힘을 등록부 전체에서 본다: 손잡이 · 심층 검색 모두 다른 vCenter 의 기록으로 로그온 0', async () => {
  fresh();
  const cr = { username: 'svcR', password: 'wrong' };
  const vms = Array.from({ length: 4 }, (_, i) => vmRow('rX', 700 + i));
  world(['rX', 'rY', 'rZ'], vms, cr);
  for (const v of vms) sv.bad.add(moref(v));
  const other = otherRun();
  try { for (const [vc, vm] of [['rY', 'y1'], ['rY', 'y2'], ['rZ', 'z1'], ['rZ', 'z2']]) await otherTarget(other, vc, vm, cr, false); } finally { other.close(); }
  assert.deepEqual(['rX', 'rY', 'rZ'].map((vc) => kindAt(vc, cr)), [null, 'account', 'account'], 'rX 에는 기록이 없다');
  ACCT._resetAcctMemoryForTest();   // 재시작 흉내 — 디스크 기록만 남음
  const made = MAN.createManualAcctRun({ vcId: 'rX', session: null, managers: null, targets: [{ creds: cr }] });
  try {
    const g = made.run.gateOf(cr);
    const bw = made.run.blockedWhy(g, 'rX', cr);
    assert.equal(bw?.why, 'acct-cool', `손잡이 — 등록부의 다른 vCenter 기록으로 식힘(변이 N9: regIds 빈 목록이면 null) — ${JSON.stringify(bw)}`);
  } finally { made.run.close(); }
  ACCT._resetAcctMemoryForTest();
  const r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 50 }));
  assert.equal(r.checked, 0, `심층 검색 — 로그온 0(변이 D16) — ${JSON.stringify(r.auth)}`);
  assert.equal(sv.rejByUser.svcR || 0, 0);
  assert.equal(r.auth.coolSkipped, 4);
  assert.ok(Number.isFinite(r.auth.coolUntil) && r.auth.coolUntil > Date.now(), '풀리는 시각을 싣는다(변이 D11)');
});

test('D8 — 심층 검색의 계정 전체 끊김 기록(D5)은 이 탐침이 실제로 로그인할 vCenter 에만(끈 vCenter 의 후보가 섞여도 그곳엔 남기지 않음)', async () => {
  fresh();
  const cr = { username: 'svcD8', password: 'wrong' };
  const vms = [...Array.from({ length: 2 }, (_, i) => vmRow('dA', 800 + i)), ...Array.from({ length: 2 }, (_, i) => vmRow('dB', 810 + i)), ...Array.from({ length: 2 }, (_, i) => vmRow('dOff', 820 + i))];
  world(['dA', 'dB', 'dOff'], vms, cr, { disabled: ['dOff'] });
  for (const v of vms) sv.bad.add(moref(v));
  const r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 50 }));
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.hard, true, JSON.stringify(r.auth));
  assert.deepEqual(['dA', 'dB'].map((vc) => kindAt(vc, cr)), ['account', 'account']);
  assert.equal(kindAt('dOff', cr), null, '끈 vCenter 에는 기록을 남기지 않는다');
  assert.equal(sv.callsByVm['vm-820'] || 0, 0);
});

test('D12 — 심층 검색: 끝난 vCenter 의 세션은 공급자에서 빠진다 — 뒤 vCenter 에서 난 확인이 로그아웃한 세션으로 가 판정 못 함이 되지 않고 다시 로그인해 확인', async () => {
  fresh(); sv.sessionCheck = true;
  const cr = { username: 'svcD12', password: 'pw' };
  const v1 = Array.from({ length: 2 }, (_, i) => vmRow('cA', 830 + i));
  const v2 = Array.from({ length: 2 }, (_, i) => vmRow('cB', 840 + i));
  const v3 = Array.from({ length: 2 }, (_, i) => vmRow('cC', 850 + i));
  world(['cA', 'cB', 'cC'], [...v1, ...v2, ...v3], cr);
  for (const v of [...v2, ...v3]) sv.bad.add(moref(v));   // 계정은 맞다(cA 에서 통함) — cB · cC 의 VM 만 거부
  const r = await quietly(() => DEEP.guestProbe([...v1, ...v2, ...v3], { type: 'gpuDriver' }, { maxVms: 50, concurrency: 1 }));
  assert.equal(r.auth.vmAuthFailed, 4, JSON.stringify(r.auth));
  assert.ok((sv.valByUser.svcD12 || 0) >= 1, '확인 호출이 나갔다');
  assert.equal(ACCT._ledgerOfForTest(cr)?.cut ?? null, null, '확인이 통해 계정은 끊기지 않는다(닫힌 세션이면 판정 못 함 → unconfirmed)');
});

/* ══════════════════ L7 — '첫 통함까지 하나씩'(N5 · D3) · 응답 꼴(N6) · 수락 뒤 오류(N11) · 수락 전 오류(G2) ══════════════════ */

for (const via of ['test', 'deep']) {
  test(`${via === 'test' ? 'N5 게스트 테스트' : 'D3 심층 검색'} — 같은 계정이 다른 실행에서 통해 장부가 열려 있어도 멈춰 있던 vCenter(무른 기록 · 30분 지남)는 수동도 첫 통함까지 하나씩 — 거부 ≤ 3`, async () => {
    fresh();
    const cr = { username: `svcP${via}`, password: 'pw' };
    const vms = Array.from({ length: 8 }, (_, i) => gpuRow('pX', 500 + i));
    world(['pA', 'pX'], vms, cr);
    for (const v of vms) { sv.bad.add(moref(v)); sv.slow.set(moref(v), 120); }
    const ad = guestAccountStopDev('pX', cr);
    gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
    const other = otherRun();
    try {
      await otherTarget(other, 'pA', 'a1', cr, true);   // 같은 계정이 다른 곳에서 통함 — 장부 문이 열림(이 실행은 붙은 채)
      assert.equal(ACCT._ledgerOfForTest(cr).opened, true);
      if (via === 'test') {
        const t = await manualAt(31, () => callTest({ vcenterId: 'pX', method: 'guestops', items: vms.map((v) => ({ vmId: v.id, useShared: true })) }));
        // R15-L6: 계정 판정으로 건너뛴 행의 실행 로그 줄은 '⏭'(화면이 실패 색으로 칠하지 않게)
        const skipped = t.body.results.filter((x) => x.acctSkipped === true);
        assert.ok(skipped.length >= 1);
        for (const x of skipped) { assert.match(x.trace[0].msg, /^⏭ 건너뜀 — /); assert.equal(WEB.testLogTone(`00:00:00.000 [vm] ${x.trace[0].msg}`), 'skip'); }
      }
      else {
        DEEP._setProbeAcctClockForTest(() => Date.now() + 31 * T);
        try { await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 50, concurrency: 4 })); } finally { DEEP._setProbeAcctClockForTest(null); }
      }
    } finally { other.close(); }
    const rej = (sv.valRejByUser[cr.username] || 0) + (sv.rejByUser[cr.username] || 0);
    assert.ok(rej >= 1 && rej <= 3, `수동 다시 시도의 거부 ${rej} ≤ 3(manualProbation 을 부르지 않으면 넓은 문으로 4)`);
  });
}

test('N6 — 게스트 테스트 auto: 게스트 작업이 받아들이고 SSH 만 거부한 행은 login ✓ 이고 authFailed 가 없다 · ssh| 기록 · 푸는 길 글(Linux · Windows)', { skip: NO_IP }, async () => {
  fresh(); sdReset('other');
  const vc = 'nA';
  const v = gpuRow(vc, 400);
  const cr = { username: 'root', password: 'pw-n' };
  world([vc], [v], cr, { method: 'auto' });
  let t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'auto' }));
  assert.equal(sv.valByUser.root, 1, '게스트 작업이 받아들였으니 SSH 거부 뒤 확인(결정 2)을 보내지 않는다 — 테스트 자신의 확인 호출 하나뿐');
  assert.equal(t.body.results[0].login, true);
  assert.equal(t.body.results[0].authFailed, undefined, '받아들인 행에 계정 거부 표지가 함께 실리지 않는다');
  assert.ok(sshRec(vc, v.id, cr));
  t = await quietly(() => callTest({ vcenterId: vc, items: [{ vmId: v.id, useShared: true }], method: 'auto' }));
  assert.equal(t.body.results[0].sshHeld, true);
  assert.ok(t.body.results[0].error.includes(GPU.SSH_HELD_TEXT));
  assert.ok(t.body.results[0].error.includes(MAN.sshHeldHowText(false)), '푸는 길(방식 SSH 직접)');
  assert.match(MAN.sshHeldHowText(false), /SSH 직접/);
  assert.match(MAN.sshHeldHowText(true), /Windows VM/);
  assert.doesNotMatch(MAN.sshHeldHowText(true), /성공하면/);
  // 웹 진단 화면이 그 행을 알아본다(폴러 글과 대조 — 글이 바뀌면 여기서 깨진다)
  assert.equal(WEB.isSshHeldRow({ ok: false, error: `게스트작업: x / SSH: ${GPU.SSH_HELD_TEXT}` }), true);
});

test('N11 — 게스트 계정 추가: 게스트가 계정을 받아들인 뒤의 오류(올리기 전송 실패)는 장부의 통함(확인 후보)', async () => {
  fresh();
  const vc = 'kA';
  const v = vmRow(vc, 450);
  const cr = { username: 'svcK', password: 'pw-k' };
  world([vc], [v], cr);
  sv.xfer.add(moref(v));
  const a = await quietly(() => addUsersToVms({ vcenterId: vc, vmIds: [v.id], username: 'newops', password: 'N3w-pass!' }));
  assert.equal(a.ok, 0); assert.equal(a.fail, 1);
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L?.anyOk, true, '수락 뒤 오류 — 계정은 통했다');
  assert.deepEqual((L.good.get(vc) || []).map((x) => x.vmId), [v.id]);
});

test('G2 — collectVmGpu: 계정을 싣기 전 오류(Tools 응답 없음)는 수락 표지가 없다 · 시작 뒤 오류(출력 해석 실패)는 수락 표지', async () => {
  fresh();
  world(['gA'], [vmRow('gA', 460), vmRow('gA', 461)], { username: 'root', password: 'pw' });
  const c = new GOPS.VimSoapClient({ id: 'gA', host: HOST, username: 'administrator@vsphere.local', password: 'good', timeoutMs: 5000 });
  await c.login();
  try {
    sv.tools.add('vm-460');
    const e1 = await GOPS.collectVmGpu(c, 'vm-460', { username: 'root', password: 'pw' }, { timeoutMs: 3000 }).then(() => null, (e) => e);
    assert.ok(e1, '실패');
    assert.equal(GOPS.guestLogonAccepted(e1), false, '계정을 싣기 전 오류는 통함이 아니다');
    const e2 = await GOPS.collectVmGpu(c, 'vm-461', { username: 'root', password: 'pw' }, { timeoutMs: 3000, pollMs: 10 }).then(() => null, (e) => e);
    assert.ok(e2, '출력을 해석하지 못함');
    assert.equal(GOPS.guestLogonAccepted(e2), true, '시작 뒤 오류는 계정 수락');
  } finally { await c.logout().catch(() => {}); }
});

/* ══════════════════ 화면 글(웹 순수 함수) · 진단 응답 ══════════════════ */

test('L3 · L4 · L6 · W14-5 · W14-6 — 진단 응답에 행 상한 · 식힘(화면이 수를 박지 않게) · 폴러의 행 상한과 중앙 정제 상한이 같다', async () => {
  const diag = handleOf('/gpu-guest/diag', 'get');
  const body = await new Promise((resolve) => { diag({ user: { username: 'admin', role: 'admin' }, query: {} }, { status() { return this; }, json: resolve }, (e) => resolve({ err: String(e) })); });
  assert.equal(body.resultsCap, CDIAG.MAX_RESULTS);
  assert.equal(body.coolMin, ACCT.COOL_MIN);
  // 16회차 R-a: 폴러의 결과 행 넣기는 pushRow 하나(상한 · 빠진 수 resultsOmitted) — 그 상한이 중앙 정제 상한과 같고 모든 행 넣기가 pushRow 를 지난다(주석 제거 뒤 소스)
  const { stripComments } = await import('./_stripComments.js');
  const poller = stripComments(fs.readFileSync(path.join(SRC, 'gpu/poller.js'), 'utf8'));
  const caps = [...poller.matchAll(/diag\.results\.length < (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(caps, [CDIAG.MAX_RESULTS], `폴러의 행 상한은 한 곳 · 중앙 상한 ${CDIAG.MAX_RESULTS} 과 같다 — ${caps}`);
  assert.match(poller, /const pushRow = \(row\) => \{ if \(diag\.results\.length < \d+\) diag\.results\.push\(row\); else diag\.resultsOmitted = \(diag\.resultsOmitted \|\| 0\) \+ 1; \};/, 'pushRow — 상한 밖은 빠진 수로 센다');
  assert.equal((poller.match(/diag\.results\.push\(/g) || []).length, 1, 'diag.results 에 직접 넣는 곳은 pushRow 안 하나');
  assert.equal((poller.match(/diag\.results\s*(?:=[^=]|\[)/g) || []).length, 0, 'diag.results 를 통째로 바꾸거나 칸으로 넣지 않는다');
  assert.ok((poller.match(/\bpushRow\(\{/g) || []).length >= 4, '건너뜀 · 정지 · 성공 · 실패 행 모두 pushRow');
  const allCaps = [...poller.matchAll(/\bresults\.length < (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(allCaps.length >= 2 && allCaps.every((n) => n === CDIAG.MAX_RESULTS), `데모 행 상한도 같은 값 — ${allCaps}`);
  // R15-L3: VM별 테스트도 계정 판정을 따른다(예전 '막지 않습니다' 는 사실이 아님)
  const stop = WEB.gpuAuthStopLine({ authStoppedVms: 4 }, { coolMin: body.coolMin });
  assert.doesNotMatch(stop, /막지 않습니다/);
  assert.match(stop, new RegExp(`끊긴 지 ${ACCT.COOL_MIN}분 안에는 테스트도 로그온하지 않고`));
  assert.match(stop, /누를 때마다 한 번만/);
  assert.match(MAN.manualBlockedText({ why: 'acct-cool' }), /다시 누를 때 한 번 시도/, '서버 건너뜀 글과 같은 사실');
  // R15-L6: 건너뜀 행의 실행 로그 줄은 실패 색이 아니다(서버가 '⏭' 로 싣는다)
  assert.equal(WEB.testLogTone('00:00:00.000 [vm] ⏭ 건너뜀 — 같은 게스트 계정이 앞서 거부돼'), 'skip');
  assert.equal(WEB.testLogTone('00:00:00.000 [vm] ✗ 건너뜀 — 옛 서버', { skip: true }), 'skip');
  assert.equal(WEB.testLogTone(`00:00:00.000 [vm] ✗ SSH 로 넘어가지 않음 — ${GPU.SSH_HELD_TEXT} — ${MAN.sshHeldHowText(false)}`), 'bad', "'성공하면' 낱말로 성공 색이 되지 않는다");
  assert.equal(WEB.testLogTone(`00:00:00.000 [vm] ℹ ${MAN.SSH_FOREIGN_FAIL_TEXT}`), 'info');
});

test('W14-6 행동 — 폴러가 행 상한 밖을 resultsOmitted 로 센다(계정 판정 건너뜀 205대 · 로그온 0) · 화면 판정이 그 응답으로 잘림을 말한다', async () => {
  fresh();
  const cr = { username: 'svcCap', password: 'wrong' };
  const N = CDIAG.MAX_RESULTS + 5;
  const vms = Array.from({ length: N }, (_, i) => gpuRow('capA', 2000 + i));
  world(['capA', 'capY', 'capZ'], vms, cr);
  const o = otherRun();
  try { for (const [w, m] of [['capY', 'y1'], ['capY', 'y2'], ['capZ', 'z1'], ['capZ', 'z2']]) await otherTarget(o, w, m, cr, false); } finally { o.close(); }
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(Object.keys(sv.callsByVm).length, 0, '끊긴 계정 — 로그온 0');
  const d = GPU.getGpuGuestDiag().vcenters.find((x) => x.vcId === 'capA');
  assert.equal(d.results.length, CDIAG.MAX_RESULTS);
  assert.equal(d.resultsOmitted, 5);
  assert.equal(d.acctSkippedVms, N);
  const view = WEB.resultsView(d, { cap: CDIAG.MAX_RESULTS });
  assert.deepEqual([view.capped, view.skipMissing, view.omitted], [true, true, 5]);
  assert.match(WEB.resultsCapLine(view), /싣지 않은 결과가 5건/);
  // 엣지가 보낸 같은 진단을 중앙이 정제해도 그 수가 남는다
  const c = CDIAG.sanitizeGpuGuestDiag({ vcenters: [d] }).vcenters[0];
  assert.equal(c.resultsOmitted, 5);
});

test('중앙 정제 — resultsOmitted = 엣지가 센 수(정수 · 0 이상 · 상한 OMITTED_MAX · 문자열 수치는 수로) + 중앙이 자른 수 · 0 이면 칸 없음', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ vm: `v${i}`, ok: true }));
  const one = (v) => CDIAG.sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'x', results: rows(3), ...v }] }).vcenters[0];
  assert.equal(one({ resultsOmitted: 7 }).resultsOmitted, 7);
  assert.equal(one({ resultsOmitted: '7' }).resultsOmitted, 7, '문자열 수치는 수로');
  assert.equal(one({ resultsOmitted: 2.9 }).resultsOmitted, 2, '정수로');
  assert.equal('resultsOmitted' in one({ resultsOmitted: -4 }), false, '음수는 0 — 칸 없음');
  assert.equal('resultsOmitted' in one({ resultsOmitted: 0 }), false);
  assert.equal('resultsOmitted' in one({ resultsOmitted: 'abc' }), false);
  assert.equal('resultsOmitted' in one({ resultsOmitted: null }), false);
  assert.equal('resultsOmitted' in one({ resultsOmitted: { n: 3 } }), false);
  assert.equal('resultsOmitted' in one({}), false);
  assert.equal(one({ resultsOmitted: 1e12 }).resultsOmitted, CDIAG.OMITTED_MAX, '거대값은 상한');
  assert.equal(one({ resultsOmitted: Infinity }).resultsOmitted ?? 0, 0, '무한은 수가 아니다');
  // 중앙이 자른 수와 더함
  const big = CDIAG.sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'y', results: rows(CDIAG.MAX_RESULTS + 4), resultsOmitted: 6 }] }).vcenters[0];
  assert.equal(big.results.length, CDIAG.MAX_RESULTS);
  assert.equal(big.resultsOmitted, 10, '엣지 6 + 중앙이 자른 4');
  const big2 = CDIAG.sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'z', results: rows(CDIAG.MAX_RESULTS + 4), resultsOmitted: -9 }] }).vcenters[0];
  assert.equal(big2.resultsOmitted, 4, '엣지 값이 음수여도 중앙이 자른 수는 그대로');
});

/* ══════════════════ 머리말 · 스윕 ══════════════════ */

test('스윕 — 세 수동 길이 손으로 넣은 계정에 typedCredsFor 를 지난다 · 게스트 테스트의 SSH 통함은 sshLogonCounts 를 지난다(주석 제거 뒤 소스)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  assert.match(src('guest/accountService.js'), /typedCredsFor\(/);
  assert.match(src('search/deepSearch.js'), /typedCredsFor\(/);
  const route = src('routes/admin/gpuGuest.js');
  assert.match(route, /typedCredsFor\(/);
  assert.doesNotMatch(route, /if \(r2?\.login\) sAcc = true/, 'SSH 로그인을 그대로 통함으로 넘기지 않는다');
  assert.equal((route.match(/tookSsh\(r2?\)/g) || []).length, 2, 'SSH 길 둘(방식 ssh · auto 의 폴백)');
  assert.match(route, /const tookSsh = \(x\) => \{ if \(sshLogonCounts\(x, \{ pinOk: sshPinOk \}\)\) sAcc = true; else sshWeak = true; \};/);
});

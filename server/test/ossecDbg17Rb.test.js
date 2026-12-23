/**
 * v3.12x OS 보안 점검 — 디버깅 17회차 Rb 묶음 회귀(수동 로그온 길 · GPU/게스트 화면 · 중앙 정제 — 16회차 반증 R16-M1 · W16-2 · R16-L1 · W16-3 · W16-4 · W16-5).
 *
 *  M1   (사용자 결정 '다음 폴에서 확인만 보냄') ssh| 는 확인 통함 · 판정 대기 두 갈래 — 화면 · 행 글은 대기에 '계정은 맞음' 이라고 하지 않는다:
 *       묶음 사이 약속(폴러 SSH_HELD_TEXT · SSH_PENDING_TEXT 머리 ↔ 웹 판정) · 게스트 테스트 auto 의 글은 sshHeldKindOf 를 따른다(이번 누름에 게스트가 받아들였으면 확인 통함) ·
 *       방식 'SSH 직접' 의 확인을 보내지 못한 거부는 판정 대기 글 · 이음매(실제 폴러 진단 → 웹 판정 — 게스트도 거부하는 VM 을 확인 통함으로 말하지 않는다).
 *  W16-2 갈래 2  그 폴에 게스트 작업이 거부해 멈춘 행은 SSH 거부 기록 줄에 세지 않는다.
 *  L1   vCenter 만 멈춤 글은 셈의 뜻대로(확인 호출 포함 · 되풀이 포함 VC_REPEAT_MAX — 수는 장부 값) — 세 수동 길 · 심층 검색 같은 글.
 *  W16-5  정지 기록 못 읽음 행(실제 폴러)은 웹이 계정 판정 건너뜀과 나눈다 · 중앙 정제는 행의 acctUnread 표지를 받는다.
 *  정제  sshPendingVms(수 · 0 이상 · 정수 · 상한).
 *
 * ⚠ 이 파일은 R-a 묶음의 약속 이름(acctGate VC_REPEAT_MAX · sshCollect sshHeldKindOf · poller SSH_PENDING_TEXT · 진단 sshPendingVms)을 쓴다 — R-a 를 합친 판에서 돈다.
 *   'M1 이음매' 는 R-a 의 판정 대기 동작(다음 폴에서 확인만 보냄) 없이는 기준 판과 같이 실패한다(재현: +33분 확인 통함 행 1).
 * 가짜 sshd 는 이 기계의 루프백이 아닌 IPv4 에 띄운다 — 그런 주소가 없으면 SSH 장면은 건너뛴다(사유를 남긴다). 호스트 키는 _sshKeyFixtures(깜빡임 없음).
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
const sd = { goodPw: '', nvOut: '', noneOk: false, pwHits: 0, logins: 0, rejectNext: 0, rejected: 0 };
const sdReset = (goodPw = '', nvOut = '', noneOk = false) => { Object.assign(sd, { goodPw, nvOut, noneOk, pwHits: 0, logins: 0, rejectNext: 0, rejected: 0 }); };
const pwOk = (pw) => { if (sd.rejectNext > 0) { sd.rejectNext -= 1; sd.rejected += 1; return false; } return !!sd.goodPw && pw === sd.goodPw; };
// 17회차: 호스트 키는 node:crypto 고정물(_sshKeyFixtures) — ssh2 의 generateKeyPairSync('ed25519') 는 드물게 자기 parseKey 가 거절하는 키를 만들어 시험이 깜빡였다(실측 3000 중 11)
const hostKey = ed25519Key().pem;
const sshd = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  client.on('authentication', (ctx) => {
    const methods = ['password', 'keyboard-interactive'];
    if (ctx.method === 'none' && sd.noneOk) { sd.logins += 1; return ctx.accept(); }
    if (ctx.method === 'password') { sd.pwHits += 1; if (pwOk(ctx.password)) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); }
    if (ctx.method === 'keyboard-interactive') return ctx.prompt([{ prompt: 'Password: ', echo: false }], (ans) => { sd.pwHits += 1; if (pwOk(ans?.[0])) { sd.logins += 1; return ctx.accept(); } return ctx.reject(methods); });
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

const fresh17 = () => { fresh(); GPU._resetGpuSshHoldForTest(); };
const diagOf = (vc) => GPU.getGpuGuestDiag().vcenters.find((d) => d.vcId === vc);
const gpuAt = async (min, fn) => { GPU._setGpuAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { GPU._setGpuAcctClockForTest(null); } };
const PENDING_HEAD = 'SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다';   // 묶음 사이 약속(머리 그대로)
const HELD_HEAD = 'SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다';
const { stripComments } = await import('./_stripComments.js');
const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));

/* ══════════════════ R16-M1 · W16-2 — SSH 거부 기록 두 갈래 ══════════════════ */

test('M1 약속 — 폴러 글 머리(확인 통함 SSH_HELD_TEXT · 판정 대기 SSH_PENDING_TEXT) ↔ 웹 판정 · 두 글이 서로를 잡지 않는다', () => {
  assert.ok(GPU.SSH_PENDING_TEXT.startsWith(PENDING_HEAD), `대기 글 머리가 약속과 같다 — ${GPU.SSH_PENDING_TEXT}`);
  assert.ok(GPU.SSH_HELD_TEXT.includes(HELD_HEAD));
  assert.equal(GPU.SSH_PENDING_TEXT.includes(HELD_HEAD), false, '대기 글이 확인 통함 머리를 담으면 화면이 대기를 확인 통함으로 셀 수 있다(웹은 대기 우선이지만 머리가 갈라야 한다)');
  const held = { ok: false, account: 'root(vc)·ssh', error: `SSH: ${GPU.SSH_HELD_TEXT}` };
  const pend = { ok: false, account: 'root(vc)·ssh', error: `SSH: ${GPU.SSH_PENDING_TEXT}` };
  assert.deepEqual([WEB.isSshHeldRow(held), WEB.isSshPendingRow(held)], [true, false]);
  assert.deepEqual([WEB.isSshHeldRow(pend), WEB.isSshPendingRow(pend)], [false, true]);
  const auto = { ...held, account: 'root(vc)·auto', error: `게스트작업: nvidia-smi 결과 없음 / SSH: ${GPU.SSH_HELD_TEXT}` };
  assert.equal(WEB.isSshHeldRow(auto), true);
  const [l1, l2] = WEB.sshHeldLines([held, auto, pend]);
  assert.match(l1, /확인 통함\(sshd 만 거부 · 계정은 맞음\)/);
  assert.match(l1, /방식 ‘SSH 직접’ 인 1대는 수집하지 않았습니다/);
  assert.match(l1, /auto 인 1대는 SSH 폴백을 보내지 않았습니다/);
  assert.match(l2, /판정 대기\(계정이 맞는지 아직 확인하지 못함\)/);
  assert.doesNotMatch(l2, /계정은 맞/);
  // 웹이 방식을 읽는 칸(폴러 결과 행의 계정 칸 끝 '·방식')이 폴러에 그대로 있다(주석 제거 뒤 소스)
  assert.match(src('gpu/poller.js'), /const acctLabel = `\$\{creds\.username\}\(\$\{creds\.source\}\)·\$\{usedMethod\}`;/);
  assert.match(src('central/gpuGuestDiag.js'), /sshPendingVms: vmCountOf\(v\.sshPendingVms\)/, '대기 VM 수 칸은 중앙 정제가 받는다(엣지 export 새 칸 — 화이트리스트에도)');
});

test('M1 약속 — 폴러 진단이 sshPendingVms 를 싣는다(R-a 묶음 — 그 칸을 중앙 정제 · 화면이 읽는다)', () => {
  assert.match(src('gpu/poller.js'), /diag\.sshPendingVms/);
});

test('M1 — 게스트 테스트 auto: 이번 누름에 게스트 작업이 받아들였으면 확인 통함 글 · 아니면 sshHeldKindOf 를 따른다(대기 · 모르는 꼴은 판정 대기 글 — 계정은 맞다고 하지 않음) · SSH 는 보내지 않는다', async () => {
  const vc = 'mA';
  const cr = { username: 'root', password: 'pw-m' };
  const v = gpuRow(vc, 700);
  const press = async ({ reason, tools = false }) => {
    fresh17();
    world([vc], [v], cr, { method: 'auto' });
    if (tools) sv.tools.add(moref(v));   // 게스트 작업을 쓸 수 없음(계정 판정 아님 — 이번 누름은 계정을 확인하지 못함)
    gpuAuthGuard.markAuthStopped(gpuSshStopDev(vc, v.id, cr).id, gpuSshStopDev(vc, v.id, cr), reason);
    const rec = sshRec(vc, v.id, cr);
    const t = await quietly(() => callTest({ vcenterId: vc, method: 'auto', items: [{ vmId: v.id, useShared: true }] }));
    return { row: t.body.results[0], kind: SC.sshHeldKindOf(rec) };
  };
  const howC = MAN.sshHeldHowText(false); const howP = MAN.sshHeldHowText(false, { pending: true });
  // ⓐ 게스트가 받아들임(읽지는 못함) — 기록의 갈래와 무관하게 확인 통함(이번 누름의 사실)
  for (const reason of ['[대기] SSH 인증 실패', '[통함] SSH 인증 실패', 'SSH 인증 실패(옛 꼴)']) {
    const { row } = await press({ reason });
    assert.equal(row.login, true, reason);
    assert.equal(row.sshHeld, true);
    assert.ok(row.error.includes(`SSH: ${GPU.SSH_HELD_TEXT} — ${howC}`), `${reason} → ${row.error}`);
    assert.equal(row.error.includes(GPU.SSH_PENDING_TEXT), false);
    assert.equal(sd.pwHits, 0, 'SSH 를 보내지 않았다');
    assert.ok(row.trace.some((e) => e.msg.startsWith('✗ SSH 로 넘어가지 않음 — ') && e.msg.includes(GPU.SSH_HELD_TEXT)));
  }
  // ⓑ 게스트 작업을 쓸 수 없음 — 기록의 갈래(sshHeldKindOf)를 따른다 · 모르는 꼴(null)은 판정 대기 쪽
  const seen = new Set();
  for (const reason of ['[대기] SSH 인증 실패', '[통함] SSH 인증 실패', 'SSH 인증 실패(옛 꼴)']) {
    const { row, kind } = await press({ reason, tools: true });
    seen.add(kind);
    assert.equal(row.login, false);
    const want = kind === 'confirmed' ? `SSH: ${GPU.SSH_HELD_TEXT} — ${howC}` : `SSH: ${GPU.SSH_PENDING_TEXT} — ${howP}`;
    assert.ok(row.error.includes(want), `${reason}(kind ${kind}) → ${row.error}`);
    assert.equal(sd.pwHits, 0);
    // 그 결과 칸 글을 웹 판정에 넣어도 같은 갈래다(행 글 ↔ 화면 판정 하나)
    const asRow = { ok: false, error: row.error };
    assert.deepEqual([WEB.isSshHeldRow(asRow), WEB.isSshPendingRow(asRow)], kind === 'confirmed' ? [true, false] : [false, true], reason);
  }
  assert.ok(seen.size >= 1);
  assert.match(howP, /계정이 맞는지 아직 확인하지 못했습니다/);
  assert.match(howP, /비밀번호/);
  assert.doesNotMatch(howP, /계정은 맞/);
  assert.match(MAN.sshHeldHowText(true, { pending: true }), /계정 · 비밀번호를 확인하세요/);
});

test('M1 — 게스트 테스트 auto: SSH 거부 기록 파일을 못 읽으면 못 읽음 글(확인 통함 · 대기라고 단정하지 않음) · SSH 는 보내지 않는다', async () => {
  fresh17();
  const vc = 'mU';
  const cr = { username: 'root', password: 'pw-u' };
  const v = gpuRow(vc, 710);
  world([vc], [v], cr, { method: 'auto' });
  const f = path.join(DIR, 'gpu-auth-stops.json');
  fs.rmSync(f, { force: true }); fs.mkdirSync(f);   // 읽기 오류(EISDIR — 14회차 L7 과 같은 장치)
  try {
    gpuAuthGuard._resetForTest();
    const t = await quietly(() => callTest({ vcenterId: vc, method: 'auto', items: [{ vmId: v.id, useShared: true }] }));
    const row = t.body.results[0];
    assert.ok(gpuAuthGuard.unreadable(), '못 읽는 중');
    assert.equal(sd.pwHits, 0, 'SSH 를 보내지 않았다(못 읽음은 막음)');
    assert.ok(String(row.error).includes(MAN.SSH_HELD_UNREAD_TEXT), String(row.error));
    assert.equal(String(row.error).includes(GPU.SSH_HELD_TEXT), false);
    assert.equal(String(row.error).includes(GPU.SSH_PENDING_TEXT), false);
    // 손으로 넣은 다른 계정은 설정 계정의 SSH 거부 기록을 보지 않는다(그 계정의 ssh| 는 쓰지도 않는다 — isCfg) — 못 읽는 창에서도 SSH 폴백으로 간다(변이 S16)
    if (!NO_IP) {
      sdReset('typed-pw', NV_CSV);
      const t2 = await quietly(() => callTest({ vcenterId: vc, method: 'auto', items: [{ vmId: v.id, username: 'ops2', password: 'typed-pw' }] }));
      const row2 = t2.body.results[0];
      assert.equal(sd.pwHits, 1, `손으로 넣은 계정은 SSH 폴백으로 갔다 — ${row2.error}`);
      assert.equal(String(row2.error || '').includes(MAN.SSH_HELD_UNREAD_TEXT), false);
    }
  } finally { fs.rmSync(f, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
});

test('M1 — 게스트 테스트 방식 SSH 직접: 장부가 막아 확인을 보내지 못한 SSH 거부는 판정 대기 글(계정이 맞는지 모름 · 비밀번호도 확인) · 확인이 받아들이면 그 글 없음', { skip: NO_IP }, async () => {
  const vc = 'mS';
  const cr = { username: 'root', password: 'pw-s' };
  const v = gpuRow(vc, 720);
  const run = async (prep = () => {}) => {
    fresh17(); sdReset('other-pw');
    world([vc, 'mY', 'mZ'], [v], cr);
    await prep();
    const t = await quietly(() => callTest({ vcenterId: vc, method: 'ssh', items: [{ vmId: v.id, useShared: true }] }));
    return t.body.results[0];
  };
  const howP = MAN.sshHeldHowText(false, { pending: true });
  let row = await run(async () => { const o = otherRun(); try { for (const [w, m] of [['mY', 'y1'], ['mY', 'y2'], ['mZ', 'z1']]) await otherTarget(o, w, m, cr, false); } finally { o.close(); } });
  assert.equal(sv.valByUser.root || 0, 0, '확인 호출을 보내지 않았다');
  assert.ok(row.error.includes(howP), row.error);
  assert.doesNotMatch(row.error, /계정은 맞/);
  assert.ok(row.trace.some((e) => /SSH 거부 뒤 게스트 작업 확인 — /.test(e.msg) && e.msg.includes(howP)));
  // 대조 — 확인이 받아들이면 판정 대기 글이 없다(확인 통함)
  row = await run();
  assert.equal(sv.valByUser.root, 1);
  assert.equal(row.error.includes(howP), false, row.error);
  // 대조 — 확인도 거부면 판정 대기 글이 없다(계정이 틀렸다 — 인증 실패)
  row = await run(() => { sv.bad.add(moref(v)); });
  assert.equal(row.error.includes(howP), false, row.error);
  assert.equal(row.authFailed, true);
});

test('M1 · W16-2 이음매 — 방식 SSH 직접 · 공용 계정 12대 · 둘째 폴에 SSH 거부 2(그 VM 들은 게스트 작업도 거부 — 그 VM 의 비밀번호가 다름): 뒤 폴들의 진단이 그 VM 을 확인 통함(계정은 맞음)으로 말하지 않는다', { skip: NO_IP, timeout: 300_000 }, async () => {
  for (const seed of [0.1, 0.5, 0.9]) {
    fresh17(); sdReset('shared-ok', NV_CSV);
    const vc = 'eT';
    const vms = Array.from({ length: 12 }, (_, i) => gpuRow(vc, 760 + i));
    for (const v of vms) sv.bad.add(moref(v));   // 게스트 작업 확인이 오면 모두 거부(그 VM 의 실제 비밀번호가 다른 꼴 — 첫 폴은 SSH 로 통함)
    const cr = { username: 'svc-t', password: 'shared-ok' };
    world([vc], vms, cr, { method: 'ssh' });
    GPU._setGpuTargetRandomForTest(() => seed);
    await quietly(() => GPU.pollGpuGuestOnce());
    assert.equal((diagOf(vc)?.results || []).filter((r) => r.ok).length, 12, '첫 폴은 모두 SSH 로 통함');
    sd.rejectNext = 2;
    await gpuAt(1, () => GPU.pollGpuGuestOnce());
    assert.equal(sd.rejected, 2, '둘째 폴 SSH 거부 2');
    for (const m of [2, 33, 64]) {
      await gpuAt(m, () => GPU.pollGpuGuestOnce());
      const d = diagOf(vc);
      const held = (d?.results || []).filter(WEB.isSshHeldRow);
      assert.equal(held.length, 0, `[seed ${seed} · +${m}분] 게스트도 거부하는 VM 을 확인 통함으로 셈 — ${held.map((r) => r.vm).join(', ')}`);
      for (const l of WEB.sshHeldLines(d?.results || [], { pendingVms: d?.sshPendingVms })) assert.doesNotMatch(l, /계정은 맞/, `[seed ${seed} · +${m}분] ${l}`);
    }
  }
  GPU._setGpuTargetRandomForTest(() => 0.5);
});

test('W16-2 갈래 2 — auto: ssh| 가 있는 VM 을 그 폴에 게스트 작업이 거부하면 그 행은 인증 실패 정지 글만(확인 통함 · 대기 줄에 세지 않는다)', { skip: NO_IP }, async () => {
  fresh17(); sdReset('other');   // sshd 는 그 계정을 거부(비밀번호가 맞아도)
  const vc = 'eU';
  const v = gpuRow(vc, 790);
  const cr = { username: 'svc-u', password: 'pw-u' };
  world([vc], [v], cr, { method: 'auto' });
  await quietly(() => GPU.pollGpuGuestOnce());   // 게스트 작업은 받아들이나 결과 없음 → SSH 폴백 → 거부 → ssh|
  assert.ok(sshRec(vc, v.id, cr), '첫 폴이 SSH 전용 기록을 남겼다');
  sv.bad.add(moref(v));                           // 게스트의 실제 비밀번호가 바뀜(설정 계정은 그대로 — 지문 같음)
  await gpuAt(1, () => GPU.pollGpuGuestOnce());
  const d = diagOf(vc);
  const r = d.results[0];
  assert.ok(r.authStopped, '그 폴에 게스트가 거부해 멈춘 행');
  assert.deepEqual([WEB.isSshHeldRow(r), WEB.isSshPendingRow(r)], [false, false]);
  assert.deepEqual(WEB.sshHeldLines(d.results), [], '같은 VM 에 정지 글과 "계정은 맞음" 이 함께 뜨지 않는다');
  assert.match(WEB.gpuAuthStopLine(d, { coolMin: ACCT.COOL_MIN }), /VM 1대의 주기 수집을 멈췄습니다/);
});

/* ══════════════════ R16-L1 — vCenter 만 멈춤 글은 셈의 뜻대로 ══════════════════ */

test('L1 — vCenter 만 멈춤 글: 수는 장부 값(ACCT_THRESHOLD · VC_REPEAT_MAX) · 확인 호출 포함 · 되풀이 포함 · 세 수동 길 · 심층 검색이 같은 글을 쓴다(주석 제거 뒤 소스)', () => {
  const t = MAN.vcStopWhyText();
  assert.ok(t.includes(`서로 다른 대상 ${ACCT.ACCT_THRESHOLD}곳`), t);
  assert.ok(t.includes(`거부 ${ACCT.VC_REPEAT_MAX}번`), t);
  assert.match(t, /게스트 작업 확인 호출도 한 곳으로 셈/);
  assert.match(t, /같은 VM 되풀이를 포함한/);
  for (const why of ['vc-stopped', 'vc-cool']) {
    const s = MAN.manualBlockedText({ why });
    assert.ok(s.startsWith(t), s);
    assert.match(s, /그 vCenter 만 멈췄습니다/);
    assert.doesNotMatch(s, /대 이상에서 거부/);
  }
  // 글에 수를 박지 않는다 — 소스에 '3대 이상' · '4번' 꼴의 숫자 글이 없다
  for (const f of ['guest/acctManual.js', 'search/deepSearch.js', 'routes/admin/gpuGuest.js', 'guest/accountService.js']) {
    const s = src(f);
    assert.doesNotMatch(s, /서로 다른 VM \$\{ACCT_THRESHOLD\}대 이상/, f);
    assert.doesNotMatch(s, /서로 다른 (?:VM|대상) \d+(?:대|곳)/, f);
  }
  assert.match(src('search/deepSearch.js'), /if \(skip\.vc\) errors\.push\(\{ vcenterId: vcId, error: `\$\{vcStopWhyText\(\)\} 그 vCenter 만 멈췄습니다/);
  assert.match(src('guest/acctManual.js'), /return `\$\{vcStopWhyText\(\)\} 그 vCenter 만 멈췄습니다/);
});

test('L1 행동 — GPU VM 이 둘뿐인 vCenter · 방식 SSH 직접 · 틀린 계정: 확인 호출을 포함해 그 vCenter 만 멈춘 뒤 게스트 테스트 행이 "3대 이상" 이라고 하지 않는다(재현 §V3)', { skip: NO_IP }, async () => {
  fresh17(); sdReset('');   // sshd 는 모든 비밀번호를 거부
  const vc = 'xA';
  const vms = Array.from({ length: 2 }, (_, i) => gpuRow(vc, 810 + i));
  const cr = { username: 'svc3', password: 'bad3' };
  world([vc], vms, cr, { method: 'ssh' });
  for (const v of vms) sv.bad.add(moref(v));
  GPU._setGpuTargetRandomForTest(() => 0.99);
  await quietly(() => GPU.pollGpuGuestOnce());
  GPU._setGpuTargetRandomForTest(() => 0.5);
  assert.equal(kindAt(vc, cr), 'vc-only', 'VM 둘 + 확인 호출로 그 vCenter 만 멈춤');
  const r = await quietly(() => callTest({ vcenterId: vc, method: 'ssh', items: vms.map((v) => ({ vmId: v.id, useShared: true })) }));
  const rows = r.body.results;
  assert.equal(rows.length, 2);
  for (const x of rows) {
    assert.equal(x.acctSkipped, true);
    assert.equal(x.error, MAN.manualBlockedText({ why: 'vc-stopped' }));
    assert.doesNotMatch(x.error, /대 이상/);
  }
});

/* ══════════════════ W16-5 — 정지 기록 못 읽음 행(실제 폴러) ══════════════════ */

test('W16-5 행동 — 폴러의 정지 기록 못 읽음 행: 웹이 계정 판정 건너뜀과 나눈다(수가 서버 acctUnread 와 같다 · 계정 판정 건너뜀 0) · 중앙 정제를 지나도 같다', async () => {
  fresh17();
  const cr = { username: 'root', password: 'right-5' };
  const vms = Array.from({ length: 3 }, (_, i) => gpuRow('uW', 830 + i));
  world(['uW'], vms, cr, { method: 'guestops' });
  for (const v of vms) sv.bad.add(moref(v));
  const f = path.join(DIR, 'gpu-auth-stops.json');
  fs.rmSync(f, { force: true }); fs.mkdirSync(f);
  try {
    gpuAuthGuard._resetForTest();
    await quietly(() => GPU.pollGpuGuestOnce());
    const d = diagOf('uW');
    assert.ok(d.acctUnread >= 1, `못 읽음 행이 있다 — ${JSON.stringify(d.results.map((x) => x.error))}`);
    for (const dd of [d, CDIAG.sanitizeGpuGuestDiag({ vcenters: [d] }).vcenters[0]]) {
      const c = WEB.resultCounts(dd.results);
      assert.equal(c.unread, dd.acctUnread, '화면의 못 읽음 수 = 서버 acctUnread');
      assert.equal(c.skip, 0, "'계정 판정으로 건너뛴' 수에 섞이지 않는다(예전: 못 읽음까지 셌다)");
      const fv = WEB.failOnlyRows(dd.results);
      assert.equal(fv.hiddenUnread, dd.acctUnread);
      assert.doesNotMatch(WEB.failOnlyEmptyText(fv), /계정 판정으로 건너뛴/);
      for (const x of dd.results.filter(WEB.isUnreadSkip)) assert.equal(WEB.skipRowLabel(x), '건너뜀(정지 기록 못 읽음)');
    }
  } finally { fs.rmSync(f, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
});

/* ══════════════════ 중앙 정제 ══════════════════ */

test('정제 — sshPendingVms: 수(문자열 수치는 수로) · 0 이상 · 정수로 내림 · 상한 VM_COUNT_MAX · 그 밖은 칸 없음 · 행의 acctUnread 표지는 건너뜀 행에만', () => {
  const one = (x, r = []) => CDIAG.sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'p', results: r, ...x }] }).vcenters[0];
  assert.equal(one({ sshPendingVms: 3 }).sshPendingVms, 3);
  assert.equal(one({ sshPendingVms: '4' }).sshPendingVms, 4);
  assert.equal(one({ sshPendingVms: 2.9 }).sshPendingVms, 2);
  assert.equal(one({ sshPendingVms: 0 }).sshPendingVms, 0, '0 은 값');
  for (const bad of [-1, 'abc', null, {}, [], Infinity, NaN, true]) assert.equal('sshPendingVms' in one({ sshPendingVms: bad }), false, JSON.stringify(bad));
  assert.equal('sshPendingVms' in one({}), false);
  assert.equal(one({ sshPendingVms: 1e12 }).sshPendingVms, CDIAG.VM_COUNT_MAX);
  const rs = one({}, [{ vm: 'a', ok: false, acctSkipped: true, acctUnread: true }, { vm: 'b', ok: false, acctUnread: true }, { vm: 'c', ok: false, acctSkipped: true, acctUnread: 'true' }]).results;
  assert.deepEqual(rs.map((x) => x.acctUnread ?? null), [true, null, null]);
});

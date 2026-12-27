/**
 * test/_guestScanKit.js — 게스트 조사(security/guestScanScheduler.js)를 가짜 vCenter 로 끝까지 돌리는 시험 틀.
 * 부르는 시험은 첫 import 로 `./_isolateConfig.js` 를 둔다(설정 폴더 격리). 표기(계정 이름의 글자)마다 거부를 정할 수 있다(sv.badUsers) · 표기와 VM 의 짝마다도(sv.badPairs — ‘표기|vm-번호’).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true';
const DIR = process.env.CONFIG_DIR;
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
export const ACCT = await import('../src/ossec/acctGate.js');
const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
const { store } = await import('../src/store.js');
export const GS = await import('../src/security/guestScanScheduler.js');
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
/** 가짜 vCenter — VM(moref)마다 bad(거부) · tools(도구 꺼짐) · xfer(올리기 전송 실패 — 계정 수락 뒤) · slow(호출마다 ms). 게스트 호출을 사용자 · VM 마다 센다. */
export const sv = { bad: new Set(), badUsers: new Set(), badPairs: new Set(), tools: new Set(), xfer: new Set(), slow: new Map(), rejByUser: {}, startByVm: {}, validateByUser: {}, valVms: [], valUnknown: false, vmCalls: {}, calls: 0, logins: 0, upIn: 0, upMax: 0, inByVm: new Map(), maxDistinct: 0 };
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (code, xml) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(xml); };
  if (req.url.startsWith('/up')) {
    const vm = new URL(req.url, 'http://x').searchParams.get('vm') || '';
    sv.upIn += 1; sv.upMax = Math.max(sv.upMax, sv.upIn);
    try { await sleep(sv.xfer.has(vm) ? 40 : 1); res.writeHead(sv.xfer.has(vm) ? 500 : 200); res.end(); } finally { sv.upIn -= 1; }
    return;
  }
  if (req.url.startsWith('/down')) { const p = new URL(req.url, 'http://x').searchParams.get('p') || ''; res.writeHead(200); res.end(p.endsWith('.out') ? OS_OUT : ''); return; }
  if (req.url !== '/sdk') { res.writeHead(404); res.end(); return; }
  if (body.includes('<RetrieveServiceContent')) return send(200, SC_XML);
  if (body.includes('<Login ')) { sv.logins += 1; return send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>')); }
  if (body.includes('<Logout ')) return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>'));
  if (body.includes('ValidateCredentialsInGuest')) {
    const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
    const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
    sv.validateByUser[user] = (sv.validateByUser[user] || 0) + 1;
    sv.valVms.push(vm);
    if (sv.valUnknown) return send(500, FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.'));
    if (sv.bad.has(vm) || sv.badUsers.has(user) || sv.badPairs.has(`${user}|${vm}`)) return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    sv.calls += 1;
    const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
    const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    sv.inByVm.set(vm, (sv.inByVm.get(vm) || 0) + 1); sv.maxDistinct = Math.max(sv.maxDistinct, sv.inByVm.size);
    sv.vmCalls[vm] = (sv.vmCalls[vm] || 0) + 1;
    try {
      await sleep(sv.slow.get(vm) || 3);
      if (sv.tools.has(vm)) return send(500, FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.'));
      if (sv.bad.has(vm) || sv.badUsers.has(user) || sv.badPairs.has(`${user}|${vm}`)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.')); }
      const host = `http://127.0.0.1:${srv.address().port}`;
      if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?vm=${encodeURIComponent(vm)}</returnval></InitiateFileTransferToGuestResponse>`));
      if (op === 'StartProgramInGuest') { sv.startByVm[vm] = (sv.startByVm[vm] || 0) + 1; return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>')); }
      if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
      if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
      return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
    } finally { const n = (sv.inByVm.get(vm) || 1) - 1; if (n) sv.inByVm.set(vm, n); else sv.inByVm.delete(vm); }
  }
  if (body.includes('GuestOperationsManager')) return send(200, GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});

const T = 60_000;
let host = '';
const realTimeout = globalThis.setTimeout;
/** 시험 앞에서 한 번 — 서버를 열고 게스트 명령 상태를 묻는 간격(1초 — gpu/guestops.js)을 줄인다(판정은 가짜 시계와 호출 수라 간격과 무관). */
export async function openKit() {
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  host = `http://127.0.0.1:${srv.address().port}`;
  globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms === 1000 ? 20 : ms, ...a);
}
export async function closeKit() { globalThis.setTimeout = realTimeout; srv.closeAllConnections?.(); await new Promise((r) => { srv.close(r); }); }
export const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${n}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: 'h1', ...o });
/** vCenter 와 VM 을 정하고 앞 시험의 정지 기록 · 장부 · 작업을 비운다. */
export function world(vcs, vms) {
  gpuAuthGuard._resetForTest(); GS.guestScanAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest();
  sv.bad.clear(); sv.badUsers.clear(); sv.badPairs.clear(); for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id);
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ vcenters: {} }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'ok' })), vms, hosts: [] };
}
export const mkJob = (name, vcenterId, guestUser, type = 'login-fails', o = {}) => GS.saveGuestScan({ name, type, vcenterId, os: 'all', intervalMin: 1, maxVms: 500, guestUser, guestPass: 'pw', ...o });
/** 시작 뒤 min 분에 작업들을 함께 돌린다 → { ok(조사한 VM), rej(표기 → 거부), val(표기 → 확인 호출) }. */
export async function at(min, jobs, trigger = 'schedule') {
  sv.rejByUser = {}; sv.startByVm = {}; sv.validateByUser = {};
  GS._setAcctClockForTest(() => Date.now() + min * T);
  try { await Promise.all([jobs].flat().map((j) => GS.runGuestScanNow(j.id, { trigger }))); } finally { GS._setAcctClockForTest(null); }
  return { ok: Object.keys(sv.startByVm).length, rej: { ...sv.rejByUser }, val: { ...sv.validateByUser } };
}

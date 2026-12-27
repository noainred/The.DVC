// 키볼트 가져오기 시험의 공통 도구 — 가짜 SSH 서버(베어메탈 · SAN) · 가짜 iDRAC · 가짜 vCenter(게스트 로그인)와 파일 만들기 · 적용 · 접속 시험. 재는 것은 글자가 아니라 **장비가 받은 로그인**과 저장소에 남은 값이다.
//   쓰는 시험은 첫 import 로 ./_isolateConfig.js 를 둔다(설정 폴더 격리). 실제 장비에는 붙지 않는다 — 모두 127.x 다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
export const DIR = process.env.CONFIG_DIR; export const at = (f) => path.join(DIR, f); fs.writeFileSync(at('runtime.json'), JSON.stringify({ dataSource: 'live' }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
export const PLAN = await import('../src/keyvault/importPlan.js'); export const APPLY = await import('../src/keyvault/importApply.js'); export const JOB = await import('../src/keyvault/importTest.js'); export const K = await import('../src/keyvault/attemptKey.js'); export const TG = await import('../src/keyvault/targets.js');
export const A = await import('../src/keyvault/accounts.js'); export const V = await import('../src/keyvault/view.js'); export const OPS = await import('../src/keyvault/ops.js'); const ID = await import('../src/keyvault/adapters/idrac.js'); ID._setPokeForTest(() => {});
export const VMA = await import('../src/keyvault/adapters/vm.js'); export const NET = await import('../src/keyvault/adapters/network.js');
export const BM = await import('../src/bmstor/registry.js'); export const REFS = await import('../src/bmusage/onboard/refs.js'); export const REG = await import('../src/idrac/registry.js'); export const POLL = await import('../src/idrac/poller.js'); export const CVP = await import('../src/cvp/registry.js'); export const SAN = await import('../src/sanswitch/registry.js'); export const G = await import('../src/gpu/settings.js'); export const SR = await import('../src/idrac/scanRanges.js'); export const DB = await import('../src/keyvault/db.js');
const DC = await import('../src/datacenter/store.js'); export const { store } = await import('../src/store.js'); export const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
DC.addDatacenter({ id: 'dca', name: '폴란드' }); DC.addDatacenter({ id: 'dcb', name: '한국' }); DC.setVcenterDatacenter('vcA', 'dca'); DC.setVcenterDatacenter('vcK', 'dcb');

export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** ‘그 사이’ 를 시험이 여닫는다 — 작업을 시작해 두고 다른 일을 할 때는 시간(sleep · 느린 답)이 아니라 이 둘로 순서를 정한다: until 로 가짜 장비에 닿은 때를 기다리고, latch 로 답을 붙잡아 두었다가 open() 때 놓는다. */
export const until = async (f, what) => { for (let i = 0; !f(); i += 1) { assert.ok(i < 6000, `기다리다 그만둠: ${what}`); await sleep(5); } };
export const latch = () => { let open; const shut = new Promise((r) => { open = r; }); return { shut, open }; };

/* ── 가짜 SSH — 루프백 주소마다 한 대. seen = ['주소 계정/비밀번호'] · hook = 답하기 앞에서 한 번 부를 것(로그인하는 사이에 일어나는 일) · cut = 틀린 비밀번호에 거부 대신 연결을 끊는다 · links = 붙은 연결의 주소(비밀번호를 보냈든 아니든) ── */
export const H = { seen: [], links: [], ok: () => true, hook: null, cut: false }; const conns = new Set();
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const SHOW = 'switchName:\tSAN_A\nswitchType:\t109.1\nswitchState:\tOnline\nswitchDomain:\t1\nswitchWwn:\t10:00:00:05:1e:aa:bb:cc\n\nIndex Port Address Media Speed State     Proto\n==============================================\n  0   0   010000   id    N16\t  Online      FC  F-Port  50:06:0b:00:00:11:22:33\n';
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => {
  const ip = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); H.links.push(ip); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', async (x) => { if (x.method !== 'password') return x.reject(['password']); H.seen.push(`${ip} ${x.username}/${x.password}`); const f = H.hook; H.hook = null; if (f) await f(ip); return H.ok(ip, x.username, x.password) ? x.accept() : H.cut ? c._sock.destroy() : x.reject(['password']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go, _no, info) => { const s = go(); s.write(/^switchshow/.test(info.command) ? SHOW : 'ok\n'); s.exit(0); s.end(); })));
});
await new Promise((r) => { srv.listen(0, '0.0.0.0', r); }); export const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });

/** 가짜 iDRAC — good() 비밀번호만 받는다. pws = 자격을 실어 온 요청의 비밀번호 · slow = 로그인한 뒤 답을 늦추는 시간(ms) 또는 열릴 때까지 붙잡는 latch().shut · door = 비밀번호를 싣지 않은 첫 요청(방식 묻기)에 답하기 앞에서 한 번 부를 것(붙었지만 아직 보내지 않은 때). */
export async function fakeIdrac(good) {
  const h = { pws: [], slow: 0, door: null }; const C = '/redfish/v1/Chassis'; const S = '/redfish/v1/Systems';
  const s = http.createServer(async (req, res) => {
    let body = ''; for await (const d of req) body += d; const u = req.url.split('?')[0]; const J = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const basic = String(req.headers.authorization || '').replace(/^Basic /, ''); const login = req.method === 'POST' && /Sessions/.test(u); const pw = login ? JSON.parse(body || '{}').Password : basic ? Buffer.from(basic, 'base64').toString().split(':').slice(1).join(':') : '';
    if (pw) h.pws.push(pw); else if (h.door && !req.headers['x-auth-token']) { const f = h.door; h.door = null; await f(); } if (pw !== good() && req.headers['x-auth-token'] !== 'tok') return J(401, { error: { message: 'an invalid username and/or password is entered' } }); if (h.slow) await (typeof h.slow === 'number' ? sleep(h.slow) : h.slow);
    if (login) { res.writeHead(201, { 'content-type': 'application/json', 'X-Auth-Token': 'tok', Location: '/redfish/v1/SessionService/Sessions/1' }); return res.end('{}'); }
    return u === C ? J(200, { Members: [{ '@odata.id': `${C}/S1` }] }) : u === `${C}/S1/Power` ? J(200, { PowerControl: [{ PowerConsumedWatts: 312 }] }) : u === S ? J(200, { Members: [{ '@odata.id': `${S}/S1` }] }) : u === `${S}/S1` ? J(200, { Manufacturer: 'Dell Inc.', Model: 'R750', SKU: 'SYNTH01', PowerState: 'On' }) : J(404, { error: { message: 'not found' } });
  });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); test.after(() => { s.closeAllConnections?.(); s.close(); }); h.host = `http://127.0.0.1:${s.address().port}`; return h;
}

/* ── 가짜 vCenter — 게스트 로그인만. guest = ['vm-1 계정/비밀번호'] · allow(vm, 계정, 비밀번호) · door = vCenter 로그인에 답하기 앞에서 한 번(게스트 비밀번호를 보내기 전) ─────────────────────────── */
export const GW = { guest: [], allow: () => true, hook: null, door: null };
const ENV = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const MGR = (name, type, v) => `<propSet><name>${name}</name><val type="${type}" xsi:type="ManagedObjectReference">${v}</val></propSet>`;
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const GOM = ENV(`<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj>${MGR('processManager', 'GuestProcessManager', 'gProc')}${MGR('fileManager', 'GuestFileManager', 'gFile')}${MGR('authManager', 'GuestAuthManager', 'gAuth')}</returnval></RetrievePropertiesResponse>`);
const vcs = http.createServer(async (req, res) => {
  let b = ''; for await (const d of req) b += d; const send = (c, x) => { res.writeHead(c, { 'content-type': 'text/xml' }); res.end(x); };
  if (b.includes('<RetrieveServiceContent')) return send(200, SC_XML); if (b.includes('<Login ')) { const f = GW.door; GW.door = null; if (f) await f(); } if (b.includes('<Login ')) return send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>')); if (b.includes('<Logout ')) return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>'));
  if (!b.includes('InGuest')) return send(200, b.includes('GuestOperationsManager') ? GOM : ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  const user = /<username>([^<]*)<\/username>/.exec(b)?.[1]; const pw = /<password>([^<]*)<\/password>/.exec(b)?.[1] ?? ''; const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(b)?.[1]; GW.guest.push(`${vm} ${user}/${pw}`); const f = GW.hook; GW.hook = null; if (f) await f(vm);
  return GW.allow(vm, user, pw) ? send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>')) : send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
});
await new Promise((r) => { vcs.listen(0, '127.0.0.1', r); }); const VCHOST = `http://127.0.0.1:${vcs.address().port}`; test.after(() => { vcs.closeAllConnections?.(); vcs.close(); });
export const vm = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${n}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: `10.9.0.${n}`, host: `${vc}-esx1`, ...o });
/** 지금 보이는 vCenter 와 VM — [[id, status], …]. */
export const world = (list, vms = []) => {
  fs.writeFileSync(at('vcenters.json'), JSON.stringify({ vcenters: list.map(([id]) => ({ id, name: `vCenter ${id.slice(2)}`, host: VCHOST, username: 'administrator@vsphere.local', password: 'Vc#good', enabled: true, timeoutMs: 5000 })) }));
  store.snapshot = { ...store.get(), initial: undefined, source: 'live', vcenters: list.map(([id, status = 'connected']) => ({ id, name: `vCenter ${id.slice(2)}`, status })), vms, hosts: [] }; V.invalidate();
};

/* ── 대상 · 파일 · 실행 ───────────────────────────────────────── */
export const raw = (name) => BM.listBmServersRaw().find((s) => s.name === name); let n = 1;
export const mk = (name, over = {}) => { n += 1; const r = BM.saveBmServer({ name, host: `127.0.${3 + Math.floor(n / 250)}.${1 + (n % 250)}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
export const approve = (name, dc = 'dca') => { const s = raw(name); const r = BM.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
export const uses = (name) => { const a = REFS.resolveOsAuth(raw(name), { feature: 'bm-usage' }); return !a.ok ? a.code : a.password ? `${a.username}/${a.password}` : 'none'; };
export const mkSan = (name, host, o = {}) => { const r = SAN.saveDevice({ name, host, sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent: '', enabled: true, datacenterId: 'dca', ...o }); assert.ok(r.id, JSON.stringify(r)); return r.id; };
const HEAD = 'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note'; export const csv = (...lines) => Buffer.from([HEAD, ...lines].join('\n')); export const O = { shared: true, overwrite: true };
export const plan = async (buf) => { const p = await PLAN.planImport({ buf, fileName: 'a.csv', options: O, ack: [] }); assert.equal(p.ok, true, p.reason); return p; };
/** 미리보기 → 확인이 필요한 행까지 체크 → 적용. */
export const apply = async (buf, over = {}) => { const p = await plan(buf); return APPLY.applyImport({ buf, fileName: 'a.csv', options: O, ack: p.rows.filter((r) => r.verdict === 'confirm').map((r) => r.line), planSig: p.planSig, by: 'own', ...over }); };
export const own = (name, user, pw, o = {}) => `${o.corp || '폴란드'},${o.kind || 'bm-linux'},target,${name},,${o.auth || 'password'},${user},${o.domain || ''},${pw},,,${o.expires || ''},,${o.note || ''}`;
export const all = (user, pw, corp = '한국') => `${corp},bm-linux,all,,,password,${user},,${pw},,,,,`; export const group = (g, user, pw, o = {}) => `${o.corp || '폴란드'},${o.kind || 'vm-linux'},group,,${g},password,${user},,${pw},,,,,`;
export const holds = () => A.listHolds(); export const hold = () => A.listHolds()[0]; export const can = async () => (await JOB.testable()).testable;
export const run = async (o = {}) => { const s = await JOB.startTest({ by: 'own', ...o }); assert.equal(s.ok, true, s.reason); return s.finished; };
export const rowsNow = async () => { V.invalidate(); return (await V.importRows()).rows; }; export const rowOf = async (name) => (await rowsNow()).find((r) => r.name === name);
/** 저장소의 이 쓰기를 실패시키는 동안 fn. */
export const sqlFail = async (when, fn) => { const h = DB.openVaultDb(); h.db.run(`CREATE TRIGGER t_no BEFORE ${when} BEGIN SELECT RAISE(ABORT, 'no'); END`); try { return await fn(); } finally { DB.openVaultDb().db.run('DROP TRIGGER t_no'); } };
G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true }, vcK: { enabled: true } } }); const GUEST0 = fs.readFileSync(at('gpu-guest.json'));   // 처음 모양 — 시험마다 그대로 되돌린다(지우면 ‘사라진 설정’ 으로 읽혀 저장이 막힌다)
export const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
export const reset = () => {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const s of REG.loadRegistryShared()) REG.removeServer(s.id); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); for (const d of CVP.listServers()) CVP.deleteServer(d.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const h of A.listHolds() || []) A.dropHolds([h.id], { by: 'own' });
  fs.writeFileSync(at('gpu-guest.json'), GUEST0); G.gpuGuestSettingsLoadError(); VMA._resetVmAdapterForTest(); NET._resetForTest(); world([['vcA'], ['vcK']]);
  APPLY._resetImportForTest(); JOB._setImportTestForTest(null); K._resetAttemptsForTest(); V.invalidate(); Object.assign(H, { seen: [], links: [], ok: () => true, hook: null, cut: false }); Object.assign(GW, { guest: [], allow: () => true, hook: null, door: null });
};

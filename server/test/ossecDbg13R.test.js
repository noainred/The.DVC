/**
 * v3.87.x OS 보안 점검 — 디버깅 13회차 R 묶음 회귀(12회차 재설계 '포탈 전체 하나의 장부' 는 그대로 · 가장자리를 닫음 · 사용자 결정 2026-12-13 두 건).
 *
 *  M1   확인 후보는 사실(통했고 그 뒤 거부하지 않은 VM) · 계정 확인은 거부가 없던 vCenter 의 후보부터 · 거부한 vCenter 의 후보 거부만으로는 계정 전체가 아니다 ·
 *       6시간 안에 통한 vCenter 의 마지막 통함 뒤 서로 다른 VM 셋 → 그 vCenter 의 후보로 확인(통함: 일부 VM 만 다름 · 거부 · 판정 못 함: 그 vCenter 만 멈춤).
 *  M2   무른 끊김(판정 못 함)이 이어진 채 다시 판정 못 하면 수동 회복(사용자 결정 2) — 주기 다시 시도는 한 번.
 *  M3   장부 문은 이어진 끊김이 있는 동안 1 — 마당이 이어져도 끊김을 다시 여는 실행은 대상 하나씩.
 *  L1~L5 표기 · 기록 이름공간 · 본 멈춤 · 기록 자리 보기 · 장부 덜어내기.  L7 살아남은 변이(Mu4 · Mu15 · Mu2 · Mu12 · Mu22).
 *  상한 넓은 무작위 겹침(어디서도 안 통함 · 통하던 계정 뒤집힘 — 수천 회 · 물결을 넘어 붙어 있는 실행).
 *  결정 1 심층 검색 게스트 탐침 · GPU 게스트 수집도 같은 장부 · 정지 기록 · 대상 준비(심층 검색은 수동 한 번 최대 500대 — 상한 4).
 *  C10  OS 판별 응답에 문턱(threshold).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 이 시험의 가짜 vCenter 가 127.0.0.1 에 산다
const DIR = process.env.CONFIG_DIR;
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));

const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const ACCT = await import('../src/ossec/acctGate.js');
const GOPS = await import('../src/gpu/guestops.js');
const DEEP = await import('../src/search/deepSearch.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const { store } = await import('../src/store.js');
const GS = await import('../src/security/guestScanScheduler.js');
const OSS = await import('../src/inventory/osScanner.js');
const { guestAuthLines } = await import('../../web/src/views/authSkipText.js');
const GPU = await import('../src/gpu/poller.js');
const { stripComments } = await import('./_stripComments.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

/* 두 도구의 실제 경로용 가짜 vCenter(SOAP) — 시험을 선언하기 **전에** 띄운다(11회차 교훈: 파일 중간의 최상위 await 동안 앞서 선언한 시험이 돈다) */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
/** 가짜 vCenter — VM(moref)마다 bad(거부) · tools(도구 꺼짐) · xfer(올리기 전송 실패 — 계정 수락 뒤) · slow(호출마다 ms). 게스트 호출을 사용자 · VM 마다 센다. */
const sv = { bad: new Set(), tools: new Set(), xfer: new Set(), slow: new Map(), rejByUser: {}, startByVm: {}, validateByUser: {}, valVms: [], valUnknown: false, vmCalls: {}, calls: 0, logins: 0, upIn: 0, upMax: 0, inByVm: new Map(), maxDistinct: 0 };
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 빠른 양보 — 루프를 k 번 돌려 차례만 섞는다(무작위 겹침 시험 수천 회를 짧게 — 판정은 가짜 시계라 실제 시간과 무관). */
const turns = (k) => new Promise((r) => { let n = Math.max(1, k | 0); const step = () => (n-- > 0 ? setImmediate(step) : r()); step(); });
/**
 * 게스트 명령의 상태를 묻는 간격(1초 — gpu/guestops.js runGuestScript)만 이 시험 동안 줄인다. 판정은 가짜 시계와 호출 수라 이 간격과 무관하다.
 * 이 파일은 시한(npm test — 파일당 120초)에 가깝다: 시험 하나를 더하자 CI 에서 넘었다. 게스트 조사를 여러 번 돌리는 시험에는 이것을 쓴다(호출의 빠르기를 재는 M3 은 두지 않는다).
 */
const fastPoll = (t) => { const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 1000 ? 50 : ms, ...a); t.after(() => { globalThis.setTimeout = real; }); };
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
    if (sv.bad.has(vm)) return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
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
      if (sv.bad.has(vm)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.')); }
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
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

const T = 60_000;
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
const lcg = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
/** 기준 시각 — 실제 시각을 정시 경계로 떨어뜨려 고정(루트 CLAUDE.md 시험 규칙). */
const BASE = Math.floor(Date.now() / 3_600_000) * 3_600_000;
/** 기록 하나를 남기는 가짜 가드(실제 가드의 보기 규칙: 같은 지문일 때만 보인다). clock 은 기록 시각. */
function memGuard(clock = () => Date.now()) {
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
/** 대상 하나 — 세 도구의 호출 차례 그대로. ok(vc, vm) 면 통함 · 아니면 거부. cnt — 세기(거부 · 안에 있는 수 · 첫 거부 순간 안에 있던 수). */
async function target(run, vc, vm, cr, ok, cnt = {}, { manual = false, hold = 1 } = {}) {
  if (!manual) run.periodic(vc, cr); else run.manualProbation(vc, cr);
  const g = run.gateOf(cr);
  const rel = await run.acquire(g, vc);
  // 13회차: '안에 있던 대상' 은 자리를 얻은 대상(문 · 줄을 지난 대상 — 시작 전 차례가 남은 것 포함)으로 센다
  cnt.adm = (cnt.adm || 0) + 1; cnt.admVc = cnt.admVc || {}; cnt.admVc[vc] = (cnt.admVc[vc] || 0) + 1;
  try {
    if (!manual && run.periodic(vc, cr).skip) return 'skip';
    if (run.blockedWhy(g, vc, cr)) return 'skip';
    // 주기 실행은 VM 단위 정지(그 VM · 그 계정이 거부한 적 있음)를 건너뛴다 — 세 도구의 일꾼 규칙(vmStopOf) 그대로 · 수동은 시도한다
    if (!manual && cnt.vmStops?.has(`${cr.password}|${vm}`)) return 'skip';
    const gen0 = run.begin(g, vc, cr);
    cnt.in = (cnt.in || 0) + 1; cnt.maxIn = Math.max(cnt.maxIn || 0, cnt.in);
    cnt.inVc = cnt.inVc || {}; cnt.inVc[vc] = (cnt.inVc[vc] || 0) + 1;
    try {
      await (cnt.fast ? turns(hold) : sleep(hold));
      const good = typeof ok === 'function' ? ok(vc, vm) : ok;
      if (!good) {
        cnt.rej = (cnt.rej || 0) + 1; cnt.byVc = cnt.byVc || {}; cnt.byVc[vc] = (cnt.byVc[vc] || 0) + 1;
        (cnt.vmStops = cnt.vmStops || new Set()).add(`${cr.password}|${vm}`);
        if (cnt.firstRejIn?.[vc] == null) { cnt.firstRejIn = cnt.firstRejIn || {}; cnt.firstRejIn[vc] = cnt.admVc[vc]; }
        if (cnt.firstAdm == null) cnt.firstAdm = cnt.adm;
        (cnt.times = cnt.times || []).push(cnt.clock ? cnt.clock() : 0);
        throw authE();
      }
      run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm });   // 13회차: 통함에 VM id(후보는 사실 — 거부한 VM 을 뺀다)
      return 'ok';
    } catch (e) { if (e?.guestAuth) { await run.reject(g, vc, e.message, vm); return 'rej'; } throw e; }
    finally { cnt.in -= 1; cnt.inVc[vc] -= 1; await run.end(g, vc); }
  } finally { cnt.adm -= 1; cnt.admVc[vc] -= 1; rel(); }
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } })); }
const MGR = { processManager: 'pm', fileManager: 'fm', authManager: 'am' };
class FakeVc {
  constructor(vc) { this.vc = vc; this.alive = false; this.held = new Set(); }
  async login() { this.alive = true; }
  async retrieveObjectProps() { return [{ props: { ...MGR } }]; }
  holdLogout(p) { const h = Promise.resolve(p).then(() => {}, () => {}); this.held.add(h); h.then(() => this.held.delete(h)); return p; }
  async logout() { await Promise.allSettled([...this.held]); this.alive = false; }
}
FakeVc.prototype.sc = { guestOperationsManager: 'gom' };
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1] || /\$N = '([0-9a-f]{16})'/.exec(text)?.[1];
let iuSeq = 120000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const vmOf = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const setCfg = async ({ conc = 4, enabled = false } = {}) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled, schedule: c.schedule, concurrency: conc, targetTimeoutSec: 60 } }); };
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
function harness({ vms, gset, guest }) {
  const vcIds = [...new Set(vms.map((v) => v.vcenterId))];
  const VCS = vcIds.map((id) => ({ id, host: 'x', name: id }));
  const st = { calls: 0, rej: 0, ok: 0 };
  const deps = {
    isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, random: () => 0.999999, VimSoapClient: FakeVc,
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: gset }),
    async validateGuestCreds() { return true; },
    async runGuestScript(c, m, cr, text) {
      st.calls += 1;
      const nm = String(m).split(':').pop();
      try { await guest(nm, cr); } catch (e) { if (e?.guestAuth) st.rej += 1; throw e; }
      st.ok += 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  };
  return { st, deps, reset: () => { st.calls = 0; st.rej = 0; st.ok = 0; } };
}

/* ══════════════════ 두 도구 — 실제 경로(가짜 vCenter SOAP) ══════════════════ */
const svReset = () => { sv.bad.clear(); sv.tools.clear(); sv.xfer.clear(); sv.slow.clear(); sv.rejByUser = {}; sv.startByVm = {}; sv.validateByUser = {}; sv.valVms = []; sv.valUnknown = false; sv.vmCalls = {}; sv.calls = 0; sv.upMax = 0; sv.maxDistinct = 0; };
/** 등록부 · 게스트 계정 · 스냅샷을 한 번에(이 시험의 vCenter 들). */
function world({ vcs, vms, gset }) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ vcenters: gset }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'ok' })), vms, hosts: [] };
}
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(3, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: 'h1', ...o });
const fresh = () => { gpuAuthGuard._resetForTest(); GS.guestScanAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest(); svReset(); for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id); };
const gsAt = async (min, fn) => { GS._setAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { GS._setAcctClockForTest(null); } };
const kindAt = (vc, cr) => ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, cr)));
const osScanCfg = (scope, o = {}) => { fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope, maxVms: 100, concurrency: 4, rescanDays: 0, ...o })); OSS._resetOsScanSettingsCacheForTest(); };
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: ${ms}ms 안에 끝나지 않음(교착 의심)`)), ms))]);
/** 30분 창 안 최대 거부 수. */
const win30 = (times) => { const s = [...times].sort((a, b) => a - b); let m = 0; for (let i = 0, j = 0; i < s.length; i++) { while (s[i] - s[j] >= 30 * T) j++; m = Math.max(m, i - j + 1); } return m; };
const kinds = (G) => [...G.book].map(([id, x]) => [id, ACCT.acctStopKind(x), ACCT.isRetrySpent(x)]);
const mkRun = (G, o = {}) => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, ...o });

/* ══════════════════ R13-M1 — 확인 후보는 사실 · 거부가 없던 vCenter 먼저 ══════════════════ */
test('M1 ① 후보는 사실 — 통했고 그 뒤 거부하지 않은 VM 만: 거부한 VM 은 후보에서 빠지고 다시 통하면 돌아온다 · 같은 VM 은 한 줄', () => {
  const b = ACCT.createAcctBook({ concurrency: 4 });
  const g = b.of('fact');
  for (const m of ['x1', 'x2', 'x3']) { const s = b.begin(g, 'X', {}); b.succeed(g, 'X', s, { vcId: 'X', moref: `m-${m}`, creds: {}, vmId: m }); b.end(g, 'X'); }
  assert.deepEqual(b.candidates(g, 'X', () => true, Date.now(), { all: true }).map((x) => x.vmId), ['x3', 'x2', 'x1']);
  b.begin(g, 'X', {}); b.reject(g, 'X', 'r', 'x3'); b.end(g, 'X');
  assert.deepEqual(b.candidates(g, 'X', () => true, Date.now(), { all: true }).map((x) => x.vmId), ['x2', 'x1'], '지금 거부한 VM 은 후보가 아니다(R13-M1 — 예전에는 그 VM 자신으로 확인했다)');
  const s = b.begin(g, 'X', {}); b.succeed(g, 'X', s, { vcId: 'X', moref: 'm-x3', creds: {}, vmId: 'x3' }); b.end(g, 'X');
  assert.deepEqual(b.candidates(g, 'X', () => true, Date.now(), { all: true }).map((x) => x.vmId), ['x3', 'x2', 'x1'], '다시 통하면 다시 후보 · 같은 VM 은 한 줄');
  // 확인 호출이 거부한 후보도 뺀다
  b.validated(g, b.candidates(g, 'X')[0], 'rejected');
  assert.deepEqual(b.vcCandidates(g, 'X').map((x) => x.vmId), ['x2', 'x1']);
});

test('M1 ② 확인은 거부가 없던 vCenter 의 후보부터 — 반증 selfconfirm_core(이 대상만 다시 세 번) · selfconfirm_group(작업 무리의 암호만 바뀜): 계정을 끊지 않음 · 바뀐 vCenter 만 멈춤', async () => {
  // ① 방금 통했던 X-7 의 암호가 바뀐 뒤 '이 대상만 다시' 세 번 — 확인은 Y 의 후보로(통함) · 끊김 없음 · 기록 없음
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const cr = { username: 'root', password: 'shared' };
  const bad = new Set(); const validated = [];
  const mk = (manual) => mkRun(G, { now: () => now, manual, regIds: ['X', 'Y'], sessionOf: () => ({}), validate: async (s, moref) => { validated.push(moref); if (bad.has(moref)) throw authE(); return true; } });
  const ok = (vc, vm) => !bad.has(vm);
  let r = mk(false); for (const vc of ['X', 'Y']) for (let i = 0; i < 30; i++) await target(r, vc, `${vc}-${i}`, cr, ok); r.close();
  now += 10 * T; r = mk(true); await target(r, 'X', 'X-7', cr, ok, {}, { manual: true }); r.close();
  bad.add('X-7');
  const res = [];
  for (let k = 0; k < 3; k++) { now += 2 * T; r = mk(true); res.push(await target(r, 'X', 'X-7', cr, ok, {}, { manual: true })); r.close(); }
  assert.deepEqual(res, ['rej', 'rej', 'rej']);
  assert.deepEqual(validated, ['Y-29'], `확인은 거부가 없던 Y 의 후보로(반증: 지금 거부하는 X-7 자신) — ${validated}`);
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '계정 끊김 없음');
  assert.deepEqual(kinds(G), [], '기록 없음(반증: X · Y 모두 account)');
  now += 40 * T; const c2 = { vmStops: new Set(['shared|X-7']) }; const out = {};
  r = mk(false); for (const vc of ['X', 'Y']) for (let i = 0; i < 30; i++) { const o = await target(r, vc, `${vc}-${i}`, cr, ok, c2); out[o] = (out[o] || 0) + 1; } r.close();
  assert.deepEqual(out, { ok: 59, skip: 1 }, '40분 뒤 주기 회차 — 정상 59대 · X-7 만 VM 단위 정지(반증: 60대 모두 건너뜀)');
  // ② 작업 무리(X-0~4)의 암호만 바뀜 — 확인은 Y(통함) · X 의 후보 확인은 거부 → X 만 멈춤 · 계정은 그대로
  ACCT._resetAcctMemoryForTest(); now = BASE;
  const G2 = memGuard(() => now); const bad2 = new Set(); const val2 = [];
  const mk2 = () => mkRun(G2, { now: () => now, regIds: ['X', 'Y', 'Z'], sessionOf: () => ({}), validate: async (s, moref) => { val2.push(moref); if (bad2.has(moref)) throw authE(); return true; } });
  const ok2 = (vc, vm) => !bad2.has(vm); const cnt = {};
  r = mk2(); for (const vc of ['X', 'Y', 'Z']) for (let i = 0; i < 40; i++) await target(r, vc, `${vc}-${i}`, cr, ok2, cnt); r.close();
  for (const h of [1, 2]) { now += 60 * T; r = mk2(); for (let i = 0; i < 5; i++) await target(r, 'X', `X-${i}`, cr, ok2, cnt); r.close(); }
  for (let i = 0; i < 5; i++) bad2.add(`X-${i}`);
  now += 60 * T; r = mk2(); const job = []; for (let i = 0; i < 5; i++) job.push(await target(r, 'X', `X-${i}`, cr, ok2, cnt)); r.close();
  assert.deepEqual(job, ['rej', 'rej', 'rej', 'skip', 'skip']);
  assert.equal(val2[0].startsWith('Y-') || val2[0].startsWith('Z-'), true, `계정 확인은 다른 vCenter 의 후보 먼저 — ${val2}`);
  assert.deepEqual(val2.slice(1), ['X-4'], 'X 의 확인은 거부하지 않은 X 후보(X-4 — 바뀜)로 → X 만 멈춤');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '계정 끊김 없음(반증: confirmed — 세 도구의 주기 실행이 모든 vCenter 에서 멈춤)');
  assert.deepEqual(kinds(G2), [['acct|X|root', 'vc-only', false]]);
  now += 21 * 60 * T; const out2 = {};
  r = mk2(); for (const vc of ['X', 'Y', 'Z']) for (let i = 0; i < 40; i++) { const o = await target(r, vc, `${vc}-${i}`, cr, ok2, cnt); out2[o] = (out2[o] || 0) + 1; } r.close();
  assert.deepEqual(out2, { skip: 3, rej: 2, ok: 115 }, `다음 날 주기 — X 다시 시도(줄) · X-0~2 는 VM 정지 · X-3 · X-4 거부 뒤 X-5 통함 · Y · Z 정상(반증: 120대 모두 건너뜀) — ${JSON.stringify(out2)}`);
  assert.deepEqual(kinds(G2), [], 'X 에서 통해 근거 없음 기록이 지워짐');
});

test('M1 ③ 계정 전체를 끊는 근거 — 거부가 없던 vCenter 의 후보가 거부 · 서로 다른 vCenter 둘의 후보가 거부 · 계정의 후보가 거부한 vCenter 에만 있음(비교할 곳 없음 — 법인마다 계정이 다른 구성)', async () => {
  const cr = { username: 'svcM13', password: 'p' };
  // ⓐ 계정이 X 에서만 쓰임 — X 의 암호가 통째로 바뀜: X 후보가 거부 → 계정 전체(예전과 같다 — 약하게 하지 않음)
  //   16회차(반증 R14-L1): 비교할 다른 vCenter 가 없으면 같은 vCenter 의 다음 후보를 한 번 더 본다(맨 앞 후보 하나만 바뀐 경우의 거짓 끊김) — 확인 호출 1 → 2(상한 표 '확인 ≤ 2' 안)
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now); let checks = 0; let flipped = false;
  const mk = () => mkRun(G, { now: () => now, sessionOf: () => ({}), validate: async () => { checks += 1; if (flipped) throw authE(); return true; } });
  let r = mk(); for (let i = 0; i < 6; i++) await target(r, 'X', `X-${i}`, cr, true); r.close();
  flipped = true; now += 60 * T;
  const c = {}; r = mk(); for (let i = 6; i < 16; i++) await target(r, 'X', `X-${i}`, cr, false, c); r.close();
  assert.equal(c.rej, 3); assert.equal(checks, 2, '같은 vCenter 의 다음 후보까지(둘 다 거부)');
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'confirmed', '그 계정의 후보가 X 에만 있음 — 확인 거부(둘)로 계정 전체');
  // ⓑ 계정이 X · Y 에서 통함 — 어디서나 바뀜: 거부가 X 에서만 났어도 Y(거부 없던 곳)의 후보가 거부 → 계정 전체 · 확인 1
  ACCT._resetAcctMemoryForTest(); now = BASE; checks = 0; flipped = false;
  const G2 = memGuard(() => now); const val = [];
  const mk2 = () => mkRun(G2, { now: () => now, sessionOf: () => ({}), validate: async (s, m) => { checks += 1; val.push(m); if (flipped) throw authE(); return true; } });
  r = mk2(); for (const vc of ['X', 'Y']) for (let i = 0; i < 4; i++) await target(r, vc, `${vc}-${i}`, cr, true); r.close();
  flipped = true; now += 60 * T;
  const c2 = {}; r = mk2(); for (let i = 10; i < 20; i++) await target(r, 'X', `X-${i}`, cr, false, c2); r.close();
  assert.equal(c2.rej, 3); assert.deepEqual(val, ['Y-3'], '확인은 거부 없던 Y 의 후보로 하나');
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'confirmed');
  // ⓒ 거부가 X · Y 모두에서 남(둘 다 dirty) — X 후보 거부만으로는 끊지 않고 Y 후보까지 · 둘 다 거부 → 계정 전체(확인 2)
  ACCT._resetAcctMemoryForTest(); now = BASE; checks = 0; flipped = false;
  const G3 = memGuard(() => now); const val3 = [];
  const mk3 = () => mkRun(G3, { now: () => now, sessionOf: () => ({}), validate: async (s, m) => { checks += 1; val3.push(m); if (flipped) throw authE(); return true; } });
  r = mk3(); for (const vc of ['X', 'Y']) for (let i = 0; i < 4; i++) await target(r, vc, `${vc}-${i}`, cr, true); r.close();
  flipped = true; now += 60 * T;
  r = mk3(); for (const [vc, vm] of [['X', 'X-a'], ['Y', 'Y-a'], ['X', 'X-b']]) await target(r, vc, vm, cr, false); r.close();
  assert.equal(val3.length, 2, `서로 다른 vCenter 둘의 후보 — ${val3}`);
  assert.notEqual(val3[0][0], val3[1][0]);
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'confirmed');
});

test('M1 ④ vCenter 확인 — 6시간 안에 통한 vCenter 의 일부 VM 만 다르면 그 vCenter 의 후보가 통해 멈추지 않음(무작위 400 · 0) · 판정 못 하면 그 vCenter 만 멈춤(계정은 그대로)', async () => {
  const cr = { username: 'svcScat', password: 'p' };
  let stops = 0; let cuts = 0;
  for (let seed = 1; seed <= 400; seed++) {
    ACCT._resetAcctMemoryForTest();
    const g = memGuard(); const rnd = lcg(seed * 13);
    const w = mkRun(g, { sessionOf: () => ({}) });
    for (let i = 0; i < 4; i++) await target(w, 'X', `X-ok${i}`, cr, true); await target(w, 'A', 'A-0', cr, true); w.close();
    const list = ACCT.shuffleTargets(Array.from({ length: 30 }, (_, i) => i), rnd);
    const b2 = mkRun(g, { sessionOf: () => ({}) });
    let i = 0; await Promise.all(Array.from({ length: 4 }, async () => { while (i < list.length) { const n = list[i++]; await target(b2, 'X', `X-v${n}`, cr, n >= 6, { fast: true }, { hold: 1 + (n % 3) }); } }));
    b2.close();
    if (ACCT.acctStopKind(g.book.get('acct|X|svcScat')) === 'vc-only') stops += 1;
    if (ACCT._ledgerOfForTest(cr)?.cut) cuts += 1;
  }
  assert.equal(stops, 0, `통한 지 6시간 안 · 후보가 통하는 vCenter — 거짓 멈춤 ${stops}/400`);
  assert.equal(cuts, 0);
  // 판정 못 함(세션 없음) — 그 vCenter 의 마지막 통함 뒤 서로 다른 VM 셋이면 그 vCenter 만(보수 쪽) · 계정은 끊지 않음(A 에서 통함 · 거부 없던 A 후보도 판정 못 함 → unconfirmed 는 X 셋째에서 계정 셈 3 일 때만)
  ACCT._resetAcctMemoryForTest();
  const g2 = memGuard();
  const w2 = mkRun(g2); await target(w2, 'X', 'X-ok', cr, true); w2.close();
  const r2 = mkRun(g2); const okA = await target(r2, 'A', 'A-1', cr, true);
  for (const vm of ['X-1', 'X-2']) await target(r2, 'X', vm, cr, false);
  await target(r2, 'A', 'A-2', cr, true);   // 깨끗한 통함 — 계정 셈은 처음부터(X 의 셈은 그 vCenter 의 마지막 통함 뒤라 그대로)
  await target(r2, 'X', 'X-3', cr, false);
  r2.close();
  assert.equal(okA, 'ok');
  assert.equal(ACCT.acctStopKind(g2.book.get('acct|X|svcScat')), 'vc-only', '판정 못 함 — 그 vCenter 만');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '계정은 그대로');
});

test('M1 ⑥ vCenter 셈은 그 vCenter 의 마지막 통함 뒤 — 그 vCenter 에서 통하면 · 그 vCenter 후보 확인이 통하면 처음부터(다음 거부 하나로 다시 확인하지 않음 · 변이 K13 · K14) · 후보 없는 vCenter 는 확인 없이 바로 멈춤', async () => {
  const cr = { username: 'svcV6', password: 'p' };
  // ⓐ 그 vCenter 에서 통하면 셈이 지워진다 — 거부 둘 · 통함 · 거부 하나: 확인 0
  ACCT._resetAcctMemoryForTest();
  let checks = 0;
  const G = memGuard();
  const mk = () => mkRun(G, { sessionOf: () => ({}), validate: async () => { checks += 1; return true; } });
  let r = mk(); await target(r, 'X', 'X-ok', cr, true); await target(r, 'A', 'A-ok', cr, true); r.close();
  r = mk();
  await target(r, 'X', 'X-1', cr, false); await target(r, 'X', 'X-2', cr, false);
  await target(r, 'A', 'A-2', cr, true);    // 계정 셈은 처음부터(깨끗한 통함) — X 의 셈은 그대로
  await target(r, 'X', 'X-3', cr, true);    // X 에서 통함 — X 의 셈을 지운다
  await target(r, 'X', 'X-4', cr, false);
  assert.equal(checks, 0, `X 에서 통한 뒤 거부 하나 — 확인 없음(변이 K13: X 셈 3 으로 확인) — ${checks}`);
  r.close();
  // ⓑ 그 vCenter 후보 확인이 통하면 셈이 지워진다 — 거부 셋(확인 1 · 통함) · 거부 하나 더: 확인 그대로 1
  ACCT._resetAcctMemoryForTest(); checks = 0;
  const G2 = memGuard();
  const mk2 = () => mkRun(G2, { sessionOf: () => ({}), validate: async () => { checks += 1; return true; } });
  r = mk2(); await target(r, 'X', 'X-ok', cr, true); r.close();
  r = mk2();
  for (const vm of ['X-1', 'X-2', 'X-3']) await target(r, 'X', vm, cr, false);
  assert.equal(checks, 1, 'X 셋째 — 그 vCenter 후보(X-ok)로 확인(계정 확인과 하나로)');
  await target(r, 'X', 'X-4', cr, false);
  assert.equal(checks, 1, `확인이 통한 뒤 거부 하나 — 다시 확인하지 않음(변이 K14: 2) — ${checks}`);
  assert.equal(G2.book.has('acct|X|svcV6'), false);
  r.close();
  // ⓒ 후보 없는 vCenter(통한 적 없음 · 계정은 A 에서 통함) — 확인 호출 없이 바로 멈춤(계정 확인은 A 후보로 하나)
  ACCT._resetAcctMemoryForTest(); checks = 0;
  const G3 = memGuard(); const seen = [];
  const mk3 = () => mkRun(G3, { sessionOf: () => ({}), validate: async (s, m) => { checks += 1; seen.push(m); return true; } });
  r = mk3(); await target(r, 'A', 'A-ok', cr, true); r.close();
  r = mk3(); const out = []; for (const vm of ['Y-1', 'Y-2', 'Y-3', 'Y-4']) out.push(await target(r, 'Y', vm, cr, false)); r.close();
  assert.deepEqual(out, ['rej', 'rej', 'rej', 'skip']);
  assert.equal(ACCT.acctStopKind(G3.book.get('acct|Y|svcV6')), 'vc-only');
  assert.deepEqual(seen, ['A-ok'], 'Y 의 후보 확인 호출은 없음(후보 없음) · 계정 확인은 A 로');
});

test('M1 ⑦ 그 vCenter 후보 확인이 통하면 계정 셈도 처음부터(확인 통함과 같이 — 다른 vCenter 의 거부 둘로 계정 확인을 다시 보내지 않음 · 변이 K32)', async () => {
  ACCT._resetAcctMemoryForTest();
  let checks = 0;
  const G = memGuard(); const cr = { username: 'svcV7', password: 'p' };
  const mk = () => mkRun(G, { sessionOf: () => ({}), validate: async () => { checks += 1; return true; } });
  let r = mk(); await target(r, 'X', 'X-ok', cr, true); await target(r, 'A', 'A-ok', cr, true); r.close();
  r = mk();
  // X 거부 셋 사이사이 A 의 깨끗한 통함 — 계정 셈은 1 에 머물고 X 의 셈만 3(그 vCenter 확인만)
  await target(r, 'X', 'X-1', cr, false); await target(r, 'A', 'A-1', cr, true);
  await target(r, 'X', 'X-2', cr, false); await target(r, 'A', 'A-2', cr, true);
  await target(r, 'X', 'X-3', cr, false);
  assert.equal(checks, 1, 'X 의 후보 확인 하나(통함)');
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 0, '그 vCenter 후보가 통함 — 계정 셈도 처음부터');
  for (const vm of ['Z-1', 'Z-2']) await target(r, 'Z', vm, cr, false);
  assert.equal(checks, 1, `다른 vCenter 거부 둘 — 계정 셈 2 라 확인 없음(변이 K32: 셈 3 으로 확인) — ${checks}`);
  r.close();
});

test('M1 ⑤ 무작위 — 통하던 vCenter 하나가 통째로 바뀌고 다른 vCenter 는 정상(겹친 도구 · 동시 수 · 주기 · 수동): 계정은 끊기지 않고 정상 vCenter 는 건너뛰지 않음 · 바뀐 vCenter 의 거부 ≤ max(3, 첫 거부 순간 그곳 안) · 확인 거부 ≤ 1 · 400회', { timeout: 300_000 }, async (t) => {
  let worst = 0;
  for (let seed = 1; seed <= 400; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 7177);
    let now = BASE; const G = memGuard(() => now);
    const cr = { username: 'svcFX', password: 'pw' };
    let xBad = false; let valRej = 0;
    const validate = async (s, m) => { if (xBad && String(m).startsWith('X-')) { valRej += 1; throw authE(); } return true; };
    const ok = (vc) => !(xBad && vc === 'X');
    const wave = async (manual) => {
      const cnt = { fast: true };
      await Promise.all(Array.from({ length: 1 + Math.floor(rnd() * 3) }, async () => {
        const vcs = ['A', 'B', 'X'];
        const run = mkRun(G, { concurrency: 1 + Math.floor(rnd() * 8), now: () => now, manual, sessionOf: () => ({}), validate, regIds: vcs });
        try { await pool(vcs, 1 + Math.floor(rnd() * 3), (vc) => pool(Array.from({ length: 10 }, (_, i) => `${vc}-${Math.floor(rnd() * 1e6)}-${i}`), 1 + Math.floor(rnd() * 8), (vm) => target(run, vc, vm, cr, ok, cnt, { manual, hold: 1 + Math.floor(rnd() * 4) }))); }
        finally { run.close(); }
      }));
      return cnt;
    };
    await wave(false);
    xBad = true; now += (1 + Math.floor(rnd() * 120)) * T;
    const c = await withTimeout(wave(rnd() < 0.3), 30_000, `seed ${seed}`);
    const x = c.byVc?.X || 0;
    assert.equal(ACCT._ledgerOfForTest(cr)?.cut || null, null, `seed ${seed}: 계정이 끊김(${ACCT._ledgerOfForTest(cr)?.cut?.kind}) — 바뀐 것은 X 뿐`);
    assert.equal(c.byVc?.A || 0, 0); assert.equal(c.byVc?.B || 0, 0);
    assert.ok(x <= Math.max(ACCT.ACCT_THRESHOLD, c.firstRejIn?.X || 0), `seed ${seed}: X 거부 ${x} ≤ max(3, 첫 거부 순간 X 안 ${c.firstRejIn?.X})`);
    assert.ok(valRej <= 1, `seed ${seed}: 확인 거부 ${valRej}`);
    worst = Math.max(worst, x);
  }
  t.diagnostic(`X 거부 최악 ${worst}`);
});

/* ══════════════════ R13-M2 — 판정 못 함도 주기 다시 시도는 한 번 ══════════════════ */
test('M2 — 통하던 계정이 어디서도 거부 · 확인을 판정하지 못함(세션은 있으나 판정 못 함): 31분 간격 주기 30번의 합 4(3 + 한 번 다시) · 그 뒤 0 · 기록에 표지 · 수동은 누를 때마다 1(반증: vCenter 하나면 31분마다 1 · 합 15)', async () => {
  for (const nVc of [1, 2]) for (const tools of [1, 3]) {
    ACCT._resetAcctMemoryForTest();
    let now = BASE; const G = memGuard(() => now); const cr = { username: `svcU${nVc}${tools}`, password: 'pw' };
    let checks = 0;
    const vcs = nVc === 1 ? ['X'] : ['X', 'Y'];
    const mk = (manual = false) => mkRun(G, { now: () => now, regIds: vcs, manual, sessionOf: () => ({}), validate: async () => { checks += 1; throw new Error('GuestOperationsUnavailable'); } });
    const cnt = { rej: 0 };
    let r = mk(); for (const vc of vcs) for (let i = 0; i < 20; i++) await target(r, vc, `${vc}-${i}`, cr, true, cnt); r.close();
    const per = [];
    for (let w = 0; w < 30; w++) {
      now += 31 * T; const b = cnt.rej;
      for (let k = 0; k < tools; k++) { r = mk(); for (const vc of vcs) for (let i = 0; i < 20; i++) await target(r, vc, `${vc}-${(w * 3 + k) * 20 + i + 100}`, cr, false, cnt); r.close(); }
      per.push(cnt.rej - b);
    }
    assert.equal(cnt.rej, 4, `vCenter ${nVc} · 도구 ${tools}: 번마다 ${per.join(',')}`);
    assert.deepEqual(per.slice(0, 2), [3, 1]);
    const L = ACCT._ledgerOfForTest(cr);
    assert.equal(L.cut.hard, true, '다시 판정 못 함 — 수동 회복(굳은 끊김)');
    for (const vc of vcs) assert.equal(ACCT.isRetrySpent(G.book.get(`acct|${vc}|${cr.username}`)), true, `${vc}: '다시 시도해도 거부' 표지(6시간 안에 통한 vCenter 에도 — 반증: 기록 없음)`);
    assert.ok(checks <= 4 * ACCT.CONFIRM_TRIES, `확인 호출 ${checks}`);
    now += 31 * T; const m = mk(true); const mc = { rej: 0 };
    for (const vc of vcs) for (let i = 0; i < 5; i++) await target(m, vc, `${vc}-m${i}`, cr, false, mc, { manual: true });
    m.close();
    assert.equal(mc.rej, 1, '수동 — 한 번 시도해 거부면 다시 끊음');
  }
});

/* ══════════════════ R13-M3 — 끊김을 다시 여는 실행은 하나씩 ══════════════════ */
test('M3 — 마당이 이어지는 동안(앞 실행이 붙어 있고 문이 열린 적 있음) 식힘 뒤 끊김을 다시 여는 실행(굳은 뒤 수동 · 무른 뒤 주기 · 동시 8 · 16대): 거부 1(반증: 8) · 마당이 끝난 뒤도 1', async () => {
  for (const sc of [{ name: '굳은 끊김 뒤 수동', unknown: false, manual: true }, { name: '무른 끊김 뒤 주기', unknown: true, manual: false }]) for (const overlap of [true, false]) {
    ACCT._resetAcctMemoryForTest();
    let now = BASE; const G = memGuard(() => now); const cr = { username: 'svcRW', password: 'pw' };
    let flipped = false;
    const mk = (manual) => mkRun(G, { concurrency: 8, now: () => now, regIds: ['a', 'b'], manual, sessionOf: () => ({}), validate: async () => { if (sc.unknown) throw new Error('tools'); if (flipped) throw authE(); return true; } });
    const long = mk(false); const c0 = {};
    for (let i = 0; i < 4; i++) await target(long, 'a', `a-${i}`, cr, true, c0);
    flipped = true;
    for (let i = 4; i < 10; i++) await target(long, 'a', `a-${i}`, cr, false, c0);
    assert.equal(c0.rej, 3);
    assert.equal(ACCT._ledgerOfForTest(cr).cut.kind, sc.unknown ? 'unconfirmed' : 'confirmed');
    if (!overlap) long.close();
    now += 31 * T;
    const next = mk(sc.manual); const c1 = { fast: true };
    await pool(Array.from({ length: 16 }, (_, i) => `b-${i}`), 8, (vm) => target(next, 'b', vm, cr, false, c1, { manual: sc.manual, hold: 2 }));
    next.close(); if (overlap) long.close();
    assert.equal(c1.rej || 0, 1, `${sc.name} · ${overlap ? '겹침' : '마당 끝'}: 다시 연 실행의 거부 ${c1.rej}`);
  }
});

test('M3 ② — 끊길 때 안에 있던 다른 vCenter 의 대상이 통한 채 끝나 cap(거부 뒤 늘리지 않는 수)이 높게 남아도, 식힘 뒤 다시 여는 수동 실행은 하나씩(이어진 끊김이 장부 문을 1 로 — 변이 K1)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now); const cr = { username: 'svcRW2', password: 'pw' };
  let flipped = false;
  const mk = (manual) => mkRun(G, { concurrency: 8, now: () => now, regIds: ['a', 'b', 'c'], manual, sessionOf: () => ({}), validate: async () => { if (flipped) throw authE(); return true; } });
  const long = mk(false); const c0 = {};
  for (let i = 0; i < 4; i++) await target(long, 'a', `a-${i}`, cr, true, c0);
  for (let i = 0; i < 2; i++) await target(long, 'c', `c-${i}`, cr, true, c0);
  flipped = true;
  // a 의 셋은 빨리 거부 · c 의 다섯은 늦게 통함(거부 앞에 시작 — 깨끗한 통함이 아님) → 끊김(확인해도 거부) 때 cap 이 높게 남는다
  const okC = (vc) => vc === 'c';
  await Promise.all([
    ...[0, 1, 2].map((i) => target(long, 'a', `a-x${i}`, cr, okC, c0, { hold: 2 })),
    ...[0, 1, 2, 3, 4].map((i) => target(long, 'c', `c-x${i}`, cr, okC, c0, { hold: 40 })),
  ]);
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.cut?.kind, 'confirmed');
  assert.ok(L.cap >= 2, `시험 전제 — cap 이 높게 남음(${L.cap})`);
  now += 31 * T;
  const next = mk(true); const c1 = { fast: true };
  await pool(Array.from({ length: 16 }, (_, i) => `b-${i}`), 8, (vm) => target(next, 'b', vm, cr, false, c1, { manual: true, hold: 2 }));
  next.close(); long.close();
  assert.equal(c1.rej || 0, 1, `다시 연 수동 실행의 거부 ${c1.rej}(변이 K1: cap 만큼)`);
});

test('확인 고리 — 계정 확인이 통해도 뒤에 vCenter 확인이 남았으면 그동안 장부 문을 열지 않는다(hold · 변이 K25) · 관리자 해제 뒤 문은 첫 깨끗한 통함 전 1(변이 K28)', async () => {
  // ⓐ hold — X(통했던 vCenter)의 후보 확인이 느린 동안 Y 의 대상이 들어오지 않는다
  ACCT._resetAcctMemoryForTest();
  const G = memGuard(); const cr = { username: 'svcHold', password: 'pw' };
  let checking = false; let enteredDuring = 0;
  const validate = async (s, m) => { if (String(m).startsWith('X')) { checking = true; await sleep(80); checking = false; throw authE(); } return true; };
  const w = mkRun(G, { sessionOf: () => ({}), validate }); await target(w, 'X', 'X-ok', cr, true); await target(w, 'Y', 'Y-ok', cr, true); w.close();
  const r = mkRun(G, { concurrency: 4, sessionOf: () => ({}), validate });
  for (const vm of ['X-1', 'X-2']) await target(r, 'X', vm, cr, false);
  const okY = (vc) => vc === 'Y';
  const watch = { fast: false };
  const spy = async (vm) => { const rr = await target(r, 'Y', vm, cr, okY, watch, { hold: 1 }); return rr; };
  const origBegin = r.begin; r.begin = (h, vc, c) => { if (checking && vc === 'Y') enteredDuring += 1; return origBegin(h, vc, c); };
  await Promise.all([target(r, 'X', 'X-3', cr, false), ...Array.from({ length: 6 }, (_, i) => spy(`Y-${i}`))]);
  r.close();
  assert.equal(ACCT.acctStopKind(G.book.get('acct|X|svcHold')), 'vc-only', 'X 후보가 거부 — X 만 멈춤');
  assert.equal(enteredDuring, 0, `X 의 후보 확인 중 들어온 대상 ${enteredDuring}(변이 K25: 계정 확인 통함에서 문을 열어 들어옴)`);
  // ⓑ 관리자 해제 — 문이 열린 적 있는 마당(긴 실행이 붙어 있음)에서 굳은 끊김 뒤 기록을 지우면 장부 문은 다시 첫 깨끗한 통함 전 1
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G2 = memGuard(() => now); const cr2 = { username: 'svcDrop', password: 'pw' };
  let flipped = false;
  const mk = () => mkRun(G2, { concurrency: 8, now: () => now, regIds: ['A', 'B'], sessionOf: () => ({}), validate: async () => { if (flipped) throw authE(); return true; } });
  const long = mk(); await target(long, 'A', 'A-1', cr2, true);
  flipped = true;
  for (const vm of ['A-2', 'A-3', 'A-4']) await target(long, 'A', vm, cr2, false);
  assert.equal(ACCT._ledgerOfForTest(cr2).cut?.kind, 'confirmed');
  for (const id of [...G2.book.keys()]) G2.book.delete(id);   // 관리자가 기록을 지움
  now += 31 * T;
  const nx = mk(); const c = { fast: true };
  // 기록을 남겼던 A 에서 다시 시도해야 '관리자 해제' 로 본다(기록이 없던 vCenter 는 굳은 끊김이 이어져 건너뜀)
  await pool(Array.from({ length: 16 }, (_, i) => `A-x${i}`), 8, (vm) => target(nx, 'A', vm, cr2, false, c, { hold: 2 }));
  nx.close(); long.close();
  assert.ok((c.rej || 0) >= 1, '관리자 해제 — 다시 시도함');
  assert.ok((c.rej || 0) <= ACCT.ACCT_THRESHOLD, `관리자 해제 뒤 첫 실행의 거부 ${c.rej} ≤ 3(변이 K28: 문이 열린 채 동시 8)`);
});

/* ══════════════════ 낮음 ══════════════════ */
test('L1 — 같은 계정을 다른 표기(대소문자)로 같은 vCenter · 같은 자리에 써도 굳은 끊김을 관리자 해제로 오판하지 않음: 주기 45분 간격 6번 4,0,0,0,0,0(반증 4,4,0,…)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now);
  const A = { username: 'Administrator', password: 'P@ss', source: 'vm' }; const B = { username: 'administrator', password: 'P@ss', source: 'vm' };
  const cnt = { rej: 0 }; const per = [];
  for (let w = 0; w < 6; w++) {
    const b = cnt.rej; const r = mkRun(G, { now: () => now, regIds: ['X', 'Y'], validate: async () => { throw authE(); } });
    for (const vc of ['X', 'Y']) for (let i = 0; i < 6; i++) await target(r, vc, `${vc}-w${w}-${i}`, i % 2 ? A : B, false, cnt);
    r.close(); per.push(cnt.rej - b); now += 45 * T;
  }
  assert.deepEqual(per, [4, 0, 0, 0, 0, 0]);
  // 관리자 해제는 그대로 — 기록을 쓴 표기의 기록이 사라지면 처음부터
  for (const id of [...G.book.keys()]) G.book.delete(id);
  const r = mkRun(G, { now: () => now, regIds: ['X', 'Y'], validate: async () => { throw authE(); } }); const c = {};
  await target(r, 'X', 'X-z', B, false, c); r.close();
  assert.equal(c.rej, 1, '관리자가 지움 — 다시 시도');
});

test('L2 — 같은 계정 키를 두 기록 이름공간(공용 · 작업 계정 가드)이 함께 쓸 때 vCenter 멈춤 기록은 둘 다에: 45분 간격 8번 3,3,0,…(반증 3,3,2,2,…)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const gA = memGuard(() => now); const gB = memGuard(() => now); const cr = { username: 'svcL2', password: 'pw' };
  const jobDev = (vcId, c) => ({ id: `gscanacct|${vcId}|k`, username: c.username, password: c.password });
  const mk = (job) => ACCT.createAcctRun({ concurrency: 4, guard: job ? gB : gA, stopDev: job ? jobDev : stopDevOf, now: () => now, regIds: ['A', 'X'], sessionOf: () => ({}), validate: async () => true });
  const ok = (vc) => vc !== 'X'; const cnt = { byVc: {} };
  let r = mk(false); for (let i = 0; i < 4; i++) await target(r, 'A', `A-${i}`, cr, ok, cnt); r.close();
  const per = [];
  for (let w = 0; w < 8; w++) {
    now += 45 * T; const b = cnt.byVc.X || 0;
    const tool = mk(false); const job = mk(true);
    for (let i = 0; i < 2; i++) await target(tool, 'X', `X-w${w}-t${i}`, cr, ok, cnt);
    for (let i = 0; i < 4; i++) await target(job, 'X', `X-w${w}-j${i}`, cr, ok, cnt);
    tool.close(); job.close();
    per.push((cnt.byVc.X || 0) - b);
  }
  assert.deepEqual(per, [3, 3, 0, 0, 0, 0, 0, 0]);
  assert.equal(ACCT.acctStopKind(gA.book.get('acct|X|svcL2')), 'vc-only', '공용 가드에도 기록(반증: 없음)');
  assert.equal(ACCT.acctStopKind(gB.book.get('gscanacct|X|k')), 'vc-only');
});

test('L3 — 붙어 있을 때 본 vCenter 멈춤은 다른 실행이 식힘 뒤 다시 열어도 그 실행이 끝날 때까지 막는다(불변식 9 · 반증 T1b: 긴 실행이 X 에서 2 더)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now); const cr = { username: 'svcL3', password: 'pw' };
  const mk = () => mkRun(G, { now: () => now, regIds: ['A', 'X'], manual: true, sessionOf: () => ({}) });
  const ok = (vc) => vc !== 'X'; const cnt = { byVc: {} };
  const long = mk(); for (let i = 0; i < 3; i++) await target(long, 'A', `A-${i}`, cr, ok, cnt, { manual: true });
  const a = []; for (let i = 0; i < 5; i++) a.push(await target(long, 'X', `X-${i}`, cr, ok, cnt, { manual: true }));
  assert.deepEqual(a, ['rej', 'rej', 'rej', 'skip', 'skip']);
  now += 31 * T;
  const late = mk(); assert.equal(await target(late, 'X', 'X-20', cr, ok, cnt, { manual: true }), 'rej', '늦은 실행은 식힘 뒤 다시 연다');
  const d = []; for (let i = 30; i < 36; i++) d.push(await target(long, 'X', `X-${i}`, cr, ok, cnt, { manual: true }));
  assert.deepEqual(d, Array(6).fill('skip'), '멈춤을 본 긴 실행은 끝날 때까지 X 를 건너뜀');
  assert.equal(cnt.byVc.X, 4);
  const bw = long.blockedWhy(long.gateOf(cr), 'X', cr);
  assert.equal(bw.why, 'vc-stopped'); assert.equal(bw.own, true, '자기 거부가 든 멈춤');
  late.close(); long.close();
});

test('L4 — 계정 기록 보기는 자리 모두(공용 Linux · |vm · |vc-win · |input — 같은 지문만): peekAcctStop 하나를 장부와 실행기가 같이 쓴다', () => {
  const G = memGuard();
  const win = { username: 'Administrator', password: 'bad', source: 'vc-win' };
  G.markAuthStopped('acct|X|Administrator|vc-win', win, ACCT.acctReason('nobasis', 'x'));
  assert.equal(G.peekAuthStop(stopDevOf('X', win)), null, '기본 자리만 보면 놓친다(반증 t_slot676 — runner.js 676 의 옛 보기)');
  assert.equal(ACCT.acctStopKind(ACCT.peekAcctStop(G, stopDevOf, 'X', win)), 'account');
  assert.equal(ACCT.peekAcctStop(G, stopDevOf, 'X', { ...win, password: 'other' }), null, '다른 지문은 안 보임');
  assert.deepEqual(ACCT.visibleAcctStops(G, stopDevOf, 'X', win).map((x) => x.id), ['acct|X|Administrator|vc-win']);
  const throwing = { peekAuthStop: () => { throw new Error('boom'); } };
  assert.equal(ACCT.peekAcctStop(throwing, stopDevOf, 'X', win), null, '가드가 던지면 없는 것으로');
  const runner = stripComments(fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8'));
  assert.match(runner, /const rec = peekAcctStop\(gpuAuthGuard, guestAccountStopDev, vcId, cr\);/, '실행기의 차례 열쇠(기록 있는 vCenter 뒤로)가 공용 보기를 쓴다');
  assert.doesNotMatch(runner, /gpuAuthGuard\.peekAuthStop\(guestAccountStopDev\(/);
});

test('L5 — 장부 덜어내기: 통함 근거만 든 장부부터 · 그런 장부가 없으면 LEDGERS_HARD 까지 늘리고 그 위에서만 끊김 · 근거 없음이 든 장부(반증 T3: 끊긴 계정이 4,096 개의 다른 계정에 밀려 사라짐)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now); const cr = { username: 'svcL5', password: 'bad' };
  const cnt = { rej: 0 };
  let r = mkRun(G, { now: () => now, regIds: ['X', 'Y', 'Z'], validate: async () => { throw authE(); } });
  for (const vc of ['X', 'Y']) for (let i = 0; i < 4; i++) await target(r, vc, `${vc}-${i}`, cr, false, cnt);
  r.close();
  assert.equal(ACCT._ledgerOfForTest(cr).cut.kind, 'nobasis');
  const filler = mkRun(G, { now: () => now, regIds: ['X'] });
  for (let i = 0; i < ACCT.LEDGERS_MAX; i++) { const c = { username: `u${i}`, password: 'p', source: 'vm' }; const g = filler.gateOf(c); const rel = await filler.acquire(g, 'X'); const gen = filler.begin(g, 'X', c); filler.succeed(g, 'X', gen, c, { vcId: 'X', moref: `f${i}`, creds: c, vmId: `f${i}` }); await filler.end(g, 'X'); rel(); }
  assert.ok(ACCT._ledgerOfForTest(cr), '붙은 실행이 있는 장부만 남았을 때도 끊긴 장부는 덜어내지 않음(상한 위로 늘림)');
  filler.close();
  const f2 = mkRun(G, { now: () => now, regIds: ['X'] }); f2.gateOf({ username: 'one-more', password: 'p' }); f2.close();
  assert.ok(ACCT._ledgerOfForTest(cr), '통함 근거만 든 장부부터 덜어냄');
  assert.ok(ACCT._acctMemSizesForTest().ledgers <= ACCT.LEDGERS_MAX);
  now += 45 * T; const b = cnt.rej;
  r = mkRun(G, { now: () => now, regIds: ['X', 'Y', 'Z'], validate: async () => { throw authE(); } });
  for (const vc of ['X', 'Y', 'Z']) for (let i = 10; i < 16; i++) await target(r, vc, `${vc}-${i}`, cr, false, cnt);
  r.close();
  assert.equal(cnt.rej - b, 0, '45분 뒤 주기 — 굳은 끊김이 이어져 0(반증: 처음 보는 Z 에서 + 3)');
  // 상한 — LEDGERS_HARD 를 넘으면 끊긴 장부도 덜어낸다(메모리 상한)
  const b2 = ACCT.createAcctBook({ concurrency: 1, narrowOnReject: false });
  for (let i = 0; i < ACCT.LEDGERS_HARD + 10; i++) { const g = b2.of(`k${i}`); b2.begin(g, 'X', {}); for (let j = 0; j < 4; j++) b2.reject(g, j % 2 ? 'X' : 'Y', 'x', `v${j}`); }
  assert.ok(b2._size() <= ACCT.LEDGERS_HARD, `끊긴 장부만 있어도 ${b2._size()} ≤ ${ACCT.LEDGERS_HARD}`);
});

/* ══════════════════ L7 — 살아남은 변이(반증 13회차)를 잡는 장면 ══════════════════ */
test('L7 Mu4 — 마당 끝에 장부 문을 첫 깨끗한 통함 전 1 로 되돌린다: 앞 마당에서 통한 계정이 마당 사이에 바뀌면 다음 마당(도구 셋 · 동시 8 · vCenter 넷)의 거부 3 · 확인 1(변이: 24)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE; const G = memGuard(() => now); const cr = { username: 'svcMu4', password: 'pw' };
  let flipped = false; let checks = 0;
  const mk = () => mkRun(G, { concurrency: 8, now: () => now, regIds: ['a', 'b', 'c', 'd'], sessionOf: () => ({}), validate: async () => { checks += 1; if (flipped) throw authE(); return true; } });
  const wave = async (tag, cnt) => { await Promise.all([0, 1, 2].map(async (k) => { const run = mk(); try { await pool(['a', 'b', 'c', 'd'], 4, (vc) => pool(Array.from({ length: 12 }, (_, i) => `${vc}-${tag}-${k}-${i}`), 8, (vm) => target(run, vc, vm, cr, !flipped, cnt, { hold: 3 }))); } finally { run.close(); } })); };
  await wave('w1', {});
  assert.equal(ACCT._ledgerOfForTest(cr).runs.size, 0, '마당이 끝남');
  flipped = true; now += 60 * T;
  const c = {}; checks = 0;
  await wave('w2', c);
  assert.equal(c.rej, 3, `다음 마당의 거부 ${c.rej}(변이 Mu4 — 문이 열린 채면 24)`);
  assert.equal(checks, 1);
});

test('L7 Mu15 — 확인 중에는 장부 문 1: 확인 호출이 200ms 걸려도 그사이 넘친 거부 0(그 순간 안에 있던 대상 + 3 — 변이: 넘친 20)', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard(); const cr = { username: 'svcMu15', password: 'pw' };
  let flipped = false; let okN = 0; let firstIn = null; let inside = 0; let rej = 0;
  const mk = () => mkRun(G, { concurrency: 8, regIds: ['a', 'b', 'c'], sessionOf: () => ({}), validate: async () => { await sleep(200); if (flipped) throw authE(); return true; } });
  const one = async (run, vc, vm) => {
    run.periodic(vc, cr); const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try {
      if (run.periodic(vc, cr).skip || run.blockedWhy(g, vc, cr)) return;
      const gen0 = run.begin(g, vc, cr); inside += 1;
      try { await sleep(3); if (flipped) { if (firstIn == null) firstIn = inside; rej += 1; await run.reject(g, vc, 'x', vm); } else { okN += 1; if (okN === 20) flipped = true; run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); } }
      finally { inside -= 1; await run.end(g, vc); }
    } finally { rel(); }
  };
  await Promise.all([0, 1, 2].map(async (k) => { const run = mk(); try { await pool(['a', 'b', 'c'], 3, (vc) => pool(Array.from({ length: 40 }, (_, i) => `${vc}-${k}-${i}`), 8, (vm) => one(run, vc, vm))); } finally { run.close(); } }));
  assert.ok(firstIn != null);
  assert.ok(rej - firstIn <= ACCT.ACCT_THRESHOLD, `뒤집힌 뒤 거부 ${rej} · 첫 거부 순간 안 ${firstIn} → 넘친 ${rej - firstIn}(≤ 3)`);
});

test('L7 Mu2 · Mu12 · Mu22 — vCenter 멈춤 알림은 그 vCenter 를 시도했거나 돌 예정인 실행에만 · 다시 로그인을 기다리는 사이 멈춘 실행은 확인 호출을 보내지 않음 · 확인 고리의 다시 로그인은 reloginMax 번까지', async () => {
  // Mu2 — 그 vCenter 와 무관한 실행에는 onVcStop 을 보내지 않는다(노트 · 콘솔에 남의 vCenter 가 섞이지 않게)
  ACCT._resetAcctMemoryForTest();
  const G = memGuard(); const cr = { username: 'svcMu2', password: 'pw' };
  const seenA = []; const seenB = [];
  const a = mkRun(G, { hooks: { onVcStop: (id) => seenA.push(id) } });
  const b = mkRun(G, { hooks: { onVcStop: (id) => seenB.push(id) } });
  await target(b, 'Q', 'Q-1', cr, true);   // b 는 Q 만(같은 계정 키 장부에 붙음)
  for (const vm of ['X-1', 'X-2', 'X-3']) await target(a, 'X', vm, cr, false);
  assert.deepEqual(seenA, ['X']); assert.deepEqual(seenB, [], `X 를 시도하지도 계획하지도 않은 실행 b 에는 알리지 않음 — ${seenB}`);
  a.close(); b.close();
  // Mu12 — 다시 로그인을 기다리는 사이 실행이 멈추면(canCall 거짓) 확인 호출을 보내지 않는다
  ACCT._resetAcctMemoryForTest();
  const G2 = memGuard(); const cr2 = { username: 'svcMu12', password: 'pw' };
  let halted = false; let calls = 0;
  const w = mkRun(G2); await target(w, 'A', 'A-1', cr2, true); w.close();   // A 의 세션은 닫힘 — 확인은 다시 로그인으로
  const r = mkRun(G2, { canCall: () => !halted, validate: async () => { calls += 1; return true; }, relogin: async () => { halted = true; return { session: { logout: async () => {} } }; } });
  for (const vm of ['X-1', 'X-2', 'X-3']) await target(r, 'X', vm, cr2, false);
  r.close();
  assert.equal(calls, 0, '다시 로그인 사이 멈춘 실행 — 확인 호출 0(변이 Mu12: 1)');
  // Mu22 — 세션이 없는 후보 vCenter 다섯 · 다시 로그인이 모두 실패: 고리 한 번의 다시 로그인은 reloginMax(2) 번까지(변이: 5)
  ACCT._resetAcctMemoryForTest();
  const G3 = memGuard(); const cr3 = { username: 'svcMu22', password: 'pw' };
  const w3 = mkRun(G3); for (const vc of ['P1', 'P2', 'P3', 'P4', 'P5']) await target(w3, vc, `${vc}-1`, cr3, true); w3.close();
  let logins = 0;
  const r3 = mkRun(G3, { reloginMax: 2, relogin: async () => { logins += 1; return null; } });
  for (const vm of ['X-1', 'X-2', 'X-3']) await target(r3, 'X', vm, cr3, false);
  r3.close();
  assert.equal(logins, 2, `다시 로그인 ${logins}(≤ reloginMax 2)`);
});

/* ══════════════════ 상한 — 넓은 무작위 겹침(반증 stress_never2 · stress_flip 방식 · 영구) ══════════════════ */
test('상한 A — 어디서도 안 통하는 계정(수천 회): 도구 1~4 × 물결 1~5 · 물결 사이 0초~25시간 · 실행 도중 시계가 흐름 · 수동 40% · close 빠짐 20%(마당이 물결을 넘어 이어짐) · 가드 둘 · 출처 자리 넷 · 표기 넷 — 30분 창 최악 4 · 주기만이면 총 5', { timeout: 600_000 }, async (t) => {
  const hist = {}; const histTot = {};
  const SEEDS = 2000;
  for (let seed = 1; seed <= SEEDS; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 7919 + 13);
    let now = BASE;
    const gA = memGuard(() => now); const gB = memGuard(() => now);
    const jobDev = (vcId, cr) => ({ id: `gscanacct|${vcId}|k`, username: cr.username, password: cr.password });
    const cnt = { rej: 0, fast: true, times: [], clock: () => now };
    const all = Array.from({ length: 6 }, (_, i) => `v${i + 1}`);
    const names = ['CORP\\svc', 'svc@corp.local', 'SVC', 'svc'];
    const sources = ['vc', 'vm', 'vc-win', undefined];
    const waves = 1 + Math.floor(rnd() * 5);
    const open = [];
    let manualSeen = false;
    for (let w = 0; w < waves; w++) {
      if (w > 0) now += [0, 1, 5, 29, 30, 31, 45, 90, 400, 1500][Math.floor(rnd() * 10)] * T + Math.floor(rnd() * 3) * 1000;
      const jobs = [];
      for (let k = 0, nTools = 1 + Math.floor(rnd() * 4); k < nTools; k++) {
        const vcs = [...all].sort(() => rnd() - 0.5).slice(0, 1 + Math.floor(rnd() * 6));
        const manual = rnd() < 0.4; if (manual) manualSeen = true;
        const job = rnd() < 0.3;
        const cr = { username: names[Math.floor(rnd() * names.length)], password: 'wrong', source: job ? undefined : sources[Math.floor(rnd() * sources.length)] };
        const conc = 1 + Math.floor(rnd() * 12); const perVc = 1 + Math.floor(rnd() * 10); const vcPar = 1 + Math.floor(rnd() * 6);
        const drift = rnd() < 0.3 ? Math.floor(rnd() * 12) * T : 0;
        const doClose = rnd() < 0.8;
        const stagger = Math.floor(rnd() * 6);
        jobs.push((async () => {
          await turns(stagger);
          const targets = vcs.flatMap((vc) => Array.from({ length: 14 }, (_, i) => i).sort(() => rnd() - 0.5).slice(0, perVc).map((i) => ({ vcenterId: vc, vm: `${vc}-m${i}` })));
          const run = ACCT.createAcctRun({ concurrency: conc, guard: job ? gB : gA, stopDev: job ? jobDev : stopDevOf, validate: async () => { throw authE(); }, now: () => now, regIds: all, manual,
            sessionOf: () => (rnd() < 0.5 ? {} : null), relogin: rnd() < 0.5 ? async () => ({ session: { logout: async () => {} } }) : null, planned: ACCT.planAccounts(targets, () => cr) });
          try {
            await pool(vcs, vcPar, async (vc) => { await pool(targets.filter((x) => x.vcenterId === vc), conc, async (x) => { const r = await target(run, vc, x.vm, cr, false, cnt, { manual, hold: 1 + Math.floor(rnd() * 4) }); if (drift && r === 'rej') now += drift; return r; }); });
          } finally { if (doClose) run.close(); else open.push(run); }
        })());
      }
      await withTimeout(Promise.all(jobs), 30_000, `seed ${seed} wave ${w}`);
    }
    for (const r of open) r.close();
    const m30 = win30(cnt.times);
    hist[m30] = (hist[m30] || 0) + 1;
    assert.ok(m30 <= 4, `seed ${seed}: 30분 창 ${m30} > 4`);
    if (!manualSeen) { histTot[cnt.rej] = (histTot[cnt.rej] || 0) + 1; assert.ok(cnt.rej <= 5, `seed ${seed}: 주기만 총 ${cnt.rej} > 5`); }
  }
  t.diagnostic(`30분 창 분포 ${JSON.stringify(hist)} · 주기만 총 거부 분포 ${JSON.stringify(histTot)}`);
  assert.ok(hist[4] > 0, '상한에 실제로 닿는다');
});

test('상한 B — 통하던 계정이 어느 순간 어디서도 거부(수천 회 · 확인 사실대로 / 판정 못 함 / 세션 없음): 첫 거부 순간 안에 있던 수 + 3(판정 못 함은 + 한 번 다시 1) · 확인 거부 ≤ 2 · 굳은 끊김 뒤 주기 0 · 수동 물결마다 ≤ 1 · 물결을 넘어 붙어 있는 긴 실행(마당이 이어짐 — R13-M3 장면)', { timeout: 600_000 }, async (t) => {
  const stats = { truth: {}, unknown: {}, nosession: {} };
  const SEEDS = 2400;
  for (let seed = 1; seed <= SEEDS; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 104729 + 7);
    let now = BASE; const guard = memGuard(() => now);
    const all = ['a1', 'a2', 'a3', 'a4', 'a5'];
    const cr = { username: 'svcF', password: 'pw' };
    const vmode = ['truth', 'unknown', 'nosession'][seed % 3];
    let flipped = false; let valRej = 0;
    const cnt = { rej: 0, fast: true, firstIn: null };
    const validate = async () => { if (vmode === 'unknown') throw new Error('tools'); if (flipped) { valRej += 1; throw authE(); } return true; };
    const waves = 2 + Math.floor(rnd() * 5);
    const flipWave = 1 + Math.floor(rnd() * (waves - 1));
    const flipMid = rnd() < 0.6; const flipAfter = 2 + Math.floor(rnd() * 15);
    let okSeen = 0; let curWave = 0;
    const ok = () => { if (flipped) { if (cnt.firstIn == null) cnt.firstIn = cnt.in; return false; } okSeen += 1; if (curWave === flipWave && flipMid && okSeen >= flipAfter) flipped = true; return true; };
    let sumN = 0; let flipSumN = 0;
    const mkRun2 = (manual, sess) => { const conc = 1 + Math.floor(rnd() * 8); sumN += conc; return ACCT.createAcctRun({ concurrency: conc, guard, stopDev: stopDevOf, validate, now: () => now, regIds: all, manual,
      sessionOf: (id) => (vmode === 'nosession' ? null : sess.get(id) || null), relogin: vmode === 'nosession' ? null : async () => ({ session: { logout: async () => {} } }) }); };
    // 물결을 넘어 붙어 있는 긴 실행(주기) — 마당이 끝나지 않는다
    const longOn = rnd() < 0.4; const longSess = new Map(all.map((id) => [id, {}]));
    const long = longOn ? mkRun2(false, longSess) : null;
    const longN = sumN;
    const per = []; let untilCut = 0; let cutSeen = false;
    for (let w = 0; w < waves; w++) {
      curWave = w; okSeen = 0; sumN = longN;
      if (w > 0) now += [0, 2, 20, 31, 45, 200, 400, 1500][Math.floor(rnd() * 8)] * T;
      if (w === flipWave && !flipMid) flipped = true;
      const manual = rnd() < 0.3;
      const before = cnt.rej;
      const cutBefore = !!ACCT._ledgerOfForTest(cr)?.cut?.hard;
      const jobs = Array.from({ length: 1 + Math.floor(rnd() * 3) }, async () => {
        const vcs = [...all].sort(() => rnd() - 0.5).slice(0, 1 + Math.floor(rnd() * 5));
        const sess = new Map();
        const run = mkRun2(manual, sess);
        await turns(Math.floor(rnd() * 4));
        try { await pool(vcs, 1 + Math.floor(rnd() * 4), async (vc) => { sess.set(vc, {}); try { await pool(Array.from({ length: 1 + Math.floor(rnd() * 8) }, (_, i) => `${vc}-w${w}-${i}`), 4, (vm) => target(run, vc, vm, cr, ok, cnt, { manual, hold: 1 + Math.floor(rnd() * 4) })); } finally { sess.delete(vc); } }); }
        finally { run.close(); }
      });
      if (long) jobs.push(pool(all.slice(0, 2), 2, (vc) => target(long, vc, `${vc}-L${w}`, cr, ok, cnt, { hold: 2 })));
      await withTimeout(Promise.all(jobs), 30_000, `seed ${seed} wave ${w}`);
      if (w === flipWave) flipSumN = sumN;
      const d = cnt.rej - before;
      per.push(d);
      if (cutBefore) {
        if (manual) assert.ok(d <= 1, `seed ${seed} wave ${w}: 굳은 끊김 뒤 수동 물결 ${d}`);
        else assert.equal(d, 0, `seed ${seed} wave ${w}: 굳은 끊김 뒤 주기 물결 ${d}`);
      } else untilCut += d;
      if (!cutSeen && ACCT._ledgerOfForTest(cr)?.cut?.hard) cutSeen = true;
    }
    if (long) long.close();
    if (!flipped) continue;
    // 13회차 cap: 마지막 깨끗한 통함 뒤 거부가 나면 안에 있는 수를 늘리지 않는다 — 물결을 넘어 붙어 있는 실행이 있어도 '그 순간 안 + 3'(cap 없던 원본 31ffe512a 는 같은 하네스 300회 중 12회 넘침)
    const extra = untilCut - (cnt.firstIn ?? 0);
    stats[vmode][extra] = (stats[vmode][extra] || 0) + 1;
    const bound = ACCT.ACCT_THRESHOLD + (vmode === 'truth' ? 0 : 1);
    assert.ok(extra <= bound, `seed ${seed} ${vmode}${long ? ' · 긴 실행' : ''}: 첫 거부 순간 안 ${cnt.firstIn} 을 뺀 거부 ${extra} > ${bound} — 물결 ${per.join(',')} · 동시 수 합 ${flipSumN}`);
    assert.ok(valRej <= 2, `seed ${seed}: 확인 거부 ${valRej}`);
  }
  t.diagnostic(`'그 순간 안' 을 뺀 거부 분포 ${JSON.stringify(stats)}`);
});

/* ══════════════════ 실제 경로 — 실행기 · 게스트 조사 · OS 판별(반증 13회차 재현을 시험으로) ══════════════════ */
test('M1(실제 실행기 — 반증 real_selfconfirm) — 방금 통했던 VM 의 암호가 바뀐 뒤 "이 대상만 다시" 세 번: 확인은 다른 vCenter 의 후보 · 계정 기록 없음 · 그 뒤 주기 회차 정상 39대', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest();
  const vms = [];
  for (const vc of ['r13a', 'r13b']) for (let i = 0; i < 20; i++) vms.push(vmOf(vc, `${vc}-${String(i).padStart(2, '0')}`));
  const gset = { r13a: { username: 'root', password: 'shared13' }, r13b: { username: 'root', password: 'shared13' } };
  const bad = new Set(); const validated = [];
  const h = harness({ vms, gset, guest: async (nm) => { await sleep(1); if (bad.has(nm)) throw authE(); } });
  h.deps.validateGuestCreds = async (c, moref) => { const nm = String(moref).split(':').pop(); validated.push(nm); if (bad.has(nm)) throw authE(); return true; };
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.equal(h.st.ok, 40);
  const v7 = vms.find((v) => v.name === 'r13a-07');
  h.reset(); await runOnce({ now: () => base + 10 * T, targetIds: [RUN.targetIdOf(v7).id] });
  assert.equal(h.st.ok, 1);
  bad.add('r13a-07');
  for (const k of [20, 22, 24]) { h.reset(); await runOnce({ now: () => base + k * T, targetIds: [RUN.targetIdOf(v7).id] }); assert.equal(h.st.rej, 1); }
  assert.equal(validated.length, 1);
  assert.match(validated[0], /^r13b-/, `확인은 거부가 없던 vCenter 의 후보로(반증: 지금 거부하는 r13a-07 자신) — ${validated}`);
  assert.equal(ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev('r13a', gset.r13a))), null, 'r13a 계정 기록 없음(반증: account)');
  assert.equal(ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev('r13b', gset.r13b))), null, 'r13b 계정 기록 없음(반증: account)');
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 70 * T });
  assert.equal(h.st.calls, 39, '70분 주기 회차 — 정상 39대(r13a-07 만 VM 정지 · 반증: 0)');
  assert.equal(h.st.rej, 0);
  await setCfg({ conc: 4, enabled: false });
});

test('M1(실제 게스트 조사 · OS 판별 — 반증 real_vcrotate) — 한 vCenter(법인)의 VM 암호만 바뀜: 그 vCenter 만 멈춤 · 다른 vCenter 의 주기 작업 · OS 판별은 그대로(반증: 계정 전체 끊김 → 0)', { timeout: 120_000 }, async (t) => {
  fastPoll(t);
  fresh();
  const vcs = ['kA', 'kB'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 8 }, (_, i) => vmRow(vc, k * 100 + i + 1)));
  const cr = { username: 'svcR13', password: 'pw' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `R13-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
  const started = () => Object.keys(sv.startByVm).length;
  await gsAt(0, () => GS.runGuestScanNow(jobs[0].id, { trigger: 'schedule' }));
  await gsAt(1, () => GS.runGuestScanNow(jobs[1].id, { trigger: 'schedule' }));
  assert.equal(started(), 16);
  for (let i = 1; i <= 8; i++) sv.bad.add(`vm-${i}`);
  sv.startByVm = {};
  await gsAt(61, () => GS.runGuestScanNow(jobs[0].id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser.svcR13, 3);
  assert.ok((sv.validateByUser.svcR13 || 0) <= 2, `확인 호출 ${sv.validateByUser.svcR13}`);
  assert.ok(sv.valVms.some((m) => Number(m.split('-')[1]) > 100), `계정 확인은 kB 의 후보로(다시 로그인) — ${sv.valVms}`);
  assert.equal(kindAt('kA', cr), 'vc-only', 'kA 만 멈춤');
  assert.equal(kindAt('kB', cr), null, 'kB 기록 없음(반증: account)');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null, '계정 끊김 없음');
  sv.startByVm = {};
  await gsAt(62, () => GS.runGuestScanNow(jobs[1].id, { trigger: 'schedule' }));
  assert.equal(started(), 8, '62분 kB 주기 작업 — 정상 8대(반증: 0)');
  osScanCfg('kB');
  OSS._setAcctClockForTest(() => Date.now() + 130 * T);
  let r; try { r = await quietly(() => OSS.runOsScanNow('kB', { trigger: 'auto' })); } finally { OSS._setAcctClockForTest(null); }
  assert.equal(r.found, 8, '130분 OS 판별 주기 kB — 8대(반증: 0)');
  for (const j of jobs) GS.removeGuestScan(j.id);
});

test('M2(실제 게스트 조사 — 반증 real_unconf) — 통하던 공용 계정이 어디서도 거부 + 확인을 판정하지 못함: 31분 간격 주기 16번 3,1,0,… 합 4 · 기록에 표지(반증: 3,1,1,…,1 합 15)', { timeout: 300_000 }, async (t) => {
  fastPoll(t);
  fresh();
  const vc = 'uS';
  const vms = Array.from({ length: 40 }, (_, i) => vmRow(vc, 300 + i + 1));
  const cr = { username: 'svcR13u', password: 'pw' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  const job = GS.saveGuestScan({ name: 'R13-u', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 30, maxVms: 100 });
  await gsAt(0, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
  for (let i = 1; i <= 40; i++) sv.bad.add(`vm-${300 + i}`);
  sv.valUnknown = true;
  const per = []; let prev = 0;
  for (let w = 1; w <= 16; w++) {
    await gsAt(31 * w, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
    const n = sv.rejByUser.svcR13u || 0; per.push(n - prev); prev = n;
  }
  assert.equal(prev, 4, `번마다 ${per.join(',')}`);
  assert.deepEqual(per.slice(0, 2), [3, 1]);
  assert.equal(ACCT.isRetrySpent(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, cr))), true, '다시 판정 못 함 — 표지(수동 회복)');
  assert.equal(ACCT._ledgerOfForTest(cr).cut.hard, true);
  GS.removeGuestScan(job.id);
});

test('M3(실제 게스트 조사 + 실제 실행기 — 반증 real_manualn) — 게스트 조사 작업이 아직 붙어 있는 동안 굳은 끊김 뒤 식힘이 지난 수동 전체 회차: 거부 1(반증: 4)', { timeout: 120_000 }, async () => {
  fresh();
  await setCfg({ conc: 4, enabled: true });
  const K = { username: 'svcR13m', password: 'pw' };
  const gvms = Array.from({ length: 12 }, (_, i) => vmRow('gL', 500 + i + 1));
  const perVm = {}; for (let i = 5; i <= 12; i++) perVm[`gL:vm-${500 + i}`] = { username: 'other', password: 'x' };
  world({ vcs: ['gL'], vms: gvms, gset: { gL: { ...K, vms: perVm } } });
  for (let i = 2; i <= 4; i++) { sv.bad.add(`vm-${500 + i}`); sv.slow.set(`vm-${500 + i}`, 150); }
  for (let i = 5; i <= 12; i++) sv.slow.set(`vm-${500 + i}`, 1500);
  const rvms = []; for (const vc of ['rA', 'rB', 'rC', 'rD']) for (let i = 0; i < 5; i++) rvms.push(vmOf(vc, `${vc}-${i}`));
  const h = harness({ vms: rvms, gset: Object.fromEntries(['rA', 'rB', 'rC', 'rD'].map((vc) => [vc, K])), guest: async () => { await sleep(30); throw authE(); } });
  RUN._setRunnerDepsForTest(h.deps);
  GS._setTargetRandomForTest(() => 0.999999);
  const job = GS.saveGuestScan({ name: 'R13-m', type: 'login-fails', vcenterId: 'gL', os: 'all', intervalMin: 60, maxVms: 100 });
  const jobDone = quietly(() => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
  for (let i = 0; i < 4000 && !ACCT._ledgerOfForTest(K)?.anyOk; i++) await sleep(2);
  sv.bad.add('vm-501');
  for (let i = 0; i < 4000 && !ACCT._ledgerOfForTest(K)?.cut?.hard; i++) await sleep(5);
  assert.equal(ACCT._ledgerOfForTest(K)?.cut?.kind, 'confirmed');
  assert.ok(ACCT._ledgerOfForTest(K).runs.size >= 1, '게스트 조사 작업이 아직 붙어 있음(마당이 이어짐)');
  const t31 = Date.now() + 31 * T;
  await runOnce({ now: () => t31 });
  assert.equal(h.st.rej, 1, `31분 뒤 수동 전체(vCenter 넷 · 20대) — 거부 ${h.st.rej}(반증 4)`);
  await jobDone;
  GS._setTargetRandomForTest(null); GS.removeGuestScan(job.id); await setCfg({ conc: 4, enabled: false });
});

test('조정 ①(11R 결정 ② · L2 의 흔들림 — 제품 결함) — 같은 작업 계정의 두 작업이 같은 vCenter 를 같은 차례로 동시에: 한 작업이 거부된 VM 을 다른 작업이 다시 두드리지 않음(작업 계정의 VM 단위 기록은 무리로 봄) · 거부 3(예전: 같은 VM 을 두 번씩 — 서로 다른 VM 셋까지 4 ~ 6)', { timeout: 120_000 }, async () => {
  for (let round = 0; round < 3; round++) {
    fresh();
    const vc = 'gJ2';
    const vms = Array.from({ length: 12 }, (_, i) => vmRow(vc, 800 + i));
    world({ vcs: [vc], vms, gset: {} });
    for (const v of vms) sv.bad.add(v.id.split(':')[1]);
    const a = GS.saveGuestScan({ name: 'J2-a', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'dom\\job2', guestPass: 'bad' });
    const b = GS.saveGuestScan({ name: 'J2-b', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'dom\\job2', guestPass: 'bad' });
    GS._setTargetRandomForTest(() => 0.999999);   // 두 작업의 차례를 같게(섞지 않음) — 같은 VM 을 번갈아 두드리는 최악 차례
    try { await gsAt(0, () => Promise.all([GS.runGuestScanNow(a.id, { trigger: 'schedule' }), GS.runGuestScanNow(b.id, { trigger: 'schedule' })])); }
    finally { GS._setTargetRandomForTest(null); }
    const calls = Object.entries(sv.vmCalls).filter(([, n]) => n > 1);
    assert.deepEqual(calls, [], `같은 VM 을 두 번 두드림 — ${JSON.stringify(calls)}`);
    assert.equal(sv.rejByUser['dom\\job2'], 3, `round ${round}: 작업 계정 두 작업 — 3: ${sv.rejByUser['dom\\job2']}`);
    for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id);
  }
});

test('정지 기록 파일을 못 읽는 동안 같은 작업 계정의 두 작업 — 서로를 기다리지 않고 조사한다 · 다른 표기의 작업이 통한 것도 그 작업의 표기로 알린다', { timeout: 120_000 }, async (t) => {
  fastPoll(t);
  const F = GS.guestScanAuthGuard._fileForTest(); const vc = 'uJ1';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 870 + i, i < 3 ? {} : { guestOS: 'Microsoft Windows Server 2022 (64-bit)' }));
  const start = () => { fresh(); GS.guestScanAuthGuard._resetForTest(); fs.mkdirSync(F); world({ vcs: [vc], vms, gset: {} }); };
  const end = () => { for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id); fs.rmdirSync(F); GS.guestScanAuthGuard._resetForTest(); };
  const mk = (name, guestUser, os = 'all', type = 'login-fails') => GS.saveGuestScan({ name, type, vcenterId: vc, os, intervalMin: 1, maxVms: 100, guestUser, guestPass: 'pw' });
  const at = async (min, j, trigger = 'schedule') => { sv.startByVm = {}; await gsAt(min, () => GS.runGuestScanNow(j.id, { trigger })); return Object.keys(sv.startByVm).length; };
  for (const other of ['corp\\svc', 'svc@corp.example']) {
    start(); const jobs = [mk('U-a', 'corp\\svc'), mk('U-b', other, 'all', 'net-issues')]; const got = [];
    for (let m = 0; m < 3; m++) for (const j of jobs) got.push(await at(m * 2, j));
    assert.ok(got[0] >= 1, `첫 작업이 한 대로 확인하고 이어 조사한다(예전: 0) — ${got}`); assert.deepEqual(got.slice(2), [6, 6, 6, 6], `${other} — 다음 주기부터 두 작업 모두 전부 — ${got}`); end();
  }
  // 작업 B 가 거부된 뒤(계정 잠김) 같은 계정을 다른 표기로 쓰는 작업 A 가 통하고 지워졌다 — B 의 표기도 다시 한 대로 확인한다(예전: B 의 나머지가 파일이 읽힐 때까지 멈췄다)
  start(); const b = mk('U-b', 'svc@corp.example'); const a = mk('U-a', 'corp\\svc', 'linux');
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  GS._setTargetRandomForTest(() => 0.999999);   // 차례를 섞지 않는다 — 처음 거부되는 VM 이 A 도 보는 리눅스다
  await at(0, b, 'manual'); assert.ok(sv.rejByUser['svc@corp.example'] >= 1, '전제 — B 가 거부됐다');
  sv.bad.clear(); assert.equal(await at(40, a, 'manual'), 3, '전제 — A 는 리눅스 3대에서 통한다'); GS.removeGuestScan(a.id);
  const got = []; for (let m = 0; m < 3; m++) got.push(await at(80 + m * 2, b)); GS._setTargetRandomForTest(null); assert.deepEqual(got.slice(1), [6, 6], `B 의 조사 — ${got}`); end();
});

test('도는 중에 다른 vCenter 를 보게 고친 작업 — 앞 vCenter 의 늦은 거부가 작업 계정 정지로 남아 새 vCenter 의 첫 주기를 막지 않는다(재현: 약 30분 동안 게스트 로그온 0)', { timeout: 120_000 }, async (t) => {
  fastPoll(t);
  fresh();
  const K = { guestUser: 'dom\\job9', guestPass: 'pw' };
  world({ vcs: ['mA', 'mB'], vms: ['mA', 'mB'].flatMap((vc, k) => Array.from({ length: 10 }, (_, i) => vmRow(vc, 900 + k * 100 + i))), gset: {} });
  for (let i = 0; i < 10; i++) { sv.bad.add(`vm-${900 + i}`); sv.slow.set(`vm-${900 + i}`, 40); }
  const job = GS.saveGuestScan({ name: 'M9', type: 'login-fails', vcenterId: 'mA', os: 'all', intervalMin: 1, maxVms: 100, ...K });
  const run = gsAt(0, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
  for (let i = 0; i < 4000 && !sv.calls; i++) await sleep(2);
  assert.ok(sv.calls > 0 && !sv.rejByUser['dom\\job9'], '전제 — 첫 거부가 오기 전에 고친다');
  GS.saveGuestScan({ id: job.id, name: 'M9', type: 'login-fails', vcenterId: 'mB', os: 'all', intervalMin: 1, maxVms: 100, ...K });
  await run;
  assert.ok(sv.rejByUser['dom\\job9'] >= 1, '전제 — 앞 vCenter 에서 거부됐다');
  assert.equal(GS.guestScanAuthGuard.peekAuthStop({ id: `gscan|${job.id}`, username: 'dom\\job9', password: 'pw' }), null, '작업 계정은 새 vCenter 에서 멈춘 적이 없다');
  sv.startByVm = {};
  await gsAt(1, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
  assert.equal(Object.keys(sv.startByVm).filter((m) => Number(m.split('-')[1]) >= 1000).length, 10, `새 vCenter 의 첫 주기 — ${JSON.stringify(sv.startByVm)}`);
  GS.removeGuestScan(job.id);
});

test('C10 — OS 판별 응답(lastAuth)에 계정 판정 문턱(threshold)을 싣는다(화면이 3 을 지어내지 않게 · 게스트 조사 breaker.threshold 와 같은 값)', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'thC';
  const vms = Array.from({ length: 4 }, (_, i) => vmRow(vc, 700 + i + 1));
  const cr = { username: 'svcC10', password: 'pw' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  for (let i = 1; i <= 4; i++) sv.bad.add(`vm-${700 + i}`);
  osScanCfg(vc);
  await quietly(() => OSS.runOsScanNow(vc, { trigger: 'manual' }));
  const la = OSS.osScanStatus().lastAuth;
  assert.ok(la, '인증 결과가 있다');
  assert.equal(la.threshold, ACCT.ACCT_THRESHOLD);
  assert.equal(la.coolMin, ACCT.COOL_MIN);
  const lines = guestAuthLines(la, { now: Date.now() });
  assert.ok(lines.some((l) => l.includes(`연속 ${ACCT.ACCT_THRESHOLD}회 이상`)), lines.join(' | '));
});

/* ══════════════════ 사용자 결정 1 — 심층 검색 게스트 탐침 · GPU 게스트 수집도 같은 장부 ══════════════════ */
test('결정 1 · 심층 검색 — 수동 한 번에 최대 500대 · vCenter 둘 · 틀린 공용 계정: 게스트 거부 ≤ 4(포탈 전체 상한) · 남은 VM 은 사유와 함께 탐침 안 함 · 식힘 안 다시 누름 0 · 식힘 뒤 1 · 대상 준비(vCLS · Windows 에 Linux 공용 계정 안 씀) · VM 단위 기록', { timeout: 300_000 }, async () => {
  fresh();
  const vcs = ['dsA', 'dsB'];
  const vms = [vmRow('dsA', 3001, { name: 'vCLS-aaaa' }), vmRow('dsA', 3002, { name: 'win-1', guestOS: 'Microsoft Windows Server 2019 (64-bit)' })];   // 시스템 VM · Windows(Linux 공용 계정을 쓰지 않음) — 500 상한 안에
  for (const [k, vc] of vcs.entries()) for (let i = 0; i < 250; i++) vms.push(vmRow(vc, 1000 + k * 1000 + i));
  const cr = { username: 'svcDS', password: 'wrong' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  DEEP._setProbeTargetRandomForTest(() => 0.5);
  try {
    const r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 500 }));
    assert.ok((sv.rejByUser.svcDS || 0) <= 4, `게스트 거부 ${sv.rejByUser.svcDS}(상한 4 — 예전: 최대 500)`);
    assert.ok(r.auth.vmAuthFailed <= 4 && r.auth.vmAuthFailed >= 3);
    assert.ok(r.auth.acctSkipped + r.auth.vcSkipped >= 490, JSON.stringify(r.auth));
    assert.ok(r.errors.some((e) => /같은 게스트 계정의 거부가 이어져.*탐침하지 않았습니다/.test(e.error)), '건너뛴 VM 을 사유와 함께 말한다');
    assert.equal(sv.vmCalls['vm-3001'], undefined, 'vCLS 는 게스트 호출 0');
    assert.equal(sv.vmCalls['vm-3002'], undefined, 'Windows VM 에 Linux 공용 계정 — 게스트 호출 0');
    assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis', '어디서도 안 통함 — 계정 전체');
    assert.ok(r.errors.some((e) => e.vm === 'win-1' && /Linux 공용 계정을 쓰지 않습니다/.test(e.error)), 'Windows VM 에 Linux 공용 계정을 쓰지 않는다');
    const vmRec = vms.filter((v) => !/vCLS|win-1/.test(v.name)).filter((v) => gpuAuthGuard.peekAuthStop({ id: `vm|${v.vcenterId}|${v.id}`, username: cr.username, password: cr.password }));
    assert.equal(vmRec.length, r.auth.vmAuthFailed, 'VM 단위 기록(세 도구 공용) — 거부한 VM 마다');
    assert.equal(kindAt('dsA', cr) || kindAt('dsB', cr), 'account', '계정 단위 기록 — 세 도구의 주기 실행이 본다');
    // 식힘 안 다시 누름 — 0
    const before = sv.rejByUser.svcDS;
    const r2 = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 500 }));
    assert.equal(sv.rejByUser.svcDS, before, '식힘(30분) 안 — 그 계정을 시도하지 않음');
    assert.ok(r2.auth.coolSkipped >= 490, JSON.stringify(r2.auth));
    // 식힘 뒤 — 수동이라 한 번 시도(거부면 다시 끊음)
    DEEP._setProbeAcctClockForTest(() => Date.now() + 31 * T);
    try { await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 500 })); } finally { DEEP._setProbeAcctClockForTest(null); }
    assert.equal(sv.rejByUser.svcDS, before + 1, '식힘 뒤 수동 — 누를 때마다 1');
  } finally { DEEP._setProbeTargetRandomForTest(null); }
});

test('결정 1 · 심층 검색 — 설정 계정이 그 VM 에서 거부된 기록(VM 단위 정지 — 세 도구 공용)이 있으면 그 VM 은 탐침하지 않고 사유를 말함 · 다른 VM 은 그대로(변이 D5)', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'dsV';
  const vms = Array.from({ length: 5 }, (_, i) => vmRow(vc, 4500 + i));
  const cr = { username: 'root', password: 'shared' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  const dev0 = { id: `vm|${vc}|${vms[0].id}`, username: cr.username, password: cr.password };
  gpuAuthGuard.markAuthStopped(dev0.id, dev0, '앞선 거부(주기 도구)');
  sv.bad.add('vm-4500');
  const r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { maxVms: 10 }));
  assert.equal(sv.vmCalls['vm-4500'], undefined, 'VM 단위 정지 — 게스트 호출 0(변이 D5: 다시 거부)');
  assert.equal(r.auth.vmStopped, 1);
  assert.ok(r.errors.some((e) => /거부된 기록이 있어 VM 1대는 탐침하지 않았습니다/.test(e.error)));
  assert.equal(r.checked, 4);
});

test('결정 1 · 심층 검색 — 손으로 넣은 계정은 제 기록 자리(|input)를 쓰고 설정 계정의 VM 단위 기록을 덮거나 지우지 않음 · 통한 VM 은 장부의 근거', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'dsI';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 4000 + i));
  const cr = { username: 'root', password: 'shared' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  const devOf = (v, c) => ({ id: `vm|${vc}|${v.id}`, username: c.username, password: c.password });
  gpuAuthGuard.markAuthStopped(devOf(vms[0], cr).id, devOf(vms[0], cr), '앞선 거부(설정 계정)');
  // 손으로 넣은 다른 암호 — vms[0] 은 그 계정으로 통함(설정 계정의 VM 기록을 지우면 안 된다) · vms[1..3] 은 거부
  for (const i of [1, 2, 3]) sv.bad.add(`vm-${4000 + i}`);
  DEEP._setProbeTargetRandomForTest(() => 0.999999);
  try {
    const r = await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { guestUser: 'root', guestPass: 'typed', maxVms: 10 }));
    assert.ok(r.checked >= 1);
    assert.ok(gpuAuthGuard.peekAuthStop(devOf(vms[0], cr)), '설정 계정의 VM 기록은 그대로(입력 계정의 통함이 지우지 않음)');
    for (const i of [1, 2, 3]) assert.equal(gpuAuthGuard.peekAuthStop(devOf(vms[i], { username: 'root', password: 'typed' })), null, '입력 계정은 VM 단위 기록을 쓰지 않는다');
    const L = ACCT._ledgerOfForTest({ username: 'root', password: 'typed' });
    assert.ok(L && L.anyOk, '입력 계정도 같은 장부(통했던 VM 근거)');
  } finally { DEEP._setProbeTargetRandomForTest(null); }
  // 손으로 넣은 계정이 그 vCenter 에서 통하지 않고 서로 다른 VM 셋에서 거부 → 계정 단위 기록은 제 자리(|input) — 같은 이름 공용 계정의 기본 자리 기록은 그대로(변이 D8)
  fresh();
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  gpuAuthGuard.markAuthStopped(`acct|${vc}|root`, { username: 'root', password: 'shared' }, ACCT.acctReason('vc-only', '공용 계정 앞선 기록'));
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  DEEP._setProbeTargetRandomForTest(() => 0.999999);
  try { await quietly(() => DEEP.guestProbe(vms, { type: 'gpuDriver' }, { guestUser: 'root', guestPass: 'typed2', maxVms: 10 })); } finally { DEEP._setProbeTargetRandomForTest(null); }
  assert.equal(ACCT.acctStopKind(gpuAuthGuard.peekAuthStop({ id: `acct|${vc}|root|input`, username: 'root', password: 'typed2' })), 'vc-only', '입력 계정의 기록은 |input 자리');
  assert.ok(gpuAuthGuard.peekAuthStop({ id: `acct|${vc}|root`, username: 'root', password: 'shared' }), '공용 계정의 기록은 덮이지 않음');
  assert.ok(ACCT.SLOT_SOURCES.includes('input'));
  assert.equal(ACCT.slotIdOf('acct|X|root', 'input'), 'acct|X|root|input', '입력 계정의 계정 단위 기록은 제 자리 — 같은 이름 · 다른 암호의 공용 계정 기록을 덮지 않는다');
});

test('결정 1 · GPU 게스트 수집 — 틀린 공용 계정 · vCenter 둘 · GPU VM 30대: 게스트 거부 ≤ 4(예전: VM 마다 1 — 30) · 다음 폴 0 · 식힘 뒤 주기도 0(굳은 끊김) · Windows VM 에 Linux 공용 계정을 쓰지 않음 · 건너뛴 VM 은 진단에 사유', { timeout: 300_000 }, async () => {
  fresh();
  const vcs = ['gpA', 'gpB'];
  const vms = [];
  for (const [k, vc] of vcs.entries()) for (let i = 0; i < 15; i++) vms.push(vmRow(vc, 5000 + k * 100 + i, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, host: `${vc}-h1` }));
  vms.push(vmRow('gpA', 5099, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, host: 'gpA-h1', name: 'gwin', guestOS: 'Microsoft Windows Server 2022 (64-bit)' }));
  const cr = { username: 'svcGPU', password: 'wrong' };
  world({ vcs, vms, gset: {} });
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', concurrency: 4, timeoutMs: 5000, vcenters: Object.fromEntries(vcs.map((vc) => [vc, { enabled: true, ...cr }])) }));
  store.snapshot = { ...store.get(), vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  GPU._setGpuTargetRandomForTest(() => 0.5);
  try {
    await quietly(() => GPU.pollGpuGuestOnce());
    const n1 = sv.rejByUser.svcGPU || 0;
    assert.ok(n1 >= 3 && n1 <= 4, `첫 폴 게스트 거부 ${n1}(상한 4)`);
    assert.equal(sv.vmCalls['vm-5099'], undefined, 'Windows GPU VM 에 Linux 공용 계정 — 게스트 호출 0(예전: 시도)');
    const diag = GPU.getGpuGuestDiag();
    const skipped = diag.vcenters.reduce((a, d) => a + (d.acctSkippedVms || 0), 0);
    assert.ok(skipped >= 25, `계정 판정으로 건너뛴 VM ${skipped}`);
    assert.ok(diag.vcenters.some((d) => d.results.some((x) => x.acctSkipped && /같은 게스트 계정/.test(x.error))), '진단 결과에 사유');
    assert.equal(GPU.gpuGuestStatus().lastRun.acctSkippedVms, skipped, '상태(lastRun)에도 장부로 건너뛴 VM 수');
    await quietly(() => GPU.pollGpuGuestOnce());
    assert.equal(sv.rejByUser.svcGPU, n1, '다음 폴 — 식힘 안 0');
    GPU._setGpuAcctClockForTest(() => Date.now() + 31 * T);
    try { await quietly(() => GPU.pollGpuGuestOnce()); } finally { GPU._setGpuAcctClockForTest(null); }
    assert.equal(sv.rejByUser.svcGPU, n1, '식힘 뒤 주기 — 굳은 끊김이 이어져 0(수동 회복)');
    assert.equal(kindAt('gpA', cr) || kindAt('gpB', cr), 'account', '계정 단위 기록 — 세 도구가 본다');
  } finally { GPU._setGpuTargetRandomForTest(null); }
});

test('결정 1 · GPU 게스트 수집 — 다른 도구(OS 보안 점검 실행기 등)가 낸 계정 끊김을 본다: 같은 계정이 끊긴 동안 GPU VM 을 건너뜀(예전: 장부 밖이라 VM 마다 시도)', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gpC';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 6000 + i, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, host: 'gpC-h1' }));
  const cr = { username: 'svcGPU2', password: 'wrong' };
  world({ vcs: [vc], vms, gset: {} });
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', concurrency: 4, timeoutMs: 5000, vcenters: { [vc]: { enabled: true, ...cr } } }));
  store.snapshot = { ...store.get(), vcenters: [{ id: vc, name: vc, status: 'connected' }], hosts: [{ id: `${vc}:host-1`, name: 'gpC-h1', vcenterId: vc, gpus: [{ mode: 'passthrough' }] }] };
  // 다른 도구가 같은 계정으로 다른 vCenter 둘에서 끊음(어디서도 안 통함)
  const other = ACCT.createAcctRun({ concurrency: 4, guard: gpuAuthGuard, stopDev: guestAccountStopDev, validate: async () => true });
  for (const [ovc, vm] of [['oX', 'o1'], ['oX', 'o2'], ['oY', 'o3'], ['oY', 'o4']]) await target(other, ovc, vm, cr, false);
  other.close();
  assert.equal(ACCT._ledgerOfForTest(cr).cut?.kind, 'nobasis');
  await quietly(() => GPU.pollGpuGuestOnce());
  assert.equal(sv.rejByUser.svcGPU2 || 0, 0, '식힘 안 — GPU VM 을 시도하지 않음');
  assert.equal(kindAt(vc, cr), 'account', '처음 보는 vCenter 에도 끊김 기록(D5)');
});

test('결정 1 · GPU 게스트 수집 — 게스트가 계정을 받아들였으면(nvidia-smi 출력을 읽지 못해도) 장부의 통함(통했던 VM 근거 · 깨끗한 통함) · VM 단위 기록은 남기지 않음', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gpD';
  const vms = Array.from({ length: 3 }, (_, i) => vmRow(vc, 6100 + i, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, host: 'gpD-h1' }));
  const cr = { username: 'svcGPU3', password: 'ok' };
  world({ vcs: [vc], vms, gset: {} });
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', concurrency: 2, timeoutMs: 5000, vcenters: { [vc]: { enabled: true, ...cr } } }));
  store.snapshot = { ...store.get(), vcenters: [{ id: vc, name: vc, status: 'connected' }], hosts: [{ id: `${vc}:host-1`, name: 'gpD-h1', vcenterId: vc, gpus: [{ mode: 'passthrough' }] }] };
  await quietly(() => GPU.pollGpuGuestOnce());   // 가짜 vCenter 의 결과 파일은 nvidia-smi 꼴이 아니다 — 수집은 실패하지만 게스트는 계정을 받아들였다
  const L = ACCT._ledgerOfForTest(cr);
  assert.ok(L?.anyOk, '장부가 통함을 봄(변이 P5 · logonAccepted 없음: 통함 없음)');
  assert.ok((L.good.get(vc) || []).length >= 1, '통했던 VM(확인 후보)');
  assert.equal(sv.rejByUser.svcGPU3 || 0, 0);
  for (const v of vms) assert.equal(gpuAuthGuard.peekAuthStop({ id: `vm|${vc}|${v.id}`, username: cr.username, password: cr.password }), null);
});

test('결정 1 · GPU 게스트 수집 — 장부 기억이 없어도(재시작 뒤) 계정 단위 기록을 본다: 확인된 끊김(account) 기록이 있으면 식힘이 지났어도 주기 수집이 그 계정의 VM 을 건너뜀(변이 P2)', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gpE';
  const vms = Array.from({ length: 4 }, (_, i) => vmRow(vc, 6200 + i, { gpu: { type: 'passthrough', passthrough: 1, count: 1 }, host: 'gpE-h1' }));
  const cr = { username: 'svcGPU4', password: 'bad' };
  world({ vcs: [vc], vms, gset: {} });
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', concurrency: 2, timeoutMs: 5000, vcenters: { [vc]: { enabled: true, ...cr } } }));
  store.snapshot = { ...store.get(), vcenters: [{ id: vc, name: vc, status: 'connected' }], hosts: [{ id: `${vc}:host-1`, name: 'gpE-h1', vcenterId: vc, gpus: [{ mode: 'passthrough' }] }] };
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  gpuAuthGuard.markAuthStopped(`acct|${vc}|${cr.username}`, { username: cr.username, password: cr.password }, ACCT.acctReason('confirmed', '앞선 실행'));
  GPU._setGpuAcctClockForTest(() => Date.now() + 61 * T);   // 기록은 한 시간 전 — 식힘(30분) 지남 · 장부 기억 없음(재시작과 같음)
  try { await quietly(() => GPU.pollGpuGuestOnce()); } finally { GPU._setGpuAcctClockForTest(null); }
  assert.equal(sv.rejByUser.svcGPU4 || 0, 0, '확인된 끊김 기록 — 주기는 시도하지 않음(수동 회복)');
  const d = GPU.getGpuGuestDiag().vcenters.find((x) => x.vcId === vc);
  assert.equal(d.acctSkippedVms, 4);
  assert.ok(d.results.every((x) => x.acctSkipped && /계정 단위로 멈춰/.test(x.error)));
});

test('계약 C11 — 실행기가 서비스의 회차 시작 기록(run · phase begin)에 retryStopped: true 를 싣는다(수동 전체 회차에 실렸을 때만 · 그 밖에는 칸 없음 — 서비스 runs 칸 · 보기는 S)', () => {
  const runner = stripComments(fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8'));
  assert.match(runner, /const retryRun = retryStopped === true && trigger === 'manual' && !selected;/, 'C8 과 같은 규칙(수동 전체 회차만)');
  assert.match(runner, /await call\('run', \{ phase: 'begin', id, trigger, actor, planned: sel\.targets\.length, skipped, \.\.\.\(retryRun \? \{ retryStopped: true \} : \{\}\) \}\);/, '실렸을 때만 칸');
  assert.match(runner, /retryStopped: retryRun, clientRef: clientRefOf\(clientRef\)/, '회차 객체(runnerStatus)도 같은 값');
  assert.ok(runner.indexOf('const retryRun') < runner.indexOf("phase: 'begin'"), '시작 기록 전에 정한다');
});

/* ══════════════════ 쓸어보기 ══════════════════ */
test('쓸어보기 — 다섯 도구의 통함에 VM id(후보는 사실) · 심층 검색 · GPU 게스트 수집도 장부 손잡이(createAcctRun)를 실행 끝에 닫는다 · 대상 준비 공용', () => {
  const src = (rel) => stripComments(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
  const files = { runner: src('../src/ossec/runner.js'), oss: src('../src/inventory/osScanner.js'), gs: src('../src/security/guestScanScheduler.js'), deep: src('../src/search/deepSearch.js'), gpu: src('../src/gpu/poller.js') };
  for (const [n, s] of Object.entries(files)) {
    // 14회차 R14-L2: GPU 게스트 수집은 게스트 작업으로 받아들인 VM 만 후보로(`gAcc ? { … vmId } : null` — SSH 로만 통한 VM 은 후보 없음)
    const calls = [...s.matchAll(/acct\.succeed\([^;]*?\{([^}]*)\}(?:\)| : null\))/g)];
    assert.ok(calls.length >= 1, `${n}: acct.succeed 호출`);
    for (const m of calls) assert.match(m[1], /\bvmId:/, `${n}: 통함에 vmId — ${m[0].slice(0, 120)}`);
  }
  assert.match(files.deep, /createAcctRun\(\{[\s\S]*?manual: true/, '심층 검색은 수동 실행 하나');
  assert.match(files.deep, /\} finally \{ acct\.close\(\); \}/);
  assert.match(files.deep, /isSystemVm\(v\)/); assert.match(files.deep, /guestCredsOf\(/); assert.match(files.deep, /shuffleTargets\(/);
  assert.match(files.deep, /await acct\.reject\(g, vcId, e\.message, v\.id\)/);
  assert.match(files.gpu, /createAcctRun\(\{/);
  assert.match(files.gpu, /\} finally \{ acct\.close\(\); await c\.logout\(\)/);
  assert.match(files.gpu, /isSystemVm\(v\)/); assert.match(files.gpu, /guestCredsOf\(/); assert.match(files.gpu, /shuffleTargets\(/);
  assert.match(files.gpu, /await acct\.reject\(g, vc\.id, err \|\| authFail\.message, v\.id\)/);
  assert.doesNotMatch(files.gpu, /onTools\.filter\(\(v\) => resolveVmCreds\(/, 'GPU 대상 고르기가 Linux 공용 계정을 Windows 에 쓰던 옛 줄 없음');
});

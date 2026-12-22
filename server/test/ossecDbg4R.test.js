/**
 * v3.78 OS 보안 점검 — 디버깅 4회차 R 묶음(반증 3회차: 중간 R3-A · R3-B · 낮음 R3-C~G) 회귀.
 *
 *  R3-A 정리(지우기) 사슬이 로그아웃 뒤에 도착하던 것 — 세션(VimSoapClient)이 맡은 뒷일(holdLogout)을 로그아웃 전에 끝낸다.
 *       **로그아웃을 아는 가짜 vCenter**(진짜 VimSoapClient 가 HTTP 로 붙는 SOAP 흉내 — 로그아웃 뒤 호출은 NotAuthenticated)로 게스트에 남는 것 0 을 센다.
 *  R3-B 일부 VM 만 계정을 거부하는 환경 — 계정 상태 기계(ossec/acctGate.js): 통했던 VM 으로 확인한 뒤 끊고 · vCenter 단위 '근거 없음' 정지 ·
 *       어디서도 통하지 않으면 거부 합 4 · 수동 전체 회차는 VM 정지 대상을 맨 뒤 · vCenter 안 순서 섞기(씨앗 고정).
 *  R3-C 상세 타입 없는 계정 거부(문구만)도 계정 거부로 · R3-D/E faillock 거짓 통과 꼴 · R3-G 살아남은 변이(A7 · A8 · D2).
 */
import './_isolateConfig.js';
import { pamTmpBase } from './_pamTmp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const SCR = await import('../src/ossec/script.js');
const PAR = await import('../src/ossec/parse.js');
const JDG = await import('../src/ossec/judge.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const ACCT = await import('../src/ossec/acctGate.js');
const { FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const GOPS = await import('../src/gpu/guestops.js');
const { VimSoapClient, LOGOUT_HOLD_MAX_MS } = await import('../src/vcenter/soapClient.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const { poolRun } = await import('../src/util/pool.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });

/* ── 로그아웃을 아는 가짜 vCenter(SOAP · HTTP) — 시험 등록 전에 띄운다 ───────────────────────────────── */
const unxml = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const ENV = (b) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>`;
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xsi:type="${type}"/></detail></soapenv:Fault>`);
/**
 * guest — 게스트 파일 상태(VM → Set(경로)) · sessions — 쿠키 → 살아 있나. latency — 호출마다 지연(ms).
 * 프로세스는 상태를 polls 번 물으면 끝난다. Windows 실행 줄(cmd)은 리다이렉트 경로를 읽어 출력 파일을 '만든다'.
 */
const soap = { latency: 0, polls: 2, guest: new Map(), sessions: new Map(), seq: 0, afterLogout: {}, procs: new Map(), pid: 100, outputs: new Map(), order: [], gpuCsv: '37, 12, 1000, 8000, Disabled, 55' };
const gfs = (vm) => { let g = soap.guest.get(vm); if (!g) { g = new Set(); soap.guest.set(vm, g); } return g; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const soapSrv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/up') { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => { soap.outputs.set(u.searchParams.get('k'), Buffer.concat(ch).toString()); res.writeHead(200); res.end(); }); return; }
  if (u.pathname === '/down') { const k = u.searchParams.get('k'); if (!soap.outputs.has(k)) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(soap.outputs.get(k)); }
  const ch = []; req.on('data', (c) => ch.push(c));
  req.on('end', async () => {
    const body = Buffer.concat(ch).toString();
    const op = /<soapenv:Body>\s*<(\w+)/.exec(body)?.[1] || /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    await sleep(soap.latency);
    let cookie = /vmware_soap_session="?([^";]+)/.exec(req.headers.cookie || '')?.[1];
    const head = { 'Content-Type': 'text/xml' };
    if (!cookie) { cookie = `s${soap.seq += 1}`; soap.sessions.set(cookie, true); head['Set-Cookie'] = `vmware_soap_session="${cookie}"; Path=/`; }
    soap.order.push(op);
    if (!soap.sessions.get(cookie)) { soap.afterLogout[op] = (soap.afterLogout[op] || 0) + 1; res.writeHead(500, head); return res.end(FAULT('NotAuthenticated', 'The session is not authenticated.')); }
    const vm = /<vm type="VirtualMachine">([^<]*)</.exec(body)?.[1] || '';
    const tag = (t) => unxml(new RegExp(`<${t}>([^<]*)</${t}>`).exec(body)?.[1] || '');
    const ok = (b) => { res.writeHead(200, head); res.end(ENV(b)); };
    if (op === 'Logout') { soap.sessions.set(cookie, false); return ok('<LogoutResponse/>'); }
    if (op === 'InitiateFileTransferToGuest') { const p = tag('guestFilePath'); gfs(vm).add(p); return ok(`<returnval>http://127.0.0.1:${soapSrv.address().port}/up?k=${encodeURIComponent(`${vm}|${p}`)}</returnval>`); }
    if (op === 'MakeDirectoryInGuest') { gfs(vm).add(tag('directoryPath')); return ok('<MakeDirectoryInGuestResponse/>'); }
    if (op === 'StartProgramInGuest') {
      const args = tag('arguments'); const pid = String(soap.pid += 1); soap.procs.set(pid, soap.polls);
      const outs = [...args.matchAll(/[12]>"?([^"\s;}]+)"?/g)].map((m) => m[1]);
      for (const o of outs) gfs(vm).add(o);
      const script = [...soap.outputs.entries()].reverse().find(([k]) => k.startsWith(`${vm}|`) && /\.(sh|bat)$/.test(k))?.[1] || '';
      const n = /N=([0-9a-f]{16})/.exec(script)?.[1];
      const out = outs.find((o) => /cmd\.out$|\.out$/.test(o));
      if (out) soap.outputs.set(`${vm}|${out}`, /nvidia-smi/.test(args) ? soap.gpuCsv : `OSSEC1 H nonce=${n} pid=1 os=linux uid=0 v=1\nOSSEC1 END`);
      return ok(`<returnval>${pid}</returnval>`);
    }
    if (op === 'ListProcessesInGuest') { const pid = tag('pids'); const n = soap.procs.get(pid) ?? 0; if (n <= 1) return ok(`<returnval><pid>${pid}</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>`); soap.procs.set(pid, n - 1); return ok(`<returnval><pid>${pid}</pid></returnval>`); }
    if (op === 'InitiateFileTransferFromGuest') { const p = tag('guestFilePath'); const k = `${vm}|${p}`; return ok(`<returnval><url>http://127.0.0.1:${soapSrv.address().port}/down?k=${encodeURIComponent(k)}</url><size>${Buffer.byteLength(soap.outputs.get(k) || '')}</size></returnval>`); }
    if (op === 'DeleteFileInGuest') { gfs(vm).delete(tag('filePath')); return ok('<DeleteFileInGuestResponse/>'); }
    if (op === 'DeleteDirectoryInGuest') { const d = tag('directoryPath'); for (const p of [...gfs(vm)]) if (p === d || p.startsWith(`${d}/`)) gfs(vm).delete(p); return ok('<DeleteDirectoryInGuestResponse/>'); }
    if (op === 'ValidateCredentialsInGuest') return ok('<ValidateCredentialsInGuestResponse/>');
    return ok(`<${op}Response/>`);
  });
});
const soapPort = await new Promise((r) => soapSrv.listen(0, '127.0.0.1', () => r(soapSrv.address().port)));
/** 진짜 VimSoapClient — 로그인 · 관리자 조회만 건너뛴다(그 밖의 호출 · 로그아웃 · 뒷일은 진짜). */
class TestVc extends VimSoapClient {
  constructor(vc) { super({ ...vc, host: `http://127.0.0.1:${soapPort}` }); }
  async login() { this.sc = { sessionManager: 'SessionManager', guestOperationsManager: 'gom' }; }
  async retrieveObjectProps() { return [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }]; }
}
const resetSoap = () => { soap.guest.clear(); soap.afterLogout = {}; soap.order = []; soap.outputs.clear(); soap.procs.clear(); };
const leftovers = () => { let n = 0; const by = {}; for (const [vm, s] of soap.guest) { n += s.size; if (s.size) by[vm] = [...s]; } return { n, by }; };
test.after(async () => { soapSrv.close(); RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 20000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const vmOf = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1];
const q = (view, params, detail = true) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail, params });
const rowsNamed = async (prefix) => (await q('targets', { limit: 5000 })).rows.filter((r) => String(r.name).startsWith(prefix));
const baseDeps = (o = {}) => ({ isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {} }, ...o });
const setCfg = async ({ conc = 4, enabled = false, sec = 60 } = {}) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled, schedule: c.schedule, concurrency: conc, targetTimeoutSec: sec } }); };
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });

/* ═════════ R3-A — 정리가 로그아웃 뒤로 밀리지 않는다 ═════════ */
test('R3-A OS 보안 점검(실제 실행기 + 실제 runGuestScript + 진짜 VimSoapClient) — vCenter 끝 대상들까지 게스트에 남는 것 0 · 로그아웃 뒤 호출 0(Linux · Windows)', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 4 });
  soap.latency = 20;
  for (const win of [false, true]) {
    resetSoap();
    const tag = `r3a${win ? 'w' : 'l'}-`;
    const VCS = Array.from({ length: 7 }, (_, i) => ({ id: `${tag}v${i + 1}`, host: 'x' }));
    const vms = []; for (const v of VCS) for (let i = 0; i < 5; i++) vms.push(vmOf(v.id, `${tag}${v.id}-${i}`, win ? { guestOS: 'Microsoft Windows Server 2019' } : {}));
    const creds = win ? { winUsername: 'Administrator', winPassword: 'p' } : { username: 'root', password: 'p' };
    RUN._setRunnerDepsForTest(baseDeps({ VimSoapClient: TestVc, loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
      loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, creds])) }),
      async runGuestScript(c, m, cr, s, o) { return GOPS.runGuestScript(c, m, cr, s, { ...o, pollMs: 50, timeoutMs: 3000 }); } }));
    await runOnce();
    const lo = leftovers();
    assert.deepEqual(soap.afterLogout, {}, `${win ? 'Windows' : 'Linux'}: 로그아웃 뒤에 간 호출 ${JSON.stringify(soap.afterLogout)}`);
    assert.equal(lo.n, 0, `${win ? 'Windows' : 'Linux'}: 게스트에 남은 것 ${lo.n} ${JSON.stringify(lo.by).slice(0, 300)}`);
    assert.equal((await rowsNamed(tag)).length, 35);
  }
  soap.latency = 0;
});

test('R3-A collectVmGpu(GPU 폴러와 같은 틀 — 로그인 → 풀 → 로그아웃) — 주기 5번 · Windows · 남는 .err 0', { timeout: 60_000 }, async () => {
  resetSoap(); soap.latency = 20;
  for (let cycle = 0; cycle < 5; cycle++) {
    const c = new TestVc({ id: 'gpu-vc', host: 'x' }); await c.login();
    try { await poolRun(['g-vm-1', 'g-vm-2', 'g-vm-3'], 3, (m) => quietly(() => GOPS.collectVmGpu(c, m, { username: 'Administrator', password: 'p' }, { isWindows: true, timeoutMs: 3000, pollMs: 50 }))); }
    finally { await c.logout(); }
  }
  assert.deepEqual(soap.afterLogout, {}); assert.equal(leftovers().n, 0, JSON.stringify(leftovers().by));
  soap.latency = 0;
});

test('R3-A 세션의 뒷일 — 로그아웃은 맡은 뒷일 뒤에 가고(기다리는 사이 새로 맡은 것도) · 끝난 뒷일은 빠지며 · 걸린 뒷일은 상한까지만 기다린다', { timeout: 30_000 }, async () => {
  resetSoap();
  const c = new TestVc({ id: 'hold-vc', host: 'x' }); await c.login();
  const del = (p) => c.callRaw(`<DeleteFileInGuest xmlns="urn:vim25"><_this type="GuestFileManager">fm</_this><vm type="VirtualMachine">vm-h</vm><filePath>${p}</filePath></DeleteFileInGuest>`);
  // 맡긴 뒷일이 끝나기 전 로그아웃을 부르고, 그 뒷일이 끝나면서 또 하나를 맡긴다
  const first = (async () => { await sleep(60); await del('/a'); c.holdLogout((async () => { await sleep(40); await del('/b'); })()); })();
  c.holdLogout(first);
  const t0 = Date.now(); await c.logout();
  assert.deepEqual(soap.order.filter((o) => o !== 'NotAuthenticated'), ['DeleteFileInGuest', 'DeleteFileInGuest', 'Logout'], `순서 ${soap.order.join(',')}`);
  assert.ok(Date.now() - t0 >= 90);
  assert.equal(c.heldCount(), 0, '끝난 뒷일은 빠진다');
  // 끝나지 않는 뒷일 — 상한까지만 기다리고 로그아웃은 간다
  resetSoap();
  const c2 = new TestVc({ id: 'hold-vc2', host: 'x' }); await c2.login();
  await c2.callRaw('<Ping xmlns="urn:vim25"/>');
  c2.holdLogout(new Promise(() => {}));
  const t1 = Date.now(); await c2.logout({ holdMaxMs: 150 });
  assert.ok(Date.now() - t1 < 2000, '걸린 뒷일이 로그아웃을 무한정 밀지 않는다');
  assert.equal(soap.order[soap.order.length - 1], 'Logout');
  assert.equal(LOGOUT_HOLD_MAX_MS, 15_000);
  // 맡긴 프라미스는 그대로 돌려준다(값 · 오류)
  assert.equal(await c.holdLogout(Promise.resolve(7)), 7);
  await assert.rejects(c.holdLogout(Promise.reject(new Error('x'))), /x/);
});

test('R3-A 정리 사슬 — 차례로 · 계정 거부면 나머지를 보내지 않는다(유지) · 세션에 맡겨 로그아웃이 기다린다 · 바깥 신호와 무관(ignoreExternal)', async () => {
  const log = []; const opts = [];
  let held = null;
  const c = {
    vc: { host: '127.0.0.1' }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    holdLogout(p) { held = p; return p; },
    callRaw: async (xml, o) => {
      const name = /^<(\w+)/.exec(xml)[1]; log.push(name); opts.push(o || null);
      if (name === 'InitiateFileTransferToGuest') return `<returnval>http://127.0.0.1:${soapPort}/up?k=chain</returnval>`;
      if (name === 'StartProgramInGuest') return '<returnval>7</returnval>';
      if (name === 'ListProcessesInGuest') return '<returnval><pid>7</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>';
      if (name === 'InitiateFileTransferFromGuest') return `<returnval><url>http://127.0.0.1:${soapPort}/down?k=none</url><size>0</size></returnval>`;
      if (name === 'DeleteFileInGuest') throw Object.assign(new Error('SOAP 500: x'), { fault: 'InvalidGuestLogin' });
      return '';
    },
  };
  await GOPS.runGuestScript(c, 'vm-1', { username: 'u', password: 'p' }, 'echo x\n', { timeoutMs: 2000, pollMs: 50 });
  assert.ok(held && typeof held.then === 'function', '정리 사슬을 세션에 맡긴다');
  await held;
  assert.deepEqual(log.filter((n) => /^Delete/.test(n)), ['DeleteFileInGuest'], '첫 지우기가 계정 거부 — 폴더 지우기를 보내지 않는다');
  const delOpt = opts[log.indexOf('DeleteFileInGuest')];
  assert.deepEqual(delOpt, { ignoreExternal: true, timeoutMs: GOPS.CLEANUP_CALL_TIMEOUT_MS }, '정리는 바깥 신호가 끊겨도 · 건별 시한');
});

/* ═════════ R3-B — 일부 VM 만 계정을 거부하는 환경 · 계정 상태 기계(acctGate) ═════════ */
// 보완 F3: 기본은 씨앗 2개 · vCenter 마다 25대(파일 25초 안 — CI 파일 시한 120초) · 전체 격자는 OSSEC_R3B_SEEDS=20 OSSEC_R3B_PER_VC=150(반증 크기)
const SEEDS = Math.max(1, Math.min(200, Number(process.env.OSSEC_R3B_SEEDS) || 2));
const PER_VC = Math.max(10, Math.min(500, Number(process.env.OSSEC_R3B_PER_VC) || 25));   // 반증은 150 — OSSEC_R3B_PER_VC=150 으로 같은 크기
const lcg = (seed) => { let s = seed % 2147483647 || 1; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; };
const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
/**
 * 혼합 환경 하네스 — 가짜 runGuestScript · validateGuestCreds 가 VM 마다(bad) · 계정마다(pwOk) 거부를 정한다. 계정이 실제로 받은 거부(st.rej) · 점검된 정상 VM(st.ok) 을 센다.
 * accounts: 'same'(네 vCenter 가 한 계정) · 'distinct'(vCenter 마다 다른 계정).
 */
function mixed({ tag, nVc = 4, perVc = PER_VC, bad = new Set(), accounts = 'same', pw = () => 'pw', pwOk = () => true, seed = 1 }) {
  const VCS = Array.from({ length: nVc }, (_, i) => ({ id: `${tag}v${i + 1}`, host: 'x' }));
  const vms = []; for (const v of VCS) for (let i = 0; i < perVc; i++) vms.push(vmOf(v.id, `${v.id}-${String(i).padStart(3, '0')}`));   // 이름 = <tag>v<n>-<번호>
  const st = { rej: 0, ok: 0, okBy: {}, calls: 0, badCalls: 0, checks: 0, order: [] };
  const nameOf = (m) => String(m).split(':').pop();
  const isBad = (nm) => bad.has(nm);
  const deps = baseDeps({
    random: lcg(seed),
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v, i) => [v.id, { username: accounts === 'same' ? `scan-${tag}` : `scan-${tag}-${i}`, password: pw() }])) }),
    async validateGuestCreds(c, m, cr) { st.checks += 1; if (isBad(nameOf(m)) || !pwOk(cr.password)) { st.rej += 1; throw authE(); } return true; },
    async runGuestScript(c, m, cr, text) {
      const nm = nameOf(m); st.calls += 1; st.order.push(nm);
      if (isBad(nm)) st.badCalls += 1;
      if (isBad(nm) || !pwOk(cr.password)) { st.rej += 1; throw authE(); }
      st.ok += 1; const vc = nm.slice(0, nm.lastIndexOf('-')); st.okBy[vc] = (st.okBy[vc] || 0) + 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  });
  const good = vms.filter((v) => !isBad(v.name)).length;
  return { VCS, vms, st, deps, good, reset: () => { st.rej = 0; st.ok = 0; st.okBy = {}; st.calls = 0; st.badCalls = 0; st.checks = 0; st.order = []; } };
}
const T = 60_000; const DAY = 24 * 60 * T;
const sched = (h, o = {}) => runOnce({ trigger: 'schedule', ...o });

test(`R3-B 혼합 환경(무작위 10% · 20% · 이름순 앞쪽 20% × 같은 계정 / vCenter 마다 다른 계정 · 씨앗 ${SEEDS}개) — 주기 1 부터 정상 VM 전부(첫 세 시도가 모두 거부인 vCenter 는 설계상 정지로 따로) · 다음 주기도 · 수동 뒤 주기는 전부`, { timeout: 900_000 }, async (t) => {
  await setCfg({ conc: 4, enabled: true });
  const fails = [];
  let designTotal = 0;
  for (let s = 1; s <= SEEDS; s++) {
    for (const pattern of ['r10', 'r20', 'front20']) {
      const accounts = s % 2 ? 'same' : 'distinct';
      const tag = `b${pattern}s${s}-`;
      const rnd = lcg(1000 + s * 7);
      const bad = new Set();
      // 이름 목록을 먼저 만들어 거부 VM 을 고른다
      const names = []; for (let i = 1; i <= 4; i++) for (let j = 0; j < PER_VC; j++) names.push(`${tag}v${i}-${String(j).padStart(3, '0')}`);
      for (const nm of names) {
        const j = Number(nm.slice(-3));
        if (pattern === 'r10' ? rnd() < 0.1 : pattern === 'r20' ? rnd() < 0.2 : j < Math.round(PER_VC * 0.2)) bad.add(nm);
      }
      gpuAuthGuard._resetForTest();
      const h = mixed({ tag, bad, accounts, pw: () => `pw-${tag}`, seed: s });
      assert.equal(h.vms.filter((v) => bad.has(v.name)).length, bad.size, '거부 VM 이름이 맞는다');
      assert.ok(bad.size > 0);
      RUN._setRunnerDepsForTest(h.deps);
      const base = Date.now();
      const steps = [['주기 1', () => sched(0)], ['31분 뒤 주기', () => sched(0, { now: () => base + 31 * T })], ['수동', () => runOnce({ now: () => base + 40 * T })], ['하루 뒤 주기', () => sched(0, { now: () => base + DAY })]];
      /*
       * 설계상 정지(보완 F 의 전체 격자에서 드러남 — 4회차부터 있던 설계): 그 계정이 그 vCenter 에서 통한 적 없이 **회차의 첫 세 시도가 모두 거부 VM** 이면
       * 그 vCenter 는 '근거 없음' 으로 멈추고, 주기 회차는 그 기록 때문에 그 vCenter 를 건너뛴다(수동 회차가 통하면 풀림). 거부 20% 면 vCenter 하나 · 회차 하나에
       * 약 0.8%. 이 경우만 따로 세어(designStops) 기대에서 빼고, 그 vCenter 의 시도가 정확히 셋(모두 거부)인지는 확인한다.
       */
      const designStops = new Set();
      const goodIn = (vcs) => h.vms.filter((v) => vcs.has(v.vcenterId) && !bad.has(v.name)).length;
      for (const [name, fn] of steps) {
        h.reset();
        const r = await fn();
        if (!r.ok) { fails.push(`${tag} ${name}: 시작 안 됨 ${r.reason}`); continue; }
        if (name === '주기 1') {
          for (const v of h.VCS) {
            const tried = h.st.order.filter((nm) => nm.startsWith(`${v.id}-`));
            if (!h.st.okBy[v.id] && tried.length === 3 && tried.every((nm) => bad.has(nm))) designStops.add(v.id);
          }
          designTotal += designStops.size;
        }
        // 10회차(사용자 결정 '다음 주기에 한 번 다시'): '31분 뒤 주기' 는 설계상 정지 vCenter 를 한 번 다시 시도한다 — 거부 VM 은 VM 정지로 건너뛰므로 정상 VM 전부
        const want = name === '주기 1' ? h.good - goodIn(designStops) : h.good;
        if (h.st.ok !== want) fails.push(`${tag}(${accounts}) ${name}: 정상 ${want} 중 ${h.st.ok} · 거부 ${h.st.rej} · 확인 ${h.st.checks}`);
        if (name !== '주기 1' && name !== '수동' && h.st.badCalls !== 0) fails.push(`${tag} ${name}: 주기 회차가 거부 VM 을 다시 시도 ${h.st.badCalls}`);
      }
    }
  }
  if (designTotal) t.diagnostic(`설계상 '근거 없음' 정지(첫 세 시도가 모두 거부 VM): vCenter ${designTotal}곳`);
  assert.deepEqual(fails, [], fails.slice(0, 10).join('\n'));
  await setCfg({ conc: 4, enabled: false });
});

test('R3-B 계정이 전부 틀림 — 한 회차 거부 로그온 ≤ 상한(vCenter 하나 3 · 둘 이상 4 · 동시 1 · 4 · 16 무관) · 이은 주기 · 수동(30분 안) 시도 0 · 암호를 고치면 자동 재개', { timeout: 120_000 }, async () => {
  for (const conc of [1, 4, 16]) {
    for (const nVc of [1, 4]) {
      await setCfg({ conc, enabled: true });
      gpuAuthGuard._resetForTest();
      const tag = `bwrong${conc}v${nVc}-`;
      let portal = `wrong-${tag}`;
      const h = mixed({ tag, nVc, perVc: 20, pw: () => portal, pwOk: (p) => p === `right-${tag}`, seed: conc * 10 + nVc });
      RUN._setRunnerDepsForTest(h.deps);
      const base = Date.now();
      await runOnce({ trigger: 'schedule' });
      const cap = nVc === 1 ? 3 : 4;
      assert.ok(h.st.rej <= cap, `동시 ${conc} · vCenter ${nVc}: 거부 ${h.st.rej} ≤ ${cap}`);
      assert.equal(h.st.checks, 0, '통한 VM 이 없으면 확인 호출 없음');
      // 10회차(사용자 결정 '다음 주기에 한 번 다시'): vCenter 하나뿐이면 끊김이 '근거 없음'(soft)이라 31분 뒤 주기가 **한 번** 다시 시도한다 — 추가 거부 ≤ 3 ·
      //   다시 거부되면 표지(다시 시도함)를 달고 그 뒤 주기는 0. vCenter 둘 이상이면 '어디서도 안 통함'(계정 전체 — 수동 회복)이라 31분 뒤 주기도 0.
      h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
      if (nVc === 1) { assert.ok(h.st.rej <= 3, `동시 ${conc} · vCenter 1: 한 번 다시의 추가 거부 ${h.st.rej} ≤ 3`); assert.equal(h.st.checks, 0); }
      else assert.equal(h.st.calls + h.st.checks, 0, `동시 ${conc} · vCenter ${nVc}: 이은 주기 회차 시도 0`);
      h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 63 * T });
      assert.equal(h.st.calls + h.st.checks, 0, `동시 ${conc} · vCenter ${nVc}: 그다음 주기 시도 0(다시 시도는 한 번)`);
      h.reset(); await runOnce({ now: () => base + 5 * T });
      // 5회차: vCenter 하나뿐이면 끊김이 '근거 없음' 정지로 끝난다 — 계정이 어디서도 안 통했으므로 수동도 30분 식힌다(R14 · runner vcCooling 머리말)
      assert.equal(h.st.calls + h.st.checks, 0, `동시 ${conc} · vCenter ${nVc}: 30분 안 수동 회차 시도 0(식힘)`);
      // 암호를 고침 — 자격이 바뀌면 자동 재개(주기)
      portal = `right-${tag}`;
      h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 64 * T });
      assert.equal(h.st.ok, nVc * 20, `동시 ${conc} · vCenter ${nVc}: 고친 뒤 전부 점검`);
      assert.equal(h.st.rej, 0);
    }
  }
  await setCfg({ conc: 4, enabled: false });
});

test('R3-B 회차 도중 계정이 잠김(통하다가 전부 거부) — 통했던 VM 으로 확인한 뒤 끊김 · 거부 ≤ max(3, 동시 수) + 확인 2 · 이은 주기 시도 0', { timeout: 120_000 }, async () => {
  for (const conc of [1, 4, 16]) {
    await setCfg({ conc, enabled: true });
    gpuAuthGuard._resetForTest();
    const tag = `block${conc}-`;
    let locked = false;
    const h = mixed({ tag, perVc: 30, pw: () => 'pw', pwOk: () => !locked, seed: conc });
    const orig = h.deps.runGuestScript;
    h.deps.runGuestScript = async (...a) => { if (h.st.calls === 20) locked = true; return orig(...a); };
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule' });
    assert.ok(h.st.rej <= Math.max(3, conc) + 2, `동시 ${conc}: 거부 ${h.st.rej}`);
    assert.ok(h.st.checks >= 1, '통했던 VM 으로 확인했다');
    assert.ok(VCSHasAcctRecord(h, 'pw'), '확인된 끊김 — 계정 정지 기록');
    h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
    assert.equal(h.st.calls + h.st.checks, 0, `동시 ${conc}: 이은 주기 시도 0`);
  }
  await setCfg({ conc: 4, enabled: false });
});
const VCSHasAcctRecord = (h, pw) => h.VCS.some((v) => gpuAuthGuard.peekAuthStop(guestAccountStopDev(v.id, { username: h.deps.loadGpuGuestSettings().vcenters[v.id].username, password: pw })));

test('R3-B 한 vCenter 만 공용 계정을 전부 거부 — 그 vCenter 만 멈추고 나머지 법인은 전부 점검 · 다음 주기도', { timeout: 120_000 }, async () => {
  for (const conc of [1, 4]) {
    await setCfg({ conc, enabled: true });
    gpuAuthGuard._resetForTest();
    const tag = `bsite${conc}-`;
    const names = []; for (let j = 0; j < 30; j++) names.push(`${tag}v1-${String(j).padStart(3, '0')}`);
    const h = mixed({ tag, perVc: 30, bad: new Set(names), seed: 5 + conc });
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule' });
    assert.equal(h.st.ok, 90, `동시 ${conc}: 나머지 세 vCenter 전부(${JSON.stringify(h.st.okBy)})`);
    assert.ok(h.st.rej <= 3 + 2, `거부 ${h.st.rej}`);
    // 10회차(사용자 결정): 31분 뒤 주기가 멈춘 vCenter 를 한 번 다시 — 거부 VM 셋은 VM 정지로 건너뛰고 새 VM 에서 추가 거부 ≤ 3 · 다시 멈춤(표지) · 그다음 주기는 0
    h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
    assert.equal(h.st.ok, 90); assert.ok(h.st.badCalls <= 3, `한 번 다시의 추가 거부 ${h.st.badCalls} ≤ 3`);
    h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 62 * T });
    assert.equal(h.st.ok, 90); assert.equal(h.st.badCalls, 0, '다시 시도를 쓴 vCenter 는 그다음 주기에 건너뜀');
  }
  await setCfg({ conc: 4, enabled: false });
});

test('R3-B 순서 — vCenter 안 대상은 회차마다 섞이고(씨앗 고정이면 같다) · 수동 전체 회차는 VM 정지 대상을 맨 뒤 · 대상 id 를 준 수동은 섞기만', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest();
  const tag = 'border-';
  const names = []; for (let j = 0; j < 4; j++) names.push(`${tag}v1-${String(j).padStart(3, '0')}`);
  const h = mixed({ tag, nVc: 1, perVc: 12, bad: new Set(names), seed: 3 });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce();
  const first = [...h.st.order];
  assert.notDeepEqual(first, [...first].sort(), '이름순이 아니다(섞임)');
  // 같은 씨앗이면 같은 순서
  const h2 = mixed({ tag, nVc: 1, perVc: 12, bad: new Set(names), seed: 3 });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(h2.deps); await runOnce();
  assert.deepEqual(h2.st.order, first);
  // 이제 거부 VM 넷에 VM 정지 기록이 있다 — 수동 전체 회차는 그 넷을 맨 뒤에
  // 10회차 C4: 맨 뒤에 시도하는 것은 '정지 대상도 다시 시도'(retryStopped) 를 골랐을 때다 — 기본은 건너뜀(아래 덧)
  const h3 = mixed({ tag, nVc: 1, perVc: 12, bad: new Set(names), seed: 99 });
  RUN._setRunnerDepsForTest(h3.deps); await runOnce({ retryStopped: true });
  const tail = h3.st.order.slice(-4).sort();
  assert.deepEqual(tail, [...names].sort(), `VM 정지 대상이 맨 뒤: ${h3.st.order.join(',')}`);
  // 덧(C4 기본): 고르지 않으면 VM 정지 넷은 시도하지 않는다
  const h3b = mixed({ tag, nVc: 1, perVc: 12, bad: new Set(names), seed: 99 });
  RUN._setRunnerDepsForTest(h3b.deps); await runOnce();
  assert.equal(h3b.st.badCalls, 0, `기본 수동 전체 — VM 정지 대상 시도 0: ${h3b.st.order.join(',')}`);
  assert.equal(h3b.st.order.length, 8, '나머지 여덟만');
  // 대상 id 를 준 수동('이 대상만 다시')은 앞당기거나 미루지 않고 섞기만 — 같은 씨앗이면 순서가 같고, VM 정지 대상이 맨 뒤로 모이지 않는다(이 씨앗에서)
  const h4 = mixed({ tag, nVc: 1, perVc: 12, bad: new Set(names), seed: 99 });
  const ids = h4.vms.map((v) => RUN.targetIdOf(v).id);
  RUN._setRunnerDepsForTest(h4.deps); const r4 = await runOnce({ targetIds: ids });
  assert.equal(r4.ok, true); assert.equal(h4.st.order.length, 12, '고른 대상 열둘을 모두 시도');
  assert.notDeepEqual(h4.st.order.slice(-4).sort(), [...names].sort(), `대상 id 를 준 수동은 미루지 않는다: ${h4.st.order.join(',')}`);
  await setCfg({ conc: 4 });
});

test('R3-B 상태 기계 단위 — 확인 결과별 전이 · 판정 못 함은 통한 적 없는 vCenter 에만 기록 · 어디서도 통하지 않으면 합 4', () => {
  const b = ACCT.createAcctBook({ concurrency: 4 });
  // 어디서도 통하지 않음 — vCenter 둘에서 거부가 섞여도 합 4 에서 끊김
  const g = b.of('k1');
  b.begin(g, 'A', {}); b.begin(g, 'B', {});
  const acts = ['A', 'B', 'A', 'B'].map((v) => b.reject(g, v));
  assert.equal(acts[2].tripAll, null);
  assert.deepEqual(acts[3].tripAll?.sort(), ['A', 'B']);
  assert.equal(b.blocked(g, 'A'), 'tripped');
  // vCenter 하나에서만 — 3 에서 그 vCenter 만
  const g2 = b.of('k2'); b.begin(g2, 'A', {});
  const r2 = [1, 2, 3].map(() => b.reject(g2, 'A'));
  assert.deepEqual(r2[2].vcStop, ['A']); assert.equal(r2[2].tripAll, null); assert.equal(b.blocked(g2, 'A'), 'vc-stopped'); assert.equal(b.blocked(g2, 'B'), null);
  // 통한 적 있음 — 연속 3 이면 확인 · 결과별
  for (const [res, want] of [['ok', null], ['rejected', 'tripped'], ['unknown', 'tripped']]) {
    const g3 = b.of(`k3-${res}`);
    const gen = b.begin(g3, 'A', {}); b.succeed(g3, 'A', gen, { vcId: 'A', moref: 'vm-1', creds: {} }); b.end(g3, 'A');
    b.begin(g3, 'C', {}); b.end(g3, 'C');   // C 에서도 이 키를 썼다(통한 적 없음)
    let a3 = null;
    for (let i = 0; i < 3; i++) { b.begin(g3, 'A', {}); a3 = b.reject(g3, 'A'); if (i < 2) b.end(g3, 'A'); }
    assert.equal(a3.confirm, true, '안에 다른 대상이 없으면 셋째 거부에서 바로 확인');
    assert.deepEqual(b.candidates(g3, 'A').map((x) => x.moref), ['vm-1']);
    const out = b.confirmed(g3, res);
    assert.equal(b.blocked(g3, 'A'), want, res);
    if (res === 'rejected') assert.deepEqual(out.tripAll.sort(), ['A', 'C']);
    if (res === 'unknown') assert.deepEqual(out.tripRun, ['C'], '판정 못 함 — 통한 적 있는 vCenter(A)에는 기록하지 않는다');
  }
  // 거부 뒤에 시작한 성공만 계정 단위 '통함'
  const g4 = b.of('k4'); const s0 = b.begin(g4, 'A', {}); b.reject(g4, 'A');
  assert.equal(b.succeed(g4, 'A', s0).accountClear, false);
  const s1 = b.begin(g4, 'A', {}); assert.equal(b.succeed(g4, 'A', s1).accountClear, true);
});

/* ═════════ 4회차 보완 F1 — '근거 없음' vCenter 정지가 안에 있는 대상의 성공을 기다린다 ═════════ */
/**
 * 계정이 vCenter A 에서 먼저 통해 문이 열린 뒤(동시 5) B 가 시작 — B 의 첫 4대가 함께 들어가고 그중 3대가 거부 VM(거부 3ms · 통과 40ms).
 * A 의 둘째 대상(0.4초)이 아직 안에 있다(확인할 세션이 살아 있게). last — B 의 넷째(000~002 다음 003)가 끝나는 꼴: ok · reject · tools(도구 꺼짐 — 거부 아닌 오류).
 */
function f1Harness({ tag, last = 'ok', perB = 12, allBad = false }) {
  const A = { id: `${tag}A`, host: 'x' }; const B = { id: `${tag}B`, host: 'x' };
  const vms = [vmOf(A.id, `${tag}A-000`), vmOf(A.id, `${tag}A-001`)];
  for (let i = 0; i < perB; i++) vms.push(vmOf(B.id, `${tag}B-${String(i).padStart(3, '0')}`));
  const bad = new Set(allBad ? vms.filter((v) => v.vcenterId === B.id).map((v) => v.name) : [0, 1, 2].map((i) => `${tag}B-00${i}`));
  if (!allBad && last === 'reject') bad.add(`${tag}B-003`);
  const st = { rej: 0, rejB: 0, ok: 0, okB: 0, checks: 0, calls: 0, callsB: 0 };
  const nameOf = (m) => String(m).split(':').pop();
  class DelayVc { constructor(vc) { this.vc = vc; } async login() { if (this.vc.id === B.id) await sleep(150); } async logout() {} }
  const deps = baseDeps({
    random: () => 0.999999,   // 섞기가 이름순 그대로(첫 4대 = 000~003)
    VimSoapClient: DelayVc,
    loadVcenterConfig: () => ({ vcenters: [A, B] }), getSnapshot: () => ({ vcenters: [A, B].map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: { [A.id]: { username: `scan-${tag}`, password: 'pw' }, [B.id]: { username: `scan-${tag}`, password: 'pw' } } }),
    async validateGuestCreds(c, m) { st.checks += 1; if (bad.has(nameOf(m))) { st.rej += 1; throw authE(); } return true; },
    async runGuestScript(c, m, cr, text) {
      const nm = nameOf(m); st.calls += 1; const inB = nm.startsWith(`${tag}B-`); if (inB) st.callsB += 1;
      if (bad.has(nm)) { await sleep(3); st.rej += 1; if (inB) st.rejB += 1; throw authE(); }
      if (last === 'tools' && nm === `${tag}B-003`) { await sleep(40); throw new Error('GuestOperationsUnavailable: guest operations agent not running'); }
      await sleep(nm === `${tag}A-001` ? 400 : 40);
      st.ok += 1; if (inB) st.okB += 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  });
  const goodB = vms.filter((v) => v.vcenterId === B.id && !bad.has(v.name)).length - (last === 'tools' && !allBad ? 1 : 0);
  const recB = () => !!gpuAuthGuard.peekAuthStop(guestAccountStopDev(B.id, { username: `scan-${tag}`, password: 'pw' }));
  return { A, B, st, deps, goodB, recB, reset: () => { for (const k of Object.keys(st)) st[k] = 0; } };
}

test('보완 F1 — 문이 열린 계정으로 B 의 첫 4대 중 3대가 거부여도 넷째가 통하면 B 는 멈추지 않는다(정상 VM 전부 · 기록 없음 · 다음 주기도 전부)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 5, enabled: true });
  gpuAuthGuard._resetForTest();
  const h = f1Harness({ tag: 'f1ok-' });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule' });
  assert.equal(h.st.okB, h.goodB, `B 정상 ${h.goodB} 중 ${h.st.okB} 점검(거부 ${h.st.rej} · 확인 ${h.st.checks})`);
  assert.equal(h.recB(), false, 'B 에 계정 정지 기록이 남지 않는다');
  assert.equal(h.st.rejB, 3, 'B 거부는 첫 4대 안의 셋뿐');
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
  assert.equal(h.st.okB, h.goodB, '다음 주기도 B 정상 VM 전부');
  assert.equal(h.st.rejB, 0, '다음 주기는 거부 VM(VM 정지 기록)을 건너뛴다');
  await setCfg({ conc: 4, enabled: false });
});

test('보완 F1 — 미룬 정지의 세 갈래(넷째가 통함 · 거부 · 도구 꺼짐) · B 전부 거부면 그대로 정지(거부 ≤ 이미 안에 있던 수) · 다음 주기 B 시도 0', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 5, enabled: true });
  for (const [name, o, stopped, rejCap] of [['통함', { last: 'ok' }, false, 3], ['거부', { last: 'reject' }, true, 4], ['도구 꺼짐', { last: 'tools' }, true, 3], ['B 전부 거부', { allBad: true }, true, 4]]) {
    gpuAuthGuard._resetForTest();
    const tag = `f1${name.length}${o.last || 'all'}-`;
    const h = f1Harness({ tag, ...o });
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule' });
    assert.equal(h.recB(), stopped, `${name}: B 정지 기록 ${h.recB()}`);
    assert.ok(h.st.rejB <= rejCap, `${name}: B 거부 ${h.st.rejB} ≤ ${rejCap}(이미 안에 있던 수)`);
    assert.ok(h.st.rej - h.st.rejB === 0, `${name}: 확인 호출은 통한 VM 으로만(거부 0)`);
    if (!stopped) assert.equal(h.st.okB, h.goodB, `${name}: B 정상 전부`);
    else assert.equal(h.st.okB, 0, `${name}: 멈춘 B 의 남은 대상은 시작하지 않는다`);
    // 10회차(사용자 결정 '다음 주기에 한 번 다시'): 31분 뒤 주기는 멈춘 B 를 한 번 다시 — 거부 VM 은 VM 정지로 건너뛰므로 추가 거부 ≤ 3. B 에 정상 VM 이 있으면 통해서 풀리고
    //   (기록 지움 · 정상 전부), B 전부 거부면 다시 멈춤(표지) — 그다음 주기 B 시도 0
    h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
    if (stopped) {
      assert.ok(h.st.rejB <= 3, `${name}: 한 번 다시의 추가 거부 ${h.st.rejB} ≤ 3`);
      const allBad = !!o.allBad;
      assert.equal(h.recB(), allBad, `${name}: 한 번 다시 뒤 B 기록 ${h.recB()}`);
      if (!allBad) assert.equal(h.st.okB, h.goodB, `${name}: 한 번 다시에 B 정상 전부`);
      h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 62 * T });
      if (allBad) assert.equal(h.st.callsB, 0, `${name}: 다시 시도를 쓴 뒤 주기 B 시도 0`);
      else assert.equal(h.st.rejB, 0, `${name}: 풀린 뒤 주기 — 거부 VM 은 VM 정지로 건너뜀`);
    }
  }
  await setCfg({ conc: 4, enabled: false });
});

test('보완 F1 상태 기계 단위 — 안에 다른 대상이 있으면 정지 · 확인을 미루고 마지막 end 에서 결정 · 미루는 동안 문은 1', () => {
  const b = ACCT.createAcctBook({ concurrency: 4 });
  for (const [name, finish, want] of [['통함', 'ok', null], ['거부', 'reject', 'vc-stopped'], ['다른 오류', 'end', 'vc-stopped']]) {
    const g = b.of(`f1u-${name}`);
    const s0 = b.begin(g, 'A', {}); b.succeed(g, 'A', s0, { vcId: 'A', moref: 'a', creds: {} }); b.end(g, 'A');
    assert.equal(g.ok, true);
    const gens = [0, 1, 2, 3].map(() => b.begin(g, 'B', {}));
    const acts = [0, 1, 2].map(() => b.reject(g, 'B', 'x'));
    assert.deepEqual(acts[2].vcStop, [], `${name}: 셋째 거부에서 바로 멈추지 않는다(넷째가 안에)`);
    assert.equal(acts[2].confirm, false, `${name}: 확인도 미룬다`);
    for (let i = 0; i < 3; i++) assert.deepEqual(b.end(g, 'B').vcStop, [], '아직 넷째가 안에');
    assert.equal(b.blocked(g, 'B'), null);
    let fin;
    if (finish === 'ok') { b.succeed(g, 'B', gens[3], { vcId: 'B', moref: 'b', creds: {} }); fin = b.end(g, 'B'); }
    else if (finish === 'reject') { fin = b.reject(g, 'B', 'x'); b.end(g, 'B'); }
    else fin = b.end(g, 'B');
    assert.equal(b.blocked(g, 'B'), want, name);
    assert.deepEqual(fin.vcStop, want ? ['B'] : [], name);
    assert.equal(fin.confirm, true, `${name}: 미룬 확인이 마지막에`);
    // 13회차 R13-M1: 확인 후보는 거부가 없던 vCenter(A)의 것 먼저 — 거부가 난 B 의 후보(b)는 B 가 바뀌었을 수 있어 계정 확인에 가장 약한 증거다(예전 기대 '같은 vCenter 먼저' 를 바꿈)
    assert.deepEqual(b.candidates(g, 'B').map((x) => x.moref), finish === 'ok' ? ['a', 'b'] : ['a'], '거부가 없던 vCenter 의 후보 먼저 · 거부한 vCenter 의 후보는 뒤');
  }
  // 미루는 동안 확인이 통해도 문을 넓히지 않는다
  const g = b.of('f1u-limit');
  const s0 = b.begin(g, 'A', {}); b.succeed(g, 'A', s0, { vcId: 'A', moref: 'a', creds: {} }); b.end(g, 'A');
  b.begin(g, 'B', {}); b.begin(g, 'B', {});
  b.reject(g, 'B'); b.reject(g, 'B'); b.begin(g, 'B', {}); b.reject(g, 'B');
  assert.ok(g.due.vcs.has('B'));
  b.confirmed(g, 'ok');
  let entered = 0; for (let i = 0; i < 3; i++) b.acquire(g).then(() => { entered += 1; });
  return new Promise((r) => setImmediate(r)).then(() => {
    assert.ok(g.active <= 1, `미룬 결정이 있는 동안 문은 1(active ${g.active})`);
  });
});

test('보완 F1 — 미룬 확인이 도는 동안(확인이 느림) 자리를 쥔다: 잠긴 계정 · 동시 4 · 확인 0.3초 → 거부 ≤ 안에 있던 4 + 확인 2', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'f1slow-';
  // 12번째 대상(잠기기 전에 시작 · 0.25초)이 안에 있는 동안 13번째부터 거부 — 셋째 거부의 확인은 12번째가 끝날 때(end)로 미뤄진다
  let seq = 0;
  const h = mixed({ tag, nVc: 1, perVc: 40, seed: 8 });
  h.deps.runGuestScript = async (c, m, cr, text) => {
    const n = ++seq; h.st.calls += 1;
    if (n > 12) { await sleep(60); h.st.rej += 1; throw authE(); }   // 13~15번째가 함께 들어가게(첫 거부가 돌아오기 전에 셋 다 시작)
    await sleep(n === 12 ? 400 : 20);
    h.st.ok += 1; return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
  };
  h.deps.validateGuestCreds = async () => { h.st.checks += 1; await sleep(300); if (seq > 12) { h.st.rej += 1; throw authE(); } return true; };
  RUN._setRunnerDepsForTest(h.deps);
  const r = await runOnce({ trigger: 'schedule' });
  assert.equal(r.ok, true, `회차 시작 ${r.reason}`);
  assert.ok(h.st.checks >= 1, `확인했다(시도 ${h.st.calls} · 거부 ${h.st.rej})`);
  assert.ok(h.st.rej <= 4 + 2, `거부 ${h.st.rej}(시도 ${h.st.calls} · 확인 ${h.st.checks})`);
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ 4회차 보완 F2 — 수동 전체 회차는 계정 정지 기록이 있는 vCenter 를 뒤로 ═════════ */
test('보완 F2 — 앞 두 vCenter 만 공용 계정이 틀림(기록 있음 · 정상 vCenter 는 로그인이 느림) → 수동 회차가 뒤 vCenter 를 전부 점검 · 앞 두 곳은 각각 거부 ≤ max(3, 동시 수)로 그 vCenter 만 멈춤', { timeout: 60_000 }, async (t) => {
  for (const conc of [1, 4]) {
    await setCfg({ conc });
    gpuAuthGuard._resetForTest();
    const tag = `f2c${conc}-`;
    const VCS = Array.from({ length: 6 }, (_, i) => ({ id: `${tag}v${i + 1}`, host: 'x' }));
    const badVc = new Set([VCS[0].id, VCS[1].id]);
    const vms = []; for (const v of VCS) for (let i = 0; i < 6; i++) vms.push(vmOf(v.id, `${v.id}-${i}`));
    const cr = { username: `scan-${tag}`, password: 'pw' };
    const st = { ok: 0, rejBy: {}, checks: 0 };
    class SlowGoodVc { constructor(vc) { this.vc = vc; } async login() { if (!badVc.has(this.vc.id)) await sleep(200); } async logout() {} }
    RUN._setRunnerDepsForTest(baseDeps({
      random: () => 0.999999, VimSoapClient: SlowGoodVc,
      loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
      loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, cr])) }),
      async validateGuestCreds() { st.checks += 1; return true; },
      async runGuestScript(c, m, cr2, text) {
        const nm = String(m).split(':').pop(); const vc = nm.slice(0, nm.lastIndexOf('-'));
        if (badVc.has(vc)) { await sleep(3); st.rejBy[vc] = (st.rejBy[vc] || 0) + 1; throw authE(); }
        await sleep(20); st.ok += 1;
        return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
      },
    }));
    // 지난 회차(40분 전 — 식힘 밖)에 앞 두 vCenter 에 계정 정지 기록
    const base = Date.now();
    for (const id of badVc) { const ad = guestAccountStopDev(id, cr); gpuAuthGuard.markAuthStopped(ad.id, ad, '시험 — 지난 회차의 계정 거부'); }
    await runOnce({ now: () => base + 40 * T });
    t.diagnostic(`동시 ${conc}: 점검 ${st.ok} · 거부 ${JSON.stringify(st.rejBy)} · 확인 ${st.checks}`);
    assert.equal(st.ok, 24, `동시 ${conc}: 뒤 네 vCenter 의 24대 전부(점검 ${st.ok} · 거부 ${JSON.stringify(st.rejBy)})`);
    assert.ok(Object.keys(st.rejBy).every((id) => badVc.has(id)), '거부는 앞 두 vCenter 에서만');
    for (const id of badVc) assert.ok((st.rejBy[id] || 0) <= Math.max(3, conc), `동시 ${conc}: ${id} 거부 ${st.rejBy[id]} ≤ ${Math.max(3, conc)}`);
    for (const v of VCS.slice(2)) assert.equal(gpuAuthGuard.peekAuthStop(guestAccountStopDev(v.id, cr)), null, `${v.id} 에는 기록이 없다`);
  }
  await setCfg({ conc: 4 });
});

test('보완 F2 순서 열쇠 — 계정 정지 기록이 첫째(뒤로) · 상한으로 못 돈 vCenter 가 둘째(같은 무리 안에서 앞으로) · 나머지는 들어온 순서', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(RUN.orderVcenters(ids), ids);
  assert.deepEqual(RUN.orderVcenters(ids, { unfinished: new Set(['d']) }), ['d', 'a', 'b', 'c', 'e']);
  assert.deepEqual(RUN.orderVcenters(ids, { acctStopped: new Set(['a', 'b']) }), ['c', 'd', 'e', 'a', 'b']);
  // 기록이 있고 상한으로 못 돈 vCenter(b)는 기록 없는 무리 뒤 · 기록 있는 무리 안에서는 앞
  assert.deepEqual(RUN.orderVcenters(ids, { acctStopped: new Set(['a', 'b']), unfinished: new Set(['b', 'e']) }), ['e', 'c', 'd', 'b', 'a']);
});

/* ═════════ 4회차 보완 F4 — 확인 호출의 시한 ═════════ */
test('보완 F4 확인 호출 — 건별 시한(기본 GUEST_VALIDATE_TIMEOUT_MS < 세션 뒷일 상한) · 시한 초과는 계정 거부가 아니다(진짜 VimSoapClient)', { timeout: 30_000 }, async () => {
  assert.ok(GOPS.GUEST_VALIDATE_TIMEOUT_MS > 0 && GOPS.GUEST_VALIDATE_TIMEOUT_MS < LOGOUT_HOLD_MAX_MS);
  const opts = [];
  await GOPS.validateGuestCreds({ callRaw: async (x, o) => { opts.push(o); return ''; } }, 'vm-1', { username: 'u', password: 'p' }, { authManager: 'am' });
  assert.deepEqual(opts, [{ timeoutMs: GOPS.GUEST_VALIDATE_TIMEOUT_MS }]);
  resetSoap(); soap.latency = 400;
  const c = new TestVc({ id: 'f4-vc', host: 'x' }); await c.login();
  const t0 = Date.now();
  const err = await GOPS.validateGuestCreds(c, 'vm-1', { username: 'u', password: 'p' }, { timeoutMs: 100 }).then(() => null, (e) => e);
  soap.latency = 0;
  assert.ok(err, '시한을 넘기면 던진다');
  assert.ok(Date.now() - t0 < 380, `시한에서 끊긴다(${Date.now() - t0}ms)`);
  assert.notEqual(err.authFailed, true, '시한 초과는 계정 거부가 아니다');
  await c.logout();
});

test('보완 F4 — 회차 도중 잠김 + 확인이 둘 다 시한 초과 → 판정 못 함(그 회차만 끊김 · 확인 2번 · 계정 식힘으로 이은 주기 시도 0)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest();
  const tag = 'f4lock-';
  let locked = false;
  const h = mixed({ tag, nVc: 2, perVc: 20, pw: () => 'pw', pwOk: () => !locked, seed: 4 });
  const orig = h.deps.runGuestScript;
  h.deps.runGuestScript = async (...a) => { if (h.st.calls === 10) locked = true; return orig(...a); };
  h.deps.validateGuestCreds = async () => { h.st.checks += 1; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); };
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule' });
  assert.equal(h.st.checks, ACCT.CONFIRM_TRIES, `확인 ${h.st.checks}번(통했던 VM 둘)`);
  assert.ok(h.st.rej <= 3, `거부 ${h.st.rej} ≤ 3(동시 1)`);
  assert.equal(h.st.calls, 13, '잠긴 뒤 셋째 거부에서 그 회차가 끊긴다(더 시도하지 않음)');
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 5 * T });
  assert.equal(h.st.calls + h.st.checks, 0, '계정 식힘 — 이은 주기 시도 0');
  await setCfg({ conc: 4, enabled: false });
});

/* ═════════ R3-C · R3-G ═════════ */
test('R3-C 상세 타입 없는 계정 거부(그 문장만)도 계정 거부 · 다른 문구는 아니다', () => {
  assert.equal(GOPS.isGuestLoginFault(new Error('SOAP 500: Failed to authenticate with the guest operating system using the supplied credentials.')), true);
  assert.equal(GOPS.isGuestLoginFault(new Error('SOAP 500: authentication failed for vCenter')), false);
  assert.equal(GOPS.isGuestLoginFault(new Error('SOAP 500: The guest operations agent could not be contacted.')), false);
  assert.equal(GOPS.isGuestLoginFault(Object.assign(new Error('x'), { fault: 'InvalidGuestLogin' })), true);
});

test('R3-G collectVmGpu — 결과 받기 · 오류 받기 단계의 계정 거부도 그 자리에서 멈춘다(그 뒤 호출 0)', async () => {
  for (const at of ['out', 'err']) {
    const log = [];
    let dl = 0;
    const c = {
      vc: { host: `127.0.0.1:${soapPort}` }, sc: { guestOperationsManager: 'gom' },
      retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
      callRaw: async (xml) => {
        const name = /^<(\w+)/.exec(xml)[1]; log.push(name);
        if (name === 'StartProgramInGuest') return '<returnval>7</returnval>';
        if (name === 'ListProcessesInGuest') return '<returnval><pid>7</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>';
        if (name === 'InitiateFileTransferFromGuest') {
          dl += 1;
          if ((at === 'out' && dl === 1) || (at === 'err' && dl === 2)) throw Object.assign(new Error('SOAP 500'), { fault: 'InvalidGuestLogin' });
          return `<returnval><url>http://127.0.0.1:${soapPort}/down?k=none</url><size>0</size></returnval>`;
        }
        return '';
      },
    };
    await assert.rejects(quietly(() => GOPS.collectVmGpu(c, 'vm-1', { username: 'u', password: 'p' }, { isWindows: false, timeoutMs: 2000, pollMs: 50 })), (e) => e.authFailed === true && e.guestAuth === true, at);
    const i = log.lastIndexOf('InitiateFileTransferFromGuest');
    assert.deepEqual(log.slice(i + 1), [], `${at} 거부 뒤 보낸 호출: ${log.slice(i + 1).join(',')}`);
  }
});

test('R3-G 서비스 상태 — 실패 뒤 서비스가 답한 오류(answered)가 오면 up 은 true(살아서 답했다 — 순번을 올린다)', async () => {
  CLI._resetOssecClientForTest();
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg4r-nosvc-'));
  await CLI.ossecCall('health', {}, { configDir: empty }).catch(() => {});
  assert.equal(CLI.serviceStatus().up, false);
  await CLI.ossecCall('nope', {}).catch((e) => { assert.equal(e.answered, true); });
  assert.equal(CLI.serviceStatus().up, true);
});

/* ═════════ R3-D · R3-E — faillock 거짓 통과 꼴(실제 sh) ═════════ */
let lastStderr = '';
function runLinux({ files: fsx = {}, dirs = [], shell = ['sh'], binDir = null } = {}) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg4r-sh-'));
  let s = SCR.buildLinuxScript({ nonce: '0123456789abcdef' });
  if (process.getuid?.() === 0) s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
  s = s.split('/etc/pam.d').join(path.join(d, 'pamd')).split('/etc/security/faillock.conf').join(path.join(d, 'faillock.conf'));
  if (binDir) { const before = s; s = s.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH', `PATH=${binDir}:/usr/sbin:/usr/bin:/sbin:/bin:$PATH`); assert.notEqual(s, before, '스크립트의 PATH 줄을 찾지 못함'); }
  for (const rel of dirs) fs.mkdirSync(path.join(d, rel), { recursive: true });
  for (const [rel, body] of Object.entries(fsx)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body.split('@D@').join(d)); }
  const f = path.join(d, 's.sh'); fs.writeFileSync(f, s);
  const r = spawnSync(shell[0], [...shell.slice(1), f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  lastStderr = String(r.stderr || '');
  return r.stdout;
}
const judge03 = (out) => JDG.judgeTarget(PAR.parseOutput(out, { os: 'linux', nonce: '0123456789abcdef' }), { os: 'linux', now: Date.UTC(2026, 11, 7, 12, 0) }).find((i) => i.id === 'L-AC-03');

test('R3-D · R3-E faillock — 파일 하나에만 deny=3(다른 파일은 conf 20) · PAM 줄 주석 안의 deny=3 · deny = 3 뒤 deny = 20 attempts 는 통과가 아니다 · conf= 가 기본 파일이면 읽는다 · -auth 줄 · tally 줄의 deny 없음', { skip: process.platform !== 'linux' }, () => {
  const F = 'auth required pam_faillock.so preauth silent';
  const cases = [
    ['① 파일 하나에만 deny=3 · 다른 파일 faillock.conf 20', { 'pamd/system-auth': `${F} deny=3\n`, 'pamd/password-auth': `${F}\n`, 'faillock.conf': 'deny = 20\n' }, 'fail', /20/],
    ['① 대조 — 둘 다 deny=3', { 'pamd/system-auth': `${F} deny=3\n`, 'pamd/password-auth': `${F} deny=3\n`, 'faillock.conf': 'deny = 20\n' }, 'pass', /3/],
    ['① 파일 하나에만 deny=3 · 다른 파일 · faillock.conf 없음(기본 3)', { 'pamd/system-auth': `${F} deny=3\n`, 'pamd/password-auth': `${F}\n` }, 'pass', /3/],
    ['② PAM 줄 주석 안의 deny=3', { 'pamd/system-auth': `${F} # deny=3\n`, 'faillock.conf': 'deny = 20\n' }, 'fail', /20/],
    ['③ deny = 3 뒤 deny = 20 attempts', { 'pamd/system-auth': `${F}\n`, 'faillock.conf': 'deny = 3\ndeny = 20 attempts\n' }, 'unread', null],
    ['③ deny = 20abc 하나', { 'pamd/system-auth': `${F}\n`, 'faillock.conf': 'deny = 20abc\n' }, 'unread', null],
    ['E conf= 가 기본 파일', { 'pamd/system-auth': `${F} conf=@D@/faillock.conf\n`, 'faillock.conf': 'deny = 5\n' }, 'pass', /5/],
    ['E conf= 가 다른 파일', { 'pamd/system-auth': `${F} conf=/etc/other.conf\n`, 'faillock.conf': 'deny = 5\n' }, 'unread', null],
    ['-auth 줄도 잠금 줄', { 'pamd/system-auth': `-auth required pam_faillock.so preauth deny=4\n` }, 'pass', /4/],
    ['tally2 줄 하나는 deny 없음(잠그지 않음)', { 'pamd/system-auth': 'auth required pam_tally2.so deny=3\n', 'pamd/password-auth': 'auth required pam_tally2.so onerr=fail\n' }, 'fail', /0/],
    // 5회차 R4-L5
    ['R4-L5 ① password-auth 에 잠금 모듈이 아예 없음', { 'pamd/system-auth': `${F} deny=5\nauth sufficient pam_unix.so\n`, 'pamd/password-auth': 'auth sufficient pam_unix.so\nauth required pam_deny.so\n' }, 'fail', /password-auth/],
    ['R4-L5 ① 대조 — password-auth 가 system-auth 를 include', { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/password-auth': 'auth include system-auth\n' }, 'pass', /5/],
    ['R4-L5 ① 대조 — 두 스택 모두 잠금', { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/password-auth': `${F} deny=5\n` }, 'pass', /5/],
    ['R4-L5 ② 줄을 \\ 로 이어 다음 줄에 deny=20', { 'pamd/system-auth': `${F} \\\n    deny=20\n`, 'pamd/password-auth': `${F} \\\n deny=20\n` }, 'fail', /20/],
    ['R4-L5 ② 이어 쓴 줄 · deny=4', { 'pamd/system-auth': `auth required \\\n pam_faillock.so preauth deny=4\n` }, 'pass', /4/],
    // 6회차 R5-L1 — 로그인이 실제로 쓰는 스택을 따라간다
    ['R5-L1 ① sshd → password-auth → 셋째 파일 → system-auth(잠금)', { 'pamd/sshd': 'auth substack password-auth\n', 'pamd/password-auth': 'auth include remote-common\n', 'pamd/remote-common': 'auth include system-auth\n', 'pamd/system-auth': `${F} deny=5\n` }, 'pass', /5/],
    ['R5-L1 ② 쓰지 않는 빈 password-auth(sshd 는 system-auth)', { 'pamd/sshd': 'auth include system-auth\n', 'pamd/password-auth': '', 'pamd/system-auth': `${F} deny=5\n` }, 'pass', /5/],
    ['R5-L1 ② sshd 파일 없음 · password-auth 에 auth 줄 없음', { 'pamd/password-auth': '# nothing\n', 'pamd/system-auth': `${F} deny=5\n` }, 'pass', /5/],
    ['R5-L1 sshd 사슬에 잠금 없음', { 'pamd/sshd': 'auth substack password-auth\n', 'pamd/password-auth': 'auth sufficient pam_unix.so\n', 'pamd/system-auth': `${F} deny=5\n` }, 'fail', /sshd/],
    ['R5-L1 Debian sshd @include common-auth', { 'pamd/sshd': '@include common-auth\n', 'pamd/login': '@include common-auth\n', 'pamd/common-auth': `${F} deny=4\n` }, 'pass', /4/],
    ['R5-L1 sshd 사슬이 없는 파일을 가리킴 → 못 읽음(거짓 실패 아님)', { 'pamd/sshd': 'auth substack missing-stack\n', 'pamd/system-auth': `${F} deny=5\n` }, 'unread', null],
    ['R5-L1 로컬(login) 사슬에 잠금 없음', { 'pamd/login': 'auth sufficient pam_unix.so\n', 'pamd/system-auth': `${F} deny=5\n` }, 'fail', /login/],
    ['R5-L1 순환 include 는 깊이 상한에서 멈춤(못 읽음)', { 'pamd/sshd': 'auth include loop-a\n', 'pamd/loop-a': 'auth include loop-b\n', 'pamd/loop-b': 'auth include loop-a\n', 'pamd/system-auth': `${F} deny=5\n` }, 'unread', null],
    // 7회차 R6-L2 · R6-L3
    ['R6-L2 include 대상이 폴더 → 못 읽음(실패 아님 · stderr 없음)', { 'pamd/sshd': 'auth include adir\n', 'pamd/system-auth': `${F} deny=5\n`, '@dirs': ['pamd/adir'] }, 'unread', null],
    ['R6-L3 깊이 9 사슬(순환 아님)의 끝에만 잠금 → 못 읽음(깊이 상한 8)', { 'pamd/sshd': 'auth include c1\n', ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`pamd/c${i}`, `auth include c${i + 1}\n`])), 'pamd/c9': `${F} deny=5\n`, 'pamd/system-auth': `${F} deny=5\n` }, 'unread', null],
    ['R6-L3 대조 — 깊이 8 사슬의 끝에 잠금 → 통과', { 'pamd/sshd': 'auth include c1\n', ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`pamd/c${i}`, `auth include c${i + 1}\n`])), 'pamd/c8': `${F} deny=5\n`, 'pamd/system-auth': `${F} deny=5\n` }, 'pass', /5/],
    ['R6-L3 사슬 안 파일이 20,000줄을 넘고 그 뒤에 잠금 → 못 읽음(줄 수 상한)', { 'pamd/sshd': `${'# filler\n'.repeat(20_001)}${F} deny=5\n`, 'pamd/system-auth': `${F} deny=5\n` }, 'unread', null],
    ['R6-L3 login 이 없으면 로컬은 system-auth — 거기 잠금 없음 → 실패(system-auth)', { 'pamd/password-auth': `${F} deny=5\n`, 'pamd/system-auth': 'auth sufficient pam_unix.so\n' }, 'fail', /system-auth/],
  ];
  const got = [];
  for (const [name, fsx0, want, re] of cases) {
    const { '@dirs': dirs = [], ...fsx } = fsx0;
    const it = judge03(runLinux({ files: fsx, dirs }));
    if (dirs.length) assert.doesNotMatch(lastStderr, /directory/i, `${name}: stderr ${lastStderr.slice(0, 200)}`);
    got.push(`${name}: ${it.result}(${it.observed || ''})`);
    assert.equal(it.result, want, `${name}: ${it.result} ${it.observed}`);
    if (re) assert.match(String(it.observed || ''), re, name);
  }
});

test('R6-L2 — include 이름을 셸로 넘기기 전에 글자를 본다: 작은따옴표 · $ 가 든 이름은 실행되지 않고 못 읽음', { skip: process.platform !== 'linux' }, () => {
  const mark = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg4r-mark-'));
  try {
    const target = path.join(mark, 'pwned');
    const evil = `x';touch$` + `{IFS}${target};'`;
    const F = 'auth required pam_faillock.so preauth silent';
    const it = judge03(runLinux({ files: { 'pamd/sshd': `auth include ${evil}\n`, 'pamd/system-auth': `${F} deny=5\n` } }));
    assert.equal(fs.existsSync(target), false, '이름 안의 명령이 실행되지 않는다');
    assert.equal(it.result, 'unread', `${it.result} ${it.observed}`);
  } finally { try { fs.rmSync(mark, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ═════════ 8회차 R7-L1 — faillock 사슬 걷기의 남은 변이(Q4 · Q12 · Q6 · Q10) ═════════ */
const SHELLS = [['dash', ['sh']], ['bash --posix', ['bash', '--posix']]];
const hasBash = spawnSync('bash', ['--version']).status === 0;
const hasPy = spawnSync('python3', ['-V']).status === 0;
/**
 * 9회차(반증 8회차 관찰): 도구가 없을 때 말없이 건너뛰지 않는다 — CI(process.env.CI)에서는 건너뛰지 않고 까닭을 말하며 실패, 개발 기계에서는 까닭을 붙여 건너뜀.
 * @param {string|false} missing 없는 것의 설명(있으면 false)
 */
const needTool = (missing) => (missing && !process.env.CI ? missing : false);
const failIfMissingInCi = (missing) => { if (missing && process.env.CI) assert.fail(`CI 에서 이 시험에 필요한 것이 없음: ${missing} — 건너뛰지 않고 실패(설치하거나 시험을 고칠 것)`); };

test('Q4 — 이름 글자 검사는 앞 · 끝 모두 맞춤: 주입이 앞(끝이 허용 글자) · 가운데 · 끝에 있어도 실행되지 않고 못 읽음(dash · bash --posix)', { skip: process.platform !== 'linux' }, () => {
  const F = 'auth required pam_faillock.so preauth silent';
  for (const [label, shell] of SHELLS) {
    if (shell[0] === 'bash' && !hasBash) { failIfMissingInCi('bash'); continue; }
    const mark = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg4r-q4-'));
    try {
      const M = (k) => path.join(mark, `m-${k}`);
      const forms = {
        // 앞에 주입 · 끝은 허용 글자(뒤 맞춤만으로는 걸리지 않는 꼴 — 반증 Q4)
        head: `x';touch$` + `{IFS}${M('head')};echo$` + `{IFS}'y`,
        // 가운데(앞 · 끝 모두 허용 글자)
        mid: `a';touch$` + `{IFS}${M('mid')};'b`,
        // 끝(끝이 작은따옴표)
        tail: `x';touch$` + `{IFS}${M('tail')};'`,
        // 명령 치환 · 백틱(앞뒤 허용 글자)
        subst: `a$(touch$` + `{IFS}${M('subst')})b`,
        tick: `a\`touch$` + `{IFS}${M('tick')}\`b`,
      };
      for (const [k, name] of Object.entries(forms)) {
        const it = judge03(runLinux({ shell, files: { 'pamd/sshd': `auth include ${name}\n`, 'pamd/system-auth': `${F} deny=5\n` } }));
        assert.equal(fs.existsSync(M(k)), false, `${label} · ${k}: 이름 안의 명령이 실행됨`);
        assert.equal(it.result, 'unread', `${label} · ${k}: ${it.result} ${it.observed}`);
      }
    } finally { try { fs.rmSync(mark, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  }
});

/** 이 기계의 awk — 실경로 · 판(출력에 남김: 러너(GitHub ubuntu)는 gawk 일 수 있고 이 기계는 mawk). */
const awkInfo = () => {
  const real = spawnSync('sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
  let resolved = real; try { resolved = fs.realpathSync(real); } catch { /* 그대로 */ }
  const ver = (spawnSync(real, ['-W', 'version'], { encoding: 'utf8' }).stdout || spawnSync(real, ['--version'], { encoding: 'utf8' }).stdout || '').split('\n')[0].trim();
  return { real, resolved, ver };
};
/**
 * awk 감싸개(10회차 — CI 의 Q12 실패): 사슬 걷기 프로그램(`function walk(`)의 `system(` 을 시험 함수로 바꿔 정한 값(rc)을 돌려주게 하고 진짜 awk 로 넘긴다.
 * 그 밖의 awk 호출은 그대로. awk 종류(mawk · gawk · busybox)와 셸에 기대지 않고 'system() 이 0 · 1 이 아닌 값' 을 확정적으로 만든다.
 */
function awkShim(rc) {
  const dir = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg4r-awk-'));
  const { real } = awkInfo();
  assert.ok(real.startsWith('/'), `진짜 awk 를 찾지 못함: ${real}`);
  const shim = [
    '#!/bin/sh',
    'for a do',
    '  shift',
    '  case $a in',
    "    *'function walk('*) a=\"$(printf '%s' \"$a\" | sed 's/system(/q12sys(/g')",
    `function q12sys(c) { return ${rc} }\" ;;`,
    '  esac',
    '  set -- "$@" "$a"',
    'done',
    `exec ${real} "$@"`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'awk'), shim, { mode: 0o755 });
  return dir;
}

// 10회차 R(남긴 것 4 · 사용자 결정 '고칠 수 있음'): 사슬 걷기는 awk 의 system("test -f …") 을 쓰지 않는다 — 셸이 보통 파일 목록(RL)을 먼저 만들어 넘긴다.
//   예전 기대(system() 이 0 이 아니면 못 읽음)는 system() 이 있을 때의 규칙이었다. 이제는 system() 이 무엇을 돌려주든 결과가 같아야 한다(통과) —
//   감싸개가 걷기 프로그램의 system( 을 바꿔도 아무 일이 없다는 것으로 '의존 없음' 을 고정한다(다시 들어오면 rc 1 · -1 에서 깨진다).
test('Q12(10회차 R 고침) — 사슬 걷기는 system() 에 기대지 않음: 감싸개가 system() 을 0 · 1 · -1 · 127 · 2 로 바꿔도 통과(정상 사슬) — dash · bash --posix', { skip: process.platform !== 'linux' }, (t) => {
  assert.equal(/function walk\([\s\S]*system\(/.test(SCR.buildLinuxScript({ nonce: '0123456789abcdef' })), false, '걷기 프로그램에 system( 이 다시 들어옴');
  const info = awkInfo();
  t.diagnostic(`이 기계의 awk: ${info.real} → ${info.resolved} · ${info.ver || '판 모름'}`);
  const F = 'auth required pam_faillock.so preauth silent';
  const files = { 'pamd/sshd': 'auth substack password-auth\n', 'pamd/password-auth': `${F} deny=5\n`, 'pamd/login': 'auth include system-auth\n', 'pamd/system-auth': `${F} deny=5\n` };
  for (const [label, shell] of SHELLS) {
    if (shell[0] === 'bash' && !hasBash) { failIfMissingInCi('bash'); continue; }
    for (const [rc, want] of [[0, 'pass'], [1, 'pass'], [-1, 'pass'], [127, 'pass'], [2, 'pass']]) {
      const dir = awkShim(rc);
      try {
        const it = judge03(runLinux({ shell, files, binDir: dir }));
        assert.equal(it.result, want, `${label} · system()=${rc}: ${it.result} ${it.observed} · stderr ${lastStderr.slice(0, 160)}`);
      } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
  }
});

// 10회차 R(남긴 것 4): SIGCHLD 무시로 띄워져도 사슬은 정상이어야 한다 — 예전 기대('system() 이 -1 인 환경이면 못 읽음')는 고친 결함 자체였다(bash + mawk 에서 잠금 항목이 늘 못 읽음).
test('Q12 덧(10회차 R 고침) — SIGCHLD 를 무시(SIG_IGN)한 채 bash · dash 로 띄운 장면: awk 의 system() 이 무엇이든 사슬은 정상(통과)', { skip: process.platform !== 'linux' || needTool(!hasBash ? 'bash 없음' : !hasPy ? 'python3 없음' : false) }, (t) => {
  failIfMissingInCi(!hasBash ? 'bash' : !hasPy ? 'python3' : false);
  const IGN = ['python3', '-c', 'import signal,os,sys\nsignal.signal(signal.SIGCHLD, signal.SIG_IGN)\nos.execvp(sys.argv[1], sys.argv[1:])'];
  const probe = spawnSync(IGN[0], [...IGN.slice(1), 'bash', '--posix', '-c', 'awk \'BEGIN { print system("true") }\''], { encoding: 'utf8' });
  const rc = String(probe.stdout || '').trim();
  const info = awkInfo();
  t.diagnostic(`SIG_IGN 아래 awk system("true") = ${rc || '(출력 없음)'} · awk ${info.resolved} · ${info.ver || '판 모름'}`);
  const F = 'auth required pam_faillock.so preauth silent';
  const files = { 'pamd/sshd': 'auth substack password-auth\n', 'pamd/password-auth': `${F} deny=5\n`, 'pamd/login': 'auth include system-auth\n', 'pamd/system-auth': `${F} deny=5\n` };
  for (const sh of [['bash', '--posix'], ['bash'], ['dash']]) {
    if (spawnSync(sh[0], ['-c', 'true']).status !== 0) { failIfMissingInCi(sh[0]); continue; }
    const ign = judge03(runLinux({ shell: [...IGN, ...sh], files }));
    assert.equal(ign.result, 'pass', `${sh.join(' ')} · SIG_IGN 아래 system()=${rc || '?'} — 사슬은 정상이어야: ${ign.result} ${ign.observed} · stderr ${lastStderr.slice(0, 160)}`);
  }
});

test('Q6 · Q10 — pa() 는 보통 파일만 읽음(password-auth 가 폴더여도 셸 오류 없음) · 넓은 사슬의 파일 수 상한(64개 통과 · 65개 못 읽음)', { skip: process.platform !== 'linux' }, () => {
  const F = 'auth required pam_faillock.so preauth silent';
  // Q6: sshd 없음 · password-auth 가 폴더 — 셸의 'Is a directory' 가 새지 않음 · 로컬(system-auth)만 봄
  const q6 = judge03(runLinux({ dirs: ['pamd/password-auth'], files: { 'pamd/system-auth': `${F} deny=5\n` } }));
  assert.equal(lastStderr, '', `stderr: ${lastStderr.slice(0, 200)}`);
  assert.equal(q6.result, 'pass', `${q6.result} ${q6.observed}`);
  // sshd · password-auth 둘 다 없음 — pa() 가 없는 파일을 셸 리디렉트로 열지 않는다(셸의 'cannot open' 이 새지 않음 · 반증 6회차 관찰)
  const q6b = judge03(runLinux({ files: { 'pamd/system-auth': `${F} deny=5\n` } }));
  assert.equal(lastStderr, '', `stderr: ${lastStderr.slice(0, 200)}`);
  assert.equal(q6b.result, 'pass', `${q6b.result} ${q6b.observed}`);
  // Q10: sshd 가 n 개를 include — 잠금은 마지막 파일에만. 걷는 파일 수 = sshd 1 + n · 상한 64
  const wide = (n) => {
    const files = { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/sshd': Array.from({ length: n }, (_, i) => `auth include w${i}\n`).join('') };
    for (let i = 0; i < n; i++) files[`pamd/w${i}`] = i === n - 1 ? `${F} deny=5\n` : 'auth sufficient pam_unix.so\n';
    return judge03(runLinux({ files }));
  };
  assert.equal(wide(63).result, 'pass', '파일 64개(= 상한) — 끝의 잠금까지 읽음');
  assert.equal(wide(64).result, 'unread', '파일 65개 — 상한에서 못 읽음');
});

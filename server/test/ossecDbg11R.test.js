/**
 * v3.78 OS 보안 점검 — 디버깅 11회차 R 묶음(반증 11회차 R: 중간 R11-M1 · 낮음 L1 · L2 · L4 · L5 · L6 · L7 · L8 · 남긴 것 재판정 K1 · K5 · K6 ·
 * S 반증이 넘긴 L-AC-01 읽기 실패 · 그룹 사이 계약 C6 의 R 몫 · 사용자 결정 2026-12-12 두 건 '수동 회차에도 probation' · R-L3 '계정 단위로 묶어 셈') 회귀.
 *
 *  M1  세 도구 공용 대상 준비(acctGate — vCLS 제외 · Windows VM 에 Linux 공용 계정을 쓰지 않음 · vCenter 안 차례 섞기): 게스트 조사 · OS 판별도 같은 코어.
 *  L1  주기의 계정 기록 판단은 보기만 — 같은 vCenter 의 같은 이름 · 다른 암호(공용 root · VM 별 root)가 서로의 기록을 지우지 않는다(실제 실행기 3,3,0,0).
 *  L2  겹친 실행: 그 vCenter 의 '통함 없는 거부' 는 실행을 가리지 않고 센다 · 표지는 다시 시도가 다시 멈췄을 때만 · 다시 시도의 한 번에 하나는 실행끼리 하나.
 *  L5  수동 전체 회차의 VM 정지 판단도 실행기가 쓸 계정으로(Windows 에 Linux 공용 계정 → '게스트 계정 없음').
 *  L6  '한 번 다시 시도' 노트는 실제로 시작했을 때만.
 *  C6  표지 단 기록의 건너뜀은 -spent 코드(노트 · 서비스 글은 S).
 *  L7  끝나지 않은 대상은 시한이 먼저 · 크기 0 의 받기 실패는 빈 출력(오류 출력과 함께 분류).
 *  L8  두 도구도 VM 단위를 vmStopOf(못 읽는 동안 지문마다 한 대상이 탐침).
 *  K1  게스트가 계정을 받아들인 뒤의 오류(logonAccepted · xferFailed)는 통함 — 한 번에 하나 · 계정 문이 열린다.
 *  K6  다른 도구의 .bat 도 powershell 절대 경로.
 *  S   L-AC-01: awk 가 /etc/shadow 를 읽지 못하면(gawk 는 END 를 돌려 0) 못 읽음(E fail).
 *  결정 ①  수동 실행도 멈춰 있던(soft · 30분 지남) vCenter 는 첫 통함까지 하나씩(세 도구 같은 코어).
 *  결정 ②  게스트 조사의 여러 작업이 같은 계정을 쓰면 한 장부 — 동시 · 차례 모두 거부 상한이 실행기와 같다(vCenter 하나 3 · 둘 이상 4).
 */
import './_isolateConfig.js';
import { pamTmpBase } from './_pamTmp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 이 시험의 가짜 vCenter 가 127.0.0.1 에 산다
const DIR = process.env.CONFIG_DIR;
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));

const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const SCR = await import('../src/ossec/script.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const ACCT = await import('../src/ossec/acctGate.js');
const GOPS = await import('../src/gpu/guestops.js');
const { FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const { store } = await import('../src/store.js');
const GS = await import('../src/security/guestScanScheduler.js');
const OSS = await import('../src/inventory/osScanner.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

/* 두 도구의 실제 경로용 가짜 vCenter(SOAP) — 시험을 선언하기 **전에** 띄운다(파일 중간의 최상위 await 동안 앞서 선언한 시험이 돌기 시작해, 그때 건 after 가 먼저 닫았다) */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
/** 가짜 vCenter — VM(moref)마다 bad(계정 거부) · 그 밖 통함. 게스트 작업 호출을 사용자 · VM 마다 센다. */
const sv = { bad: new Set(), tools: new Set(), rejByUser: {}, rejByVm: {}, startByVm: {}, calls: 0, inflight: 0, maxIn: 0, first: [] };
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const srv = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (code, xml) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(xml); };
  if (req.url.startsWith('/up')) { res.writeHead(200); res.end(); return; }
  if (req.url.startsWith('/down')) { const p = new URL(req.url, 'http://x').searchParams.get('p') || ''; res.writeHead(200); res.end(p.endsWith('.out') ? OS_OUT : ''); return; }
  if (req.url !== '/sdk') { res.writeHead(404); res.end(); return; }
  if (body.includes('<RetrieveServiceContent')) return send(200, SC_XML);
  if (body.includes('<Login ')) return send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>'));
  if (body.includes('<Logout ')) return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>'));
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    sv.calls += 1;
    const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
    const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    sv.inflight += 1; sv.maxIn = Math.max(sv.maxIn, sv.inflight);
    if (!sv.first.includes(vm)) sv.first.push(vm);   // VM 마다 첫 호출의 차례
    try {
      await sleep(3);
      if (sv.tools.has(vm)) return send(500, FAULT('GuestOperationsUnavailable', 'The guest operations agent could not be contacted.'));
      if (sv.bad.has(vm)) { sv.rejByUser[user] = (sv.rejByUser[user] || 0) + 1; sv.rejByVm[vm] = (sv.rejByVm[vm] || 0) + 1; return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.')); }
      const host = `http://127.0.0.1:${srv.address().port}`;
      if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?k=1</returnval></InitiateFileTransferToGuestResponse>`));
      if (op === 'StartProgramInGuest') { sv.startByVm[vm] = (sv.startByVm[vm] || 0) + 1; return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>')); }
      if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
      if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
      return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
    } finally { sv.inflight -= 1; }
  }
  if (body.includes('GuestOperationsManager')) return send(200, GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = 60_000;
const NONCE = '0123456789abcdef';
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
const q = (view, params) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail: true, params });
const setCfg = async ({ conc = 4, enabled = false } = {}) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled, schedule: c.schedule, concurrency: conc, targetTimeoutSec: 60 } }); };
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const lastNote = async () => { const runs = (await q('runs', {})).runs || []; return String(runs.sort((a, b) => b.started - a.started)[0]?.note || ''); };
const rowsOf = async (prefix) => (await q('targets', { q: prefix, limit: 2000 })).rows.filter((r) => String(r.name).startsWith(prefix));
let iuSeq = 110000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const vmOf = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1] || /\$N = '([0-9a-f]{16})'/.exec(text)?.[1];
const lcg = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
/** 기록 하나를 남기는 가짜 가드(시험 쪽 장부 — 실제 가드의 보기 규칙: 같은 지문일 때만 보인다). */
function memGuard() {
  const book = new Map();
  const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const p = book.get(id); const r = { since: p?.since ?? Date.now(), at: Date.now(), attempts: (p?.attempts || 0) + 1, reason, h: hash(dev) }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
/** 한 실행의 대상 하나(호출처의 차례 그대로) — ok 면 통함 · 아니면 거부. */
async function oneTarget(run, vc, cr, ok, { hold = 1, periodic = true, manual = false } = {}) {
  if (periodic && !manual) run.periodic(vc, cr);
  if (manual) run.manualProbation(vc, cr);
  const g = run.gateOf(cr);
  const rel = await run.acquire(g, vc);
  try {
    if (periodic && !manual && run.periodic(vc, cr).skip) return 'skip';
    if (run.blockedWhy(g, vc, cr)) return 'skip';
    const gen0 = run.begin(g, vc, cr);
    try { await sleep(hold); if (!ok) throw authE(); run.succeed(g, vc, gen0, cr, { vcId: vc, moref: 'm', creds: cr }); return 'ok'; }
    catch (e) { await run.reject(g, vc, e.message); return 'rej'; }
    finally { await run.end(g, vc); }
  } finally { rel(); }
}

/* ══════════════════ M1 · L8 · K1 — 세 도구 공용 코어(순수) ══════════════════ */
test('M1 — 공용 대상 준비: vCLS 판정 · Windows VM 에 Linux 공용 계정 안 씀(VM 별 · Windows 공용은 씀) · 섞기(같은 배열 · 빠짐 없음 · 0.999999 면 그대로) · 실행기는 같은 함수', () => {
  assert.equal(ACCT.isSystemVm({ name: 'vCLS-1a2b' }), true); assert.equal(ACCT.isSystemVm({ name: 'VCLS (3)' }), true); assert.equal(ACCT.isSystemVm({ name: 'app-vcls' }), false);
  assert.equal(RUN.isSystemVm, ACCT.isSystemVm, '실행기는 acctGate 의 같은 함수');
  assert.equal(ACCT.guestCredsOf({ username: 'root', password: 'p', source: 'vc' }, true), null, 'Windows 에 Linux 공용 계정');
  assert.deepEqual(ACCT.guestCredsOf({ username: 'root', password: 'p', source: 'vc' }, false), { username: 'root', password: 'p', source: 'vc' });
  assert.ok(ACCT.guestCredsOf({ username: 'adm', password: 'p', source: 'vc-win' }, true));
  assert.ok(ACCT.guestCredsOf({ username: 'v', password: 'p', source: 'vm' }, true));
  assert.equal(ACCT.guestCredsOf({ username: '', source: 'vm' }, false), null); assert.equal(ACCT.guestCredsOf(null, false), null);
  const a = Array.from({ length: 30 }, (_, i) => i);
  assert.equal(ACCT.shuffleTargets(a, lcg(7)), a, '제자리');
  assert.deepEqual([...a].sort((x, y) => x - y), Array.from({ length: 30 }, (_, i) => i), '빠짐 없음');
  assert.notDeepEqual(a, Array.from({ length: 30 }, (_, i) => i), '섞임');
  assert.deepEqual(ACCT.shuffleTargets([1, 2, 3, 4], () => 0.999999), [1, 2, 3, 4], '실행기 시험의 고정 난수면 차례 그대로');
  assert.deepEqual(ACCT.shuffleTargets([1, 2, 3], () => NaN).sort(), [1, 2, 3], '범위 밖 난수도 빠짐 없음');
});

test('L8 · K1 — vmStopOf: 없음 null · 실제 정지 · 못 읽음 정지(unread) · 가드가 던지면 못 읽음 · grant 는 authStopFor / 아니면 peek · guestLogonAccepted 는 거부가 아닐 때만', () => {
  const calls = [];
  const g = { authStopFor: (d) => { calls.push(['for', d.id]); return d.id === 'r' ? { at: 1, attempts: 2, reason: 'x' } : d.id === 'u' ? { attempts: 0, unread: true } : null; }, peekAuthStop: (d) => { calls.push(['peek', d.id]); return null; } };
  assert.equal(ACCT.vmStopOf(g, { id: 'n' }), null);
  assert.deepEqual(ACCT.vmStopOf(g, { id: 'r' }).unread, false);
  assert.deepEqual(ACCT.vmStopOf(g, { id: 'u' }), { unread: true });
  assert.equal(ACCT.vmStopOf(g, { id: 'r' }, { grant: false }), null);
  assert.deepEqual(calls.at(-1), ['peek', 'r']);
  assert.deepEqual(ACCT.vmStopOf({ authStopFor() { throw new Error('x'); } }, { id: 'z' }), { unread: true }, '던지면 시도하지 않음');
  assert.equal(GOPS.guestLogonAccepted(Object.assign(new Error('x'), { xferFailed: true })), true);
  assert.equal(GOPS.guestLogonAccepted(Object.assign(new Error('x'), { logonAccepted: true })), true);
  assert.equal(GOPS.guestLogonAccepted(Object.assign(new Error('x'), { logonAccepted: true, guestAuth: true })), false, '거부는 수락이 아니다');
  assert.equal(GOPS.guestLogonAccepted(new Error('GuestOperationsUnavailable')), false);
  assert.equal(GOPS.guestLogonAccepted(null), false);
});

/* ══════════════════ L1 · L2 · L6 · C6 · 결정 ① — 판정 코어 ══════════════════ */
test('L1 — 주기 판단은 보기만(같은 이름 · 다른 암호의 기록을 지우지 않음) · 통함은 그 계정(같은 암호)의 기록만 지움', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const A = { username: 'root', password: 'common-wrong' }; const B = { username: 'root', password: 'per-vm' };
  G.markAuthStopped('acct|V|root', A, ACCT.acctReason('vc-only', 'x'));
  const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  assert.equal(run.periodic('V', B).skip, false, '다른 암호 — 기록에 걸리지 않음(자동 재개)');
  assert.ok(G.book.has('acct|V|root'), '다른 암호의 판단이 기록을 지우지 않음');
  assert.equal(await oneTarget(run, 'V', B, true), 'ok');
  assert.ok(G.book.has('acct|V|root'), '다른 암호의 통함이 기록을 지우지 않음');
  const run2 = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => Date.now() + 31 * T });
  assert.equal(await oneTarget(run2, 'V', A, true), 'ok', '같은 암호 — 30분 뒤 한 번 다시');
  assert.equal(G.book.has('acct|V|root'), false, '같은 계정의 통함은 지움');
});

test('L2 — 겹친 실행 둘(같은 vCenter · 같은 계정 · 장부 따로): 처음 멈춤 ≤ 4(= 3 + (실행 수 − 1)) · 처음 멈춤에 표지 없음 · 30분 뒤 다시 시도는 한 번에 하나를 함께 써 ≤ 3 · 그때 표지 · 그다음 0', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svc2', password: 'rot' };
  const waves = [];
  for (const k of [0, 1, 2]) {
    const now = () => Date.now() + k * 60 * T;
    let rej = 0;
    const job = async () => {
      const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now });
      for (let i = 0; i < 12; i++) { const r = await oneTarget(run, 'X', cr, false, { hold: 2 }); if (r === 'rej') rej += 1; }
    };
    await Promise.all([job(), job()]);
    waves.push(rej);
    if (k === 0) assert.equal(ACCT.isRetrySpent(G.book.get('acct|X|svc2')), false, '처음 멈춤에는 표지 없음(예전: 겹친 실행이 방금 쓴 기록을 보고 표지)');
  }
  assert.ok(waves[0] <= 4 && waves[0] >= 3, `처음 멈춤 ${waves[0]} ≤ 4`);
  assert.ok(waves[1] <= 3 && waves[1] >= 1, `다시 시도 ${waves[1]} ≤ 3`);
  assert.equal(waves[2], 0);
  assert.equal(ACCT.isRetrySpent(G.book.get('acct|X|svc2')), true, '다시 시도가 다시 멈춤 — 표지');
});

test('L2 — 실행끼리의 거부 수는 그 vCenter 에서 30분 안에 어느 실행이든 통했으면 세지 않음(VM 마다의 사정 — 거짓 멈춤 없음) · 통함 없으면 합쳐 셋째에서 멈춤', async () => {
  for (const okFirst of [true, false]) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    const cr = { username: 'svcO', password: 'p' };
    const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
    if (okFirst) assert.equal(await oneTarget(mk(), 'O', cr, true, { periodic: false }), 'ok');
    const Y = mk(); const Z = mk();
    for (const run of [Z, Y, Z]) await oneTarget(run, 'O', cr, false, { periodic: false });
    const kind = ACCT.acctStopKind(G.book.get('acct|O|svcO'));
    assert.equal(kind, okFirst ? null : 'vc-only', okFirst ? '다른 실행이 방금 통한 vCenter — 세 실행 합 3 이어도 멈추지 않음' : '통함 없음 — 실행 둘의 합 3 에서 멈춤(Z 혼자는 2)');
  }
});

test('L2 · 결정 ① — 다시 시도의 한 번에 하나는 실행끼리 하나: 다른 실행(주기 · 수동)의 같은 계정 · vCenter 대상은 앞 대상이 끝날 때까지 기다림 · 통하면 모두 열림', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcQ', password: 'p' };
  G.markAuthStopped('acct|Q|svcQ', cr, ACCT.acctReason('vc-only', 'x')); G.book.get('acct|Q|svcQ').at = Date.now() - 31 * T;
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  const r1 = mk(); const r2 = mk(); const r3 = mk();
  // 앞 실행이 줄에 서서 자리를 쥔 **뒤에** 다른 실행이 다시 시도로 든다(그때 새 줄을 세우면 함께 들어간다 — 변이 M-L2c)
  assert.equal(r1.periodic('Q', cr).retry, true);
  const g1 = r1.gateOf(cr); const g2 = r2.gateOf(cr); const g3 = r3.gateOf(cr);
  const rel1 = await r1.acquire(g1, 'Q');
  assert.equal(r2.periodic('Q', cr).retry, true); assert.equal(r3.manualProbation('Q', cr), true);
  let in2 = false; let in3 = false;
  const p2 = r2.acquire(g2, 'Q').then((x) => { in2 = true; return x; });
  const p3 = r3.acquire(g3, 'Q').then((x) => { in3 = true; return x; });
  await sleep(20);
  assert.equal(in2 || in3, false, '다른 실행 둘 다 기다림(실행마다 따로 하나씩이면 셋이 함께 들어간다)');
  rel1();
  const rel2 = await p2; await sleep(10);
  assert.equal(in3, false, '하나씩');
  const gen = r2.begin(g2, 'Q', cr); r2.succeed(g2, 'Q', gen, cr, { vcId: 'Q', moref: 'm', creds: cr }); await r2.end(g2, 'Q');
  (await p3)(); rel2();
  assert.equal(r3.inProbation(g3, 'Q'), false, '통해서 열림 — 다른 실행의 줄도');
});

// 12회차: 기대값 N + 2 → 3. 줄(vCenter 마다 — 그 vCenter 에 통함 없는 거부가 있으면 한 번에 하나 · acctGate 머리말)이 '+ 2'(연속 2 인 채로 다른 곳의 통함이 문을 넓혀
//   동시 수만큼 함께 들어감)를 막는다 — 처음 멈춤 상한은 '그 vCenter 의 첫 거부 순간 그곳에 안에 있던 대상 수와 3 중 큰 쪽'(이 차례는 하나씩이라 3).
test('L4 — 처음 멈춤: 그 vCenter 연속 2 인 채로 다른 곳의 통함이 문을 다시 넓혀도 그 vCenter 는 줄이 한 번에 하나라 3(예전 max(3, 동시 수 + 2) — 반증 재현 H)', async () => {
  for (const N of [4, 8, 16]) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    const cr = { username: `svcH${N}`, password: 'p' };
    const run = ACCT.createAcctRun({ concurrency: N, guard: G, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}) });
    let rej = 0;
    const one = async (vc, ok, hold = 1) => { const r = await oneTarget(run, vc, cr, ok, { hold, periodic: false }); if (r === 'rej') rej += 1; return r; };
    await one('B', false); await one('A', true); await one('B', false); await one('A', true);
    await Promise.all(Array.from({ length: N + 6 }, () => one('B', false, 5)));
    assert.equal(rej, 3, `동시 ${N}: 거부 ${rej}(12회차 — 줄이 '+ 2' 를 막음 · 예전 N + 2)`);
    assert.equal(ACCT.acctStopKind(G.book.get(`acct|B|svcH${N}`)), 'vc-only');
  }
});

test('L2 — 표지 규칙: 다시 시도로 들어간 실행 · 앞선 soft 기록이 30분보다 오래됨 · 이미 표지면 표지 · 30분 안의 남이 쓴 기록은 표지 아님 · 같은 실행의 두 번째 쓰기는 첫 쓰기와 같음', async () => {
  const cr = { username: 'svcM', password: 'p' };
  for (const [name, at, mark, now, expect] of [
    ['30분 안 · 남의 기록', 0, false, 0, false],
    ['31분 전 기록(수동이 식힘 뒤 다시 멈춤)', -31 * T, false, 0, true],
    ['이미 표지(30분 안)', 0, true, 0, true],
  ]) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    G.markAuthStopped('acct|M|svcM', cr, ACCT.acctReason('vc-only', 'x', mark));
    G.book.get('acct|M|svcM').at = Date.now() + at;
    const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => Date.now() + now });
    // 30분 안이면 blockedWhy 의 식힘이 막는다 — 기록 쓰기 규칙만 보려고 메모리 식힘 없이 장부를 직접 돌린다(begin · reject · end)
    const g = run.gateOf(cr);
    for (let i = 0; i < 3; i++) { const rel = await run.acquire(g, 'M'); run.begin(g, 'M', cr); await run.reject(g, 'M', 'x'); await run.end(g, 'M'); rel(); }
    assert.equal(ACCT.isRetrySpent(G.book.get('acct|M|svcM')), expect, name);
  }
});

test('L6 · C6 — 다시 시도 노트는 실제 시작(begin)에서만 · periodic 은 표지 단 기록의 건너뜀에 spent · blockedWhy 의 vc-stopped · vc-cool 도 spent', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcE', password: 'p' };
  G.markAuthStopped('acct|E|svcE', cr, ACCT.acctReason('vc-only', 'x')); G.book.get('acct|E|svcE').at = Date.now() - 31 * T;
  const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  assert.equal(run.periodic('E', cr).retry, true);
  assert.equal(run.retried.size, 0, '판단만으로는 다시 시도로 세지 않음(R11-L6)');
  const g = run.gateOf(cr); const rel = await run.acquire(g, 'E'); run.begin(g, 'E', cr);
  assert.equal(run.retried.size, 1, '시작하면 셈');
  await run.reject(g, 'E', 'x'); await run.end(g, 'E'); rel();
  G.markAuthStopped('acct|S|svcE', cr, ACCT.acctReason('unconfirmed', 'x', true));
  const v = run.periodic('S', cr);
  assert.deepEqual([v.skip, v.kind, v.spent], [true, 'unconfirmed', true]);
  assert.equal(run.periodic('E', cr).spent, false, '표지 없는 soft 는 spent 아님');
  // blockedWhy — 이 실행에서 다시 멈춘 vCenter 는 표지 단 기록이라 spent
  for (let i = 0; i < 2; i++) await oneTarget(run, 'E', cr, false);
  assert.equal(ACCT.isRetrySpent(G.book.get('acct|E|svcE')), true);
  const bw = run.blockedWhy(g, 'E', cr);
  assert.equal(bw.why, 'vc-stopped'); assert.equal(bw.spent, true);
});

test('결정 ① — 수동도 멈춰 있던(soft · 30분 지남) vCenter 는 한 번에 하나: 계정이 다른 vCenter 에서 열려 있어도(동시 16) 추가 거부 ≤ 3 · 다시 멈추면 표지 · 30분 안 · 확인된 끊김 · 기록 없음은 줄에 서지 않음', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcP', password: 'p' };
  G.markAuthStopped('acct|B|svcP', cr, ACCT.acctReason('vc-only', '앞선')); G.book.get('acct|B|svcP').at = Date.now() - 31 * T;
  G.markAuthStopped('acct|C|svcP', cr, ACCT.acctReason('confirmed', '앞선')); G.book.get('acct|C|svcP').at = Date.now() - 31 * T;
  G.markAuthStopped('acct|D|svcP', cr, ACCT.acctReason('vc-only', '앞선'));
  const run = ACCT.createAcctRun({ concurrency: 16, guard: G, stopDev: stopDevOf, validate: async () => true });
  assert.equal(run.manualProbation('B', cr), true);
  assert.equal(run.manualProbation('C', cr), false, '확인된 끊김은 결정 범위 밖');
  assert.equal(run.manualProbation('D', cr), false, '30분 안(식힘이 막는다)');
  assert.equal(run.manualProbation('A', cr), false, '기록 없음');
  assert.equal(await oneTarget(run, 'A', cr, true, { manual: true }), 'ok', 'A 에서 계정이 열림(문 16)');
  const res = await Promise.all(Array.from({ length: 20 }, () => oneTarget(run, 'B', cr, false, { manual: true, hold: 3 })));
  const rej = res.filter((x) => x === 'rej').length;
  assert.ok(rej >= 1 && rej <= 3, `수동 다시 시도의 거부 ${rej} ≤ 3(결정 전: 넓은 문으로 동시 16 이 함께)`);
  assert.equal(ACCT.isRetrySpent(G.book.get('acct|B|svcP')), true, '다시 멈춤 — 표지(수동 회복)');
});

test('결정 ② 바탕 — 계정 전체 끊김 뒤 장부에 늦게 든 vCenter 도 같은 기록(한 번) · 확인하지 못함(tripRun)은 늦은 vCenter 에 쓰지 않음', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcT', password: 'p' };
  const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  for (const vc of ['v1', 'v1', 'v1', 'v2']) await oneTarget(run, vc, cr, false, { periodic: false });
  assert.equal(ACCT.acctStopKind(G.book.get('acct|v2|svcT')), 'account', '어디서도 안 통함 — 계정 전체');
  assert.equal(G.book.has('acct|v3|svcT'), false);
  assert.equal(await oneTarget(run, 'v3', cr, false, { periodic: false }), 'skip');
  assert.equal(ACCT.acctStopKind(G.book.get('acct|v3|svcT')), 'account', '늦게 든 vCenter 도 기록');
  const n = G.book.get('acct|v3|svcT').attempts;
  await oneTarget(run, 'v3', cr, false, { periodic: false });
  assert.equal(G.book.get('acct|v3|svcT').attempts, n, '한 번만');
});

/* ══════════════════ 실행기(가짜 의존) — L1 · L5 · L6 · K1 · L7 · C6 · 결정 ① ══════════════════ */
const MGR = { processManager: 'pm', fileManager: 'fm', authManager: 'am' };
class FakeVc {
  constructor(vc) { this.vc = vc; this.alive = false; this.held = new Set(); }
  async login() { if (typeof this.vc.waitFor === 'function') for (let i = 0; i < 1000 && !this.vc.waitFor(); i++) await sleep(5); this.alive = true; }
  async retrieveObjectProps() { return [{ props: { ...MGR } }]; }
  holdLogout(p) { const h = Promise.resolve(p).then(() => {}, () => {}); this.held.add(h); h.then(() => this.held.delete(h)); return p; }
  async logout() { await Promise.allSettled([...this.held]); this.alive = false; }
}
FakeVc.prototype.sc = { guestOperationsManager: 'gom' };
/** vms · gset(gpu-guest 꼴 — vCenter 마다) · guest(이름, 계정, 글, 옵션) 가 던지면 그 오류 · 값을 돌리면 그 결과. */
function harness({ vms, gset, guest = null, regExtra = {} }) {
  const vcIds = [...new Set(vms.map((v) => v.vcenterId))];
  const VCS = vcIds.map((id) => ({ id, host: 'x', name: id, ...(regExtra[id] || {}) }));
  const st = { calls: 0, rej: 0, order: [], byUser: {}, inflight: {}, maxIn: {} };
  const nameOf = (m) => String(m).split(':').pop();
  const deps = {
    isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, random: () => 0.999999, VimSoapClient: FakeVc,
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: gset }),
    async validateGuestCreds() { return true; },
    async runGuestScript(c, m, cr, text, o) {
      const nm = nameOf(m); const vc = nm.slice(0, nm.lastIndexOf('-')); st.calls += 1; st.order.push(nm);
      const key = `${cr.username}/${cr.password}`; st.byUser[key] = st.byUser[key] || { rej: 0, ok: 0 };
      st.inflight[vc] = (st.inflight[vc] || 0) + 1; st.maxIn[vc] = Math.max(st.maxIn[vc] || 0, st.inflight[vc]);
      try {
        let r;
        try { if (guest) r = await guest(nm, cr, text, o); } catch (e) { if (e?.guestAuth) { st.rej += 1; st.byUser[key].rej += 1; } throw e; }
        st.byUser[key].ok += 1;
        return r !== undefined ? r : { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
      } finally { st.inflight[vc] -= 1; }
    },
  };
  const reset = () => { st.calls = 0; st.rej = 0; st.order = []; st.byUser = {}; st.inflight = {}; st.maxIn = {}; };
  return { st, deps, reset, VCS };
}

test('L1(실제 실행기 — 반증 재현 A) — 같은 vCenter 의 공용 root(틀림) · VM 별 root(맞음): 주기마다 공용 계정 거부 3,3,0,0(예전 3,3,3,3 — 기록이 지워져 "한 번 다시" 가 되풀이)', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(null);
  const vc = 'r11L1';
  const vms = []; for (let i = 0; i < 20; i++) vms.push(vmOf(vc, `${vc}-a${String(i).padStart(2, '0')}`));
  const b = vmOf(vc, `${vc}-b00`); vms.push(b);
  const gset = { [vc]: { username: 'root', password: 'common-wrong', vms: { [b.id]: { username: 'root', password: 'per-vm-right' } } } };
  const h = harness({ vms, gset, guest: async (nm, cr) => { await sleep(1); if (cr.password !== 'per-vm-right') throw authE(); } });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now(); const per = [];
  for (let k = 0; k < 4; k++) { h.reset(); await runOnce({ trigger: 'schedule', now: () => base + k * 7 * 24 * 60 * T }); per.push(h.st.byUser['root/common-wrong']?.rej || 0); }
  await setCfg({ conc: 4, enabled: false });
  // 12회차: 둘째 주기(다시 시도)가 3 → 1. 포탈 전체 장부 — 공용 계정은 어디서도 통한 적이 없고(근거 없음 D 가 이어짐) 그 vCenter 에 서로 다른 VM 의 거부가 이미 3 이라
  //   다시 시도의 첫 거부에서 다시 멈춘다(사용자 결정 '한 번 다시' 그대로 · 상한 3 안). 같은 이름 · 다른 암호의 VM 별 root 는 출처 자리(|vm)가 달라 기록을 덮지 않는다(R12-K2).
  assert.deepEqual(per, [3, 1, 0, 0], `주기별 공용 계정 거부 ${per}`);
  assert.equal(ACCT.isRetrySpent(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, gset[vc]))), true);
  // C6 — 표지 단 기록의 건너뜀: 노트가 '한 번 다시' 를 말하지 않고 -spent 갈래(글은 S 의 FAILURE_TEXT — 합치기 전이면 '실행 실패')
  assert.match(await lastNote(), /다시 시도해도 거부된 정지 기록으로 건너뛴 대상 \d+개\(주기 회차는 더 시도하지 않음/);
  assert.doesNotMatch(await lastNote(), /다음 주기 회차도 한 번 다시 시도/);
  const all = await rowsOf(`${vc}-a`);
  const spent = all.filter((r) => r.reason === (FAILURE_TEXT['vc-nobasis-spent'] || FAILURE_TEXT.error)).length;
  const vmStop = all.filter((r) => r.reason === FAILURE_TEXT['auth-stopped']).length;
  assert.deepEqual([spent, vmStop], [16, 4], `공용 계정 대상 20 = 표지 기록으로 건너뜀 16 + 두 번의 거부(3 + 1)로 VM 정지 4`);
  assert.equal(all.filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']).length, 0, "표지 뒤에 '한 번 다시' 글(vc-nobasis) 없음");
});

test('L5 · L6 — 수동 전체 회차: Windows 계정 없는 Windows VM 은 다른 도구의 VM 기록이 있어도 "게스트 계정 없음"(vm-stopped 아님) · 아무것도 시도하지 않은 주기에 "한 번 다시" 노트 없음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 2, enabled: true });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(null);
  const vc = 'r11L5';
  const lin = vmOf(vc, `${vc}-lin`); const win = vmOf(vc, `${vc}-win`, { guestOS: 'Microsoft Windows Server 2019 (64-bit)' });
  const gset = { [vc]: { username: 'svc5', password: 'pw' } };
  gpuAuthGuard.markAuthStopped(`vm|${vc}|${win.id}`, { id: `vm|${vc}|${win.id}`, username: 'svc5', password: 'pw' }, '게스트 로그인 실패');
  const h = harness({ vms: [lin, win], gset });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ now: () => Date.now() + 40 * T });
  assert.equal((await rowsOf(`${vc}-win`))[0]?.reason, FAILURE_TEXT['no-creds']);
  assert.doesNotMatch(await lastNote(), /멈춘 VM \d+개는 건너뜀/);
  // L6: soft 기록 · 대상이 모두 VM 정지 — 시도 0 이면 노트 없음
  gpuAuthGuard._resetForTest();
  const vcE = 'r11L6'; const es = [0, 1, 2].map((i) => vmOf(vcE, `${vcE}-${i}`));
  const he = harness({ vms: es, gset: { [vcE]: { username: 'svc6', password: 'pw' } }, guest: async () => { await sleep(2); throw authE(); } });
  RUN._setRunnerDepsForTest(he.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.equal(he.st.rej, 3);
  for (const k of [1, 2]) {
    he.reset(); await runOnce({ trigger: 'schedule', now: () => base + k * 7 * 24 * 60 * T });
    assert.equal(he.st.calls, 0);
    assert.doesNotMatch(await lastNote(), /한 번 다시 시도/, `주기 ${k + 1}: 시도 0 인데 노트`);
  }
  await setCfg({ conc: 4, enabled: false });
});

test('K1 — 다시 시도 중인 vCenter 에서 올리기 단계 전송 실패(계정 수락 뒤)만 나면 한 번에 하나 · 계정 문이 열림(예전: 동시 8 설정에서 끝까지 1)', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 8, enabled: true });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(null);
  const vcB = 'r11K1-B';
  const vms = []; for (let i = 0; i < 24; i++) vms.push(vmOf(vcB, `${vcB}-${String(i).padStart(2, '0')}`));
  const gset = { [vcB]: { username: 'svcK', password: 'pw' } };
  const ad = guestAccountStopDev(vcB, gset[vcB]);
  gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
  const h = harness({ vms, gset, guest: async () => { await sleep(15); throw Object.assign(new Error('스크립트 업로드 실패: 업로드 실패: fetch failed'), { xferFailed: true }); } });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ trigger: 'schedule', now: () => Date.now() + 31 * T });
  await setCfg({ conc: 4, enabled: false });
  assert.ok(h.st.maxIn[vcB] >= 4, `계정 수락 뒤 오류로 열림 — 동시 최대 ${h.st.maxIn[vcB]}`);
  assert.equal(h.st.rej, 0);
  assert.equal(gpuAuthGuard.peekAuthStop(ad), null, '계정이 통했다 — 근거 없음 기록 지움');
});

test('L7 — 끝나지 않은 대상은 시한이 먼저 · 크기 0 의 받기 실패(empty)는 빈 출력 + 오류 출력으로 분류(실행 정책) · 크기가 있는데 받지 못함은 파일 전송 실패', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 2 });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(null);
  const vc = 'r11L7';
  const win = (n) => vmOf(vc, `${vc}-${n}`, { guestOS: 'Microsoft Windows Server 2022 (64-bit)' });
  const vms = [win('pol'), win('slow'), win('xfer')];
  const gset = { [vc]: { username: 'svc7', password: 'pw', winUsername: 'adm7', winPassword: 'pw' } };
  const POL = 'File C:\\Windows\\Temp\\portal-ossec-x.ps1 cannot be loaded because running scripts is disabled on this system.';
  const h = harness({ vms, gset, guest: async (nm) => {
    if (nm.endsWith('-pol')) return { ok: false, ended: true, exitCode: 1, stdout: '', stderr: POL, readFailed: { transfer: false, empty: true, error: '파일 다운로드 실패(size=0B): x=HTTP404' } };
    if (nm.endsWith('-slow')) return { ok: false, ended: false, exitCode: null, stdout: '', stderr: '', readFailed: { transfer: false, error: '파일전송요청 실패: FileNotFound' } };
    return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '', readFailed: { transfer: true, error: '파일 다운로드 실패(size=40B): x=HTTP404' } };
  } });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce();
  const by = Object.fromEntries((await rowsOf(`${vc}-`)).map((r) => [r.name.split('-').pop(), r.reason]));
  assert.equal(by.pol, 'Windows 실행 정책이 점검 스크립트를 막음', `크기 0 — 분류에 맡김: ${by.pol}`);
  assert.equal(by.slow, FAILURE_TEXT.timeout, `끝나지 않음 — 시한: ${by.slow}`);
  assert.equal(by.xfer, FAILURE_TEXT['guest-xfer'], `전송 실패: ${by.xfer}`);
});

test('결정 ① — 실행기 수동 전체 회차: 멈춰 있던(soft · 30분 지남) vCenter 는 계정이 다른 vCenter 에서 열려 있어도(동시 16) 첫 통함까지 하나씩 — 추가 거부 ≤ 3 · 표지 · 고른 대상(하나)은 그대로 하나', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 16 });
  gpuAuthGuard._resetForTest(); RUN._setRunnerDepsForTest(null);
  const vcA = 'r11P-A'; const vcB = 'r11P-B';
  let okA = false;
  const vms = [vmOf(vcA, `${vcA}-00`)]; for (let i = 0; i < 30; i++) vms.push(vmOf(vcB, `${vcB}-${String(i).padStart(2, '0')}`));
  const gset = { [vcA]: { username: 'svcP', password: 'pw' }, [vcB]: { username: 'svcP', password: 'pw' } };
  const ad = guestAccountStopDev(vcB, gset[vcB]);
  gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
  const h = harness({ vms, gset, regExtra: { [vcB]: { waitFor: () => okA } }, guest: async (nm) => { await sleep(5); if (nm.startsWith(`${vcB}-`)) throw authE(); okA = true; } });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ now: () => Date.now() + 31 * T });
  assert.ok(h.st.rej >= 1 && h.st.rej <= 3, `수동 다시 시도의 거부 ${h.st.rej} ≤ 3(결정 전: 넓은 문으로 함께 — 최대 동시 수 + 2)`);
  assert.equal(h.st.maxIn[vcB], 1, 'B 는 하나씩');
  assert.equal(ACCT.isRetrySpent(gpuAuthGuard.peekAuthStop(ad)), true, '다시 멈춤 — 표지');
  // 고른 대상 회차(대상 하나) — 원래 하나 · 거부 1(식힘이 지난 뒤)
  h.reset(); okA = false;
  const one = vms.find((v) => v.name === `${vcB}-29`);
  await runOnce({ now: () => Date.now() + 62 * T, targetIds: [RUN.targetIdOf(one).id] });
  assert.ok(h.st.rej <= 1, `고른 대상 하나 — 거부 ${h.st.rej}`);
  await setCfg({ conc: 4 });
});

/* ══════════════════ 두 도구 — 실제 경로(가짜 vCenter SOAP — 파일 머리에서 띄운다) ══════════════════ */
const svReset = () => { sv.bad.clear(); sv.tools.clear(); sv.rejByUser = {}; sv.rejByVm = {}; sv.startByVm = {}; sv.calls = 0; sv.maxIn = 0; sv.first = []; };
/** 등록부 · 게스트 계정 · 스냅샷을 한 번에(이 시험의 vCenter 들). */
function world({ vcs, vms, gset }) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ vcenters: gset }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'ok' })), vms, hosts: [] };
}
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(2, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: 'h1', ...o });
const fresh = () => { gpuAuthGuard._resetForTest(); GS.guestScanAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest(); svReset(); };
const gsAt = async (min, fn) => { GS._setAcctClockForTest(() => Date.now() + min * T); try { return await quietly(fn); } finally { GS._setAcctClockForTest(null); } };

test('M1(실제 게스트 조사 · OS 판별) — Windows 계정 없는 Windows VM · vCLS 는 시도하지 않음(거부 0 · 기록 없음) · 정상 Linux 는 조사 · 차례는 실행마다 섞임', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gM1';
  const vms = [];
  for (let n = 1; n <= 6; n++) vms.push(vmRow(vc, n, { guestOS: 'Microsoft Windows Server 2019 (64-bit)' }));
  vms.push(vmRow(vc, 7, { name: 'vCLS-aaaa' }), vmRow(vc, 8, { name: 'vCLS-bbbb' }));
  for (let n = 9; n <= 28; n++) vms.push(vmRow(vc, n));
  world({ vcs: [vc], vms, gset: { [vc]: { username: 'svcM1', password: 'pw' } } });
  // 앞 8대(Windows · vCLS)는 그 공용 계정을 거부한다 — 시도하면 거부가 쌓인다
  for (let n = 1; n <= 8; n++) sv.bad.add(`vm-${n}`);
  const job = GS.saveGuestScan({ name: 'M1', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 });
  GS._setTargetRandomForTest(lcg(5));
  try { for (const min of [0, 61]) await gsAt(min, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' })); } finally { GS._setTargetRandomForTest(null); }
  const snapOrder = Array.from({ length: 20 }, (_, i) => `vm-${i + 9}`);
  assert.deepEqual([...sv.first].sort(), [...snapOrder].sort());
  assert.notDeepEqual(sv.first.slice(0, 20), snapOrder, `게스트 조사 차례가 섞임(스냅샷 차례 그대로가 아님): ${sv.first.slice(0, 5)}`);
  assert.equal(sv.rejByUser.svcM1 || 0, 0, '게스트 조사 — 거부 0');
  assert.equal(Object.keys(sv.startByVm).length, 20, '정상 Linux 20대 조사');
  assert.equal(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, { username: 'svcM1', password: 'pw' })), null, '계정 기록 없음 — OS 보안 주기 회차를 멈출 것이 없다');
  const before = sv.calls;
  fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope: vc, maxVms: 100, concurrency: 4, rescanDays: 0 }));
  OSS._resetOsScanSettingsCacheForTest();
  OSS._setTargetRandomForTest(lcg(11));
  let r;
  try { r = await quietly(() => OSS.runOsScanNow(vc, { trigger: 'auto' })); } finally { OSS._setTargetRandomForTest(null); }
  assert.equal(sv.rejByUser.svcM1 || 0, 0, 'OS 판별 — 거부 0');
  assert.equal(r.systemSkipped, 2, `vCLS 2대 뺌: ${JSON.stringify(r)}`);
  assert.ok(sv.calls > before);
});

test('결정 ② — 게스트 조사 작업 4개(vCenter 4곳 · 같은 공용 계정 · 전부 틀림)가 동시에: 거부 ≤ 4(예전 3 × 4 = 12) · 기록은 4곳 모두 계정 전체 끊김 · 30분 뒤 주기 0', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['gL3a', 'gL3b', 'gL3c', 'gL3d'];
  const vms = vcs.flatMap((vc) => Array.from({ length: 10 }, (_, i) => vmRow(vc, i + 1)));
  const cr = { username: 'CORP\\svcL3', password: 'rotated' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (let n = 1; n <= 10; n++) sv.bad.add(`vm-${n}`);
  for (const vc of vcs) GS.saveGuestScan({ name: `L3-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100 });
  await gsAt(0, () => Promise.all(GS.guestScanTick(Date.now() + 365 * 24 * 60 * T)));
  const first = sv.rejByUser['CORP\\svcL3'] || 0;
  assert.ok(first >= 3 && first <= 4, `동시 작업 4개 — 거부 ${first} ≤ 4`);
  assert.deepEqual(vcs.map((vc) => ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, cr)))), ['account', 'account', 'account', 'account']);
  await gsAt(31, () => Promise.all(GS.guestScanTick(Date.now() + 2 * 365 * 24 * 60 * T)));
  assert.equal(sv.rejByUser['CORP\\svcL3'] || 0, first, '30분 뒤 주기 — 추가 거부 0(실행기의 계정 전체 끊김과 같다)');
});

test('결정 ② — 같은 공용 계정의 작업이 차례로(5분 간격 · vCenter 셋): 거부 ≤ 4 · 셋째 작업은 시도 0', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['gSq1', 'gSq2', 'gSq3'];
  const vms = vcs.flatMap((vc) => Array.from({ length: 8 }, (_, i) => vmRow(vc, i + 1)));
  const cr = { username: 'svcSeq', password: 'bad' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (let n = 1; n <= 8; n++) sv.bad.add(`vm-${n}`);
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `SQ-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
  const tally = [];
  for (const [i, j] of jobs.entries()) { await gsAt(i * 5, () => GS.runGuestScanNow(j.id, { trigger: 'schedule' })); tally.push(sv.rejByUser.svcSeq || 0); }
  assert.ok(tally[2] <= 4, `차례로 — 거부 ${tally}(예전 3 + 3 + 3)`);
  assert.equal(tally[2], tally[1], '셋째 작업 시도 0');
  assert.equal(ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev('gSq3', cr))), 'account', '끊긴 뒤에 든 작업의 vCenter 도 계정 전체 끊김 기록(D5)');
});

test('결정 ② · L2 — 같은 vCenter 의 두 작업(로그인 실패 · 네트워크 · 같은 공용 계정)이 같은 틱에: 처음 3 · 표지 없음 → 31분 뒤 다시 시도 ≤ 3 · 표지 → 62분 뒤 0 · 작업 계정을 같이 쓰는 두 작업은 기록을 함께', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gL2';
  const vms = Array.from({ length: 20 }, (_, i) => vmRow(vc, i + 1));
  const cr = { username: 'svcL2', password: 'bad' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  for (let n = 1; n <= 20; n++) sv.bad.add(`vm-${n}`);
  GS.saveGuestScan({ name: 'L2-lf', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100 });
  GS.saveGuestScan({ name: 'L2-net', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100 });
  const rec = () => gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, cr));
  const big = 365 * 24 * 60 * T;
  await gsAt(0, () => Promise.all(GS.guestScanTick(Date.now() + big)));
  const w1 = sv.rejByUser.svcL2 || 0;
  assert.equal(w1, 3, `같은 틱의 두 작업 — 한 장부라 3(예전 3 + 3): ${w1}`);
  assert.equal(ACCT.acctStopKind(rec()), 'vc-only'); assert.equal(ACCT.isRetrySpent(rec()), false, '처음 멈춤에 표지 없음');
  await gsAt(31, () => Promise.all(GS.guestScanTick(Date.now() + 2 * big)));
  const w2 = (sv.rejByUser.svcL2 || 0) - w1;
  assert.ok(w2 >= 1 && w2 <= 3, `다시 시도 ${w2} ≤ 3`);
  assert.equal(ACCT.isRetrySpent(rec()), true);
  await gsAt(62, () => Promise.all(GS.guestScanTick(Date.now() + 3 * big)));
  assert.equal((sv.rejByUser.svcL2 || 0) - w1 - w2, 0);
  // 작업 계정 — 두 작업이 같은 계정을 같은 vCenter 에: 한 장부 · 기록은 두 작업 모두에(작업마다의 기록 id 그대로)
  fresh();
  world({ vcs: [vc], vms, gset: {} });
  for (let n = 1; n <= 20; n++) sv.bad.add(`vm-${n}`);
  const a = GS.saveGuestScan({ name: 'J-a', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'dom\\job', guestPass: 'bad' });
  const b = GS.saveGuestScan({ name: 'J-b', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 1, maxVms: 100, guestUser: 'dom\\job', guestPass: 'bad' });
  await gsAt(0, () => Promise.all([GS.runGuestScanNow(a.id, { trigger: 'schedule' }), GS.runGuestScanNow(b.id, { trigger: 'schedule' })]));
  assert.equal(sv.rejByUser['dom\\job'], 3, `작업 계정 두 작업 — 3: ${sv.rejByUser['dom\\job']}`);
  for (const j of [a, b]) assert.equal(ACCT.acctStopKind(GS.guestScanAuthGuard.peekAuthStop({ id: `gscan|${j.id}`, username: 'dom\\job', password: 'bad' })), 'vc-only', `${j.name} 의 기록`);
  for (const j of GS.listGuestScans()) GS.removeGuestScan(j.id);
});

test('L8(실제 OS 판별) — 정지 기록 파일을 못 읽는 동안: 고르기는 빼지 않고 일꾼이 탐침(지문마다 한 대상) — 통하면 나머지도 조사(예전: 전 대상 건너뜀)', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'gL8';
  const vms = Array.from({ length: 5 }, (_, i) => vmRow(vc, i + 1));
  world({ vcs: [vc], vms, gset: { [vc]: { username: 'svcL8', password: 'pw' } } });
  fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope: vc, maxVms: 100, concurrency: 4, rescanDays: 0 }));
  OSS._resetOsScanSettingsCacheForTest();
  const file = gpuAuthGuard._fileForTest();
  fs.mkdirSync(file, { recursive: true });   // EISDIR — 읽기 오류(10회차 L3 시험과 같은 방법)
  try {
    assert.ok(gpuAuthGuard.unreadable(), '못 읽는 중');
    await quietly(() => OSS.runOsScanNow(vc, { trigger: 'auto' }));
    assert.equal(Object.keys(sv.startByVm).length, 5, `탐침이 통한 뒤 나머지도 조사 — ${Object.keys(sv.startByVm).length}/5`);
    // 탐침이 거부되면 같은 지문의 나머지는 시도하지 않는다(일꾼 바로 앞의 authStopFor — 못 읽는 동안 계정 잠금 쪽으로)
    svReset(); ACCT._resetAcctMemoryForTest();
    const cr2 = { username: 'svcL8b', password: 'pw' };
    const vc2 = 'gL8b';   // 앞에서 조사한 VM 은 다시 고르지 않는다(rescanDays 0) — 새 vCenter · 새 VM
    world({ vcs: [vc2], vms: Array.from({ length: 5 }, (_, i) => vmRow(vc2, i + 11)), gset: { [vc2]: cr2 } });
    fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope: vc2, maxVms: 100, concurrency: 4, rescanDays: 0 }));
    OSS._resetOsScanSettingsCacheForTest();
    for (let n = 11; n <= 15; n++) sv.bad.add(`vm-${n}`);
    const r = await quietly(() => OSS.runOsScanNow(vc2, { trigger: 'auto' }));
    assert.equal(sv.rejByUser.svcL8b, 1, `못 읽는 동안 거부 ${sv.rejByUser.svcL8b} — 지문마다 한 대상`);
    assert.ok(r.auth?.vmUnread >= 1, `못 읽음으로 건너뛴 수를 싣는다: ${JSON.stringify(r.auth)}`);
  } finally { fs.rmSync(file, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
});

test('결정 ①(실제 OS 판별 수동) — 앞 vCenter 에서 계정이 열려(동시 8) 있어도 멈춰 있던 vCenter 는 하나씩 — 추가 거부 ≤ 3 · 표지', { timeout: 120_000 }, async () => {
  fresh();
  const A = 'gP1a'; const B = 'gP1b';
  const vms = [...Array.from({ length: 2 }, (_, i) => vmRow(A, i + 1)), ...Array.from({ length: 16 }, (_, i) => vmRow(B, i + 21))];
  const cr = { username: 'svcP1', password: 'pw' };
  world({ vcs: [A, B], vms, gset: { [A]: cr, [B]: cr } });
  for (let n = 21; n <= 36; n++) sv.bad.add(`vm-${n}`);
  const ad = guestAccountStopDev(B, cr);
  gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
  fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope: 'all', maxVms: 100, concurrency: 8, rescanDays: 0 }));
  OSS._resetOsScanSettingsCacheForTest();
  OSS._setAcctClockForTest(() => Date.now() + 31 * T);
  try { await quietly(() => OSS.runOsScanNow(undefined, { trigger: 'manual' })); } finally { OSS._setAcctClockForTest(null); }
  const rej = sv.rejByUser.svcP1 || 0;
  assert.ok(rej >= 1 && rej <= 3, `수동 다시 시도 거부 ${rej} ≤ 3(결정 전: 동시 8 이 함께)`);
  assert.equal(ACCT.isRetrySpent(gpuAuthGuard.peekAuthStop(ad)), true);
  // vCenter 마다의 워밍업(첫 통함 전 하나씩)은 계정과 무관한 실패 3번이면 끝난다 — 그 뒤에도 멈춰 있던 vCenter 는 한 번에 하나(결정 ①)여야 거부가 3 에서 멈춘다
  fresh();
  const C2 = 'gP2b';
  const vms2 = [...Array.from({ length: 2 }, (_, i) => vmRow(A, i + 41)), ...Array.from({ length: 16 }, (_, i) => vmRow(C2, i + 51))];
  world({ vcs: [A, C2], vms: vms2, gset: { [A]: cr, [C2]: cr } });
  for (let n = 51; n <= 53; n++) sv.tools.add(`vm-${n}`);
  for (let n = 54; n <= 66; n++) sv.bad.add(`vm-${n}`);
  const ad2 = guestAccountStopDev(C2, cr);
  gpuAuthGuard.markAuthStopped(ad2.id, ad2, ACCT.acctReason('vc-only', '앞선 정지'));
  OSS._resetOsScanSettingsCacheForTest();
  OSS._setAcctClockForTest(() => Date.now() + 31 * T); OSS._setTargetRandomForTest(() => 0.999999);
  try { await quietly(() => OSS.runOsScanNow(undefined, { trigger: 'manual' })); } finally { OSS._setAcctClockForTest(null); OSS._setTargetRandomForTest(null); }
  const rej2 = sv.rejByUser.svcP1 || 0;
  assert.ok(rej2 >= 1 && rej2 <= 3, `도구 꺼짐 3대 뒤에도 하나씩 — 거부 ${rej2} ≤ 3(결정 전: 워밍업이 끝나 동시 8)`);
});

/* ══════════════════ K1 · L7 — guestops ══════════════════ */
test('K1 · L7 — runGuestScript: 올리기 요청이 통한 뒤의 전송 실패는 logonAccepted · 올리기 요청의 계정 거부는 아님 · 크기 0 의 받기 실패는 readFailed.empty', async () => {
  const files = new Map(); const st = { put500: false, get404: false };
  const fsrv = http.createServer((req, res) => {
    const k = new URL(req.url, 'http://x').searchParams.get('k') || '';
    if (req.method === 'PUT') { const ch = []; req.on('data', (d) => ch.push(d)); req.on('end', () => { if (st.put500) { res.writeHead(500); res.end(); return; } files.set(k, Buffer.concat(ch).toString()); res.writeHead(200); res.end(); }); return; }
    if (st.get404 || !files.has(k)) { res.writeHead(404); res.end('no file'); return; }
    res.writeHead(200); res.end(files.get(k));
  });
  await new Promise((r) => fsrv.listen(0, '127.0.0.1', r));
  const port = fsrv.address().port;
  const mk = ({ onCall = null, size = null } = {}) => ({
    vc: { host: `http://127.0.0.1:${port}` }, sc: { guestOperationsManager: 'gom' }, holdLogout() {},
    async retrieveObjectProps() { return [{ props: MGR }]; },
    async callRaw(xml) {
      const op = /<(\w+) xmlns="urn:vim25"/.exec(xml)?.[1] || '';
      const sp = onCall ? await onCall(op) : undefined; if (sp !== undefined) return sp;
      const tag = (t) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1] || '';
      if (op === 'InitiateFileTransferToGuest') return `<returnval>http://127.0.0.1:${port}/up?k=${encodeURIComponent(tag('guestFilePath'))}</returnval>`;
      if (op === 'StartProgramInGuest') return '<returnval>4242</returnval>';
      if (op === 'ListProcessesInGuest') return '<returnval><pid>4242</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>';
      if (op === 'InitiateFileTransferFromGuest') { const p = tag('guestFilePath'); return `<returnval><url>http://127.0.0.1:${port}/down?k=${encodeURIComponent(p)}</url><size>${size ?? Buffer.byteLength(files.get(p) || '')}</size></returnval>`; }
      return `<${op}Response/>`;
    },
  });
  const run = (c) => GOPS.runGuestScript(c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
  try {
    st.put500 = true;
    await assert.rejects(run(mk()), (e) => e.xferFailed === true && e.logonAccepted === true && GOPS.guestLogonAccepted(e));
    st.put500 = false;
    await assert.rejects(run(mk({ onCall: (op) => { if (op === 'InitiateFileTransferToGuest') throw Object.assign(new Error('InvalidGuestLogin'), { fault: 'InvalidGuestLogin' }); } })), (e) => e.guestAuth === true && !GOPS.guestLogonAccepted(e));
    await assert.rejects(run(mk({ onCall: (op) => { if (op === 'InitiateFileTransferToGuest') throw Object.assign(new Error('GuestOperationsUnavailable'), { fault: 'GuestOperationsUnavailable' }); } })), (e) => !GOPS.guestLogonAccepted(e), '첫 요청이 계정과 무관하게 실패 — 수락 아님');
    await assert.rejects(run(mk({ onCall: (op) => { if (op === 'StartProgramInGuest') throw Object.assign(new Error('NoPermission'), { fault: 'NoPermission' }); } })), (e) => GOPS.guestLogonAccepted(e), '올리기가 통한 뒤의 실패 — 수락');
    st.get404 = true;
    const r0 = await run(mk({ size: 0 }));
    assert.deepEqual([r0.readFailed?.transfer, r0.readFailed?.empty], [false, true], '크기 0 — 빈 파일');
    const r1 = await run(mk({ size: 40 }));
    assert.equal(r1.readFailed?.empty, undefined, '크기가 있는데 받지 못함 — 빈 파일 아님');
  } finally { await new Promise((r) => { fsrv.closeAllConnections?.(); fsrv.close(r); }); }
});

/* ══════════════════ K6 — 다른 도구의 .bat ══════════════════ */
test('K6 — OS 판별 · 로그인 실패 조사 · 네트워크 조사의 .bat 는 powershell 을 절대 경로로(이름만 부르는 줄 없음)', () => {
  for (const f of ['../src/inventory/osDetect.js', '../src/security/guestLoginScan.js', '../src/security/guestNetScan.js']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    const m = /const WIN_SCRIPT =\s*(?:\(n\) =>)?\s*([\s\S]*?);\n/.exec(src);
    assert.ok(m, f);
    const val = new Function('n', `return ${m[1]}`)(80);
    assert.match(val, /"%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe" -NoProfile/, f);
    assert.doesNotMatch(val.replace(/"%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe"/g, ''), /(^|[\s"'])powershell(\.exe)?[\s"]/im, `${f}: 이름만 부르는 powershell`);
  }
});

/* ══════════════════ S → R — L-AC-01 읽기 실패 ══════════════════ */
function runLinux({ shadow, fakeAwk = false }) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg11r-'));
  try {
    let s = SCR.buildLinuxScript({ nonce: NONCE });
    if (process.getuid?.() === 0) s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
    const fb = path.join(d, 'bin'); fs.mkdirSync(fb);
    // gawk 꼴 흉내: 입력 파일을 열지 못해도 END 를 돈다(gawk 는 못 연 명령줄 파일을 경고하고 건너뛴다) — 그림자 파일 이름을 빈 입력으로 바꿔 실제 awk 를 부른다
    const real = spawnSync('sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    if (fakeAwk) fs.writeFileSync(path.join(fb, 'awk'), `#!/bin/sh\nfor a; do shift; if [ "$a" = "${d}/shadow" ]; then set -- "$@" /dev/null; else set -- "$@" "$a"; fi; done\nexec ${real} "$@"\n`, { mode: 0o755 });
    s = s.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH', `PATH=${fb}:/usr/sbin:/usr/bin:/sbin:/bin:$PATH`).split('/etc/shadow').join(`${d}/shadow`);
    if (shadow === 'dir') fs.mkdirSync(path.join(d, 'shadow')); else fs.writeFileSync(path.join(d, 'shadow'), shadow);
    const f = path.join(d, 's.sh'); fs.writeFileSync(f, s);
    return spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 }).stdout;
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
}
const ac01 = (out) => out.split('\n').filter((l) => / L-AC-01 /.test(l)).map((l) => l.replace(/^OSSEC1 /, '').trim());
test('S — L-AC-01: awk 가 그림자 파일을 열지 못해 END 만 돌면(gawk) 0 이 아니라 못 읽음(E fail) · 빈 파일 · 폴더도 못 읽음 · 정상 파일은 수 · 이름', { skip: process.platform !== 'linux' }, () => {
  assert.deepEqual(ac01(runLinux({ shadow: 'root:$6$x:19000::::::\nbob::19000::::::\n' })), ['V L-AC-01 count 1', 'V L-AC-01 names bob']);
  assert.deepEqual(ac01(runLinux({ shadow: 'root:$6$x:19000::::::\n', fakeAwk: true })), ['E L-AC-01 fail'], '열지 못함(gawk 꼴) — 예전 count 0 통과');
  assert.deepEqual(ac01(runLinux({ shadow: '' })), ['E L-AC-01 fail'], '빈 파일(줄 0)');
  assert.deepEqual(ac01(runLinux({ shadow: 'dir' })), ['E L-AC-01 fail'], '폴더');
});

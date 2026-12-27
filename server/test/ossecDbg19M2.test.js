import './_isolateConfig.js';
/**
 * OS 보안 점검 — 디버깅 19회차 C 묶음 회귀 ② R18-M2(18회차 반증 R: 확인 고리의 credsOf 를 넘기지 않는 도구가 확인을 내면 낡은 후보로 맞는 공용 계정을 굳게 끊는다).
 *
 *  §P2    pwrotate 가 아닌 방법으로 한 vCenter(Y)의 VM 비밀번호를 바꾸고 설정에서 VM 별 계정(같은 이름 · 새 값)으로 저장한 뒤, 다른 vCenter(X)의 일부 VM 거부를
 *         OS 판별이 냄 — 확인이 Y 의 낡은 후보로 가서 공용 계정이 굳게 끊기던 것(수정 전) → 지금 저장 계정 키가 다른 후보는 건너뛴다(끊김 없음 · X 의 통하는 VM 은 수집).
 *         대조: GPU 폴이 내면 수정 전에도 끊기지 않았다(credsOf 가 있었다).
 *  ①     다섯 곳(OS 보안 실행기 · OS 판별 · 심층 검색 · 게스트 테스트 · 게스트 계정 추가)이 credsOf(gpuStoredCredsOf)를 넘긴다(두 수동 길은 acctManual 하나).
 *  ②     GPU 게스트 설정 저장(saveGpuGuestSettings — 화면 PUT · 키볼트 · pwrotate 저장 계정 갱신 · 엣지 배포 적용)이 저장 계정이 바뀐 VM · vCenter 를 옛 키의 확인 후보에서 뺀다 —
 *         도구가 credsOf 를 넘기지 않아도 닫힌다. 바뀐 자리 판정(changedGuestKeys)은 순수.
 *  남는 한계(결함 아님 — R.md): 저장 계정은 그대로이고 VM 비밀번호만 바뀐 경우는 구별할 근거가 없다(끊김 — 그대로 둔다).
 * 가짜 vCenter(SOAP · 127.0.0.1 임시 포트)만 쓴다.
 */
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

const ACCT = await import('../src/ossec/acctGate.js');
const GSET = await import('../src/gpu/settings.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { store } = await import('../src/store.js');
const OSS = await import('../src/inventory/osScanner.js');
const GPU = await import('../src/gpu/poller.js');
const { stripComments } = await import('./_stripComments.js');

/* ── 가짜 vCenter(SOAP) — 시험을 선언하기 전에 띄운다 ── */
const ENV = (inner) => '<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' + inner + '</soapenv:Body></soapenv:Envelope>';
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><perfManager type="PerformanceManager">PerfMgr</perfManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><fullName>VMware vCenter Server 8.0.2</fullName><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const GOM_PROPS = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj><propSet><name>processManager</name><val type="GuestProcessManager" xsi:type="ManagedObjectReference">gProc</val></propSet><propSet><name>fileManager</name><val type="GuestFileManager" xsi:type="ManagedObjectReference">gFile</val></propSet><propSet><name>authManager</name><val type="GuestAuthManager" xsi:type="ManagedObjectReference">gAuth</val></propSet></returnval></RetrievePropertiesResponse>');
const OS_OUT = '===OSRELEASE===\nPRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\nVERSION_ID="9.3"\nID=rocky\n===KERNEL===\nLinux 5.14.0\n';
const sv = { bad: new Set(), valVms: [] };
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
  const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
  if (body.includes('ValidateCredentialsInGuest')) {
    sv.valVms.push(vm);
    if (sv.bad.has(vm)) return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    if (sv.bad.has(vm)) return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
    const host = `http://127.0.0.1:${srv.address().port}`;
    if (op === 'InitiateFileTransferToGuest') return send(200, ENV(`<InitiateFileTransferToGuestResponse xmlns="urn:vim25"><returnval>${host}/up?vm=${encodeURIComponent(vm)}</returnval></InitiateFileTransferToGuestResponse>`));
    if (op === 'StartProgramInGuest') return send(200, ENV('<StartProgramInGuestResponse xmlns="urn:vim25"><returnval>4242</returnval></StartProgramInGuestResponse>'));
    if (op === 'ListProcessesInGuest') return send(200, ENV('<ListProcessesInGuestResponse xmlns="urn:vim25"><returnval><pid>4242</pid><endTime>2026-01-01T00:00:00Z</endTime><exitCode>0</exitCode></returnval></ListProcessesInGuestResponse>'));
    if (op === 'InitiateFileTransferFromGuest') { const p = /<guestFilePath>([^<]*)<\/guestFilePath>/.exec(body)?.[1] || ''; const size = p.endsWith('.out') ? Buffer.byteLength(OS_OUT) : 0; return send(200, ENV(`<InitiateFileTransferFromGuestResponse xmlns="urn:vim25"><returnval><url>${host}/down?p=${encodeURIComponent(p)}</url><size>${size}</size></returnval></InitiateFileTransferFromGuestResponse>`)); }
    return send(200, ENV(`<${op}Response xmlns="urn:vim25"></${op}Response>`));
  }
  if (body.includes('GuestOperationsManager')) return send(200, GOM_PROPS);
  if (body.includes('<RetrieveProperties')) return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
  return send(500, FAULT('NotSupported', 'unexpected'));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const vmRow = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${String(n).padStart(3, '0')}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux (64-bit)', host: `${vc}-h1`, ipAddress: '192.0.2.2', gpu: { type: 'passthrough', passthrough: 1, count: 1 }, ...o });
const moOf = (v) => v.id.split(':')[1];
/** 등록부 · 게스트 계정(파일을 직접 — 저장 함수를 지나지 않는 '손으로 바꾼' 설정) · 스냅샷. */
function setup(vcs, vms, cr, { perVm = null, enabled = vcs } = {}) {
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: vcs.map((id) => ({ id, name: id, host: HOST, username: 'administrator@vsphere.local', password: 'good', enabled: true, timeoutMs: 5000 })) }));
  const vcenters = Object.fromEntries(vcs.map((vc) => [vc, { enabled: enabled.includes(vc), ...cr, ...(perVm?.[vc] ? { vms: perVm[vc] } : {}) }]));
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ enabled: true, collectMethod: 'guestops', concurrency: 1, timeoutMs: 3000, vcenters }));
  store.snapshot = { ...(store.get() || {}), source: 'live', vcenters: vcs.map((id) => ({ id, name: id, status: 'connected' })), vms, hosts: vcs.map((vc) => ({ id: `${vc}:host-1`, name: `${vc}-h1`, vcenterId: vc, gpus: [{ mode: 'passthrough' }] })) };
  GPU._resetGpuStoredCredsMemoForTest();
}
const fresh = () => { gpuAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); GPU._resetGpuSshHoldForTest(); GPU._resetGpuStoredCredsMemoForTest(); sv.bad.clear(); sv.valVms = []; };
const led = (cr) => { const L = ACCT._ledgerOfForTest(cr); return { cut: L?.cut?.kind ?? null, hard: L?.cut?.hard ?? null }; };
const kindAt = (vc, cr) => ACCT.acctStopKind(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, cr)));
const osScanCfg = (scope) => { fs.writeFileSync(path.join(DIR, 'os-scan.json'), JSON.stringify({ enabled: true, intervalMin: 5, scope, maxVms: 100, concurrency: 1, rescanDays: 0 })); OSS._resetOsScanSettingsCacheForTest(); };

/** §P2 한 장면 — rejectsFrom: 'os'(OS 판별이 X 의 거부를 냄) · 'gpu'(GPU 폴이 냄 — 대조). */
async function sceneP2(rejectsFrom, n0) {
  fresh();
  const vcs = [`p2${rejectsFrom}X`, `p2${rejectsFrom}Y`];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => vmRow(vc, n0 + k * 100 + i)));
  const cr = { username: 'root', password: 'shared-old' };
  setup(vcs, vms, cr);
  GPU._setGpuTargetRandomForTest(() => 0.999);
  await quietly(() => GPU.pollGpuGuestOnce());   // 첫 폴 — 열두 대 모두 통함(두 vCenter 에 확인 후보)
  const X = vms.filter((v) => v.vcenterId === vcs[0]); const Y = vms.filter((v) => v.vcenterId === vcs[1]);
  // 관리자가 pwrotate 밖에서 Y 의 VM 비밀번호를 바꾸고 설정 파일에 VM 별 계정(같은 이름 · 새 값)으로 넣음 — 저장 함수를 지나지 않음(forgetVm 을 부르는 곳이 없던 길)
  for (const v of Y) sv.bad.add(moOf(v));
  for (const v of X.slice(0, 3)) sv.bad.add(moOf(v));   // X 는 바뀌는 도중 — 셋이 옛 값을 거부
  setup(vcs, vms, cr, { enabled: rejectsFrom === 'gpu' ? [vcs[0]] : [], perVm: { [vcs[1]]: Object.fromEntries(Y.map((v) => [v.id, { username: 'root', password: 'hand-new' }])) } });
  const vb = sv.valVms.length;
  let osFound = null;
  if (rejectsFrom === 'gpu') await quietly(() => GPU.pollGpuGuestOnce());
  else { osScanCfg(vcs[0]); OSS._setTargetRandomForTest(() => 0.999); try { osFound = (await quietly(() => OSS.runOsScanNow(vcs[0], { trigger: 'auto' }))).found; } finally { OSS._setTargetRandomForTest(null); } }
  GPU._setGpuTargetRandomForTest(null);
  const confirmTo = sv.valVms.slice(vb).map((m) => (Y.some((v) => moOf(v) === m) ? 'Y' : 'X'));
  return { rejectsFrom, after: led(cr), confirmTo, diskX: kindAt(vcs[0], cr), osFound };
}

test('§P2 손으로 바꾼 저장 계정 — OS 판별이 거부를 내도 Y 의 낡은 후보로 확인하지 않는다(끊김 없음 · X 의 통하는 VM 셋 수집) · 대조: GPU 폴', { timeout: 120_000 }, async () => {
  const os = await sceneP2('os', 91000);
  const gpu = await sceneP2('gpu', 91500);
  console.log(`§P2 ${JSON.stringify(os)}`);
  console.log(`§P2 ${JSON.stringify(gpu)}`);
  // 수정 전(18회차 R 재현): {"rejectsFrom":"os","after":{"cut":"confirmed","hard":true},"confirmTo":["Y"],"diskX":"account","osFound":0}
  assert.deepEqual(os.after, { cut: null, hard: null }, JSON.stringify(os));
  assert.equal(os.confirmTo.includes('Y'), false, '낡은 후보(Y)로 확인하지 않는다');
  assert.equal(os.diskX, null);
  assert.equal(os.osFound, 3, 'X 의 통하는 VM 셋은 수집');
  assert.deepEqual(gpu.after, { cut: null, hard: null }, 'GPU 폴(대조)');
  assert.equal(gpu.confirmTo.includes('Y'), false);
});

test('① 다섯 곳(실행기 · OS 판별 · 심층 검색 · 게스트 테스트 · 게스트 계정 추가)이 확인 고리에 credsOf(gpuStoredCredsOf)를 넘긴다 — createAcctRun 을 부르는 곳 전부', () => {
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  const sites = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) { const s = stripComments(fs.readFileSync(p, 'utf8')); const n = (s.match(/\bcreateAcctRun\(\{/g) || []).length; if (n && path.relative(SRC, p) !== 'ossec/acctGate.js') sites[path.relative(SRC, p)] = s; } } };   // acctGate.js 는 정의
  walk(SRC);
  assert.deepEqual(Object.keys(sites).sort(), ['gpu/poller.js', 'guest/acctManual.js', 'inventory/osScanner.js', 'ossec/runner.js', 'search/deepSearch.js', 'security/guestScanScheduler.js'], '장부에 붙는 도구의 실행 자리(두 수동 길 — 게스트 테스트 · 게스트 계정 추가 — 은 acctManual 하나)');
  for (const [f, s] of Object.entries(sites)) {
    const at = s.indexOf('createAcctRun({');
    const end = s.indexOf('\n  });', at);
    assert.match(s.slice(at, end > at ? end : at + 4000), /credsOf:\s*gpuStoredCredsOf/, `${f} — credsOf 를 넘긴다`);
    if (f !== 'gpu/poller.js') assert.match(s, /import \{ gpuStoredCredsOf \} from '\.\.\/gpu\/poller\.js';/, `${f} — 같은 함수(판정 하나)`);
  }
  // 두 수동 길은 acctManual 의 손잡이를 쓴다(따로 createAcctRun 을 만들지 않는다)
  for (const f of ['routes/admin/gpuGuest.js', 'guest/accountService.js']) assert.match(stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')), /createManualAcctRun\(/, f);
});

/** 장부에 확인 후보를 만든다 — Y 의 VM 은 공용 계정(출처 vc)과 VM 별 계정(vm) · X 의 VM 하나. credsOf 를 넘기지 않는 실행(옛 도구와 같은 꼴). */
async function seedCands(cr) {
  const run = ACCT.createAcctRun({ concurrency: 1, guard: gpuAuthGuard, stopDev: guestAccountStopDev, validate: async () => true });
  for (const [vc, vm, source] of [['sY', 'sY:vm-1', 'vc'], ['sY', 'sY:vm-2', 'vc'], ['sY', 'sY:vm-3', 'vm'], ['sW', 'sW:vm-5', 'input'], ['sW', 'sW:vm-6', 'vc'], ['sX', 'sX:vm-1', 'vc']]) {
    const c = { ...cr, source };
    const g = run.gateOf(c); const rel = await run.acquire(g, vc);
    try { const gen = run.begin(g, vc, c); run.succeed(g, vc, gen, c, { vcId: vc, moref: vm.split(':')[1], creds: c, vmId: vm }); await run.end(g, vc); } finally { rel(); }
  }
  run.close();
}
const cands = (cr) => Object.fromEntries([...(ACCT._ledgerOfForTest(cr)?.good || new Map())].map(([vc, l]) => [vc, l.map((x) => x.vmId).sort()]));

test('② 설정 저장이 저장 계정이 바뀐 VM · vCenter 를 옛 키의 확인 후보에서 뺀다(도구와 무관) — VM 별 칸 · 공용 계정 · 칸 지움 · 값 그대로면 남김', async () => {
  const cr = { username: 'root', password: 'shared-old' };
  // 처음 설정: 두 vCenter 공용 계정 + Y 의 vm-3 은 VM 별 칸(같은 값)
  fs.writeFileSync(path.join(DIR, 'gpu-guest.json'), JSON.stringify({ vcenters: { sY: { enabled: true, username: 'root', password: 'shared-old', vms: { 'sY:vm-3': { username: 'root', password: 'shared-old' } } }, sW: { enabled: true, username: 'root', password: 'shared-old' }, sX: { enabled: true, username: 'root', password: 'shared-old' } } }));
  ACCT._resetAcctMemoryForTest();
  await seedCands(cr);
  assert.deepEqual(cands(cr), { sY: ['sY:vm-1', 'sY:vm-2', 'sY:vm-3'], sW: ['sW:vm-5', 'sW:vm-6'], sX: ['sX:vm-1'] });
  // VM 별 칸(새 값) — 그 VM 만 뺀다
  GSET.saveGpuGuestSettings({ vcenters: { sY: { vms: { 'sY:vm-1': { username: 'root', password: 'hand-new' } } } } });
  assert.deepEqual(cands(cr), { sY: ['sY:vm-2', 'sY:vm-3'], sW: ['sW:vm-5', 'sW:vm-6'], sX: ['sX:vm-1'] }, 'VM 별 칸으로 바뀐 VM');
  // 공용 계정 값이 바뀜 — 그 vCenter 의 공용 출처 후보를 뺀다 · VM 별 칸이 옛 값 그대로인 VM(vm-3 · 같은 저장에서 옛 값을 VM 별 칸으로 둔 vm-2 — 후보의 출처는 'vc')은 남긴다 · 다른 vCenter 는 그대로
  GSET.saveGpuGuestSettings({ vcenters: { sY: { username: 'root', password: 'shared-new', vms: { 'sY:vm-2': { username: 'root', password: 'shared-old' } } } } });
  assert.deepEqual(cands(cr), { sY: ['sY:vm-2', 'sY:vm-3'], sW: ['sW:vm-5', 'sW:vm-6'], sX: ['sX:vm-1'] }, '공용 계정이 바뀐 vCenter');
  GSET.saveGpuGuestSettings({ vcenters: { sW: { username: 'root', password: 'shared-new' } } });
  assert.deepEqual(cands(cr), { sY: ['sY:vm-2', 'sY:vm-3'], sW: ['sW:vm-5'], sX: ['sX:vm-1'] }, '손으로 넣은 계정(input)의 후보는 저장 계정이 아니다(staleCand 와 같은 규칙)');
  assert.equal(ACCT.forgetVm(cr, 'sW', 'sW:vm-5'), true);   // 아래 장면은 저장 계정 후보만으로
  // 바뀌지 않은 저장(같은 값 · 빈 비밀번호 = 기존 유지)은 아무것도 빼지 않는다
  GSET.saveGpuGuestSettings({ vcenters: { sX: { username: 'root', password: '' } } });
  assert.deepEqual(cands(cr), { sY: ['sY:vm-2', 'sY:vm-3'], sX: ['sX:vm-1'] });
  // VM 별 칸 지움(공용으로 — 공용은 이제 새 값) → 그 VM 들의 옛 키도 뺀다
  GSET.saveGpuGuestSettings({ vcenters: { sY: { vms: { 'sY:vm-2': null, 'sY:vm-3': null } } } });
  assert.deepEqual(cands(cr), { sX: ['sX:vm-1'] });
  // 그 뒤 X 의 거부가 확인을 부르는 도구가 credsOf 를 넘기지 않아도 — 낡은 후보가 없어 맞는 후보(X)로 확인한다(끊김 없음)
  const seen = [];
  const run = ACCT.createAcctRun({ concurrency: 1, guard: gpuAuthGuard, stopDev: guestAccountStopDev, sessionOf: () => ({}), validate: async (sc, moref) => { seen.push(moref); return true; } });
  const c = { ...cr, source: 'vc' };
  for (const vm of ['sX:vm-7', 'sX:vm-8', 'sX:vm-9']) { const g = run.gateOf(c); const rel = await run.acquire(g, 'sX'); try { if (run.blockedWhy(g, 'sX', c)) continue; run.begin(g, 'sX', c); try { await run.reject(g, 'sX', 'x', vm); } finally { await run.end(g, 'sX'); } } finally { rel(); } }
  run.close();
  assert.deepEqual(seen, ['vm-1'], 'X 의 통했던 VM 으로 확인');
  assert.equal(ACCT._ledgerOfForTest(cr)?.cut ?? null, null);
});

test('② changedGuestKeys — 순수 · Linux/Windows 공용 · VM 별 칸 추가 · 바꿈 · 지움 · 이름만 같음 · 표기 무관(장부 키) · 입력이 모양이 아니어도 던지지 않음', () => {
  const D = GSET.changedGuestKeys;
  const b = { vcenters: { A: { username: 'root', password: 'p1', winUsername: 'Administrator', winPassword: 'w1', vms: { 'A:1': { username: 'root', password: 'v1' } } } } };
  assert.deepEqual(D(b, b), { vm: [], shared: [] });
  const a1 = { vcenters: { A: { ...b.vcenters.A, winPassword: 'w2' } } };
  assert.deepEqual(D(b, a1).shared.map((x) => [x.vcId, x.source, x.creds.username]), [['A', 'vc-win', 'Administrator']]);
  assert.deepEqual(D(b, a1).vm, []);
  const a2 = { vcenters: { A: { ...b.vcenters.A, vms: { 'A:1': { username: 'root', password: 'v2' }, 'A:2': { username: 'root', password: 'v9' } } } } };
  const d2 = D(b, a2);
  assert.deepEqual(d2.vm.map((x) => [x.vmId, x.creds.password]).sort(), [['A:1', 'v1'], ['A:2', 'p1'], ['A:2', 'w1']].sort(), 'VM 별 칸 바꿈 · 새 칸(옛 키는 공용 — OS 를 모르니 둘 다)');
  const a3 = { vcenters: { A: { ...b.vcenters.A, username: 'CORP\\root' } } };
  assert.deepEqual(D(b, a3).shared, [], '장부 키는 표기와 무관(같은 이름 · 같은 값)');
  assert.deepEqual(D({ vcenters: { A: { username: 'root', password: 'p1' } } }, { vcenters: {} }).shared.length, 1, 'vCenter 를 지움');
  for (const bad of [null, undefined, 'x', 42, { vcenters: 'x' }, { vcenters: { A: null } }]) assert.deepEqual(D(bad, b).shared.length >= 0 && D(b, bad).vm.length >= 0, true);
  assert.equal(JSON.stringify(Object.keys(D(b, a2).vm[0])), JSON.stringify(['vcId', 'vmId', 'creds']));
});

test('② 저장 함수 두 길(관리자 저장 · 엣지의 중앙 배포 적용)이 같은 정리를 부른다 · 라우트 PUT 은 저장 함수를 지난다', () => {
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  const s = stripComments(fs.readFileSync(path.join(SRC, 'gpu/settings.js'), 'utf8'));
  for (const fn of ['export function saveGpuGuestSettings(', 'export function applyPulledGpuGuestSettings(']) {
    const at = s.indexOf(fn); const end = s.indexOf('\n}\n', at);
    assert.ok(at > 0 && /forgetChanged\(cur, next\)/.test(s.slice(at, end)), `${fn} — 쓴 뒤 forgetChanged`);
  }
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/gpuGuest.js'), 'utf8')), /adminRouter\.put\('\/gpu-guest\/settings'[\s\S]{0,1500}saveGpuGuestSettings\(body, droppedSecrets\)/);
});

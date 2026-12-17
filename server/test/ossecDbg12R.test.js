/**
 * v3.78 OS 보안 점검 — 디버깅 12회차 R 묶음 회귀(사용자 결정 2026-12-13 '포탈 전체 하나의 장부' — acctGate 재설계).
 *
 *  상한   한 계정 키의 게스트 거부 상한을 무작위 겹침 수백 회로 잰다(세 도구 · 실행 여럿 · 수동 · 주기 · 다시 시도 · 시차 · 마당 끝) — 최악값을 시험이 고정.
 *  M1     거부는 서로 다른 VM 수 — 같은 VM 의 되풀이 거부는 한 번(수동 '이 대상만 다시' 세 번이 vCenter 를 멈추던 길) · 겹치지 않은 실행의 vCenter 셈은 잇지 않음(②).
 *  M2     확인 세션은 실행별 공급자 — 앞 실행이 끝나 세션이 닫힌 '통했던 VM' 은 다시 로그인으로 확인(게스트 조사도) · 공급자가 없으면 판정 못 함.
 *  M3     실행 문은 실행마다 — 같은 계정의 실행 여섯이 각자 동시 수 · 거부 뒤 좁히기는 그 실행만.
 *  K1     30분 넘게 떨어진 같은 계정 작업도 한 장부 — 누적 4 · 그 뒤 0(굳은 끊김이 이어짐 · 늦게 본 vCenter 에도 기록 — D5).
 *  K2     같은 vCenter · 같은 이름 · 다른 암호: 출처 자리(|vm)가 달라 서로 덮지 않음 · 옛 자리 기록도 읽음.
 *  L1     늦게 든 작업은 이 실행의 거부 0 — 식힘 갈래(coolUntil · coolMin) · 글은 사실대로.
 *  L2     다른 도구의 Windows .bat 는 실행 파일을 절대 경로로.  L3 수동 회차 노트.  L4 살아남은 변이(M2 · M6 · M7 · M8 · M11 · M13 · M14 · M16).
 *  C8     runnerStatus running · last 에 retryStopped · id · started · trigger.  C9 두 도구의 건너뜀 응답에 coolMin.
 *  수명   close 로 떨어짐 · 마당 끝에 vCenter 셈 · 멈춤 · 줄을 지움(근거 없음은 이어짐) · 빈 장부 지움 · 장부 상한 · 관리자 해제.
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
const sv = { bad: new Set(), tools: new Set(), xfer: new Set(), slow: new Map(), rejByUser: {}, startByVm: {}, validateByUser: {}, calls: 0, logins: 0, upIn: 0, upMax: 0, inByVm: new Map(), maxDistinct: 0 };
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
    if (sv.bad.has(vm)) return send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
    return send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(body)) {
    sv.calls += 1;
    const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(body)?.[1] || '';
    const user = /<username>([^<]*)<\/username>/.exec(body)?.[1] || '';
    const op = /<(\w+) xmlns="urn:vim25"/.exec(body)?.[1] || '';
    sv.inByVm.set(vm, (sv.inByVm.get(vm) || 0) + 1); sv.maxDistinct = Math.max(sv.maxDistinct, sv.inByVm.size);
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
  try {
    if (!manual && run.periodic(vc, cr).skip) return 'skip';
    if (run.blockedWhy(g, vc, cr)) return 'skip';
    // 주기 실행은 VM 단위 정지(그 VM · 그 계정이 거부한 적 있음)를 건너뛴다 — 세 도구의 일꾼 규칙(vmStopOf) 그대로 · 수동은 시도한다
    if (!manual && cnt.vmStops?.has(`${cr.password}|${vm}`)) return 'skip';
    const gen0 = run.begin(g, vc, cr);
    cnt.in = (cnt.in || 0) + 1; cnt.maxIn = Math.max(cnt.maxIn || 0, cnt.in);
    cnt.inVc = cnt.inVc || {}; cnt.inVc[vc] = (cnt.inVc[vc] || 0) + 1;
    try {
      await sleep(hold);
      const good = typeof ok === 'function' ? ok(vc, vm) : ok;
      if (!good) {
        cnt.rej = (cnt.rej || 0) + 1; cnt.byVc = cnt.byVc || {}; cnt.byVc[vc] = (cnt.byVc[vc] || 0) + 1;
        (cnt.vmStops = cnt.vmStops || new Set()).add(`${cr.password}|${vm}`);
        if (cnt.firstRejIn?.[vc] == null) { cnt.firstRejIn = cnt.firstRejIn || {}; cnt.firstRejIn[vc] = cnt.inVc[vc]; }
        throw authE();
      }
      run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr });
      return 'ok';
    } catch (e) { if (e?.guestAuth) { await run.reject(g, vc, e.message, vm); return 'rej'; } throw e; }
    finally { cnt.in -= 1; cnt.inVc[vc] -= 1; await run.end(g, vc); }
  } finally { rel(); }
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } })); }
/** 도구 하나 — vCenter 들을 vcPar 개씩, 그 안 대상을 conc 개씩. 끝나면 close(마당 끝). */
async function tool({ guard, clock, vcs, perVc, cr, conc, vcPar = 4, ok = false, cnt, rnd = Math.random, manual = false, validate = async () => { throw authE(); }, sessionOf = () => null, relogin = null, close = true, hooks = {} }) {
  const targets = vcs.flatMap((vc) => Array.from({ length: perVc }, (_, i) => ({ vcenterId: vc, vm: `${vc}-m${i}` })));
  const run = ACCT.createAcctRun({ concurrency: conc, guard, stopDev: stopDevOf, validate, now: clock, regIds: vcs, manual, sessionOf, relogin, hooks,
    planned: ACCT.planAccounts(targets, () => cr) });
  try {
    await pool(vcs, vcPar, async (vc) => { await pool(targets.filter((t) => t.vcenterId === vc), conc, (t) => target(run, vc, t.vm, cr, ok, cnt, { manual, hold: 1 + Math.floor(rnd() * 4) })); });
  } finally { if (close) run.close(); }
  return run;
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: ${ms}ms 안에 끝나지 않음(교착 의심)`)), ms))]);

/* ══════════════════ 상한 — 무작위 겹침(코어) ══════════════════ */
test('상한 ① — 어디서도 안 통하는 계정: 식힘(30분) 안에서는 어떤 겹침에서도 포탈 전체 4(vCenter 하나뿐이면 3) — 무작위 300회의 최악값', { timeout: 300_000 }, async (t) => {
  let worst = 0; const hist = {};
  for (let seed = 1; seed <= 300; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 7919);
    const clock = () => BASE + Math.floor(rnd() * 25) * T;   // 도구마다 · 대상마다 다른 시각(같은 30분 창 안)
    const guard = memGuard(() => BASE);
    const cnt = { rej: 0 };
    const all = Array.from({ length: 8 }, (_, i) => `v${i + 1}`);
    const nTools = 1 + Math.floor(rnd() * 4);
    const touched = new Set();
    const jobs = [];
    for (let k = 0; k < nTools; k++) {
      const n = 1 + Math.floor(rnd() * 8);
      const vcs = [...all].sort(() => rnd() - 0.5).slice(0, n);
      vcs.forEach((v) => touched.add(v));
      const o = { guard, clock, vcs, perVc: 1 + Math.floor(rnd() * 12), cr: { username: 'CORP\\svc', password: 'wrong' }, conc: 1 + Math.floor(rnd() * 16), vcPar: 1 + Math.floor(rnd() * 8), ok: false, cnt, rnd, manual: rnd() < 0.5, close: rnd() < 0.7 };
      const stagger = Math.floor(rnd() * 5);
      const sequential = rnd() < 0.3;   // 앞 도구가 끝난(닫힌) 뒤 시작 — 마당이 끝났다 다시 열림
      jobs.push({ o, stagger, sequential });
    }
    const running = [];
    for (const j of jobs) {
      if (j.sequential) await Promise.all(running.splice(0));
      running.push((async () => { await sleep(j.stagger); await tool(j.o); })());
    }
    await withTimeout(Promise.all(running), 20_000, `seed ${seed}`);
    const bound = touched.size >= 2 ? 4 : 3;
    assert.ok(cnt.rej <= bound, `seed ${seed}: 거부 ${cnt.rej} > ${bound}(vCenter ${touched.size}곳 · 도구 ${nTools})`);
    worst = Math.max(worst, cnt.rej); hist[cnt.rej] = (hist[cnt.rej] || 0) + 1;
  }
  t.diagnostic(`최악 ${worst} · 분포 ${JSON.stringify(hist)}`);
  assert.equal(worst, 4, '상한에 실제로 닿는다(무작위가 너무 약하지 않다)');
});

test('상한 ② — 시간을 건너뛴 마당들(31 · 45 · 60분 · 하루): 주기만이면 4 + 다시 시도 탐침 1 = 최악 5 · 굳은 끊김 뒤 주기는 0 · 수동은 식힘 뒤 누를 때마다 1', { timeout: 300_000 }, async (t) => {
  let worst = 0; const hist = {};
  for (let seed = 1; seed <= 200; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 104729);
    let now = BASE;
    const guard = memGuard(() => now);
    const cnt = { rej: 0 };
    const cr = { username: 'svcT', password: 'wrong' };
    const all = Array.from({ length: 6 }, (_, i) => `w${i + 1}`);
    let afterCut = 0;
    const steps = [0, 31, 45, 60, 24 * 60];
    for (const [si, dt] of steps.entries()) {
      now += dt * T;
      const nTools = 1 + Math.floor(rnd() * 3);
      const manual = si > 0 && rnd() < 0.3;
      const before = cnt.rej;
      const cutBefore = !!ACCT._ledgerOfForTest(cr)?.cut?.hard;
      await withTimeout(Promise.all(Array.from({ length: nTools }, () => {
        const vcs = [...all].sort(() => rnd() - 0.5).slice(0, 1 + Math.floor(rnd() * 3));
        return tool({ guard, clock: () => now, vcs, perVc: 1 + Math.floor(rnd() * 6), cr, conc: 1 + Math.floor(rnd() * 8), vcPar: 2, ok: false, cnt, rnd, manual });
      })), 20_000, `seed ${seed} step ${si}`);
      if (cutBefore) {
        // 굳은 끊김이 이어지는 동안: 주기 묶음은 0 · 식힘 뒤 사람이 누른 수동 묶음은 1 까지(한 번 시도 → 거부면 바로 다시 끊김)
        assert.ok(cnt.rej - before <= (manual ? 1 : 0), `seed ${seed} step ${si}: 굳은 끊김 뒤 ${manual ? '수동' : '주기'} 묶음의 거부 ${cnt.rej - before}`);
        afterCut += cnt.rej - before;
      }
    }
    const auto = cnt.rej - afterCut;
    assert.ok(auto <= 5, `seed ${seed}: 굳은 끊김까지의 거부 ${auto} ≤ 5(4 + soft 기록의 다시 시도 탐침 1)`);
    worst = Math.max(worst, auto); hist[auto] = (hist[auto] || 0) + 1;
  }
  t.diagnostic(`자동 최악 ${worst} · 분포 ${JSON.stringify(hist)}`);
  assert.ok(worst >= 4, `상한 근처에 닿는다(최악 ${worst})`);
});

test('상한 ③ — 통하던 계정이 도중에 어디서도 거부: 그 순간 안에 있던 대상 + 3 · 확인 호출 ≤ 2 · 그 뒤 0(굳은 끊김) — 무작위 200회', { timeout: 300_000 }, async (t) => {
  let worstExtra = 0;
  for (let seed = 1; seed <= 200; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 7);
    const guard = memGuard(() => BASE);
    let flipped = false; let inAtFlip = null; let checks = 0;
    const cnt = { rej: 0 };
    const vcs = ['a1', 'a2', 'a3', 'a4'];
    const flipAt = 3 + Math.floor(rnd() * 10);
    let okSeen = 0;
    const ok = () => { if (!flipped) { okSeen += 1; if (okSeen >= flipAt) { flipped = true; inAtFlip = cnt.in; } return true; } return false; };
    const validate = async () => { checks += 1; if (flipped) throw authE(); return true; };
    const cr = { username: 'svcF', password: 'pw' };
    await withTimeout(Promise.all(Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => tool({ guard, clock: () => BASE, vcs, perVc: 6, cr, conc: 1 + Math.floor(rnd() * 8), vcPar: 4, ok, cnt, rnd, validate, sessionOf: () => ({}) }))), 20_000, `seed ${seed}`);
    if (!flipped) continue;
    assert.ok(cnt.rej <= inAtFlip + ACCT.ACCT_THRESHOLD, `seed ${seed}: 거부 ${cnt.rej} ≤ 그 순간 안에 있던 ${inAtFlip} + 3`);
    assert.ok(checks <= ACCT.CONFIRM_TRIES, `seed ${seed}: 확인 호출 ${checks} ≤ ${ACCT.CONFIRM_TRIES}`);
    worstExtra = Math.max(worstExtra, cnt.rej - inAtFlip);
    // 그 뒤 주기는 0
    const after = { rej: 0 };
    await tool({ guard, clock: () => BASE + 31 * T, vcs, perVc: 6, cr, conc: 4, ok, cnt: after, rnd, validate, sessionOf: () => ({}) });
    assert.equal(after.rej, 0, `seed ${seed}: 굳은 끊김 뒤 주기 0`);
  }
  t.diagnostic(`'그 순간 안' 을 뺀 최악 ${worstExtra}(≤ 3)`);
});

test('상한 ④ — 처음 멈춤(계정은 다른 곳에서 통함 · 한 vCenter 만 전부 거부): 그곳의 첫 거부 순간 안에 있던 수와 3 중 큰 쪽 — 줄이 "+ 2" 를 막음 · 무작위 200회', { timeout: 300_000 }, async (t) => {
  let worstOver3 = 0;
  for (let seed = 1; seed <= 200; seed++) {
    ACCT._resetAcctMemoryForTest();
    const rnd = lcg(seed * 31);
    const guard = memGuard(() => BASE);
    const cnt = { rej: 0 };
    const cr = { username: 'svcP', password: 'pw' };
    const ok = (vc) => vc !== 'X';
    await withTimeout(Promise.all(Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => tool({ guard, clock: () => BASE, vcs: rnd() < 0.5 ? ['A', 'X'] : ['A', 'B', 'X'], perVc: 8, cr, conc: 1 + Math.floor(rnd() * 8), vcPar: 3, ok, cnt, rnd, validate: async () => true, sessionOf: () => ({}) }))), 20_000, `seed ${seed}`);
    const x = cnt.byVc?.X || 0;
    const first = cnt.firstRejIn?.X || 0;
    assert.ok(x <= Math.max(ACCT.ACCT_THRESHOLD, first), `seed ${seed}: X 거부 ${x} ≤ max(3, 첫 거부 순간 X 안 ${first})`);
    worstOver3 = Math.max(worstOver3, x - 3);
  }
  t.diagnostic(`3 을 넘은 최악 ${worstOver3}(그 순간 안에 있던 대상들)`);
});

test('상한 ⑤ — 정확한 최악 차례: ① vCenter 하나에서 3(멈춤) → 30분 뒤 다시 시도 첫 거부에서 다시 멈춤(+1) → 다른 vCenter 첫 거부로 계정 전체(+1) = 5 ② 작은 실행이 vCenter 하나에 마당마다 둘씩 — 셋째에서 멈춤 · 마당을 넘은 합 3', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const cr = { username: 'svcW', password: 'bad' };
  const cnt = {};
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now });
  const a = mk(); for (let i = 0; i < 6; i++) await target(a, 'X', `X-${i}`, cr, false, cnt); a.close();
  assert.equal(cnt.rej, 3, '그 vCenter 3 에서 멈춤');
  now += 31 * T;
  const b = mk(); for (let i = 6; i < 12; i++) await target(b, 'X', `X-${i}`, cr, false, cnt); b.close();
  assert.equal(cnt.rej, 4, '다시 시도 — 첫 거부에서 다시 멈춤(어디서도 통함 없음 · 그 vCenter 의 서로 다른 VM 이 이미 3)');
  assert.equal(ACCT.isRetrySpent(G.book.get('acct|X|svcW')), true, '표지');
  const c = mk(); for (let i = 0; i < 6; i++) await target(c, 'Y', `Y-${i}`, cr, false, cnt); c.close();
  assert.equal(cnt.rej, 5, '다른 vCenter 첫 거부 — 계정 전체(최악 5 = 4 + 다시 시도 탐침 1)');
  assert.equal(ACCT.acctStopKind(G.book.get('acct|X|svcW')), 'account', '앞서 멈춘 vCenter 도 계정 전체 기록으로(그 뒤 다시 시도 없음)');
  now += 31 * T;
  const d = mk(); for (const vc of ['X', 'Y', 'Z']) for (let i = 20; i < 23; i++) await target(d, vc, `${vc}-${i}`, cr, false, cnt); d.close();
  assert.equal(cnt.rej, 5, '그 뒤 주기 0');
  // ② 작은 실행(대상 둘) 셋이 차례로 — 마당마다 vCenter 셈은 지워도 근거 없음은 이어져 셋째 서로 다른 VM 에서 멈춘다(작은 실행이 마당마다 둘씩 끝없이 쌓지 않게)
  ACCT._resetAcctMemoryForTest();
  const G2 = memGuard(() => now);
  const c2 = {};
  for (let k = 0; k < 3; k++) { const r = ACCT.createAcctRun({ concurrency: 4, guard: G2, stopDev: stopDevOf, validate: async () => true, now: () => now }); for (let i = 0; i < 2; i++) await target(r, 'S', `S-${k}-${i}`, cr, false, c2); r.close(); }
  assert.equal(c2.rej, 3, `작은 실행 셋 — 합 ${c2.rej}(11회차 전 규칙이면 2 + 2 + 2)`);
  assert.equal(ACCT.acctStopKind(G2.book.get('acct|S|svcW')), 'vc-only');
});

/* ══════════════════ M1 — 서로 다른 VM ══════════════════ */
test('M1 — 같은 VM 의 되풀이 거부는 한 번: 따로 도는 수동 세 번 · 겹친 실행 셋 모두 vCenter 기록 없음 · 서로 다른 VM 셋이면 멈춤', async () => {
  for (const overlap of [false, true]) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    const cr = { username: 'svcM1', password: 'p' };
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const r = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, manual: true });
      runs.push(r);
      assert.equal(await target(r, 'X', 'X-bad', cr, false, {}, { manual: true }), 'rej');
      if (!overlap) r.close();
    }
    assert.equal(G.book.has('acct|X|svcM1'), false, `${overlap ? '겹친' : '따로 도는'} 실행 셋 · 같은 VM — 기록 없음(예전 셋째에 vc-only)`);
    assert.equal(ACCT._ledgerOfForTest(cr).D.get('X').n, 1, '그 vCenter 의 근거 없음은 서로 다른 VM 하나');
    assert.equal(ACCT._ledgerOfForTest(cr).consec, 3, '계정 단위는 거부 로그온 하나하나(상한 4 에 든다)');
    const r = runs[2];
    for (const vm of ['X-b2', 'X-b3']) await target(r, 'X', vm, cr, false, {}, { manual: true });
    assert.equal(ACCT.acctStopKind(G.book.get('acct|X|svcM1')), 'vc-only', '서로 다른 VM 셋 — 멈춤');
    for (const x of runs) x.close();
  }
});

test('M1 · 판정 못 함 — 통한 적 있는 계정에서 같은 VM 하나만 거듭 거부(세션 공급자 없음): 확인을 판정 못 해도 계정을 끊지 않음 · 서로 다른 VM 둘 이상이면 예전처럼 끊음', async () => {
  for (const distinct of [false, true]) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    const cr = { username: `svcU${distinct}`, password: 'p' };
    const r0 = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
    await target(r0, 'X', 'X-ok', cr, true); r0.close();
    for (let i = 0; i < 3; i++) { const r = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, manual: true }); await target(r, 'X', distinct ? `X-b${i}` : 'X-bad', cr, false, {}, { manual: true }); r.close(); }
    const r = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
    const bw = r.blockedWhy(r.gateOf(cr), 'Y', cr);
    if (!distinct) {
      assert.equal(bw, null, '같은 VM 셋 — 계정 식힘 없음(lane_manual 재현: 정상 29대를 건너뛰던 것)');
      assert.equal(ACCT._ledgerOfForTest(cr).consec, 0, '계정 셈만 처음부터');
    } else assert.equal(bw?.why, 'acct-cool', '서로 다른 VM 셋 — 판정 못 함은 예전처럼 이번만 끊음(계정 식힘)');
    r.close();
  }
});

test('M1 ② — 통한 적 있는 계정: 앞 실행이 거부 VM 둘만 남기고 끝난 vCenter 를 다음 실행의 첫 거부 하나로 멈추지 않음(마당이 끝나면 vCenter 셈을 지움) · 겹친 실행은 함께 셈', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcR', password: 'p' };
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}) });
  const r0 = mk(); assert.equal(await target(r0, 'A', 'A-1', cr, true), 'ok'); r0.close();   // 계정은 다른 vCenter 에서 통함
  const r1 = mk(); for (const vm of ['X-1', 'X-2']) await target(r1, 'X', vm, cr, false); r1.close();
  const r2 = mk(); await target(r2, 'X', 'X-3', cr, false);
  assert.equal(G.book.has('acct|X|svcR'), false, '겹치지 않은 앞 실행의 거부 2 + 이 실행 1 — 멈추지 않음(11회차 vcLanes 는 여기서 멈췄다)');
  r2.close();
  // 겹친 실행 — 함께 센다
  const a = mk(); const b = mk();
  await target(a, 'Y', 'Y-1', cr, false); await target(b, 'Y', 'Y-2', cr, false); await target(a, 'Y', 'Y-3', cr, false);
  assert.equal(ACCT.acctStopKind(G.book.get('acct|Y|svcR')), 'vc-only', '겹친 두 실행의 서로 다른 VM 셋 — 멈춤');
  a.close(); b.close();
  // 6시간 넘게 지난 통함이 있어 장부에 남는 vCenter — 마당이 끝나면 그 vCenter 의 마당 거부도 지운다(변이 A5)
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G3 = memGuard(() => now);
  const mk3 = () => ACCT.createAcctRun({ concurrency: 4, guard: G3, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}), now: () => now });
  const q0 = mk3(); await target(q0, 'Z', 'Z-ok', cr, true); await target(q0, 'A', 'A-ok', cr, true); q0.close();
  now += 7 * 3_600_000;
  const q1 = mk3(); for (const vm of ['Z-1', 'Z-2']) await target(q1, 'Z', vm, cr, false); q1.close();
  const q2 = mk3(); await target(q2, 'Z', 'Z-3', cr, false); q2.close();
  assert.equal(G3.book.has('acct|Z|svcR'), false, '오래된 통함이 남은 vCenter 도 마당이 끝나면 그 vCenter 셈은 처음부터');
  // 무작위(반증 lane_core 1 의 장면 · 통한 근거가 있는 경우): VM 30대 중 6대 거부 · 앞 실행의 거부 2 를 남김 — 다음 실행이 X 를 멈춘 수
  let stops = 0;
  for (let seed = 1; seed <= 400; seed++) {
    ACCT._resetAcctMemoryForTest();
    const g = memGuard(); const rnd = lcg(seed);
    const w = ACCT.createAcctRun({ concurrency: 4, guard: g, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}) });
    await target(w, 'A', 'A-0', cr, true); w.close();
    const res = ACCT.createAcctRun({ concurrency: 4, guard: g, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}) });
    await target(res, 'X', 'X-v0', cr, false); await target(res, 'X', 'X-v1', cr, false); res.close();
    const list = ACCT.shuffleTargets(Array.from({ length: 30 }, (_, i) => i), rnd);
    const b2 = ACCT.createAcctRun({ concurrency: 4, guard: g, stopDev: stopDevOf, validate: async () => true, sessionOf: () => ({}) });
    let i = 0; await Promise.all(Array.from({ length: 4 }, async () => { while (i < list.length) { const n = list[i++]; await target(b2, 'X', `X-v${n}`, cr, n >= 6); } }));
    b2.close();
    if (ACCT.acctStopKind(g.book.get('acct|X|svcR')) === 'vc-only') stops += 1;
  }
  assert.ok(stops <= 4, `400회 중 X 가 멈춘 회차 ${stops}(반증 15.8% → 기준선 수준 · 첫 셋이 모두 거부일 때만)`);
});

/* ══════════════════ M3 — 실행 문은 실행마다 ══════════════════ */
test('M3 — 같은 계정의 실행 여섯: 통한 뒤 각자 동시 4(합 > 4) · 한 실행의 거부는 그 실행 문만 1 로', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcD', password: 'p' };
  const cnt = {};
  const runs = Array.from({ length: 6 }, () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true }));
  await target(runs[0], 'V0', 'V0-first', cr, true, cnt);   // 장부 문을 연다(마당의 첫 깨끗한 통함)
  const per = runs.map(() => ({}));
  await Promise.all(runs.map((r, k) => Promise.all(Array.from({ length: 8 }, (_, i) => target(r, `V${k}`, `V${k}-${i}`, cr, true, per[k], { hold: 15 })))));
  const total = Math.max(...per.map((c) => c.maxIn || 0));
  assert.equal(total, 4, `실행마다 동시 최대 ${per.map((c) => c.maxIn)} — 그 실행의 동시 수`);
  // 여섯 실행을 한꺼번에 세면 4 를 넘는다(11회차: 작업 전체가 동시 4)
  const all = {};
  await Promise.all(runs.map((r, k) => Promise.all(Array.from({ length: 4 }, (_, i) => target(r, `V${k}`, `V${k}-z${i}`, cr, true, all, { hold: 15 })))));
  assert.ok(all.maxIn > 4, `여섯 실행 합 동시 최대 ${all.maxIn} > 4`);
  // 실행 0 의 거부 — 실행 0 은 1 로 · 실행 1 은 그대로 4
  await target(runs[0], 'V0', 'V0-bad', cr, false);
  const c0 = {}; const c1 = {};
  await Promise.all([
    Promise.all(Array.from({ length: 4 }, (_, i) => target(runs[0], 'V0', `V0-y${i}`, cr, true, c0, { hold: 15 }))),
    Promise.all(Array.from({ length: 4 }, (_, i) => target(runs[1], 'V1', `V1-y${i}`, cr, true, c1, { hold: 15 }))),
  ]);
  assert.equal(c1.maxIn, 4, '다른 실행은 그대로 넓음');
  assert.ok(c0.maxIn >= 2 && c0.maxIn <= 4, `거부한 실행은 하나로 시작해 깨끗한 통함 뒤 다시 넓어진다(동시 최대 ${c0.maxIn})`);
  for (const r of runs) r.close();
});

/* ══════════════════ M2 — 확인 세션은 실행별 공급자 ══════════════════ */
test('M2(코어) — 앞 실행(닫힘)이 통한 VM 은 다시 로그인으로 확인해 그 vCenter 만 멈춤 · 세션을 가진 실행이 붙어 있으면 그 세션 · 공급자가 없으면 판정 못 함', async () => {
  for (const mode of ['relogin', 'live', 'none']) {
    ACCT._resetAcctMemoryForTest();
    const G = memGuard();
    const cr = { username: `svc-${mode}`, password: 'p' };
    const sessA = { id: 'A' };
    const live = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, sessionOf: (id) => (id === 'A' ? sessA : null) });
    await target(live, 'A', 'A-1', cr, true);
    if (mode !== 'live') live.close();
    let relogins = 0; const seen = [];
    const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, sessionOf: () => null,
      validate: async (sc, moref) => { seen.push([sc.id, moref]); return true; },
      relogin: mode === 'relogin' ? async (id) => { relogins += 1; return { session: { id: `re-${id}`, logout: async () => {} } }; } : null });
    for (const vm of ['B-1', 'B-2', 'B-3']) await target(run, 'B', vm, cr, false);
    const kind = (vc) => ACCT.acctStopKind(G.book.get(`acct|${vc}|${cr.username}`));
    if (mode === 'none') {
      assert.equal(kind('B'), 'unconfirmed', '확인할 세션이 없음 — 판정 못 함(지금 규칙)');
      assert.equal(seen.length, 0);
    } else {
      assert.equal(kind('B'), 'vc-only', `${mode}: 확인이 통해 B 만 멈춤(11회차 게스트 조사 한 장부는 판정 못 함 → 계정 전체 끊김)`);
      assert.deepEqual(seen, [[mode === 'live' ? 'A' : 're-A', 'A-1']], `${mode}: 확인 호출 하나 — 통했던 VM`);
      assert.equal(relogins, mode === 'relogin' ? 1 : 0);
      assert.equal(run.blockedWhy(run.gateOf(cr), 'C', cr), null, '계정 전체 식힘 없음 — 다른 vCenter 는 그대로');
    }
    run.close(); live.close();
  }
});

/* ══════════════════ 두 도구 — 실제 경로(가짜 vCenter SOAP) ══════════════════ */
const svReset = () => { sv.bad.clear(); sv.tools.clear(); sv.xfer.clear(); sv.slow.clear(); sv.rejByUser = {}; sv.startByVm = {}; sv.validateByUser = {}; sv.calls = 0; sv.upMax = 0; sv.maxDistinct = 0; };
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

test('M2(실제 게스트 조사 · OS 판별) — 차례로 도는 작업: gA 통함 → gB(계정 없음) 셋 거부 → 다시 로그인 확인이 통해 gB 만 vc-only · 10분 gC 작업 8대 조사 · 12분 OS 판별 주기 8대 탐지', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['gA', 'gB', 'gC'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 8 }, (_, i) => vmRow(vc, k * 100 + i + 1)));
  const cr = { username: 'svcM2', password: 'pw' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (let i = 1; i <= 8; i++) sv.bad.add(`vm-${100 + i}`);
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `M2-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
  await gsAt(0, () => GS.runGuestScanNow(jobs[0].id, { trigger: 'schedule' }));
  await gsAt(5, () => GS.runGuestScanNow(jobs[1].id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser.svcM2, 3, 'gB 셋');
  assert.equal(kindAt('gB', cr), 'vc-only', 'gB 만 — 확인이 통함(11회차: unconfirmed · 계정 전체)');
  assert.ok((sv.validateByUser.svcM2 || 0) >= 1, '확인 호출이 실제로 나감(다시 로그인한 세션)');
  const before = Object.keys(sv.startByVm).length;
  await gsAt(10, () => GS.runGuestScanNow(jobs[2].id, { trigger: 'schedule' }));
  assert.equal(Object.keys(sv.startByVm).length - before, 8, 'gC 작업 8대 조사(11회차: 0 — breaker)');
  osScanCfg('gC');
  OSS._setAcctClockForTest(() => Date.now() + 12 * T);
  let r; try { r = await quietly(() => OSS.runOsScanNow('gC', { trigger: 'auto' })); } finally { OSS._setAcctClockForTest(null); }
  assert.equal(r.found, 8, `OS 판별 주기 8대(11회차: 식힘으로 건너뜀 8): ${JSON.stringify(r.auth)}`);
  for (const j of jobs) GS.removeGuestScan(j.id);
});

test('M3(실제 게스트 조사) — 같은 공용 계정 작업 여섯이 각자 동시 4(합이 4 를 넘음) · 느린 vCenter 하나가 있어도 다른 작업은 계정이 다를 때와 비슷하게 끝남', { timeout: 120_000 }, async () => {
  const runSix = async (sameAcct, tag) => {
    fresh();
    const vcs = Array.from({ length: 6 }, (_, i) => `${tag}${i}`);
    const vms = vcs.flatMap((vc, k) => Array.from({ length: 8 }, (_, i) => vmRow(vc, (sameAcct ? 300 : 400) + k * 20 + i)));
    world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc, k) => [vc, { username: sameAcct ? 'svcM3' : `svcM3-${k}`, password: 'pw' }])) });
    for (let i = 0; i < 8; i++) sv.slow.set(`vm-${(sameAcct ? 300 : 400) + i}`, 60);   // 첫 vCenter 만 느림
    const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `M3-${vc}`, type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
    const done = {}; const t0 = Date.now();
    await gsAt(0, () => Promise.all(jobs.map((j, k) => GS.runGuestScanNow(j.id, { trigger: 'schedule' }).then(() => { done[k] = Date.now() - t0; }))));
    const maxDistinct = sv.maxDistinct;
    for (const j of jobs) GS.removeGuestScan(j.id);
    return { fastMax: Math.max(...[1, 2, 3, 4, 5].map((k) => done[k])), slow: done[0], maxDistinct };
  };
  const diff = await runSix(false, 'm3d');
  const same = await runSix(true, 'm3s');
  assert.ok(same.maxDistinct > 4, `같은 계정 — 게스트 호출이 동시에 닿은 VM 최대 ${same.maxDistinct} > 4(11회차: 같은 계정 작업 전체가 4)`);
  assert.ok(same.fastMax <= diff.fastMax * 1.5 + 1500, `같은 계정의 빠른 작업 ${same.fastMax}ms ≈ 계정이 다를 때 ${diff.fastMax}ms(11회차: 4배 이상 — 느린 vCenter 가 줄을 쥠)`);
});

test('K1(실제 게스트 조사) — 같은 공용 계정 작업이 30분 1초 · 45분 간격으로: 누적 4 · 그 뒤 0 · 늦게 본 vCenter 에도 계정 전체 끊김 기록', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = Array.from({ length: 8 }, (_, i) => `k1v${i}`);
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => vmRow(vc, 500 + k * 10 + i)));
  const cr = { username: 'svcK1', password: 'bad' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `K1-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
  const tally = [];
  for (const [i, j] of jobs.entries()) { await gsAt(i === 1 ? 30.02 : i * 45, () => GS.runGuestScanNow(j.id, { trigger: 'schedule' })); tally.push(sv.rejByUser.svcK1 || 0); }
  assert.deepEqual(tally.slice(0, 3), [3, 4, 4], `누적 ${tally}(11회차: 3,6,9 — 30분 1초 경계)`);
  assert.equal(tally[7], 4, `8작업 · 45분 간격 — 누적 ${tally}(11회차: 24)`);
  for (const vc of vcs) assert.equal(kindAt(vc, cr), 'account', `${vc} — 계정 전체 끊김(D5 · 늦게 본 vCenter 도)`);
  // 다음 날 한 바퀴 — 0(굳은 끊김이 이어짐 · 기록이 있음)
  for (const j of jobs) await gsAt(24 * 60 + 30, () => GS.runGuestScanNow(j.id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser.svcK1, 4, '다음 날 0');
  for (const j of jobs) GS.removeGuestScan(j.id);
});

test('K1 · 작업 계정(실제 게스트 조사) — 같은 작업 계정이 vCenter 둘에서 어디서도 안 통해 끊긴 뒤: 다음 날 셋째 vCenter 의 주기 작업은 vCenter 에 로그인하지 않고 건너뜀(굳은 끊김이 이어짐)', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['kja', 'kjb', 'kjc'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 5 }, (_, i) => vmRow(vc, 1300 + k * 10 + i)));
  world({ vcs, vms, gset: {} });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const jc = { guestUser: 'dom\\kj', guestPass: 'bad' };
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `KJ-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100, ...jc }));
  await gsAt(0, () => GS.runGuestScanNow(jobs[0].id, { trigger: 'schedule' }));
  await gsAt(5, () => GS.runGuestScanNow(jobs[1].id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser['dom\\kj'], 4, '어디서도 안 통함 — 4');
  const logins = sv.logins;
  await gsAt(24 * 60, () => GS.runGuestScanNow(jobs[2].id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser['dom\\kj'], 4, '다음 날 셋째 작업 — 시도 0');
  assert.equal(sv.logins, logins, '작업 계정이 끊긴 채면 vCenter 에도 로그인하지 않는다');
  assert.ok(GS.listGuestScans().find((x) => x.id === jobs[2].id).lastAuth?.jobStopped, '작업 계정 정지를 싣는다');
  for (const j of jobs) GS.removeGuestScan(j.id);
});

test('L1 · M13 · C9(실제 게스트 조사) — 늦게 든 작업은 이 실행의 거부 0: 식힘 갈래(cool · coolUntil = 끊긴 시각 + 30분 · coolMin) · 글은 "이 실행에서 거부된 것이 아닙니다" · 이 실행이 낸 끊김만 tripped', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['l1a', 'l1b', 'l1c'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 8 }, (_, i) => vmRow(vc, 600 + k * 10 + i)));
  const cr = { username: 'svcL1', password: 'bad' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const jobs = vcs.map((vc) => GS.saveGuestScan({ name: `L1-${vc}`, type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 }));
  const tCut = Date.now();
  await gsAt(0, () => GS.runGuestScanNow(jobs[0].id, { trigger: 'manual' }));
  await gsAt(0, () => GS.runGuestScanNow(jobs[1].id, { trigger: 'manual' }));
  const r2 = GS.listGuestScans().find((x) => x.id === jobs[1].id).lastAuth;
  assert.equal(r2.breaker.tripped.length, 1, `둘째 작업 — 이 실행의 거부가 든 끊김(own): ${JSON.stringify(r2.breaker)}`);
  await gsAt(5, () => GS.runGuestScanNow(jobs[2].id, { trigger: 'manual' }));
  const a3 = GS.listGuestScans().find((x) => x.id === jobs[2].id).lastAuth;
  assert.equal(a3.vmStopped, 0, '셋째 작업 — 이 실행의 거부 0');
  assert.deepEqual(a3.breaker.tripped, [], '셋째 작업이 낸 끊김 없음');
  assert.equal(a3.breaker.cool, 8, `건너뜀 8 은 모두 식힘(M13): ${JSON.stringify(a3.breaker)}`);
  assert.equal(a3.breaker.coolMin, ACCT.COOL_MIN, 'C9 — 식힘 길이(분)');
  assert.ok(Math.abs(a3.breaker.coolUntil - (tCut + 30 * T)) < 60_000, `풀리는 시각 ≈ 끊긴 시각 + 30분(${a3.breaker.coolUntil - tCut}ms 뒤)`);
  const lines = guestAuthLines(a3, { now: tCut + 5 * T });
  assert.ok(lines.some((l) => l.includes('이 실행에서 거부된 것이 아닙니다') && /약 2[56]분 뒤부터/.test(l)), `화면 글: ${lines.join(' | ')}`);
  assert.ok(!lines.some((l) => /연속 \d회라/.test(l)), `"연속 N회라" 를 말하지 않음: ${lines.join(' | ')}`);
  for (const j of jobs) GS.removeGuestScan(j.id);
});

test('M14 · C9(실제 OS 판별) — 다른 도구가 멈춘 vCenter 를 30분 안에 수동: 식힘 수(breakerCool) · 풀리는 시각 · coolMin', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'm14';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 700 + i));
  const cr = { username: 'svcM14', password: 'bad' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const job = GS.saveGuestScan({ name: 'M14', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 });
  const tStop = Date.now();
  await gsAt(0, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
  assert.equal(kindAt(vc, cr), 'vc-only');
  osScanCfg(vc);
  OSS._setAcctClockForTest(() => Date.now() + 10 * T);
  let r; try { r = await quietly(() => OSS.runOsScanNow(vc, { trigger: 'manual' })); } finally { OSS._setAcctClockForTest(null); }
  assert.equal(sv.rejByUser.svcM14, 3, '수동도 30분 안이면 시도 0');
  assert.equal(r.auth.breakerCool, r.auth.breakerSkipped, `건너뜀은 모두 식힘: ${JSON.stringify(r.auth)}`);
  assert.ok(r.auth.breakerCool >= 3);
  assert.deepEqual(r.auth.breakerTripped, [], '이 실행이 낸 멈춤 없음');
  assert.equal(r.auth.coolMin, ACCT.COOL_MIN);
  assert.ok(Math.abs(r.auth.breakerCoolUntil - (tStop + 30 * T)) < 60_000, `풀리는 시각 ≈ 멈춘 시각 + 30분(${r.auth.breakerCoolUntil - tStop})`);
  GS.removeGuestScan(job.id);
});

test('M6(실제 게스트 조사 수동) — 같은 계정이 다른 작업에서 통해 장부가 열려 있어도 멈춰 있던 vCenter 는 수동도 하나씩 — 추가 거부 ≤ 3', { timeout: 120_000 }, async () => {
  fresh();
  const A = 'm6a'; const X = 'm6x';
  const vms = [...Array.from({ length: 6 }, (_, i) => vmRow(A, 800 + i)), ...Array.from({ length: 12 }, (_, i) => vmRow(X, 820 + i))];
  const cr = { username: 'svcM6', password: 'pw' };
  world({ vcs: [A, X], vms, gset: { [A]: cr, [X]: cr } });
  for (let i = 0; i < 6; i++) sv.slow.set(`vm-${800 + i}`, 120);   // A 작업은 느리다 — X 수동이 도는 동안 장부에 붙어 있다
  for (let i = 0; i < 3; i++) sv.tools.add(`vm-${820 + i}`);       // X 의 앞 셋은 도구 꺼짐 — 실행마다의 워밍업(첫 통함 전 하나씩)을 끝낸다
  for (let i = 3; i < 12; i++) sv.bad.add(`vm-${820 + i}`);
  const ad = guestAccountStopDev(X, cr);
  gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
  const ja = GS.saveGuestScan({ name: 'M6-A', type: 'net-issues', vcenterId: A, os: 'all', intervalMin: 60, maxVms: 100 });
  const jx = GS.saveGuestScan({ name: 'M6-X', type: 'login-fails', vcenterId: X, os: 'all', intervalMin: 60, maxVms: 100 });
  GS._setTargetRandomForTest(() => 0.999999);
  GS._setAcctClockForTest(() => Date.now() + 31 * T);
  try {
    await quietly(async () => {
      const pa = GS.runGuestScanNow(ja.id, { trigger: 'schedule' });
      for (let i = 0; i < 400 && !ACCT._ledgerOfForTest(cr)?.opened; i++) await sleep(10);   // A 에서 첫 통함 — 장부 문이 열림
      assert.ok(ACCT._ledgerOfForTest(cr)?.opened, '장부가 열렸다(앞 작업이 통함)');
      await GS.runGuestScanNow(jx.id, { trigger: 'manual' });
      await pa;
    });
  } finally { GS._setAcctClockForTest(null); GS._setTargetRandomForTest(null); }
  const rej = sv.rejByUser.svcM6 || 0;
  assert.ok(rej >= 1 && rej <= 3, `수동 다시 시도의 거부 ${rej} ≤ 3(manualProbation 을 부르지 않으면 넓은 문으로 4)`);
  assert.equal(ACCT.isRetrySpent(gpuAuthGuard.peekAuthStop(ad)), true, '다시 멈춤 — 표지');
  GS.removeGuestScan(ja.id); GS.removeGuestScan(jx.id);
});

test('L1 · own(실제 두 도구) — 끊김 때 붙어 있었지만 거부가 없던 실행(도구 꺼짐 VM 만): 끊김을 자기 것으로 세지 않음 — 건너뜀은 식힘(OS 판별 breakerCool · 게스트 조사 cool) · tripped 없음', { timeout: 120_000 }, async () => {
  fresh();
  const vcs = ['ow1', 'ow2', 'ow3', 'ow4'];
  const vms = vcs.flatMap((vc, k) => Array.from({ length: 6 }, (_, i) => vmRow(vc, 1200 + k * 10 + i)));
  const cr = { username: 'svcOwn', password: 'bad' };
  world({ vcs, vms, gset: Object.fromEntries(vcs.map((vc) => [vc, cr])) });
  for (const v of vms) { const m = v.id.split(':')[1]; if (v.vcenterId === 'ow1' || v.vcenterId === 'ow3') sv.bad.add(m); else { sv.tools.add(m); sv.slow.set(m, 120); } }
  const j1 = GS.saveGuestScan({ name: 'own-1', type: 'login-fails', vcenterId: 'ow1', os: 'all', intervalMin: 60, maxVms: 100 });
  const j2 = GS.saveGuestScan({ name: 'own-2', type: 'login-fails', vcenterId: 'ow2', os: 'all', intervalMin: 60, maxVms: 100 });
  const j3 = GS.saveGuestScan({ name: 'own-3', type: 'login-fails', vcenterId: 'ow3', os: 'all', intervalMin: 60, maxVms: 100 });
  osScanCfg('ow4');
  let os;
  await quietly(async () => {
    const p2 = GS.runGuestScanNow(j2.id, { trigger: 'manual' });
    const p4 = OSS.runOsScanNow('ow4', { trigger: 'manual' }).then((r) => { os = r; });
    await sleep(30);   // 두 실행이 장부에 붙은 뒤
    await Promise.all([GS.runGuestScanNow(j1.id, { trigger: 'manual' }), GS.runGuestScanNow(j3.id, { trigger: 'manual' })]);
    await Promise.all([p2, p4]);
  });
  assert.equal(sv.rejByUser.svcOwn, 4, '어디서도 안 통함 — 4 에서 끊김');
  const a2 = GS.listGuestScans().find((x) => x.id === j2.id).lastAuth;
  assert.ok(a2?.breaker?.skipped >= 1, `게스트 조사 — 끊긴 뒤 건너뜀이 있다: ${JSON.stringify(a2)}`);
  assert.deepEqual(a2.breaker.tripped, [], '거부가 없던 실행 — 끊김을 자기 것으로 세지 않음');
  assert.equal(a2.breaker.cool, a2.breaker.skipped, '건너뜀은 식힘');
  assert.ok(os?.auth?.breakerSkipped >= 1, `OS 판별 — 끊긴 뒤 건너뜀: ${JSON.stringify(os?.auth)}`);
  assert.deepEqual(os.auth.breakerTripped, [], 'OS 판별 — 거부가 없던 실행의 끊김 아님');
  assert.equal(os.auth.breakerCool, os.auth.breakerSkipped, 'OS 판별 — 건너뜀은 식힘');
  // 굳은 끊김이 이어짐 — 31분 뒤 OS 판별 수동은 한 번 시도(거부 → 다시 끊김) · 주기는 0
  sv.tools.clear(); for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  osScanCfg('ow2');
  OSS._setAcctClockForTest(() => Date.now() + 31 * T);
  try { await quietly(() => OSS.runOsScanNow('ow2', { trigger: 'auto' })); } finally { OSS._setAcctClockForTest(null); }
  assert.equal(sv.rejByUser.svcOwn, 4, '식힘 뒤 주기 — 0(굳은 끊김)');
  OSS._setAcctClockForTest(() => Date.now() + 31 * T);
  try { await quietly(() => OSS.runOsScanNow('ow2', { trigger: 'manual' })); } finally { OSS._setAcctClockForTest(null); }
  assert.equal(sv.rejByUser.svcOwn, 5, '식힘 뒤 수동 — 한 번 시도 · 거부면 다시 끊김');
  for (const j of [j1, j2, j3]) GS.removeGuestScan(j.id);
  // 같은 vCenter 의 그 vCenter 만 멈춤 — 거부가 없던 작업(도구 꺼짐 VM)은 그 멈춤을 자기 것으로 세지 않는다(변이 A29)
  fresh();
  const vs = Array.from({ length: 6 }, (_, i) => vmRow('ows', 1400 + i)).concat(Array.from({ length: 6 }, (_, i) => vmRow('ows', 1410 + i)));
  const cs = { username: 'svcOwnS', password: 'bad' };
  world({ vcs: ['ows'], vms: vs, gset: { ows: cs } });
  for (let i = 0; i < 6; i++) sv.bad.add(`vm-${1400 + i}`);
  for (let i = 0; i < 6; i++) { sv.tools.add(`vm-${1410 + i}`); sv.slow.set(`vm-${1410 + i}`, 120); }
  // 두 작업이 같은 vCenter · 같은 계정 — 한쪽은 거부 VM 만 · 다른 쪽은 도구 꺼짐 VM 만(os 갈래로 나눔: 거부 VM 은 Linux · 도구 꺼짐 VM 은 Windows 이름표만 — 공용 계정은 VM 별 계정으로 같은 암호)
  const bad6 = vs.slice(0, 6); const tools6 = vs.slice(6);
  for (const v of tools6) v.guestOS = 'Microsoft Windows Server 2019 (64-bit)';
  world({ vcs: ['ows'], vms: vs, gset: { ows: { ...cs, winUsername: cs.username, winPassword: cs.password } } });
  const jb = GS.saveGuestScan({ name: 'ows-bad', type: 'login-fails', vcenterId: 'ows', os: 'linux', intervalMin: 60, maxVms: 100 });
  const jt = GS.saveGuestScan({ name: 'ows-tools', type: 'login-fails', vcenterId: 'ows', os: 'windows', intervalMin: 60, maxVms: 100 });
  await quietly(async () => {
    const pt = GS.runGuestScanNow(jt.id, { trigger: 'manual' });
    await sleep(30);
    await GS.runGuestScanNow(jb.id, { trigger: 'manual' });
    await pt;
  });
  assert.equal(sv.rejByUser.svcOwnS, 3, '그 vCenter 의 서로 다른 VM 셋에서 멈춤');
  const at = GS.listGuestScans().find((x) => x.id === jt.id).lastAuth;
  assert.ok(at?.breaker?.skipped >= 1, `도구 꺼짐 작업 — 멈춘 뒤 건너뜀: ${JSON.stringify(at)}`);
  assert.deepEqual(at.breaker.tripped, [], '거부가 없던 작업 — 그 vCenter 멈춤을 자기 것으로 세지 않음');
  assert.equal(at.breaker.cool, at.breaker.skipped, '건너뜀은 식힘');
  GS.removeGuestScan(jb.id); GS.removeGuestScan(jt.id);
});

for (const tool of ['게스트 조사', 'OS 판별']) {
  test(`${tool === '게스트 조사' ? 'M7' : 'M8'}(실제 ${tool}) — 다시 시도 중인 vCenter 에서 계정 수락 뒤 올리기 전송 실패만 나면 줄이 열려 함께 들어감 · 근거 없음 기록 지움`, { timeout: 120_000 }, async () => {
    fresh();
    const vc = tool === '게스트 조사' ? 'm7' : 'm8';
    const base = tool === '게스트 조사' ? 900 : 950;
    const vms = Array.from({ length: 16 }, (_, i) => vmRow(vc, base + i));
    const cr = { username: `svc-${vc}`, password: 'pw' };
    world({ vcs: [vc], vms, gset: { [vc]: cr } });
    for (const v of vms) sv.xfer.add(v.id.split(':')[1]);
    const ad = guestAccountStopDev(vc, cr);
    gpuAuthGuard.markAuthStopped(ad.id, ad, ACCT.acctReason('vc-only', '앞선 정지'));
    if (tool === '게스트 조사') {
      const job = GS.saveGuestScan({ name: vc, type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 });
      await gsAt(31, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
      GS.removeGuestScan(job.id);
    } else {
      osScanCfg(vc);
      OSS._setAcctClockForTest(() => Date.now() + 31 * T);
      try { await quietly(() => OSS.runOsScanNow(vc, { trigger: 'auto' })); } finally { OSS._setAcctClockForTest(null); }
    }
    assert.ok(sv.upMax >= 2, `계정 수락 뒤 오류로 줄이 열림 — 올리기 동시 최대 ${sv.upMax}(K1 이 없으면 끝까지 1)`);
    assert.equal(sv.rejByUser[cr.username] || 0, 0);
    assert.equal(gpuAuthGuard.peekAuthStop(ad), null, '계정이 통했다 — 근거 없음 기록 지움');
  });
}

test('M11(실제 게스트 조사 · 작업 계정 무리) — 같은 vCenter · 같은 작업 계정의 두 작업: 한쪽은 확인된 끊김 · 다른 쪽은 30분 지난 근거 없음이면 가장 무거운 것(끊김)으로 건너뜀', { timeout: 60_000 }, async () => {
  fresh();
  const vc = 'm11';
  const vms = Array.from({ length: 6 }, (_, i) => vmRow(vc, 1000 + i));
  world({ vcs: [vc], vms, gset: {} });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const jc = { guestUser: 'dom\\m11', guestPass: 'bad' };
  const j1 = GS.saveGuestScan({ name: 'M11-1', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100, ...jc });
  const j2 = GS.saveGuestScan({ name: 'M11-2', type: 'net-issues', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100, ...jc });
  const dev = (j) => ({ id: `gscan|${j.id}`, username: jc.guestUser, password: jc.guestPass });
  GS.guestScanAuthGuard.markAuthStopped(dev(j1).id, dev(j1), ACCT.acctReason('confirmed', '앞선 끊김'));
  await sleep(5);
  GS.guestScanAuthGuard.markAuthStopped(dev(j2).id, dev(j2), ACCT.acctReason('vc-only', '앞선 정지'));   // 더 늦은 기록 — 가벼운 갈래
  await gsAt(31, () => GS.runGuestScanNow(j2.id, { trigger: 'schedule' }));
  assert.equal(sv.rejByUser['dom\\m11'] || 0, 0, '무리에서 가장 무거운 기록(확인된 끊김)으로 건너뜀 — 다시 시도하지 않음');
  assert.ok(GS.listGuestScans().find((x) => x.id === j2.id).lastAuth?.jobStopped, '작업 계정 정지를 싣는다');
  GS.removeGuestScan(j1.id); GS.removeGuestScan(j2.id);
});

test('M16(실제 게스트 조사) — 정지 기록 파일을 못 읽는 동안: 고르기는 빼지 않고 일꾼이 탐침(지문마다 한 대상) — 탐침이 거부되면 나머지는 시도하지 않고 vmUnread', { timeout: 120_000 }, async () => {
  fresh();
  const vc = 'm16';
  const vms = Array.from({ length: 5 }, (_, i) => vmRow(vc, 1100 + i));
  const cr = { username: 'svcM16', password: 'pw' };
  world({ vcs: [vc], vms, gset: { [vc]: cr } });
  for (const v of vms) sv.bad.add(v.id.split(':')[1]);
  const job = GS.saveGuestScan({ name: 'M16', type: 'login-fails', vcenterId: vc, os: 'all', intervalMin: 60, maxVms: 100 });
  const file = gpuAuthGuard._fileForTest();
  fs.mkdirSync(file, { recursive: true });   // EISDIR — 읽기 오류
  try {
    assert.ok(gpuAuthGuard.unreadable());
    await gsAt(0, () => GS.runGuestScanNow(job.id, { trigger: 'schedule' }));
    assert.equal(sv.rejByUser.svcM16, 1, `못 읽는 동안 거부 ${sv.rejByUser.svcM16} — 지문마다 한 대상(일꾼의 VM 단위 판단이 없으면 3)`);
    assert.ok(GS.listGuestScans().find((x) => x.id === job.id).lastAuth?.vmUnread >= 1, '못 읽음으로 건너뛴 수를 싣는다');
  } finally { fs.rmSync(file, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); GS.removeGuestScan(job.id); }
});

/* ══════════════════ K2 — 출처 자리 ══════════════════ */
test('K2 — 같은 vCenter 의 같은 이름 · 다른 암호(공용 root · VM 별 root)가 둘 다 거부: 기록 자리가 달라 서로 덮지 않음 — 주기별 A3/B3 · A1/B1 · A0/B0 · 옛 자리 기록도 읽음', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const A = { username: 'root', password: 'common-wrong', source: 'vc' };
  const B = { username: 'root', password: 'per-vm-wrong', source: 'vm' };
  const per = [];
  for (let c = 0; c < 3; c++) {
    now = BASE + c * 7 * 24 * 60 * T;
    const ca = {}; const cb = {};
    const ra = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now });
    const rb = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now });
    // VM 단위 정지 대상은 주기에서 빠진다(호출처 규칙) — 시험은 서로 다른 VM 을 차례로 낸다
    await Promise.all([
      pool(Array.from({ length: 8 }, (_, i) => `X-a${c}-${i}`), 4, (vm) => target(ra, 'X', vm, A, false, ca)),
      pool(Array.from({ length: 8 }, (_, i) => `X-b${c}-${i}`), 4, (vm) => target(rb, 'X', vm, B, false, cb)),
    ]);
    ra.close(); rb.close();
    per.push(`A${ca.rej || 0}/B${cb.rej || 0}`);
  }
  assert.deepEqual(per, ['A3/B3', 'A1/B1', 'A0/B0'], `주기별 ${per}(11회차: A3/B3 되풀이 — 한 자리를 서로 덮음)`);
  assert.ok(G.book.has('acct|X|root') && G.book.has('acct|X|root|vm'), '두 자리 — 공용은 예전 자리 · VM 별은 |vm');
  assert.equal(ACCT.isRetrySpent(G.book.get('acct|X|root')) && ACCT.isRetrySpent(G.book.get('acct|X|root|vm')), true, '각자 표지');
  // 옛 판이 예전 자리에 쓴 VM 별 계정 기록 — 같은 지문이면 읽는다(건너뜀)
  ACCT._resetAcctMemoryForTest();
  const G2 = memGuard(() => now);
  G2.markAuthStopped('acct|Y|root', B, ACCT.acctReason('confirmed', '옛 판'));
  const r = ACCT.createAcctRun({ concurrency: 4, guard: G2, stopDev: stopDevOf, validate: async () => true, now: () => now });
  assert.equal(r.periodic('Y', B).skip, true, '옛 자리의 같은 지문 기록 — 건너뜀');
  assert.equal(r.periodic('Y', A).skip, false, '다른 암호는 보이지 않음');
  r.close();
  assert.equal(ACCT.slotIdOf('acct|Z|root', 'vc'), 'acct|Z|root');
  assert.equal(ACCT.slotIdOf('acct|Z|root', 'vc-win'), 'acct|Z|root|vc-win');
  assert.equal(ACCT.slotIdOf('acct|Z|root', undefined), 'acct|Z|root', '출처가 없으면(작업 계정 등) 예전 자리');
});

/* ══════════════════ 수명 · 굳은 끊김 · 관리자 해제 ══════════════════ */
test('수명 — close 로 떨어짐 · 마당이 끝나면 vCenter 셈 · 멈춤 · 줄을 지우고 근거 없음은 이음 · 아무것도 없는 장부는 지움 · 장부 상한', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcL', password: 'p' };
  const r1 = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  for (const vm of ['X-1', 'X-2']) await target(r1, 'X', vm, cr, false);
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L.runs.size, 1); assert.equal(L.vcs.get('X').rej.n, 2); assert.equal(L.lanes.get('X')?.closed, true, '의심 vCenter — 줄 닫힘');
  r1.close(); r1.close();
  assert.equal(L.runs.size, 0, '떨어짐(두 번 불러도 한 번)');
  assert.equal(L.vcs.has('X'), false, '마당 끝 — vCenter 셈 지움(통함 근거가 없는 vCenter 는 지움)');
  assert.equal(L.lanes.size, 0, '줄 지움');
  assert.equal(L.consec, 2, '근거 없음은 이어짐(시각으로 지우지 않는다)');
  assert.equal(ACCT._ledgerOfForTest(cr), L, '근거 없음이 든 장부는 남는다');
  const r2 = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  await target(r2, 'X', 'X-3', cr, true);   // 깨끗한 통함 — 근거 없음 지움
  assert.equal(L.consec, 0);
  r2.close();
  assert.equal(ACCT._ledgerOfForTest(cr), L, '통함 근거(통했던 VM)가 든 장부는 남는다');
  // 빈 장부는 지운다
  const cr2 = { username: 'svcEmpty', password: 'p' };
  const r3 = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  r3.gateOf(cr2); r3.close();
  assert.equal(ACCT._ledgerOfForTest(cr2), null, '아무것도 들지 않은 장부 — 지움');
  // 장부 상한 — 붙은 실행이 없는 장부를 가장 오래 쓰지 않은 것부터 덜어낸다
  ACCT._resetAcctMemoryForTest();
  const keep = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, validate: async () => true });
  const held = { username: 'held', password: 'p' }; keep.gateOf(held);
  for (let i = 0; i < ACCT.LEDGERS_MAX + 20; i++) {
    const r = ACCT.createAcctRun({ concurrency: 1, guard: G, stopDev: stopDevOf, validate: async () => true });
    const c = { username: `u${i}`, password: 'p' };
    const h = r.gateOf(c); const gen = r.begin(h, 'V', c); r.succeed(h, 'V', gen, c, { vcId: 'V', moref: 'm', creds: c }); await r.end(h, 'V'); r.close();
  }
  assert.ok(ACCT._ledgerOfForTest(held), '붙은 실행이 있는 장부는 덜어내지 않는다');
  assert.equal(ACCT._ledgerOfForTest({ username: 'u0', password: 'p' }), null, '가장 오래 쓰지 않은 장부부터 덜어냄');
  assert.ok(ACCT._ledgerOfForTest({ username: `u${ACCT.LEDGERS_MAX + 19}`, password: 'p' }));
  keep.close();
});

test('수명 · 상한 — 메모리 식힘(TRIPS_MAX)은 식힘이 끝난 것부터 덜어내고, 그래도 넘으면 가장 오래된 것 · 장부 안 vCenter · 통했던 VM 은 VC_MAX', () => {
  const m = new Map();
  for (let i = 0; i < 10; i++) ACCT.boundedTripPut(m, `old${i}`, BASE - 60 * T, 12);   // 식힘 끝남
  for (let i = 0; i < 5; i++) ACCT.boundedTripPut(m, `new${i}`, BASE, 12);
  assert.equal(m.size, 12);
  assert.ok([0, 1, 2, 3, 4].every((i) => m.has(`new${i}`)), '식힘 안의 것은 남긴다(끝난 것부터 덜어냄)');
  for (let i = 5; i < 20; i++) ACCT.boundedTripPut(m, `new${i}`, BASE, 12);
  assert.equal(m.size, 12, '모두 식힘 안이어도 상한(가장 오래된 것부터)');
  assert.ok(m.has('new19') && !m.has('new0'));
  const b = ACCT.createAcctBook({ concurrency: 4 });
  const g = b.of('cap');
  for (let i = 0; i < ACCT.VC_MAX + 5; i++) { b.succeed(g, `v${i}`, b.begin(g, `v${i}`, {}), { vcId: `v${i}`, moref: 'm', creds: {} }, BASE); b.end(g, `v${i}`); }
  assert.ok(g.good.size <= ACCT.VC_MAX && g.vcs.size <= ACCT.VC_MAX, `통했던 VM ${g.good.size} · vCenter ${g.vcs.size} ≤ ${ACCT.VC_MAX}`);
  for (let i = 0; i < ACCT.VC_MAX + 5; i++) { b.begin(g, `r${i}`, {}); b.reject(g, `r${i}`, 'x', 'vm'); b.end(g, `r${i}`); }
  assert.ok(g.D.size <= ACCT.VC_MAX, `근거 없음 vCenter ${g.D.size} ≤ ${ACCT.VC_MAX}`);
});

test('굳은 끊김이 이어짐 — 식힘 뒤 주기는 기록이 없던 vCenter 도 건너뛰고 기록(D5) · 수동은 한 번 시도해 거부면 다시 끊음 · 관리자가 기록을 지우면 처음부터', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const cr = { username: 'svcH', password: 'bad' };
  const mk = (manual = false) => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now, manual });
  const r0 = mk();
  for (const [vc, vm] of [['P', 'P1'], ['P', 'P2'], ['P', 'P3'], ['Q', 'Q1']]) await target(r0, vc, vm, cr, false);
  r0.close();
  assert.equal(ACCT.acctStopKind(G.book.get('acct|Q|svcH')), 'account', '어디서도 안 통함 — 4 에서 끊김');
  now += 31 * T;
  const p = mk();
  assert.equal(await target(p, 'R', 'R1', cr, false), 'skip', '식힘 뒤 주기 — 새 vCenter 도 건너뜀(시도 0)');
  assert.equal(ACCT.acctStopKind(G.book.get('acct|R|svcH')), 'account', '기록이 없던 vCenter 에도 남김(D5)');
  p.close();
  const m = mk(true);
  const c = {};
  for (const vm of ['S1', 'S2', 'S3']) await target(m, 'S', vm, cr, false, c, { manual: true });
  assert.equal(c.rej, 1, '식힘 뒤 수동 — 한 번 시도 · 거부면 바로 다시 끊음');
  m.close();
  // 관리자 해제 — 기록한 vCenter 의 기록이 사라졌으면 이어진 근거를 버린다(그 계정은 처음부터)
  now += 31 * T;
  G.book.delete('acct|P|svcH');
  const q = mk();
  const c2 = {};
  await target(q, 'P', 'P9', cr, false, c2);
  assert.equal(c2.rej, 1, '지워진 vCenter — 주기가 다시 시도(관리자의 해제를 덮지 않음)');
  assert.equal(ACCT._ledgerOfForTest(cr).consec, 1, '근거 없음은 처음부터');
  q.close();
});

test('굳은 끊김(확인해도 거부) 뒤 식힘이 지난 수동 — 확인 호출 없이 첫 거부에서 다시 끊음(확인도 실패 로그온 하나다 · 변이 A15)', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const cr = { username: 'svcCF', password: 'p' };
  let checks = 0; let bad = false;
  const validate = async () => { checks += 1; if (bad) throw authE(); return true; };
  const mk = (manual = false) => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate, sessionOf: () => ({}), now: () => now, manual });
  const r0 = mk(); await target(r0, 'A', 'A-1', cr, true);
  bad = true;
  for (const vm of ['A-2', 'A-3', 'A-4']) await target(r0, 'A', vm, cr, false);
  r0.close();
  assert.equal(ACCT.acctStopKind(G.book.get('acct|A|svcCF')), 'account', '확인해도 거부 — 계정 전체');
  assert.equal(checks, 1);
  now += 31 * T;
  const m = mk(true); const c = {};
  for (const vm of ['B-1', 'B-2', 'B-3']) await target(m, 'B', vm, cr, false, c, { manual: true });
  m.close();
  assert.equal(c.rej, 1, '식힘 뒤 수동 — 한 번 시도');
  assert.equal(checks, 1, '다시 끊을 때 확인 호출(같은 틀린 계정의 로그온)을 더 보내지 않는다');
  assert.equal(ACCT.acctStopKind(G.book.get('acct|B|svcCF')), 'account');
});

test('M2 변이(줄) — 6시간 안에 통한 vCenter 는 다시 시도로 들어도 줄이 열린 채(동시 수) · 통하지 않은 vCenter 는 닫힘 · BASIS_TTL 은 실행기 회차 상한과 같다', async () => {
  ACCT._resetAcctMemoryForTest();
  const G = memGuard();
  const cr = { username: 'svcLn', password: 'p' };
  G.markAuthStopped('acct|X|svcLn', cr, ACCT.acctReason('unconfirmed', '앞선')); G.book.get('acct|X|svcLn').at = Date.now() - 31 * T;
  G.markAuthStopped('acct|Y|svcLn', cr, ACCT.acctReason('vc-only', '앞선')); G.book.get('acct|Y|svcLn').at = Date.now() - 31 * T;
  const run = ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true });
  const g = run.gateOf(cr);
  // X 에서 통함(세대가 바뀐 통함 — 계정 단위 기록은 남는다)
  const gen = run.begin(g, 'X', cr); run.begin(g, 'Z', cr); await run.reject(g, 'Z', 'x', 'Z1'); await run.end(g, 'Z');
  run.succeed(g, 'X', gen, cr, { vcId: 'X', moref: 'x', creds: cr }); await run.end(g, 'X');
  assert.ok(G.book.has('acct|X|svcLn'), '세대가 바뀐 통함 — 계정 단위 기록은 그대로');
  assert.equal(run.periodic('X', cr).retry, true);
  assert.equal(run.inProbation(g, 'X'), false, '방금 통한 vCenter — 줄은 열린 채');
  assert.equal(run.periodic('Y', cr).retry, true);
  assert.equal(run.inProbation(g, 'Y'), true, '통하지 않은 vCenter — 한 번에 하나');
  run.close();
  assert.equal(ACCT.BASIS_TTL_MS, RUN.RUN_MAX_MS, '근거 유효 시간 = 실행기 회차 상한');
});

test('판정 못 함 · 근거 유효 시간 · 확인 후보 — ① 판정 못 함이 이어져 거부 4 · vCenter 둘이면 계정 전체(nobasis — 무른 끊김을 vCenter 마다 되풀이하지 않음) ② 6시간 넘은 통함은 그 vCenter 의 근거가 아님 ③ 확인 후보는 6시간 안의 것 먼저', async () => {
  ACCT._resetAcctMemoryForTest();
  let now = BASE;
  const G = memGuard(() => now);
  const cr = { username: 'svcUK', password: 'p' };
  const mk = () => ACCT.createAcctRun({ concurrency: 4, guard: G, stopDev: stopDevOf, validate: async () => true, now: () => now });   // 세션 공급자 없음 — 확인은 판정 못 함
  const r0 = mk(); await target(r0, 'A', 'A-1', cr, true); r0.close();
  const r1 = mk(); for (const vm of ['X-1', 'X-2', 'X-3']) await target(r1, 'X', vm, cr, false); r1.close();
  assert.equal(ACCT.acctStopKind(G.book.get('acct|X|svcUK')), 'unconfirmed', '판정 못 함 — 이번만(무른 끊김)');
  now += 31 * T;
  const r2 = mk(); const c = {}; for (const vm of ['Y-1', 'Y-2']) await target(r2, 'Y', vm, cr, false, c); r2.close();
  assert.equal(c.rej, 1, '식힘 뒤 다른 vCenter 첫 거부에서 판정');
  assert.equal(ACCT.acctStopKind(G.book.get('acct|Y|svcUK')), 'account', '거부 4 · vCenter 둘 · 확인할 길 없음 — 계정 전체(nobasis)');
  // ② 근거 유효 시간 — 한 마당 안에서도 6시간 넘은 통함은 그 vCenter 의 '통함' 이 아니다(그 vCenter 의 거부를 센다)
  ACCT._resetAcctMemoryForTest();
  now = BASE;
  const G2 = memGuard(() => now);
  const cr2 = { username: 'svcTTL', password: 'p' };
  const keep = ACCT.createAcctRun({ concurrency: 4, guard: G2, stopDev: stopDevOf, validate: async () => true, now: () => now, sessionOf: () => ({}) });
  await target(keep, 'X', 'X-ok', cr2, true);
  now += 5 * 3_600_000;
  for (const vm of ['X-a', 'X-b', 'X-c']) await target(keep, 'X', vm, cr2, false);
  assert.equal(G2.book.has('acct|X|svcTTL'), false, '5시간 전 통함 — 그 vCenter 는 통하는 곳(일부 VM 만 거부)');
  now += 2 * 3_600_000;
  for (const vm of ['X-d', 'X-e', 'X-f']) await target(keep, 'X', vm, cr2, false);
  assert.equal(ACCT.acctStopKind(G2.book.get('acct|X|svcTTL')), 'vc-only', '7시간 전 통함 — 근거가 오래돼 그 vCenter 의 서로 다른 VM 셋에서 멈춤');
  keep.close();
  // ③ 확인 후보 — 6시간 안의 것 먼저(같은 vCenter 의 오래된 것보다 다른 vCenter 의 새것)
  const b = ACCT.createAcctBook({ concurrency: 4 });
  const g = b.of('cand');
  b.succeed(g, 'X', b.begin(g, 'X', {}), { vcId: 'X', moref: 'x-old', creds: {} }, BASE);
  b.succeed(g, 'Y', b.begin(g, 'Y', {}), { vcId: 'Y', moref: 'y-new', creds: {} }, BASE + 7 * 3_600_000);
  assert.deepEqual(b.candidates(g, 'X', () => true, BASE + 7 * 3_600_000).map((x) => x.moref), ['y-new', 'x-old'], '새것 먼저 — 오래된 같은 vCenter 의 VM 은 뒤');
  assert.deepEqual(b.candidates(g, 'X', () => true, BASE + 3_600_000).map((x) => x.moref), ['x-old', 'y-new'], '6시간 안이면 같은 vCenter 먼저(Y 는 아직 미래 — 6시간 밖으로 보고 뒤에)');
});

/* ══════════════════ 실행기 — M1 ① · L3 · C8 ══════════════════ */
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

test('M1 ①(실제 실행기 — 반증 runner_real) — 수동 전체(30대 · 1대 거부) 뒤 거부 VM 하나를 "이 대상만 다시" 세 번: 계정 기록 없음 · 그 뒤 수동 전체 · 주기 회차 모두 정상 29대', { timeout: 120_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest();
  const vc = 'r12m1';
  const vms = []; for (let i = 0; i < 30; i++) vms.push(vmOf(vc, `${vc}-${String(i).padStart(2, '0')}`));
  const badName = `${vc}-07`;
  const gset = { [vc]: { username: 'svcRM1', password: 'pw' } };
  const h = harness({ vms, gset, guest: async (nm) => { await sleep(1); if (nm === badName) throw authE(); } });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ now: () => base });
  assert.equal(h.st.rej, 1);
  const bad = vms.find((v) => v.name === badName);
  for (const k of [45, 50, 55]) { h.reset(); await runOnce({ now: () => base + k * T, targetIds: [RUN.targetIdOf(bad).id] }); assert.equal(h.st.rej, 1, `${k}분 이 대상만 다시 — 거부 1`); }
  assert.equal(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc, gset[vc])), null, '같은 VM 세 번 — 계정 기록 없음(11회차: vc-only)');
  h.reset(); await runOnce({ now: () => base + 58 * T });
  assert.equal(h.st.ok, 29, `58분 수동 전체 — 정상 29대(11회차: 0): ${JSON.stringify(h.st)}`);
  h.reset(); await runOnce({ trigger: 'schedule', now: () => base + 59 * T });
  assert.equal(h.st.ok, 29, '59분 주기 — 정상 29대');
  // 한 번도 통하지 않은 계정의 vCenter — 거부 VM 하나를 "이 대상만 다시" 세 번(따로 도는 회차): 같은 VM 이라 그 vCenter 의 서로 다른 VM 은 하나 — 기록 없음
  const vc2 = 'r12m1b';
  const vms2 = [vmOf(vc2, `${vc2}-x`), vmOf(vc2, `${vc2}-y`)];
  const gset2 = { [vc2]: { username: 'svcRM1b', password: 'pw' } };
  const h2 = harness({ vms: vms2, gset: gset2, guest: async () => { await sleep(1); throw authE(); } });
  RUN._setRunnerDepsForTest(h2.deps);
  for (const k of [0, 5, 10]) await runOnce({ now: () => base + k * T, targetIds: [RUN.targetIdOf(vms2[0]).id] });
  assert.equal(h2.st.rej, 3);
  assert.equal(gpuAuthGuard.peekAuthStop(guestAccountStopDev(vc2, gset2[vc2])), null, '같은 VM 세 번 — 그 vCenter 기록 없음(거부에 VM id 를 넘긴다)');
  await setCfg({ conc: 4, enabled: false });
});

test('L3 · C8(+ clientRef) — 수동 회차 노트는 "첫 통함까지 하나씩"(주기의 "한 번 다시" 가 아님) · runnerStatus running · last 에 retryStopped(수동 전체에만 true) · id · started · trigger', { timeout: 120_000 }, async () => {
  const note = (trigger) => RUN.runNote({ run: { trigger, retriedVc: 2 }, unfinished: new Set(), broken: new Set(), vcNames: new Map(), now: () => 0 });
  assert.match(note('manual'), /멈춰 있던 vCenter 2곳은 첫 통함까지 대상을 하나씩 시도/);
  assert.doesNotMatch(note('manual'), /한 번 다시 시도/);
  assert.match(note('schedule'), /멈춰 있던 vCenter 2곳을 한 번 다시 시도\(다시 거부되면 수동 회복\)/);
  await setCfg({ conc: 2, enabled: true });   // 주기 회차도 시작하게(꺼져 있으면 disabled)
  gpuAuthGuard._resetForTest();
  const vc = 'r12c8';
  const vms = [vmOf(vc, `${vc}-a`), vmOf(vc, `${vc}-b`)];
  let gate = null; let seen = null;
  const h = harness({ vms, gset: { [vc]: { username: 'svcC8', password: 'pw' } }, guest: async () => { if (gate) { seen = seen || RUN.runnerStatus().running; await gate; } } });
  RUN._setRunnerDepsForTest(h.deps);
  // C8 보강: clientRef(화면 표지 — /^[A-Za-z0-9_-]{8,40}$/ · 밖이면 null)가 running → last 로 이어짐 · retryStopped 의 '수동 전체만' 규칙은 clientRef 에 걸지 않음
  const REF = 'ref_AbC-123xyz';
  for (const [o, want, ref] of [[{ retryStopped: true, clientRef: REF }, true, REF], [{ retryStopped: true, trigger: 'schedule', clientRef: 'schedRef01' }, false, 'schedRef01'], [{ retryStopped: true, targetIds: [RUN.targetIdOf(vms[0]).id], clientRef: 'short' }, false, null], [{ clientRef: 'has space!' }, false, null], [{ clientRef: 'x'.repeat(41) }, false, null], [{ clientRef: 12345678 }, false, null], [{}, false, null]]) {
    let open; gate = new Promise((r) => { open = r; }); seen = null;
    const p = quietly(() => RUN.startRun({ actor: 't', trigger: 'manual', ...o }));
    const r = await p;
    assert.equal(r.ok, true);
    for (let i = 0; i < 500 && !seen; i++) await sleep(5);
    assert.ok(seen, '도는 회차를 봄');
    assert.deepEqual([seen.id, seen.trigger, typeof seen.started, seen.retryStopped, seen.clientRef], [r.runId, o.trigger || 'manual', 'number', want, ref], JSON.stringify(o));
    gate = null; open();
    await r.done; await waitIdle();
    const last = RUN.runnerStatus().last;
    assert.deepEqual([last.id, last.trigger, typeof last.started, last.retryStopped, last.clientRef], [r.runId, o.trigger || 'manual', 'number', want, ref], `last ${JSON.stringify(o)}`);
    // 메인(W 가 넘긴 남은 한계): 표지를 실은 회차는 최근 목록에도 — running · last 에서 밀려나도 화면이 자기 회차를 찾는다
    const rr = RUN.runnerStatus().recentRefs;
    if (ref) assert.deepEqual(rr[0], { clientRef: ref, retryStopped: want, id: r.runId, started: last.started }, `recentRefs ${JSON.stringify(o)}`);
    else assert.ok(!rr.some((x) => x.id === r.runId), '표지 없는(형식 밖) 회차는 목록에 없음');
  }
  // 상한(RECENT_REFS_MAX) — 가장 새 것부터 · 넘친 옛 것은 빠짐 · 같은 회차는 한 줄
  const before = RUN.runnerStatus().recentRefs.length;
  assert.ok(before >= 2 && before <= RUN.RECENT_REFS_MAX);
  assert.equal(RUN.RECENT_REFS_MAX, 8);
  await setCfg({ conc: 4, enabled: false });
});

/* ══════════════════ L2 · 쓸어보기 ══════════════════ */
test('L2 — 다른 도구의 Windows .bat · 명령 줄은 실행 파일을 절대 경로로(nvidia-smi 두 자리 · tasklist · findstr · net) — 이름만 부르는 줄 없음', () => {
  const nv = GOPS.nvsmiWinArgs('C:\\Windows\\Temp\\a.out', 'C:\\Windows\\Temp\\a.err');
  assert.match(nv, /^\/c if exist "%SystemRoot%\\System32\\nvidia-smi\.exe" \("%SystemRoot%\\System32\\nvidia-smi\.exe" --query-gpu=/);
  assert.match(nv, /else \("%ProgramFiles%\\NVIDIA Corporation\\NVSMI\\nvidia-smi\.exe" --query-gpu=/);
  assert.match(nv, /1>"C:\\Windows\\Temp\\a\.out" 2>"C:\\Windows\\Temp\\a\.err"\)$/);
  const bare = (s, exe) => new RegExp(`(^|[\\s(&|"])${exe}(\\.exe)?[\\s"]`, 'im').test(s.replace(/"%[A-Za-z]+%\\[^"]*"/g, ''));
  assert.equal(bare(nv, 'nvidia-smi'), false, 'nvidia-smi 를 이름만으로 부르지 않음');
  const add = GOPS.winAddUserScript('bob', 'pw1');
  assert.equal((add.match(/"%SystemRoot%\\System32\\net\.exe" /g) || []).length, 3, 'net 세 줄 모두 절대 경로');
  assert.equal(bare(add, 'net'), false);
  assert.match(add, /net\.exe" user "bob" "pw1" \/add\r\n/, '암호 줄의 처리는 그대로(따옴표 안)');
  const gpu = DEEP.probeScript({ type: 'gpuDriver' }, true);
  assert.doesNotMatch(gpu, /\bwhere\b/, 'PATH 를 뒤지는 where 없음');
  assert.match(gpu, /set "NV=%SystemRoot%\\System32\\nvidia-smi\.exe"/); assert.match(gpu, /NVIDIA Corporation\\NVSMI\\nvidia-smi\.exe/);
  assert.equal(bare(gpu.replace(/"%NV%"/g, ''), 'nvidia-smi'), false);
  const proc = DEEP.probeScript({ type: 'process', pattern: 'sqlservr & calc' }, true);
  assert.equal((proc.match(/"%SystemRoot%\\System32\\tasklist\.exe"/g) || []).length, 2);
  assert.equal((proc.match(/"%SystemRoot%\\System32\\findstr\.exe"/g) || []).length, 2);
  assert.equal(bare(proc, 'tasklist') || bare(proc, 'findstr'), false);
  assert.match(proc, /\/C:"sqlservr  calc"/, '메타문자 제거는 그대로(& 가 빠짐)');
});

test('쓸어보기 — 세 도구가 실행 끝에 장부에서 떨어진다(close · finally) · 거부에 VM id 를 넘긴다 · 수동 여부를 넘긴다 · 게스트 조사의 30분 장부 수명 코드는 없음', () => {
  const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const runner = src('../src/ossec/runner.js'); const oss = src('../src/inventory/osScanner.js'); const gs = src('../src/security/guestScanScheduler.js');
  assert.match(runner, /try \{\s*return await executeVcs\(\);\s*\} finally \{ acct\.close\(\); \}/);
  assert.match(oss, /try \{ return await scanAll\(\); \} finally \{ acct\.close\(\); \}/);
  assert.match(gs, /try \{ await scanJob\(\); \} finally \{ acct\.close\(\); \}/);
  assert.match(runner, /acct\.reject\(gate, vcId, e\.message, t\.vmId\)/);
  assert.match(oss, /acct\.reject\(g, vc\.id, e\.message, v\.id\)/);
  assert.match(gs, /acct\.reject\(g, j\.vcenterId, e\.message, v\.id\)/);
  for (const [n, s] of [['runner', runner], ['osScanner', oss], ['guestScan', gs]]) assert.match(s, /\bmanual[,:]/, `${n}: createAcctRun 에 manual`);
  assert.doesNotMatch(gs, /joinLedger|leaveLedger|idleSince|newLedger/, '11회차 장부 수명 코드(R12-K1 · R12-L5) 없음');
  assert.match(gs, /relogin: makeVcRelogin\(/, '게스트 조사도 확인용 다시 로그인(R12-M2)');
});

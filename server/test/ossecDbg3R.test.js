/**
 * v3.78 OS 보안 점검 — 디버깅 3회차 R 묶음(반증 2회차: 높음 1 · 중간 1 · 낮음 9 · 살아남은 변이) 회귀.
 *
 *  R3-1 진행 중이던 게스트 작업이 계정 거부를 삼키지 않는다 — **실제 runGuestScript** + 호출마다 계정을 보는 가짜 vCenter 로
 *       '계정이 실제로 받은 거부 호출 수' 를 센다(동시 1 · 4 · 16) · 거부가 시작된 뒤 돌아온 성공이 식힘 · 계정 정지 기록을 지우지 않는다.
 *  R3-2 MakeDirectory 응답이 끊겨 내려간 길에서도 우리 폴더면 받아 쓴다(틀린 out-blocked 없음 · 폴더 지움).
 *  R3-3 먼저 만드는 길에서 cmd.out 이 폴더 · 바깥으로 가는 링크로 심겨도 지우고 쓴다(링크 너머는 그대로).
 *  R3-4 막힘은 기본으로 던진다(blockedAsResult 만 결과로).
 *  R3-5 faillock — 수인 마지막 deny 줄 · conf= · PAM 파일끼리 다르면 느슨한 쪽.
 *  R3-6 범위 알림을 보내지 않았으면 presence 'skipped'(주기 슬롯에 '보냄' 으로 남지 않음).
 *  R3-7 같은 밀리초의 실패 · 성공에도 up 이 맞다.
 *  R3-9 살아남은 변이를 잡는 시험(상한 · 다시 읽기 · 답한 오류 · 슬롯 · 내려간 길의 '실행 중을 봄' · 읽기 오류의 받침).
 *
 * 시간: 상태 묻기는 50ms(pollMs) · 가짜 게스트 프로세스는 '상태를 몇 번 물으면 끝남' 으로(벽시계가 아니라 사건 수) 끝난다.
 */
import './_isolateConfig.js';
import { pamTmpBase } from './_pamTmp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const SCR = await import('../src/ossec/script.js');
const PAR = await import('../src/ossec/parse.js');
const JDG = await import('../src/ossec/judge.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const { FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const GOPS = await import('../src/gpu/guestops.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
const unxml = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// 가짜 게스트의 내려받기 · 올리기(HTTP) — 시험 등록 전에 띄운다
const files = new Map();   // key → 내용(올린 스크립트 · 받을 출력)
const fileSrv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const k = u.searchParams.get('k') || '';
  if (req.method === 'PUT') { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => { files.set(k, Buffer.concat(ch).toString()); res.writeHead(200); res.end(); }); return; }
  if (!files.has(k)) { res.writeHead(404); return res.end(); }
  res.writeHead(200); res.end(files.get(k));
});
const filePort = await new Promise((r) => fileSrv.listen(0, '127.0.0.1', () => r(fileSrv.address().port)));
test.after(async () => { fileSrv.close(); RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 9000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const linuxVm = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1];
const q = (view, params, detail = true) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail, params });
const rowsNamed = async (prefix) => (await q('targets', { limit: 5000 })).rows.filter((r) => String(r.name).startsWith(prefix));
const runRow = async (id) => (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs.find((r) => r.id === id);
const baseDeps = (o = {}) => ({ isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {} }, ...o });
const setConc = async (n, sec = 60) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled: false, schedule: c.schedule, concurrency: n, targetTimeoutSec: sec } }); };
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const manualRun = (o = {}) => quietly(async () => { const r = await RUN.startRun({ trigger: 'manual', actor: 't', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const reasonsOf = (rows) => { const m = {}; for (const r of rows) { const k = r.state === 'ok' ? 'ok' : (r.reason || r.state); m[k] = (m[k] || 0) + 1; } return m; };
const fault = (type, msg = type) => Object.assign(new Error(`SOAP 500: ${msg}`), { fault: type });
const withTimeout = (p, ms, what) => { let t = null; const lim = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} — ${ms}ms 안에 끝나지 않음`)), ms); }); return Promise.race([p, lim]).finally(() => clearTimeout(t)); };

/* ═════════ R3-1 — 호출마다 계정을 보는 가짜 vCenter + 실제 runGuestScript ═════════ */
/**
 * 게스트 작업 호출마다 계정 · 암호를 본다(게스트 로그온 한 번 — guestops.js 의 전제). 맞지 않으면 InvalidGuestLogin 을 던지고 '받은 거부' 로 센다.
 * 프로세스는 상태를 polls 번 물으면 끝난다(사건 수 — 벽시계가 아님). changeAt 번째 시작 순간 AD 의 암호가 바뀐다(onChange — 포탈 설정도 고치는 경우).
 */
function logonGuest({ polls = 3, changeAt = Infinity, onChange = null } = {}) {
  const st = { valid: 'pw-1', rejected: 0, byCall: {}, starts: 0, procs: new Map(), pid: 100, calls: 0 };
  class FakeVc {
    constructor(vc) { this.vc = { ...vc, host: `127.0.0.1:${filePort}` }; this.sc = { guestOperationsManager: 'gom' }; }
    async login() {} async logout() {}
    async retrieveObjectProps() { return [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }]; }
    async callRaw(xml) {
      const name = /^<(\w+)/.exec(xml)[1]; const vm = /<vm type="VirtualMachine">([^<]*)</.exec(xml)?.[1];
      const pw = unxml(/<password>([^<]*)</.exec(xml)?.[1] ?? '');
      st.calls += 1;
      await sleep(0);
      if (pw !== st.valid) { st.rejected += 1; st.byCall[name] = (st.byCall[name] || 0) + 1; throw fault('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'); }
      if (name === 'InitiateFileTransferToGuest') { const p = unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]); return `<returnval>http://127.0.0.1:${filePort}/up?k=${encodeURIComponent(`${vm}|${p}`)}</returnval>`; }
      if (name === 'StartProgramInGuest') {
        st.starts += 1;
        const pid = String(st.pid += 1);
        // 이 대상의 출력 — 올린 스크립트의 nonce 로 만든다(받을 때 그 키로)
        const args = unxml(/<arguments>([^<]*)</.exec(xml)[1]); const out = /1>(\S+\/cmd\.out)/.exec(args)?.[1];
        const script = [...files.entries()].reverse().find(([k]) => k.startsWith(`${vm}|`) && k.endsWith('.sh'))?.[1] || '';
        if (out) files.set(`${vm}|${out}`, okOut(nonceOf(script)));
        st.procs.set(pid, polls);
        if (st.starts === changeAt) { st.valid = 'pw-2'; onChange?.(); }
        return `<returnval>${pid}</returnval>`;
      }
      if (name === 'ListProcessesInGuest') {
        const pid = /<pids>(\d+)</.exec(xml)[1]; const n = st.procs.get(pid) ?? 0;
        if (n <= 1) return `<returnval><pid>${pid}</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>`;
        st.procs.set(pid, n - 1); return `<returnval><pid>${pid}</pid></returnval>`;
      }
      if (name === 'InitiateFileTransferFromGuest') {
        const p = unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]); const k = `${vm}|${p}`;
        return `<returnval><url>http://127.0.0.1:${filePort}/down?k=${encodeURIComponent(k)}</url><size>${Buffer.byteLength(files.get(k) || '')}</size></returnval>`;
      }
      return '';
    }
  }
  return { st, FakeVc };
}
const fleet = (tag, nVc, perVc) => {
  const VCS = Array.from({ length: nVc }, (_, i) => ({ id: `${tag}v${i + 1}`, host: `h${i + 1}` }));
  const vms = []; for (const v of VCS) for (let i = 0; i < perVc; i++) vms.push(linuxVm(v.id, `${tag}${v.id}-vm-${String(i).padStart(2, '0')}`));
  return { VCS, vms, SNAP: { vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms } };
};
/** 실제 실행기 + 실제 runGuestScript(상태 묻기 50ms · 대상 시한 3초로 줄임). */
function realDeps({ VCS, SNAP, FakeVc, pw, wrap = {} }) {
  const counts = { calls: 0, threwAuth: 0, returned: 0 };
  return {
    counts,
    deps: baseDeps({
      VimSoapClient: FakeVc, loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP,
      loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, { username: 'svc-scan', password: pw() }])) }),
      async runGuestScript(c, m, cr, s, o) {
        counts.calls += 1; wrap.before?.(counts.calls);
        try { const r = await GOPS.runGuestScript(c, m, cr, s, { ...o, pollMs: 50, timeoutMs: 3000 }); counts.returned += 1; return r; }
        catch (e) { if (e.authFailed) counts.threwAuth += 1; throw e; }
      },
    }),
  };
}

const R31 = [];
test('R3-1 계정이 회차 도중 거부되기 시작하면 — 계정이 실제로 받은 거부 호출 ≤ max(3, 동시 수) · 바로 이은 수동 회차는 시도 0 · 계정 정지 기록이 남는다(동시 1 · 4 · 16)', { timeout: 120_000 }, async () => {
  for (const conc of [1, 4, 16]) {
    gpuAuthGuard._resetForTest(); await setConc(conc);
    const tag = `r31c${conc}-`;
    const { VCS, SNAP } = fleet(tag, 4, 12);
    const { st, FakeVc } = logonGuest({ polls: 4, changeAt: conc * 2 + 1 });
    const { counts, deps } = realDeps({ VCS, SNAP, FakeVc, pw: () => 'pw-1' });
    RUN._setRunnerDepsForTest(deps);
    await withTimeout(manualRun(), 60_000, `동시 ${conc}`);
    const rs = reasonsOf(await rowsNamed(tag));
    const recs = VCS.filter((v) => gpuAuthGuard.peekAuthStop(guestAccountStopDev(v.id, { username: 'svc-scan', password: 'pw-1' }))).length;
    const before = st.rejected; const c0 = counts.calls;
    await manualRun();   // 바로 이어(같은 프로세스 · 30분 안) — 식힘으로 시도 0
    R31.push({ conc, rejected: before, byCall: st.byCall, threwAuth: counts.threwAuth, acctStopRecords: recs, nextRunAttempts: counts.calls - c0, nextRunRejected: st.rejected - before, results: rs });
    console.log(`[R3-1 동시 ${conc}] ${JSON.stringify(R31[R31.length - 1])}`);
    // 상한: 던진 대상(그 순간 자리에 있던 대상 — 대상마다 거부 호출 1번)은 max(3, 동시 수) · 그와 별도로 이미 끝나 자리를 비운 대상의 정리 호출(기다리지 않는다 — 대상마다 최대 1번)이 동시 수까지
    assert.ok(counts.threwAuth <= Math.max(3, conc), `동시 ${conc}: 던진 대상 ${counts.threwAuth}(상한 ${Math.max(3, conc)}) · ${JSON.stringify(st.byCall)}`);
    // 4회차 R3-B: 연속 3에 닿으면 통했던 VM 으로 확인(ValidateCredentialsInGuest — 거부면 1번 · 판정 못 하면 2곳까지)
    const confirmRej = st.byCall.ValidateCredentialsInGuest || 0;
    assert.ok(confirmRej <= 2, `확인 거부 ${confirmRej}`);
    assert.ok(before <= Math.max(3, conc) + conc + 2, `동시 ${conc}: 계정이 받은 거부 호출 ${before}번 · ${JSON.stringify(st.byCall)}`);
    // 거부 호출은 '던진 대상마다 1번' + '이미 끝난 대상의 정리 호출 1번'(정리는 차례로 · 거부면 나머지를 보내지 않는다) + 확인 뿐
    const cleanupRej = (st.byCall.DeleteFileInGuest || 0) + (st.byCall.DeleteDirectoryInGuest || 0);
    assert.equal(before, counts.threwAuth + cleanupRej + confirmRej, `거부 호출 = 던진 대상 ${counts.threwAuth} + 정리 ${cleanupRej} + 확인 ${confirmRej}: ${JSON.stringify(st.byCall)}`);
    assert.ok(recs >= 1, '계정 정지 기록이 남는다(거부가 시작된 뒤 돌아온 성공이 지우지 않는다)');
    assert.equal(counts.calls - c0, 0, '바로 이은 수동 회차는 그 계정으로 시도하지 않는다');
    assert.equal(st.rejected - before, 0);
  }
  await setConc(4);
});

test('R3-1 암호를 바꾸고 포탈 설정도 고친 경우(rotate) — 옛 암호 거부는 그 순간 안에 있던 대상뿐 · 나머지는 새 암호로 점검', { timeout: 60_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  const tag = 'r31rot-';
  const { VCS, SNAP } = fleet(tag, 4, 8);
  let portal = 'pw-1';
  const { st, FakeVc } = logonGuest({ polls: 4, changeAt: 9, onChange: () => { portal = 'pw-2'; } });
  const { deps } = realDeps({ VCS, SNAP, FakeVc, pw: () => portal });
  RUN._setRunnerDepsForTest(deps);
  await withTimeout(manualRun(), 60_000, 'rotate');
  const rs = reasonsOf(await rowsNamed(tag));
  R31.push({ conc: 4, mode: 'rotate', rejected: st.rejected, byCall: st.byCall, results: rs });
  console.log(`[R3-1 rotate 동시 4] ${JSON.stringify(R31[R31.length - 1])}`);
  assert.ok(st.rejected <= 4 + 2, `옛 암호 거부 호출 ${st.rejected}번 ≤ 동시 4 + 확인 2`);
  assert.equal((rs.ok || 0) + (rs[FAILURE_TEXT['guest-auth']] || 0), 32, JSON.stringify(rs));
  assert.equal(rs[FAILURE_TEXT['guest-auth']] || 0, st.rejected - (st.byCall.ValidateCredentialsInGuest || 0), '거부 하나가 대상 하나(확인 호출은 대상이 아니다)');
});

test('R3-1 runGuestScript 단독 — 상태 묻기 · 받기에서 계정 거부면 그 자리에서 멈추고(authFailed · guestAuth) 그 뒤 어떤 호출도 보내지 않는다', async () => {
  for (const at of ['ListProcessesInGuest', 'InitiateFileTransferFromGuest', 'DeleteFileInGuest']) {
    const log = [];
    let reject = false;
    const c = {
      vc: { host: `127.0.0.1:${filePort}` }, sc: { guestOperationsManager: 'gom' },
      retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
      callRaw: async (xml) => {
        const name = /^<(\w+)/.exec(xml)[1]; log.push(name);
        if (name === at) reject = true;
        if (reject) throw fault('InvalidGuestLogin');
        if (name === 'InitiateFileTransferToGuest') return `<returnval>http://127.0.0.1:${filePort}/up?k=r31solo</returnval>`;
        if (name === 'StartProgramInGuest') return '<returnval>7</returnval>';
        if (name === 'ListProcessesInGuest') return '<returnval><pid>7</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>';
        return '';
      },
    };
    if (at === 'DeleteFileInGuest') {
      // 정리(기다리지 않음)의 첫 호출이 거부 — 결과는 이미 받았다. 나머지 정리(폴더 지우기)는 보내지 않는다
      const r = await GOPS.runGuestScript(c, 'vm-1', { username: 'u', password: 'p' }, 'echo x\n', { timeoutMs: 2000, pollMs: 50 });
      assert.equal(r.exitCode, 0);
      for (let k = 0; k < 20; k++) await sleep(0);
    } else await assert.rejects(GOPS.runGuestScript(c, 'vm-1', { username: 'u', password: 'p' }, 'echo x\n', { timeoutMs: 2000, pollMs: 50 }), (e) => e.authFailed === true && e.guestAuth === true, at);
    const i = log.indexOf(at);
    assert.deepEqual(log.slice(i + 1), [], `${at} 거부 뒤 보낸 호출: ${log.slice(i + 1).join(',')}`);
    assert.equal(log.filter((n) => n === at).length, 1, `${at} 은 한 번만`);
  }
});

test('R3-1 collectVmGpu — 상태 묻기 계정 거부면 멈추고 던진다(받기 · 정리 없음)', async () => {
  const log = [];
  const c = {
    vc: { host: '127.0.0.1' }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => { const name = /^<(\w+)/.exec(xml)[1]; log.push(name); if (name === 'StartProgramInGuest') return '<returnval>7</returnval>'; if (name === 'ListProcessesInGuest') throw fault('InvalidGuestLogin'); return ''; },
  };
  await assert.rejects(quietly(() => GOPS.collectVmGpu(c, 'vm-1', { username: 'u', password: 'p' }, { isWindows: false, timeoutMs: 2000, pollMs: 50 })), (e) => e.authFailed === true && e.guestAuth === true);
  assert.deepEqual(log, ['StartProgramInGuest', 'ListProcessesInGuest']);
});

test('R3-1 세대 — 계정이 거부되기 시작한 뒤(차단기가 끊긴 뒤) 돌아온 성공은 식힘 · 계정 정지 기록을 지우지 않는다(바로 이은 수동 회차 시도 0)', { timeout: 30_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  const tag = 'r31gen-';
  const { VCS, SNAP } = fleet(tag, 1, 6);
  let calls = 0; let rejects = 0; let releaseSlow; const slow = new Promise((r) => { releaseSlow = r; });
  const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
  RUN._setRunnerDepsForTest(baseDeps({
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { [VCS[0].id]: { username: 'svc-gen', password: 'old' } } }),
    async validateGuestCreds() { throw authE(); },   // 4회차: 연속 3 뒤 통했던 VM 으로 확인 — 잠긴 계정이라 거부
    async runGuestScript(c, m, cr, text) {
      calls += 1; const me = calls;
      if (me === 1) return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };   // 문을 연다
      if (me === 2) { await slow; return { ok: true, ended: false, exitCode: null, stdout: '', stderr: '' }; }   // 시작은 거부 전 · 돌아온 것은 끊긴 뒤(시한 초과)
      rejects += 1; if (rejects === 3) releaseSlow(); throw authE();
    },
  }));
  await withTimeout(manualRun(), 20_000, '세대');
  assert.equal(rejects, 3, '차단기 — 연속 3번');
  assert.ok(gpuAuthGuard.peekAuthStop(guestAccountStopDev(VCS[0].id, { username: 'svc-gen', password: 'old' })), '계정 정지 기록이 남는다');
  const c0 = calls;
  await manualRun();
  assert.equal(calls - c0, 0, '바로 이은 수동 회차는 시도하지 않는다(30분 식힘)');
  gpuAuthGuard._resetForTest();
});

/* ═════════ R3-2 · R3-3 · R3-4 — 실제 셸로 실행 줄을 돌리는 가짜 게스트 ═════════ */
const SHELLS = [['sh'], ...(spawnSync('sh', ['-c', 'command -v bash']).status === 0 ? [['bash', '--posix']] : [])];
const isRoot = process.getuid?.() === 0;
const lstatKind = (p) => { try { const st = fs.lstatSync(p); return st.isSymbolicLink() ? 'link' : st.isFIFO() ? 'fifo' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'; } catch { return 'none'; } };
const shRun = (sh, line) => spawnSync(sh[0], [...sh.slice(1), '-c', line], { encoding: 'utf8', timeout: 10_000 });

test('R3-2 내려간 길의 실행 줄 — 없으면 만든다 · 우리 것이 있으면 확인하고 쓴다(0700 · 안의 cmd.out 정리) · 남의 것 · 링크 · 파일이면 113(dash · bash --posix)', { skip: process.platform !== 'linux' }, () => {
  for (const sh of SHELLS) {
    const tag = sh.join(' ');
    const cases = [
      ['없음', () => {}, 0],
      ['우리 것(0755 · 안에 cmd.out 폴더)', (d) => { fs.mkdirSync(d, { mode: 0o755 }); fs.chmodSync(d, 0o755); fs.mkdirSync(GOPS.outPathsOf(d).out); }, 0],
      ['링크', (d) => { fs.mkdirSync(`${d}-side`); fs.symlinkSync(`${d}-side`, d); }, 113],
      ['파일', (d) => fs.writeFileSync(d, 'x'), 113],
      ...(isRoot ? [['남의 것(nobody 소유)', (d) => { fs.mkdirSync(d, { mode: 0o777 }); fs.chmodSync(d, 0o777); fs.chownSync(d, 65534, 65534); }, 113]] : []),
    ];
    for (const [kind, plant, want] of cases) {
      const dir = GOPS.guestOutDir('portal-out');
      plant(dir);
      try {
        const r = shRun(sh, GOPS.linuxRunLine({ dir, cmd: `echo REAL` }));
        assert.equal(r.status, want, `${tag} · ${kind}: ${r.status} ${r.stderr}`);
        if (want === 0) {
          assert.equal(fs.statSync(dir).mode & 0o777, 0o700, `${kind}: 0700`);
          assert.equal(lstatKind(GOPS.outPathsOf(dir).out), 'file');
          assert.equal(fs.readFileSync(GOPS.outPathsOf(dir).out, 'utf8'), 'REAL\n');
        }
        if (kind.startsWith('남의 것')) assert.equal(fs.statSync(dir).mode & 0o777, 0o777, '남의 폴더를 바꾸지 않는다');
        if (kind === '링크') assert.deepEqual(fs.readdirSync(`${dir}-side`), []);
      } finally { for (const p of [dir, `${dir}-side`]) try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
  }
});

test('R3-3 먼저 만드는 길 — 0777 폴더 안에 cmd.out 이 폴더 · 바깥 파일로 가는 링크 · 바깥 폴더로 가는 링크로 심겨도 지우고 쓴다(링크 너머는 그대로)', { skip: process.platform !== 'linux' }, () => {
  for (const sh of SHELLS) {
    for (const kind of ['dir', 'linkFile', 'linkDir']) {
      const dir = GOPS.guestOutDir('portal-out'); const outside = `${dir}-outside`;
      fs.mkdirSync(dir); fs.chmodSync(dir, 0o777);
      const o = GOPS.outPathsOf(dir);
      if (kind === 'dir') { fs.mkdirSync(o.out); fs.writeFileSync(path.join(o.out, 'keep'), 'x'); }
      if (kind === 'linkFile') { fs.writeFileSync(outside, 'OUTSIDE'); fs.symlinkSync(outside, o.out); }
      if (kind === 'linkDir') { fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'keep'), 'OUTSIDE'); fs.symlinkSync(outside, o.out); }
      try {
        const r = shRun(sh, GOPS.linuxRunLine({ dir, cmd: 'echo REAL', made: true }));
        assert.equal(r.status, 0, `${sh.join(' ')} · ${kind}: ${r.status} ${r.stderr}`);
        assert.equal(lstatKind(o.out), 'file'); assert.equal(fs.readFileSync(o.out, 'utf8'), 'REAL\n');
        if (kind === 'linkFile') assert.equal(fs.readFileSync(outside, 'utf8'), 'OUTSIDE', '링크 너머 파일은 그대로');
        if (kind === 'linkDir') assert.equal(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'OUTSIDE', '링크 너머 폴더는 그대로');
      } finally { for (const p of [dir, outside]) try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
  }
});

/** 실제 셸로 실행 줄을 돌리는 가짜 게스트(/tmp/ → root). mkdir: 'real' · 'unsupported' · 'exists' · 'madeButTimeout'(게스트에는 만들고 응답은 끊김). */
function shGuest({ root, mkdir = 'real', listMode = 'normal' } = {}) {
  const map = (p) => String(p).replace(/^\/tmp\//, `${root}/`);
  const log = { ops: [], dirDeletes: [], downloads: [] };
  let proc = null;
  const c = {
    vc: { host: `127.0.0.1:${filePort}` }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => {
      const op = /^<(\w+)/.exec(xml)[1]; log.ops.push(op);
      if (op === 'InitiateFileTransferToGuest') { const p = unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]); return `<returnval>http://127.0.0.1:${filePort}/up?k=${encodeURIComponent(`sh|${map(p)}`)}</returnval>`; }
      if (op === 'MakeDirectoryInGuest') {
        const p = map(unxml(/<directoryPath>([^<]*)</.exec(xml)[1]));
        if (mkdir === 'unsupported') throw fault('MethodNotFound');
        if (mkdir === 'exists') throw fault('FileAlreadyExists');
        fs.mkdirSync(p, { mode: 0o755 });
        if (mkdir === 'madeButTimeout') throw Object.assign(new Error('SOAP 시한 초과(30000ms)'), { name: 'TimeoutError' });
        return '';
      }
      if (op === 'StartProgramInGuest') {
        const args = unxml(/<arguments>([^<]*)</.exec(xml)[1]); const inner = /^-c "([\s\S]*)"$/.exec(args)[1].split('/tmp/').join(`${root}/`);
        const sc = /sh (\S+\.sh)/.exec(inner)?.[1]; if (sc && files.has(`sh|${sc}`)) fs.writeFileSync(sc, files.get(`sh|${sc}`));
        proc = { code: null, inner }; const me = proc;
        const ch = spawn('/bin/sh', ['-c', inner], { stdio: 'ignore' }); ch.on('exit', (code) => { me.code = code ?? 128; });
        return '<returnval>4242</returnval>';
      }
      if (op === 'ListProcessesInGuest') {
        if (listMode === 'running') return '<returnval><pid>4242</pid></returnval>';
        if (proc.code == null) return '<returnval><pid>4242</pid></returnval>';
        return `<returnval><pid>4242</pid><endTime>x</endTime><exitCode>${proc.code}</exitCode></returnval>`;
      }
      if (op === 'InitiateFileTransferFromGuest') {
        const p = map(unxml(/<guestFilePath>([^<]*)</.exec(xml)[1])); log.downloads.push(p);
        let txt = null; try { if (fs.lstatSync(p).isFile()) txt = fs.readFileSync(p, 'utf8'); } catch { txt = null; }
        if (txt == null) return `<returnval><url>http://127.0.0.1:${filePort}/down?k=none</url><size>0</size></returnval>`;
        files.set(`dl|${p}`, txt);
        return `<returnval><url>http://127.0.0.1:${filePort}/down?k=${encodeURIComponent(`dl|${p}`)}</url><size>${Buffer.byteLength(txt)}</size></returnval>`;
      }
      if (op === 'DeleteDirectoryInGuest') { const p = map(unxml(/<directoryPath>([^<]*)</.exec(xml)[1])); log.dirDeletes.push(p); if (lstatKind(p) === 'dir') fs.rmSync(p, { recursive: true, force: true }); return ''; }
      return '';
    },
  };
  return { c, log, proc: () => proc };
}
const SHARED_TMP = process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir();
const stickyRoot = () => { const d = fs.mkdtempSync(path.join(SHARED_TMP, 'ossec-dbg3r-')); fs.chmodSync(d, 0o1777); return d; };

test('R3-2 MakeDirectory 가 게스트에서는 됐는데 응답이 끊김 — 내려간 길이 우리 폴더를 확인하고 써서 정상 점검 · 끝나면 폴더를 지운다(틀린 out-blocked 없음)', { skip: process.platform !== 'linux', timeout: 30_000 }, async () => {
  const root = stickyRoot();
  try {
    const g = shGuest({ root, mkdir: 'madeButTimeout' });
    const r = await quietly(() => GOPS.runGuestScript(g.c, 'vm-1', { username: 'u', password: 'p' }, 'echo ran\n', { timeoutMs: 5000, pollMs: 50 }));
    assert.equal(r.stdout, 'ran'); assert.equal(r.outputBlocked, undefined); assert.equal(r.outDirFallback, true); assert.equal(r.exitCode, 0);
    assert.match(g.proc().inner, /\{ \[ -d \S+ \] && \[ ! -L \S+ \] && \[ -O \S+ \] && chmod 700 \S+ && rm -rf -- \S+ \S+; \} \|\| mkdir -m 700 /);
    assert.equal(g.log.dirDeletes.length, 1, '우리 것임이 확인된 폴더를 지운다');
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('portal-out-')), [], '게스트에 폴더가 남지 않는다');
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('R3-4 막힘은 기본으로 던진다(outputBlocked · guestDiag) — blockedAsResult 만 결과로 받는다', { skip: process.platform !== 'linux', timeout: 30_000 }, async () => {
  const root = stickyRoot();
  try {
    const g = shGuest({ root, mkdir: 'exists' });
    await assert.rejects(GOPS.runGuestScript(g.c, 'vm-1', { username: 'u', password: 'p' }, 'echo ran\n', { timeoutMs: 3000, pollMs: 50 }),
      (e) => e.outputBlocked === true && e.guestDiag === true && !e.authFailed && /먼저 차지/.test(e.message));
    const g2 = shGuest({ root, mkdir: 'exists' });
    const r = await GOPS.runGuestScript(g2.c, 'vm-1', { username: 'u', password: 'p' }, 'echo ran\n', { timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
    assert.equal(r.outputBlocked, true); assert.equal(r.ok, false);
    const src = fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8');
    assert.equal((src.match(/blockedAsResult: true/g) || []).length, 2, '실행기의 두 호출(Linux · Windows)만 결과로 받는다');
    for (const f of ['security/guestLoginScan.js', 'security/guestNetScan.js', 'inventory/osDetect.js', 'search/deepSearch.js']) {
      assert.doesNotMatch(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /blockedAsResult/, `${f} 는 던지는 기본을 쓴다`);
    }
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('GA12 내려간 길 — 시한 초과여도 돌고 있는 것을 봤으면(우리 폴더) 지운다', { skip: process.platform !== 'linux', timeout: 30_000 }, async () => {
  const root = stickyRoot();
  try {
    const g = shGuest({ root, mkdir: 'unsupported', listMode: 'running' });
    const r = await quietly(() => GOPS.runGuestScript(g.c, 'vm-1', { username: 'u', password: 'p' }, 'echo ran\n', { timeoutMs: 600, pollMs: 50 }));
    assert.equal(r.ended, false);
    assert.equal(g.log.dirDeletes.length, 1, '실행 중을 봤으면 그 폴더는 우리 것 — 지운다');
  } finally { await sleep(50); try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ═════════ R3-5 — faillock(실제 sh) ═════════ */
function runLinux({ files: fsx = {}, replace = {} } = {}) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg3r-sh-'));
  let s = SCR.buildLinuxScript({ nonce: '0123456789abcdef' });
  if (isRoot) s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
  for (const [from, rel] of Object.entries(replace)) s = s.split(from).join(path.join(d, rel));
  for (const [rel, body] of Object.entries(fsx)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  const f = path.join(d, 's.sh'); fs.writeFileSync(f, s);
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  return r.stdout;
}
test('R3-5 faillock — 수인 마지막 deny 줄(빈 값 · 이름만 · 틀린 값 줄은 앞의 값을 유지) · PAM 줄의 conf= · PAM 파일끼리 다르면 느슨한 쪽', { skip: process.platform !== 'linux' }, () => {
  const run = (conf, pam = { 'pamd/system-auth': 'auth required pam_faillock.so preauth\n' }) => runLinux({ replace: { '/etc/pam.d': 'pamd', '/etc/security/faillock.conf': 'faillock.conf' }, files: { ...pam, ...(conf == null ? {} : { 'faillock.conf': conf }) } });
  const get = (out) => ({ pam: /^OSSEC1 V L-AC-03 pam_deny ?(.*)$/m.exec(out)?.[1] ?? null, conf: /^OSSEC1 V L-AC-03 conf_deny ?(.*)$/m.exec(out)?.[1] ?? null, err: /^OSSEC1 E L-AC-03 fail$/m.test(out) });
  const judge = (out) => JDG.judgeTarget(PAR.parseOutput(out, { os: 'linux', nonce: '0123456789abcdef' }), { os: 'linux', now: Date.UTC(2026, 11, 7, 12, 0) }).find((i) => i.id === 'L-AC-03');
  const cases = [
    ['deny = 20\ndeny =\n', { conf: '20', err: false }],
    ['deny 20\ndeny\n', { conf: '20', err: false }],
    ['deny = 20\ndeny = abc\n', { conf: '20', err: false }],
    ['deny = 4\ndeny = 20\n', { conf: '20', err: false }],
    ['deny =\n', { conf: null, err: true }],
    ['deny\n', { conf: null, err: true }],
    ['deny = 7\r\ndeny\r\n', { conf: '7', err: false }],
    ['deny abc\n', { conf: null, err: true }],
    ['unlock_time = 600\n', { conf: '', err: false }],
  ];
  for (const [conf, want] of cases) {
    const g = get(run(conf));
    assert.deepEqual({ conf: g.conf, err: g.err }, want, JSON.stringify(conf));
  }
  assert.notEqual(judge(run('deny = 20\ndeny =\n')).result, 'pass', '20 뒤의 빈 줄로 기본 3 통과가 되지 않는다');
  // PAM 줄이 다른 설정 파일을 가리킴(conf=) — 그 파일은 읽지 않는다: deny 가 PAM 줄에 없으면 못 읽음
  const c1 = run('deny = 3\n', { 'pamd/system-auth': 'auth required pam_faillock.so preauth conf=/etc/other-faillock.conf\n' });
  assert.equal(get(c1).err, true); assert.equal(judge(c1).result, 'unread');
  const c2 = run('deny = 3\n', { 'pamd/system-auth': 'auth required pam_faillock.so preauth conf=/x deny=5\n' });
  assert.deepEqual([get(c2).pam, get(c2).err], ['5', false], 'PAM 줄에 deny 가 있으면 그것');
  // PAM 파일끼리 다르면 더 느슨한 쪽(큰 값 · 0 은 잠그지 않음)
  const c3 = run(null, { 'pamd/system-auth': 'auth required pam_faillock.so preauth deny=3\n', 'pamd/password-auth': 'auth required pam_faillock.so preauth deny=20\n' });
  assert.equal(get(c3).pam, '20'); assert.notEqual(judge(c3).result, 'pass');
  const c4 = run(null, { 'pamd/system-auth': 'auth required pam_faillock.so preauth deny=3\n', 'pamd/password-auth': 'auth required pam_faillock.so preauth deny=0\n' });
  assert.equal(get(c4).pam, '0');
});

/* ═════════ R3-6 · R3-7 ═════════ */
test('R3-6 범위 알림을 보내지 않았으면(빈 등록부) presence skipped · 주기는 그 슬롯을 기억하지 않는다', async () => {
  RUN._resetRunnerForTest();
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [] }), getSnapshot: () => ({ vcenters: [], hosts: [], vms: [] }) }));
  const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
  assert.deepEqual({ ok: r.ok, reason: r.reason, presence: r.presence }, { ok: false, reason: 'no-targets', presence: 'skipped' });
  // 등록부가 있으면 sent
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [{ id: 'vcP6', host: 'x', collectMode: 'site' }] }), getSnapshot: () => ({ vcenters: [], hosts: [], vms: [] }) }));
  const r2 = await RUN.startRun({ trigger: 'manual', actor: 't' });
  assert.equal(r2.presence, 'sent');
});

test('R3-7 같은 밀리초의 실패 뒤 성공 — up 이 true(끝난 순서로 본다)', async () => {
  CLI._resetOssecClientForTest();
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg3r-nosvc-'));
  const real = Date.now; const fixed = real();
  Date.now = () => fixed;
  try {
    await CLI.ossecCall('health', {}, { configDir: empty }).catch(() => {});
    assert.equal(CLI.serviceStatus().up, false);
    await CLI.ossecCall('health');
    assert.equal(CLI.serviceStatus().up, true, '같은 밀리초여도 마지막이 성공이면 up');
    await CLI.ossecCall('health', {}, { configDir: empty }).catch(() => {});
    assert.equal(CLI.serviceStatus().up, false, '같은 밀리초여도 마지막이 실패면 down');
  } finally { Date.now = real; }
});

/* ═════════ R3-9 — 살아남은 변이를 잡는 시험 ═════════ */
test('RA1 · RA1b 자리를 기다리는 사이 회차 상한이 지나면 시작하지 않고 그 vCenter 를 다 못 돈 것으로 센다', { timeout: 30_000 }, async () => {
  await setConc(4);
  const tag = 'ra1-';
  // 같은 계정 · vCenter 둘 × 5대 · 계정 자리 4. 첫 대상(성공 · 문을 엶) 뒤 다른 vCenter 의 첫 대상 + 이 vCenter 의 셋이 자리를 쥐고, 넷째 일꾼은 자리를 기다린다(이미 시작함)
  const { VCS, SNAP } = fleet(tag, 2, 5);
  let calls = 0; let inflight = 0; const base = Date.now(); let late = false; let open; const gate4 = new Promise((r) => { open = r; });
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP,
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, { username: 'u', password: 'p' }])) }),
    async runGuestScript(c, m, cr, text) {
      calls += 1;
      if (calls > 1) { inflight += 1; if (inflight === 4) { late = true; open(); } await gate4; }   // 넷이 안에 있는 순간 상한이 지난다(사건 순서)
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    } }));
  const r = await withTimeout(manualRun({ now: () => base + (late ? RUN.RUN_MAX_MS + 60_000 : 0) }), 20_000, 'RA1');
  assert.equal(calls, 5, `첫 대상 + 자리를 쥔 넷 — 자리를 기다리던 일꾼은 상한을 보고 시작하지 않는다(${calls})`);
  assert.match(String((await runRow(r.runId))?.note || ''), /회차 상한\(6시간\)에 걸려 vCenter 2곳/, '자리를 기다리다 시작하지 못한 대상의 vCenter 도 다 못 돈 것으로 센다(다음 회차 앞으로)');
});

test('RA2 · RA18 게스트 계정 설정 다시 읽기 — vCenter 를 시작할 때 · 60초가 지나면(거부가 없어도)', { timeout: 30_000 }, async () => {
  await setConc(1);
  // RA2: vCenter 5곳(병렬 4) — 다섯째가 시작하기 전에 설정이 바뀌면 다섯째는 새 암호로
  {
    const tag = 'ra2-';
    const { VCS, SNAP } = fleet(tag, 5, 1);
    let pw = 'old'; const used = [];
    const base = Date.now();
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP,
      loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, { username: 'u', password: pw }])) }),
      async runGuestScript(c, m, cr, text) { used.push(`${c.vc.id}:${cr.password}`); pw = 'new'; await sleep(20); return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; } }));
    await manualRun({ now: () => base });   // 시계를 멈춰 60초 다시 읽기를 빼고 본다
    assert.ok(used.some((u) => u === `${tag}v5:new`), `다섯째 vCenter 는 시작 때 다시 읽어 새 암호: ${used.join(' ')}`);
  }
  // RA18: vCenter 하나 · 대상 셋 · 거부 없음 — 대상마다 61초가 지나면 둘째 대상은 새 암호
  {
    const tag = 'ra18-';
    const { VCS, SNAP } = fleet(tag, 1, 3);
    let pw = 'old'; const used = []; let clock = Date.now();
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP,
      loadGpuGuestSettings: () => ({ vcenters: { [VCS[0].id]: { username: 'u', password: pw } } }),
      async runGuestScript(c, m, cr, text) { used.push(cr.password); pw = 'new'; clock += 61_000; return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; } }));
    await manualRun({ now: () => clock });
    assert.deepEqual(used, ['old', 'new', 'new'], '60초마다 다시 읽는다(거부를 기다리지 않는다)');
  }
  await setConc(4);
});

test('RA3 서비스가 답한 오류(시각 폭 — unauthorized · answered)는 회차를 멈추지 않는다 — 그 대상만 받지 않음', { timeout: 30_000 }, async () => {
  await setConc(1);
  const tag = 'ra3-';
  const { VCS, SNAP } = fleet(tag, 1, 4);
  let calls = 0; const real = Date.now;
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { [VCS[0].id]: { username: 'u', password: 'p' } } }),
    async runGuestScript(c, m, cr, text) {
      calls += 1;
      // 둘째 대상의 결과를 넣는 호출만 시각 폭 밖으로(보안 서비스가 봉인을 풀고 unauthorized 로 답한다) — 실행기가 결과를 넣는 호출은 이 다음 동기 구간에서 나간다
      if (calls === 2) { Date.now = () => real() + 20 * 60_000; setImmediate(() => { Date.now = real; }); }
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    } }));
  const r = await manualRun();
  Date.now = real;
  const row = await runRow(r.runId);
  assert.equal(calls, 4, '멈추지 않고 넷 다 돈다');
  assert.equal(row?.done, 3, '시각 폭 밖의 하나만 받지 않았다');
  assert.match(String(row?.note || ''), /보안 서비스가 받지 않은 결과 1건/);
  await setConc(4);
});

test('RA4 주기 확인 — 서비스가 답한 오류는 응답 없음 경고를 남기지 않는다', async () => {
  RUN._resetRunnerForTest();
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  const real = Date.now;
  try {
    Date.now = () => real() + 20 * 60_000;
    const p = RUN.ossecTick(real());
    Date.now = real;
    assert.equal(await p, null);
  } finally { Date.now = real; console.warn = ow; }
  assert.equal(warns.filter((w) => w.includes('응답 없음')).length, 0, warns.join(' | '));
});

test('RA9 범위 알림이 실패하면 주기 슬롯을 기억하지 않는다(다음 확인에서 다시 보낸다)', async () => {
  RUN._resetRunnerForTest();
  let snaps = 0;
  // 위임 vCenter 하나 · 그 id 는 보안 서비스가 받지 않는 꼴(제어 문자) — 범위 알림이 거부된다
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [{ id: 'bad\u0001vc', host: 'x', collectMode: 'site' }] }), getSnapshot: () => { snaps += 1; return { vcenters: [], hosts: [], vms: [] }; } }));
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  const kst = new Date(Date.now() + 9 * 3_600_000);
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: cfg.rev, enabled: true, schedule: { weekday: kst.getUTCDay(), hour: Math.max(0, kst.getUTCHours() - 1) }, concurrency: 4, targetTimeoutSec: 60 } });
  const nextWeek = Date.now() + 7 * 86_400_000;
  try {
    const r = await quietly(() => RUN.startRun({ trigger: 'manual', actor: 't' }));
    assert.equal(r.presence, 'failed', `범위 알림이 실패한다: ${r.presence}`);
    snaps = 0; await quietly(() => RUN.ossecTick(nextWeek)); const first = snaps;
    snaps = 0; await quietly(() => RUN.ossecTick(nextWeek + 5 * 60_000)); const second = snaps;
    assert.deepEqual([first, second], [2, 2], '실패한 슬롯은 기억하지 않아 다음 확인에서 다시 보낸다');
  } finally {
    const c2 = await CLI.ossecCall('config', { op: 'get' });
    await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: c2.rev, enabled: false, schedule: c2.schedule, concurrency: 4, targetTimeoutSec: 60 } });
    RUN._resetRunnerForTest();
  }
});

test('N4 · N5 · N6 읽기가 던지면 — 등록부 · 계정 설정 확인은 못 읽음으로(시작 안 함) · 회차 도중 등록부 읽기가 던지면 그 vCenter 에 로그인하지 않는다', async () => {
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => { throw new Error('EIO'); }, getSnapshot: () => ({ vcenters: [], hosts: [], vms: [] }) }));
  assert.equal((await RUN.startRun({ trigger: 'manual', actor: 't' })).reason, 'registry-unreadable');
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [] }), gpuGuestSettingsLoadError: () => { throw new Error('EIO'); }, getSnapshot: () => ({ vcenters: [], hosts: [], vms: [] }) }));
  assert.equal((await RUN.startRun({ trigger: 'manual', actor: 't' })).reason, 'creds-unreadable');
  const tag = 'n6-';
  const { VCS, SNAP } = fleet(tag, 1, 2);
  let n = 0; const logins = [];
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => { n += 1; if (n >= 3) throw new Error('EIO'); return { vcenters: VCS }; }, getSnapshot: () => SNAP,
    loadGpuGuestSettings: () => ({ vcenters: { [VCS[0].id]: { username: 'u', password: 'p' } } }),
    VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { logins.push(this.vc.id); } async logout() {} },
    async runGuestScript() { throw new Error('부르면 안 된다'); } }));
  const r = await manualRun();
  assert.equal(r.ok, true);
  assert.deepEqual(logins, [], '회차 도중 등록부를 못 읽으면 로그인하지 않는다');
  assert.match(String((await runRow(r.runId))?.note || ''), /건너뛴 vCenter 1곳/);
});

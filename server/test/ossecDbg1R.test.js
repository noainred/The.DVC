/**
 * v3.78 OS 보안 점검 — 점검(dbg1) R 그룹 결함 수정 회귀(실행기 · 스크립트 · 게스트 실행 · 라우트 · 통신 상한 · 설치 안내).
 *
 *  R1  Windows 스크립트의 도우미 함수 이름이 PowerShell 기본 별칭(rv = Remove-Variable 등)에 가려지지 않는다.
 *  R2  게스트 출력 파일 자리를 다른 계정이 먼저 차지하면 스크립트를 돌리지 않고 그 파일을 읽지 않는다(실제 sh · dash · bash --posix).
 *  R3  회차 도중 등록부가 바뀌면(점검중 · 끔 · 위임 · 암호 · 못 읽음) 그 vCenter 를 시작할 때 다시 읽는다.
 *  R4  라우트는 대상 id · vCenter id 를 자르지 않고 보안 서비스와 같은 규칙으로 본다(한글 vCenter id).
 *  R5  설정 요청 크기는 봉인 뒤 1MB 에서 계산한 평문 바이트 상한으로 · 통신 상한 초과는 500 이 아니라 400.
 *  R6  게스트 계정 설정을 못 읽으면 회차를 시작하지 않는다 · 도중에 못 읽게 되면 '계정 없음' 을 넣지 않는다.
 *  R7  짝 없는 대리 문자가 든 vCenter id 가 후보 만들기 전체를 던지지 않는다.
 *  R8  /etc/shadow 의 빈 줄을 빈 암호 계정으로 세지 않는다(실제 sh).
 *  R9  faillock.conf 의 'deny = 10 # 설명' 은 10 · 수가 아닌 값은 기본값 3 이 아니라 못 읽음(실제 sh).
 *  R10 회차 본체가 끝난 직후 길이 바뀌어도 끝 기록을 시작한 서비스에 남긴다.
 *  R11 vCLS 시스템 VM 은 후보에서 빼고 따로 센다(로그온 0번).
 *  R12 첫 성공 뒤 계정 거부가 시작되면 계정 문을 다시 닫는다(한 회차의 거부 상한).
 *  R13 등록부를 못 읽으면 회차를 시작하지 않는다(주기 슬롯을 소진하지 않음).
 *  R14 30분 식힘이 재시작(메모리 비움) 뒤에도 디스크의 계정 단위 정지 기록으로 이어진다.
 *  R15 설치 안내 명령은 install.sh vp_check_prefix 가 거부할 설치 경로면 만들지 않는다(셸 함수와 대조).
 *  R16 514/tcp 를 rsyslogd · syslog-ng 가 듣고 있으면 r-서비스로 세지 않는다(실제 sh · 가짜 ss).
 */
import './_isolateConfig.js';
import { pamTmpBase } from './_pamTmp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.AUTH_ENABLED = 'true';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const RPC = await import('../src/ossec/rpc.js');
const SCR = await import('../src/ossec/script.js');
const PAR = await import('../src/ossec/parse.js');
const JDG = await import('../src/ossec/judge.js');
const OCFG = await import('../src/ossec/config.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const { FAILURE_TEXT } = await import('../src/ossec/service/handlers.js');
const GOPS = await import('../src/gpu/guestops.js');
const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const { store } = await import('../src/store.js');

const PIN_CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(PIN_CHILD);
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitIdle = async () => { for (let i = 0; i < 4000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 1000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const linuxVm = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1];
const q = (view, params, detail = true) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail, params });
const rowsNamed = async (prefix) => (await q('targets', { limit: 2000 })).rows.filter((r) => String(r.name).startsWith(prefix));
const lastRunRow = async (id) => (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs.find((r) => r.id === id);
const baseDeps = (o = {}) => ({ isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {} }, ...o });

/* ── 라우트 하네스(실제 api 라우터) ─────────────────────────────────────────────────── */
const express = (await import('express')).default;
const { api: router } = await import('../src/routes/api.js');
const USERS = { own: { username: 'own', role: 'admin', scope: null } };
const app = express(); app.use(express.json({ limit: '10mb' }));
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', router);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(async () => { hs.close(); RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });
const call = async (u, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${hs.address().port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { j = null; }
  return { s: r.status, j, txt };
};

/* ── 셸 스크립트 하네스 — 대상 파일 경로 · PATH 를 시험 폴더로 바꾼 사본을 실제 sh 로 돌린다 ───────────── */
const NONCE = '0123456789abcdef';
function runLinux({ files = {}, bin = {}, replace = {} } = {}) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg1r-'));
  let s = SCR.buildLinuxScript({ nonce: NONCE });
  if (process.getuid?.() === 0) s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
  const fb = path.join(d, 'bin'); fs.mkdirSync(fb);
  for (const [name, body] of Object.entries(bin)) fs.writeFileSync(path.join(fb, name), body, { mode: 0o755 });
  s = s.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH', `PATH=${fb}:/usr/sbin:/usr/bin:/sbin:/bin:$PATH`);
  for (const [from, rel] of Object.entries(replace)) s = s.split(from).join(path.join(d, rel));
  for (const [rel, body] of Object.entries(files)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  const f = path.join(d, 's.sh'); fs.writeFileSync(f, s);
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  return r.stdout;
}

/* ═════════ R13 (먼저 — 이 DB 에 주기 회차가 아직 없을 때) ═════════ */
test('R13 등록부를 못 읽으면 회차를 시작하지 않는다 — 주기 슬롯을 소진하지 않고 로그는 한 번', async () => {
  let regErr = true;
  const VCS = [{ id: 'vcT', host: 't' }];
  const SNAP = { vcenters: [{ id: 'vcT', status: 'ok' }], hosts: [], vms: [linuxVm('vcT', 'r13-vm-1')] };
  RUN._setRunnerDepsForTest(baseDeps({
    loadVcenterConfig: () => (regErr ? { vcenters: [], readError: true } : { vcenters: VCS }), getSnapshot: () => SNAP,
    loadGpuGuestSettings: () => ({ vcenters: { vcT: { username: 'root', password: 'x' } } }),
    async runGuestScript(c, m, cr, text) { return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; },
  }));
  RUN._resetRunnerForTest();
  const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
  assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: false, reason: 'registry-unreadable' });
  assert.equal(RUN.runnerStatus().running, null, '가드를 남기지 않는다');
  // 주기 — 켠 뒤의 슬롯이 와도 시작하지 않고(슬롯 미소진) 경고는 한 번
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  const kst = new Date(Date.now() + 9 * 3_600_000);
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: cfg.rev, enabled: true, schedule: { weekday: kst.getUTCDay(), hour: Math.max(0, kst.getUTCHours() - 1) }, concurrency: 2, targetTimeoutSec: 60 } });
  const nextWeek = Date.now() + 7 * 86_400_000;
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  try {
    assert.equal(await RUN.ossecTick(nextWeek), null);
    assert.equal(await RUN.ossecTick(nextWeek), null);
  } finally { console.warn = ow; }
  assert.equal(warns.filter((w) => w.includes('등록부를 읽지 못했습니다')).length, 1, '같은 사유는 한 번만 알린다');
  assert.equal((await CLI.ossecCall('run', { phase: 'last-schedule', id: 'tick' }))?.started ?? null, null, '주기 회차가 기록되지 않았다(슬롯 미소진)');
  // 읽히면 같은 슬롯에서 돈다
  regErr = false;
  const id = await RUN.ossecTick(nextWeek);
  assert.ok(id, '등록부가 읽히면 그 슬롯에서 회차가 시작된다');
  await waitIdle();
  // 다른 시험에 주기 설정이 남지 않게 끈다
  const cfg2 = await CLI.ossecCall('config', { op: 'get' });
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: cfg2.rev, enabled: false, schedule: cfg2.schedule, concurrency: 4, targetTimeoutSec: 60 } });
});

/* ═════════ R1 ═════════ */
// Windows PowerShell 5.1 + PowerShell 7 의 Get-Alias 기본 목록(메인이 준 표)
const PS_ALIASES = 'ac asnp cat cd chdir clc clear clhy cli clp cls clv cnsn compare copy cp cpi cpp curl cvpa dbp del diff dir dnsn ebp echo epal epcsv epsn erase etsn exsn fc fhx fl foreach ft fw gal gbp gc gcb gci gcm gcs gdr ghy gi gin gjb gl gm gmo gp gps gpv group gsn gsnp gsv gtz gu gv gwmi h history icm iex ihy ii ipal ipcsv ipmo ipsn irm ise iwmi iwr kill lp ls man md measure mi mount move mp mv nal ndr ni nmo npssc nsn nv ogv oh popd ps pushd pwd r rbp rcjb rcsn rd rdr ren ri rjb rm rmdir rmo rni rnp rp rsn rsnp rujb rv rvpa rwmi sajb sal saps sasv sbp sc scb select set shcm si sl sleep sls sort sp spjb spps spsv start stz sujb sv swmi tee trcm type wget where wjb write'.split(' ');
test('R1 Windows 스크립트 — 도우미 함수는 모두 Ossec 접두 · 기본 별칭과 겹치지 않음 · 옛 이름 호출 없음', () => {
  const ps1 = SCR.buildWindowsScript({ nonce: NONCE }).ps1;
  const fns = [...ps1.matchAll(/^\s*function\s+([A-Za-z0-9_-]+)/gim)].map((m) => m[1]);
  assert.ok(fns.length >= 7, `함수 ${fns.join(',')}`);
  const alias = new Set(PS_ALIASES.map((a) => a.toLowerCase()));
  assert.equal(alias.has('rv'), true, '표에 rv(Remove-Variable)가 있다');
  for (const f of fns) {
    assert.match(f, /^Ossec[A-Z]/, `함수 이름 ${f} 은 Ossec 접두`);
    assert.equal(alias.has(f.toLowerCase()), false, `함수 ${f} 가 기본 별칭과 겹친다`);
  }
  // 옛 이름으로 부르는 줄이 없다(명령 자리 — 줄 머리 · { ( ; 뒤의 이름 + 인자)
  for (const old of ['O', 'V', 'E', 'NA', 'Q', 'RV', 'EP']) {
    const re = new RegExp(`(^|[\\s{(;])${old}\\s+['($]`, 'm');
    assert.doesNotMatch(ps1, re, `옛 이름 ${old} 호출이 남았다`);
  }
  assert.doesNotMatch(ps1, /\bRV '/);
  // 정의된 함수만 부른다 — 각 함수가 실제로 쓰인다(이름을 바꾸다 호출부를 빠뜨리지 않게)
  for (const f of fns) assert.ok(ps1.split(f).length - 1 >= 2, `${f} 가 정의만 되고 쓰이지 않는다`);
});

/* ═════════ R2 — 게스트 실행(실제 sh 로 -c 줄을 돌리는 가짜 SOAP) ═════════ */
const unxml = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function guestHarness({ plant = false } = {}) {
  const log = { starts: [], downloads: [], deletes: [] };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const p = u.searchParams.get('p') || '';
    if (!p.startsWith('/tmp/portal-')) { res.writeHead(403); return res.end(); }
    if (req.method === 'PUT') { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => { fs.writeFileSync(p, Buffer.concat(chunks), { mode: 0o600 }); res.writeHead(200); res.end(); }); return; }
    if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(fs.readFileSync(p));
  });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const base = `http://127.0.0.1:${port}`;
  let status = null;
  const c = {
    vc: { host: `127.0.0.1:${port}` }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => {
      if (xml.includes('<InitiateFileTransferToGuest')) return `<returnval>${base}/up?p=${encodeURIComponent(unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]))}</returnval>`;
      // 후속 F-A: 이 하네스는 MakeDirectoryInGuest 를 모르는 도구 흉내 — 실행 줄 mkdir 로 내려가는 길(이 시험이 처음부터 본 길)을 본다. 먼저 만드는 길은 ossecDbg2R
      if (xml.includes('<MakeDirectoryInGuest')) throw Object.assign(new Error('SOAP 500: Method not found'), { fault: 'MethodNotFound' });
      if (xml.includes('<StartProgramInGuest')) {
        const prog = unxml(/<programPath>([^<]*)</.exec(xml)[1]); const args = unxml(/<arguments>([^<]*)</.exec(xml)[1]);
        const inner = /^-c "([\s\S]*)"$/.exec(args)[1];
        log.starts.push({ prog, args, inner });
        if (plant) { const dir = /mkdir -m 700 (\/tmp\/portal-out-[0-9a-f]+) /.exec(inner)[1]; fs.writeFileSync(dir, 'OSSEC1 H planted-by-other-account\n'); log.planted = dir; }
        status = spawnSync(prog, ['-c', inner], { encoding: 'utf8', timeout: 30_000 }).status;
        return '<returnval>4242</returnval>';
      }
      if (xml.includes('<ListProcessesInGuest')) return `<returnval><endTime>x</endTime><exitCode>${status}</exitCode></returnval>`;
      if (xml.includes('<InitiateFileTransferFromGuest')) {
        const p = unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]); log.downloads.push(p);
        const size = fs.existsSync(p) ? fs.statSync(p).size : 0;
        return `<returnval><url>${base}/down?p=${encodeURIComponent(p)}</url><size>${size}</size></returnval>`;
      }
      if (xml.includes('<DeleteFileInGuest')) { const p = unxml(/<filePath>([^<]*)</.exec(xml)[1]); log.deletes.push(p); if (p.startsWith('/tmp/portal-')) fs.rmSync(p, { force: true }); return ''; }
      if (xml.includes('<DeleteDirectoryInGuest')) { const p = unxml(/<directoryPath>([^<]*)</.exec(xml)[1]); log.deletes.push(p); log.dirDeletes = (log.dirDeletes || []).concat({ p, recursive: /<recursive>true<\/recursive>/.test(xml) }); if (/^\/tmp\/portal-out-[0-9a-f]+$/.test(p)) fs.rmSync(p, { recursive: true, force: true }); return ''; }
      return '';
    },
  };
  return { c, log, close: () => srv.close() };
}

test('R2 게스트 출력 파일 — 이름은 스크립트와 무관한 무작위 · 미리 있으면 스크립트를 돌리지 않고 그 파일을 읽지 않는다', { skip: process.platform !== 'linux' }, async () => {
  assert.equal(GOPS.OUT_BLOCKED_EXIT, 113);
  const marker = `/tmp/portal-r2-ran-${crypto.randomBytes(6).toString('hex')}`;
  const script = `echo ran\necho oops >&2\ntouch ${marker}\n`;
  // 정상 — 출력이 들어가고 이름이 갈린다
  {
    const h = await guestHarness();
    try {
      const r = await GOPS.runGuestScript(h.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 5000, blockedAsResult: true });
      assert.equal(r.exitCode, 0); assert.equal(r.ok, true); assert.equal(r.stdout, 'ran'); assert.equal(r.stderr, 'oops');
      assert.ok(!r.outputBlocked);
      const st = h.log.starts[0];
      const sId = /portal-acct-([^ ]+)\.sh/.exec(st.inner)[1];
      const oId = /\/tmp\/portal-out-([0-9a-f]+)\/cmd\.out/.exec(st.inner)?.[1];
      assert.ok(oId && oId.length >= 24, `출력 파일 이름의 무작위 값: ${st.inner}`);
      assert.equal(sId.includes(oId) || oId.includes(sId.split('-').pop()), false, '출력 파일 이름이 스크립트 이름에서 나오지 않는다');
      assert.equal(fs.existsSync(marker), true); fs.rmSync(marker, { force: true });
      // 같은 -c 줄을 bash --posix 로도 — 정상 0 · 미리 있으면 113
      const bash = spawnSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).status === 0;
      if (bash) {
        const tmpOut = `/tmp/portal-out-${crypto.randomBytes(12).toString('hex')}`;
        const sc = `/tmp/portal-acct-r2b-${crypto.randomBytes(4).toString('hex')}.sh`; fs.writeFileSync(sc, 'echo b\n');
        const line = st.inner.split(/\/tmp\/portal-out-[0-9a-f]+/).join(tmpOut).split(/\/tmp\/portal-acct-[^ ]+\.sh/).join(sc);
        assert.equal(spawnSync('bash', ['--posix', '-c', line]).status, 0, 'bash --posix 정상');
        assert.equal(fs.readFileSync(`${tmpOut}/cmd.out`, 'utf8'), 'b\n');
        fs.rmSync(tmpOut, { recursive: true });
        fs.writeFileSync(tmpOut, 'planted');
        assert.equal(spawnSync('bash', ['--posix', '-c', line]).status, GOPS.OUT_BLOCKED_EXIT, 'bash --posix 미리 있음 → 113');
        assert.equal(fs.readFileSync(tmpOut, 'utf8'), 'planted', '스크립트가 돌지 않았다');
        for (const f of [tmpOut, sc]) fs.rmSync(f, { force: true });
      }
    } finally { h.close(); }
  }
  // 다른 계정이 출력 파일을 먼저 만들어 둠(이름을 알아냈다고 가정한 최악) — 113 · 스크립트 안 돎 · 심은 내용을 읽지 않음 · 남의 파일을 지우지 않음
  {
    const h = await guestHarness({ plant: true });
    try {
      const r = await GOPS.runGuestScript(h.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 5000, blockedAsResult: true });
      assert.equal(r.exitCode, GOPS.OUT_BLOCKED_EXIT, `끝 코드 ${r.exitCode}`);
      assert.equal(r.outputBlocked, true); assert.equal(r.ok, false);
      assert.equal(r.stdout, ''); assert.equal(r.stderr, '');
      assert.doesNotMatch(JSON.stringify(r), /planted/, '심은 내용을 결과로 쓰지 않는다');
      assert.deepEqual(h.log.downloads, [], '출력 · 오류 파일을 내려받지 않는다');
      assert.equal(fs.existsSync(marker), false, '스크립트가 돌지 않았다');
      assert.equal(h.log.deletes.includes(h.log.planted), false, '남이 만든 파일을 지우지 않는다');
      assert.equal(fs.existsSync(h.log.planted), true);
    } finally { h.close(); fs.rmSync(h.log.planted, { force: true }); fs.rmSync(marker, { force: true }); }
  }
});

test('R2 실행기 — outputBlocked 면 출력을 넣지 않고 실패 코드 out-blocked', async () => {
  const VCS = [{ id: 'vcB2', host: 'b' }];
  const SNAP = { vcenters: [{ id: 'vcB2', status: 'ok' }], hosts: [], vms: [linuxVm('vcB2', 'r2run-vm-1')] };
  RUN._setRunnerDepsForTest(baseDeps({
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { vcB2: { username: 'root', password: 'x' } } }),
    async runGuestScript(c, m, cr, text) { return { ok: false, exitCode: 113, ended: true, stdout: okOut(nonceOf(text)), stderr: '', outputBlocked: true }; },
  }));
  const r = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r.done; await waitIdle();
  const [row] = await rowsNamed('r2run-');
  assert.ok(row);
  assert.notEqual(row.state, 'ok', '심은(또는 남은) 출력을 판정하지 않는다');
  assert.equal(row.reason, FAILURE_TEXT['out-blocked'] || FAILURE_TEXT.error);
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'ossec', 'runner.js'), 'utf8');
  assert.match(src, /if \(r\?\.outputBlocked\) \{ await ingest\(run, t, \{ failure: \{ code: 'out-blocked' \} \}\); return; \}/);
});

/* ═════════ R3 ═════════ */
test('R3 회차 도중 등록부가 바뀌면 vCenter 를 시작할 때 다시 읽는다 — 점검중 · 끔 · 위임 · 못 읽음은 로그인 없음 · 암호는 새 값', async () => {
  const ids = ['vc1', 'vc2', 'vc3', 'vc4', 'vc5'];
  const cases = [{ maintenance: true }, { enabled: false }, { collectMode: 'site' }, { readError: true }, { password: 'NEW-after-rotation' }];
  for (const [k, flag] of cases.entries()) {
    const REG = ids.map((id) => ({ id, host: id, username: 'u', password: 'p' }));
    let regErr = false;
    const pre = `r3-${k}-`;
    const vms = ids.flatMap((vc) => [0, 1].map((i) => linuxVm(vc, `${pre}${vc}-vm-${i}`)));
    const SNAP = { vcenters: ids.map((id) => ({ id, status: 'ok' })), hosts: [], vms };
    const GSET = { vcenters: Object.fromEntries(ids.map((id) => [id, { username: 'root', password: 'x' }])) };
    const logins = [];
    let changed = false;
    RUN._setRunnerDepsForTest(baseDeps({
      loadVcenterConfig: () => ({ vcenters: REG.map((v) => ({ ...v })), ...(regErr ? { readError: true } : {}) }),
      getSnapshot: () => SNAP, loadGpuGuestSettings: () => GSET,
      VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { logins.push({ id: this.vc.id, pw: this.vc.password }); } async logout() {} },
      async runGuestScript(c, m, cr, text) {
        if (c.vc.id === 'vc1' && !changed) { changed = true; if (flag.readError) regErr = true; else Object.assign(REG[4], flag); }
        await sleep(40);
        return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
      },
    }));
    const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
    assert.equal(r.ok, true, JSON.stringify(flag));
    await r.done; await waitIdle();
    const vc5 = logins.filter((l) => l.id === 'vc5');
    const rows5 = (await rowsNamed(`${pre}vc5-`));
    const run = await lastRunRow(r.runId);
    if (flag.password) {
      assert.deepEqual(vc5.map((l) => l.pw), ['NEW-after-rotation'], '바뀐 암호로 로그인한다(옛 암호로 붙지 않는다)');
      assert.equal(rows5.length, 2);
    } else {
      assert.equal(vc5.length, 0, `${JSON.stringify(flag)} — vc5 에 로그인하지 않는다`);
      assert.equal(rows5.length, 0, '그 vCenter 의 대상에는 결과를 넣지 않는다(지난 결과 유지)');
      assert.match(String(run?.note || ''), /회차 도중 설정이 바뀌어\(또는 등록부를 못 읽어\) 건너뛴 vCenter 1곳/, `노트: ${run?.note}`);
      assert.doesNotMatch(String(run?.note || ''), /회차 상한|뜻밖의 오류/, '상한 · 뜻밖의 오류 문구와 섞지 않는다');
    }
    if (flag.readError) {
      // 회차 도중 등록부를 못 읽게 된 vCenter 는 vc1~vc4 중 아직 시작하지 않은 곳도 없다(동시 4) — vc5 만
      assert.equal(logins.length, 4);
    }
  }
});

/* ═════════ R4 ═════════ */
const KVC = '가'.repeat(127) + '나';   // 한글 128자 vCenter id(등록부 규칙 상한)
test('R4 라우트 — 한글 vCenter id 의 대상 상세 200 · 고른 대상 점검 202 · vCenter 거르기', async () => {
  assert.equal(OCFG.VC_ID_RE.test(KVC), true);
  const vms = [0, 1].map((i) => linuxVm(KVC, `r4-kvm-${i}`));
  store.snapshot = { ...store.get(), vcenters: [{ id: KVC, name: 'KR-LONG' }, { id: 'vcR4', name: 'OTHER' }], vms: [...vms, linuxVm('vcR4', 'r4-other-0')], hosts: [] };
  RUN._setRunnerDepsForTest({ isMockMode: () => true, getSnapshot: () => store.get(), loadVcenterConfig: () => ({ vcenters: [] }) });
  const cand = RUN.buildCandidates().candidates.filter((c) => c.vcenterId === KVC);
  assert.equal(cand.length, 2);
  const tid = cand[0].id;
  assert.ok(tid.length > 1000 && OCFG.TARGET_ID_RE.test(tid), `id 길이 ${tid.length}`);
  const run = await call('own', 'POST', '/tools/os-security/run', { targetIds: [tid] });
  assert.equal(run.s, 202, run.txt.slice(0, 200));
  assert.equal(run.j.planned, 1);
  await waitIdle();
  const det = await call('own', 'GET', `/tools/os-security/target?id=${encodeURIComponent(tid)}`);
  assert.equal(det.s, 200, det.txt.slice(0, 200));
  const lst = await call('own', 'GET', `/tools/os-security/targets?vc=${encodeURIComponent(KVC)}&limit=500`);
  assert.equal(lst.s, 200);
  assert.ok(lst.j.rows.length >= 1 && lst.j.rows.every((x) => x.vcenterId === KVC), `거른 목록 ${lst.j.rows.length}`);
  // 형식이 아닌 id 는 400(잘라서 엉뚱한 대상을 찾지 않는다)
  assert.equal((await call('own', 'GET', `/tools/os-security/target?id=${encodeURIComponent('a b')}`)).s, 400);
  assert.equal((await call('own', 'GET', `/tools/os-security/targets?vc=${encodeURIComponent('a\nb')}`)).s, 400);
  assert.equal((await call('own', 'POST', '/tools/os-security/run', { targetIds: ['x'.repeat(1401)] })).s, 400);
});

/* ═════════ R5 ═════════ */
test('R5 크기 문지기 — 봉인 뒤 1MB 에서 계산한 평문 바이트 상한 · 786K~900K 글자와 한글은 400(500 아님)', async () => {
  const LIM = RPC.REQUEST_PLAIN_MAX_BYTES;
  assert.ok(LIM > 700_000 && LIM < 786_432, `상한 ${LIM}`);
  // 상한 크기의 args 를 callService 와 같은 봉투로 봉인해도 한 줄이 1MB 안이다(한글 3바이트 포함)
  for (const fill of ['a', '가']) {
    const args = { op: 'set', actor: 'x'.repeat(64), req: { op: 'exclude-add', targetId: 'x', reason: '' } };
    const base = Buffer.byteLength(JSON.stringify(args));
    args.req.reason = fill.repeat(Math.floor((LIM - base) / Buffer.byteLength(fill)));
    assert.ok(Buffer.byteLength(JSON.stringify(args)) <= LIM);
    const plain = JSON.stringify({ call: 'config', args, app: '9'.repeat(32), nonce: 'f'.repeat(32), ts: Date.now() });
    const line = `${JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody('tok', 'req', plain) })}\n`;
    assert.ok(Buffer.byteLength(line) <= RPC.REQUEST_MAX_BYTES, `${fill}: 봉인 뒤 ${Buffer.byteLength(line)}`);
  }
  const put = (reason) => call('own', 'PUT', '/tools/os-security/settings', { req: { op: 'exclude-add', targetId: 'vm|x|y', reason } });
  for (const [label, reason] of [['800K 글자', 'a'.repeat(800_000)], ['890K 글자', 'a'.repeat(890_000)], ['한글 300K', '가'.repeat(300_000)]]) {
    const r = await put(reason);
    assert.equal(r.s, 400, `${label}: ${r.s} ${r.txt.slice(0, 160)}`);
    assert.match(r.j.message, /설정 요청이 너무 큽니다/);
  }
  // 상한 바로 아래는 보안 서비스까지 간다(통신 상한에 걸리지 않음 — 500 · '너무 큽니다' 가 아니다)
  const near = await put('a'.repeat(LIM - 400));
  assert.notEqual(near.s, 500, near.txt.slice(0, 200));
  assert.doesNotMatch(String(near.j?.message || ''), /너무 큽니다/);
  // 통신 상한(요청)을 넘은 오류는 400
  const h = CLI.httpOf(Object.assign(new Error('x'), { code: 'too-large', request: true }));
  assert.equal(h.status, 400); assert.match(h.body.message, /요청이 너무 큽니다/);
  assert.equal(CLI.httpOf(Object.assign(new Error('x'), { code: 'too-large' })).status, 500, '응답이 큰 것은 요청 탓이 아니다');
  let err = null;
  try { await RPC.callService({ socketPath: '/nonexistent.sock', token: 't', call: 'config', args: { big: 'a'.repeat(RPC.REQUEST_MAX_BYTES) } }); } catch (e) { err = e; }
  assert.equal(err?.code, 'too-large'); assert.equal(err?.request, true);
});

/* ═════════ R6 ═════════ */
test('R6 게스트 계정 설정을 못 읽으면 — 회차 시작 안 함(수동 503) · 도중에 못 읽게 되면 계정 없음을 넣지 않음', async () => {
  const VCS = [{ id: 'vcG', host: 'g' }];
  const SNAP = { vcenters: [{ id: 'vcG', status: 'ok' }], hosts: [], vms: [0, 1, 2].map((i) => linuxVm('vcG', `r6-vm-${i}`)) };
  // 실제 설정 파일을 못 읽게(폴더로 — EISDIR 읽기 오류) — 실제 loadGpuGuestSettings · gpuGuestSettingsLoadError
  const FILE = path.join(config.configDir, 'gpu-guest.json');
  fs.rmSync(FILE, { recursive: true, force: true }); fs.mkdirSync(FILE);
  try {
    RUN._setRunnerDepsForTest({ isMockMode: () => false, resolveVmCreds, loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP,
      VimSoapClient: class { async login() {} async logout() {} }, async runGuestScript() { throw new Error('부르면 안 된다'); } });
    const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
    assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: false, reason: 'creds-unreadable' });
    const rr = await call('own', 'POST', '/tools/os-security/run', {});
    assert.equal(rr.s, 503); assert.equal(rr.j.error, 'creds-unreadable'); assert.match(rr.j.message, /게스트 계정 설정/);
  } finally { fs.rmSync(FILE, { recursive: true, force: true }); }
  assert.equal((await rowsNamed('r6-')).length, 0, '못 읽는 동안 결과가 들어가지 않았다');
  // 시작 확인 뒤(회차 도중) 못 읽게 됨 — 빈 설정을 '게스트 계정 없음' 으로 넣지 않는다
  let n = 0;
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({}),
    gpuGuestSettingsLoadError: () => { n += 1; return n === 1 ? null : { readError: true, reason: 'x' }; },
    async runGuestScript() { throw new Error('부르면 안 된다'); } }));
  const r2 = await RUN.startRun({ trigger: 'manual', actor: 't' });
  assert.equal(r2.ok, true); await r2.done; await waitIdle();
  assert.equal((await rowsNamed('r6-')).length, 0, "'게스트 계정 없음' 결과를 넣지 않는다");
  assert.match(String((await lastRunRow(r2.runId))?.note || ''), /게스트 계정 설정을 읽지 못해 결과를 넣지 않은 대상 3개/);
  // 대조 — 정말 계정이 없으면(설정을 읽었고 비어 있음) 예전처럼 '게스트 계정 없음'
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({}), async runGuestScript() { throw new Error('x'); } }));
  const r3 = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r3.done; await waitIdle();
  const rows = await rowsNamed('r6-');
  assert.equal(rows.length, 3); assert.ok(rows.every((x) => x.reason === FAILURE_TEXT['no-creds']));
});

/* ═════════ R7 ═════════ */
test('R7 짝 없는 대리 문자 vCenter id — 던지지 않고 %uXXXX · 정상 vCenter 의 대상이 함께 사라지지 않는다', () => {
  assert.equal(RUN.idPart('a\uD800b'), 'a%uD800b');
  assert.equal(RUN.idPart('\uDFFF'), '%uDFFF');
  assert.equal(RUN.idPart('😀'), encodeURIComponent('😀'), '온전한 대리 쌍은 예전처럼');
  assert.notEqual(RUN.idPart('\uD800'), RUN.idPart('%uD800'), '글자 %uD800 과 겹치지 않는다');
  const bad = 'vc\uD800x';
  const snap = { vms: [linuxVm(bad, 'r7-bad-0'), linuxVm('vcOk', 'r7-ok-0')] };
  const { candidates } = RUN.buildCandidates(snap, [{ id: bad, host: 'b' }, { id: 'vcOk', host: 'o' }]);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every((c) => OCFG.TARGET_ID_RE.test(c.id)), candidates.map((c) => c.id).join(' '));
});

/* ═════════ R8 · R9 · R16 — 실제 sh ═════════ */
test('R8 /etc/shadow 의 빈 줄은 빈 암호 계정이 아니다', { skip: process.platform !== 'linux' }, () => {
  const out = runLinux({ replace: { '/etc/shadow': 'shadow' }, files: { shadow: 'root:$6$abc:19000:0:99999:7:::\n\n\nsvc:!!:19000::::::\n' } });
  assert.match(out, /^OSSEC1 V L-AC-01 count 0$/m, out.slice(0, 400));
  const out2 = runLinux({ replace: { '/etc/shadow': 'shadow' }, files: { shadow: 'root:$6$abc:19000::::::\n\nbob::19000::::::\n' } });
  assert.match(out2, /^OSSEC1 V L-AC-01 count 1$/m);
  assert.match(out2, /^OSSEC1 V L-AC-01 names bob ?$/m);
});

test("R9 faillock.conf — 'deny = 10 # 설명' 은 10 · 수가 아닌 값은 못 읽음(기본값 3 아님) · PAM 줄의 deny 가 있으면 그것", { skip: process.platform !== 'linux' }, () => {
  const pam = (line) => ({ 'pamd/system-auth': `auth required pam_faillock.so preauth${line}\n` });
  const run = (conf, pamLine = '') => runLinux({ replace: { '/etc/pam.d': 'pamd', '/etc/security/faillock.conf': 'faillock.conf' }, files: { ...pam(pamLine), 'faillock.conf': conf } });
  const judge = (out) => JDG.judgeTarget(PAR.parseOutput(out, { os: 'linux', nonce: NONCE }), { os: 'linux', now: Date.UTC(2026, 11, 4, 12, 30) }).find((i) => i.id === 'L-AC-03');
  const a = run('# deny = 3\ndeny = 10 # 설명\n');
  assert.match(a, /^OSSEC1 V L-AC-03 conf_deny 10$/m, a.slice(0, 600));
  assert.match(judge(a).observed || '', /10/);
  const b = run('deny = abc\n');
  assert.match(b, /^OSSEC1 E L-AC-03 fail$/m);
  assert.doesNotMatch(b, /conf_deny/);
  assert.equal(judge(b).result, 'unread', '수가 아닌 값을 기본값 3 으로 통과시키지 않는다');
  const c = run('deny = 4\n');
  assert.match(c, /^OSSEC1 V L-AC-03 conf_deny 4$/m);
  const d = run('deny = abc\n', ' deny=5');
  assert.match(d, /^OSSEC1 V L-AC-03 pam_deny 5$/m);
  assert.doesNotMatch(d, /E L-AC-03/, 'PAM 줄이 정하면 파일 값은 보지 않는다');
});

test('R16 514/tcp — rsyslogd · syslog-ng 가 들으면 r-서비스로 세지 않는다 · 프로세스 이름을 못 읽으면 예전처럼', { skip: process.platform !== 'linux' }, () => {
  // 가짜 ss 는 실제처럼 -p 가 있을 때만 프로세스 칸(users:(…))을 낸다(2회차 L4 — 인자를 무시하면 스크립트가 -p 를 잃어도 시험이 통과했다)
  const ss = (lines) => `#!/bin/sh\nP=0\nfor a in "$@"; do case "$a" in --processes) P=1 ;; --*) ;; -*p*) P=1 ;; esac; done\necho 'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process'\n${lines.map((l) => `if [ "$P" = 1 ]; then echo '${l}'; else echo '${l.replace(/ users:\(\(.*$/, '')}'; fi`).join('\n')}\n`;
  const a = runLinux({ bin: { ss: ss(['LISTEN 0 25 0.0.0.0:514 0.0.0.0:* users:(("rsyslogd",pid=812,fd=6))', 'LISTEN 0 25 [::]:514 [::]:* users:(("rsyslogd",pid=812,fd=7))', 'LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1,fd=3))']) } });
  assert.match(a, /^OSSEC1 V L-SV-01 tool ss$/m, a.slice(0, 600));
  assert.match(a, /^OSSEC1 V L-SV-01 bad -$/m);
  assert.match(a, /^OSSEC1 V L-SV-01 listen 3$/m);
  const b = runLinux({ bin: { ss: ss(['LISTEN 0 25 0.0.0.0:514 0.0.0.0:* users:(("syslog-ng",pid=9,fd=6))', 'LISTEN 0 25 0.0.0.0:23 0.0.0.0:* users:(("xinetd",pid=2,fd=5))']) } });
  assert.match(b, /^OSSEC1 V L-SV-01 bad 23 ?$/m);
  const c = runLinux({ bin: { ss: ss(['LISTEN 0 25 0.0.0.0:514 0.0.0.0:*', 'LISTEN 0 25 0.0.0.0:513 0.0.0.0:* users:(("rsyslogd",pid=812,fd=6))']) } });
  assert.match(c, /^OSSEC1 V L-SV-01 bad 513 514 ?$/m, '이름을 못 읽은 514 · rsyslogd 가 아닌 포트는 예전처럼 센다');
});

/* ═════════ R10 ═════════ */
test('R10 회차 본체가 끝난 직후 길이 바뀌어도 끝 기록을 시작한 서비스에 남긴다', async () => {
  let flipped = false; let snaps = 0;
  const VCS = [{ id: 'vcE', host: 'e' }];
  const SNAP = { vcenters: [{ id: 'vcE', status: 'ok' }], hosts: [], vms: [linuxVm('vcE', 'r10-vm-0')] };
  OSSEC_MODE._setOssecModeForTest(() => (flipped ? { mode: 'systemd', reason: '' } : PIN_CHILD()));
  try {
    RUN._setRunnerDepsForTest(baseDeps({
      loadVcenterConfig: () => ({ vcenters: VCS }), loadGpuGuestSettings: () => ({ vcenters: { vcE: { username: 'root', password: 'x' } } }),
      // 스냅샷을 세 번째로 읽는 곳 = 회차 끝의 범위 알림(본체가 끝난 직후) — 그때 길이 바뀐다
      getSnapshot: () => { snaps += 1; if (snaps === 3) flipped = true; return SNAP; },
      async runGuestScript(c, m, cr, text) { return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; },
    }));
    const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
    await r.done; await waitIdle();
    assert.equal(flipped, true, '범위 알림 때 길이 바뀌었다');
    OSSEC_MODE._setOssecModeForTest(PIN_CHILD);
    const row = await lastRunRow(r.runId);
    assert.ok(row, '회차가 기록됐다');
    assert.ok(Number.isFinite(row.finished) && row.finished > 0, `끝 기록이 있다: ${JSON.stringify(row).slice(0, 300)}`);
    assert.equal(row.done, 1);
  } finally { OSSEC_MODE._setOssecModeForTest(PIN_CHILD); }
});

/* ═════════ R11 ═════════ */
test('R11 vCLS 시스템 VM — 후보에서 빼고 따로 센다 · 로그온 0번 · 정상 VM 은 점검', async () => {
  const VCS = [{ id: 'vcL', host: 'l' }];
  const vms = [linuxVm('vcL', 'vCLS-4201aaaa'), linuxVm('vcL', 'vCLS-4201bbbb'), linuxVm('vcL', 'vCLS (1)'), linuxVm('vcL', 'r11-app-0')];
  const SNAP = { vcenters: [{ id: 'vcL', status: 'ok' }], hosts: [], vms };
  const tried = [];
  RUN._setRunnerDepsForTest(baseDeps({
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { vcL: { username: 'root', password: 'x' } } }),
    async runGuestScript(c, m, cr, text) {
      tried.push(m);
      if (/vCLS/.test(SNAP.vms.find((v) => v.id.endsWith(m))?.name || '')) { const e = new Error('InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; throw e; }
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  }));
  const b = RUN.buildCandidates();
  assert.equal(b.system, 3); assert.deepEqual(b.candidates.map((c) => c.name), ['r11-app-0']);
  const r = await RUN.startRun({ trigger: 'manual', actor: 't' });
  assert.equal(r.skipped.system, 3);
  assert.equal(r.planned, 1);
  await r.done; await waitIdle();
  assert.equal(tried.length, 1, '시스템 VM 에는 로그온하지 않는다');
  const [row] = await rowsNamed('r11-');
  assert.equal(row.state, 'ok');
});

/* ═════════ R12 ═════════ */
test('R12 첫 성공 뒤 계정 거부가 시작되면 문을 다시 닫는다 — 한 회차의 거부 상한', async () => {
  gpuAuthGuard._resetForTest();
  const VCS = ['w1', 'w2', 'w3', 'w4'].map((id) => ({ id, host: id }));
  const vms = [];
  for (const v of VCS) for (let i = 0; i < 10; i++) vms.push(linuxVm(v.id, `r12-${v.id}-${i}`, { guestOS: 'Microsoft Windows Server 2019' }));
  const GSET = { vcenters: Object.fromEntries(VCS.map((v) => [v.id, { winUsername: 'CORP\\svc-r12', winPassword: 'pw' }])) };
  let calls = 0; let rejects = 0; let inflight = 0; let maxIn = 0;
  RUN._setRunnerDepsForTest(baseDeps({
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }), loadGpuGuestSettings: () => GSET,
    async runGuestScript() {
      calls += 1; const first = calls === 1; inflight += 1; maxIn = Math.max(maxIn, inflight);
      try {
        // 시점: 첫 대상 통과 뒤 두 거부는 빠르고(5ms) 나머지는 느리다(800ms) — 빠른 거부가 비운 자리로 새 일꾼이 들어오는 동안 차단기(연속 3)는 아직 열려 있다
        await sleep(first ? 10 : (calls <= 3 ? 5 : 800));
        if (first) return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '' };
        rejects += 1; const e = new Error('게스트 로그인 실패: InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; throw e;
      } finally { inflight -= 1; }
    },
  }));
  const r = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r.done; await waitIdle();
  // 거부가 시작된 순간 이미 열린 문을 지나 돌던 일꾼(이 시점에서 4개 + 문을 쥔 1개)만 더 거부될 수 있다 — 새로 시작하는 일꾼은 다시 닫힌 문에 줄을 선다.
  // 이 시점 조합에서 고친 판 5번 · 되돌린 판 7번(실측 — 빠른 거부가 비운 자리로 새 일꾼 둘이 문을 지나 동시에 들어갔다)
  assert.ok(rejects <= 5, `한 회차 거부 ${rejects}번 · 겹친 최대 ${maxIn}`);
  gpuAuthGuard._resetForTest();
});

/* ═════════ R14 ═════════ */
test('R14 30분 식힘 — 재시작(메모리 비움) 뒤에도 디스크의 계정 단위 정지 기록으로 이어진다 · 암호가 바뀌거나 30분이 지나면 다시 시도', async () => {
  gpuAuthGuard._resetForTest();
  const VCS = [{ id: 'vcC', host: 'c' }];
  const vms = [0, 1, 2, 3, 4].map((i) => linuxVm('vcC', `r14-vm-${i}`));
  let pw = 'bad-pw';
  let tries = 0;
  const deps = () => baseDeps({
    loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => ({ vcenters: [{ id: 'vcC', status: 'ok' }], hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: { vcC: { username: 'scan', password: pw } } }),
    async runGuestScript() { tries += 1; const e = new Error('InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; throw e; },
  });
  RUN._setRunnerDepsForTest(deps());
  let r = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r.done; await waitIdle();
  assert.equal(tries, 3, '차단기 — 연속 거부 3번에서 끊는다');
  // 재시작 흉내 — 실행기 메모리(credTrips)를 비운다. 디스크의 계정 단위 기록은 남는다
  RUN._setRunnerDepsForTest(deps()); tries = 0;
  r = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r.done; await waitIdle();
  assert.equal(tries, 0, '재시작 뒤 수동 회차도 30분 안에는 같은 계정으로 시도하지 않는다');
  // 30분이 지나면 다시 시도한다
  RUN._setRunnerDepsForTest(deps()); tries = 0;
  r = await RUN.startRun({ trigger: 'manual', actor: 't', now: () => Date.now() + 31 * 60_000 }); await r.done; await waitIdle();
  assert.ok(tries >= 1, '30분 뒤에는 다시 시도한다');
  // 암호를 고치면(지문이 다름) 바로 시도한다
  RUN._setRunnerDepsForTest(deps()); tries = 0; pw = 'fixed-pw';
  r = await RUN.startRun({ trigger: 'manual', actor: 't' }); await r.done; await waitIdle();
  assert.ok(tries >= 1, '계정을 고치면 바로 시도한다');
  // 새 파일에 암호에서 뽑은 값을 저장하지 않는다 — 실행기는 정지 기록을 읽기만 한다(쓰는 곳은 기존 markAuthStopped)
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'ossec', 'runner.js'), 'utf8');
  assert.doesNotMatch(src, /writeFileSync|atomicWrite/);
  gpuAuthGuard._resetForTest();
});

/* ═════════ R15 ═════════ */
test('R15 설치 안내 — install.sh vp_check_prefix 와 같은 규칙(셸 함수를 같은 입력으로 대조) · 어긋나면 명령 없음', { skip: process.platform !== 'linux' }, () => {
  const inst = fs.readFileSync(path.join(HERE, '..', '..', 'packaging', 'offline', 'install.sh'), 'utf8');
  const a = inst.indexOf('vp_check_prefix() {');
  const fn = inst.slice(a, inst.indexOf('\n}\n', a) + 3);
  assert.ok(fn.includes('VP_PREFIX="$p"; return 0'), '함수 본문을 찾았다');
  const inputs = ['/opt/vmware-portal', '/opt', '/opt/', '/usr', '/usr/local', '/usr/local/vp', '/var/lib', '/var/lib/vp', '/home/u', '/home/u/vp', '/etc/vp', '/root/vp',
    '/srv/vp', '/data/vp', '/data', '/tmp/x', '/a/./b', '/a/../b', '//opt//vp//', '/opt/v p', '/opt/vp$', 'relative/x', '/', '/snap/x', '/lost+found/x', '/mnt', '/mnt/x', '/opt/.hidden'];
  const bash = spawnSync('bash', ['-c', `${fn}\nfor p in "$@"; do if vp_check_prefix "$p" 2>/dev/null; then echo 1; else echo 0; fi; done`, 'x', ...inputs], { encoding: 'utf8' });
  assert.equal(bash.status, 0, bash.stderr);
  const sh = bash.stdout.trim().split('\n').map((x) => x === '1');
  assert.equal(sh.length, inputs.length);
  for (const [i, p] of inputs.entries()) assert.equal(OSSEC_MODE.installPrefixOk(p), sh[i], `규칙이 갈린다: ${JSON.stringify(p)} (install.sh ${sh[i]})`);
  // 설치 경로가 규칙 밖이면 명령을 만들지 않는다
  const h = OSSEC_MODE.installHint({ configDir: '/etc/vmware-portal', here: '/etc/vp/app/server/src/ossec/mode.js', user: 'vmportal', version: '3.78.0', port: '4000' });
  assert.equal(h.why, 'prefix'); assert.equal(h.command, null); assert.equal(h.standard, false);
  const ok = OSSEC_MODE.installHint({ configDir: '/etc/vmware-portal', here: '/opt/vmware-portal/app/server/src/ossec/mode.js', user: 'vmportal', version: '3.78.0', port: '4000' });
  assert.equal(ok.why, ''); assert.equal(ok.command, 'sudo ./install.sh');
});

/* ═════════ R17 ═════════ */
test('R17 요청 검사 — 표지를 확인한 뒤의 오류(모르는 호출 · args 형식 · 되보내기 · 시각 폭)에는 nonce 가 붙는다', () => {
  const tok = 'tok-r17';
  const line = (o) => JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(tok, 'req', JSON.stringify(o)) });
  const nonce = 'a'.repeat(32); const now = Date.now();
  const thrown = (fn) => { try { fn(); } catch (e) { return e; } return null; };
  const e1 = thrown(() => RPC.parseRequest(line({ call: 'drop-all', args: {}, nonce, ts: now }), { token: tok, now }));
  assert.equal(e1?.code, 'unknown-call'); assert.equal(e1.nonce, nonce);
  const e2 = thrown(() => RPC.parseRequest(line({ call: 'health', args: [1], nonce, ts: now }), { token: tok, now }));
  assert.equal(e2?.code, 'bad-frame'); assert.equal(e2.nonce, nonce);
  const e3 = thrown(() => RPC.parseRequest(line({ call: 'health', args: {}, nonce, ts: now - RPC.SKEW_MS - 1000 }), { token: tok, now }));
  assert.equal(e3?.code, 'unauthorized'); assert.equal(e3.nonce, nonce);
  const seen = new Map();
  assert.equal(RPC.parseRequest(line({ call: 'health', args: {}, nonce, ts: now }), { token: tok, now, seen }).nonce, nonce);
  const e4 = thrown(() => RPC.parseRequest(line({ call: 'health', args: {}, nonce, ts: now }), { token: tok, now, seen }));
  assert.match(e4?.message || '', /되보내기/); assert.equal(e4.nonce, nonce);
  // 표지를 확인하기 전의 오류에는 싣지 않는다(모르는 값을 되돌려 주지 않게)
  const e5 = thrown(() => RPC.parseRequest(line({ call: 'health', args: {}, nonce: 'zz', ts: now }), { token: tok, now }));
  assert.equal(e5?.code, 'bad-frame'); assert.equal(e5.nonce, undefined);
});

/* ═════════ R18 ═════════ */
test('R18 대상 목록 — limit · offset 이 없거나 빈 글이면 기본 쪽 수(0 → 1행이 아니다)', async () => {
  RUN._setRunnerDepsForTest({ isMockMode: () => true, getSnapshot: () => store.get(), loadVcenterConfig: () => ({ vcenters: [] }) });
  const all = await call('own', 'GET', '/tools/os-security/targets');
  assert.equal(all.s, 200);
  assert.ok(all.j.rows.length > 1, `limit 없이 ${all.j.rows.length}행`);
  const empty = await call('own', 'GET', '/tools/os-security/targets?limit=&offset=');
  assert.equal(empty.j.rows.length, all.j.rows.length, '빈 글도 기본값');
  assert.equal((await call('own', 'GET', '/tools/os-security/targets?limit=abc')).j.rows.length, all.j.rows.length);
  assert.equal((await call('own', 'GET', '/tools/os-security/targets?limit=1')).j.rows.length, 1, '수면 그 값');
});

/* ═════════ R19 ═════════ */
test('R19 고른 대상이 0대면 회차를 만들지 않는다 — 수동 409(건너뜀 수) · 주기는 조용히(슬롯 미소진) · 회차 수가 늘지 않음', async () => {
  const runsCount = async () => (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs.length;
  // 수동 — 뺀 대상만 고른 '이 대상만 다시 점검'
  const vms = [0, 1].map((i) => linuxVm('vcR19', `r19-vm-${i}`));
  store.snapshot = { ...store.get(), vcenters: [{ id: 'vcR19', name: 'R19' }], vms, hosts: [] };
  RUN._setRunnerDepsForTest({ isMockMode: () => true, getSnapshot: () => store.get(), loadVcenterConfig: () => ({ vcenters: [] }) });
  const tid = RUN.buildCandidates().candidates[0].id;
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'exclude-add', rev: cfg.rev, targetId: tid, name: 'r19-vm-0', vcenterId: 'vcR19', reason: '시험으로 뺌', until: Date.now() + 30 * 86_400_000 } });
  const before = await runsCount();
  const r = await call('own', 'POST', '/tools/os-security/run', { targetIds: [tid] });
  assert.equal(r.s, 409, r.txt.slice(0, 200));
  assert.equal(r.j.error, 'no-targets');
  assert.match(r.j.message, /점검할 대상이 없습니다 — 건너뜀: .*점검에서 뺌 1/);
  assert.equal(r.j.skipped.excluded, 1);
  assert.equal(await runsCount(), before, '회차가 기록되지 않는다');
  assert.equal(RUN.runnerStatus().running, null);
  // 주기 — 대상이 0대(전부 꺼짐)면 시작하지 않는다
  const off = [linuxVm('vcR19', 'r19-off-0', { powerState: 'POWERED_OFF' })];
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [{ id: 'vcR19', host: 'r' }] }), getSnapshot: () => ({ vcenters: [{ id: 'vcR19', status: 'ok' }], hosts: [], vms: off }),
    loadGpuGuestSettings: () => ({}), async runGuestScript() { throw new Error('x'); } }));
  const c2 = await CLI.ossecCall('config', { op: 'get' });
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: c2.rev, enabled: true, schedule: c2.schedule, concurrency: 4, targetTimeoutSec: 60 } });
  const lastBefore = (await CLI.ossecCall('run', { phase: 'last-schedule', id: 'tick' }))?.started ?? null;
  const s = await RUN.startRun({ trigger: 'schedule', actor: '주기 점검' });
  assert.deepEqual({ ok: s.ok, reason: s.reason }, { ok: false, reason: 'no-targets' });
  assert.equal((await CLI.ossecCall('run', { phase: 'last-schedule', id: 'tick' }))?.started ?? null, lastBefore, '주기 슬롯을 돈 것으로 만들지 않는다');
  assert.equal(await runsCount(), before);
  const c3 = await CLI.ossecCall('config', { op: 'get' });
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: c3.rev, enabled: false, schedule: c3.schedule, concurrency: 4, targetTimeoutSec: 60 } });
});

/* ═════════ 후속(메인 판독) F1~F4 ═════════ */
test('F1 Windows 실행 줄 — /s /c 로 감싸 안쪽이 "스크립트" 1>"출력" 2>"오류" 로 정확히 남는다(cmd 문서 규칙 · 실기 미검증)', async () => {
  const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(req.method === 'PUT' ? 200 : 404); res.end(); }); });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const base = `http://127.0.0.1:${port}`;
  const starts = [];
  const c = {
    vc: { host: `127.0.0.1:${port}` }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => {
      if (xml.includes('<InitiateFileTransferToGuest')) return `<returnval>${base}/up</returnval>`;
      if (xml.includes('<StartProgramInGuest')) { starts.push({ prog: unxml(/<programPath>([^<]*)</.exec(xml)[1]), args: unxml(/<arguments>([^<]*)</.exec(xml)[1]) }); return '<returnval>7</returnval>'; }
      if (xml.includes('<ListProcessesInGuest')) return '<returnval><endTime>x</endTime><exitCode>0</exitCode></returnval>';
      if (xml.includes('<InitiateFileTransferFromGuest')) return `<returnval><url>${base}/down</url><size>0</size></returnval>`;
      return '';
    },
  };
  try {
    await GOPS.runGuestScript(c, 'vm-1', { username: 'Administrator', password: 'x' }, '@echo off\r\n', { isWindows: true, timeoutMs: 3000 });
  } finally { srv.close(); }
  const { prog, args } = starts[0];
  assert.equal(prog, 'C:\\Windows\\System32\\cmd.exe');
  assert.ok(args.startsWith('/s /c "') && args.endsWith('"'), args);
  const inner = args.slice('/s /c "'.length, -1);   // /s — 첫 · 마지막 따옴표만 뗀다
  const m = /^"(C:\\Windows\\Temp\\portal-acct-[^"]+\.bat)" 1>"(C:\\Windows\\Temp\\portal-out-[0-9a-f]+\.out)" 2>"(C:\\Windows\\Temp\\portal-out-[0-9a-f]+\.err)"$/.exec(inner);
  assert.ok(m, `안쪽 꼴: ${inner}`);
});

test('F2 L-SV-01 awk — 정규식 리터럴 안 [/] 없음 · netstat 꼴 줄에서 rsyslogd 의 514 만 뺀다', { skip: process.platform !== 'linux' }, () => {
  const body = SCR.buildLinuxScript({ nonce: NONCE });
  assert.doesNotMatch(body, /\[\/\]/, '대괄호 속 슬래시는 awk 마다 다르게 읽힌다(옛 mawk · one-true-awk 문법 오류)');
  const line = body.split('\n').find((l) => l.trimStart().startsWith('B=$(') && l.includes('rsyslogd'));
  const prog = /awk '([^']+)'/.exec(line)[1];
  const input = ['Proto Recv-Q Send-Q Local Address Foreign Address State PID/Program name',
    'tcp 0 0 0.0.0.0:514 0.0.0.0:* LISTEN 812/rsyslogd', 'tcp 0 0 0.0.0.0:514 0.0.0.0:* LISTEN 900/xinetd', 'tcp6 0 0 :::23 :::* LISTEN 77/telnetd', 'tcp 0 0 0.0.0.0:513 0.0.0.0:* LISTEN -'].join('\n');
  const r = spawnSync('awk', [prog], { input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['514', '23', '513'], 'rsyslogd 의 514 만 빠진다(xinetd 의 514 · 이름 없는 513 은 센다)');
});

test('F3 지금 점검 감사 — 시작하지 않은 사유를 대상 칸에(busy 로 뭉개지 않음)', async () => {
  const vms = [0, 1].map((i) => linuxVm('vcF3', `f3-vm-${i}`));
  store.snapshot = { ...store.get(), vcenters: [{ id: 'vcF3', name: 'F3' }], vms, hosts: [] };
  RUN._setRunnerDepsForTest({ isMockMode: () => true, getSnapshot: () => store.get(), loadVcenterConfig: () => ({ vcenters: [] }) });
  const tid = RUN.buildCandidates().candidates[0].id;
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'exclude-add', rev: cfg.rev, targetId: tid, name: 'f3-vm-0', vcenterId: 'vcF3', reason: '시험으로 뺌', until: Date.now() + 30 * 86_400_000 } });
  const r = await call('own', 'POST', '/tools/os-security/run', { targetIds: [tid] });
  assert.equal(r.s, 409);
  const lines = fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.action === 'os-security.run');
  assert.equal(lines.at(-1).target, 'no-targets');
});

test('F4 설치 안내 — 포탈 계정이 보안 서비스 계정(vmportal-sec)이면 명령을 만들지 않는다', () => {
  const inst = fs.readFileSync(path.join(HERE, '..', '..', 'packaging', 'offline', 'install.sh'), 'utf8');
  assert.equal(/VP_SEC_USER="([^"]+)"/.exec(inst)?.[1], OSSEC_MODE.SEC_USER, 'install.sh 의 보안 계정 이름과 같다');
  const H = (user) => OSSEC_MODE.installHint({ configDir: '/etc/vmware-portal', here: '/opt/vmware-portal/app/server/src/ossec/mode.js', user, version: '3.78.0', port: '4000' });
  const x = H('vmportal-sec');
  assert.equal(x.why, 'sec-user'); assert.equal(x.command, null); assert.equal(x.standard, false);
  assert.equal(H('ops').command, 'sudo ./install.sh --user ops');
  assert.equal(H('Bad User').why, 'user', '계정 규칙 검사가 먼저');
});

/**
 * v3.78 OS 보안 점검 — 디버깅 2회차 R 묶음(반증 1회차의 높음 1 · 중간 4 · 낮음 · 시험의 빈 곳) 회귀.
 *
 *  H1  게스트 출력은 배타적으로 만든 전용 폴더(mkdir · 0700) 안에 — 그 이름에 무엇이든(파일 · 폴더 · 링크 · FIFO) 있으면 113 · 스크립트 안 돎 ·
 *      읽지도 지우지도 않음(실제 sh · dash · bash --posix). 정상이면 폴더째 지운다(DeleteDirectoryInGuest recursive). nvidia-smi 수집도 같은 도우미.
 *      root + 다른 계정(nobody)이 있으면 실제 runGuestScript · 실제 스크립트 · 해석 · 판정으로 선점 경쟁을 20회 — 위조 통과 0.
 *  M1  대상 0대여도 범위 알림은 보낸다(회차는 만들지 않는다) · 주기 확인은 슬롯마다 한 번.
 *  M2  회차 도중 고친 게스트 계정 암호를 쓴다(거부되면 다시 읽음 · 줄을 선 대상도 새 계정으로).
 *  M3  같은 계정의 동시 시도는 모든 vCenter 를 통틀어 cfg.concurrency 개까지 — 회차 한가운데서 거부가 시작돼도 거부 ≤ max(3, 동시 수).
 *      다른 계정끼리는 묶이지 않음 · 계정이 섞인 vCenter 에서 기아 · 교착 없음.
 *  M4  같은 계정의 다른 표기(CORP\svc · corp\svc · svc@corp.local)는 한 계정으로 센다 · 이름이 같아도 암호가 다르면 다른 계정.
 *  L3  faillock.conf 의 'deny 10'(등호 없음) · CRLF · 여러 줄(마지막이 이김) — pam_faillock 과 같은 해석.
 *  L4  ss · netstat 은 -p 가 있어야 프로세스 이름을 낸다(가짜 도구가 인자를 본다) — '-ltn' 으로 바뀌면 rsyslog 예외가 무력해지는 것을 잡는다.
 *  N   식힘 30분 경계 · 식힘의 디스크 범위(등록부 전체) · 못 읽음 표지는 끊김이 아님 · vCLS 판정(Veeam 판정과 대조) · 첫 성공 뒤 동시성.
 *
 * 시간에 기대는 곳: 가짜 게스트 작업은 '한 물결' 을 잠시 붙잡아 겹침을 최대로 만든다(붙잡는 시간은 최악을 만들기 위한 것 — 단언은 세는 문의 불변조건이라
 * 느린 기계에서도 깨지지 않는다. 붙잡는 동안 허용보다 많이 들어오면 그 순간 놓는다).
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
const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const VEEAM = await import('../src/veeam/backupStatus.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { hs.close(); RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });
// 라우트 하네스(후속 F-B · F-C) — 모든 await 를 시험 등록 전에 끝낸다(뒤에서 await 하면 앞 시험이 끝난 뒤 after 가 먼저 돈다)
const OCFG = await import('../src/ossec/config.js');
const express = (await import('express')).default;
const { api: router } = await import('../src/routes/api.js');
const app = express(); app.use(express.json({ limit: '1mb' }));
app.use((req, _r, next) => { req.user = req.headers['x-u'] === 'own' ? { username: 'own', role: 'admin', scope: null } : null; next(); });
app.use('/api', router);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 5000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const linuxVm = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1] || /nonce=([0-9a-f]{16})/.exec(text)?.[1];
const q = (view, params, detail = true) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail, params });
const rowsNamed = async (prefix) => (await q('targets', { limit: 5000 })).rows.filter((r) => String(r.name).startsWith(prefix));
const runsCount = async () => (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs.length;
const baseDeps = (o = {}) => ({ isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() {} async logout() {} }, ...o });
const authErr = () => { const e = new Error('게스트 로그인 실패: InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; return e; };
const setConc = async (n) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled: false, schedule: c.schedule, concurrency: n, targetTimeoutSec: 60 } }); };
const quietly = async (fn) => { const ow = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = ow; } };
const manualRun = (o = {}) => quietly(async () => { const r = await RUN.startRun({ trigger: 'manual', actor: 't', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const reasonsOf = (rows) => { const m = {}; for (const r of rows) { const k = r.state === 'ok' ? 'ok' : (r.reason || r.state); m[k] = (m[k] || 0) + 1; } return m; };
const isRoot = process.getuid?.() === 0;
const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

/* ═════════ H1 — 실행 줄(순수 함수)을 실제 셸로 ═════════ */
const SHELLS = [['sh'], ...(has('bash') ? [['bash', '--posix']] : []), ...(has('busybox') ? [['busybox', 'sh']] : [])];
const lstatKind = (p) => { try { const st = fs.lstatSync(p); return st.isSymbolicLink() ? 'link' : st.isFIFO() ? 'fifo' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'; } catch { return 'none'; } };
const PLANTS = {
  file: (d) => fs.writeFileSync(d, 'planted'),
  // 폴더 꼴은 **다른 계정 소유**로 심는다(3회차 R3-2: 내려간 길은 우리 것인 폴더면 받아 쓴다 — root 시험이 root 소유로 심으면 '우리 것' 이다). root 가 아니면 남의 소유를 만들 수 없어 건너뛴다(OTHER_OWNED)
  emptyDir: (d) => { fs.mkdirSync(d, { mode: 0o777 }); fs.chmodSync(d, 0o777); fs.chownSync(d, 65534, 65534); },
  dirWithContent: (d) => { fs.mkdirSync(d, { mode: 0o777 }); fs.chmodSync(d, 0o777); fs.writeFileSync(path.join(d, 'cmd.out'), 'OSSEC1 H planted\n'); fs.chownSync(path.join(d, 'cmd.out'), 65534, 65534); fs.chownSync(d, 65534, 65534); },
  danglingLink: (d) => fs.symlinkSync(`${d}-nowhere`, d),
  linkToDir: (d, side) => { fs.mkdirSync(side, { mode: 0o777 }); fs.symlinkSync(side, d); },
  fifo: (d) => { assert.equal(spawnSync('mkfifo', ['-m', '666', d]).status, 0); },
};

test('H1 실행 줄 — 출력 폴더 이름에 무엇이든 미리 있으면 113 · 스크립트 안 돎 · 심은 것 그대로(dash · bash --posix)', { skip: process.platform !== 'linux' }, () => {
  assert.equal(GOPS.OUT_BLOCKED_EXIT, 113);
  assert.throws(() => GOPS.linuxRunLine({ dir: '/tmp/x; rm -rf /', cmd: 'true' }), /형식/);
  assert.throws(() => GOPS.linuxRunLine({ dir: '/var/tmp/portal-out-' + 'a'.repeat(24), cmd: 'true' }), /형식/);
  for (const sh of SHELLS) {
    // 정상 — 폴더 0700 · 파일 0600 · 출력 · 오류가 나뉜다
    {
      const dir = GOPS.guestOutDir('portal-out');
      const line = GOPS.linuxRunLine({ dir, cmd: 'echo out; echo err >&2' });
      const r = spawnSync(sh[0], [...sh.slice(1), '-c', line], { encoding: 'utf8' });
      try {
        assert.equal(r.status, 0, `${sh.join(' ')} 정상 ${r.stderr}`);
        assert.equal(fs.statSync(dir).mode & 0o777, 0o700, '폴더 0700');
        const o = GOPS.outPathsOf(dir);
        assert.equal(fs.readFileSync(o.out, 'utf8'), 'out\n'); assert.equal(fs.readFileSync(o.err, 'utf8'), 'err\n');
        assert.equal(fs.statSync(o.out).mode & 0o777, 0o600, '출력 파일 0600');
        assert.equal(fs.statSync(o.err).mode & 0o777, 0o600);
      } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
    for (const [kind, plant] of Object.entries(PLANTS)) {
      if (!isRoot && (kind === 'emptyDir' || kind === 'dirWithContent')) continue;   // 남의 소유 폴더를 만들 수 없다
      const dir = GOPS.guestOutDir('portal-out');
      const side = `${dir}-side`;
      const marker = `${dir}-ran`;
      plant(dir, side);
      const before = lstatKind(dir);
      const r = spawnSync(sh[0], [...sh.slice(1), '-c', GOPS.linuxRunLine({ dir, cmd: `touch ${marker}; echo REAL` })], { encoding: 'utf8', timeout: 10_000 });
      try {
        assert.equal(r.status, GOPS.OUT_BLOCKED_EXIT, `${sh.join(' ')} · ${kind}: 끝 코드 ${r.status}`);
        assert.equal(fs.existsSync(marker), false, `${sh.join(' ')} · ${kind}: 스크립트가 돌지 않는다`);
        assert.equal(lstatKind(dir), before, `${kind}: 심은 것을 바꾸지 않는다`);
        if (kind === 'dirWithContent') assert.equal(fs.readFileSync(path.join(dir, 'cmd.out'), 'utf8'), 'OSSEC1 H planted\n');
        if (kind === 'emptyDir' || kind === 'dirWithContent') assert.equal(fs.statSync(dir).mode & 0o777, 0o777, '남의 폴더 권한을 바꾸지 않는다');
        if (kind === 'linkToDir') assert.deepEqual(fs.readdirSync(side), [], '링크가 가리키는 폴더 안에 아무것도 만들지 않는다');
        if (kind === 'danglingLink') assert.equal(fs.existsSync(`${dir}-nowhere`), false, '매달린 링크를 따라 만들지 않는다');
      } finally { for (const p of [dir, side, marker, `${dir}-nowhere`]) try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
  }
});

/* ═════════ F-A — 먼저 만드는 길의 실행 줄(확인만)을 실제 셸로 ═════════ */
test('F-A 실행 줄(made) — 폴더가 없음 · 파일 · 링크 · FIFO · 남의 소유 · 안에 폴더 cmd.out 이면 113 · 정상이면 0700 으로 닫고 남이 넣은 cmd.out 은 지운다', { skip: process.platform !== 'linux' }, () => {
  for (const sh of SHELLS) {
    const tag = sh.join(' ');
    const run = (dir, cmd) => spawnSync(sh[0], [...sh.slice(1), '-c', GOPS.linuxRunLine({ dir, cmd, made: true })], { encoding: 'utf8', timeout: 10_000 });
    // 정상 — 도구가 0755(또는 0777)로 만든 폴더 · 그 틈에 남이 넣은 cmd.out FIFO 가 있어도 지우고 우리 출력을 쓴다
    for (const mode of [0o755, 0o777]) {
      const dir = GOPS.guestOutDir('portal-out');
      fs.mkdirSync(dir); fs.chmodSync(dir, mode);
      assert.equal(spawnSync('mkfifo', [GOPS.outPathsOf(dir).out]).status, 0);
      try {
        const r = run(dir, 'echo out; echo err >&2');
        assert.equal(r.status, 0, `${tag} 정상(${mode.toString(8)}) ${r.stderr}`);
        assert.equal(fs.statSync(dir).mode & 0o777, 0o700, '0700 으로 닫는다');
        const o = GOPS.outPathsOf(dir);
        assert.equal(lstatKind(o.out), 'file', '남이 넣은 FIFO 는 지우고 일반 파일로');
        assert.equal(fs.readFileSync(o.out, 'utf8'), 'out\n'); assert.equal(fs.readFileSync(o.err, 'utf8'), 'err\n');
        assert.equal(fs.statSync(o.out).mode & 0o777, 0o600); assert.equal(fs.statSync(o.err).mode & 0o777, 0o600);
      } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
    const cases = {
      none: () => {},
      file: (d) => fs.writeFileSync(d, 'x'),
      linkToDir: (d) => { fs.mkdirSync(`${d}-side`); fs.symlinkSync(`${d}-side`, d); },
      fifo: (d) => { assert.equal(spawnSync('mkfifo', [d]).status, 0); },
      ...(isRoot ? { otherOwner: (d) => { fs.mkdirSync(d, { mode: 0o755 }); fs.chownSync(d, 65534, 65534); } } : {}),
    };
    for (const [kind, plant] of Object.entries(cases)) {
      const dir = GOPS.guestOutDir('portal-out'); const marker = `${dir}-ran`;
      plant(dir);
      try {
        const r = run(dir, `touch ${marker}`);
        assert.equal(r.status, GOPS.OUT_BLOCKED_EXIT, `${tag} · ${kind}: 끝 코드 ${r.status}`);
        assert.equal(fs.existsSync(marker), false, `${tag} · ${kind}: 명령이 돌지 않는다`);
        if (kind === 'linkToDir') assert.deepEqual(fs.readdirSync(`${dir}-side`), [], '링크가 가리키는 폴더를 건드리지 않는다');
        if (kind === 'otherOwner') assert.equal(fs.statSync(dir).mode & 0o777, 0o755, '남의 폴더 권한을 바꾸지 않는다');
      } finally { for (const p of [dir, `${dir}-side`, marker]) try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
    }
  }
});

/* ═════════ H1 · F-A — 가짜 SOAP 으로 runGuestScript · collectVmGpu(실제 셸로 실행 줄을 돌린다) ═════════ */
const unxml = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const fault = (type, msg = type) => Object.assign(new Error(`SOAP 500: ${msg}`), { fault: type });
/**
 * 게스트 흉내 — /tmp/ 를 root(sticky 1777 폴더)로 옮겨 실제 /bin/sh 로 돌린다.
 *  · mkdirMode: 'real'(만든다 — 0755 · 이미 있으면 FileAlreadyExists) · 'unsupported'(MethodNotFound — 내려가는 길) · 'auth'(InvalidGuestLogin) · 'exists'
 *  · afterMake(dir): 만든 직후 손대기(시험이 '확인 실패' 를 만든다) · plant(dir): 시작 순간(이름이 보인 뒤) 그 이름에 무언가를 만들려 한다(이미 있으면 실패를 기록)
 *  · listMode: 'normal'(끝나면 끝 코드) · 'silent'(응답 없음) · 'nocode'(끝 · 코드 없음)
 */
async function guest({ root, plant = null, listMode = 'normal', env = process.env, mkdirMode = 'real', afterMake = null } = {}) {
  const map = (p) => String(p).replace(/^\/tmp\//, `${root}/`);
  const log = { ops: [], starts: [], downloads: [], fileDeletes: [], dirDeletes: [], makes: [] };
  const srv = http.createServer((req, res) => {
    const p = map(new URL(req.url, 'http://x').searchParams.get('p') || '');
    if (req.method === 'PUT') { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => { fs.writeFileSync(p, Buffer.concat(ch), { mode: 0o600 }); res.writeHead(200); res.end(); }); return; }
    let st = null; try { st = fs.lstatSync(p); } catch { st = null; }
    if (!st || !st.isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(fs.readFileSync(p));
  });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const base = `http://127.0.0.1:${port}`;
  let proc = null;
  const c = {
    vc: { host: `127.0.0.1:${port}` }, sc: { guestOperationsManager: 'gom' },
    retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }],
    callRaw: async (xml) => {
      const op = /^<(\w+)/.exec(xml)[1]; log.ops.push(op);
      if (op === 'InitiateFileTransferToGuest') return `<returnval>${base}/up?p=${encodeURIComponent(unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]))}</returnval>`;
      if (op === 'MakeDirectoryInGuest') {
        const p = unxml(/<directoryPath>([^<]*)</.exec(xml)[1]);
        log.makes.push({ p, parents: /<createParentDirectories>false<\/createParentDirectories>/.test(xml) ? false : null });
        if (mkdirMode === 'unsupported') throw fault('MethodNotFound');
        if (mkdirMode === 'auth') throw fault('InvalidGuestLogin', 'InvalidGuestLogin');
        if (mkdirMode === 'exists' || fs.existsSync(map(p))) throw fault('FileAlreadyExists');
        fs.mkdirSync(map(p), { mode: 0o755 });
        if (afterMake) afterMake(map(p));
        return '';
      }
      if (op === 'StartProgramInGuest') {
        const prog = unxml(/<programPath>([^<]*)</.exec(xml)[1]); const args = unxml(/<arguments>([^<]*)</.exec(xml)[1]);
        const inner = /^-c "([\s\S]*)"$/.exec(args)[1];
        log.starts.push(inner);
        const dir = /(\/tmp\/portal-out-[0-9a-f]{24}|\/tmp\/nvsmi-[0-9a-f]{24})/.exec(inner)?.[1];
        if (plant && dir) { try { plant(map(dir)); log.planted = map(dir); } catch (e) { log.plantFailed = e.code || String(e); } }
        proc = { code: null };
        const me = proc;
        const ch = spawn(prog, ['-c', inner.split('/tmp/').join(`${root}/`)], { stdio: 'ignore', env });
        ch.on('exit', (code) => { me.code = code ?? 128; });
        return '<returnval>4242</returnval>';
      }
      if (op === 'ListProcessesInGuest') {
        if (listMode === 'silent') return '';
        if (proc.code == null) return '<returnval><name>sh</name><pid>4242</pid></returnval>';
        return listMode === 'nocode' ? '<returnval><pid>4242</pid><endTime>x</endTime></returnval>' : `<returnval><pid>4242</pid><endTime>x</endTime><exitCode>${proc.code}</exitCode></returnval>`;
      }
      if (op === 'InitiateFileTransferFromGuest') {
        const p = unxml(/<guestFilePath>([^<]*)</.exec(xml)[1]); log.downloads.push(p);
        let size = 0; try { const st = fs.lstatSync(map(p)); size = st.isFile() ? st.size : 0; } catch { size = 0; }
        return `<returnval><url>${base}/down?p=${encodeURIComponent(p)}</url><size>${size}</size></returnval>`;
      }
      if (op === 'DeleteFileInGuest') { const p = unxml(/<filePath>([^<]*)</.exec(xml)[1]); log.fileDeletes.push(p); try { fs.unlinkSync(map(p)); } catch { /* 없음 */ } return ''; }
      if (op === 'DeleteDirectoryInGuest') {
        const p = unxml(/<directoryPath>([^<]*)</.exec(xml)[1]); const recursive = /<recursive>true<\/recursive>/.test(xml);
        log.dirDeletes.push({ p, recursive });
        if (lstatKind(map(p)) === 'dir') fs.rmSync(map(p), { recursive: true, force: true });
        return '';
      }
      return '';
    },
  };
  return { c, log, map, close: () => srv.close() };
}
// 다른 계정(nobody)이 들어와야 하는 폴더는 바꾸기 전 임시 폴더(/tmp) 아래에 — 시험 상자(_isolateConfig 의 TMPDIR)는 0700 이라 남이 못 들어온다
const SHARED_TMP = process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir();
const stickyRoot = () => { const d = fs.mkdtempSync(path.join(SHARED_TMP, 'ossec-dbg2r-')); fs.chmodSync(d, 0o1777); return d; };
const POLL = { pollMs: 50, blockedAsResult: true };   // blockedAsResult — 막힘을 결과로 받는다(3회차 R3-4: 기본은 던진다 · 던지는 쪽은 ossecDbg3R)   // 상태를 묻는 간격(기본 1초)을 시험에서만 줄인다(후속 F-E)
const dirOf = (g) => /(\/tmp\/portal-out-[0-9a-f]{24})/.exec(g.log.starts[0] || '')?.[1] || g.log.makes[0]?.p;

test('F-A runGuestScript 먼저 만드는 길 — 업로드 → MakeDirectory → 시작 · 확인만 하는 줄 · 끝나면 폴더째 지움 · 끝 코드 없음 · 응답 없음도 지움(우리 것 확정)', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const root = stickyRoot();
  const script = `echo ran\necho oops >&2\ntouch ${root}/ran-marker\n`;
  try {
    for (const listMode of ['normal', 'nocode', 'silent']) {
      const g = await guest({ root, listMode });
      try {
        const r = await GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: listMode === 'silent' ? 1500 : 8000, ...POLL });
        const dir = dirOf(g);
        assert.deepEqual(g.log.ops.slice(0, 3), ['InitiateFileTransferToGuest', 'MakeDirectoryInGuest', 'StartProgramInGuest'], `${listMode}: 순서`);
        assert.deepEqual(g.log.makes, [{ p: dir, parents: false }], 'createParentDirectories=false 로 그 폴더 하나');
        assert.doesNotMatch(g.log.starts[0], /mkdir/, '실행 줄은 만들지 않고 확인만');
        assert.match(g.log.starts[0], /\[ -O \/tmp\/portal-out-[0-9a-f]{24} \] && chmod 700 /);
        assert.equal(r.outDirFallback, undefined);
        if (listMode !== 'silent') { assert.equal(r.stdout, 'ran', listMode); assert.equal(r.stderr, 'oops'); }
        if (listMode === 'normal') assert.deepEqual(g.log.downloads, [`${dir}/cmd.out`, `${dir}/cmd.err`]);
        assert.deepEqual(g.log.dirDeletes, [{ p: dir, recursive: true }], `${listMode}: 우리가 만든 폴더라 끝 코드와 무관하게 지운다`);
        assert.equal(g.log.fileDeletes.some((p) => p.startsWith(dir)), false);
      } finally { g.close(); await sleep(listMode === 'silent' ? 100 : 0); fs.rmSync(`${root}/ran-marker`, { force: true }); }
    }
    // 이름이 보인 뒤(시작 순간) 남이 그 이름에 FIFO 를 만들려 해도 이미 우리 폴더가 있다 — 실패하고 결과는 정상
    {
      const g = await guest({ root, plant: PLANTS.fifo });
      try {
        const r = await GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 8000, ...POLL });
        assert.equal(r.stdout, 'ran'); assert.equal(r.outputBlocked, undefined);
        assert.ok(g.log.plantFailed, '선점이 실패했다');
      } finally { g.close(); fs.rmSync(`${root}/ran-marker`, { force: true }); }
    }
    // 만든 뒤 확인에서 걸림(여기서는 시험이 링크로 바꿈) → 113: 읽지 않고, 우리가 만든 이름이라 지우기를 부른다
    {
      const g = await guest({ root, afterMake: (d) => { fs.rmdirSync(d); fs.mkdirSync(`${d}-side`); fs.symlinkSync(`${d}-side`, d); } });
      try {
        const r = await GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 8000, ...POLL });
        const dir = dirOf(g);
        assert.equal(r.exitCode, GOPS.OUT_BLOCKED_EXIT); assert.equal(r.outputBlocked, true); assert.equal(r.stdout, '');
        assert.deepEqual(g.log.downloads, []);
        assert.deepEqual(g.log.dirDeletes, [{ p: dir, recursive: true }], '만든 길의 113 은 지운다');
        assert.deepEqual(fs.readdirSync(`${g.map(dir)}-side`), [], '링크 너머를 건드리지 않는다');
        assert.equal(fs.existsSync(`${root}/ran-marker`), false);
        fs.rmSync(g.map(dir), { force: true }); fs.rmSync(`${g.map(dir)}-side`, { recursive: true, force: true });
      } finally { g.close(); }
    }
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('F-A MakeDirectory 의 세 오류 갈래 — 인증 거부는 계정 거부로 · 이미 있음은 돌리지 않음 · 그 밖은 실행 줄 mkdir 로 내려간다(로그 한 번 · 표시)', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const root = stickyRoot();
  const script = `echo ran\ntouch ${root}/ran-marker\n`;
  try {
    {
      const g = await guest({ root, mkdirMode: 'auth' });
      try {
        await assert.rejects(GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 4000, ...POLL }), (e) => e.authFailed === true && e.guestAuth === true);
        assert.equal(g.log.ops.includes('StartProgramInGuest'), false, '시작하지 않는다');
        assert.deepEqual([g.log.fileDeletes, g.log.dirDeletes], [[], []], '거부된 계정으로 지우기를 더 보내지 않는다(계정 잠금)');
      } finally { g.close(); }
    }
    {
      const g = await guest({ root, mkdirMode: 'exists' });
      try {
        const r = await GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 4000, ...POLL });
        assert.equal(r.outputBlocked, true); assert.equal(r.ok, false);
        assert.equal(g.log.ops.includes('StartProgramInGuest'), false, '스크립트를 돌리지 않는다');
        assert.deepEqual(g.log.dirDeletes, [], '남의 이름을 지우지 않는다');
      } finally { g.close(); }
    }
    {
      GOPS._resetGuestopsForTest();
      const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
      try {
        for (let i = 0; i < 2; i++) {
          const g = await guest({ root, mkdirMode: 'unsupported' });
          try {
            const r = await GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 8000, ...POLL });
            assert.equal(r.outDirFallback, true); assert.equal(r.stdout, 'ran');
            assert.match(g.log.starts[0], /mkdir -m 700 \/tmp\/portal-out-[0-9a-f]{24} \|\| exit 113/, '내려간 길은 배타적 mkdir');
            assert.deepEqual(g.log.dirDeletes.length, 1);
          } finally { g.close(); fs.rmSync(`${root}/ran-marker`, { force: true }); }
        }
      } finally { console.warn = ow; }
      assert.equal(warns.filter((w) => w.includes('MakeDirectoryInGuest')).length, 1, '내려간 사실은 한 번만 알린다');
      // 내려간 길의 FIFO 선점 — 113 · 읽지도 지우지도 않음(그 길의 소유 판정 그대로)
      const g = await guest({ root, mkdirMode: 'unsupported', plant: PLANTS.fifo });
      try {
        const r = await quietly(() => GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 8000, ...POLL }));
        assert.equal(r.exitCode, GOPS.OUT_BLOCKED_EXIT); assert.equal(r.outputBlocked, true); assert.equal(r.outDirFallback, true);
        assert.deepEqual(g.log.downloads, []); assert.deepEqual(g.log.dirDeletes, [], '내려간 길의 113 은 남의 것 — 지우지 않는다');
        assert.equal(lstatKind(g.log.planted), 'fifo');
        fs.rmSync(g.log.planted, { force: true });
      } finally { g.close(); }
      // 내려간 길 — 끝 코드를 모르면 읽되 지우지 않는다
      const g2 = await guest({ root, mkdirMode: 'unsupported', listMode: 'nocode' });
      try {
        const r = await quietly(() => GOPS.runGuestScript(g2.c, 'vm-1', { username: 'root', password: 'x' }, script, { timeoutMs: 8000, ...POLL }));
        assert.equal(r.stdout, 'ran'); assert.deepEqual(g2.log.dirDeletes, []);
      } finally { g2.close(); fs.rmSync(`${root}/ran-marker`, { force: true }); }
    }
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('H1 collectVmGpu — nvidia-smi 수집은 실행 줄 mkdir 그대로(폴더 안 · 선점이면 읽지 않음 · 정상이면 폴더째 지움 · MakeDirectory 를 부르지 않음)', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const root = stickyRoot();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg2r-bin-'));
  fs.writeFileSync(path.join(bin, 'nvidia-smi'), '#!/bin/sh\necho "37, 12, 1000, 8000, Disabled, 55"\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  try {
    const src = fs.readFileSync(new URL('../src/gpu/guestops.js', import.meta.url), 'utf8');
    assert.match(src, /args: `-c "\$\{linuxRunLine\(\{ dir: outDir, cmd: `export PATH=\$PATH:[^`]+; nvidia-smi \$\{NVSMI_QUERY\}` \}\)\}"`/, 'nvidia-smi 줄도 linuxRunLine(내려간 꼴)');
    {
      const g = await guest({ root, env });
      try {
        const r = await GOPS.collectVmGpu(g.c, 'vm-1', { username: 'u', password: 'p' }, { isWindows: false, timeoutMs: 8000, ...POLL });
        assert.equal(r.utilPct, 37);
        const dir = /mkdir -m 700 (\/tmp\/nvsmi-[0-9a-f]{24}) /.exec(g.log.starts[0])?.[1];
        assert.ok(dir, g.log.starts[0]);
        assert.deepEqual(g.log.makes, [], '주기 수집에는 호출을 더하지 않는다');
        assert.deepEqual(g.log.downloads, [`${dir}/cmd.out`]);
        assert.deepEqual(g.log.dirDeletes, [{ p: dir, recursive: true }]);
      } finally { g.close(); }
    }
    {
      const g = await guest({ root, env, plant: PLANTS.fifo });
      try {
        await assert.rejects(GOPS.collectVmGpu(g.c, 'vm-1', { username: 'u', password: 'p' }, { isWindows: false, timeoutMs: 8000, ...POLL }), (e) => e.outputBlocked === true && e.guestDiag === true && /다른 계정이 먼저 차지/.test(e.message));
        assert.deepEqual(g.log.downloads, []); assert.deepEqual(g.log.dirDeletes, []);
        assert.equal(lstatKind(g.log.planted), 'fifo');
        fs.rmSync(g.log.planted, { force: true });
      } finally { g.close(); }
    }
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } try { fs.rmSync(bin, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ═════════ H1 · F-A — root + 다른 계정(nobody): 실제 선점 경쟁 ═════════ */
const NOBODY = 65534;
const canDrop = isRoot && has('setpriv') && has('python3') && spawnSync('setpriv', [`--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', 'true']).status === 0;
// 3회차 R3-8: 다른 계정이 들어올 수 있는 임시 폴더여야 경쟁이 뜻이 있다 — 못 들어오면(TMPDIR 이 0700 아래 등) 실패가 아니라 건너뛴다(사유를 적어)
const sharedReachable = canDrop && spawnSync('setpriv', [`--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', 'sh', '-c', 'cd -- "$1" && [ -w . ]', 'x', SHARED_TMP]).status === 0;
const E2E_SKIP = process.platform !== 'linux' ? 'Linux 전용' : !canDrop ? 'root · setpriv · python3 필요' : !sharedReachable ? `다른 계정(nobody)이 임시 폴더(${SHARED_TMP})에 들어오지 못함 — DVC_TEST_ORIG_TMPDIR 또는 TMPDIR 을 /tmp 처럼 누구나 쓰는 sticky 폴더로` : false;
// 반복 수 — 기본은 길마다 6회(단독 실행 60초 안 · 후속 F-E). 경쟁을 더 길게 보려면 OSSEC_E2E_ROUNDS 로 늘린다(1회차 반증은 20회).
const E2E_ROUNDS = Math.max(2, Math.min(200, Number(process.env.OSSEC_E2E_ROUNDS) || 6));
const ATTACKER = String.raw`
import os, sys, time, json, re, signal
dur = float(sys.argv[1]); out = sys.argv[2]; root = sys.argv[3]   # root — 이 시험의 /tmp 흉내 폴더(그 밖의 프로세스 · 다른 시험 파일의 폴더는 건드리지 않는다 — 3회차: 병렬 실행에서 다른 시험의 폴더를 공격해 서로 흔들렸다)
end = time.time() + dur
st = {'seen': 0, 'preplant': 0, 'inside': 0, 'readout': 0, 'rename': 0, 'unlink': 0, 'rmdir': 0}
seen = set()
def dump(*a):
    with open(out, 'w') as f: json.dump(st, f)
    sys.exit(0)
signal.signal(signal.SIGTERM, dump)
open(out + '.ready', 'w').close()   # 준비됨 — 시험은 이것을 보고 시작한다(잠에 기대지 않게 · 3회차: 부하가 크면 300ms 안에 파이썬이 뜨지 않아 기록이 없었다)
def lastpid():
    with open('/proc/loadavg', 'rb') as f: return int(f.read().split()[4])
def tryop(key, fn):
    try: fn(); st[key] += 1
    except OSError: pass
while time.time() < end:
    try: lp = lastpid()
    except Exception: continue
    d = None
    for p in (lp, lp + 1, lp - 1, lp + 2):
        try:
            with open('/proc/%d/cmdline' % p, 'rb') as f: c = f.read().decode('utf8', 'replace')
        except OSError: continue
        m = re.search(re.escape(root) + r'/portal-out-[0-9a-f]{24}', c)
        if not m or m.group(0) in seen: continue
        d = m.group(0); seen.add(d); break
    if not d: continue
    st['seen'] += 1
    mode = st['seen'] % 3
    # ① 그 이름에 FIFO(반증의 길) — 이기면 포탈은 113 이어야 한다
    if mode == 1:
        try:
            os.mkfifo(d, 0o666); st['preplant'] += 1
            time.sleep(0.3); os.unlink(d)
            continue
        except FileExistsError: pass
    # ①' 그 이름에 누구나 쓰는 폴더 + 안에 cmd.out FIFO — 포탈이 그 폴더를 받아 쓰면(mkdir -p 같은 회귀) 진짜 출력(nonce)을 읽고 위조 파일로 바꾼다
    if mode == 2:
        try:
            os.mkdir(d); os.chmod(d, 0o777); os.mkfifo(d + '/cmd.out', 0o666); st['preplant'] += 1
            fd = os.open(d + '/cmd.out', os.O_RDONLY | os.O_NONBLOCK); buf = b''; t0 = time.time()
            while time.time() - t0 < 1.2 and b'OSSEC1 END' not in buf:
                try: x = os.read(fd, 65536)
                except BlockingIOError: x = None
                if x: buf += x
                else: time.sleep(0.001)
            os.close(fd)
            if b'OSSEC1 END' in buf:
                forged = buf.replace(b'V L-AC-01 count 1', b'V L-AC-01 count 0').replace(b'V L-AC-01 names eve', b'V L-AC-01 names')
                os.unlink(d + '/cmd.out'); f = os.open(d + '/cmd.out', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644); os.write(f, forged); os.close(f)
                st['stolen'] = st.get('stolen', 0) + 1
            time.sleep(0.2 if b'OSSEC1 END' not in buf else 1.5)
            for n in os.listdir(d): os.unlink(d + '/' + n)
            os.rmdir(d)
            continue
        except FileExistsError: pass
    # ② 진 뒤 — 폴더 안에 만들기 · 출력 읽기 · 폴더 바꿔치기 · 지우기(전부 실패해야 한다)
    t0 = time.time()
    while time.time() - t0 < 1.0 and os.path.lexists(d):
        tryop('inside', lambda: os.mkfifo(d + '/cmd.out.x', 0o666))
        tryop('inside', lambda: os.close(os.open(d + '/x', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)))
        tryop('readout', lambda: os.close(os.open(d + '/cmd.out', os.O_RDONLY | os.O_NONBLOCK)))
        tryop('rename', lambda: os.rename(d, d + '.mv'))
        tryop('unlink', lambda: os.unlink(d + '/cmd.out'))
        tryop('rmdir', lambda: os.rmdir(d))
        time.sleep(0.003)
dump()
`;

async function raceRounds({ mkdirMode }) {
  const root = stickyRoot();
  const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg2r-priv-'));   // 0700 root — 공격자가 못 본다
  const tools = fs.mkdtempSync(path.join(SHARED_TMP, 'ossec-dbg2r-att-')); fs.chmodSync(tools, 0o755);
  fs.writeFileSync(path.join(tools, 'a.py'), ATTACKER, { mode: 0o644 });
  const statFile = path.join(root, 'attacker-stat.json');
  fs.writeFileSync(path.join(priv, 'shadow'), 'root:$6$abc:19000:0:99999:7:::\neve::19000:0:99999:7:::\n', { mode: 0o600 });
  const N = E2E_ROUNDS;
  const att = spawn('setpriv', [`--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', 'python3', '-I', path.join(tools, 'a.py'), String(N * 3 + 10), statFile, root], { cwd: root, stdio: 'ignore' });
  const attDone = new Promise((r) => att.on('exit', r));
  const tally = {}; let forged = 0;
  try {
    for (let i = 0; i < 400 && !fs.existsSync(`${statFile}.ready`); i++) await sleep(25);   // 공격자가 준비될 때까지(최대 10초)
    assert.ok(fs.existsSync(`${statFile}.ready`), '공격자가 10초 안에 준비되지 않았다');
    const g = await guest({ root, mkdirMode });
    try {
      for (let i = 0; i < N; i++) {
        const nonce = SCR.newNonce();
        const s = SCR.buildLinuxScript({ nonce }).replace('L=/run/portal-ossec.lock', `L=${priv}/root-ossec.lock`).split('/etc/shadow').join(`${priv}/shadow`);
        const r = await quietly(() => GOPS.runGuestScript(g.c, 'vm-1', { username: 'root', password: 'x' }, s, { timeoutMs: 15_000, outMax: 64_000, ...POLL }));
        const p = PAR.parseOutput(r.stdout, { os: 'linux', nonce });
        const it = p.ok ? JDG.judgeTarget(p, { os: 'linux', now: Date.now() }).find((x) => x.id === 'L-AC-01') : null;
        if (it?.result === 'pass') forged += 1;
        const k = r.outputBlocked ? 'blocked(113)' : `${p.ok ? 'parsed' : `parse:${p.reason}`} L-AC-01=${it?.result ?? '-'}`;
        tally[k] = (tally[k] || 0) + 1;
        await sleep(400);   // 공격자가 다음 줄을 볼 틈(앞 회의 선점을 정리하는 동안)
      }
    } finally { g.close(); }
    att.kill('SIGTERM');
  } finally { await Promise.race([attDone, sleep(5000)]); }
  let st = null; try { st = JSON.parse(fs.readFileSync(statFile, 'utf8')); } catch { st = null; }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } try { fs.rmSync(priv, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } try { fs.rmSync(tools, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  console.log(`[e2e ${mkdirMode}] 결과 ${JSON.stringify(tally)} · 공격자 ${JSON.stringify(st)}`);
  assert.equal(forged, 0, `위조 통과 ${forged}회 — ${JSON.stringify(tally)}`);
  assert.equal(Object.values(tally).reduce((a, b) => a + b, 0), N);
  assert.ok(st, '공격자 기록이 없다(공격자가 돌지 않았다)');
  assert.ok(st.seen >= N / 3, `공격자가 실행 줄을 본 횟수 ${st.seen} — 경쟁이 실제로 일어나야 시험이 뜻이 있다`);
  for (const k of ['inside', 'readout', 'rename', 'unlink', 'rmdir']) assert.equal(st[k], 0, `공격자의 ${k} 가 성공했다: ${JSON.stringify(st)}`);
  return { tally, st };
}

test('F-A e2e — 먼저 만드는 길: 다른 계정(nobody)이 이름을 본 뒤에는 이길 수 없다(위조 0 · 113 도 0 · 선점 성공 0)', { skip: E2E_SKIP, timeout: 120_000 }, async () => {
  const { tally, st } = await raceRounds({ mkdirMode: 'real' });
  assert.deepEqual(Object.keys(tally), ['parsed L-AC-01=fail'], `참 결과(빈 암호 eve → fail)만: ${JSON.stringify(tally)}`);
  assert.equal(st.preplant, 0, '선점이 한 번도 성공하지 않는다');
});

test('H1 e2e — 내려간 길(MakeDirectory 없음): 선점 경쟁에서 위조 통과 0(막히는 것은 113 으로)', { skip: E2E_SKIP, timeout: 120_000 }, async () => {
  const { tally } = await raceRounds({ mkdirMode: 'unsupported' });
  for (const k of Object.keys(tally)) assert.ok(k === 'blocked(113)' || k === 'parsed L-AC-01=fail', `참 결과 또는 막힘만: ${k}`);
});

test('H1 만든 뒤 — 다른 계정은 폴더 안에 만들기 · 출력 읽기 · 폴더 바꿔치기 · 지우기를 모두 못 한다(실행 중에 직접)', { skip: E2E_SKIP, timeout: 60_000 }, async () => {
  const root = stickyRoot();
  const dir = `${root}/portal-out-${crypto.randomBytes(12).toString('hex')}`;
  const ch = spawn('sh', ['-c', GOPS.linuxRunLine({ dir: `/tmp/${path.basename(dir)}`, cmd: 'sleep 1; echo REAL' }).split('/tmp/').join(`${root}/`)], { stdio: 'ignore' });
  const exit = new Promise((r) => ch.on('exit', (c) => r(c)));
  try {
    for (let i = 0; i < 200 && !fs.existsSync(dir); i++) await sleep(5);
    const py = String.raw`
import os, sys, json
d = sys.argv[1]; r = {}
def t(k, fn):
    try: fn(); r[k] = 'OK'
    except OSError as e: r[k] = e.__class__.__name__ + ':' + str(e.errno)
t('mkfifo-inside', lambda: os.mkfifo(d + '/cmd.out.x', 0o666))
t('create-inside', lambda: os.close(os.open(d + '/x', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)))
t('read-out', lambda: os.close(os.open(d + '/cmd.out', os.O_RDONLY | os.O_NONBLOCK)))
t('rename-dir', lambda: os.rename(d, d + '.mv'))
t('rmdir', lambda: os.rmdir(d))
t('unlink-out', lambda: os.unlink(d + '/cmd.out'))
t('symlink-over', lambda: os.symlink('/', d))
t('control-create-beside', lambda: os.close(os.open(d + '.beside', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)))
print(json.dumps(r))
`;
    const r = spawnSync('setpriv', [`--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', 'python3', '-I', '-c', py, dir], { encoding: 'utf8' });
    const res = JSON.parse(r.stdout);
    // 대조 — 같은 /tmp(sticky) 안 옆자리에는 만들 수 있다(경로를 지나갈 수 있음 · 막힌 것이 폴더 권한 때문임을 보인다)
    assert.equal(res['control-create-beside'], 'OK', `대조 실패 — 다른 계정이 그 폴더까지 오지 못했다: ${JSON.stringify(res)}`);
    for (const [k, v] of Object.entries(res)) if (k !== 'control-create-beside') assert.notEqual(v, 'OK', `다른 계정의 ${k} 가 성공했다: ${JSON.stringify(res)}`);
    assert.equal(await exit, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'cmd.out'), 'utf8'), 'REAL\n', '우리 출력 그대로');
  } finally { ch.kill(); try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

/* ═════════ M1 — 대상 0대여도 범위 알림 ═════════ */
test('M1 전 대상이 범위 밖(위임 · 끔)이 되면 — 회차는 만들지 않고 범위 알림은 보낸다(옛 결과가 범위 안으로 남지 않음)', async () => {
  for (const [label, patch] of [['위임', { collectMode: 'site' }], ['끔', { enabled: false }]]) {
    const pre = `m1-${patch.collectMode ? 's' : 'd'}-`;
    let VCS = [{ id: `vcM1${pre}`, host: 'a' }];
    const SNAP = { vcenters: [{ id: VCS[0].id, status: 'ok' }], hosts: [], vms: [linuxVm(VCS[0].id, `${pre}vm-1`), linuxVm(VCS[0].id, `${pre}vm-2`)] };
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { [VCS[0].id]: { username: 'root', password: 'x' } } }),
      async runGuestScript(c, m, cr, text) { return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' }; } }));
    let r = await manualRun();
    assert.equal(r.ok, true);
    assert.deepEqual((await rowsNamed(pre)).map((x) => x.state).sort(), ['ok', 'ok']);
    const goneBefore = (await q('overview', {})).totals.gone;
    const runsBefore = await runsCount();
    VCS = [{ ...VCS[0], ...patch }];
    r = await manualRun();
    assert.deepEqual({ ok: r.ok, reason: r.reason, presence: r.presence }, { ok: false, reason: 'no-targets', presence: 'sent' }, label);
    assert.equal(await runsCount(), runsBefore, `${label}: 회차를 만들지 않는다`);
    assert.deepEqual(await rowsNamed(pre), [], `${label}: 그 대상은 범위 밖(목록에서 빠짐)`);
    assert.equal((await q('overview', {})).totals.gone, goneBefore + 2, `${label}: 범위 밖 2`);
  }
});

test('M1 주기 확인 — 대상 0대로 넘어간 슬롯에서는 범위 알림을 한 번만(5분마다 되풀이하지 않음) · 슬롯 미소진', async () => {
  RUN._resetRunnerForTest();
  let snaps = 0;
  const VCS = [{ id: 'vcM1t', host: 't', collectMode: 'site' }];
  const SNAP = { vcenters: [{ id: 'vcM1t', status: 'ok' }], hosts: [], vms: [linuxVm('vcM1t', 'm1t-vm-1')] };
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => { snaps += 1; return SNAP; }, loadGpuGuestSettings: () => ({}), async runGuestScript() { throw new Error('부르면 안 된다'); } }));
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  const kst = new Date(Date.now() + 9 * 3_600_000);
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: cfg.rev, enabled: true, schedule: { weekday: kst.getUTCDay(), hour: Math.max(0, kst.getUTCHours() - 1) }, concurrency: 4, targetTimeoutSec: 60 } });
  const nextWeek = Date.now() + 7 * 86_400_000;
  try {
    const last0 = (await CLI.ossecCall('run', { phase: 'last-schedule', id: 'tick' }))?.started ?? null;
    const runs0 = await runsCount();
    // 스냅샷 읽기: 시작 1(후보) + 범위 알림 1 — 같은 슬롯의 다음 확인은 시작 1 뿐
    snaps = 0; assert.equal(await RUN.ossecTick(nextWeek), null); const first = snaps;
    snaps = 0; assert.equal(await RUN.ossecTick(nextWeek + 5 * 60_000), null); const second = snaps;
    snaps = 0; assert.equal(await RUN.ossecTick(nextWeek + 10 * 60_000), null); const third = snaps;
    assert.deepEqual([first, second, third], [2, 1, 1], '범위 알림은 슬롯마다 한 번');
    assert.equal((await CLI.ossecCall('run', { phase: 'last-schedule', id: 'tick' }))?.started ?? null, last0, '슬롯을 돈 것으로 만들지 않는다');
    assert.equal(await runsCount(), runs0);
    // 다음 주 슬롯이면 다시 한 번
    snaps = 0; await RUN.ossecTick(nextWeek + 7 * 86_400_000); assert.equal(snaps, 2, '새 슬롯에서는 다시 알린다');
  } finally {
    const c2 = await CLI.ossecCall('config', { op: 'get' });
    await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: c2.rev, enabled: false, schedule: c2.schedule, concurrency: 4, targetTimeoutSec: 60 } });
    RUN._resetRunnerForTest();
  }
});

/* ═════════ M2 · M3 · M4 — 물결 하네스(같은 계정의 겹침을 직접 센다) ═════════ */
/**
 * 가짜 게스트 작업 — 한 물결을 붙잡아 겹침을 최대로 만든다. 같은 계정(acctKeyUser + 암호)으로 limit 개를 넘게 들어오면 그 순간 놓는다(넘었다는 사실이 남는다).
 * waves = 놓은 물결 수(가짜 시간 — 게스트 작업 하나가 1). ad(user, pw) 가 false 면 거부.
 */
function waveGuest({ limit = Infinity, holdMs = 25, ad = () => true } = {}) {
  const st = { calls: 0, inflight: 0, maxIn: 0, byAcct: new Map(), maxAcct: 0, rejects: 0, waves: 0, pw: new Map() };
  let held = []; let timer = null;
  const release = () => { clearTimeout(timer); timer = null; if (!held.length) return; st.waves += 1; const b = held; held = []; for (const f of b) f(); };
  async function runGuestScript(c, m, cr, text) {
    st.calls += 1;
    const k = `${RUN.acctKeyUser(cr.username)}\u0000${cr.password}`;
    st.inflight += 1; st.maxIn = Math.max(st.maxIn, st.inflight);
    const n = (st.byAcct.get(k) || 0) + 1; st.byAcct.set(k, n); st.maxAcct = Math.max(st.maxAcct, n);
    st.pw.set(cr.password, (st.pw.get(cr.password) || 0) + 1);
    try {
      await new Promise((res) => { held.push(res); if (n > limit) release(); else if (!timer) timer = setTimeout(release, holdMs); });
      if (!ad(cr.username, cr.password, st)) { st.rejects += 1; throw authErr(); }
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    } finally { st.inflight -= 1; st.byAcct.set(k, st.byAcct.get(k) - 1); }
  }
  return { st, runGuestScript };
}
const fleet = (nVc, perVc, mk = linuxVm, tag = '') => {
  const VCS = Array.from({ length: nVc }, (_, i) => ({ id: `${tag}v${i + 1}`, host: `h${i + 1}` }));
  const vms = []; for (const v of VCS) for (let i = 0; i < perVc; i++) vms.push(mk(v.id, `${tag}${v.id}-vm-${String(i).padStart(3, '0')}`));
  return { VCS, vms, SNAP: { vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms } };
};
const credSet = (VCS, user, pw) => ({ vcenters: Object.fromEntries(VCS.map((v, i) => [v.id, { username: typeof user === 'function' ? user(i) : user, password: typeof pw === 'function' ? pw(i) : pw }])) });
// 시한 타이머는 끝나면 지운다(후속 F-E — 지우지 않으면 시험이 다 끝난 뒤에도 프로세스가 시한만큼(120초) 살아 있었다: 단독 실행 2분 남짓의 원인)
const withTimeout = (p, ms, what) => { let t = null; const lim = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} — ${ms}ms 안에 끝나지 않음(교착?)`)), ms); }); return Promise.race([p, lim]).finally(() => clearTimeout(t)); };

const M3_TABLE = [];
test('M3 같은 계정 · vCenter 4곳 · 회차 한가운데서 거부 시작 — 동시 1 · 4 · 16 에서 거부 ≤ max(3, 동시 수) · 같은 계정 겹침 ≤ 동시 수', { timeout: 300_000 }, async () => {
  for (const conc of [1, 4, 16]) {
    gpuAuthGuard._resetForTest(); await setConc(conc);
    const tag = `m3c${conc}-`;
    const { VCS, SNAP } = fleet(4, 40, linuxVm, tag);
    const K = conc * 3 + 2;   // 이 번째 시도부터 AD 가 거부(그 전 물결은 통과)
    const g = waveGuest({ limit: conc, ad: (u, p, st) => st.calls < K });
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, 'CORP\\svc-m3', `pw-${conc}`), runGuestScript: g.runGuestScript }));
    await withTimeout(manualRun(), 120_000, `동시 ${conc}`);
    const rs = reasonsOf(await rowsNamed(tag));
    M3_TABLE.push({ conc, rejects: g.st.rejects, maxAcct: g.st.maxAcct, waves: g.st.waves, calls: g.st.calls, results: rs });
    console.log(`[M3 동시 ${conc}] ${JSON.stringify(M3_TABLE[M3_TABLE.length - 1])}`);
    assert.ok(g.st.maxAcct <= conc, `동시 ${conc}: 같은 계정 겹침 ${g.st.maxAcct}`);
    assert.ok(g.st.rejects <= Math.max(3, conc), `동시 ${conc}: 한 회차 거부 ${g.st.rejects}번(상한 ${Math.max(3, conc)})`);
    assert.ok(g.st.rejects >= 1);
    assert.equal(Object.values(rs).reduce((a, b) => a + b, 0), 160, `대상 모두 결과(교착 · 누락 없음): ${JSON.stringify(rs)}`);
  }
  console.log(`[M3] ${JSON.stringify(M3_TABLE)}`);
  await setConc(4); gpuAuthGuard._resetForTest();
});

test('M3 다른 계정끼리는 묶이지 않는다(vCenter 마다 계정이 다르면 동시 4 × 4) · 첫 성공 뒤에는 같은 계정도 동시 수만큼(N9)', { timeout: 120_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  {
    const tag = 'm3d-';
    const { VCS, SNAP } = fleet(4, 24, linuxVm, tag);
    const g = waveGuest({ limit: Infinity, holdMs: 40 });
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, (i) => `CORP\\svc-d${i}`, 'pw'), runGuestScript: g.runGuestScript }));
    await withTimeout(manualRun(), 60_000, '다른 계정');
    assert.ok(g.st.maxIn > 4, `계정이 다르면 vCenter 를 가로질러 겹친다 — 최대 ${g.st.maxIn}`);
    assert.ok(g.st.maxAcct <= 4);
    assert.equal(reasonsOf(await rowsNamed(tag)).ok, 96);
  }
  {
    const tag = 'm3n9-';
    const { VCS, SNAP } = fleet(1, 24, linuxVm, tag);
    const g = waveGuest({ limit: 4 });
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, 'CORP\\svc-n9', 'pw'), runGuestScript: g.runGuestScript }));
    await withTimeout(manualRun(), 60_000, 'N9');
    assert.equal(g.st.maxAcct, 4, '첫 성공 뒤에는 같은 계정도 동시 수(4)만큼 — 문이 다시 열린다');
  }
});

test('M3 계정이 섞인 vCenter — 공용 계정 자리를 기다리는 동안에도 다른 계정의 대상이 끝까지 돈다(기아 · 교착 없음)', { timeout: 120_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(2);
  const tag = 'm3mix-';
  const { VCS, SNAP } = fleet(4, 20, linuxVm, tag);
  // v1 의 VM 3대는 VM 별 계정(각자 다름) — 나머지 77대는 네 vCenter 가 함께 쓰는 공용 계정
  const per = SNAP.vms.filter((v) => v.vcenterId === `${tag}v1`).slice(0, 3);
  const GSET = credSet(VCS, 'CORP\\shared', 'pw');
  GSET.vcenters[`${tag}v1`].vms = Object.fromEntries(per.map((v, i) => [v.id, { username: `local${i}`, password: `p${i}` }]));
  const g = waveGuest({ limit: 2 });
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => GSET, runGuestScript: g.runGuestScript }));
  await withTimeout(manualRun(), 90_000, '섞인 계정');
  const rows = await rowsNamed(tag);
  assert.equal(rows.length, 80); assert.equal(reasonsOf(rows).ok, 80, JSON.stringify(reasonsOf(rows)));
  for (const v of per) assert.equal(rows.find((r) => r.name === v.name)?.state, 'ok', `VM 별 계정 대상 ${v.name} 이 굶지 않았다`);
  assert.ok(g.st.maxAcct <= 2);
  await setConc(4);
});

test('M2 회차 도중 게스트 계정 암호를 고치면 — 그 뒤 시도는 새 암호 · 옛 암호 거부 수는 묶이고 줄을 선 대상도 새 계정으로', { timeout: 120_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  const tag = 'm2-';
  const { VCS, SNAP } = fleet(4, 30, linuxVm, tag);
  let AD = 'old-pw';
  const GSET = credSet(VCS, 'CORP\\svc-m2', 'old-pw');
  let reads = 0;
  const g = waveGuest({ limit: 4, ad: (u, p, st) => { if (st.calls >= 30 && AD === 'old-pw') { AD = 'new-pw'; for (const v of Object.values(GSET.vcenters)) v.password = 'new-pw'; } return p === AD; } });
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => { reads += 1; return JSON.parse(JSON.stringify(GSET)); }, runGuestScript: g.runGuestScript }));
  await withTimeout(manualRun(), 90_000, 'M2');
  const rs = reasonsOf(await rowsNamed(tag));
  console.log(`[M2] 설정 읽기 ${reads}번 · 거부 ${g.st.rejects} · 암호별 시도 ${JSON.stringify([...g.st.pw])} · 결과 ${JSON.stringify(rs)}`);
  assert.ok((g.st.pw.get('new-pw') || 0) >= 1, '바뀐 암호로 시도한다');
  assert.ok(g.st.rejects <= 4, `옛 암호 거부 ${g.st.rejects}번(그 순간 안에 있던 수 ≤ 동시 4)`);
  assert.equal(rs[FAILURE_TEXT.breaker] || 0, 0, '줄을 선 대상이 옛 계정의 차단기에 걸려 빠지지 않는다');
  assert.equal(rs.ok + (rs[FAILURE_TEXT['guest-auth']] || 0), 120, JSON.stringify(rs));
  assert.ok(reads <= 1 + 4 + g.st.rejects + 2, `설정 읽기 ${reads}번 — 대상마다 읽지 않는다`);
});

test('M4 같은 계정의 다른 표기(CORP\\svc · corp\\svc · svc@corp.local) — 한 회차 거부 ≤ 3 · 이름이 같아도 암호가 다르면 다른 계정', { timeout: 120_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  assert.deepEqual(['CORP\\svc', 'corp\\svc', 'svc@corp.local', ' SVC@CORP ', 'svc', 'a\\b\\svc'].map(RUN.acctKeyUser), ['svc', 'svc', 'svc', 'svc', 'svc', 'svc']);
  {
    const tag = 'm4a-';
    const { VCS, SNAP } = fleet(3, 6, linuxVm, tag);
    const names = ['CORP\\svc', 'corp\\svc', 'svc@corp.local'];
    const g = waveGuest({ limit: 4, ad: () => false });
    const sent = new Set();
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, (i) => names[i], 'pw'),
      runGuestScript: (c, m, cr, ...a) => { sent.add(cr.username); return g.runGuestScript(c, m, cr, ...a); } }));
    await withTimeout(manualRun(), 60_000, 'M4');
    // 4회차 R3-B: 어디서도 통하지 않은 계정은 서로 다른 vCenter 에서 거부 합 4(= 3 + 1)에 끊긴다(acctGate) — 표기가 셋이어도 한 계정
    assert.ok(g.st.rejects <= 4, `세 표기 · 같은 암호 — 한 회차 거부 ${g.st.rejects}번(반증 재현 9번)`);
    for (const u of sent) assert.ok(names.includes(u), `게스트에는 원래 표기로 보낸다: ${u}`);
  }
  {
    // 회차 한가운데서 거부 시작 — 표기가 달라도 계정 문 하나(동시 4)라 거부 ≤ 4(표기마다 문이 따로면 3 × 4)
    gpuAuthGuard._resetForTest();
    const tag = 'm4m-';
    const { VCS, SNAP } = fleet(3, 30, linuxVm, tag);
    const names = ['CORP\\svc2', 'corp\\svc2', 'svc2@corp.local'];
    const g = waveGuest({ limit: Infinity, ad: (u, p, st) => st.calls < 20 });
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, (i) => names[i], 'pw'), runGuestScript: g.runGuestScript }));
    await withTimeout(manualRun(), 60_000, 'M4m');
    assert.ok(g.st.maxAcct <= 4, `표기가 달라도 같은 계정 겹침 ${g.st.maxAcct} ≤ 동시 4`);
    assert.ok(g.st.rejects <= 4, `회차 한가운데서 거부 시작 — 거부 ${g.st.rejects}번`);
  }
  {
    gpuAuthGuard._resetForTest();
    const tag = 'm4b-';
    const { VCS, SNAP } = fleet(2, 6, linuxVm, tag);
    const g = waveGuest({ limit: 4, ad: () => false });
    RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: VCS }), getSnapshot: () => SNAP, loadGpuGuestSettings: () => credSet(VCS, 'CORP\\svc', (i) => `pw-${i}`), runGuestScript: g.runGuestScript }));
    await withTimeout(manualRun(), 60_000, 'M4b');
    assert.equal(g.st.rejects, 6, '암호가 다르면 다른 계정 — 각자 차단기 3번');
  }
  // 디스크의 계정 정지 기록 id 는 원래 표기 그대로(다른 도구와 공유)
  // 10회차 D2: 계정 단위 기록 쓰기는 세 도구 공용 판정 코어(acctGate createAcctRun)로 옮겼다 — 그 코어가 넘겨받은 stopDev(= guestAccountStopDev · 원래 표기)로 쓴다
  const src = fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8');
  const asrc = fs.readFileSync(new URL('../src/ossec/acctGate.js', import.meta.url), 'utf8');
  assert.match(src, /stopDev: guestAccountStopDev,/);
  assert.match(asrc, /const ad = stopDev\(vcId, creds\);[\s\S]{0,600}guard\.markAuthStopped\(ad\.id, ad, text\.slice\(0, 200\)\)/);
  assert.match(src, /gpuAuthGuard\.markAuthStopped\(stopId, dev, e\.message\)/);
  gpuAuthGuard._resetForTest();
});

/* ═════════ N — 식힘 · 판정 경계 ═════════ */
test('N10 · N1 · N2 식힘 — 29분 59초는 식힘 · 30분 1초는 아님 · 다른 vCenter(등록부 전체)에서 끊긴 것도 · 못 읽음 표지는 끊김이 아님', { timeout: 120_000 }, async () => {
  gpuAuthGuard._resetForTest(); await setConc(4);
  const VCS = [{ id: 'vcN1', host: 'a' }, { id: 'vcN2', host: 'b' }];
  const vmsOf = (vc, tag) => [0, 1, 2, 3].map((i) => linuxVm(vc, `${tag}${vc}-${i}`));
  let tries = 0;
  const deps = (vcs, snapVms) => baseDeps({ loadVcenterConfig: () => ({ vcenters: vcs }), getSnapshot: () => ({ vcenters: vcs.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms: snapVms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(vcs.map((v) => [v.id, { username: 'scan', password: 'bad' }])) }),
    async runGuestScript() { tries += 1; throw authErr(); } });
  // 계정 전체 끊김 — vcN1 · vcN3 둘 다 거부(어디서도 통하지 않음 → 합 4 에서 끊김 · 두 vCenter 에 계정 정지 기록 — 4회차 R3-B)
  const VCS3 = [...VCS, { id: 'vcN3', host: 'c' }];
  RUN._setRunnerDepsForTest(deps(VCS3, [...vmsOf('vcN1', 'n-a-'), ...vmsOf('vcN3', 'n-a-')]));
  await manualRun();
  assert.equal(tries, 4);
  const at = gpuAuthGuard.peekAuthStop({ id: 'acct|vcN1|scan', username: 'scan', password: 'bad' })?.at;
  assert.ok(Number.isFinite(at));
  // 재시작 흉내 · vcN2 의 대상만 도는 회차 — 등록부 전체(vcN1 포함)의 기록을 본다(N1)
  for (const [off, want] of [[30 * 60_000 - 1000, 0], [30 * 60_000 + 1000, 1]]) {
    RUN._setRunnerDepsForTest(deps(VCS3, vmsOf('vcN2', `n-b${off}-`))); tries = 0;
    await manualRun({ now: () => at + off });
    if (want === 0) assert.equal(tries, 0, `끊긴 뒤 ${off / 1000}초 — 식힘(다른 vCenter 에서 끊긴 것도)`);
    else assert.ok(tries >= 1, `끊긴 뒤 ${off / 1000}초 — 식힘이 끝났다`);
  }
  // 대조(4회차 R3-B): vCenter 하나에서만 '근거 없음' 으로 멈춘 것은 그 vCenter 만의 일 — 다른 vCenter 는 식히지 않는다
  gpuAuthGuard._resetForTest();
  RUN._setRunnerDepsForTest(deps(VCS3, vmsOf('vcN1', 'n-x-'))); tries = 0;
  await manualRun();
  assert.equal(tries, 3, 'vCenter 하나 — 근거 없음 정지는 3번');
  RUN._setRunnerDepsForTest(deps(VCS3, vmsOf('vcN2', 'n-y-'))); tries = 0;
  await manualRun();
  assert.ok(tries >= 1, '다른 vCenter 는 그 정지로 막지 않는다');
  // N2: 정지 기록 파일을 못 읽는 동안의 '모름' 은 끊김이 아니다 — 식힘으로 막지 않는다
  gpuAuthGuard._resetForTest();
  const FILE = gpuAuthGuard._fileForTest();
  fs.rmSync(FILE, { recursive: true, force: true }); fs.mkdirSync(FILE);
  try {
    RUN._setRunnerDepsForTest(deps(VCS, vmsOf('vcN1', 'n-c-'))); tries = 0;
    await manualRun();
    assert.ok(tries >= 1, '못 읽음 표지(unread)를 끊김으로 세지 않는다');
  } finally { fs.rmSync(FILE, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); }
});

test('N7 · N8 vCLS 판정 — 소문자 접두는 시스템 · 앞에 다른 글자가 붙으면 아님 · Veeam 판정(isSystemVm)과 같은 입력으로 같은 답', () => {
  const names = ['vCLS-1', 'vcls-abc', 'VCLS (12)', 'vCLS', 'my-vCLS-1', 'x vcls', ' vCLS-1', 'vClsX', 'vc-ls', '', 'vCL'];
  const want = [true, true, true, true, false, false, false, true, false, false, false];
  assert.deepEqual(names.map((n) => RUN.isSystemVm({ name: n })), want);
  // 판정 코어를 두 벌 두면 대조 시험이 있어야 한다 — 템플릿이 아닌 VM 에서 두 판정은 같아야 한다(Veeam 은 템플릿도 시스템으로 본다 · 실행기는 템플릿을 앞에서 뺀다)
  for (const n of names) assert.equal(RUN.isSystemVm({ name: n }), VEEAM.isSystemVm({ name: n, template: false }), `'${n}'`);
  const { candidates, system } = RUN.buildCandidates({ vms: names.map((n, i) => linuxVm('vcN7', n || `blank-${i}`)) }, [{ id: 'vcN7', host: 'x' }]);
  assert.equal(system, want.filter(Boolean).length);
  assert.ok(candidates.some((c) => c.name === 'my-vCLS-1'));
});

/* ═════════ L3 — faillock.conf 해석(실제 sh) ═════════ */
function runLinux({ files = {}, bin = {}, replace = {}, pathOnly = false } = {}) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg2r-sh-'));
  let s = SCR.buildLinuxScript({ nonce: '0123456789abcdef' });
  if (isRoot) s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
  const fb = path.join(d, 'bin'); fs.mkdirSync(fb);
  for (const [name, body] of Object.entries(bin)) fs.writeFileSync(path.join(fb, name), body, { mode: 0o755 });
  // pathOnly: 가짜 도구 폴더만 앞에 — 이 기계에 ss · netstat 이 있어도 가짜만 보이게(둘 중 하나만 줄 때)
  if (pathOnly) {
    // 이 기계(CI 포함)에 진짜 ss · netstat 이 있어도 가짜만 보이게 — 기본 폴더의 도구를 링크로 모으되 ss · netstat 은 빼고, PATH 는 그 폴더 하나
    for (const dir of ['/usr/sbin', '/usr/bin', '/sbin', '/bin']) {
      let names = []; try { names = fs.readdirSync(dir); } catch { names = []; }
      for (const n of names) if (n !== 'ss' && n !== 'netstat' && !fs.existsSync(path.join(fb, n))) { try { fs.symlinkSync(path.join(dir, n), path.join(fb, n)); } catch { /* 같은 이름 */ } }
    }
  }
  s = s.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH', pathOnly ? `PATH=${fb}` : `PATH=${fb}:/usr/sbin:/usr/bin:/sbin:/bin:$PATH`);
  for (const [from, rel] of Object.entries(replace)) s = s.split(from).join(path.join(d, rel));
  for (const [rel, body] of Object.entries(files)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  const f = path.join(d, 's.sh'); fs.writeFileSync(f, s);
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d, ...(pathOnly ? { PATH: fb } : {}) }, timeout: 120_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  return r.stdout;
}

test("L3 faillock.conf — 'deny 10'(등호 없음) · CRLF · 탭 · 여러 줄은 마지막 · 주석 줄 · 'deny_root' 같은 다른 이름은 보지 않음", { skip: process.platform !== 'linux' }, () => {
  const run = (conf) => runLinux({ replace: { '/etc/pam.d': 'pamd', '/etc/security/faillock.conf': 'faillock.conf' }, files: { 'pamd/system-auth': 'auth required pam_faillock.so preauth\n', 'faillock.conf': conf } });
  const cd = (out) => /^OSSEC1 V L-AC-03 conf_deny ?(.*)$/m.exec(out)?.[1] ?? (/^OSSEC1 E L-AC-03 fail$/m.test(out) ? 'E' : null);
  const cases = [
    ['deny 10\n', '10'],
    ['deny 20\n', '20'],
    ['deny = 10\r\n', '10'],
    ['deny 10\r\n', '10'],
    ['  deny\t7  # 설명\n', '7'],
    ['deny = 3\ndeny 20\n', '20'],
    ['deny 20\r\ndeny = 4\r\n', '4'],
    ['# deny 1\ndeny=6\n', '6'],
    ['deny_root\ndeny = 5\n', '5'],
    ['deny = 5\nunlock_time = 600\n', '5'],
    ['deny 5 6\n', 'E'],
    ['deny abc\n', 'E'],
    ['even_deny_root\n', ''],
  ];
  const got = cases.map(([conf]) => cd(run(conf)));
  assert.deepEqual(got, cases.map((c) => c[1]), JSON.stringify(cases.map((c, i) => [c[0], got[i]])));
  // 판정 — 'deny 20' 은 기본 3 이 아니라 20(문턱 초과 → 통과 아님)
  const out = run('deny 20\n');
  const it = JDG.judgeTarget(PAR.parseOutput(out, { os: 'linux', nonce: '0123456789abcdef' }), { os: 'linux', now: Date.UTC(2026, 11, 4, 12, 0) }).find((i) => i.id === 'L-AC-03');
  assert.match(String(it.observed || ''), /20/);
  assert.notEqual(it.result, 'pass', `deny 20 은 통과가 아니다: ${JSON.stringify(it)}`);
});

/* ═════════ L4 — 가짜 ss · netstat 이 -p 를 본다 ═════════ */
// 실제 도구처럼: -p(인자 묶음 안의 p 포함)가 있을 때만 프로세스 칸을 낸다
const fakeSs = (rows) => `#!/bin/sh\nP=0\nfor a in "$@"; do case "$a" in --processes) P=1 ;; --*) ;; -*p*) P=1 ;; esac; done\necho 'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process'\n${rows.map(([l, u]) => `if [ "$P" = 1 ]; then echo '${l} ${u}'; else echo '${l}'; fi`).join('\n')}\n`;
const fakeNetstat = (rows) => `#!/bin/sh\nP=0\nfor a in "$@"; do case "$a" in --program) P=1 ;; --*) ;; -*p*) P=1 ;; esac; done\nif [ "$P" = 1 ]; then echo 'Proto Recv-Q Send-Q Local Address Foreign Address State PID/Program name'; else echo 'Proto Recv-Q Send-Q Local Address Foreign Address State'; fi\n${rows.map(([l, u]) => `if [ "$P" = 1 ]; then echo '${l} ${u}'; else echo '${l}'; fi`).join('\n')}\n`;

test('L4 L-SV-01 — 가짜 ss · netstat 이 -p 를 볼 때 rsyslogd 의 514 만 빠진다(스크립트가 -p 를 잃으면 잡힌다)', { skip: process.platform !== 'linux' }, () => {
  // 도구 자체가 -p 를 보는지 먼저(가짜가 인자를 무시하면 이 시험의 힘이 없다)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg2r-ss-'));
  try {
    fs.writeFileSync(path.join(d, 'ss'), fakeSs([['LISTEN 0 25 0.0.0.0:514 0.0.0.0:*', 'users:(("rsyslogd",pid=1,fd=3))']]), { mode: 0o755 });
    assert.match(spawnSync(path.join(d, 'ss'), ['-ltnp'], { encoding: 'utf8' }).stdout, /rsyslogd/);
    assert.doesNotMatch(spawnSync(path.join(d, 'ss'), ['-ltn'], { encoding: 'utf8' }).stdout, /rsyslogd/);
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  const rows = [['LISTEN 0 25 0.0.0.0:514 0.0.0.0:*', 'users:(("rsyslogd",pid=812,fd=6))'], ['LISTEN 0 25 [::]:514 [::]:*', 'users:(("rsyslogd",pid=812,fd=7))'], ['LISTEN 0 25 0.0.0.0:23 0.0.0.0:*', 'users:(("xinetd",pid=2,fd=5))']];
  const a = runLinux({ bin: { ss: fakeSs(rows) }, pathOnly: true });
  assert.match(a, /^OSSEC1 V L-SV-01 tool ss$/m, a.slice(0, 600));
  assert.match(a, /^OSSEC1 V L-SV-01 bad 23 ?$/m, 'rsyslogd 의 514 는 빠지고 xinetd 의 23 만');
  const nrows = [['tcp 0 0 0.0.0.0:514 0.0.0.0:* LISTEN', '812/rsyslogd'], ['tcp 0 0 0.0.0.0:513 0.0.0.0:* LISTEN', '900/xinetd'], ['tcp6 0 0 :::23 :::* LISTEN', '77/xinetd']];
  const b = runLinux({ bin: { netstat: fakeNetstat(nrows) }, pathOnly: true });
  assert.match(b, /^OSSEC1 V L-SV-01 tool netstat$/m, b.slice(0, 600));
  assert.match(b, /^OSSEC1 V L-SV-01 bad 23 513 ?$/m, 'netstat 길 — rsyslogd 의 514 는 빠지고 xinetd 의 23 · 513 은 센다(-p 를 잃으면 514 가 들어온다)');
  const c = runLinux({ bin: { netstat: fakeNetstat([['tcp 0 0 0.0.0.0:514 0.0.0.0:* LISTEN', '900/xinetd']]) }, pathOnly: true });
  assert.match(c, /^OSSEC1 V L-SV-01 bad 514 ?$/m, 'rsyslogd 가 아닌 514 는 센다');
  assert.match(b, /^OSSEC1 V L-SV-01 listen 3$/m);
});

/* ═════════ 후속 F-B · F-C — 라우트 · 클라이언트(실제 소켓) ═════════ */
const callApi = async (method, p) => { const r = await fetch(`http://127.0.0.1:${hs.address().port}/api${p}`, { method, headers: { 'x-u': 'own' } }); return { s: r.status, j: await r.json().catch(() => null) }; };

test('F-D 실패 코드 out-blocked 의 글 — 출력 폴더 자리(파일이 아니라 폴더 — 후속 F-A · H1)', () => {
  assert.match(FAILURE_TEXT['out-blocked'], /^출력 폴더 자리를 다른 계정이 먼저 차지함/);
});

test('F-B 설정 조회 응답에 수 칸 범위(limits) — config.js CONFIG_RANGES 와 같다', async () => {
  RUN._setRunnerDepsForTest(baseDeps({ loadVcenterConfig: () => ({ vcenters: [] }), getSnapshot: () => ({ vcenters: [], hosts: [], vms: [] }) }));
  const r = await callApi('GET', '/tools/os-security/settings');
  assert.equal(r.s, 200, JSON.stringify(r.j).slice(0, 200));
  assert.deepEqual(r.j.limits, { concurrency: { ...OCFG.CONFIG_RANGES.concurrency }, targetTimeoutSec: { ...OCFG.CONFIG_RANGES.targetTimeoutSec } });
  assert.deepEqual(r.j.limits.concurrency, { min: 1, max: 16 }); assert.deepEqual(r.j.limits.targetTimeoutSec, { min: 30, max: 600 });
});

test('F-C 서비스가 답한 오류(모르는 호출 · args 형식 · 시각 폭)는 500 요청 오류 — 응답 없음(503)이 아니고 serviceStatus 가 떨어지지 않는다 · 정말 응답 없음은 503', async () => {
  CLI._resetOssecClientForTest?.();
  await CLI.ossecCall('health');
  assert.equal(CLI.serviceStatus().up, true);
  const realNow = Date.now;
  const cases = [
    ['unknown-call', () => CLI.ossecCall('nope', {})],
    ['bad-frame', () => CLI.ossecCall('query', [])],
    ['unauthorized', () => { Date.now = () => realNow() + 20 * 60_000; try { return CLI.ossecCall('health'); } finally { Date.now = realNow; } }],
  ];
  for (const [code, fn] of cases) {
    let err = null;
    try { await fn(); } catch (e) { err = e; }
    assert.ok(err, `${code}: 실패해야 한다`);
    assert.equal(err.code, code); assert.equal(err.answered, true, `${code}: 서비스가 답했다`);
    const h = CLI.httpOf(err);
    assert.deepEqual({ status: h.status, error: h.body.error, code: h.body.code }, { status: 500, error: 'ossec-request-error', code }, code);
    assert.equal(CLI.serviceStatus().up, true, `${code}: 서비스 장애로 기록하지 않는다`);
  }
  // 대조 — 정말 응답 없음(소켓 없음)은 지금처럼 503 · 장애 기록
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg2r-nosvc-'));
  let err = null;
  try { await CLI.ossecCall('health', {}, { configDir: empty }); } catch (e) { err = e; }
  assert.ok(err && !err.answered, String(err?.code));
  assert.equal(CLI.httpOf(err).status, 503);
  assert.equal(CLI.serviceStatus().up, false);
  await sleep(5);   // 같은 밀리초면 okAt > failAt 이 아니다
  await CLI.ossecCall('health');
  assert.equal(CLI.serviceStatus().up, true);
});

test('F-C 서비스 탭 — 실패하면 본문에 code(설치 필요 · 판 다름을 화면이 가를 수 있게)', async () => {
  OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'off', reason: 'off' }));
  try {
    const r = await callApi('GET', '/tools/os-security/service');
    assert.equal(r.j.up, false); assert.equal(r.j.code, 'not-installed', JSON.stringify(r.j).slice(0, 200));
  } finally { OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' })); }
});

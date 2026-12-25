/**
 * test/focusMonBenchSafe3121.test.js — 디스크 속도 측정의 안전 줄을 하나씩 고정한다(반증 2026-12-22 — 지워도 통과하던 줄 22곳 · 결함 11건).
 *  가 = 원격 실행 파일(잠금 · 상속 · 간격 · 시한 · 끝나지 않는 프로그램)  나 = 쓰기 자리  다 = 재는 디스크 고르기  라 = 준비 확인(볼 수 없는 것은 모름)  마 = 중앙 · 엣지  바 = 화면 글
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openRawDb } from './_rawDb.js';

process.env.DATA_SOURCE = 'mock';
const K = await import('../src/focusmon/bench/bundle.js');
const P = await import('../src/focusmon/bench/parse.js');
const B = await import('../src/focusmon/bench/service.js');
const L = await import('../src/focusmon/bench/live.js');
const D = await import('../src/focusmon/bench/mock.js');
const E = await import('../src/agent/focusMonBench.js');
const db = await import('../src/focusmon/db.js');
const { DEMO_TARGETS } = await import('../src/focusmon/mock.js');
const { config } = await import('../src/config.js');
const W = await import('../../web/src/views/tools/focusMonBenchText.js');
const { makeBox } = await import('./_diskBenchBox.js');

const TMP = fs.mkdtempSync(path.join(process.getuid() === 0 ? '/tmp' : os.tmpdir(), 'fmbsafe3121-'));   // root 로 돌면 준비 확인을 nobody 로 돌린다 — 그 계정이 지나갈 수 있는 자리
 after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const box = makeBox(TMP);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(40); } return false; };
const parse = (x) => P.parseRun(x.stdout.split('\n'));
const wrote = (b) => b.fio().filter((l) => /--rw=\S*write/.test(l));
const edit = (b, name, fn) => { const f = path.join(b.d, 'bin', name); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };
const pidOf = (b) => fs.readFileSync(path.join(b.d, 'run.pid'), 'utf8').trim().split('\n').map((l) => Number(l.split(' ')[0]));
const kill = (p, s) => { try { process.kill(p, s); } catch { /* 이미 끝남 */ } };

/* ── 가 ── */
test('가 실행 파일만 강제로 죽어도 — 도는 측정이 끝날 때까지 새 실행을 막고 · 준비 확인은 도는 중이라 하고 · 간격도 남는다', async () => {
  const b = box(); edit(b, 'fio', (t) => t.replace('case "$*" in *write*) echo', 'exec /bin/sleep 25; case "$*" in *write*) echo'));
  const c = b.spawn('quick'); let out = ''; c.stdout.on('data', (x) => { out += x; }); assert.ok(await until(() => / STEP sda rseq/.test(out) && pidOf(b).length === 2), out);
  assert.equal(b.ready().running, true); const [me, child] = pidOf(b); assert.equal(me, c.pid);
  assert.equal(parse(b.run('quick')).err, 'running', '도는 동안 두 번째 실행은 거절'); assert.equal(pidOf(b).length, 2, '거절된 실행이 번호 파일을 지우지 않는다');
  kill(me, 'SIGKILL'); await until(() => c.signalCode); assert.equal(parse(b.run('quick')).err, 'running', '측정이 잠금을 물려받았다'); assert.equal(b.ready().running, true);
  kill(child, 'SIGTERM'); let next; assert.ok(await until(() => { next = parse(b.run('quick')); return next.err !== 'running'; })); assert.equal(P.runOutcome(next), 'recent', '시작할 때 이미 적었다'); assert.equal(b.ready().running, false);
});
test('가 KILL 로도 끝나지 않는 측정 — 끝났다고 하지 않는다', async () => {
  const b = box(); b.sh('timeout', 'case "$*" in *"nice -n 19"*) trap "" TERM; exec /bin/sleep 25 ;; *) exec /usr/bin/timeout "$@" ;; esac');
  const c = b.spawn('quick'); let out = ''; c.stdout.on('data', (x) => { out += x; }); assert.ok(await until(() => / STEP sda rseq/.test(out) && pidOf(b).length === 2)); const ended = new Promise((r) => { c.stdout.on('end', r); }); kill(c.pid, 'SIGTERM'); await Promise.race([ended, wait(15_000)]);
  const r = P.parseRun(out.split('\n')); assert.equal(r.ended, true); assert.equal(r.alive, true); const [left] = pidOf(b); assert.equal(b.ready().running, true); assert.equal(parse(b.run('quick')).err, 'running');
  assert.match(W.afterText({ alive: true, clean: true }), /아직 끝나지 않고/); kill(left, 'SIGKILL'); assert.ok(await until(() => b.ready().running === false));
});
test('가 TERM 을 듣지 않는 측정은 5초 뒤 KILL 로 끝낸다', async () => {
  const b = box(); edit(b, 'sleep', (t) => t.replace('/bin/sleep 0.1', '/bin/sleep 1')); edit(b, 'fio', (t) => t.replace('case "$*" in *write*) echo', 'trap "" TERM; exec /bin/sleep 25; case "$*" in *write*) echo'));
  const c = b.spawn('quick'); let out = ''; c.stdout.on('data', (x) => { out += x; }); assert.ok(await until(() => / STEP sda rseq/.test(out))); await wait(300); const ended = new Promise((r) => { c.stdout.on('end', r); }); kill(c.pid, 'SIGTERM'); await Promise.race([ended, wait(15_000)]);
  const r = P.parseRun(out.split('\n')); assert.equal(r.ended, true); assert.equal(r.alive, false); assert.equal(r.clean, true); assert.equal(fs.existsSync(path.join(b.d, 'run.pid')), false);
});
test('가 시한이 다 되면 다음 단계를 시작하지 않는다', () => { const b = box({ limit: 5 }); assert.equal(P.runOutcome(parse(b.run('quick'))), 'timeout'); assert.deepEqual(b.fio(), []); });

/* ── 나 ── */
test('나 표준(읽기)은 쓰기 자리가 있어도 쓰지 않는다', () => { const b = box({ conf: 'write_dirs = @DATA@\n' }); const r = parse(b.run('read')); assert.equal(P.runOutcome(r), 'done'); assert.equal(b.fio().length, 7); assert.deepEqual(wrote(b), []); assert.deepEqual(r.plan[0].items, ['rseq', 'rr1', 'rr32']); });
test('나 위쪽 폴더를 남이 쓸 수 있거나 · 전용 폴더가 심링크거나 · 20% 가 안 남으면 쓰지 않는다', () => {
  const o = box(); const up = path.join(o.d, 'open'); fs.mkdirSync(path.join(up, 'w'), { recursive: true }); fs.chmodSync(up, 0o777); fs.writeFileSync(path.join(o.d, 'conf'), `write_dirs = ${up}/w\n`); assert.equal(parse(o.run('write')).wdirs[0].state, 'owner'); assert.deepEqual(wrote(o), []);
  const s = box({ conf: 'write_dirs = @DATA@\n' }); const to = path.join(s.d, 'elsewhere'); fs.mkdirSync(to); fs.writeFileSync(path.join(to, 'bench.x.dat'), 'x'); fs.symlinkSync(to, path.join(s.data, '.dvc-disk-bench')); assert.equal(parse(s.run('write')).wdirs[0].state, 'folder'); assert.deepEqual(wrote(s), []); assert.ok(fs.existsSync(path.join(to, 'bench.x.dat')), '심링크 너머의 파일을 지우지 않는다');
  const p = box({ conf: 'write_dirs = @DATA@\n', avail: 150_000_000 }); assert.equal(parse(p.run('write')).wdirs[0].state, 'space'); assert.deepEqual(wrote(p), []);
});
test('나 믿을 수 없는 자리의 임시 파일은 지우지 않고 남았다고 말한다', () => {
  const b = box({ conf: 'write_dirs = @DATA@\n' }); const F = path.join(b.data, '.dvc-disk-bench'); fs.mkdirSync(F); fs.writeFileSync(path.join(F, 'bench.a.dat'), 'x'.repeat(50)); fs.chmodSync(b.data, 0o777); const r = parse(b.run('write', 'clean\n')); assert.deepEqual(r.left, [{ dir: b.data, before: 50, after: 50 }]); assert.ok(fs.existsSync(path.join(F, 'bench.a.dat')));
});
test('나 쓰기 직전에 여유를 다시 본다', () => {
  const b = box({ conf: 'write_dirs = @DATA@\n' }); const n = path.join(b.d, 'dfn'); b.sh('df', `echo x >> ${n}; echo H; if [ "$(wc -l < ${n})" -le 2 ]; then echo "/dev/sda1 1000000000 0 900000000 0% /"; else echo "/dev/sda1 1000000000 0 1000 0% /"; fi`);
  const r = parse(b.run('write')); assert.ok(r.plan[0].items.includes('wseq')); assert.equal(r.wdirs[0].state, 'space'); assert.deepEqual(wrote(b), []);
});

/* ── 다 ── */
test('다 다중 경로 아래 디스크는 재지 않는다 · 바쁨을 못 읽으면 시작하지 않는다 · 바쁨 값은 실제 비율이다', () => {
  const m = box(); fs.mkdirSync(path.join(m.d, 'sys/block/sda/holders/dm-0'), { recursive: true }); fs.mkdirSync(path.join(m.d, 'sys/block/dm-0/dm'), { recursive: true }); fs.writeFileSync(path.join(m.d, 'sys/block/dm-0/dm/uuid'), 'mpath-3600\n'); assert.equal(parse(m.run('quick')).skips.sda, 'san'); assert.deepEqual(m.fio(), []);
  const n = box(); n.sh('diskstats', 'echo "8 16 sdz 1 0 0 0 0 0 0 0 0 1000 0"'); assert.equal(P.runOutcome(parse(n.run('quick'))), 'nobusy'); assert.deepEqual(n.fio(), []);
  const h = box({ busy: 40, realSample: true }); const r = parse(h.run('quick')); assert.equal(P.runOutcome(r), 'busy'); assert.ok(r.busy >= 25 && r.busy <= 41, `바쁨 ${r.busy}`);
});
test('다 남이 고칠 수 있는 RAID 도구는 root 로 부르지 않는다', () => {
  for (const [mode, want] of [[0o755, true], [0o777, false]]) { const b = box(); const mark = path.join(b.d, 'called'); b.sh('perccli64', `: > ${mark}`); fs.chmodSync(path.join(b.d, 'bin/perccli64'), mode); assert.equal(P.runOutcome(parse(b.run('quick'))), 'done'); assert.equal(fs.existsSync(mark), want, mode.toString(8)); }
});
test('다 LUN 이 많은 서버 — 로컬 디스크를 말없이 버리지 않고 · 뺀 수를 밝힌다', () => {
  const b = box({ conf: 'skip_devices = sdz\n' }); const al = 'abcdefghijklmnopqrstuvwxyz'; const names = []; for (const x of 'abcdefg') for (const y of al) names.push(`sd${x}${y}`); names.push('sdz', 'nvme0n1');
  for (const n of names) { fs.mkdirSync(path.join(b.d, 'sys/block', n), { recursive: true }); fs.writeFileSync(path.join(b.d, 'sys/block', n, 'size'), `${8 * 2 ** 21}\n`); }
  const luns = names.filter((n) => /^sd..$/.test(n)); assert.equal(luns.length, 182); const list = path.join(b.d, 'l'); fs.writeFileSync(`${list}1`, ['sda sas', ...luns.map((n) => `${n} fc`), 'sdz sas', 'nvme0n1 '].join('\n')); fs.writeFileSync(`${list}2`, [...luns.map((n) => `NAME="${n}" MODEL="LUN" SIZE="1" ROTA="0" TRAN="fc"`), 'NAME="sda" MODEL="X1" SIZE="1" ROTA="0" TRAN="sas"', 'NAME="nvme0n1" MODEL="P5600" SIZE="1" ROTA="0" TRAN=""'].join('\n'));
  edit(b, 'lsblk', () => `#!/bin/sh\ncase "$*" in *NAME,MODEL*) cat ${list}2 ;; *NAME,TRAN*) cat ${list}1 ;; *NAME,TYPE*) echo 'sda disk' ;; esac\n`); b.sh('diskstats', 'for d in sda sdz nvme0n1; do echo "8 0 $d 1 0 0 0 0 0 0 0 0 1000 0"; done');
  const r = parse(b.run('quick')); assert.equal(P.runOutcome(r), 'done'); assert.deepEqual(r.plan.map((x) => x.dev), ['nvme0n1', 'sda']); assert.equal(r.skips.sdz, 'conf'); assert.equal(r.cut, 58); const nv = r.disks.find((d) => d.dev === 'nvme0n1'); assert.equal(nv.model, 'P5600'); assert.equal(nv.conf, '단독 · NVMe', 'RHEL 7 의 lsblk 는 NVMe 의 TRAN 을 비워 둔다');
  const q = b.ready(); assert.equal(q.ended, true); assert.equal(q.conf, 'ok'); assert.equal(q.cut, 58); assert.equal(q.disks.length, 128); assert.deepEqual(q.disks.filter((d) => !d.skip).map((d) => `${d.dev} ${d.model}`).sort(), ['nvme0n1 P5600', 'sda X1']); assert.notEqual(P.readyInfo(q).busy, null);
  // LUN 을 뺄 디스크로도 적은 서버 — 까닭이 무엇이든 잴 디스크가 먼저다
  fs.rmSync(path.join(b.d, 'run.last')); fs.writeFileSync(path.join(b.d, 'conf'), `skip_devices = ${luns.join(' ')}\n`); const s2 = parse(b.run('quick')); assert.deepEqual(s2.plan.map((x) => x.dev), ['nvme0n1', 'sda', 'sdz']);
  // 목록이 상한을 넘으면 잘라 쓰지 않고 멈춘다(잘린 끝이 진짜 디스크 이름이어도)
  fs.rmSync(path.join(b.d, 'run.last')); fs.writeFileSync(path.join(b.d, 'conf'), `skip_devices =${' sdz'.repeat(999)} sdaa sda\n`); assert.equal(P.runOutcome(parse(b.run('quick'))), 'skip');
  fs.writeFileSync(path.join(b.d, 'conf'), `write_dirs = ${b.data} ${'x'.repeat(1000)}\n`); assert.deepEqual(b.ready().wdirs.map((w) => w.state), ['path']);
  assert.ok(W.resultNotes({ final: true, tool: 'fio', disks: r.disks, cutDisks: r.cut }, null, { peerMin: 3 }).some((x) => /58개는 목록에서 뺐습니다/.test(x)));
});
test('다 BOSS 카드는 물리 디스크가 아니다', () => { for (const model of ['DELL BOSS-N1', 'BOSS-S2 VD', 'HPE NS204i-p Gen10+ Boot']) { const c = P.confOf({ dev: 'nvme0n1', model, rota: false, tran: 'nvme' }); assert.equal(c.key, null, model); assert.equal(c.vd, true, model); } });

/* ── 라 ── */
test('라 수집 계정이 볼 수 없는 것은 ‘없음’ 이 아니다', () => {
  const ok = box({ conf: 'write_dirs = @DATA@\n' }); let q = ok.ready(); assert.equal(q.conf, 'ok'); assert.equal(q.wdirs[0].state, 'ok'); assert.equal(P.readyInfo(q).left, 0); assert.equal(q.running, false);
  const none = box(); fs.rmSync(path.join(none.d, 'conf')); q = none.ready(); assert.equal(q.conf, 'none'); assert.equal(P.readyInfo(q).left, 0);
  const cf = box({ conf: 'write_dirs = @DATA@\n' }); fs.chmodSync(path.join(cf.d, 'conf'), 0o000); q = cf.ready(); assert.equal(q.conf, 'unreadable'); assert.equal(P.readyInfo(q).left, null);
  const full = D.demoReady(DEMO_TARGETS.find((t) => t.name === 'kr-db-01').id); assert.equal(P.readyState(P.parseReady(full), K.shas()).state, 'ready'); assert.equal(P.readyState(P.parseReady(full.map((l) => l.replace('##BR conf ok', '##BR conf unreadable'))), K.shas()).state, 'confread');
  const up = box(); const hid = path.join(up.d, 'hid'); fs.mkdirSync(path.join(hid, 'w'), { recursive: true }); fs.writeFileSync(path.join(up.d, 'conf'), `write_dirs = ${hid}/w ${up.d}/nope\n`); fs.chmodSync(hid, 0o000); try { q = up.ready(); } finally { fs.chmodSync(hid, 0o755); } assert.deepEqual(q.wdirs.map((w) => w.state), ['noread', 'none']); assert.equal(P.readyInfo(q).left, null);
  const lf = box({ conf: 'write_dirs = @DATA@\n' }); const F = path.join(lf.data, '.dvc-disk-bench'); fs.mkdirSync(F); fs.writeFileSync(path.join(F, 'bench.a.dat'), 'x'.repeat(77)); assert.equal(P.readyInfo(lf.ready()).left, 77); fs.chmodSync(F, 0o000); try { q = lf.ready(); } finally { fs.chmodSync(F, 0o755); } assert.equal(q.wdirs[0].left, null); assert.equal(P.readyInfo(q).left, null);
});
test('라 도는지 볼 수 없으면 모름 · 번호가 다시 쓰인 옛 기록은 도는 중이 아니다', () => {
  const b = box(); const pf = path.join(b.d, 'run.pid'); fs.writeFileSync(pf, `${process.pid} 1\n`); assert.equal(b.ready().running, false); assert.equal(b.ready({ edit: (t) => t.replaceAll('/proc/1/stat', '/proc/none') }).running, null);
  assert.equal(P.readyInfo(P.parseReady([])).running, null); assert.match(W.afterText({ after: { running: null, left: null } }), /끝났는지 확인하지 못함 · 임시 파일을 확인하지 못함/);
});

/* ── 마 ── */
const target = (o = {}) => ({ id: 'fm-bbbb0001', name: 'srv1', host: '10.9.6.1', port: 22, username: 'dvcmon', agent: 'EDGE1', ...o });
const DID = DEMO_TARGETS.find((t) => t.name === 'kr-db-01').id; const READY = () => D.demoReady(DID);
const DONE = (o = {}) => ({ mode: 'read', kind: 'done', error: '', ran: true, ready: READY(), out: D.demoRun(DID, 'read'), after: null, cut: false, stderr: '', ...o });
const SF = path.join(config.configDir, 'focusmon-bench.json'); const fresh = () => { fs.rmSync(SF, { force: true }); B._resetForTest(); };
const eb = (mine, b, now) => B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], boot: 'aaaaaaaaaaaa', ...b }, now);
const M = 60_000;
test('마 받았다는 답은 저장이 끝난 뒤에 · 저장하는 사이 포탈이 죽어도 결과를 다시 받고 부하는 다시 걸지 않는다', async () => {
  fresh(); const t = target(); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const r = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0); const res = [{ runId: r.runId, result: DONE() }];
  assert.deepEqual(eb(mine, { results: res }, t0 + M).ack, [], '아직 쓰지 않았다'); const kept = fs.readFileSync(SF, 'utf8'); assert.match(kept, /ingesting/); assert.ok(await until(() => !B.jobOf(t.id))); assert.deepEqual(eb(mine, { results: res }, t0 + M + 1).ack, [r.runId]); assert.equal((await B.runsOf(t)).length, 1);
  // 저장하는 사이 죽었다 — 그때의 상태 파일로 다시 시작
  B._resetForTest(); fs.writeFileSync(SF, kept); assert.equal(B.jobOf(t.id).state, 'running'); assert.equal(eb(mine, {}, t0 + B.REDELIVER_MS + M).jobs.length, 0, '다시 배달하지 않는다');
  eb(mine, { results: res }, t0 + B.REDELIVER_MS + M + 1); assert.ok(await until(() => !B.jobOf(t.id))); assert.equal((await B.runsOf(t)).length, 1, '같은 회차는 한 줄');
});
test('마 잃은 줄 알았던 측정의 늦은 결과를 저장하다 죽어도 다시 받는다(뒤 결과가 막히지 않는다)', async () => {
  fresh(); const t = target({ id: 'fm-bbbb0008', host: '10.9.6.8' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const r = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0); B.sweep(t0 + 11 * M); const res = [{ runId: r.runId, result: DONE() }];
  eb(mine, { results: res }, t0 + 12 * M); const kept = fs.readFileSync(SF, 'utf8'); assert.equal(JSON.parse(kept).lost[r.runId].state, 'ingesting'); await until(async () => (await B.runsOf(t)).length); await wait(100); B._resetForTest(); fs.writeFileSync(SF, kept);
  eb(mine, { results: res }, t0 + 13 * M); assert.ok(await until(() => eb(mine, { results: res }, t0 + 13 * M + 1).ack.length === 1)); assert.equal((await B.runsOf(t)).length, 1);
});
test('마 DB 에 쓰지 못한 회차는 화면이 말한다(다시 확인한 뒤에도)', async () => {
  fresh(); const t = target({ id: 'fm-bbbb0002', host: '10.9.6.2' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); await db.available(); const c = openRawDb(db.dbPath()); c.exec("CREATE TRIGGER t_no BEFORE INSERT ON fm_bench BEGIN SELECT RAISE(ABORT, 'full'); END");
  const row = () => { const x = B.readinessOf(t.id); return W.rowStatus({ ready: { at: x.at, state: x.state, reason: x.reason, info: x.info }, lastTry: x.lastTry, lastError: x.lastError, final: null }, B.LIMITS); };
  try { const r = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0); eb(mine, { results: [{ runId: r.runId, result: DONE() }] }, t0 + M); assert.ok(await until(() => !B.jobOf(t.id))); } finally { c.exec('DROP TRIGGER t_no'); c.close(); }
  assert.equal(B.readinessOf(t.id).lastError.kind, 'db'); assert.equal(row().label, W.OUTCOME_TEXT.db); const k = B.requestBench(t, { mode: 'check', now: t0 + 40 * M }); eb(mine, {}, t0 + 40 * M); eb(mine, { results: [{ runId: k.runId, result: { ...DONE({ mode: 'check', ran: false, out: [] }) } }] }, t0 + 41 * M); assert.ok(await until(() => !B.jobOf(t.id))); assert.equal(B.readinessOf(t.id).lastError, null); assert.equal(row().label, W.OUTCOME_TEXT.db);
});
test('마 끝나지 않은 프로그램 · 확인하지 못한 임시 파일을 ‘끝남 · 없음’ 으로 적지 않는다', async () => {
  fresh(); const t = target({ id: 'fm-bbbb0003', host: '10.9.6.3' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const out = D.demoRun(DID, 'read'); const tag = out[0].split(' ')[3];
  const r = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0); eb(mine, { results: [{ runId: r.runId, result: DONE({ out: [...out.slice(0, -2), `##DB ${tag} STOP stuck sda rr1`, `##DB ${tag} ALIVE`, ...out.slice(-2, -1), `##DB ${tag} END 3`] }) }] }, t0 + M); assert.ok(await until(() => !B.jobOf(t.id)));
  const x = B.readinessOf(t.id); assert.equal(x.lastTry.outcome, 'stuck'); assert.equal(x.lastTry.alive, true); assert.equal(x.info.running, true); assert.match(W.rowStatus({ ready: x, lastTry: x.lastTry }, B.LIMITS).sub, /아직 끝나지 않고/);
  const c = B.requestBench(t, { mode: 'clean', now: t0 + 2 * M }); eb(mine, {}, t0 + 2 * M); eb(mine, { results: [{ runId: c.runId, result: DONE({ mode: 'clean', out: [`##DB BEGIN 1 ${tag} write`, `##DB ${tag} LEFT /data 5 -`, `##DB ${tag} CLEAN 0`, `##DB ${tag} END 0`] }) }] }, t0 + 3 * M); assert.ok(await until(() => !B.jobOf(t.id))); assert.equal(B.readinessOf(t.id).lastClean.ok, false); assert.equal(B.readinessOf(t.id).info.left, null); assert.equal(B.readinessOf(t.id).info.dirty, true);
});
test('마 시한 — 돌기 시작한 뒤 · 접수한 뒤의 상한 · 엣지가 결과를 쥐는 시한 · 중앙이 다시 시작하면 결과를 못 받았다고 적는다', () => {
  const t0 = Date.now(); const j = { node: 'EDGE1', state: 'running', requestedAt: t0, deliveredAt: t0, startedAt: t0 }; assert.equal(B.jobExpired({ ...j, seenAt: t0 + B.RUN_LOST_MS }, t0 + B.RUN_LOST_MS), false); assert.equal(B.jobExpired({ ...j, seenAt: t0 + B.RUN_LOST_MS + 2 }, t0 + B.RUN_LOST_MS + 2), true, '살아 있다고만 하는 작업');
  assert.equal(B.jobExpired({ node: '', state: 'queued', requestedAt: t0 }, t0 + B.JOB_MAX_MS), false); assert.equal(B.jobExpired({ node: '', state: 'queued', requestedAt: t0 }, t0 + B.JOB_MAX_MS + 1), true);
  const e = E.createEdgeBench({ keys: {}, targetKnown: () => false }); e.apply({ jobs: [{ runId: 'db-0000000000cc', mode: 'install', id: 'fm-bbbb0009', host: '10.9.6.9' }] }); assert.equal(e.body(Date.now() + E.HOLD_MS - 5000).results.length, 1); assert.equal(e.body(Date.now() + E.HOLD_MS + 5000).results.length, 0);
  fresh(); fs.writeFileSync(SF, JSON.stringify({ ready: {}, lost: {}, jobs: [{ runId: 'db-0000000000dd', tid: 'fm-bbbb0004', mode: 'read', node: '', host: '10.9.6.4', state: 'running', requestedAt: t0 - M, startedAt: t0 - M, runAt: t0 - M }] })); const x = B.readinessOf('fm-bbbb0004'); assert.equal(B.jobOf('fm-bbbb0004'), null); assert.equal(x.lastError.kind, 'lost'); assert.equal(x.lastError.why, 'restart'); assert.ok(x.lastExecAt >= t0 - M);
});
test('마 같은 기계의 다른 항목도 측정이 끝난 뒤 판정 구간 동안 디스크 알림을 보류한다(다시 시작한 뒤에도)', async () => {
  fresh(); B.startBenchService(); const t = target({ id: 'fm-bbbb0005', host: '10.9.6.5' }); const v = target({ id: 'fm-bbbb0006', host: '10.9.6.5' }); const o = target({ id: 'fm-bbbb0007', host: '10.9.6.5', agent: 'EDGE2' }); const mine = new Map([[t.id, t]]); const now = Date.now(); const r = B.requestBench(t, { mode: 'read', now }); eb(mine, {}, now); eb(mine, { active: [{ runId: r.runId, state: 'running', run: true, runAgo: 0 }] }, now + 1);
  eb(mine, { results: [{ runId: r.runId, result: DONE({ runMs: 2 * M, runAgo: 0 }) }] }, now + 2 * M); assert.ok(await until(() => !B.jobOf(t.id)));
  const chk = () => { for (const [x, want] of [[t, true], [v, true], [o, false]]) assert.equal(L.holdsDiskAlert(x.id, 5 * M, now + 4 * M, x), want, x.id); assert.equal(L.holdsDiskAlert(v.id, 5 * M, now + 9 * M, v), false); }; chk(); B._resetForTest(); chk();
});

/* ── 바 ── */
test('바 화면 글 — 끝났는지 · 지웠는지 아는 만큼만', () => {
  const a = W.afterText; assert.equal(a({ clean: true }), '프로그램 끝남 · 임시 파일 없음'); assert.equal(a({ after: { running: false, left: 0 } }), '프로그램 끝남 · 임시 파일 없음'); assert.equal(a({ after: { running: false, left: null } }), '프로그램 끝남 · 임시 파일을 확인하지 못함'); assert.equal(a({}), '프로그램이 끝났는지 확인하지 못함 · 임시 파일을 확인하지 못함');
  assert.equal(a({ after: { running: null, left: 0 } }), '프로그램이 끝났는지 확인하지 못함 · 임시 파일 없음'); assert.match(a({ after: { running: false, left: null, dirty: true } }), /크기 모름/); assert.equal(a({ clean: false }), '임시 파일을 지우지 못함'); assert.equal(a({ alive: true, after: { running: false, left: 0 } }), '프로그램 끝남 · 임시 파일 없음', '나중에 본 것이 이긴다');
  const lim = { ...B.LIMITS, est: { quick: 16, read: 50, write: 90 } }; const now = Date.now(); const r = { id: 'x', name: 's', agent: '', ready: { at: now, state: 'ready', info: { running: null, busy: 1, wsizeGb: 4, disks: [{ dev: 'sda', skip: null }], wdirs: [{ dir: '/d', state: 'noread', disk: null }] } } };
  const c = W.runChecks([r], 'write', lim, now); assert.deepEqual(c.todo, ['x']); assert.equal(c.writes, 1, '볼 수 없는 자리에도 쓸 수 있다 — 쓰지 않는다고 하지 않는다'); assert.ok(c.items.some((i) => i.label === '모름' && /이미 도는지/.test(i.text))); assert.ok(c.items.some((i) => i.label === '모름' && /root 로 다시 판정/.test(i.text))); assert.equal(c.est, 15 + 50 + 90); assert.ok(!c.items.some((i) => /쓰기 허용 자리가 없어/.test(i.text)), '볼 수 없는 자리가 어느 디스크인지 모른다');
});
test('서버 쪽 유닉스 도구가 이 시험에 있다', () => { for (const t of ['flock', 'timeout', 'findmnt']) assert.equal(spawnSync('sh', ['-c', `command -v ${t}`]).status, 0, t); });

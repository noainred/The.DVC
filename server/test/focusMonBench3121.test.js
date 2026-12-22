/**
 * test/focusMonBench3121.test.js — 서버 집중 모니터링 ‘디스크 속도 측정’(설계 docs/design/focus-mon/disk-bench/README.md).
 *  ① 묶음 — 명령 상수 · 셸 문법 · 시한 산수 · 설치 파일  ② 실행 파일을 가짜 도구로 실제로 돌린다(읽기 전용 · 바쁨 · 끊김 정리 · 지우기 · 여유 공간)
 *  (안전 줄 하나하나는 focusMonBenchSafe3121)
 *  ③ 해석기 — 실제 fio 출력 · 데모 · 끝까지 못 간 실행 · 같은 모델 대비  ④ 준비 판정  ⑤ 접수 · 간격 · 중단 · 상태 파일  ⑥ 엣지 배달 · 정제 · 중단
 *  ⑦ 라우트 문 · 확인 글자  ⑧ 알림 보류 시한  ⑨ 웹 글과 서버 이름 1:1
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import express from 'express';

process.env.DATA_SOURCE = 'mock';
process.env.FOCUSMON_SSH_KEY = '';
const K = await import('../src/focusmon/bench/bundle.js');
const { makeBox } = await import('./_diskBenchBox.js');
const P = await import('../src/focusmon/bench/parse.js');
const R = await import('../src/focusmon/bench/runner.js');
const B = await import('../src/focusmon/bench/service.js');
const L = await import('../src/focusmon/bench/live.js');
const D = await import('../src/focusmon/bench/mock.js');
const E = await import('../src/agent/focusMonBench.js');
const db = await import('../src/focusmon/db.js');
const svc = await import('../src/focusmon/service.js');
const A = await import('../src/focusmon/audit/service.js');
const { DEMO_TARGETS } = await import('../src/focusmon/mock.js');
const { config } = await import('../src/config.js');
const { api } = await import('../src/routes/api.js');
const W = await import('../../web/src/views/tools/focusMonBenchText.js');

const HERE = path.dirname(new URL(import.meta.url).pathname);
const FX = (n) => fs.readFileSync(path.join(HERE, 'fixtures/diskbench', n), 'utf8').split('\n');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fmbench3119-'));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(40); } return false; };
const box = makeBox(TMP);
const demo = (n) => DEMO_TARGETS.find((t) => t.name === n);
const N16 = '0123456789abcdef';

/* ── ① ── */
test('① 원격 명령은 상수 · 셸 문법 · 시한 산수', () => {
  assert.deepEqual(K.RUN_COMMANDS, { quick: 'sudo -n /usr/local/sbin/dvc-disk-bench quick </dev/null', read: 'sudo -n /usr/local/sbin/dvc-disk-bench read </dev/null', write: 'sudo -n /usr/local/sbin/dvc-disk-bench write </dev/null', clean: 'echo clean | sudo -n /usr/local/sbin/dvc-disk-bench write' });
  const inst = K.installScript();
  for (const [n, t] of [['w', K.wrapperText()], ['r', K.readyCommand()], ['i', inst]]) { const f = path.join(TMP, `${n}.sh`); fs.writeFileSync(f, t); for (const sh of ['dash', 'bash']) if (spawnSync('sh', ['-c', `command -v ${sh}`]).status === 0) { const x = spawnSync(sh, ['-n', f]); assert.equal(x.status, 0, `${n} ${sh}: ${x.stderr}`); } }
  // 접속(20초 안) + 준비 확인 + 실행 파일 상한 + 멈춤 여유가 서버당 시한 안 — 바깥이 먼저 끊으면 ‘시한’ 대신 ‘끊김’ 이 된다
  assert.ok(K.READY_EXEC_MS + K.wrapperLimitS() * 1000 + 20_000 <= K.BENCH_DEADLINE_MS, '시한 산수');
  assert.ok(L.HOLD_MAX_MS >= K.BENCH_DEADLINE_MS && B.RUN_LOST_MS > K.BENCH_DEADLINE_MS);
  // 디스크 장치를 여는 fio 는 읽기 전용 · 읽기 종류뿐이다
  const dev = K.wrapperText().split('\n').filter((l) => l.includes('/dev/$2'));
  assert.equal(dev.length, 2); assert.match(dev[0], /fio --readonly /); assert.doesNotMatch(dev[0], /write/); assert.match(K.wrapperText(), /rseq\) rw=read; bs=1M ;; \*\) rw=randread; bs=4k/);
  assert.match(K.programText(), /O_RDONLY/);
  assert.deepEqual(K.sudoersLines('dvcmon'), ['quick', 'read', 'write'].map((x) => `dvcmon ALL=(root) NOPASSWD: /usr/local/sbin/dvc-disk-bench ${x}`));
  for (const l of ['quick', 'read', 'write']) assert.ok(inst.includes(`NOPASSWD: ${K.WRAPPER_PATH} ${l}"`)); assert.doesNotMatch(inst, /NOPASSWD: [^\n]*(\*|ALL")/);
  assert.ok(inst.includes(`if [ -e ${K.CONF_PATH} ] || [ -L ${K.CONF_PATH} ]; then`), '이미 있는 서버 설정은 덮지 않는다');
  assert.equal((K.wrapperText().match(/for z in ([\d ]+);/)[1]).split(' ').length, P.ZONES);
});

/* ── ② 실행 파일을 가짜 도구 · 가짜 /sys 로 실제로 돌린다 ── */
const near = (a, b, pct = 1) => assert.ok(Math.abs(a - b) <= b * pct / 100, `${a} ≈ ${b}`);
test('② 실행 파일 — 끝까지 재고 치운다 · 장치는 읽기 전용으로만 연다', async () => {
  const b = box({ conf: 'write_dirs = @DATA@ # 설명\nwrite_size_gb = 2\n' }); const x = b.run('write'); const r = P.parseRun(x.stdout.split('\n'));
  assert.equal(P.runOutcome(r), 'done', x.stdout + x.stderr);
  assert.deepEqual(r.plan, [{ dev: 'sda', items: ['rseq', 'rr1', 'rr32', 'wseq', 'wr1'] }]); assert.equal(r.skips.sdb, 'small'); assert.equal(r.wsize, 2 * 2 ** 30);
  near(r.disks[0].seq, 1e9); near(r.disks[0].q1, 1000); near(r.disks[0].q32, 1000); near(r.disks[0].wseq, 5e8); near(r.disks[0].wr1, 500); assert.equal(r.disks[0].lat, 1e6); assert.equal(r.disks[0].p99, 2e6);
  const f = b.fio(); assert.equal(f.length, 9); const opt = (l, k) => new RegExp(`--${k}=(\\S+)`).exec(l)?.[1];
  assert.deepEqual(f.map((l) => `${opt(l, 'rw')} ${opt(l, 'bs')} ${opt(l, 'iodepth')}`), [...Array(5).fill('read 1M 8'), 'randread 4k 1', 'randread 4k 32', 'write 1M 8', 'randwrite 4k 1']);
  assert.match(f[7], /--end_fsync=1/, '순차 쓰기는 디스크에 반영한 시간까지'); assert.equal(opt(f[8], 'size'), '999292928', '랜덤 쓰기는 실제로 쓴 데까지만(fio 가 말한 io_bytes 의 MiB 내림)');
  const off = f.slice(0, 5).map((l) => [Number(opt(l, 'offset')), Number(opt(l, 'size'))]); assert.equal(off[0][0], 0); assert.ok(100 * 2 ** 30 - (off[4][0] + off[4][1]) < 4 * 2 ** 20, '마지막 구간은 장치 끝까지'); assert.ok(off.every(([a, z], i) => !i || a >= off[i - 1][0] + off[i - 1][1]), '구간이 겹치지 않는다');
  for (const l of f) { if (l.includes('--filename=/dev/')) { assert.match(l, /^--readonly /); assert.match(l, /--rw=(read|randread) /); } else assert.match(l, new RegExp(`--filename=${b.data}/\\.dvc-disk-bench/bench\\.[0-9a-f]{16}\\.dat `)); assert.match(l, /--direct=1/); }
  assert.deepEqual(b.left(), [], '임시 파일 · 작업 폴더가 남지 않는다');
});
test('② 실행 파일 — 바쁘면 · SAN 이면 · 여유가 모자라면 · 읽기 종류면 · 다른 낱말이면', () => {
  const hot = box({ busy: 60 }); const h = P.parseRun(hot.run('read').stdout.split('\n')); assert.equal(P.runOutcome(h), 'busy'); assert.ok(h.busy >= 30); assert.deepEqual(hot.fio(), [], '바쁘면 디스크를 읽지 않는다');
  const san = box({ tran: 'fc' }); const s = P.parseRun(san.run('quick').stdout.split('\n')); assert.equal(s.skips.sda, 'san'); assert.equal(P.runOutcome(s), 'nodisk'); assert.deepEqual(san.fio(), []);
  const low = box({ conf: 'write_dirs = @DATA@\n', avail: 24_000_000 }); const l = P.parseRun(low.run('write').stdout.split('\n')); assert.equal(l.disks[0].wstate, 'space'); assert.equal(P.runOutcome(l), 'done'); assert.ok(low.fio().every((x) => x.includes('/dev/sda')), '여유가 모자라면 쓰지 않는다');
  // 여유 비율(20%)은 넘지만 20 GB 가 남지 않는 작은 자리 — 두 문턱을 따로 본다
  const tiny = box({ conf: 'write_dirs = @DATA@\n', total: 50_000_000, avail: 22_000_000 }); assert.equal(P.parseRun(tiny.run('write').stdout.split('\n')).disks[0].wstate, 'space');
  const q = box({ conf: 'write_dirs = @DATA@\n' }); q.run('quick'); assert.equal(q.fio().length, 5); assert.ok(q.fio().every((x) => /--rw=read /.test(x)), '빠르게는 쓰지 않는다');
  for (const bad of ['clean', 'write; id', '']) assert.equal(q.run(bad).stdout.trim(), '##DB ERR args');
});
test('② 실행 파일 — 뺄 디스크를 잘못 적으면 재지 않는다 · 서버 쪽 간격 · 표준 입력 · 씬 풀 · NVMe 패브릭', () => {
  const run = (o, m = 'quick') => { const b = box(o); return { b, r: P.parseRun(b.run(m).stdout.split('\n')) }; };
  for (const v of ['sdb,sda', '"sda"', '/dev/sda', "sdb\nskip_devices = sda"]) { const x = run({ conf: `skip_devices = ${v}\n` }); assert.equal(x.r.skips.sda, 'conf', v); assert.deepEqual(x.b.fio(), []); }
  for (const v of ['sdz', 'sda:sdb', '/dev/disk/by-id/none']) { const x = run({ conf: `skip_devices = ${v}\n` }); assert.equal(P.runOutcome(x.r), 'skip', v); assert.deepEqual(x.b.fio(), []); }
  const a = box(); assert.equal(P.runOutcome(P.parseRun(a.run('quick').stdout.split('\n'))), 'done'); const n = a.fio().length; const again = P.parseRun(a.run('quick').stdout.split('\n')); assert.equal(P.runOutcome(again), 'recent'); assert.equal(a.fio().length, n, '포탈을 거치지 않아도 되풀이하지 못한다');
  assert.equal(P.parseRun(a.run('write', 'clean\n').stdout.split('\n')).rc, 0, '지우기는 간격과 무관'); assert.equal(fs.statSync(path.join(a.d, 'run.lock')).mode & 0o777, 0o600); assert.equal(fs.existsSync(path.join(a.d, 'run.pid')), false);
  const old = box(); fs.writeFileSync(path.join(old.d, 'run.lock'), ''); fs.chmodSync(path.join(old.d, 'run.lock'), 0o644); old.run('quick'); assert.equal(fs.statSync(path.join(old.d, 'run.lock')).mode & 0o777, 0o600, '이미 있던 느슨한 잠금 파일도 조인다');
  for (const f of a.fio()) assert.match(f, /--invalidate=0/, '밀린 쓰기를 강제로 내리지 않는다');
  const th = box({ conf: 'write_dirs = @DATA@\n' }); const ls = path.join(th.d, 'bin/lsblk'); fs.writeFileSync(ls, fs.readFileSync(ls, 'utf8').replace('case "$*" in', 'case "$*" in "-n -l -s -o NAME /"*) printf "vg-data\\nvg-pool-tpool\\nvg-pool_tdata\\nsda\\n" ;;')); assert.equal(P.parseRun(th.run('write').stdout.split('\n')).wdirs[0].state, 'thin'); assert.ok(th.fio().every((x) => x.includes('/dev/sda')));
  const nv = box(); const s = path.join(nv.d, 'sys/block/nvme0n1'); fs.mkdirSync(path.join(s, 'device/nvme0'), { recursive: true }); fs.writeFileSync(path.join(s, 'size'), `${2 ** 22}\n`); fs.writeFileSync(path.join(s, 'device/nvme0/transport'), 'rdma\n'); assert.equal(P.parseRun(nv.run('quick').stdout.split('\n')).skips.nvme0n1, 'san');
});
test('② 실행 파일 — 받는 쪽이 끊기면 측정을 끝내고 임시 파일을 지운다 · clean 은 남은 파일만 지운다', async () => {
  const b = box({ conf: 'write_dirs = @DATA@\n' }); const F = path.join(b.data, '.dvc-disk-bench');
  // 쓰기 단계에서 멈춰 있는 fio
  const fio = path.join(b.d, 'bin/fio'); fs.writeFileSync(fio, fs.readFileSync(fio, 'utf8').replace("case \"$*\" in *write*) echo", "case \"$*\" in *write*) /bin/sleep 30; echo"));
  const c = b.spawn('write'); let out = ''; c.stdout.on('data', (x) => { out += x; });
  assert.ok(await until(() => / STEP sda wseq/.test(out) && fs.existsSync(F), 25_000), out); await wait(300);
  assert.equal(fs.readdirSync(F).length, 1); const exit = new Promise((r) => { c.on('exit', r); }); c.stdout.destroy();
  await Promise.race([exit, wait(15_000)]); assert.notEqual(c.exitCode, null, '끊긴 뒤 스스로 끝난다'); assert.deepEqual(b.left(), []);
  fs.mkdirSync(F, { mode: 0o755 }); fs.writeFileSync(path.join(F, 'bench.dead.dat'), 'x'.repeat(5000)); fs.writeFileSync(path.join(b.data, 'keep.txt'), 'k'); const n = b.fio().length;
  const r = P.parseRun(b.run('write', 'clean\n').stdout.split('\n')); assert.deepEqual(r.left, [{ dir: b.data, before: 5000, after: 0 }]); assert.equal(r.rc, 0); assert.equal(b.fio().length, n, '지우기는 재지 않는다'); assert.deepEqual(fs.readdirSync(b.data), ['keep.txt']);
});

/* ── ③ ── */
test('③ 해석 — 실제 fio 3.36 출력 · 못 잰 값은 null', () => {
  const r = P.parseRun(FX('run-write-fio336.txt')); const d = r.disks.find((x) => x.dev === 'vda');
  assert.equal(r.tool, 'fio'); assert.equal(r.toolVer, '3.36'); assert.equal(d.seq, null); assert.equal(d.q1, null); assert.equal(d.q32, null); assert.ok(d.wseq > 1e7 && d.wr1 > 10); assert.deepEqual(d.err.items, ['rseq', 'rr1', 'rr32']); assert.match(d.err.text, /Operation not permitted/);
  assert.equal(P.runOutcome(r), 'errors'); assert.equal(d.confKey, null, '가상 머신 디스크는 같은 모델끼리 견주지 않는다'); assert.equal(r.disks.filter((x) => x.skip === 'small').length, 7);
});
test('③ 해석 — 실제 fio 읽기 출력의 값이 fio 가 스스로 말한 값과 같다', () => {
  const L0 = FX('run-read-fio336-file.txt'); const d = P.parseRun(L0).disks[0]; const j = L0.filter((l) => / OUT /.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))).jobs[0].read);
  near(d.seq, j.slice(0, 5).reduce((a, x) => a + x.io_bytes, 0) / (j.slice(0, 5).reduce((a, x) => a + x.runtime, 0) / 1000), 0.1); near(d.seq, j.slice(0, 5).reduce((a, x) => a + x.bw_bytes, 0) / 5, 5); near(d.q1, j[5].iops, 1); near(d.q32, j[6].iops, 1); near(d.lat, j[5].lat_ns.mean, 0.01); assert.equal(d.p99, j[5].clat_ns.percentile['99.000000']); assert.ok(d.q32 > d.q1);
});
test('③ 해석 — 표지 난수가 다르면 믿지 않는다 · 중간에 끊기면 끝이 아니다', () => {
  const full = D.demoRun(demo('kr-db-01').id, 'write'); const x = P.parseRun(full);
  assert.equal(P.runOutcome(x), 'done'); assert.deepEqual(x.disks.map((d) => d.dev), ['nvme0n1', 'nvme1n1', 'sda', 'sdb', 'sdc']); assert.equal(x.disks[2].conf, 'RAID 10 · HDD'); assert.equal(x.disks[4].skip, 'san'); assert.equal(x.disks[1].wstate, 'nodir');
  assert.equal(P.parseRun(full.map((l) => l.replace(/^##DB [0-9a-f]{16} PLAN/, `##DB ${N16} PLAN`))).plan.length, 0);
  assert.equal(P.runOutcome(P.parseRun(full.slice(0, -2))), 'cut'); assert.equal(P.runOutcome(P.parseRun(full.slice(0, -2)), { kind: 'stopped' }), 'stopped');
  assert.equal(P.runOutcome(P.parseRun([]), { stderr: 'sudo: a password is required' }), 'sudo-denied');
  // 다섯 구간 가운데 하나라도 못 쟀으면 순차 읽기는 null(부분 평균을 내지 않는다)
  const i = full.findIndex((l) => / STEP sda rseq/.test(l)); assert.equal(P.parseRun(full.map((l, k) => (k === i + 2 ? l.replace('RC 0', 'RC 1') : l))).disks[2].seq, null);
  assert.equal(P.stepValue('fio', 'rseq', '{"jobs":[{"error":0,"read":{"io_bytes":0,"total_ios":0,"runtime":3000}}]}'), null);
});
test('③ 자체 프로그램을 실제로 돌린다 — 값의 크기 · 되풀이되지 않는 내용 · 까닭', { skip: spawnSync('python3', ['-c', 'import sys; sys.exit(sys.version_info < (3, 6))']).status !== 0 }, () => {
  const d = fs.mkdtempSync(path.join(os.homedir(), '.fmb-')); const f = path.join(d, 'a.dat'); const py = path.join(HERE, '../src/focusmon/bench/dvc_disk_bench.py');   // 임시 폴더가 tmpfs 면 O_DIRECT 가 안 된다 — 홈에 만든다
  try {
    const run = (m, sec, start, len) => { const x = spawnSync('python3', ['-I', '-S', py, m, f, String(sec), String(start), String(len)], { encoding: 'utf8' }); return x.stdout; };
    const w = run('wseq', 5, 0, 32 * 2 ** 20); if (/open-22/.test(w)) return;   // 이 파일 시스템은 O_DIRECT 를 모른다
    const fl = spawnSync('python3', ['-I', '-S', '-c', `import os,runpy,sys\no=os.open\ndef f(p,fl,*a,**k):\n    if p==sys.argv[2]: sys.stderr.write('D%d' % bool(fl & os.O_DIRECT))\n    return o(p,fl,*a,**k)\nos.open=f\nrunpy.run_path(sys.argv.pop(0) and sys.argv[0], run_name='__main__')`, py, 'rseq', f, '1', '0', String(2 ** 20)], { encoding: 'utf8' }); assert.match(fl.stderr, /D1/, '운영체제 캐시를 거치지 않고 연다'); assert.doesNotMatch(fl.stderr, /D0/);
    const v = P.stepValue('self', 'wseq', w); assert.equal(v.bytes, 32 * 2 ** 20); assert.equal(v.ios, 32); assert.ok(v.ns > 1e5 && v.ns < 60e9 && v.mean > 0 && v.p99 >= v.mean / 2);
    const b = fs.readFileSync(f); const uniq = new Set(); for (let i = 0; i < b.length; i += 4096) uniq.add(b.toString('latin1', i, i + 4096)); assert.equal(uniq.size, b.length / 4096, '같은 4 KiB 가 되풀이되지 않는다');
    const r = P.stepValue('self', 'rr1', run('rrand', 1, 0, 32 * 2 ** 20)); assert.equal(r.bytes, r.ios * 4096); near(r.ns, 1e9, 50);
    assert.match(P.selfErr(run('wseq', 1, 0, 2 ** 20)), /열지 못함\(errno 17\)/, '있는 파일에는 쓰지 않는다'); assert.match(spawnSync('python3', ['-I', '-S', py, 'wrand', '/dev/null', '1', '0', '4096'], { encoding: 'utf8' }).stdout, /not-file|open-/);
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  assert.equal(P.selfErr('{"error": "io-5"}'), '자체 프로그램: 읽기 · 쓰기 오류(errno 5)');
});
test('③ 구성 — 모르는 것을 단독이라 하지 않는다 · RAID 는 디스크 수 · 모델까지 같아야 견준다', () => {
  const c = (o, raid) => P.confOf({ dev: 'sda', model: 'M', rota: false, tran: 'sata', ...o }, raid);
  assert.deepEqual(c({}), { text: '단독 · SSD', key: 'one|SSD', vd: false });
  for (const model of ['DELLBOSS VD', 'MR416i-p SR', 'RAID 930-8i', 'PRAID EP420i', 'UCSC-MRAID12G', 'LogicalDrv 0', 'LOGICAL VOLUME', 'PERC H755 Front']) { assert.equal(c({ model }).key, null, model); assert.equal(c({ model }).vd, true, model); }
  for (const o of [{ dev: 'nvme0n1', model: 'VMware Virtual NVMe Disk', tran: 'nvme' }, { model: 'VMware Virtual S' }, { model: 'Virtual Disk' }, { dev: 'nvme1n1', model: 'Amazon Elastic Block Store', tran: 'nvme' }, { dev: 'vda', tran: 'virtio' }]) assert.equal(c(o).text, '가상 머신 디스크', o.model);
  assert.equal(c({ tran: '' }).text, '구성 모름 · SSD'); assert.equal(c({ tran: '' }).key, null); assert.equal(c({ model: '' }).key, null);
  const out = (pds) => [`##DB BEGIN 1 ${N16} read`, `##DB ${N16} TOOL fio 3.7`, `##DB ${N16} DISKS`, 'NAME="sda" MODEL="PERC H740P Mini" SIZE="2199023255552" ROTA="1" TRAN=""', `##DB ${N16} RAID`, '/c0/v0 :', '0/0   RAID10 Optl  RW     Yes     RWBD  -   ON  2.182 TB data', ...pds, 'OS Drive Name = /dev/sda', `##DB ${N16} PLAN sda rseq`];
  const pd = (i, media = 'SAS HDD', model = 'ST1200MM0099') => `32:${i}     ${i} Onln   0 1.090 TB ${media} N   N  512B ${model}     U  -`; const k = (p) => P.parseRun(out(p)).disks[0];
  assert.equal(k([0, 1, 2, 3].map((i) => pd(i))).confKey, 'RAID 10|HDD|4xST1200MM0099'); assert.notEqual(k([0, 1].map((i) => pd(i))).confKey, k([0, 1, 2, 3].map((i) => pd(i))).confKey);
  assert.equal(k([pd(0), pd(1, 'SAS HDD', 'OTHER X1')]).confKey, null); assert.equal(k([]).confKey, null); assert.equal(k([pd(0), pd(1, 'SATA SSD')]).conf, 'RAID 10 · 매체 섞임');
});
test('③ 같은 모델 대비 — 500대 × 디스크 12개에서도 정렬은 묶음마다 한 번', () => {
  const runs = Array.from({ length: 500 }, (_, i) => ({ tid: `t${i}`, tool: 'fio', disks: Array.from({ length: 12 }, (_, k) => ({ dev: `d${k}`, model: 'M', confKey: 'one|SSD', seq: 1e9 + ((i * 12 + k) * 7919) % 6007 })) }));
  const sort = Array.prototype.sort; let n = 0; Array.prototype.sort = function s(...a) { n++; return sort.apply(this, a); };
  try { const p = P.peerIndex(runs); for (const r of runs) for (const d of r.disks) p(d, 'fio'); } finally { Array.prototype.sort = sort; } assert.ok(n <= 1, `정렬 ${n}번`);
});
test('⑦ 여러 대를 한꺼번에 접수해도 상태 파일은 한 번만 쓴다', () => {
  fresh(); const f = path.join(config.configDir, 'focusmon-bench.json'); const inos = new Set(); B.inBatch(() => { for (let i = 0; i < 5; i++) { assert.equal(B.requestBench(target({ id: `fm-aaaa005${i}`, host: `10.9.7.5${i}` }), { mode: 'check' }).ok, true); inos.add(fs.existsSync(f) ? fs.statSync(f).ino : 0); } });
  assert.equal(inos.size, 1); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).jobs.length, 5);
});
test('③ 요약 — QD32 를 못 쟀다고 QD1 로 바꿔 넣지 않는다', () => {
  const d = [{ seq: 1, q1: 300, q32: null, wseq: 5 }, { seq: 2, q1: 100, q32: null, wseq: null }]; assert.equal(P.bestOf(d, 'fio').rnd, null); assert.deepEqual([P.bestOf(d, 'self').rnd, P.bestOf(d, 'self').rndQd, P.bestOf(d, 'fio').wdisks], [300, 1, 1]);
});
test('③ 같은 모델 대비 — 셋 미만 · 도구가 다름 · 70% 경계', () => {
  const d = (seq, o = {}) => ({ dev: 'sda', model: 'M', confKey: 'one|SSD', seq, ...o }); const run = (tool, ...ds) => ({ tool, disks: ds });
  const f = P.peerIndex([run('fio', d(100), d(100)), run('self', d(10))]); assert.equal(f(d(100), 'fio').why, 'few');
  const g = P.peerIndex([run('fio', d(1000), d(1000), d(699)), run('fio', d(1000))]); assert.equal(g(d(699), 'fio').low, true); assert.equal(g(d(700), 'fio').low, false); assert.equal(g(d(null), 'fio').pct, null); assert.equal(g(d(1, { confKey: null }), 'fio').why, 'unknown');
});

/* ── ④ ── */
test('④ 준비 판정 — 실제 출력 · 하나라도 어긋나면 준비 안 됨', () => {
  const fx = FX('ready-root-fio336.txt').map((l) => l.replace(/^(##BR file \S+dvc-disk-bench) [0-9a-f]{64}/, `$1 ${K.wrapperSha()}`).replace(/^(##BR file \S+\.py) [0-9a-f]{64}/, `$1 ${K.programSha()}`).replace(/^(##BR sudo \S+) \S+/, '$1 ok'));
  const st = (lines) => P.readyState(P.parseReady(lines), K.shas()).state; assert.equal(st(fx), 'ready');
  const sub = (a, b) => { const o = fx.map((l) => l.replace(a, b)); assert.notDeepEqual(o, fx, String(a)); return st(o); };
  assert.equal(sub(/^##BR sudo write ok/, '##BR sudo write no'), 'nosudo'); assert.equal(sub(new RegExp(`(sbin/dvc-disk-bench) ${K.wrapperSha()}`), `$1 ${'a'.repeat(64)}`), 'version');
  assert.equal(sub(/(sbin\/dvc-disk-bench \S+) 0:0:755/, '$1 0:0:775'), 'owner'); assert.equal(sub(/(\.py \S+) 0:0:644/, '$1 1000:0:644'), 'owner'); assert.equal(sub(/^##BR dir \/usr\/local\/sbin .*/, ''), 'owner'); assert.equal(sub(/^##BR conf .*/, '##BR conf bad'), 'conf'); assert.equal(sub(/^##BR conf .*/, ''), 'conf'); assert.equal(sub(/^##BR conf .*/, '##BR conf skip'), 'skip'); assert.equal(sub(/^##BR end.*/, ''), 'bad-output'); assert.equal(sub(/^##BR os Linux/, '##BR os AIX'), 'notlinux');
  assert.equal(st(fx.filter((l) => !/^##BR (fio|py) /.test(l))), 'notool');
  const i = P.readyInfo(P.parseReady(fx.filter((l) => !/^##BR busy /.test(l)))); assert.equal(i.busy, null, '못 읽은 바쁨은 0 이 아니다');
  const b = fx.filter((l) => /^##BR busy /.test(l)); const two = (l) => P.readyInfo(P.parseReady([...fx.filter((x) => !/^##BR (busy|disk) /.test(x)), '##BR disk sda', '##BR disk sdb', ...l])).busy; assert.ok(b.length); assert.equal(two(['##BR busy sda 3', '##BR busy sdb 9']), 9); assert.equal(two(['##BR busy sda 3']), null, '하나라도 못 읽었으면 한가하다고 하지 않는다');
});

/* ── ⑤ ── */
const target = (o = {}) => ({ id: 'fm-aaaa0001', name: 'srv1', host: '10.9.8.1', port: 22, username: 'dvcmon', agent: 'EDGE1', ...o });
const READY = (id = demo('kr-db-01').id) => D.demoReady(id);
const DONE = (mode = 'read') => ({ mode, kind: 'done', error: '', ran: true, ready: READY(), out: D.demoRun(demo('kr-db-01').id, mode), after: null, cut: false, stderr: '' });
const fresh = () => { fs.rmSync(path.join(config.configDir, 'focusmon-bench.json'), { force: true }); B._resetForTest(); };
const idle = (id) => until(() => !B.jobOf(id));
test('⑤ 접수 → 결과 → 간격 — 시작하지 않은 측정은 간격에 넣지 않는다', async () => {
  fresh(); const t = target(); const mine = new Map([[t.id, t]]); const t0 = Date.now();
  const sync = (b, now) => B.handleEdgeBench('edge1', mine, { caps: ['bench', 'install'], active: [], results: [], ...b }, now);
  let r = B.requestBench(t, { mode: 'read', by: 'kim', now: t0 }); assert.equal(r.via, 'edge'); assert.equal(B.requestBench(t, { mode: 'quick', now: t0 }).code, 'busy');
  sync({}, t0 + 1); sync({ results: [{ runId: r.runId, result: { ...DONE(), out: D.demoRun(demo('kr-bak-01').id, 'read') } }] }, t0 + 1000); assert.ok(await idle(t.id));
  assert.equal(B.readinessOf(t.id).lastTry.outcome, 'busy'); assert.equal(B.readinessOf(t.id).lastTry.loaded, false); assert.equal(B.readinessOf(t.id).lastExecAt, undefined);
  r = B.requestBench(t, { mode: 'read', by: 'kim', now: t0 + 2000 }); assert.equal(r.ok, true, '바빠서 시작하지 않았으면 곧바로 다시 누를 수 있다');
  sync({}, t0 + 2001); sync({ active: [{ runId: r.runId, state: 'running', run: true }] }, t0 + 3000); sync({ results: [{ runId: r.runId, result: DONE() }] }, t0 + 60_000); assert.ok(await idle(t.id));
  assert.equal(B.requestBench(t, { mode: 'quick', now: t0 + 61_000 }).code, 'too-soon'); assert.equal(B.requestBench(t, { mode: 'check', now: t0 + 61_000 }).code, 'too-soon');
  const runs = await B.runsOf(t); assert.equal(runs.length, 1); assert.equal(runs[0].by, 'kim'); assert.ok(runs[0].summary.best.seq > 1e9);
  const m = await B.latestFor([t]); assert.equal(m.get(t.id).final.id, r.runId); assert.equal((await B.latestFor([target({ host: '10.9.8.2' })])).get(t.id).final, null, '주소가 바뀌면 예전 서버의 값을 쓰지 않는다');
  const sp = await B.benchSpans([t.id], t0, t0 + 120_000); assert.equal(sp.length, 1); assert.equal(sp[0].from, t0 + 3000);
});
test('⑤ 끝까지 못 잰 회차는 남기되 요약에 쓰지 않는다 · 디스크 점검이 도는 서버는 거절', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0002' }); const mine = new Map([[t.id, t]]); const r = B.requestBench(t, { mode: 'read' });
  B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], active: [] }); B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], active: [], results: [{ runId: r.runId, result: { ...DONE(), kind: 'stopped', out: DONE().out.slice(0, -2), after: READY() } }] }); assert.ok(await idle(t.id));
  const c = (await B.latestFor([t])).get(t.id); assert.equal(c.final, null); assert.equal(c.last.outcome, 'stopped');
  const u = target({ id: 'fm-aaaa0003', host: '10.9.8.3' }); assert.equal(A.requestAudit(u, { mode: 'check' }).ok, true); assert.equal(B.requestBench(u, { mode: 'read' }).code, 'audit-busy');
  const v = target({ id: 'fm-aaaa0004', host: '10.9.8.4' }); B.requestBench(v, { mode: 'read' }); assert.equal(A.requestAudit(v, { mode: 'run' }).code, 'bench-busy');
  assert.equal(B.requestBench(target({ id: 'fm-aaaa0005', host: '10.9.8.4' }), { mode: 'read', peers: [v] }).code, 'host-busy', '같은 주소의 다른 항목');
  A._resetForTest();
});
test('⑤ 상태 파일 — 읽기 오류면 덮어쓰지 않는다 · 손상이면 보존한다', () => {
  fresh(); const f = path.join(config.configDir, 'focusmon-bench.json'); const t = target(); B.requestBench(t, { mode: 'check' }); const kept = fs.readFileSync(f, 'utf8'); assert.match(kept, /fm-aaaa0001/); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  B._resetForTest(); const real = fs.readFileSync; fs.readFileSync = (p, ...a) => { if (String(p) === f) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return real(p, ...a); };
  try { assert.match(B.benchStateError(), /EIO/); assert.equal(B.requestBench(target({ id: 'fm-aaaa0009', host: '10.9.8.9' }), { mode: 'check' }).code, 'state-unreadable'); const h = B.handleEdgeBench('EDGE1', new Map([[t.id, t]]), { caps: ['bench'], active: [{ runId: 'db-ffffffffffff', state: 'running' }], results: [{ runId: 'db-fffffffffffe', result: DONE() }] }); assert.deepEqual(h, { jobs: [], ack: [], cancel: [], stop: [] }, '상태를 모르는 동안은 끊지도 받지도 않는다'); } finally { fs.readFileSync = real; }
  assert.equal(fs.readFileSync(f, 'utf8'), kept, '읽지 못한 동안 원본을 덮지 않는다');
  B._resetForTest(); fs.writeFileSync(f, '{"ready":'); assert.ok(B.benchStateError()); assert.ok(fs.readdirSync(config.configDir).some((x) => x.startsWith('focusmon-bench.json.corrupt.')));
  for (const x of fs.readdirSync(config.configDir)) if (x.startsWith('focusmon-bench.json.corrupt.')) fs.rmSync(path.join(config.configDir, x));
});

/* ── ⑥ ── */
test('⑥ 엣지 — caps 가 없으면 배달하지 않는다 · 시작한 작업은 다시 보내지 않는다 · 남의 작업은 끊는다', async () => {
  fresh(); const t = target(); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const r = B.requestBench(t, { mode: 'read', now: t0 });
  assert.equal(B.handleEdgeBench('EDGE1', mine, undefined, t0), null); assert.equal(B.handleEdgeBench('EDGE1', mine, { caps: [] }, t0).jobs.length, 0);
  assert.equal(B.handleEdgeBench('EDGE2', mine, { caps: ['bench'] }, t0).jobs.length, 0, '다른 엣지의 작업은 주지 않는다');
  const a = B.handleEdgeBench('EDGE1', mine, { caps: ['bench'] }, t0); assert.equal(a.jobs.length, 1); assert.deepEqual(Object.keys(a.jobs[0]).sort(), ['expect', 'host', 'id', 'mode', 'name', 'port', 'runId', 'username']);
  assert.equal(B.handleEdgeBench('EDGE1', mine, { caps: ['bench'] }, t0 + 1000).jobs.length, 0); assert.equal(B.handleEdgeBench('EDGE1', mine, { caps: ['bench'] }, t0 + B.REDELIVER_MS + 1).jobs.length, 1, '받지 못한 것 같으면 다시');
  B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], active: [{ runId: r.runId, state: 'running', run: true, prog: { plan: [{ dev: 'sda', items: ['rseq', '<b>'] }], cur: { dev: 'sda', item: 'rseq' }, done: ['sda rseq', 'x'], vals: [{ dev: 'sda', seq: 'NaN' }] } }] }, t0 + B.REDELIVER_MS + 2);
  const p = B.jobOf(t.id).prog; assert.deepEqual(p.plan, [{ dev: 'sda', items: ['rseq'] }]); assert.deepEqual(p.done, ['sda rseq']); assert.equal(p.vals[0].seq, null);
  assert.equal(B.handleEdgeBench('EDGE1', mine, { caps: ['bench'] }, t0 + B.REDELIVER_MS * 2 + 9).jobs.length, 0, '디스크를 읽기 시작한 작업은 다시 보내지 않는다');
  assert.deepEqual(B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], active: [{ runId: 'db-ffffffffffff', state: 'running' }] }, t0 + 5).cancel, ['db-ffffffffffff']);
  assert.equal(B.stopBench(t.id).how, 'asked'); assert.deepEqual(B.handleEdgeBench('EDGE1', mine, { caps: ['bench'], active: [{ runId: r.runId, state: 'running', run: true }] }, t0 + B.REDELIVER_MS * 2 + 10).stop, [r.runId]);
  // 맡지 않은 서버의 결과 · 모르는 결과는 버리되 받았다고 답한다(엣지가 영원히 다시 보내지 않게)
  const z = B.handleEdgeBench('EDGE1', new Map(), { caps: ['bench'], results: [{ runId: r.runId, result: DONE() }] }, t0 + B.REDELIVER_MS * 2 + 11); assert.deepEqual(z.ack, [r.runId]); await wait(150); assert.ok(B.jobOf(t.id), '맡지 않은 서버의 결과로 작업을 끝내지 않는다'); assert.equal((await B.runsOf(t)).some((x) => x.id === r.runId), false);
  assert.equal(B.cleanBenchResult({ kind: '__proto__', ran: 'yes', out: [1, 'a'], error: {} }).kind, 'unreachable'); assert.deepEqual(B.cleanBenchResult({ out: [1, 'a'] }).out, ['a']);
});
test('⑥ 엣지 — 도는 측정을 실제로 끊는다 · 413 이면 원문을 뺀다 · 목록에 없는 서버에는 설치하지 않는다', async () => {
  let aborted = false; const seen = [];
  const connect = async (o, fn) => fn({ exec: async () => ({ stdout: READY().join('\n') }), execStream: async (cmd, { signal, onLine }) => { seen.push(cmd); onLine(`##DB BEGIN 1 ${N16} read`); await new Promise((r) => { if (signal.aborted) r(); else signal.addEventListener('abort', r); }); aborted = true; return { code: null, aborted: true, stderr: '' }; } });
  const keys = { keyInfo: () => ({ fingerprint: 'SHA256:x' }), privateKeyForConnect: () => 'PEM' };
  const e = E.createEdgeBench({ keys, connect, targetKnown: () => false }); const job = { runId: 'db-0000000000aa', mode: 'read', id: 'fm-aaaa0001', host: '10.9.8.1', port: 22, username: 'dvcmon', expect: K.shas() };
  e.apply({ jobs: [job, job] }); assert.ok(await until(() => seen.length === 1)); assert.deepEqual(seen, [K.RUN_COMMANDS.read]); assert.equal(e.body().active[0].run, true);
  e.apply({ stop: [job.runId] }); assert.ok(await until(() => e.body().results.length === 1, 12_000)); assert.equal(aborted, true); const res = e.body().results[0].result; assert.equal(res.kind, 'stopped'); assert.ok(res.after?.length, '끊은 뒤 다시 접속해 확인한다');
  e.failed(413); e.body(); e.failed(413); assert.equal(e.body().results[0].result.kind, 'too-big'); e.apply({ ack: [job.runId] }); assert.equal(e.size(), 0);
  e.apply({ jobs: [{ ...job, runId: 'db-0000000000ab', mode: 'install' }] }); assert.equal(e.body().results[0].result.kind, 'unreachable'); assert.equal(seen.length, 1);
});
test('⑥ 실행기 — 준비가 안 됐으면 sudo 명령을 부르지 않는다 · 인증 거부는 다시 시도하지 않는다', async () => {
  const keys = { keyInfo: () => ({ fingerprint: 'SHA256:y' }), privateKeyForConnect: () => 'PEM' }; let ran = 0; let tries = 0;
  const bad = await R.benchOnce(target(), { mode: 'read', keys, connect: async (o, fn) => fn({ exec: async () => ({ stdout: READY(demo('pl-file-01').id).join('\n') }), execStream: async () => { ran += 1; return { code: 0 }; } }) }); assert.equal(bad.kind, 'not-ready'); assert.equal(ran, 0);
  const t = target({ id: 'fm-aaaa00ff', host: '10.9.8.77' }); const deny = async () => { tries += 1; const e = new Error('All configured authentication methods failed'); e.level = 'client-authentication'; throw e; };
  assert.equal((await R.benchOnce(t, { mode: 'read', keys, connect: deny })).kind, 'auth'); assert.equal((await R.benchOnce(t, { mode: 'read', keys, connect: deny })).kind, 'auth-stopped'); assert.equal(tries, 1);
  assert.equal((await R.benchOnce(t, { mode: 'read', keys: { ...keys, privateKeyForConnect: () => null } })).kind, 'no-key');
});

const EB = 'aaaaaaaaaaaa'; const eb = (mine, b, now) => B.handleEdgeBench('EDGE1', mine, { caps: ['bench', 'install'], boot: EB, ...b }, now);
test('⑥ 늦게 온 결과 — 실제로 건 시간으로 적고 간격 · 보류의 근거가 된다', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0021' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const M = 60_000; const r = B.requestBench(t, { mode: 'read', now: t0 });
  eb(mine, {}, t0); eb(mine, { active: [{ runId: r.runId, state: 'running', run: true, runAgo: 0 }] }, t0 + 1000);
  B.sweep(t0 + 30 * M); assert.equal(B.jobOf(t.id), null); const rec = B.readinessOf(t.id); assert.equal(rec.lastError.kind, 'lost'); assert.ok(rec.lastExecAt >= t0, '돌았을 수 있는 측정은 간격으로 친다');
  const y = eb(mine, { active: [{ runId: r.runId, state: 'running', held: true }] }, t0 + 40 * M); assert.deepEqual(y.cancel, [], '끝난 결과를 쥔 작업은 끊지 않는다');
  eb(mine, { results: [{ runId: r.runId, result: { ...DONE(), runMs: 5 * M, runAgo: 33 * M } }] }, t0 + 40 * M); assert.ok(await until(async () => (await B.runsOf(t)).some((x) => x.id === r.runId)));
  const g = (await B.runsOf(t)).find((x) => x.id === r.runId); assert.equal(g.at, t0 + 2 * M); assert.equal(g.ended, t0 + 7 * M);
});
test('⑥ 끊겼다 돌아온 엣지 — 아직 도는 측정은 되살리고 · 재시작한 엣지에는 부하 작업을 다시 보내지 않는다', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0022' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const M = 60_000; const r = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0);
  B.sweep(t0 + 11 * M); assert.equal(B.jobOf(t.id), null); assert.deepEqual(eb(mine, { active: [{ runId: r.runId, state: 'running', run: true, runAgo: 5 * M }] }, t0 + 12 * M).cancel, []); assert.equal(B.jobOf(t.id).runId, r.runId); assert.equal(B.readinessOf(t.id).lastError, null);
  fresh(); const u = target({ id: 'fm-aaaa0023' }); const m2 = new Map([[u.id, u]]); B.requestBench(u, { mode: 'read', now: t0 }); assert.equal(eb(m2, {}, t0).jobs.length, 1);
  assert.equal(eb(m2, { boot: 'bbbbbbbbbbbb' }, t0 + B.REDELIVER_MS + 1).jobs.length, 0, '받자마자 쟀을 수 있다'); assert.equal(eb(m2, {}, t0 + B.REDELIVER_MS + 1).jobs.length, 1, '같은 프로세스면 못 받은 것이다');
});
test('⑥ 쥐고 있는 옛 결과가 있으면 새 작업을 겹치지 않는다 · 보내기 직전에 간격을 다시 본다', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0024' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); const M = 60_000; const a = B.requestBench(t, { mode: 'read', now: t0 }); eb(mine, {}, t0); B.sweep(t0 + 11 * M);
  const c = B.requestBench(t, { mode: 'read', now: t0 + 12 * M }); assert.equal(c.ok, true, JSON.stringify(c)); assert.equal(eb(mine, { active: [{ runId: a.runId, state: 'running', held: true }] }, t0 + 12 * M).jobs.length, 0);
  eb(mine, { results: [{ runId: a.runId, result: { ...DONE(), runMs: 4 * M, runAgo: 2 * M } }] }, t0 + 13 * M); assert.ok(await until(() => B.readinessOf(t.id).lastExecAt === t0 + 11 * M));
  assert.equal(eb(mine, {}, t0 + 14 * M).jobs.length, 0); assert.equal(B.jobOf(t.id), null); assert.equal(B.readinessOf(t.id).lastTry.outcome, 'too-soon'); assert.ok(W.OUTCOME_TEXT['too-soon']);
});
test('⑤ 같은 기계의 다른 항목 — 간격 · 디스크 점검을 함께 막는다 · 대상을 지웠다 다시 시한을 피하지 못한다', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0025', host: '10.9.8.25' }); const v = target({ id: 'fm-aaaa0026', host: '10.9.8.25', username: 'x2' }); const mine = new Map([[t.id, t], [v.id, v]]); const t0 = Date.now(); const r = B.requestBench(t, { mode: 'read', now: t0 });
  assert.equal(L.benchState(v.id, v)?.busy, true, '디스크 점검도 같은 주소면 막는다'); assert.equal(A.requestAudit(v, { mode: 'run' }).code, 'bench-busy');
  eb(mine, {}, t0); eb(mine, { active: [{ runId: r.runId, state: 'running', run: true, runAgo: 0 }] }, t0 + 1000); eb(mine, { results: [{ runId: r.runId, result: DONE() }] }, t0 + 60_000); assert.ok(await idle(t.id));
  assert.equal(B.requestBench(v, { mode: 'read', peers: [t, v], now: t0 + 61_000 }).code, 'too-soon'); B.forgetReadiness(t.id); assert.equal(B.requestBench(t, { mode: 'read', now: t0 + 61_000 }).code, 'too-soon', '접속처를 바꿔도 간격은 남는다');
});
test('⑤ 옛 엣지 · 지우지 못한 파일은 까닭을 말한다', async () => {
  fresh(); const t = target({ id: 'fm-aaaa0027' }); const mine = new Map([[t.id, t]]); const t0 = Date.now(); B.requestBench(t, { mode: 'read', now: t0 }); B.handleEdgeBench('EDGE1', mine, undefined, t0); B.sweep(t0 + 31 * 60_000); assert.match(B.readinessOf(t.id).lastError.error, /옛 판/);
  const c = B.requestBench(t, { mode: 'read', now: t0 + 32 * 60_000 }); eb(mine, {}, t0 + 32 * 60_000); eb(mine, { results: [{ runId: c.runId, result: { ...DONE(), out: DONE().out.map((l) => l.replace(/ CLEAN 0$/, ' CLEAN 1')) } }] }, t0 + 33 * 60_000); assert.ok(await idle(t.id)); assert.equal(B.readinessOf(t.id).info.dirty, true);
});

/* ── ⑦ ── */
const users = { admin: { username: 'a', role: 'admin', scope: null }, operator: { username: 'o', role: 'operator', scope: null }, rscoped: { username: 'r', role: 'admin', scope: { vcenters: ['vc-x'] } }, wscoped: { username: 'w', role: 'admin', scope: { vcenters: [], writeVcenters: ['vc-x'] } }, demo: { username: 'thedvcdemp', role: 'viewer', scope: null } };
const app = express(); app.use(express.json()); app.use((req, _r, n) => { req.user = users[req.headers['x-test-user'] || 'admin']; n(); }); app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
after(() => { svc.stopFocusMon?.(); srv.close(); srv.closeAllConnections?.(); });
const call = async (m, p, { who = 'admin', body } = {}) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/tools/focus-mon/bench${p}`, { method: m, headers: { 'Content-Type': 'application/json', 'x-test-user': who }, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); let b = null; try { b = JSON.parse(text); } catch { /* */ } return { status: r.status, body: b, text }; };
test('⑦ 라우트 — 문 · 쓰기 확인 글자 · 상한 · 원문 · CSV · 중단', async () => {
  fresh(); const id = demo('kr-db-02').id; const other = demo('kr-was-01').id;
  for (const who of ['operator', 'rscoped', 'demo']) for (const [m, p, body] of [['GET', ''], ['GET', '/jobs'], ['GET', '/install-accounts'], ['GET', `/${id}/runs`], ['GET', `/${id}/export.csv`], ['GET', '/install.sh'], ['POST', '/run', { ids: [id], mode: 'check' }], ['POST', '/stop', { id }], ['POST', '/install', { ids: [id] }]]) assert.equal((await call(m, p, { who, body })).status, 403, `${who} ${m} ${p}`);
  for (const p of ['/run', '/stop', '/install']) assert.equal((await call('POST', p, { who: 'wscoped', body: { ids: [id], id, mode: 'quick' } })).status, 403, `쓰기 범위 제한 ${p}`);
  assert.equal((await call('POST', '/run', { body: { ids: [id], mode: 'write' } })).body.code, 'confirm'); assert.equal((await call('POST', '/run', { body: { ids: [id], mode: 'write', confirm: 'write' } })).status, 400);
  assert.equal((await call('POST', '/run', { body: { ids: [id], mode: 'install' } })).status, 400, '설치는 전용 문으로만'); assert.equal((await call('POST', '/run', { body: { ids: Array.from({ length: 11 }, (_, i) => `fm-zzzz00${10 + i}`), mode: 'read' } })).body.code, 'too-many');
  const g = (await call('GET', '')).body; assert.equal(g.limits.writeWord, '쓰기 측정'); assert.equal(g.rows.length, DEMO_TARGETS.length); assert.deepEqual(g.rows.flatMap((r) => r.slow.map((s) => `${r.name} ${s.dev}`)), ['pl-db-01 nvme0n1']);
  const r = (await call('POST', '/run', { body: { ids: [id, other, 'fm-none0000'], mode: 'quick' } })).body; assert.equal(r.started, 2); assert.equal(r.results[2].code, 'not-found');
  assert.equal((await call('POST', '/stop', { body: { id: other } })).body.how, 'dropped', '차례를 기다리던 것은 줄에서 뺀다'); assert.equal((await call('POST', '/stop', { body: { id: other } })).status, 409);
  assert.ok(await until(() => !B.jobOf(id), 30_000)); const runs = (await call('GET', `/${id}/runs`)).body.runs; assert.equal(runs[0].profile, 'quick'); assert.equal(runs[0].by, 'a'); assert.equal(runs[0].outcome, 'done');
  assert.match((await call('GET', `/run/${runs[0].id}/report.txt`)).text, /^##DB BEGIN 1 /); assert.equal((await call('GET', '/run/db-..%2f..%2fx/report.txt')).status, 404);
  const csv = (await call('GET', `/${id}/export.csv`)).text.split('\n'); assert.match(csv[0], /seq_read_MBps/); assert.ok(csv.length > 5);
  assert.match((await call('GET', '/install.sh')).text, /^#!\/bin\/sh/);
});

/* ── ⑧ ── */
test('⑧ 알림 보류 — 측정 동안과 그 표본이 구간에 남은 동안만 · 시한이 있다 · 디스크 지표만', () => {
  const M = 60_000; let s = { from: 1000 * M, to: null }; L.setBenchProbe(() => s);
  try {
    assert.equal(L.holdsDiskAlert('x', 5 * M, 999 * M), false); assert.equal(L.holdsDiskAlert('x', 5 * M, 1010 * M), true);
    assert.equal(L.holdsDiskAlert('x', 5 * M, 1000 * M + L.HOLD_MAX_MS + 7 * M), false, '끝났다는 소식이 없어도 영원히 보류하지 않는다');
    s = { from: 1000 * M, to: 1002 * M }; assert.equal(L.holdsDiskAlert('x', 5 * M, 1007 * M), true); assert.equal(L.holdsDiskAlert('x', 5 * M, 1009 * M), false);
  } finally { L.setBenchProbe(null); }
  assert.equal(L.holdsDiskAlert('x', 5 * M, Date.now()), false);
  assert.deepEqual([...L.HOLD_METRICS].sort(), ['disk', 'iow', 'wa']);
});

test('⑧ 알림 판정 주기 — 측정 중에는 디스크 지표만 건너뛰고 나머지는 판정한다', async () => {
  const AL = await import('../src/focusmon/alerts.js'); const store = await import('../src/focusmon/store.js'); AL._resetForTest(); const id = 'fm-aaaa0031'; const now = Date.now();
  for (const metric of ['cpu', 'iow']) assert.ok(AL.writeRule('create', { name: metric, metric, threshold: 50, durMin: 1, severity: 'crit', scope: { kind: 'record' } }).ok);
  for (let t = now - 100_000; t <= now - 1000; t += 2000) store.ingestSample(id, t, { cpu: { pct: 80, usr: 10, sys: 0, iow: 70, stl: 0 } }, null, t);
  store.drainWrites(100_000); const cyc = async (n) => { const sent = []; await AL.alertCycle({ store, targets: [{ id, name: 'A', host: '10.9.8.31' }], recordIds: new Set([id]), send: async (x) => { sent.push(x.key); }, now: n }); return sent.length; };
  L.setBenchProbe((_id, t) => (t?.host === '10.9.8.31' ? { from: now - 60_000, to: null, busy: true } : null));   // 알림은 대상까지 넘긴다(같은 기계의 다른 항목)
   try { assert.equal(await cyc(now), 1, 'CPU 만'); L.setBenchProbe(() => null); assert.equal(await cyc(now + 500), 1, '측정이 없으면 디스크 지표도 판정한다'); } finally { L.setBenchProbe(null); AL._resetForTest(); }
});

/* ── ⑨ ── */
test('⑨ 웹 글이 서버의 모든 이름을 안다', () => {
  for (const k of [...P.OUTCOMES, ...B.KINDS, 'lost', 'db']) assert.ok(W.OUTCOME_TEXT[k], `끝난 까닭 ${k}`);
  for (const k of P.READY_STATES) if (k !== 'ready') assert.ok(W.READY_BAD[k], `준비 ${k}`);
  for (const k of P.SKIPS) assert.ok(W.SKIP_TEXT[k]); for (const k of P.WDIR_STATES) if (k !== 'ok') assert.ok(W.WDIR_TEXT[k], `쓰기 자리 ${k}`);
  for (const k of P.ITEMS) assert.ok(W.ITEM_TEXT[k]); assert.deepEqual(W.PROFILES.map((p) => p.key), [...B.RUN_MODES]);
});

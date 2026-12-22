/**
 * test/_diskBenchBox.js — 디스크 속도 측정의 원격 실행 파일 · 준비 확인을 가짜 도구 · 가짜 /sys 로 실제로 돌리는 상자(focusMonBench3121 · focusMonBenchSafe3121 공용).
 * 바꾸는 것은 경로와 소유자 번호뿐이다 — 판정 줄은 배포되는 글자 그대로 돈다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const K = await import('../src/focusmon/bench/bundle.js');
const P = await import('../src/focusmon/bench/parse.js');
const fakeJson = (w) => JSON.stringify({ jobs: [{ error: 0, read: w ? {} : { io_bytes: 3e9, total_ios: 3000, runtime: 3000, clat_ns: { mean: 1e6, percentile: { '99.000000': 2e6 } } }, write: w ? { io_bytes: 1e9, total_ios: 1000, runtime: 2000, clat_ns: { mean: 1e6, percentile: { '99.000000': 2e6 } } } : {} }] });
export function makeBox(TMP) {
  fs.chmodSync(TMP, 0o755);
return function box({ busy = 0, conf = '', avail = 900_000_000, total = 1_000_000_000, tran = 'sas', limit = 0, realSample = false } = {}) {
  const d = fs.mkdtempSync(path.join(TMP, 'box-')); const bin = path.join(d, 'bin'); const data = path.join(d, 'data'); fs.mkdirSync(bin); fs.mkdirSync(data, { mode: 0o755 }); fs.mkdirSync(path.join(d, 'sys/block/sda'), { recursive: true }); fs.mkdirSync(path.join(d, 'sys/block/sdb'), { recursive: true });
  fs.writeFileSync(path.join(d, 'sys/block/sda/size'), `${100 * 2 ** 21}\n`); fs.writeFileSync(path.join(d, 'sys/block/sdb/size'), '2048\n');
  const cf = path.join(d, 'conf'); fs.writeFileSync(cf, conf.replaceAll('@DATA@', data), { mode: 0o644 });
  const sh = (n, t) => fs.writeFileSync(path.join(bin, n), `#!/bin/sh\n${t}\n`, { mode: 0o755 });
  sh('lsblk', `case "$*" in *NAME,MODEL*) echo 'NAME="sda" MODEL="X1" SIZE="107374182400" ROTA="0" TRAN="${tran}"' ;; *NAME,TRAN*) echo "sda ${tran}" ;; *NAME,TYPE*) echo 'sda disk' ;; esac`);
  sh('findmnt', 'echo /dev/sda1'); sh('df', `echo H; echo "/dev/sda1 ${total} 0 ${avail} 0% /"`); sh('ionice', 'shift 2; exec "$@"'); sh('sleep', realSample ? '[ "$1" != 2 ] || exec /bin/sleep 2; exec /bin/sleep 0.1' : 'exec /bin/sleep 0.1');   // 1초 심장박동을 줄여 시험을 빠르게
  sh('fio', `case "$1" in --version) echo fio-3.7; exit ;; --enghelp) echo libaio; exit ;; esac
echo "$*" >> ${d}/fio.log
for a in "$@"; do case "$a" in --filename=${data}/*) echo x > "\${a#--filename=}.probe"; rm -f "\${a#--filename=}.probe"; head -c 2097152 /dev/zero > "\${a#--filename=}" ;; esac; done
case "$*" in *write*) echo '${fakeJson(true)}' ;; *) echo '${fakeJson(false)}' ;; esac`);
  const cnt = path.join(d, 'cnt'); // diskstats 는 두 번 읽힌다 — 둘째는 io_ticks 가 busy% 만큼 늘어난다
  sh('diskstats', `n=$(cat ${cnt} 2>/dev/null || echo 0); echo $((n + 1)) > ${cnt}; echo "8 0 sda 1 0 0 0 0 0 0 0 0 $((1000 + n * ${busy * 20})) 0"`);
  const uid = process.getuid();
  const fix = (x) => x.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin', `PATH=${bin}:/usr/sbin:/usr/bin:/sbin:/bin`).replace('SYS=/sys', `SYS=${d}/sys`).replace(`CONF=${K.CONF_PATH}`, `CONF=${cf}`)
    .replaceAll('/run/dvc-disk-bench.', `${d}/run.`).replaceAll('cat /proc/diskstats', 'diskstats').replaceAll('/tmp/dvc-disk-bench.', `${d}/work.`)
    .replace('0:*[2367]?|0:*[2367]) return 1 ;; 0:*) return 0 ;;', `${uid}:*[2367]?|${uid}:*[2367]) return 1 ;; ${uid}:*) return 0 ;;`)
    .replace('owned_path() { p=$1; while :; do owned "$p" || return 1; [ "$p" != / ] || return 0;', `owned_path() { p=$1; while :; do owned "$p" || return 1; [ "$p" != ${d} ] || return 0;`);   // 임시 폴더 위쪽(/tmp)은 누구나 쓸 수 있다 — 상자 안까지만 본다
  const t = limit ? fix(K.wrapperText()).replace('LIMIT_S=800', `LIMIT_S=${limit}`) : fix(K.wrapperText());
  const rd = path.join(d, 'r.sh'); fs.writeFileSync(rd, fix(K.readyCommand()));
  const w = path.join(d, 'w.sh'); fs.writeFileSync(w, t); fs.chmodSync(d, 0o755);
  const drop = process.getuid() === 0 ? { uid: 65534, gid: 65534 } : {};   // root 로 돌면 수집 계정 대신 nobody 로(root 는 못 읽는 것이 없다)
  // 준비 확인은 일반 계정으로 돈다 · edit = 글자를 바꿔 볼 때
  const ready = ({ edit = (x) => x } = {}) => { fs.writeFileSync(`${rd}.x`, edit(fs.readFileSync(rd, 'utf8'))); fs.chmodSync(`${rd}.x`, 0o755); return P.parseReady(spawnSync('sh', [`${rd}.x`], { encoding: 'utf8', timeout: 60_000, ...drop }).stdout.split('\n')); };
  return { d, data, sh, ready, run: (mode, input = '') => spawnSync('sh', [w, mode], { input, encoding: 'utf8', timeout: 60_000 }), spawn: (mode, o = {}) => spawn('sh', [w, mode], { stdio: ['ignore', 'pipe', 'ignore'], ...o }), fio: () => { try { return fs.readFileSync(path.join(d, 'fio.log'), 'utf8').trim().split('\n'); } catch { return []; } }, left: () => fs.readdirSync(d).filter((x) => x.startsWith('work.')).concat(fs.readdirSync(data)) };
};
}

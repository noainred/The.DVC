/**
 * 반증 13회차 I — 설치 · 제거 잠금의 가장자리 · 시험 하네스(낮음 L13-1 ~ L13-8 · 사용자 결정 4). 12회차 재설계의 불변식 ① ~ ⑥ 은 그대로 두고 가장자리를 닫는다:
 *
 *  L13-1  부모(잠금을 쥔 셸)가 견디는 신호를 **끝내는 신호 표 전부**로(lib VP_TERM_SIGNUMS — signal(7) 의 Term · Core 가운데 bash 가 잡을 수 있는 것 · 실시간 신호 포함).
 *         예전에는 INT · TERM · HUP · QUIT 넷뿐이라 USR1 · ALRM · PIPE … 하나면 부모만 죽고 자식이 잠금 없이 돌았다. 막지 못하는 것은 KILL · 예약 실시간 32 · 33(남긴 것).
 *  L13-2  자식만 신호를 받으면 그때 돌던 명령이 끝난 뒤 멈춘다(자식이 같은 표에 vp_sig_stop) — 고아 명령 없이 · 잠금은 그때까지. 문서의 '자식에게 kill' 안내도 사실대로.
 *  L13-3  잠금 폴더를 만들지 못하면 mkdir 의 사유 그대로(읽기 전용 · 가득 참) · 위 길 판정 실패는 원시 코드가 아니라 문장으로.
 *  L13-4  바로 위 폴더가 sticky 면 멈춤(문서 · 주석과 같게) · '바로잡기' 안내를 빼고 '폴더째 치우기' 만(이미 연 fd 가 잠금을 계속 쥔다) · 잠금 파일도 root 소유 · 그룹/기타 권한 없음.
 *  L13-5  자식이 신호로 끝나면 부모도 같은 신호로 끝난다(Ctrl-C 면 install.sh 를 차례로 부르는 스크립트도 멈춘다) — 코어 신호는 128+n 그대로.
 *  L13-6  시험 공백 — flock 없음 갈래 · '/dev 통째 묶기' 스윕(뜻으로 · 저장소 시험 전체 — 표본 fixtures/devBindSweep.json) · 위 넷.
 *  L13-7  문서 · 주석 세 곳.   L13-8  CDPATH 가 내보내져도 SCRIPT_DIR 이 한 줄(맞는 폴더).
 *  사용자 결정 4  secResidual1127G2Sudo G4 의 호스트 /dev 통째(쓰기 가능) 묶기 → 공용 헬퍼 nsDevCoverLines + 앞뒤 장치 단언.
 *
 * ⚠ 잠금 시험은 이 파일의 임시 폴더 안 잠금 자리(VP_INSTALL_LOCK_DIR 를 바꾼 대역 스크립트)로만 한다 — 호스트 /run 을 쓰지 않는다. tmpfs · 대역 장치는 사설 마운트 이름공간 안에서만.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBindMounts, nsDevCoverLines, devState, NS_DEVS } from './_nsDev.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OFF = path.join(ROOT, 'packaging/offline');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const INSTALL = rd('packaging/offline/install.sh');
const UNINSTALL = rd('packaging/offline/uninstall.sh');
const LIBTXT = rd('packaging/offline/release-verify-lib.sh');
const LIB = path.join(OFF, 'release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg13i-'));
fs.chmodSync(BASE, 0o755);
const mountsUnder = (dir) => fs.readFileSync('/proc/self/mounts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((m) => m && (m === dir || m.startsWith(`${dir}/`)));
// 반증 14회차 I L14-6: 예전에는 pid 숫자를 적어 두고 끝에서 모두에게 SIGKILL 을 보냈다 — 이미 끝나 거둔(reap) 자식의 pid 는 커널이 다시 내줄 수 있어, root 로 도는 이 파일이
//   무관한 프로세스를 죽일 수 있었다. 이제 ChildProcess 를 적고 **아직 끝나지 않은 우리 자식**(exitCode · signalCode 둘 다 null — 거두기 전이라 pid 가 다른 프로세스에 가지 않는다)에만 보낸다.
const kids = [];
after(() => {
  for (const c of kids) if (c.exitCode === null && c.signalCode === null) { try { c.kill('SIGKILL'); } catch { /* 이미 끝남 */ } }
  const left = mountsUnder(BASE);
  if (left.length) { console.error(`[ossecDbg13I] ${BASE} 아래에 마운트가 남아 지우지 않습니다: ${left.join(' ')}`); return; }
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
});
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
const TOP2 = /\nset -euo pipefail\n(?:#[^\n]*\n)*(VP_ARGV=\("\$@"\)\nVP_LOCK_HELD_BY="\$\{VP_INSTALL_LOCK_HELD:-\}"; unset VP_INSTALL_LOCK_HELD\n)/.exec(INSTALL)?.[1];
const rootOnly = IS_ROOT && spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nc="$(vp_path_controllers "$1")" && [[ -z "$c" ]]`, '_', BASE]).status === 0;
const SKIP_LOCK = !rootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다';
const CAN_NS = IS_ROOT && spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0;
const HAS_SETPRIV = spawnSync('setpriv', ['--help']).status === 0;
const HAS_DEFSIG = spawnSync('env', ['--default-signal', 'true']).status === 0;

/** dir 에 대역 스크립트(self.sh)를 만든다 — 맨 앞 두 줄은 install.sh 의 것 그대로 · 잠금 자리는 lockDir · 잡힌 뒤 body(12회차 시험과 같은 꼴) */
function fixture(dir, body, lockDir = path.join(dir, 'lk')) {
  const f = path.join(dir, 'self.sh');
  fs.writeFileSync(f, `#!/bin/bash\nset -euo pipefail\n${TOP2}source ${JSON.stringify(LIB)}\nVP_INSTALL_LOCK_DIR=${JSON.stringify(lockDir)}\nvp_install_lock "$0" "\${VP_ARGV[@]}" || exit 1\n${body}\n`, { mode: 0o755 });
  return { f, lk: lockDir, lock: path.join(lockDir, 'install.lock') };
}
const run = (f, args = [], opt = {}) => spawnSync('bash', [f, ...args], { encoding: 'utf8', cwd: '/', timeout: 30000, ...opt });
/** 뒤에서 띄운다 — 모든 신호를 기본 동작으로 되돌려(env --default-signal — 이 셸 · node 가 무시로 물려주는 신호가 있다) · 'exit' 로 부모의 끝을 받는다 */
function bg(argv, opt = {}) {
  const c = spawn('env', ['--default-signal', ...argv], { cwd: '/', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
  kids.push(c);
  let out = ''; c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; });
  const done = new Promise((res) => c.on('exit', (code, sig) => res({ code, sig, get out() { return out; } })));
  return { pid: c.pid, done, out: () => out };
}
const waitFor = async (p, ms = 10000) => { const t = Date.now(); while (!fs.existsSync(p)) { if (Date.now() - t > ms) throw new Error(`기다림 시한: ${p}`); await new Promise((r) => setTimeout(r, 20)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1][0] !== 'Z'; } catch { return false; } };
const childOf = (pid) => fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number);
/** pid 아래(자손)에서 이름(comm)이 name 인 프로세스가 exec 를 마칠 때까지 기다린다 — 그룹 신호는 그 뒤에 보내야 손자도 받는다.
 *  알림 파일(: > in)만 보고 보내면 bash 가 다음 명령(sleep)을 fork 하기 직전 · fork 한 뒤 exec 하기 전에 신호가 닿을 수 있다 — 그러면 sleep 은 TERM 을
 *  받지 않고(fork 직전이면 아직 없고 · exec 전이면 물려받은 bash 처리기가 삼킨다) bash 는 걸어 둔 trap 을 그 명령이 끝난 뒤에야 돌린다(bash 의 정해진 동작).
 *  main CI 50449796192 의 '곧 멈춘다' 30068ms 가 그 꼴이다(시험의 경쟁 — 제품 동작은 그대로). fs.watch 로 곧바로 보내면 재현된다. */
const waitDesc = async (pid, name, ms = 10000) => {
  const t = Date.now();
  for (;;) {
    const q = [pid];
    while (q.length) {
      let ks = [];
      try { ks = childOf(q.shift()); } catch { /* 그새 끝남 */ }
      for (const k of ks) {
        q.push(k);
        try { if (fs.readFileSync(`/proc/${k}/comm`, 'utf8').trim() === name) return k; } catch { /* 그새 끝남 */ }
      }
    }
    if (Date.now() - t > ms) throw new Error(`기다림 시한: ${pid} 아래 ${name}`);
    await sleep(5);
  }
};
const sigIgn = (pid) => BigInt(`0x${(/^SigIgn:\s+([0-9a-f]+)$/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8')) || [])[1] || '0'}`);

/* signal(7) 의 기본 동작 — lib 의 표와 따로 적는다(lib 의 표를 줄이는 변이를 이 목록이 잡는다). Linux x86_64 · aarch64 번호(os.constants 로 대조). */
const TERM_DEFAULT = ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGILL', 'SIGTRAP', 'SIGABRT', 'SIGBUS', 'SIGFPE', 'SIGUSR1', 'SIGSEGV', 'SIGUSR2', 'SIGPIPE', 'SIGALRM', 'SIGTERM',
  'SIGSTKFLT', 'SIGXCPU', 'SIGXFSZ', 'SIGVTALRM', 'SIGPROF', 'SIGIO', 'SIGPWR', 'SIGSYS'];
const CORE_DEFAULT = new Set(['SIGQUIT', 'SIGILL', 'SIGTRAP', 'SIGABRT', 'SIGBUS', 'SIGFPE', 'SIGSEGV', 'SIGXCPU', 'SIGXFSZ', 'SIGSYS']);
const RT_LO = 34; const RT_HI = 64;   // glibc 의 SIGRTMIN ~ SIGRTMAX(32 · 33 은 C 라이브러리 예약 — 아래 시험이 bash 가 못 잡음을 고정)
const TERM_NUMS = [...TERM_DEFAULT.map((n) => os.constants.signals[n]), ...Array.from({ length: RT_HI - RT_LO + 1 }, (_, i) => RT_LO + i)];

/* ── 신호 표 — lib 의 표가 signal(7) 의 끝내는 신호 전부와 같다 ─────────────────────────────────────────────── */
test('L13-1 신호 표 — lib 의 VP_TERM_SIGNUMS · 이름이 signal(7) 의 끝내는 신호(Term · Core) 가운데 잡을 수 있는 것 전부와 같다(KILL · STOP · 무시 · 멈춤 신호 · 예약 32 · 33 없음) · 이름과 번호가 맞는다', () => {
  const r = spawnSync('bash', ['-c', `set -euo pipefail\nsource ${JSON.stringify(LIB)}\nfor i in "\${!VP_TERM_SIGNUMS[@]}"; do echo "\${VP_TERM_SIGNAMES[i]} \${VP_TERM_SIGNUMS[i]} $(kill -l "\${VP_TERM_SIGNUMS[i]}")"; done`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.trim().split('\n').map((l) => l.split(' '));
  assert.deepEqual(rows.map((x) => Number(x[1])), TERM_NUMS, '번호가 signal(7) 의 끝내는 신호 전부 · 같은 순서');
  for (const [name, num, bashName] of rows) {
    if (Number(num) < RT_LO) {
      assert.equal(`SIG${name}`, Object.keys(os.constants.signals).find((k) => os.constants.signals[k] === Number(num) && k !== 'SIGPOLL' && k !== 'SIGIOT'), `${name} ↔ ${num}`);
      assert.equal(bashName, name, `bash 의 이름과 같다: ${name}`);
    } else {
      assert.equal(name, Number(num) === RT_LO ? 'RTMIN' : `RTMIN+${Number(num) - RT_LO}`);
      assert.match(bashName, /^RTM(IN|AX)/);
    }
  }
  for (const n of [9, 17, 18, 19, 20, 21, 22, 23, 28, 32, 33]) assert.ok(!rows.some((x) => Number(x[1]) === n), `${n} 은 표에 없다(막을 수 없거나 끝내지 않는다)`);
  // 부르는 셸의 IFS 가 무엇이든(빈 값 · 줄바꿈만) 같은 표 — kill -l 의 출력을 나누는 데 기대지 않는다
  for (const ifs of ["IFS=''", "IFS=$'\\n'", "IFS=:"]) {
    const x = spawnSync('bash', ['-c', `${ifs}\nsource ${JSON.stringify(LIB)}\nprintf '%s\\n' "\${VP_TERM_SIGNUMS[@]}"`], { encoding: 'utf8' });
    assert.equal(x.stdout.trim().split('\n').map(Number).join(','), TERM_NUMS.join(','), `${ifs}: ${x.stdout}${x.stderr}`);
  }
});

test('L13-1 닫히는 쪽 — 이 셸에서 끝내는 신호 표를 만들지 못하면(kill -l 실패) 표가 비고 잠금을 두지 않고 멈춘다(반쯤 찬 표로 돌지 않는다 · 아무것도 만들지 않는다)', { skip: SKIP_LOCK }, () => {
  // kill -l 이 실패 · 이름 수만큼 내지 못함 · 번호가 아닌 것을 냄 — 셋 모두 표를 비운다
  for (const fake of ['kill() { return 1; }', 'kill() { echo 1; }', 'kill() { local a; for a in "$@"; do [[ "$a" == -l ]] || echo x; done; }']) {
    const d = tmp('t1z');
    const lk = path.join(d, 'lk');
    const f = path.join(d, 'self.sh');
    fs.writeFileSync(f, `#!/bin/bash\nset -euo pipefail\n${TOP2}${fake}\nsource ${JSON.stringify(LIB)}\nunset -f kill\necho "n=\${#VP_TERM_SIGNUMS[@]}"\nVP_INSTALL_LOCK_DIR=${JSON.stringify(lk)}\nvp_install_lock "$0" "\${VP_ARGV[@]}" || exit 1\necho BODY\n`);
    const r = run(f);
    assert.equal(r.status, 1, `${fake}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^n=0$/m, `${fake}: 표가 비었다`);
    assert.match(r.stderr, /✖ 이 셸에서 끝내는 신호 표\(kill -l\)를 만들지 못해 잠금을 쥔 실행이 신호를 견디게 할 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다/, fake);
    assert.doesNotMatch(r.stdout, /BODY/);
    assert.equal(fs.existsSync(lk), false, '잠금 자리를 만들지 않는다');
  }
});

test('L13-1 남긴 것 — 예약 실시간 신호 32 · 33 은 bash 가 처리기를 걸지 못한다(SigCgt 에 없다 — 물려받은 처리 그대로) · 34(RTMIN) · 표의 신호는 걸린다', async () => {
  // 처리기가 걸렸는지는 /proc/<pid>/status 의 SigCgt(잡는 신호 비트)로 본다 — 물려받은 처리(기본 · 무시)와 상관없이 같은 답이다
  const c = spawn('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_trap_term_sigs ':'; trap ':' 32 33; echo ready; read -r _`], { stdio: ['pipe', 'pipe', 'ignore'] });
  kids.push(c);
  await new Promise((res) => c.stdout.once('data', res));
  const cgt = BigInt(`0x${(/^SigCgt:\s+([0-9a-f]+)$/m.exec(fs.readFileSync(`/proc/${c.pid}/status`, 'utf8')) || [])[1]}`);
  c.stdin.end('\n');
  const bit = (n) => (cgt >> BigInt(n - 1)) & 1n;
  for (const n of [32, 33]) assert.equal(bit(n), 0n, `${n}: 처리기를 걸지 못한다(C 라이브러리 예약 — 남긴 것)`);
  for (const n of TERM_NUMS) assert.equal(bit(n), 1n, `${n}: 표의 신호는 처리기가 걸린다`);
  await new Promise((res) => c.on('exit', res));
});

/* ── L13-1 부모는 표의 신호 전부를 견딘다 ─────────────────────────────────────────────────────────────── */
test('L13-1 잠금 ④ — 부모에게만 표의 끝내는 신호 전부(53개 · KILL 제외)를 보내도 부모는 살아 잠금을 쥔다(다른 실행 1) · 자식은 끝까지 돌고 · 부모는 자식의 끝 코드(5)로 끝난다', { skip: (SKIP_LOCK || !HAS_DEFSIG) && 'root · root 전용 임시 폴더 · env --default-signal 필요' }, async () => {
  const d = tmp('t1');
  const inF = path.join(d, 'in'); const doneF = path.join(d, 'done');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 2; : > ${JSON.stringify(doneF)}; exit 5; fi\necho FREE`);
  const p = bg(['bash', f, 'hold']);
  await waitFor(inF);
  assert.equal(sigIgn(p.pid), 0n, '부모가 무시로 물려받은 신호가 없다(그래야 신호마다 뜻이 있다)');
  const [kid] = childOf(p.pid);
  assert.ok(kid > 0, '자식이 떠 있다');
  for (const n of TERM_NUMS) process.kill(p.pid, n);
  await sleep(300);
  assert.ok(alive(p.pid), `부모가 살아 있다(잠금을 쥔 채): ${p.out()}`);
  assert.ok(alive(kid), '자식도 살아 있다(신호는 부모에게만)');
  const second = run(f);
  assert.equal(second.status, 1, `그동안 다른 실행은 잠금에 막힌다: ${second.stdout}${second.stderr}`);
  assert.match(second.stderr, /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다/);
  const r = await p.done;
  assert.deepEqual([r.code, r.sig], [5, null], `자식의 끝 코드: ${JSON.stringify(r)} ${r.out}`);
  assert.ok(fs.existsSync(doneF), '자식은 끝까지 돌았다');
  assert.match(run(f).stdout, /FREE/, '부모가 끝나면 잠금이 풀린다');
});

/* ── L13-2 자식에게만 온 신호 — 돌던 명령이 끝난 뒤 멈춘다 ──────────────────────────────────────────────── */
const HAS_PY = spawnSync('python3', ['-c', 'pass']).status === 0;
/** node 는 실시간 신호로 끝난 프로세스를 'exit' 에서 code 0 으로 알린다(실측) — 그 갈래는 파이썬이 waitpid 상태를 그대로 적는다(WAIT -<신호> · WAIT <코드>) */
const PY_WAIT = "import subprocess,sys\np=subprocess.run(sys.argv[1:])\nprint('WAIT', p.returncode)";
test('L13-2 · L13-5 — 자식에게만 TERM · HUP · INT · USR1 · RTMIN+3 이 와도 그때 돌던 명령(손자)이 끝날 때까지 자식 · 잠금이 남고(다른 실행 1) · 손자가 끝나면 알리고 멈춘다 · 고아 없음 · 부모는 같은 신호로 끝난다', { skip: (SKIP_LOCK || !HAS_DEFSIG || !HAS_PY) && 'root · root 전용 임시 폴더 · env --default-signal · python3 필요' }, async () => {
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT', 'SIGUSR1', RT_LO + 3]) {
    const d = tmp('t2');
    const inF = path.join(d, 'in'); const doneF = path.join(d, 'done');
    // 손자 = 바깥 명령 sleep(교체 구간 밖의 chown -R · restorecon -R · 제거의 rm -rf 자리)
    const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 1.5; : > ${JSON.stringify(doneF)}; exit 0; fi\necho FREE`);
    const py = typeof sig === 'number';
    const p = py ? bg(['python3', '-I', '-c', PY_WAIT, 'bash', f, 'hold']) : bg(['bash', f, 'hold']);
    await waitFor(inF);
    const parent = py ? childOf(p.pid)[0] : p.pid;
    const [kid] = childOf(parent);
    // 손자(sleep)가 exec 를 마칠 때까지(2026-12-19 반증 — 예전 고정 50ms: 바쁘면 손자가 아직 없어 단언이 깨지거나, 손자 fork 전에 신호가 닿아 trap 이 곧바로 돌 수 있었다)
    const grand = await waitDesc(kid, 'sleep');
    assert.ok(grand > 0, `${sig}: 손자(sleep)가 떠 있다`);
    process.kill(kid, sig);
    await sleep(250);
    assert.ok(alive(kid), `${sig}: 자식은 돌던 명령이 끝날 때까지 살아 있다(예전: 바로 죽고 손자는 고아)`);
    assert.ok(alive(grand), `${sig}: 손자는 신호를 받지 않았다`);
    const second = run(f);
    assert.equal(second.status, 1, `${sig}: 손자가 도는 동안 잠금이 남는다(예전 rc 0 — 겹쳐 돎): ${second.stdout}${second.stderr}`);
    const r = await p.done;
    const name = typeof sig === 'number' ? 'RTMIN+3' : sig.slice(3);
    assert.match(r.out, new RegExp(`✖ self\\.sh 가 신호 ${name.replace('+', '\\+')} 을 받아 멈췄습니다\\(그때 돌던 명령이 끝난 뒤 — 잠금은 그때까지 쥐었습니다\\)`), `${sig}: ${r.out}`);
    assert.equal(fs.existsSync(doneF), false, `${sig}: 그 뒤 줄은 돌지 않았다(멈췄다)`);
    assert.equal(alive(grand), false, `${sig}: 손자는 끝났다(고아가 남지 않는다)`);
    // L13-5: 자식의 끝 코드 128+n → 부모가 같은 신호로 끝난다
    if (py) assert.match(r.out, new RegExp(`^WAIT -${sig}$`, 'm'), `실시간 신호도 그 신호로 끝난다: ${r.out}`);
    else assert.deepEqual([r.code, r.sig], [null, sig], `${sig}: 부모의 끝: ${JSON.stringify(r)}`);
    assert.match(run(f).stdout, /FREE/, `${sig}: 잠금이 풀렸다`);
  }
});

test('반증 14회차 I L14-5 — 돌던 명령(손자)을 기다리는 동안 신호가 둘 이상 쌓이면 먼저 보낸 신호가 아니라 INT 가 있으면 INT · 없으면 번호가 가장 낮은 신호의 꼴로 알리고 끝난다(반증 16회차 I16-3 — HUP · INT 두 차례 · 셋 포함 · 주석 · 문서가 말하는 동작) · 알림은 한 번 · 잠금은 풀린다', { skip: (SKIP_LOCK || !HAS_DEFSIG) && 'root · root 전용 임시 폴더 · env --default-signal 필요' }, async () => {
  // 예전 주석 · 문서는 '첫 신호의 꼴로 끝난다' 였다(14회차) — 16회차 글 '번호가 낮은 신호부터' 도 HUP(1) · INT(2) 가 함께 쌓이면 틀렸다(반증 16회차 I16-3 — 어느 차례든 INT).
  //   규칙: 쌓인 것 가운데 INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호(온 차례 무관 — bash 5.2.21 에서 표의 순서쌍 2,756벌 · 셋 205벌 재현과 맞다). 기대값은 규칙으로 낸다.
  //   코어 신호(QUIT 등)는 부모가 다시 보내지 않아 128+n 으로 끝난다 — 이 시험의 벌은 모두 코어가 아닌 신호가 이기는 벌이다.
  const winner = (sigs) => (sigs.includes('SIGINT') ? 'SIGINT' : [...sigs].sort((x, y) => os.constants.signals[x] - os.constants.signals[y])[0]);
  const sets = [['SIGTERM', 'SIGINT'], ['SIGTERM', 'SIGHUP'], ['SIGUSR1', 'SIGHUP', 'SIGTERM'], ['SIGHUP', 'SIGINT'], ['SIGINT', 'SIGHUP'], ['SIGUSR1', 'SIGINT', 'SIGHUP'], ['SIGQUIT', 'SIGHUP'], ['SIGALRM', 'SIGUSR2']];
  assert.deepEqual(sets.map(winner), ['SIGINT', 'SIGHUP', 'SIGHUP', 'SIGINT', 'SIGINT', 'SIGINT', 'SIGHUP', 'SIGUSR2'], '규칙의 답(번호만으로는 HUP · INT 벌이 HUP 이 된다)');
  for (const sigs of sets) {
    const want = winner(sigs);
    const d = tmp('t25');
    const inF = path.join(d, 'in'); const doneF = path.join(d, 'done');
    const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 1; : > ${JSON.stringify(doneF)}; exit 0; fi\necho FREE`);
    const p = bg(['bash', f, 'hold']);
    await waitFor(inF);
    const [kid] = childOf(p.pid);
    // 손자(sleep)가 exec 를 마칠 때까지(main v3.111.1 의 waitDesc — 고정 50ms 는 바쁜 러너에서 손자 fork 전에 신호가 닿을 수 있다)
    assert.ok(await waitDesc(kid, 'sleep') > 0, `${sigs}: 손자(sleep)가 떠 있다`);
    for (const sg of sigs) { process.kill(kid, sg); await sleep(40); }
    assert.ok(alive(kid), `${sigs}: 손자가 끝날 때까지 자식은 산다(신호가 쌓인다)`);
    const r = await p.done;
    const notes = [...r.out.matchAll(/✖ self\.sh 가 신호 (\S+) 을 받아 멈췄습니다/g)].map((m) => m[1]);
    assert.deepEqual(notes, [want.slice(3)], `${sigs.join(' → ')}: INT 가 있으면 INT · 없으면 번호가 가장 낮은 신호 하나로 알린다(먼저 보낸 ${sigs[0]} 와 무관): ${r.out}`);
    assert.deepEqual([r.code, r.sig], [null, want], `${sigs.join(' → ')}: 부모도 그 신호로 끝난다: ${JSON.stringify(r)}`);
    assert.equal(fs.existsSync(doneF), false, '그 뒤 줄은 돌지 않았다');
    assert.match(run(f).stdout, /FREE/, `${sigs}: 잠금이 풀렸다`);
  }
});

test('L13-2 — 자식이 알림을 쓸 표준 오류가 끊겨 있어도(| tee 가 죽은 꼴) 보낸 신호의 꼴로 끝난다(처리 안에서 뒤 신호를 버림 — 기본으로 되돌리면 알림을 쓰다 SIGPIPE 로 죽어 TERM 이 PIPE 로 바뀌었다)', { skip: (SKIP_LOCK || !HAS_DEFSIG) && 'root · root 전용 임시 폴더 · env --default-signal 필요' }, async () => {
  const d = tmp('t2p');
  const inF = path.join(d, 'in');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 1; exit 0; fi\necho FREE`);
  const c = spawn('env', ['--default-signal', 'bash', f, 'hold'], { cwd: '/', stdio: ['ignore', 'ignore', 'pipe'] });
  kids.push(c);
  const done = new Promise((res) => c.on('exit', (code, sig) => res({ code, sig })));
  await waitFor(inF);
  c.stderr.destroy();   // 읽는 쪽을 닫는다 — 자식의 알림 쓰기는 EPIPE · SIGPIPE
  await sleep(100);
  const [kid] = childOf(c.pid);
  process.kill(kid, 'SIGTERM');
  const r = await done;
  assert.deepEqual([r.code, r.sig], [null, 'SIGTERM'], `보낸 신호(TERM)로 끝난다: ${JSON.stringify(r)}`);
  assert.match(run(f).stdout, /FREE/);
});

test('L13-2 — 프로세스 그룹 전체에 보낸 TERM(문서의 곧바로 멈추기 · 터미널 Ctrl-C 와 같은 꼴)은 손자까지 곧 멈추고 · 부모는 TERM 으로 끝난다 · 잠금이 풀린다', { skip: (SKIP_LOCK || !HAS_DEFSIG) && 'root · root 전용 임시 폴더 · env --default-signal 필요' }, async () => {
  const d = tmp('t2g');
  const inF = path.join(d, 'in');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 30; exit 0; fi\necho FREE`);
  const p = bg(['bash', f, 'hold'], { detached: true });
  await waitFor(inF);
  await waitDesc(p.pid, 'sleep');   // 손자(sleep)가 exec 를 마친 뒤에 보낸다 — 그 전에 보내면 손자가 TERM 을 받지 못해 30초를 기다린다(위 waitDesc)
  const t0 = Date.now();
  process.kill(-p.pid, 'SIGTERM');
  const r = await p.done;
  assert.ok(Date.now() - t0 < 5000, '곧 멈춘다(손자 sleep 30 을 기다리지 않는다)');
  assert.deepEqual([r.code, r.sig], [null, 'SIGTERM'], JSON.stringify(r));
  assert.match(r.out, /신호 TERM 을 받아 멈췄습니다/);
  assert.match(run(f).stdout, /FREE/);
});

/* ── L13-5 끝나는 꼴 ─────────────────────────────────────────────────────────────────────────────────── */
test('L13-5 — Ctrl-C(프로세스 그룹에 INT)면 install.sh 를 차례로 부르는 스크립트도 멈춘다(예전: 부모가 130 으로 정상 종료 → 둘째 실행이 돌았다)', { skip: (SKIP_LOCK || !HAS_DEFSIG) && 'root · root 전용 임시 폴더 · env --default-signal 필요' }, async () => {
  const d = tmp('t5');
  const inF = path.join(d, 'in');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 30; exit 0; fi\necho RAN-2`);
  const wrap = path.join(d, 'wrap.sh');
  fs.writeFileSync(wrap, `bash ${JSON.stringify(f)} hold; echo "WRAP after run 1 rc=$?"\nbash ${JSON.stringify(f)}; echo "WRAP after run 2 rc=$?"\necho WRAP-END\n`);
  const w = bg(['bash', wrap], { detached: true });
  await waitFor(inF);
  await waitDesc(w.pid, 'sleep');   // 위 L13-2 그룹 TERM 과 같은 경쟁 — 손자가 exec 를 마친 뒤에 보낸다
  process.kill(-w.pid, 'SIGINT');
  const r = await w.done;
  assert.doesNotMatch(r.out, /WRAP after run 1|RAN-2|WRAP-END/, `감싼 스크립트가 멈췄다: ${r.out}`);
  assert.deepEqual([r.code, r.sig], [null, 'SIGINT'], `감싼 스크립트도 INT 로 끝났다: ${JSON.stringify(r)}`);
});

test('L13-5 vp_exit_like — 끝 코드 → 끝나는 꼴: 0 · 1 · 255 그대로 · 128+끝내는 신호는 그 신호로(INT · TERM · HUP · USR1 · ALRM · PIPE · RTMIN · KILL) · 코어 신호 · 멈춤 · 무시 신호 · 표 밖 번호는 그 코드 그대로(부모 bash 가 코어를 남기거나 멈추지 않게)', () => {
  const ex = (rc) => spawnSync('env', ['--default-signal', 'bash', '-c', `source ${JSON.stringify(LIB)}\nvp_exit_like ${rc}`], { encoding: 'utf8', timeout: 10000 });
  for (const rc of [0, 1, 2, 126, 127, 128, 255]) assert.deepEqual([ex(rc).status, ex(rc).signal], [rc, null], `${rc}`);
  for (const [rc, sig] of [[130, 'SIGINT'], [143, 'SIGTERM'], [129, 'SIGHUP'], [138, 'SIGUSR1'], [142, 'SIGALRM'], [141, 'SIGPIPE'], [128 + RT_LO, null], [137, 'SIGKILL']]) {
    const r = ex(rc);
    assert.equal(r.status, null, `${rc}: 신호로 끝난다 — ${r.status} ${r.signal}`);
    if (sig) assert.equal(r.signal, sig, `${rc}`);
  }
  for (const n of [...CORE_DEFAULT].map((s) => os.constants.signals[s])) assert.deepEqual([ex(128 + n).status, ex(128 + n).signal], [128 + n, null], `코어 신호 ${n} 은 다시 보내지 않는다`);
  for (const n of [17, 18, 19, 20, 21, 22, 23, 28, 32, 33, 65, 127]) assert.deepEqual([ex(128 + n).status, ex(128 + n).signal], [128 + n, null], `표 밖 ${n}: 그 코드 그대로(멈춤 신호면 부모가 멈춰 잠금을 쥐었을 것)`);
});

/* ── L13-3 실패 사유 ─────────────────────────────────────────────────────────────────────────────────── */
test('L13-3 — 잠금 폴더를 만들지 못하면(읽기 전용 · inode 가득 — 사설 이름공간의 tmpfs) mkdir 이 알린 사유를 그대로 싣고 멈춘다(예전: \'링크이거나 폴더가 아닙니다 — 치운 뒤\' — 치울 것이 없었다)', { skip: (SKIP_LOCK || !CAN_NS) && 'root · root 전용 임시 폴더 · unshare -m 필요' }, () => {
  // 반증 16회차 I16-4: mount 옵션은 글자로 둔다(허용 목록 스윕 — 옵션을 정적으로 알 수 없는 mount 는 헬퍼 밖에서 걸린다 · 예전: -o \${opts})
  for (const [label, mnt, re] of [['읽기 전용', 'M="$1"; mount -t tmpfs -o size=64k,mode=0755 tmpfs "$M" && mount -o remount,ro "$M"', /: Read-only file system\)/], ['inode 가득', 'M="$1"; mount -t tmpfs -o nr_inodes=1,mode=0755 tmpfs "$M"', /: No space left on device\)/]]) {
    const d = tmp('t3');
    const m = path.join(d, 'mnt'); fs.mkdirSync(m); fs.chmodSync(m, 0o755);
    const { f } = fixture(d, 'echo BODY', path.join(m, 'lk'));
    const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', `${mnt} && bash "$2"; echo "rc=$?"`, '_', m, f], { encoding: 'utf8', cwd: '/', timeout: 30000, env: { ...process.env, LC_ALL: 'C' } });
    assert.deepEqual(mountsUnder(BASE), [], '마운트가 남지 않는다');
    assert.match(r.stdout, /^rc=1$/m, `${label}: ${r.stdout}${r.stderr}`);
    // v3.87.5(CI 실측): mkdir 의 글은 구현마다 다르다 — GNU 'mkdir: cannot create directory '<경로>': <사유>' · GitHub 러너(ubuntu-26.04)는 'mkdir: <사유>' — 사유를 그대로 싣는가만 본다
    assert.match(r.stderr, /✖ 잠금 폴더\(.*\/mnt\/lk\)를 만들지 못했습니다\(mkdir: (?:cannot create directory '.*\/mnt\/lk': )?[^)]+\) — 아무것도 바꾸지 않고 멈춥니다\./, label);
    assert.match(r.stderr, re, `${label}: 사유 그대로 — ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /링크이거나 폴더가 아닙니다|치운 뒤/, `${label}: 틀린 사유 · 안내가 없다`);
    assert.doesNotMatch(r.stdout, /BODY/, label);
  }
});

test('L13-3 — 잠금 폴더의 위 길 판정 실패도 사람이 읽는 문장(stat: · writable: · uid:gid 원시 코드 아님) — 위 폴더가 없으면 \'확인하지 못했습니다\'', { skip: SKIP_LOCK }, () => {
  const d = tmp('t3b');
  const { f, lk } = fixture(d, 'echo BODY', path.join(d, 'nope', 'lk'));
  const r = run(f);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /✖ 잠금 폴더 자리\(.*\/nope\)를 판정하지 못해 잠금을 두지 않습니다 — .*\/nope 를 확인하지 못했습니다\. 아무것도 바꾸지 않고 멈춥니다\./);
  assert.doesNotMatch(r.stderr, /\((stat|writable|loop):|\(\?\)/);
  assert.equal(fs.existsSync(lk), false);
});

/* ── L13-4 sticky · 바로잡기 · 잠금 파일 소유 ─────────────────────────────────────────────────────────── */
test('L13-4 — 바로 위 폴더가 sticky(root 1777)면 잠금 폴더를 만들지 않고 멈춘다(문서 · 주석의 \'root 전용이 아니면\' 과 같게 — 예전: 통과)', { skip: SKIP_LOCK }, () => {
  const d = tmp('t4');
  const up = path.join(d, 'up'); fs.mkdirSync(up); fs.chmodSync(up, 0o1777);
  const { f, lk } = fixture(d, 'echo BODY', path.join(up, 'lk'));
  const r = run(f);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /✖ 잠금 폴더 자리\(.*\/up\)를 다른 계정도 쓸 수 있습니다\(권한 1777 — sticky 여도 다른 계정이 잠금 폴더 이름을 먼저 만들 수 있다\)/);
  assert.equal(fs.existsSync(lk), false, '만들지 않는다');
  assert.doesNotMatch(r.stdout, /BODY/);
  fs.chmodSync(up, 0o755);
  assert.equal(run(f).status, 0, 'root 0755 면 그대로');
});

test('반증 14회차 I L14-4 — 바로 위 폴더가 root:root sticky 이고 그룹 쓰기(1775 · 1770)면 잠금 폴더를 만들지 않고 멈춘다(주석 · 문서의 \'그룹/기타 쓰기\' — 예전 시험은 1777 만 봐 \'기타 쓰기\' 반쪽 변이가 살았다) · sticky 가 아닌 그룹/기타 쓰기는 위 길 판정이 먼저 멈춘다 · 쓰기 없는 1755 · 0755 · 0750 · 0700 은 돈다', { skip: SKIP_LOCK }, () => {
  // 위 길 판정(vp_path_controllers)은 sticky 폴더의 그룹/기타 쓰기를 받는다(/tmp 꼴) — 잠금 자리의 바로 위 폴더만 lib 의 권한 대조(그룹/기타 쓰기 비트)가 막는다.
  //   그래서 '그룹' 반쪽이 갈리는 것은 sticky + 그룹 쓰기 + 기타 쓰기 없음(1775 · 1770)이다(반증 14회차 보고의 '0775' 는 위 길 판정이 먼저 막는다 — 아래 0775).
  const LIBMSG = (m) => new RegExp(`✖ 잠금 폴더 자리\\(.*\\/up\\)를 다른 계정도 쓸 수 있습니다\\(권한 ${m} — sticky 여도 다른 계정이 잠금 폴더 이름을 먼저 만들 수 있다\\)`);
  const PATHMSG = /✖ 잠금 폴더 자리\(.*\/up\)를 판정하지 못해 잠금을 두지 않습니다 — .*\/up 를 그룹·기타가 쓸 수 있습니다/;
  for (const [mode, want] of [[0o1775, 'lib'], [0o1770, 'lib'], [0o1777, 'lib'], [0o1757, 'lib'], [0o775, 'path'], [0o770, 'path'], [0o757, 'path'], [0o1755, 'ok'], [0o755, 'ok'], [0o750, 'ok'], [0o700, 'ok']]) {
    const d = tmp('t4g');
    const up = path.join(d, 'up'); fs.mkdirSync(up); fs.chownSync(up, 0, 0); fs.chmodSync(up, mode);
    const { f, lk } = fixture(d, 'echo BODY', path.join(up, 'lk'));
    const r = run(f);
    const m = mode.toString(8);
    if (want === 'ok') {
      assert.equal(r.status, 0, `${m}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout, /BODY/, m);
      continue;
    }
    assert.equal(r.status, 1, `${m}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, want === 'lib' ? LIBMSG(m) : PATHMSG, `${m}: ${r.stderr}`);
    assert.equal(fs.existsSync(lk), false, `${m}: 만들지 않는다`);
    assert.doesNotMatch(r.stdout, /BODY/, m);
  }
});

test('L13-4 — 다른 계정이 만든 잠금 폴더 · 파일을 그 계정이 쥔 채면: 안내는 \'바로잡기\' 가 아니라 \'폴더째 치우기\' · 예전 안내대로 바로잡으면 남은 파일(nobody 0666)에서 멈추고 · 폴더째 치우면 그 계정이 옛 fd 를 쥔 채여도 설치가 돈다', { skip: (SKIP_LOCK || !HAS_SETPRIV) && 'root · root 전용 임시 폴더 · setpriv 필요' }, async () => {
  const d = tmp('t4b');
  const up = path.join(d, 'up'); fs.mkdirSync(up); fs.chmodSync(up, 0o755);
  const lk = path.join(up, 'lk'); const lock = path.join(lk, 'install.lock');
  const { f } = fixture(d, 'echo BODY', lk);
  // 위 폴더가 잠시 열려 있던 사이 nobody 가 폴더 · 파일을 만들고 쥔다(지금은 root 0755 로 돌아옴)
  fs.mkdirSync(lk); fs.chownSync(lk, 65534, 65534); fs.chmodSync(lk, 0o777);
  const holder = spawn('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'bash', '-c', 'umask 000; exec 9>>"$1"; flock -n 9 && : > "$1.held" 2>/dev/null; touch "$2"; exec sleep 30', '_', lock, path.join(lk, 'ready')], { stdio: 'ignore' });
  kids.push(holder);
  await waitFor(path.join(lk, 'ready'));
  const a = run(f);
  assert.equal(a.status, 1, a.stdout + a.stderr);
  assert.match(a.stderr, /root 소유 · 그룹\/기타 권한 없음\(0700\)이 아닙니다\(소유 uid · 권한: 65534 777\)/);
  assert.match(a.stderr, /권한을 고치지 말고\(이미 연 프로세스가 잠금을 계속 쥔다\) 도는 install\.sh · uninstall\.sh 가 없는지 확인한 뒤 폴더째 치우고\(rm -rf -- .*\/lk\)/);
  assert.doesNotMatch(a.stderr, /바로잡|chown root:root|chmod 0700/, '바로잡기 안내가 없다');
  // 예전 안내(바로잡기)대로 하면 — 남은 파일이 nobody 0666 이라 쓰지 않는다(예전: '다른 install.sh 가 돌고 있습니다' 로 계속 막혔다 — 도는 설치가 없는데)
  fs.chownSync(lk, 0, 0); fs.chmodSync(lk, 0o700);
  const b = run(f);
  assert.equal(b.status, 1, b.stdout + b.stderr);
  assert.match(b.stderr, /✖ 잠금 파일\(.*install\.lock\)이 root 소유 · 그룹\/기타 권한 없음이 아닙니다\(소유 uid · 권한: 65534 666\)/);
  assert.doesNotMatch(b.stderr, /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다/, '도는 설치가 없는데 그렇다고 말하지 않는다');
  // 안내대로 폴더째 치우면 — nobody 가 옛 파일 fd 를 쥔 채여도 새 폴더 · 새 inode 라 설치가 돈다
  fs.rmSync(lk, { recursive: true, force: true });
  assert.ok(alive(holder.pid), '옛 보유자는 아직 옛 fd 를 쥐고 있다');
  const c = run(f);
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.match(c.stdout, /BODY/);
  holder.kill('SIGKILL');
});

test('L13-4 — 잠금 파일이 root 소유여도 그룹 · 기타 권한(0644 · 0606)이 있거나 남의 소유면 열지 않는다 · root 0600 · 0400 은 연다', { skip: SKIP_LOCK }, () => {
  for (const [mode, uid, ok] of [[0o644, 0, false], [0o606, 0, false], [0o600, 65534, false], [0o600, 0, true], [0o400, 0, true]]) {
    const d = tmp('t4c');
    const { f, lk, lock } = fixture(d, 'echo BODY');
    fs.mkdirSync(lk, { mode: 0o700 }); fs.writeFileSync(lock, ''); fs.chmodSync(lock, mode); fs.chownSync(lock, uid, 0);
    const r = run(f);
    assert.equal(r.status, ok ? 0 : 1, `${mode.toString(8)} ${uid}: ${r.stdout}${r.stderr}`);
    if (!ok) assert.match(r.stderr, /잠금 파일\(.*\)이 root 소유 · 그룹\/기타 권한 없음이 아닙니다/);
    assert.equal(fs.statSync(lock).mode & 0o7777, mode, '파일 권한을 바꾸지 않는다');
  }
});

/* ── L13-6 flock 없음 ────────────────────────────────────────────────────────────────────────────────── */
test('L13-6 — flock 이 없으면(PATH 에 flock 만 뺀 도구) 그 사유로 멈춘다 · 잠금 자리를 만들지 않는다 · \'다른 install.sh 가 돌고 있습니다\' 라고 하지 않는다(그 갈래를 뺀 변이 mX1 이 12I · 10I 를 모두 지났다)', { skip: SKIP_LOCK }, () => {
  const d = tmp('t6');
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  for (const dir of ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) if (n !== 'flock' && !fs.existsSync(path.join(bin, n))) { try { fs.symlinkSync(path.join(dir, n), path.join(bin, n)); } catch { /* */ } }
  }
  assert.equal(spawnSync('bash', ['-c', 'command -v flock'], { env: { PATH: bin } }).status, 1, 'PATH 에 flock 이 없다');
  const { f, lk } = fixture(d, 'echo BODY');
  const r = spawnSync('/bin/bash', [f], { encoding: 'utf8', cwd: '/', env: { PATH: bin } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /✖ flock\(util-linux\)이 없어 설치 · 제거가 겹치지 않게 막을 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다\(dnf install util-linux\)\./);
  assert.doesNotMatch(r.stderr, /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다|command not found/);
  assert.doesNotMatch(r.stdout, /BODY/);
  assert.equal(fs.existsSync(lk), false, '잠금 자리를 만들지 않는다');
});

/* ── L13-6 · 사용자 결정 4 '/dev 통째 묶기' ───────────────────────────────────────────────────────────── */
const SAMPLES_REL = path.join('server', 'test', 'fixtures', 'devBindSweep.json');
test('L13-6 스윕 표본 — 반증 13회차 I 의 12꼴 모두 · 더한 꼴(//dev · -o 목록 · --options= · -obind · 짧은 옵션 묶음 · --move · devtmpfs · / 재귀 · 줄 이음 · for 목록 · JS · 파이썬 배열)은 걸리고 · 반증 16회차 I16-4 허용 목록: 헬퍼 밖 묶기는 장치 하나 · 임시 루트여도 걸리고 · tmpfs 가림 · 전파 끊기 · umount · 주석 · mount 낱말뿐인 줄은 걸리지 않는다 · 표본 파일은 자료뿐', () => {
  const raw = fs.readFileSync(path.join(ROOT, SAMPLES_REL), 'utf8');
  const samples = JSON.parse(raw);
  assert.ok(Array.isArray(samples) && samples.length >= 120);
  for (const s of samples) assert.deepEqual(Object.keys(s).sort(), ['note', 'text', 'want'], '자료뿐(시험이 읽기만 한다 — 저장소 스윕의 허용 목록 근거)');
  assert.equal(new Set(samples.map((s) => s.note)).size, samples.length, '표본 이름이 겹치지 않는다');
  // 반증 보고의 12꼴은 표본 파일에 '표본 1' ~ '표본 12' 로 있다(이 시험 원문에 꼴을 적지 않는다 — 저장소 스윕에 걸리지 않게)
  const twelve = samples.filter((x) => /^(반증 13회차 I L13-6 )?표본 \d+/.test(x.note)).map((x) => x.text);
  assert.equal(twelve.length, 12, '반증 보고의 12꼴');
  for (const t of twelve) assert.match(t, /\bmount\b/);
  for (const t of twelve) assert.ok(samples.some((x) => x.want === true && x.text === t), `반증 표본은 걸려야 할 것: ${t}`);
  for (const s of samples) {
    const h = findBindMounts(s.text);
    assert.equal(h.length > 0, s.want, `${s.note}: ${s.text} → ${JSON.stringify(h)}`);
  }
  // 음(걸리지 않아야 할 것)이 남아 있다 — 허용 목록이 모든 mount 낱말을 막는 꼴로 넓어지지 않았다(묶기가 아닌 mount · 다른 명령 · 주석)
  for (const re of [/tmpfs 로 가림/, /전파 끊기/, /^umount$/, /셸 주석/, /mount 낱말만/, /mountpoint/, /JS 블록 주석 안/, /tmpfs\(옵션이 글자\)/, /React mount/, /proc\/self\/mounts/, /시험 도우미 이름 mk/]) {
    const s = samples.find((x) => re.test(x.note));
    assert.ok(s && s.want === false, `음 표본: ${re}`);
  }
  // 12회차의 두 정규식은 이 표본에서 10꼴을 놓쳤다(대조 — 넓힌 까닭)
  const old = (t) => /--rbind\s+["']?\/dev\b/.test(t) || /mount\s+--bind\s+["']?\/dev["']?\s+["']?\$RT/.test(t);
  assert.equal(twelve.filter((t) => !old(t)).length, 10);
});

test('사용자 결정 4 — secResidual1127G2Sudo G4 는 공용 헬퍼(nsDevCoverLines)로 장치를 달고 앞뒤로 호스트 장치를 견준다 · 옛 통째 묶기 줄 · 읽기 전용 없는 장치 묶기가 없다 · 시험의 뜻(기록에 키 없음 · 대조 sudo 는 잡힘)은 그대로', () => {
  const t = fs.readFileSync(path.join(HERE, 'secResidual1127G2Sudo.test.js'), 'utf8');
  assert.match(t, /import \{ nsDevCoverLines, devState \} from '\.\/_nsDev\.js';/);
  assert.match(t, /\n\$\{nsDevCoverLines\('"\$W\/devstage"'\)\}\nset \+e\n/, 'G4 의 장치 줄은 헬퍼 한 줄');
  assert.doesNotMatch(t, /olddev/, '옛 무대(호스트 /dev 통째) 없음');
  assert.deepEqual(findBindMounts(t), [], '헬퍼 밖 묶기 mount 가 없다(반증 16회차 I16-4 허용 목록)');
  const g4 = t.slice(t.indexOf("test('G4 가짜 /dev/log"), t.indexOf("test('G2h "));
  assert.ok(g4.indexOf('const devBefore = devState();') > 0 && g4.indexOf('const devBefore = devState();') < g4.indexOf("spawnSync('unshare'"), '실행 전에 호스트 장치를 적는다');
  assert.ok(g4.indexOf('assert.deepEqual(devState(), devBefore') > g4.indexOf("spawnSync('unshare'"), '실행 뒤 견준다');
  for (const keep of ['assert.equal(log.includes(KEY_A), false', 'sudoLine.includes(`ENV=SECRETS_KEY=${KEY_CTRL}`)', '/rc-otp=0[^]*rc-users=0/', '[NOBODY.uid, true, fpOf(KEY_A), false]']) assert.ok(g4.includes(keep), `뜻 그대로: ${keep}`);
  assert.match(t.slice(0, t.indexOf('*/')), /반증 13회차 I · 사용자 결정 4/, '보안 잔여 시험이라 머리말에 바꾼 까닭을 적었다');
  // 헬퍼가 내는 줄은 표본 자료의 고정 글과 글자 그대로 같다(tmpfs 로 /dev 를 가린 뒤 장치마다 묶고 읽기 전용으로 다시 단다 — 이 파일에 묶기 글자를 쓰지 않는다)
  const pin = JSON.parse(fs.readFileSync(path.join(ROOT, SAMPLES_REL), 'utf8')).find((x) => x.note === `헬퍼 고정 — nsDevCoverLines('"$W/devstage"')`);
  assert.equal(nsDevCoverLines('"$W/devstage"'), pin?.text);
  assert.match(pin.text, /\nmount -t tmpfs -o mode=0755 tmpfs \/dev\n/);
  assert.match(pin.text, /remount,bind,ro "\/dev\/\$n"; done/);
  assert.throws(() => nsDevCoverLines('/dev'), /무대 폴더 식/);
});

/** 대역 장치 폴더 — mknod 로 호스트와 같은 번호의 장치 다섯(0666 root) · 호스트 /dev 를 걸지 않는다 */
function fakeDev() {
  const d = tmp('fakedev');
  for (const [n, a, b] of [['null', 1, 3], ['zero', 1, 5], ['random', 1, 8], ['urandom', 1, 9], ['tty', 5, 0]]) {
    if (spawnSync('mknod', ['-m', '666', path.join(d, n), 'c', String(a), String(b)]).status !== 0) return null;
  }
  return d;
}
const CAN_MKNOD = CAN_NS && (() => { const d = fakeDev(); return d !== null && spawnSync('bash', ['-c', 'echo x > "$1"', '_', path.join(d, 'null')]).status === 0; })();
test('사용자 결정 4 — nsDevCoverLines 로 가린 /dev 안에서 rm · mv · chmod · chown · 덮어 옮기기 · 무대 폴더 지우기를 해도 장치 원본(대역 장치 폴더)이 그대로 · 장치 쓰기 · 읽기 · /dev/fd 는 된다', { skip: !CAN_MKNOD && 'root · unshare -m · mknod 필요' }, () => {
  const src = fakeDev();
  const w = tmp('cover');
  const before = devState(src);
  const script = `set -uo pipefail
W="$1"
${nsDevCoverLines('"$W/devstage"', src)}
t() { local n="$1"; shift; ( "$@" ) >/dev/null 2>&1; echo "$n=$?"; }
echo y > "$W/new"
t rm rm -f /dev/null
t mv mv /dev/zero /dev/zero.x
t chmod chmod 0600 /dev/random
t chown chown 65534:65534 /dev/urandom
t touch touch -d @0 /dev/tty
t over mv -f "$W/new" /dev/null
t stagerm rm -rf "$W/devstage"
t stagechmod chmod 0600 "$W/devstage/dev/random"
t write bash -c 'echo x > /dev/null'
t read bash -c 'head -c 4 /dev/urandom | wc -c | grep -qx 4'
t fd bash -c 'echo ok >/dev/fd/1'`;
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', script, '_', w], { encoding: 'utf8', timeout: 60000 });
  assert.deepEqual(mountsUnder(BASE), [], '마운트가 남지 않는다');
  const rc = Object.fromEntries(r.stdout.trim().split('\n').filter((l) => /^\w+=\d+$/.test(l)).map((l) => l.split('=')).map(([k, v]) => [k, Number(v)]));
  assert.deepEqual(devState(src), before, `장치 원본 그대로(종류 · 번호 · 권한 · 소유 · inode): ${JSON.stringify(rc)} ${r.stderr}`);
  for (const k of ['rm', 'mv', 'chmod', 'chown', 'touch', 'over', 'stagechmod']) assert.notEqual(rc[k], 0, `${k} 는 거절된다: ${JSON.stringify(rc)}`);
  for (const k of ['write', 'read', 'fd']) assert.equal(rc[k], 0, `${k} 는 된다: ${JSON.stringify(rc)}`);
  assert.equal(NS_DEVS.length, 5);
});

/* ── L13-8 CDPATH ────────────────────────────────────────────────────────────────────────────────────── */
test('L13-8 — CDPATH 가 내보내져 있고 상대 경로로 불러도 install.sh · uninstall.sh 의 SCRIPT_DIR · VP_SELF 가 한 줄 · 스크립트가 있는 그 폴더다(같은 이름의 미끼 폴더로 가지 않는다)', () => {
  for (const [name, txt] of [['install.sh', INSTALL], ['uninstall.sh', UNINSTALL]]) {
    const m = /\nSCRIPT_DIR="[^\n]*"\nVP_SELF="[^\n]*"\n/.exec(txt);
    assert.ok(m, name);
    assert.match(m[0], /SCRIPT_DIR="\$\(CDPATH= cd -- /, `${name}: CDPATH 를 비운 cd`);
    const d = tmp('t8');
    const real = path.join(d, 'work', 'pkg'); fs.mkdirSync(real, { recursive: true });
    const decoy = path.join(d, 'decoy', 'pkg'); fs.mkdirSync(decoy, { recursive: true });
    fs.writeFileSync(path.join(real, name), `#!/bin/bash\nset -euo pipefail${m[0]}printf '[%s]\\n' "$VP_SELF"\n`);
    for (const cdpath of [path.join(d, 'work'), path.join(d, 'decoy'), `${path.join(d, 'decoy')}:.`]) {
      const r = spawnSync('bash', [path.join('pkg', name)], { encoding: 'utf8', cwd: path.join(d, 'work'), env: { ...process.env, CDPATH: cdpath } });
      assert.equal(r.status, 0, `${name} CDPATH=${cdpath}: ${r.stderr}`);
      assert.equal(r.stdout, `[${path.join(real, name)}]\n`, `${name} CDPATH=${cdpath}: 한 줄 · 그 폴더`);
    }
  }
});

/* ── L13-7 문서 · 주석 ───────────────────────────────────────────────────────────────────────────────── */
test('L13-7 · L13-2 · L13-4 — 문서 · 주석이 동작과 같다(잠금 신호 · 자식에게 보낸 신호 · 곧바로 멈추기 · sticky · 폴더째 치우기 · 신호로 끝남 · 임시 파일 정리 주석 · ossec 규칙 순서)', () => {
  const doc = rd('packaging/offline/OFFLINE-INSTALL.md');
  assert.doesNotMatch(doc, /멈추려면 자식에게 보낸다/, "'자식에게 보내면 멈춘다' 는 고아 명령을 남기던 안내(L13-2)");
  assert.doesNotMatch(doc, /잡은 셸에게만 보낸 Ctrl-C · kill\(INT · TERM · HUP · QUIT\)은 자식이 끝난 뒤에 처리된다/, '넷만 적던 옛 문장');
  assert.match(doc, /자식에게만 보낸 신호는 \*\*그때 돌던 명령\(`chown -R` · `restorecon -R` · 제거의 `rm -rf` 등\)이 끝난 뒤\*\* 자식을 멈춘다/);
  assert.match(doc, /곧바로 멈추려면 터미널의 Ctrl-C 처럼 \*\*프로세스 그룹 전체에\*\* 보낸다/);
  assert.match(doc, /잡은 셸도 \*\*같은 신호로 끝난다\*\*/);
  assert.match(doc, /바로 위 폴더는 sticky 여도 안 된다/);
  assert.match(doc, /권한을 고치지 말고\n?\s*\(그 안의 파일을 이미 연 프로세스가 잠금을 계속 쥔다\)/);
  assert.match(doc, /SIGKILL\(과 C 라이브러리가 예약한 실시간 신호 32 · 33\)/);
  const lib = LIBTXT.slice(LIBTXT.indexOf('# vp_install_lock <'), LIBTXT.indexOf('\nvp_install_lock() {'));
  assert.match(lib, /\*\*바로 위 폴더는 sticky 여도 안 된다\*\*/, 'lib 주석 ①');
  assert.doesNotMatch(lib, /④ 부모는 INT · TERM · HUP · QUIT 를 받아도/, 'lib 주석 ④ 의 옛 넷');
  assert.doesNotMatch(lib, /확인한 뒤 바로잡거나/);
  assert.doesNotMatch(LIBTXT, /바로잡거나\(chown root:root/, '바로잡기 안내 문구가 없다');
  const un = UNINSTALL.slice(UNINSTALL.indexOf('# 반증 11회차 I L7'), UNINSTALL.indexOf('\nfor VP_E in "${SERVICE_NAME}.service"'));
  assert.doesNotMatch(un, /남긴 임시 파일\(\.<단위>\.XXXXXX\)도 지운다/, 'uninstall.sh 주석 — 옛 꼴은 지우지 않고 알리기만');
  assert.match(un, /이 판의 꼴\(\.<단위>\.vp-tmp\.XXXXXX\)만 지우고, 지난 판의 꼴\(\.<단위>\.XXXXXX\)은\n#\s+관리자 사본과 가를 수 없어 알리기만 한다/);
  // 줄 번호로 고르지 않는다(앞에 목차 줄이 하나 늘면 깨졌다 — 13회차 합치기) — 정정 표지가 든 줄을 찾아 그 줄의 순서를 본다
  const rules = rd('docs/rules/ossec.md').split('\n').find((l) => l.includes('정정(13회차 I L13-7)')) || '';
  assert.match(rules, /정정\(13회차 I L13-7\) — 지금 순서\*\*: 꾸러미 확인 → lib → 잠금 → 위 길 판정 → 포탈 단위 링크 확인 → 계정 → 서명 확인/, 'ossec 규칙 — 위 길 판정 순서 정정 줄');
});

test('L13-6 · CI — root 단계 목록에 이 파일이 있다(건너뜀 0 요구)', () => {
  const ci = rd('.github/workflows/ci.yml');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  assert.ok(a > 0);
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  assert.match(step, /test\/ossecDbg13I\.test\.js/);
  assert.match(step, /env --default-signal/, '안내에 신호 시험이 쓰는 도구');
});

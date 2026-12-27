/**
 * 반증 12회차 I — 오프라인 설치 · 제거 · 서비스 단위 · 통째 실행 하네스(낮음 L-1 ~ L-8 · 사용자 결정 2).
 *
 *  잠금(사용자 결정 2 'root 전용 폴더 안으로' — 구조를 다시 설계): 10회차 L1 → 11회차 I-M1 → N1 → 12회차 L-1 · L-2 · L-3 으로 회차마다 고친 줄이 새 결함을 만들었다.
 *    옛 0644 파일 처리 · root 보유자 판정(vp_lock_root_holders) · 경로 대조 재시도를 걷어 내고 release-verify-lib.sh vp_install_lock 의 불변식 ① ~ ⑥ 만 남겼다:
 *    ① 자리는 root 전용 폴더 /run/vmware-portal-install/ 안의 install.lock(폴더가 링크 · 폴더 아님 · 남의 소유 · 넓은 권한이면 멈춤) — 다른 계정은 열 수 없다(L-1 · I-M1).
 *    ② 이 스크립트들은 잠금 폴더 · 파일을 지우지도 옮기지도 않는다 — 모든 실행이 같은 inode 를 다투고 flock -n 이 하나만 통과시킨다(세 실행 겹침 — L-2).
 *    ③ 잠금 fd 는 잡은 셸(부모) 하나만 쥐고, 일은 같은 스크립트를 자식으로 다시 실행해 시킨다 — 자식 · 그 아래(runuser · setpriv · systemctl …)는 fd 를 갖지 않는다(L-3).
 *    ④ 부모는 INT · TERM · HUP · QUIT 를 받아도 자식이 끝날 때까지 기다린다(잠금이 먼저 풀리지 않는다) · 자식의 끝 코드로 끝난다.
 *    ⑤ 자식은 부모 pid:fd 표지가 제 부모의 잠금 파일 fd 일 때만 잡힌 것으로 본다(아니면 멈춘다).   ⑥ 옛 자리(/run/vmware-portal-install.lock)는 열지도 지우지도 않는다.
 *  L-4  옛 하네스(ossecDbg6I)도 /dev 를 통째로 묶지 않는다 — 장치 다섯을 하나씩(공용 헬퍼 _nsDev.js) · 호스트 장치 단언.
 *  L-5  묶은 장치는 읽기 전용으로 다시 단다(chmod · chown 차단) · 단언은 uid:gid 도 · rbind 를 되살린 꼴은 단언이 잡는다 — 호스트 /dev 가 아니라 mknod 로 만든 대역 장치 폴더로 확인한다.
 *  L-6  단위 임시 파일 정리는 우리 임시 파일의 정확한 꼴(.<단위>.vp-tmp.<영숫자 6>)만 지운다 — 관리자 숨김 사본(.backup · .rpmnew)은 그대로(시험은 ossecDbg10I L7 · ⑤).
 *  L-7  문서 · 문구 4곳(docs/INSTALL.md semanage · 설계 README 남긴 것 · 잠금 문구 · 위 경로가 폴더가 아닐 때의 사유).
 *  L-8  시험 공백 — 위 모두 + 잠금 fd 를 물려받은 자식을 통째 실행의 모든 대역이 찾는다(ossecDbg10I nsRun).
 *
 * ⚠ 잠금 시험은 이 파일의 임시 폴더 안 잠금 자리(VP_INSTALL_LOCK_DIR 를 바꾼 대역 스크립트)로만 한다 — 호스트 /run 을 쓰지 않는다. install.sh 통째 실행은 ossecDbg10I 의 격리 하네스 안에서만.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nsDevMountLines, nsLegacyDevLines, devState, NS_DEVS, findBindMounts, repoTestTexts, BIND_ALLOWED_FILES } from './_nsDev.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OFF = path.join(ROOT, 'packaging/offline');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const INSTALL = rd('packaging/offline/install.sh');
const UNINSTALL = rd('packaging/offline/uninstall.sh');
const LIBTXT = rd('packaging/offline/release-verify-lib.sh');
const LIB = path.join(OFF, 'release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg12i-'));
fs.chmodSync(BASE, 0o755);
const mountsUnder = (dir) => fs.readFileSync('/proc/self/mounts', 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((m) => m && (m === dir || m.startsWith(`${dir}/`)));
after(() => {
  const left = mountsUnder(BASE);
  if (left.length) { console.error(`[ossecDbg12I] ${BASE} 아래에 마운트가 남아 지우지 않습니다: ${left.join(' ')}`); return; }
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
});
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
const HAS_SETPRIV = spawnSync('setpriv', ['--help']).status === 0;
const rootOnly = IS_ROOT && spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nc="$(vp_path_controllers "$1")" && [[ -z "$c" ]]`, '_', BASE]).status === 0;
const SKIP_LOCK = !rootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다';

/* ── 잠금 — 정적 ─────────────────────────────────────────────────────────────────────────────────────── */
/** install.sh 맨 앞 두 줄(처음 인자 · 자식 표지를 읽어 지움) — uninstall.sh 와 글자 그대로 같아야 한다 */
const TOP_RE = /\nset -euo pipefail\n((?:#[^\n]*\n)*)(VP_ARGV=\("\$@"\)\nVP_LOCK_HELD_BY="\$\{VP_INSTALL_LOCK_HELD:-\}"; unset VP_INSTALL_LOCK_HELD\n)/;
const TOP2 = TOP_RE.exec(INSTALL)?.[2];

test('잠금 ③ · ⑤ 정적 — 두 스크립트의 맨 앞 두 줄(처음 인자 · 자식 표지를 바깥 명령 전에 읽어 지움)이 같고 · lib 를 읽자마자 잠근다 · 스크립트는 잠금 fd · 자리를 직접 다루지 않는다', () => {
  assert.ok(TOP2, 'install.sh — set -euo pipefail 바로 뒤(주석만 사이에)의 두 줄');
  assert.equal(TOP_RE.exec(UNINSTALL)?.[2], TOP2, 'uninstall.sh 도 글자 그대로 같은 두 줄 · 같은 자리');
  for (const [name, txt] of [['install.sh', INSTALL], ['uninstall.sh', UNINSTALL]]) {
    const s = strip(txt);
    // 표지를 지운 줄보다 앞에 바깥 명령이 없다(set · 대입만) — 자식 표지가 이 스크립트가 부르는 프로그램에 넘어가지 않게
    const head = s.slice(0, s.indexOf('unset VP_INSTALL_LOCK_HELD')).split('\n').filter((l) => l.trim() && !l.startsWith('#!'));
    assert.deepEqual(head, ['set -euo pipefail', 'VP_ARGV=("$@")', 'VP_LOCK_HELD_BY="${VP_INSTALL_LOCK_HELD:-}"; '], `${name} — 표지를 지우기 전에 다른 줄이 없다`);
    // 반증 13회차 I L13-8: CDPATH 를 비우고 cd(내보낸 CDPATH 로 상대 폴더에 들어가면 cd 가 경로를 출력해 SCRIPT_DIR 이 두 줄이 됐다) — 실행 시험은 ossecDbg13I
    assert.match(s, /\nSCRIPT_DIR="\$\(CDPATH= cd -- "\$\(dirname -- "\$\{BASH_SOURCE\[0\]\}"\)" && pwd\)"\nVP_SELF="\$SCRIPT_DIR\/\$\{BASH_SOURCE\[0\]##\*\/\}"\n/, `${name} — 다시 실행할 자기 경로`);
    // lib 를 읽은 바로 다음 줄이 잠금(그 앞의 확인은 오류만 낸다 · 그 뒤의 확인은 자식이 잠금 아래에서)
    assert.match(s, /\nsource "\$SCRIPT_DIR\/release-verify-lib\.sh"\nvp_install_lock "\$VP_SELF" "\$\{VP_ARGV\[@\]\}" \|\| exit 1\n/, `${name} — lib 다음 줄이 잠금`);
    assert.equal(s.split('vp_install_lock ').length - 1, 1, `${name} — 잠금은 한 곳`);
    assert.doesNotMatch(s, /VP_LOCK_FD|install\.lock|VP_INSTALL_LOCK_DIR|vmware-portal-install\.lock/, `${name} — 잠금 fd · 자리를 직접 다루지 않는다(옛 자리 포함)`);
    assert.doesNotMatch(s, /VP_INSTALL_LOCK_HELD=/, `${name} — 표지를 스스로 두지 않는다(부모 몫 — lib)`);
  }
});

test('잠금 ① · ② · ③ · ⑥ 정적 — lib: 자리는 /run/vmware-portal-install · 옛 판정(쥔 root 찾기 · 옛 파일 지우기 · 경로 대조)이 없다 · 잠금 fd 를 연 뒤 부르는 바깥 명령은 flock 하나 · 자식은 fd 를 닫아 받는다', () => {
  assert.match(LIBTXT, /^VP_INSTALL_LOCK_DIR=\/run\/vmware-portal-install$/m, '① root 전용 /run 아래 전용 폴더');
  const code = strip(LIBTXT);
  assert.doesNotMatch(code, /vp_lock_root_holders|VP_LOCK_HOLDERS|^VP_INSTALL_LOCK=/m, '쥔 root 찾기 · 옛 변수 없음');
  assert.doesNotMatch(code, /\/run\/vmware-portal-install\.lock/, '⑥ 옛 자리를 열지도 지우지도 않는다(코드에 그 경로가 없다)');
  const fn = shellFn(LIBTXT, 'vp_install_lock');
  assert.ok(fn);
  const body = strip(fn);
  // ② 잠금 자리를 지우거나 옮기거나 비우는 줄이 없다(이 함수에도 · 세 파일 어디에도)
  // 반증 13회차 I L13-4: 안내 문구(따옴표 안)에 관리자가 칠 명령(rm -rf -- <폴더>)을 싣는다 — 명령 낱말 검사는 따옴표 안 글을 빼고 한다(셸이 실행하는 낱말만)
  const bare = body.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  assert.doesNotMatch(bare, /\b(rm|rmdir|mv|truncate)\b/m, '② 잠금 자리를 지우거나 옮기지 않는다');
  assert.doesNotMatch(body, /: >|(^|[^>])>\s*"\$f"/m, '② 잠금 자리를 비우지 않는다(여는 것은 이어 쓰기 >> 뿐)');
  for (const t of [LIBTXT, INSTALL, UNINSTALL]) assert.doesNotMatch(strip(t), /(rm|rmdir|mv)\b[^\n]*(VP_INSTALL_LOCK_DIR|vmware-portal-install)/, '② 어느 파일도 잠금 자리를 지우지 않는다');
  assert.doesNotMatch(body, /stat -c '%d:%i'|for try in/, '경로 대조 재시도 없음(②로 필요 없다)');
  // ③ 잠금 fd 를 연 뒤의 줄은 정해진 것뿐 — 바깥 명령은 flock 하나 · 자식 다시 실행 줄은 fd 를 닫는다 · 그 뒤 exit
  const lines = body.split('\n');
  const at = lines.findIndex((l) => /exec \{VP_LOCK_FD\}>>"\$f"/.test(l));
  assert.ok(at > 0, '잠금 fd 를 여는 줄');
  const after = lines.slice(at + 1).map((l) => l.trim()).filter(Boolean);
  const allowed = [
    /^umask "\$um"$/, /^echo "✖ [^"]*" >&2; return 1$/, /^echo "✖ [^"]*" >&2$/, /^echo " {2}\([^"]*\)" >&2$/, /^return 1$/, /^fi$/, /^\}$/,
    /^if ! flock -n "\$VP_LOCK_FD"; then$/, /^exec \{VP_LOCK_FD\}>&-$/, /^vp_trap_term_sigs ':'$/,
    /^VP_INSTALL_LOCK_HELD="\$BASHPID:\$VP_LOCK_FD" "\$BASH" -- "\$self" "\$@" \{VP_LOCK_FD\}>&- \|\| rc=\$\?$/, /^vp_exit_like "\$rc"$/,
  ];
  for (const l of after) assert.ok(allowed.some((re) => re.test(l)), `잠금 fd 를 연 뒤에 정해지지 않은 줄: ${l}`);
  assert.equal(after.filter((l) => /\bflock\b/.test(l)).length, 1, '바깥 명령 flock 은 한 번');
  assert.ok(after.indexOf('vp_trap_term_sigs \':\'') < after.findIndex((l) => l.startsWith('VP_INSTALL_LOCK_HELD=')), '④ 신호 trap 은 자식을 띄우기 전에');
  assert.equal(after[after.length - 2], 'vp_exit_like "$rc"', '부모는 자식의 끝 코드로 끝난다(돌아오지 않는다 — 13회차 L13-5: 신호로 끝났으면 같은 신호로)');
  // 반증 13회차 I: 잠금 fd 를 쥔 채 부르는 두 함수(vp_trap_term_sigs · vp_exit_like)도 바깥 명령을 부르지 않는다 — PATH 를 비운 셸에서 그대로 돈다
  //   (바깥 명령이면 'command not found'). lib 를 source 하는 것도 PATH 없이 된다(표 초기화는 내장 trap · kill 만).
  const np = (tail) => spawnSync('/bin/bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_trap_term_sigs ':'; trap -p TERM USR1 40; vp_trap_term_sigs -; echo "after=$(trap -p TERM)"\n${tail}`], { encoding: 'utf8', env: { PATH: '/nonexistent' } });
  const n3 = np('vp_exit_like 3');
  assert.deepEqual([n3.status, n3.stderr], [3, ''], `PATH 없이: ${n3.stdout}${n3.stderr}`);
  assert.match(n3.stdout, /trap -- ':' SIGTERM\ntrap -- ':' SIGUSR1\ntrap -- ':' SIGRTMIN\+6\nafter=\n/);
  const n143 = np('vp_exit_like 143');
  assert.deepEqual([n143.status, n143.signal, n143.stderr], [null, 'SIGTERM', ''], 'PATH 없이 같은 신호로 스스로 끝난다');
  // ⑤ 자식 확인은 파일을 열지 않는다(/proc 의 부모 fd 와 장치:inode)
  assert.match(body, /if \[\[ -n "\$held" \]\]; then\n\s+hp="\$\{held%%:\*\}"; hfd="\$\{held#\*:\}"\n\s+if \[\[ "\$hp" =~ \^\[0-9\]\+\$ && "\$hfd" =~ \^\[0-9\]\+\$ && "\$hp" == "\$PPID" \]\] && \[\[ "\/proc\/\$hp\/fd\/\$hfd" -ef "\$f" \]\]; then vp_trap_term_sigs vp_sig_stop; return 0; fi/);
  assert.ok(body.indexOf('if [[ -n "$held" ]]; then') < body.indexOf('mkdir -m 0700'), '⑤ 자식은 아무것도 만들기 전에 확인하고 돌아간다');
});

/* ── 잠금 — 실행(대역 스크립트 · 이 파일의 임시 폴더 안 잠금 자리) ───────────────────────────────────── */
/** dir 에 대역 스크립트(self.sh)를 만든다 — 맨 앞 두 줄은 install.sh 의 것 그대로 · 잠금 자리는 lockDir · 잡힌 뒤 body */
function fixture(dir, body, lockDir = path.join(dir, 'lk'), onFail = '') {
  const f = path.join(dir, 'self.sh');
  fs.writeFileSync(f, `#!/bin/bash\nset -euo pipefail\n${TOP2}source ${JSON.stringify(LIB)}\nVP_INSTALL_LOCK_DIR=${JSON.stringify(lockDir)}\nvp_install_lock "$0" "\${VP_ARGV[@]}" || { ${onFail} exit 1; }\n${body}\n`, { mode: 0o755 });
  return { f, lk: lockDir, lock: path.join(lockDir, 'install.lock') };
}
const run = (f, args = [], opt = {}) => spawnSync('bash', [f, ...args], { encoding: 'utf8', cwd: '/', timeout: 30000, ...opt });
const FD_SCAN = (who) => `for x in /proc/$$/fd/*; do t="$(readlink "$x" 2>/dev/null || true)"; case "$t" in *install.lock*) echo "LEAK ${who} \${x##*/} -> $t";; esac; done`;
const PROBE = `echo "CHILD pid=$$ ppid=$PPID marker=\${VP_INSTALL_LOCK_HELD-unset}"
printf 'ARG[%s]\\n' "$@"
${FD_SCAN('self')}
if command -v setpriv >/dev/null 2>&1; then
  setpriv --reuid=65534 --regid=65534 --clear-groups -- bash -c '${FD_SCAN('nobody')}; echo "NOBODY marker=\${VP_INSTALL_LOCK_HELD-unset}"'
fi
exit "\${1:-0}"`;

test('잠금 ① · ③ — 첫 실행이 root 0700 폴더 · root 0600 파일을 만들고 · 같은 인자로 자식을 다시 실행해 그 끝 코드로 끝난다 · 자식 · 내려간 손자는 잠금 fd · 표지를 갖지 않는다(L-3)', { skip: SKIP_LOCK }, () => {
  const d = tmp('lk1');
  const { f, lk, lock } = fixture(d, PROBE);
  const r = run(f, ['7', 'a b', '', '*']);
  assert.equal(r.status, 7, `자식의 끝 코드: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^CHILD pid=\d+ ppid=\d+ marker=unset$/m, '자식은 표지를 읽고 지웠다(그 아래 프로그램에 넘기지 않는다)');
  assert.deepEqual(r.stdout.split('\n').filter((l) => l.startsWith('ARG[')), ['ARG[7]', 'ARG[a b]', 'ARG[]', 'ARG[*]'], '처음 인자 그대로(빈 값 · 공백 · 글롭 글자)');
  assert.doesNotMatch(r.stdout, /LEAK/, `자식 · 손자에게 잠금 fd 가 없다:\n${r.stdout}`);
  if (HAS_SETPRIV) assert.match(r.stdout, /^NOBODY marker=unset$/m, '보안 서비스 계정처럼 내려간 손자도 fd · 표지가 없다(그 계정이 가져갈 fd 가 없다)');
  const sd = fs.lstatSync(lk); const sf = fs.lstatSync(lock);
  assert.ok(sd.isDirectory() && sd.uid === 0 && (sd.mode & 0o7777) === 0o700, `폴더 root 0700: ${(sd.mode & 0o7777).toString(8)}`);
  assert.ok(sf.isFile() && sf.uid === 0 && (sf.mode & 0o777) === 0o600 && sf.size === 0, '파일 root 0600 · 빈 파일');
  // 부르는 쪽 umask 가 넓어도(000) 새로 만드는 폴더 · 파일은 같다
  const d2 = tmp('lk1u');
  const x = fixture(d2, 'exit 0');
  assert.equal(spawnSync('bash', ['-c', 'umask 000; exec bash "$1"', '_', x.f], { encoding: 'utf8', cwd: '/' }).status, 0);
  assert.equal(fs.statSync(x.lk).mode & 0o7777, 0o700); assert.equal(fs.statSync(x.lock).mode & 0o777, 0o600);
  // ② 다시 돌려도 같은 inode(지우거나 갈아 넣지 않는다)
  const ino = sf.ino;
  assert.equal(run(f, ['0']).status, 0);
  assert.equal(fs.lstatSync(lock).ino, ino, '② 같은 잠금 파일을 계속 쓴다');
});

test('잠금 ② — 다른 실행이 쥐고 있으면 1(아무것도 하지 않았다고 알림 · 쥔 프로세스 찾는 법 — 반증 14회차 I L14-2: 안내한 명령이 쥔 동안 잡은 셸을 실제로 보여 준다 · 16회차 I16-2: 일반 계정 셸에서 붙여도 글롭을 펼치지 않고 sudo 로 · 권한 오류를 숨기지 않는다) · 자식은 뜨지 않는다 · 풀리면 0', { skip: (SKIP_LOCK || !HAS_SETPRIV) && 'root · root 전용 임시 폴더 · setpriv 필요' }, async () => {
  const d = tmp('lk2');
  // 못 잡은 쪽이 돌아온 뒤 fd 표도 본다(못 잡았으면 연 fd 를 닫고 돌아온다 — 부르는 쪽이 곧 끝나지 않아도 잠금 파일을 쥐지 않는다)
  const FD_SCAN_FAIL = `for x in /proc/$$/fd/*; do t="$(readlink "$x" 2>/dev/null || true)"; case "$t" in *install.lock*) echo "LEAK fail \${x##*/} -> $t";; esac; done;`;
  const { f, lk } = fixture(d, `: > ${JSON.stringify(path.join(d, 'ran'))}`, path.join(d, 'lk'), FD_SCAN_FAIL);
  fs.mkdirSync(lk, { mode: 0o700 });
  // 반증 13회차 I L13-4: 잠금 파일도 root 소유 · 그룹/기타 권한 없음일 때만 연다 — 쥔 쪽(다른 설치)이 만든 꼴(umask 077 → 0600)로 미리 둔다(예전 시험은 umask 022 의 0644 로 만들었다)
  fs.writeFileSync(path.join(lk, 'install.lock'), '', { mode: 0o600 });
  const held = spawnSync('bash', ['-c', 'exec 9>>"$1"; flock -n 9 || exit 3; bash "$2" 9>&-; echo "rc=$?"', '_', path.join(lk, 'install.lock'), f], { encoding: 'utf8', cwd: '/' });
  assert.match(held.stdout, /^rc=1$/m, held.stdout + held.stderr);
  assert.match(held.stderr, /✖ 다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다\(잠금 .*install\.lock\) — 그 실행이 끝난 뒤 다시 실행하세요\. 아무것도 바꾸지 않았습니다\./);
  assert.doesNotMatch(held.stdout, /LEAK/, `못 잡은 뒤 잠금 파일 fd 가 남지 않는다:\n${held.stdout}`);
  assert.equal(fs.existsSync(path.join(d, 'ran')), false, '본문(자식)이 돌지 않았다');
  // 반증 14회차 I L14-2: 예전 안내(lslocks | grep vmware-portal-install)는 0줄이었다 — 잠금은 곧 끝나는 flock 명령이 걸어 lslocks 가 '(unknown) … /…' 로만 냈다.
  //   글자가 아니라 동작으로 본다: 알림에 실린 명령을 그대로, 다른 셸이 잠금을 쥔 동안 돌려 그 셸(pid · fd 9)이 나오는지 · 풀린 뒤에는 아무것도 나오지 않는지.
  // 반증 16회차 I16-2: 예전 명령(find /proc/[0-9]*/fd … 2>/dev/null)은 root 셸에서만 맞았다 — 알림을 본 셸은 흔히 일반 계정(sudo ./install.sh)이라 붙이면 권한 오류가 숨겨져 0줄 ·
  //   글롭을 부르는 셸이 펼쳐 /proc 가 hidepid 면 0줄. 이제 sudo 로 · 글롭은 따옴표 안의 -path(find 가 root 로 맞춘다) · 2>/dev/null 없음(권한 오류가 보인다).
  const cmd = /잠금을 쥔 프로세스는 root 로 찾습니다 — (sudo find \/proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '\/proc\/\[0-9\]\*\/fd\/\*' -lname '[^']+\*') — 나온 \/proc\/<pid>\/fd\/<n> 의 <pid> 가 잠금을 잡은 셸입니다\(ps -fp <pid>\) · sudo 없이 일반 계정으로 돌리면 남의 프로세스를 읽지 못해\(Permission denied\) 찾지 못합니다 · 권한 오류 없이 아무것도 나오지 않으면 잠금을 쥔 실행이 없습니다/.exec(held.stderr)?.[1];
  assert.ok(cmd, `쥔 프로세스를 찾는 명령이 알림에 있다:\n${held.stderr}`);
  assert.ok(cmd.endsWith(`-lname '${path.join(lk, 'install.lock')}*'`), `그 잠금 파일을 찾는다: ${cmd}`);
  assert.doesNotMatch(cmd, /2>/, '오류를 숨기지 않는다');
  assert.doesNotMatch(held.stderr, /lslocks/, '보여 주지 않는 안내를 남기지 않는다');
  // root 셸에서 붙인 꼴(sudo 는 root 그대로 실행 — 대역 함수) · 일반 계정 셸에서 붙인 꼴(셸이 sudo 에 넘기는 인자를 적는 대역 — 펼침이 부르는 셸의 /proc 보기에 기대지 않는가)
  const asRoot = (c) => spawnSync('bash', ['-c', `sudo() { "$@"; }\n${c}`], { encoding: 'utf8' });
  const argvFile = path.join(d, 'sudo-argv');
  fs.writeFileSync(argvFile, ''); fs.chmodSync(argvFile, 0o666); fs.chmodSync(d, 0o755);
  const asNobodyArgv = () => {
    const r = spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'bash', '-c', `sudo() { printf '%s\\n' "$@" > "$SUDO_ARGV"; }\n${cmd}`], { encoding: 'utf8', cwd: '/', env: { PATH: process.env.PATH, SUDO_ARGV: argvFile } });
    assert.equal(r.status, 0, r.stderr);
    return fs.readFileSync(argvFile, 'utf8').replace(/\n$/, '').split('\n');
  };
  const ready = path.join(d, 'holding');
  const holder = spawn('bash', ['-c', 'exec 9>>"$1"; flock -n 9 || exit 3; : > "$2"; read -r _', '_', path.join(lk, 'install.lock'), ready], { cwd: '/', stdio: ['pipe', 'ignore', 'ignore'] });
  const holderDone = new Promise((res) => holder.on('exit', (code) => res(code)));
  try {
    for (const t = Date.now(); !fs.existsSync(ready); await new Promise((r) => setTimeout(r, 20))) if (Date.now() - t > 10000) throw new Error('잠금을 쥔 셸이 준비되지 않았다');
    const blocked = run(f);
    assert.equal(blocked.status, 1, '쥔 동안 다른 실행은 막힌다');
    const shown = asRoot(cmd);
    assert.deepEqual(shown.stdout.trim().split('\n'), [`/proc/${holder.pid}/fd/9`], `안내한 명령이 잠금을 쥔 셸을 보여 준다(${cmd}):\n${shown.stdout}`);
    // 반증 16회차 I16-2 — 일반 계정 셸에 붙여도 sudo 가 받는 인자는 글자 그대로(그 셸이 /proc 를 펼치지 않는다 · hidepid 여도 같다) · 그 인자를 root 가 돌리면 쥔 셸이 나온다
    const argv = asNobodyArgv();
    assert.deepEqual(argv, ['find', '/proc', '-ignore_readdir_race', '-mindepth', '3', '-maxdepth', '3', '-path', '/proc/[0-9]*/fd/*', '-lname', `${path.join(lk, 'install.lock')}*`], '일반 계정 셸이 sudo 에 넘기는 인자(펼침 없음)');
    assert.deepEqual(spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' }).stdout.trim().split('\n'), [`/proc/${holder.pid}/fd/9`], '그 인자를 root 로 돌리면 쥔 셸이 나온다');
    // sudo 를 빼고 일반 계정으로 돌리면(관리자가 sudo 를 지운 꼴) 찾지 못하는데 — 그 사실이 권한 오류로 보인다(예전: 2>/dev/null 이 숨겨 0줄 · 오류 없음)
    const bare = spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'bash', '-c', cmd.replace(/^sudo /, '')], { encoding: 'utf8', cwd: '/' });
    assert.equal(bare.stdout, '', '일반 계정은 root 셸의 fd 를 읽지 못한다');
    assert.match(bare.stderr, /Permission denied/, '권한 오류를 숨기지 않는다(0줄을 \'쥔 실행 없음\' 으로 읽지 않게)');
    // 관리자가 폴더째 치운 뒤(쥔 셸의 fd 는 '… (deleted)' 를 가리킨다)에도 쥔 셸이 나온다 — 안내의 끝 * 가 받는 꼴(치우기 전에 확인하라는 안내와 같은 명령)
    fs.rmSync(lk, { recursive: true, force: true });
    assert.equal(fs.readlinkSync(`/proc/${holder.pid}/fd/9`), `${path.join(lk, 'install.lock')} (deleted)`);
    assert.deepEqual(asRoot(cmd).stdout.trim().split('\n'), [`/proc/${holder.pid}/fd/9`], '치워진 잠금 파일을 쥔 셸도 보여 준다');
  } finally { holder.stdin.end('\n'); }
  assert.equal(await holderDone, 0);
  assert.equal(asRoot(cmd).stdout, '', '풀린 뒤에는 아무것도 나오지 않는다');
  assert.equal(run(f).status, 0);
  assert.equal(fs.existsSync(path.join(d, 'ran')), true);
});

test('잠금 ② — 세 실행이 한꺼번에 시작해도(8판) 본문은 한 번에 하나 · 판마다 하나 이상 돈다 · 못 잡은 쪽은 1(L-2)', { skip: SKIP_LOCK }, async () => {
  const d = tmp('lk3');
  const m = path.join(d, 'in');
  const { f } = fixture(d, `mkdir ${JSON.stringify(m)} 2>/dev/null || echo OVERLAP; sleep 0.3; rmdir ${JSON.stringify(m)}; echo RAN`);
  const one = () => new Promise((res) => { const c = spawn('bash', [f], { cwd: '/' }); let out = ''; c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; }); c.on('close', (code) => res({ code, out })); });
  let ranTotal = 0;
  for (let round = 0; round < 8; round += 1) {
    const rs = await Promise.all([one(), one(), one()]);
    const all = rs.map((x) => x.out).join('\n');
    assert.doesNotMatch(all, /OVERLAP/, `판 ${round} — 둘이 함께 돌았다:\n${all}`);
    const ran = rs.filter((x) => /RAN/.test(x.out));
    assert.ok(ran.length >= 1, `판 ${round} — 아무도 돌지 않았다:\n${all}`);
    for (const x of rs) if (!/RAN/.test(x.out)) { assert.equal(x.code, 1, x.out); assert.match(x.out, /다른 install\.sh 또는 uninstall\.sh 가 지금 돌고 있습니다/); }
    for (const x of ran) assert.equal(x.code, 0, x.out);
    ranTotal += ran.length;
  }
  assert.ok(ranTotal >= 8);
});

/** 대역 스크립트를 뒤에서 띄운다 — 부모(P) pid · 끝을 기다리는 약속 */
function bg(f, args = [], pre = []) {
  const c = spawn(pre.length ? pre[0] : 'bash', [...pre.slice(1), ...(pre.length ? ['bash'] : []), f, ...args], { cwd: '/', stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; });
  // 'exit'(부모가 끝난 때) — 'close' 는 표준 출력을 물려받은 손자가 끝날 때까지 늦는다
  const done = new Promise((res) => c.on('exit', (code, sig) => res({ code, sig, out })));
  return { pid: c.pid, done };
}
const waitFor = async (p, ms = 10000) => { const t = Date.now(); while (!fs.existsSync(p)) { if (Date.now() - t > ms) throw new Error(`기다림 시한: ${p}`); await new Promise((r) => setTimeout(r, 20)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const childOf = (pid) => fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number);

test('잠금 ④ — 부모가 TERM · INT · HUP · QUIT 를 받아도 자식이 끝날 때까지 잠금을 쥔다(다른 실행은 그동안 1) · 자식은 끝까지 돌고 · 부모는 자식의 끝 코드로 끝난다', { skip: SKIP_LOCK }, async () => {
  const d = tmp('lk4');
  const inF = path.join(d, 'in'); const doneF = path.join(d, 'done');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then : > ${JSON.stringify(inF)}; sleep 1.5; : > ${JSON.stringify(doneF)}; exit 5; fi\necho FREE`);
  // 이 시험을 띄운 셸이 SIGQUIT 를 무시로 물려주면(실측 — 이 컨테이너의 셸 · node 가 그대로 넘긴다) bash 는 그 신호를 trap 할 수 없고 QUIT 은 아무 일도 하지 않아
  //   QUIT 갈래를 보지 못한다 — env --default-signal 로 기본 동작으로 되돌려 띄운다(env 는 bash 로 exec — 같은 pid).
  //   (node 의 process.on('SIGQUIT') 로 되돌리는 방법은 깜빡였다 — 실측 6번 중 3번 무시가 남았다)
  const p = bg(f, ['hold'], ['env', '--default-signal=QUIT']);
  await waitFor(inF);
  const ign = Number.parseInt((/^SigIgn:\s+([0-9a-f]+)$/m.exec(fs.readFileSync(`/proc/${p.pid}/status`, 'utf8')) || [])[1] || '0', 16);
  assert.equal(ign & (1 << 2), 0, '부모(P)가 SIGQUIT 를 무시로 물려받지 않았다(그래야 QUIT 갈래가 뜻이 있다)');
  const [kid] = childOf(p.pid);
  assert.ok(kid > 0, '자식(실제 일)이 떠 있다');
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) process.kill(p.pid, sig);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(alive(p.pid), '부모가 살아 있다(잠금을 쥔 채)');
  const second = run(f);
  assert.equal(second.status, 1, `그동안 다른 실행은 잠금에 막힌다: ${second.stdout}${second.stderr}`);
  const r = await p.done;
  assert.equal(r.code, 5, `자식의 끝 코드: ${JSON.stringify(r)}`);
  assert.ok(fs.existsSync(doneF), '자식은 신호와 상관없이 끝까지 돌았다(신호는 부모에게만 갔다)');
  assert.match(run(f).stdout, /FREE/, '부모가 끝나면 잠금이 풀린다');
});

test('잠금 ③ · ④ — 자식이 SIGKILL 로 죽으면 부모가 곧 끝나(같은 신호 — 13회차 L13-5) 잠금이 풀린다 · 자식의 남은 프로세스가 아니라 부모가 잠금을 쥔다', { skip: SKIP_LOCK }, async () => {
  const d = tmp('lk5');
  const inF = path.join(d, 'in');
  const { f } = fixture(d, `if [[ "\${1-}" == hold ]]; then sleep 30 & : > ${JSON.stringify(inF)}; wait; exit 0; fi\necho FREE`);
  const p = bg(f, ['hold']);
  await waitFor(inF);
  const [kid] = childOf(p.pid);
  const [grand] = childOf(kid);
  assert.ok(grand > 0, '자식이 띄운 손자(sleep)가 있다');
  process.kill(kid, 'SIGKILL');
  const t0 = Date.now();
  const r = await p.done;
  // 반증 13회차 I L13-5: 자식이 신호로 끝나면 부모도 같은 신호로 끝난다(예전 기대 r.code 137 — 정상 종료 꼴이었다 · 셸의 $? 는 그대로 137)
  assert.deepEqual([r.code, r.sig], [null, 'SIGKILL'], JSON.stringify(r));
  assert.ok(Date.now() - t0 < 5000, '곧 끝난다');
  assert.ok(alive(grand), '자식이 남긴 손자는 아직 살아 있다');
  assert.match(run(f).stdout, /FREE/, '손자가 살아 있어도 잠금은 풀렸다(손자는 잠금 fd 를 갖지 않는다 — 옛 판은 손자가 쥐어 잠금이 남았다)');
  process.kill(grand, 'SIGKILL');
});

test('잠금 ⑤ — 자식 표지가 제 부모의 잠금 파일 fd 가 아니면(관리자 환경에 남은 값 · 다른 pid · 다른 파일) 멈추고 아무것도 만들지 않는다', { skip: SKIP_LOCK }, () => {
  const d = tmp('lk6');
  const { f, lk } = fixture(d, 'echo BODY');
  const bogus = run(f, [], { env: { ...process.env, VP_INSTALL_LOCK_HELD: '1:10' } });
  assert.equal(bogus.status, 1, bogus.stdout + bogus.stderr);
  assert.match(bogus.stderr, /✖ 잠금을 쥔 부모 실행을 확인하지 못했습니다\(환경 VP_INSTALL_LOCK_HELD · 부모 pid \d+\) — 아무것도 바꾸지 않고 멈춥니다\..*unset VP_INSTALL_LOCK_HELD/);
  assert.doesNotMatch(bogus.stdout, /BODY/);
  assert.equal(fs.existsSync(lk), false, '잠금 자리도 만들지 않는다(스스로 잡으러 가지 않는다)');
  fs.mkdirSync(lk, { mode: 0o700 }); fs.writeFileSync(path.join(lk, 'install.lock'), '', { mode: 0o600 });
  const other = path.join(d, 'other');
  // 제 부모 pid 이지만 그 fd 가 잠금 파일이 아님 · 잠금 파일 fd 지만 제 부모가 아님(1) · 형식이 틀림
  for (const [label, wrap] of [
    ['다른 파일 fd', `exec {o}>"${other}"; VP_INSTALL_LOCK_HELD="$BASHPID:$o" bash "$1"; echo "rc=$?"`],
    // 다른 프로세스(H)가 잠금 파일을 연 채(fd 8) 있고 표지가 H 를 가리킨다 — 그 fd 는 잠금 파일이 맞지만 H 는 제 부모가 아니다
    ['다른 pid', `( exec 8>>"${path.join(lk, 'install.lock')}"; exec sleep 5 ) & H=$!; sleep 0.3; VP_INSTALL_LOCK_HELD="$H:8" bash "$1"; echo "rc=$?"; kill $H 2>/dev/null; wait $H 2>/dev/null; true`],
    ['형식', `VP_INSTALL_LOCK_HELD="x:y" bash "$1"; echo "rc=$?"`],
  ]) {
    const r = spawnSync('bash', ['-c', wrap, '_', f], { encoding: 'utf8', cwd: '/' });
    assert.match(r.stdout, /^rc=1$/m, `${label}: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /BODY/, label);
  }
});

test('잠금 ① — 잠금 폴더 · 파일 자리가 링크 · 폴더 아님 · 남의 소유 · 넓은 권한(그룹 · 기타 · 특수 비트) · 위 길이 root 전용 아님 · FIFO 면 열지 않고 1(대상에 아무것도 만들지 않는다)', { skip: SKIP_LOCK }, () => {
  const cases = [
    ['폴더 자리가 링크', (lk, d) => { const t = path.join(d, 'target'); fs.mkdirSync(t, { mode: 0o700 }); fs.symlinkSync(t, lk); return () => assert.equal(fs.existsSync(path.join(t, 'install.lock')), false, '링크 대상에 만들지 않는다'); }, /잠금 폴더\(.*\)가 링크이거나 폴더가 아닙니다/],
    ['폴더 자리가 일반 파일', (lk) => { fs.writeFileSync(lk, ''); }, /잠금 폴더\(.*\)가 링크이거나 폴더가 아닙니다/],
    ['남의 소유(nobody 0700)', (lk) => { fs.mkdirSync(lk, { mode: 0o700 }); fs.chownSync(lk, 65534, 65534); }, /root 소유 · 그룹\/기타 권한 없음\(0700\)이 아닙니다\(소유 uid · 권한: 65534 700\)/],
    ['기타 읽기 · 지나가기(0755)', (lk) => { fs.mkdirSync(lk); fs.chmodSync(lk, 0o755); }, /\(소유 uid · 권한: 0 755\)/],
    ['그룹 지나가기(0710)', (lk) => { fs.mkdirSync(lk); fs.chmodSync(lk, 0o710); }, /\(소유 uid · 권한: 0 710\)/],
    ['setgid(2700)', (lk) => { fs.mkdirSync(lk); fs.chmodSync(lk, 0o2700); }, /\(소유 uid · 권한: 0 2700\)/],
    ['잠금 파일이 링크', (lk, d) => { fs.mkdirSync(lk, { mode: 0o700 }); fs.symlinkSync(path.join(d, 'elsewhere'), path.join(lk, 'install.lock')); return () => assert.equal(fs.existsSync(path.join(d, 'elsewhere')), false, '링크를 따라 만들지 않는다'); }, /잠금 파일\(.*\)이 링크이거나 일반 파일이 아닙니다/],
    ['잠금 파일이 FIFO(열다가 멈추지 않는다)', (lk) => { fs.mkdirSync(lk, { mode: 0o700 }); assert.equal(spawnSync('mkfifo', [path.join(lk, 'install.lock')]).status, 0); }, /잠금 파일\(.*\)이 링크이거나 일반 파일이 아닙니다/],
  ];
  for (const [label, prep, re] of cases) {
    const d = tmp('lk7');
    const lk = path.join(d, 'lk');
    const { f } = fixture(d, 'echo BODY', lk);
    const check = prep(lk, d);
    const r = run(f, [], { timeout: 10000 });
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re, label);
    assert.match(r.stderr, /아무것도 바꾸지 않았습니다/, label);
    assert.doesNotMatch(r.stdout, /BODY/, label);
    if (check) check();
  }
  // 위 길(잠금 폴더의 위 폴더)이 root 전용이 아니면 폴더도 만들지 않는다
  for (const [label, prep] of [['기타 쓰기(0777)', (p) => fs.chmodSync(p, 0o777)], ['그룹 쓰기(0775)', (p) => fs.chmodSync(p, 0o775)], ['nobody 소유', (p) => fs.chownSync(p, 65534, 65534)]]) {
    const d = tmp('lk8');
    const up = path.join(d, 'up'); fs.mkdirSync(up); fs.chmodSync(up, 0o755);
    const { f, lk } = fixture(d, 'echo BODY', path.join(up, 'lk'));
    prep(up);
    const r = run(f);
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    // 반증 13회차 I L13-3: 원시 사유 코드(writable:… · uid:gid 만)가 아니라 사람이 읽는 문장으로
    assert.match(r.stderr, label === 'nobody 소유' ? /잠금 폴더 자리\(.*\)의 길에 root 가 아닌 소유자가 있어\(uid:gid 65534:65534\)/ : /잠금 폴더 자리\(.*\)를 판정하지 못해 잠금을 두지 않습니다 — .* 를 그룹·기타가 쓸 수 있습니다/, label);
    assert.doesNotMatch(r.stderr, /\((writable|stat):/, label);
    assert.equal(fs.existsSync(lk), false, `${label} — 폴더를 만들지 않는다`);
  }
});

test('잠금 ① — 권한 없는 계정은 잠금 파일 권한과 상관없이(0666 이어도) 열지도 · 그 폴더에 만들지도 못한다(L-1 · I-M1 — 쥘 길이 없다)', { skip: (SKIP_LOCK || !HAS_SETPRIV) && 'root · root 전용 임시 폴더 · setpriv 필요' }, () => {
  const d = tmp('lk9');
  const { f, lk, lock } = fixture(d, 'exit 0');
  assert.equal(run(f).status, 0);
  fs.chmodSync(lock, 0o666);
  const n = spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'bash', '-c', 'exec 9<"$1" && echo opened || echo denied; ( : > "$2/x" ) 2>/dev/null && echo made || echo cant; flock -n "$1" true 2>/dev/null && echo locked || echo nolock', '_', lock, lk], { encoding: 'utf8', cwd: '/' });
  assert.match(n.stdout, /^denied$/m, n.stdout + n.stderr);
  assert.match(n.stdout, /^cant$/m);
  assert.match(n.stdout, /^nolock$/m, 'flock(1) 로 경로를 줘도 열지 못한다(옛 L-1: setuid 프로그램에 물려준 fd 도 열 수 있어야 생긴다)');
  // 반증 13회차 I L13-4: 그룹/기타 권한이 있는 잠금 파일은 이 스크립트가 둔 꼴이 아니라 root 도 쓰지 않는다(예전 기대: 0666 그대로 0 — 파일 권한은 보지 않았다)
  const r666 = run(f);
  assert.equal(r666.status, 1, r666.stdout + r666.stderr);
  assert.match(r666.stderr, /잠금 파일\(.*\)이 root 소유 · 그룹\/기타 권한 없음이 아닙니다\(소유 uid · 권한: 0 666\)/);
  // root 0600 으로 돌리면 root 의 실행은 그대로 잡힌다
  fs.chmodSync(lock, 0o600);
  assert.equal(run(f).status, 0);
});

/* ── L-7 위 경로가 폴더가 아닐 때 ─────────────────────────────────────────────────────────────────────── */
test('L-7 — 위 경로(링크를 푼 대상)가 폴더가 아니면: install.sh 는 맨 앞(vp_prefix_dir_ok)에서 사유대로 멈추고 · 위 길 판정도 \'ACL\' 이 아니라 \'폴더가 아닙니다\'(바로 위 자리가 일반 파일이어도 통과하지 않는다)', { skip: SKIP_LOCK }, () => {
  const d = tmp('l7');
  fs.writeFileSync(path.join(d, 'afile'), 'x');
  fs.symlinkSync(path.join(d, 'nowhere'), path.join(d, 'dangle'));
  fs.mkdirSync(path.join(d, 'dir')); fs.chmodSync(path.join(d, 'dir'), 0o755);
  const judge = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_prefix_parent_ok "$1"; echo "rc=$? why=$VP_PARENT_WHY"`, '_', p], { encoding: 'utf8' }).stdout.trim();
  assert.match(judge(path.join(d, 'afile', 'new', 'portal')), new RegExp(`^rc=1 why=${path.join(d, 'afile').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} 가 폴더가 아닙니다`), '가장 가까운 조상이 일반 파일');
  assert.doesNotMatch(judge(path.join(d, 'afile', 'new', 'portal')), /ACL/);
  assert.match(judge(path.join(d, 'afile', 'portal')), /^rc=1 why=.* 가 폴더가 아닙니다/, '바로 위 자리가 일반 파일(예전: rc=0 — 설치가 계정을 만든 뒤 mkdir 에서 멈췄다)');
  assert.match(judge(path.join(d, 'dir', 'portal')), /^rc=0/, '폴더면 예전 그대로');
  const dirOk = shellFn(INSTALL, 'vp_prefix_dir_ok');
  const chk = (p) => spawnSync('bash', ['-c', `${dirOk}\nvp_prefix_dir_ok "$1"; echo "rc=$?"`, '_', p], { encoding: 'utf8' });
  const a = chk(path.join(d, 'afile', 'x', 'portal'));
  assert.match(a.stdout, /rc=1/); assert.match(a.stderr, /의 위 경로 .*afile 가 폴더가 아니어서\(일반 파일 · 매달린 링크 등\) 설치 폴더를 만들 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다/);
  assert.match(chk(path.join(d, 'dangle', 'portal')).stdout, /rc=1/, '매달린 링크 아래');
  // --prefix 자체가 매달린 링크면 '있는 것' 갈래가 거절한다(예전: -e 가 거짓이라 통과 → 계정을 만든 뒤 mkdir -p 에서 멈췄다)
  const dl = chk(path.join(d, 'dangle'));
  assert.match(dl.stdout, /rc=1/); assert.match(dl.stderr, /는 폴더가 아닙니다\(또는 심볼릭 링크\)/);
  assert.match(chk(path.join(d, 'dir', 'new', 'portal')).stdout, /rc=0/, '없는 폴더 · 위가 폴더');
  // install.sh 의 맨 앞 확인(lib · 잠금보다 앞)
  const s = strip(INSTALL);
  assert.ok(s.indexOf('vp_prefix_dir_ok "$PREFIX" || exit 1') < s.indexOf('source "$SCRIPT_DIR/release-verify-lib.sh"'));
  assert.doesNotMatch(LIBTXT, /ls -ld 첫 칸/, "사유 글의 명령도 지금 쓰는 'ls -ldL'");
});

/* ── L-4 · L-5 하네스 /dev 격리 ──────────────────────────────────────────────────────────────────────── */
test('L-4 · L-5 정적 — 저장소 시험 어디에도 헬퍼(_nsDev.js) 밖에 묶기 종류 mount 가 없다(반증 16회차 I16-4: 허용 목록 — 인자를 풀어 /dev 인지 보지 않는다 · 공용 스윕 findBindMounts · 저장소 시험 전체) · 두 통째 실행 하네스가 공용 헬퍼(하나씩 bind + 읽기 전용)를 쓰고 호스트 장치를 앞뒤로 견준다', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  // 반증 13회차 I L13-6: 12회차의 두 정규식(--rbind /dev · mount --bind /dev "$RT…)은 12꼴 가운데 10꼴을 놓쳤고 server/test 만 봤다 — 13 · 14 · 16회차에 꼴을 더했지만 회차마다 새 꼴이 남았다.
  // 반증 16회차 I16-4(구조 다시 설계): 묶기 종류 mount 는 헬퍼(_nsDev.js) 안에서만 — 그 밖에서는 인자가 무엇이든(옵션을 알 수 없는 꼴 포함) 걸린다. 허용 목록은 헬퍼와 표본 자료(시험이 읽기만 한다)
  //   둘뿐이고, 헬퍼 안의 묶기 줄은 표본 자료의 '헬퍼 고정' 글과 글자로 같아야 한다(ossecDbg17I). 표본(양 · 음)은 ossecDbg13I · 16I · 17I 가 고정한다.
  assert.deepEqual([...BIND_ALLOWED_FILES].sort(), [path.join('server', 'test', '_nsDev.js'), path.join('server', 'test', 'fixtures', 'devBindSweep.json')].sort(), '허용 목록은 헬퍼 · 표본 자료 둘뿐');
  const ALLOW = new Set(BIND_ALLOWED_FILES);
  const files = repoTestTexts(ROOT);
  assert.ok(files.length > 1000 && files.some((f) => f.rel.startsWith(`web${path.sep}`)) && files.some((f) => f.rel.startsWith(`pyportal${path.sep}`)), `저장소 시험 전체를 본다(${files.length})`);
  assert.ok(files.some((f) => f.rel === path.join('server', 'test', '_nsDev.js')), '헬퍼도 스윕 대상 목록에 든다(허용 목록이 빼는 것)');
  const hits = files.filter((f) => !ALLOW.has(f.rel)).flatMap((f) => findBindMounts(f.text).map((h) => `${f.rel}:${h.line} ${h.why} — ${h.text}`));
  assert.deepEqual(hits, [], `헬퍼 밖의 묶기 mount(공용 헬퍼 함수로 옮길 것):\n${hits.join('\n')}`);
  for (const n of ['ossecDbg6I.test.js', 'ossecDbg10I.test.js']) {
    const t = fs.readFileSync(path.join(dir, n), 'utf8');
    assert.match(t, /import \{ nsRootBaseLines, devState \} from '\.\/_nsDev\.js';/, n);
    assert.match(t, /\n\$\{nsRootBaseLines\((?:\{ usrLocal: true, hostNode: true \})?\)\}\n/, `${n} — 공용 헬퍼로 임시 루트 바탕(장치 다섯 포함)을 단다`);
    assert.ok((t.match(/devState\(\)/g) || []).length >= 2, `${n} — 앞뒤로 호스트 장치를 견준다`);
  }
  // 헬퍼의 장치 줄은 표본 자료의 고정 글과 글자 그대로 같다(장치마다 bind 뒤 읽기 전용으로 다시 단다 — 12회차 L-5 · 이 파일에 묶기 글자를 쓰지 않는다)
  const pin = JSON.parse(rd('server/test/fixtures/devBindSweep.json')).find((x) => x.note === '헬퍼 고정 — nsDevMountLines()');
  assert.equal(nsDevMountLines(), pin?.text, 'L-5 — 장치마다 읽기 전용으로 다시 단다(헬퍼 고정 글)');
  assert.match(pin.text, /remount,bind,ro "\$RT\/dev\/\$n"/);
  assert.deepEqual(NS_DEVS, ['null', 'zero', 'random', 'urandom', 'tty']);
});

const CAN_NS = IS_ROOT && spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0;
/** 대역 장치 폴더 — mknod 로 호스트와 같은 번호의 장치 다섯(0666 root) · 호스트 /dev 를 걸지 않는다 */
function fakeDev() {
  const d = tmp('fakedev');
  for (const [n, a, b] of [['null', 1, 3], ['zero', 1, 5], ['random', 1, 8], ['urandom', 1, 9], ['tty', 5, 0]]) {
    if (spawnSync('mknod', ['-m', '666', path.join(d, n), 'c', String(a), String(b)]).status !== 0) return null;
  }
  return d;
}
// 대역 장치를 만들 수 있고 실제로 쓸 수 있어야 한다(임시 폴더가 nodev 로 달렸으면 열 수 없다 — 그때는 건너뛰고 CI root 단계가 건너뜀으로 알린다)
const CAN_MKNOD = CAN_NS && (() => { const d = fakeDev(); return d !== null && spawnSync('bash', ['-c', 'echo x > "$1"', '_', path.join(d, 'null')]).status === 0; })();
/** 대역 장치 폴더 src 를 mountLines(공용 헬퍼 · 또는 옛 꼴) 로 임시 루트에 달고, 안에서 장치를 건드리는 줄들을 돌린다 — 각 줄의 끝 코드 */
function devScene(src, mountLines) {
  const w = tmp('devns');
  const outer = `set -uo pipefail
mount --make-rprivate / 2>/dev/null || true
RT="$(mktemp -d "$1/rt.XXXX")"; mount -t tmpfs -o mode=0755 tmpfs "$RT"; mkdir -p "$RT/dev" "$RT/tmp"
${mountLines}
t() { local n="$1"; shift; ( "$@" ) >/dev/null 2>&1; echo "$n=$?"; }
echo y > "$RT/tmp/new"
t rm rm -f "$RT/dev/null"
t mv mv "$RT/dev/zero" "$RT/dev/zero.x"
t chmod chmod 0600 "$RT/dev/random"
t chown chown 65534:65534 "$RT/dev/urandom"
t touch touch -d @0 "$RT/dev/tty"
t over mv -f "$RT/tmp/new" "$RT/dev/null"
t write bash -c 'echo x > "$1"' _ "$RT/dev/null"
t read bash -c 'head -c 4 "$1" | wc -c | grep -qx 4' _ "$RT/dev/urandom"`;
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', outer, '_', w], { encoding: 'utf8', timeout: 60000 });
  assert.deepEqual(mountsUnder(BASE), [], '임시 폴더 아래 마운트가 남지 않는다');
  return Object.fromEntries(r.stdout.trim().split('\n').filter((l) => l.includes('=')).map((l) => l.split('=')).map(([k, v]) => [k, Number(v)]));
}
test('L-5 — 공용 헬퍼로 단 장치는 안쪽의 rm · mv · chmod · chown · touch · 덮어 옮기기를 모두 거절하고(EBUSY · EROFS) 장치 쓰기 · 읽기는 된다 · 대역 장치 폴더 그대로(uid:gid 포함)', { skip: !CAN_MKNOD && 'root · unshare -m · mknod 필요' }, () => {
  const src = fakeDev();
  const before = devState(src);
  const rc = devScene(src, nsDevMountLines(src));
  assert.deepEqual(devState(src), before, '대역 장치 다섯이 그대로(종류 · 번호 · 권한 · 소유 · inode)');
  for (const k of ['rm', 'mv', 'chmod', 'chown', 'touch', 'over']) assert.notEqual(rc[k], 0, `${k} 는 거절된다: ${JSON.stringify(rc)}`);
  assert.equal(rc.write, 0, `장치 쓰기는 된다: ${JSON.stringify(rc)}`);
  assert.equal(rc.read, 0, '장치 읽기도 된다');
});
test('L-5 — 단언이 잡는다: 옛 꼴(장치 폴더 rbind)은 rm · mv · chmod · chown 이 대역 장치를 바꾸고 · 읽기 전용 없이 하나씩 묶은 꼴은 chown 이 uid:gid 를 바꾼다 — devState 가 둘 다 드러낸다', { skip: !CAN_MKNOD && 'root · unshare -m · mknod 필요' }, () => {
  const a = fakeDev(); const beforeA = devState(a);
  devScene(a, nsLegacyDevLines(a, 'rbind'));   // 반증 16회차 I16-4: 옛 꼴 줄은 헬퍼에(대역 장치 폴더가 아니면 던진다)
  const afterA = devState(a);
  assert.notDeepEqual(afterA, beforeA, '옛 꼴(rbind)은 대역 장치를 바꾼다 — 하네스의 앞뒤 단언이 실패한다');
  assert.ok(afterA.some((l) => /^null (absent|x )/.test(l)) || afterA.some((l) => / 65534:65534 /.test(l)), afterA.join('\n'));
  const b = fakeDev(); const beforeB = devState(b);
  devScene(b, nsLegacyDevLines(b, 'bind-rw'));
  const afterB = devState(b);
  assert.notDeepEqual(afterB, beforeB, '읽기 전용 없는 bind 는 chmod · chown 이 호스트 쪽 inode 에 닿는다');
  assert.ok(afterB.some((l) => l.startsWith('urandom ') && / 65534:65534 /.test(l)), `chown 은 uid:gid 칸으로 드러난다(예전 devOf 는 놓쳤다):\n${afterB.join('\n')}`);
  // 다음 시험을 위해 대역 폴더는 버린다(호스트 /dev 와 무관)
});

/* ── L-7 문서 ────────────────────────────────────────────────────────────────────────────────────────── */
test('L-7 — 문서 · 주석이 새 구조와 같다(잠금 자리 · 물려받지 않음 · 옛 자리 · 남는 잠금 파일) · semanage 수동 안내는 \'.\' 을 \'\\.\' 로 · 설계 README 의 닫힌 \'남긴 것\' 은 정정', () => {
  const doc = rd('packaging/offline/OFFLINE-INSTALL.md');
  assert.doesNotMatch(doc, /잠금 `\/run\/vmware-portal-install\.lock`/, '옛 자리를 잠금이라 말하지 않는다');
  assert.doesNotMatch(doc, /잠금 파일은 root 소유 0600 이라 다른 계정은 열어 쥘 수 없다/, '물려받기(L-3)를 빠뜨린 옛 문장');
  assert.match(doc, /root 전용 폴더 `\/run\/vmware-portal-install\/` 안의 `install\.lock`/);
  assert.match(doc, /잠금 fd 는 잡은 셸만 쥐고/);
  assert.match(doc, /옛 판\(v3\.87\.4\)의 잠금 자리 `\/run\/vmware-portal-install\.lock` 은 쓰지 않는다/);
  assert.match(doc, /잠금 폴더 · 파일은 첫 실행 때 생기고 남는다/);
  assert.match(doc, /`\/etc\/systemd\/system\/\.vmware-portal\*\.service\.vp-tmp\.XXXXXX`/, 'L-6 — 임시 파일 이름 꼴');
  assert.doesNotMatch(LIBTXT, /root 0600\*\* 잠금 파일\(아래 I-M1 — root 만 열 수 있다\)/, 'lib 의 옛 잠금 주석');
  const inst = rd('docs/INSTALL.md');
  assert.doesNotMatch(inst, /semanage fcontext -a -t usr_t '<prefix>\(\/\.\*\)\?'/, "수동 안내가 '.' 을 그대로 쓰지 않는다(이웃 경로에도 맞는 규칙)");
  assert.match(inst, /semanage fcontext -a -t usr_t '<prefix 의 \. 을 \\\. 로 바꾼 것>\(\/\.\*\)\?'/);
  const design = rd('docs/design/os-security/README.md');
  assert.doesNotMatch(design, /- install\.sh 를 통째로 돌리지 못했다 — systemd · 계정 조작 · 시스템 경로 쓰기 금지라 구간만 잘라 흉내로\.\n/, '닫힌 남긴 것 — 정정 없이 남기지 않는다');
  assert.match(design, /정정\(반증 12회차 I L-7\)[^\n]*통째 실행/);
  assert.match(design, /정정\(반증 12회차 I L-7\)[^\n]*검사 후 거부/);
});

test('L-8 · CI — root 단계 목록에 이 파일이 있다(건너뜀 0 요구) · 잠금 시험이 쓰는 도구를 안내한다', () => {
  const ci = rd('.github/workflows/ci.yml');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  assert.ok(a > 0);
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  assert.match(step, /test\/ossecDbg12I\.test\.js/);
  assert.match(step, /mknod/);
});

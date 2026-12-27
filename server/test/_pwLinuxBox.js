/**
 * test/_pwLinuxBox.js — 비밀번호 일괄 변경 시험의 **가짜 Linux 서버**: 포탈이 보내는 명령 글을 이 컴퓨터의 `/bin/sh` 로 **실제로 돌린다**. sudo · su · chpasswd · id · getent · perl 만 가짜(임시 폴더)이고,
 * 그 답의 글과 실패를 세는 규칙은 배포판 다섯 가지(EL7 · EL8 · EL9 · Ubuntu 24.04 · Leap 15)에서 본 것이다(2026-12-23 · v3.123 반증 A). 서버에 접속하지 않는다.
 *
 * `linuxBox(conf)` 한 번이 서버 한 대다. conf(전부 선택):
 *   pw:{root, admin, svc} 지금 값 · motd / bye: 로그인 셸의 시작 · 끝 파일이 두 출력에 찍는 글 · loginRc: 그 시작 파일이 하는 일(셸 글 — 예: exec 2>&1) · tally: 인증을 **시작할 때** 실패를 세는 서버(pam_tally)
 *   sudo: 'admin' | 'root'(누구의 비밀번호를 묻는가 — root 는 targetpw) | 'nopasswd' | 'noask'(PAM 이 묻지 않고 통과) | 'locked'(묻기 전에 잠겼다고 한다) | 'none'(권한 없음)
 *   log: 'io'(입력을 기록 — 표준 입력을 갈아 끼운다) | 'pipe'(설정에 없는데 갈아 끼운다 — 옛 sudo · 감싼 도구) · sudoV: sudo 의 판(기본 1.9.5p2) · list: `sudo -l` 이 내는 글(null = 못 읽음) · sudoers · sudoConf: 두 설정 파일의 글
 *   su: 'ask' | 'trust'(묻지 않고 통과) | 'refuse'(묻지 않고 거절) | 'locked'(묻고, 잠겼다고 한다) | 'silent'(묻고 Permission denied) · expired: 그 계정으로 su 하면 만료 · rootRc: root 셸의 시작 파일이 하는 일
 *   chp: 'ok' | 'policy' | 'fail' | 'expired'(root 의 비밀번호가 만료돼 스스로 거절 — SUSE) | 'slow' · noHash: 해시를 대조할 도구가 없다 · oldTimeout: `timeout -k` 를 모른다 · noTimeout: `timeout` 이 없다
 * 돌려주는 것: { sh, ch, value(계정), fails(계정) = 서버에 쌓인 실패 수, given() = 값이 인증에 들어간 차례, io() = sudo 가 기록한 입력, chpLines() = chpasswd 가 받은 줄 수, cmds = 보낸 명령 }
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const Lx = await import('../src/pwrotate/linux.js');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pwlinuxbox-'));
let seq = 0;

const HEAD = (d) => `#!/bin/sh\nD=${d}; . $D/conf\nfail() { echo "$1" >> $D/fails; }\nclear() { grep -vx "$1" $D/fails > $D/fails.n; mv $D/fails.n $D/fails; }\npwof() { awk -F: -v a="$1" '$1==a{print substr($2,2)}' $D/etc/shadow; }\n`;
const SUDO = `echo $$ >> $D/pids
p=; n=; l=
while [ $# -gt 0 ]; do case "$1" in -V) echo "Sudo version $SUDOV"; exit 0;; -n) n=1; shift;; -S|-k) shift;; -p) p=$2; shift 2;; -l|-ll) l=1; shift;; -U) shift 2;; *) break;; esac; done
if [ -n "$l" ]; then [ -f $D/list ] || exit 1; cat $D/list; exit 0; fi
ask() { printf '%s' "$(printf '%s' "$p" | sed "s/%p/$SUDO/")" >&2; }
case "$SUDO" in
none) [ -n "$n" ] && exit 1; SUDO=admin; ask; IFS= read -r x || exit 1; echo sudo:admin >> $D/given; echo "admin is not in the sudoers file.  This incident will be reported." >&2; exit 1;;
locked) echo "The account is locked due to 3 failed logins." >&2; echo "(10 minutes left to unlock)" >&2; echo "sudo: a password is required" >&2; exit 1;;
noask) [ -n "$n" ] && { echo "sudo: a password is required" >&2; exit 1; };;
nopasswd) ;;
*) [ -n "$n" ] && { echo "sudo: a password is required" >&2; exit 1; }
  w=$(pwof "$SUDO"); ok=
  for i in 1 2 3; do
    [ -n "$TALLY" ] && fail "$SUDO"
    ask
    IFS= read -r x || { [ -n "$TALLY" ] || fail "$SUDO"; echo "sudo: no password was provided" >&2; echo "sudo: 1 incorrect password attempt" >&2; exit 1; }
    echo "sudo:$SUDO" >> $D/given
    [ "$x" = "$w" ] && { ok=1; break; }
    [ -n "$TALLY" ] || fail "$SUDO"; echo "Sorry, try again." >&2
  done
  [ -n "$ok" ] || exit 1
  clear "$SUDO";;
esac
SUDO_USER=admin; PWU=0; export SUDO_USER PWU
case "$LOG" in io) cat | tee -a $D/io | "$@";; pipe) cat | "$@";; *) exec "$@";; esac
`;
const SU = `u=$1; c=$3; w=$(pwof "$u")
ask() { [ -n "$TALLY" ] && fail "$u"; printf 'Password: ' >&2; IFS= read -r x || x=; echo "su:$u" >> $D/given; }
case "$SU" in
refuse) echo "$SUSAY" >&2; exit 1;;
locked) ask; [ -n "$TALLY" ] || fail "$u"; echo "su: Authentication failure" >&2; echo "Account locked due to 12 failed logins"; exit 1;;
silent) ask; if [ "$x" != "$w" ]; then fail "$u"; echo "su: Permission denied" >&2; exit 1; fi; clear "$u";;
trust) ;;
*) ask; if [ "$x" != "$w" ]; then [ -n "$TALLY" ] || fail "$u"; echo "su: Authentication failure" >&2; exit 1; fi; clear "$u";;
esac
if [ "$EXPIRED" = "$u" ]; then printf 'You are required to change your password immediately (administrator enforced).\\nCurrent password: ' >&2; IFS= read -r x || x=; echo "su: Authentication token manipulation error" >&2; exit 1; fi
case "$u" in root) PWU=0;; svc) PWU=1001;; *) PWU=1000;; esac; export PWU
[ "$u" = root ] && [ -f $D/rootrc ] && . $D/rootrc
exec /bin/sh -c "$c"
`;
const CHPASSWD = `n=0; while IFS= read -r l; do n=$((n+1)); echo x >> $D/chp; [ "$n" = 1 ] && f=$l; done
case "$CHP" in
policy) echo "chpasswd: (user root) pam_chauthtok() failed, error:" >&2; echo "BAD PASSWORD: The password is shorter than 14 characters" >&2; exit 1;;
fail) echo "chpasswd: (user root) pam_chauthtok() failed, error:" >&2; echo "Authentication token manipulation error" >&2; exit 1;;
expired) echo "You are required to change your password immediately (administrator enforced)" >&2; echo "chpasswd: PAM: Authentication token is no longer valid; new one required" >&2; exit 1;;
slow) sleep 30;;
esac
case "$f" in *:?*) ;; *) echo "chpasswd: line 1: missing new password" >&2; exit 1;; esac
[ "$n" = 1 ] || { echo "chpasswd: line 2: missing new password" >&2; exit 1; }
V=\${f#*:}; export V; awk -F: -v OFS=: -v a="\${f%%:*}" '$1==a{$2="=" ENVIRON["V"]}1' $D/etc/shadow > $D/etc/shadow.n; mv $D/etc/shadow.n $D/etc/shadow
`;
const TOOLS = {
  sudo: SUDO, su: SU, chpasswd: CHPASSWD,
  id: 'case "$*" in -u) echo "${PWU:-1000}";; -un) case "${PWU:-1000}" in 0) echo root;; 1001) echo svc;; 99) echo nobody;; *) echo admin;; esac;; *) echo users;; esac\n',
  getent: '[ "$1" = -s ] && shift 2; case "$1 $2" in "passwd root"|"passwd admin"|"passwd svc"|"group wheel") exit 0;; *) exit 2;; esac\n',
  runuser: 'while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; PWU=99; export PWU; exec "$@"\n',
  perl: '[ -z "$NOHASH" ] || { echo "PWR hash=unknown"; exit 0; }; IFS= read -r p; s=$(awk -F: -v a="$3" \'$1==a{print $2}\' "$4"); case "$s" in "=$p") echo "PWR hash=match";; =*) echo "PWR hash=differ";; *) echo "PWR hash=unknown";; esac\n',
  sleep: 'echo $$ >> $D/pids; exec /bin/sleep "$@"\n',
};
const SHQ = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

export function linuxBox(conf = {}) {
  seq += 1; const d = path.join(ROOT, `s${seq}`); fs.mkdirSync(path.join(d, 'bin'), { recursive: true }); fs.mkdirSync(path.join(d, 'etc/pam.d'), { recursive: true });
  const c = { sudo: 'admin', su: 'ask', chp: 'ok', list: 'User admin may run the following commands on t:\n    (ALL) ALL\n', ...conf }; const pw = { root: 'Root#0001', admin: 'Admin#0001', svc: 'Svc#0001', ...(c.pw || {}) };
  const w = (f, s, mode) => fs.writeFileSync(path.join(d, f), s, mode ? { mode } : undefined);
  w('conf', Object.entries({ SUDO: c.sudo, SU: c.su, CHP: c.chp, LOG: c.log || '', SUDOV: c.sudoV ?? '1.9.5p2', TALLY: c.tally ? '1' : '', EXPIRED: c.expired || '', NOHASH: c.noHash ? '1' : '', SUSAY: c.suSay || 'su: Authentication failure' }).map(([k, v]) => `${k}=${SHQ(v)}\n`).join(''));
  for (const f of ['fails', 'given', 'pids', 'io', 'chp']) w(f, '');
  w('etc/shadow', Object.entries(pw).map(([a, v]) => `${a}:=${v}:20000:0:99999:7:::\n`).join('')); w('etc/pam.d/sudo', c.tally ? 'auth required pam_tally2.so deny=5\n' : 'auth include system-auth\n');
  w('etc/pam.d/su', c.wheelOnly ? 'auth required pam_wheel.so use_uid\n' : ''); w('etc/sudoers', c.sudoers || 'root ALL=(ALL) ALL\n'); if (c.sudoConf) w('etc/sudo.conf', c.sudoConf); if (c.list != null) w('list', c.list); if (c.rootRc) w('rootrc', `${c.rootRc}\n`);
  for (const [k, v] of Object.entries(TOOLS)) w(`bin/${k}`, HEAD(d) + v, 0o755);
  if (c.oldTimeout) w('bin/timeout', `${HEAD(d)}case "$1" in -k) echo "timeout: invalid option -- 'k'" >&2; exit 125;; esac; for t in /usr/bin/timeout /bin/timeout; do [ -x "$t" ] && exec "$t" "$@"; done; exit 127\n`, 0o755);
  // `timeout` 이 없는 서버 — 쓰는 도구만 이어 둔 폴더만 본다
  if (c.noTimeout) { fs.mkdirSync(path.join(d, 'min')); for (const t of ['sh', 'env', 'readlink', 'sed', 'grep', 'awk', 'cat', 'tee', 'tr', 'wc', 'cut', 'mv']) { const from = ['/usr/bin', '/bin'].map((x) => `${x}/${t}`).find((x) => fs.existsSync(x)); if (from) fs.symlinkSync(from, path.join(d, 'min', t)); } }
  const paths = c.noTimeout ? ['PATH=/usr/sbin:/sbin:/usr/bin:/bin:$PATH', `PATH=${d}/bin:${d}/min`] : ['PATH=/usr/sbin:', `PATH=${d}/bin:/usr/sbin:`];
  const noise = (s) => (s ? `echo ${SHQ(s)}; echo ${SHQ(s)} >&2; ` : '');
  const cmds = [];
  const sh = { exec: (cmd, ms, o = {}) => new Promise((resolve, reject) => {
    cmds.push(cmd); if (typeof c.exec === 'function') { const x = c.exec(cmd, cmds.length); if (x instanceof Error) return reject(x); if (x) return resolve(x); }
    // 이 서버의 도구가 먼저 잡히게 하고 · 설정 파일은 이 서버의 것을 보게 한다. 느린 chpasswd 를 끊는 시한은 1초로 줄인다(그 밖의 글은 그대로)
    const line = cmd.replaceAll(paths[0], () => paths[1]).replaceAll('/etc/', `${d}/etc/`).replaceAll('timeout -k 3 12', 'timeout -k 1 1').replaceAll('"timeout 12"', '"timeout 1"');
    const p = spawn('/bin/sh', ['-c', `${c.loginRc ? `${c.loginRc}; ` : ''}${noise(c.motd)}${line}; r=$?; ${noise(c.bye)}exit $r`], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: d } });
    let out = ''; let err = ''; p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { err += b; }); p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout: out, stderr: err })); p.stdin.on('error', () => {}); p.stdin.end(o.stdin ?? '');
  }) };
  const read = (f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return ''; } };
  const value = (a) => read('etc/shadow').split('\n').map((l) => l.split(':')).find((f) => f[0] === a)?.[1]?.slice(1) ?? null;
  const session = () => ({ persistent: true, family: 'linux', probe: (x) => Lx.probeLinux(sh, x), trySudo: (v) => Lx.trySudo(sh, v), trySu: (a, v) => Lx.trySu(sh, a, v), trySuDropped: (a, v) => Lx.trySuDropped(sh, a, v),
    verifyHash: (p) => Lx.verifyHash(sh, p), change: (p) => Lx.changeLinux(sh, p), rekey() {}, async close() {}, ...(c.session || {}) });
  const ch = { kind: 'ssh', errorKinds: {}, async open(t, a, v) { return value(a) === v ? { login: 'ok', sent: true, session: session() } : { login: 'reject', sent: true }; }, async validate() { return { login: 'unknown', sent: true }; } };
  return { sh, ch, cmds, value, fails: (a) => read('fails').split('\n').filter((x) => x === a).length, given: () => read('given').split('\n').filter(Boolean), io: () => read('io'), chpLines: () => read('chp').split('\n').filter(Boolean).length };
}

/** 남은 가짜 프로세스(묻고 버린 sudo · 그 입력을 붙잡은 sleep)를 끝내고 폴더를 버린다 — 이 도구가 띄운 것만(적어 둔 번호이고 환경에 이 폴더가 있다). */
export function closeBoxes() {
  for (const s of fs.existsSync(ROOT) ? fs.readdirSync(ROOT) : []) {
    let ids = []; try { ids = fs.readFileSync(path.join(ROOT, s, 'pids'), 'utf8').split('\n').filter(Boolean); } catch { /* 없음 */ }
    for (const id of ids) { try { if (fs.readFileSync(`/proc/${id}/environ`, 'utf8').includes(ROOT)) process.kill(Number(id), 'SIGKILL'); } catch { /* 이미 끝남 */ } }
  }
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* 남은 프로세스가 쓰는 중 — 임시 폴더라 둔다 */ }
}

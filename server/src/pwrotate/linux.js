/**
 * pwrotate/linux.js — Linux 서버 한 대에서 쓰는 명령(읽기 · 승격 확인 · 변경 · 검증).
 *
 * `sh` 는 `proxy/sshExec.js withSsh` 가 주는 것과 같은 모양이다: `sh.exec(cmd, timeoutMs, { stdin }) → { code, stdout, stderr }`.
 * (게스트 작업 통로는 같은 명령을 스크립트로 올려 실행한다 — chGuest.js.)
 *
 * 되돌리면 안 되는 규칙
 *  · **비밀번호는 명령줄에 넣지 않는다** — 전부 표준 입력으로 넘긴다(`chpasswd` · `sudo -S` · `su`). 프로세스 목록 · 셸 이력 · 원격 파일에 남지 않는다.
 *  · 계정 이름은 `ACCOUNT_RE` 를 지난 값만 명령에 넣는다(따옴표 없이 넣어도 뜻이 없는 글자뿐이다).
 *  · 점검(`probeLinux`)은 **바꾸지 않는 명령만** 보낸다(`id` · `sudo -n` 로 여는 읽기 · `getent`). sudo 가 누구의 비밀번호를 묻는지는 **비밀번호를 보내지 않고** 읽는다.
 *  · 명령의 출력(stdout · stderr)을 그대로 돌려주지 않는다 — 분류 코드만 돌려준다(오류 문구에 입력이 되비칠 수 있다).
 *
 * v3.141 — 실제 배포판(EL7 · EL8 · EL9 · Ubuntu 24.04 · Leap 15)의 sshd · PAM · su · sudo · chpasswd 를 상대로 돌려 찾은 것(설계 README '규칙 기록 v3.141')
 *  · **명령은 로그인 셸이 무엇이든 같은 뜻이 되는 한 줄**이다(`shLine`): csh · tcsh 는 따옴표 안의 줄바꿈과 느낌표에서, fish 는 겹 역빗금에서 다르게 읽는다.
 *    예전 명령은 bash · dash 에서만 돌아, csh 계정은 점검조차 못 했다. 승격 확인도 변경과 **같은 꼴**로 묻는다(`sudo true` 는 되는데 셸은 금지한 서버가 통과했다).
 *  · **표지는 새 줄에서 시작하고 뒤에서 찾는다**: 로그인 셸의 시작 파일(.bashrc)이 줄바꿈 없이 찍은 글 뒤에 붙어 표지를 못 읽었다(잠긴 계정 · 해시 대조).
 *  · **끝 코드 0 만으로 '바꿈' 이라 하지 않는다**: 변경은 스스로 찍은 표지(시작 · 끝 코드 · 해시가 바뀌었나)로만 판정하고, 표지가 없으면 결과 모름이다.
 *  · **비밀번호를 물었는지** 본다: 빈 비밀번호 + nullok · `pam_wheel trust` · uid 0 에서는 su 가 아무 값이나 통과시킨다 — 묻지 않은 성공은 값의 확인이 아니다('pw-unasked' — 19회차 반증 PN-M1).
 *    그 su 는 **root 가 되는 길로도 쓰지 않는다**(사용자 결정 2026-12-24 ① '묻지 않고 받아 준 세션은 쓰지 않음') — 누구나 root 가 되는 서버다: 설정을 고치는 것이 먼저이고, 사람이 볼 일이다.
 *    ⚠ 글의 낱말(‘Password’)로 가리지 않는다 — **넣은 줄이 남았는지**로 가린다(`PWR left`). 만료 경고 · root 의 .cshrc 가 찍은 ‘Password: …’ 를 물음으로 읽어 아무 값이나 '맞음' 이 됐다(반증 A-2).
 *  · **우리 명령이 낸 글만 판정에 쓴다**(반증 A-1 · A-13 — `said`): 모든 명령이 두 출력에 시작 · 끝 표지를 찍고, 그 사이의 글만 본다. 로그인 셸의 시작 파일(.bashrc · /etc/profile.d)이 찍은
 *    ‘비밀번호는 90일마다 만료됩니다’ 를 su 의 만료로 읽어, 서버에 없는 root 값을 '검증됨' 이라고 했다. 앞뒤가 맞지 않는 답(거부이면서 만료)은 '가리지 못함' 이다.
 *  · **sudo 에는 이 계정의 비밀번호를 묻는 것을 본 뒤에만 값을 넣는다**(반증 A-4): 누구의 값을 묻는지 모르고 넣었더니 root 의 값을 묻는 서버(SUSE 의 targetpw)에서 점검 한 번에 root 의 실패가 두 번씩 쌓였다.
 *  · **sudo 가 입력을 기록하는지는 설정 글이 아니라 표준 입력이 그대로 이어졌는지로 본다**(반증 A-3 — `ROOT_INFO`): sudo 가 입력을 기록하려면 표준 입력을 제 파이프로 갈아 끼워야 한다.
 *    안쪽의 표준 입력이 바깥의 것과 같은 물건이면 기록할 수 없다(배포판 다섯 가지 · sudo 1.8.23~1.9.17 에서 확인). 목록을 풀어 읽던 판정은 와일드카드 · 실행 조건 · 긴 목록에서 새 비밀번호를 흘렸다.
 *  · **값 줄 앞에 확인 줄(`PWR`)을 둔다**(반증 A-14 — `LINE_OK`): 승격이 비밀번호를 묻지 않고 통과하면 승격 값의 줄이 안쪽 명령의 입력으로 넘어온다.
 *  · `su: Permission denied` 는 거부가 아니라 **가릴 수 없는 답**이다(pam_faillock 을 쓰는 서버는 틀린 값에 이 말을 하고, su 를 막아 둔 서버는 맞는 값에 이 말을 한다).
 */
export const ACCOUNT_RE = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const PATHFIX = 'PATH=/usr/sbin:/sbin:/usr/bin:/bin:$PATH; export PATH; LC_ALL=C; export LC_ALL;';
const T = 20_000;
/** 변경 명령의 시한 — 서버 쪽에서 먼저 끊는다(`timeout -k 3 12 chpasswd`): 우리가 기다리기를 그만둔 뒤에 바뀌는 일이 없게(재현: 비밀번호 파일이 34초 잠긴 서버). */
const CHANGE_T = 30_000;
/** 되는 꼴을 먼저 돌려 보고 고른다 — `-k` 를 모르는 `timeout`(coreutils 8.4 이전)에서는 변경이 전부 실패했다(반증 A-16). 하나도 안 되면 시한 없이 부른다. */
const PICK_LIMIT = 'L=; for x in "timeout -k 3 12" "timeout 12"; do if [ -z "$L" ] && $x true >/dev/null 2>&1 </dev/null; then L=$x; fi; done;';

/** 스크립트에 넣는 파일 경로(코드가 정한 값 · 시험이 임시 파일을 넘긴다) — 셸 특수 문자가 없다. */
const FILE_RE = /^[A-Za-z0-9_./-]{1,200}$/;
const bad = (msg, code) => Object.assign(new Error(msg), { code });
const name = (a) => { if (!ACCOUNT_RE.test(String(a))) throw bad('계정 이름 형식 오류', 'PW_BAD_ACCOUNT'); return String(a); };
const fileOf = (f) => { if (!FILE_RE.test(String(f))) throw bad('파일 경로 형식 오류', 'PW_BAD_ACCOUNT'); return String(f); };
const oneLine = (v) => { const s = String(v ?? ''); if (/[\r\n\0]/.test(s) || s === '') throw bad('값에 줄바꿈 · NUL 이 있거나 비어 있습니다', 'PW_BAD_VALUE'); return s; };   // NUL 하나짜리 값은 C 문자열로 빈 값이 되어, 묻지 않는 su(빈 비밀번호 + nullok)가 '맞음' 이 됐다(20회차 반증 R20-L2 — 실제 su 로 재현)
/** 우리가 찍은 표지는 늘 출력의 끝쪽에 있다. */
const tail = (v, n = 20_000) => String(v || '').slice(-n);
/** 시작 표지 뒤의 출력 **전체**(표지가 없으면 받은 것 전부) — 명령 끝의 표지는 여기서 찾는다. 뒤의 몇 자만 보면 다른 글에 밀려 놓친다(반증 XD-4: 두 출력을 합치는 서버에서 chpasswd 의 긴 오류에
 *  밀려, 바뀐 서버를 '미변경' 이라 했다). 길이의 상한은 통로가 정한다(`EXEC_MAX_OUTPUT`). */
const body = (v) => { const s = `\n${v || ''}`; const at = s.lastIndexOf('\nPWR begin\n'); return at < 0 ? s : s.slice(at + 10); };
/** 표지 줄(`PWR <낱말>`) 뒤의 글 — 끝 표지가 있으면 그 앞까지. 표지가 없으면 null. 길면 앞뒤를 함께 남긴다(물음은 앞에 · 까닭은 뒤에 있다). */
const after = (v, word) => {
  const s = `\n${v || ''}`; const mark = `\nPWR ${word}\n`; const at = s.lastIndexOf(mark); if (at < 0) return null;
  const t = s.slice(at + mark.length - 1); const end = t.lastIndexOf('\nPWR fin'); const u = end < 0 ? t : t.slice(0, end);
  return u.length <= 20_000 ? u : `${u.slice(0, 10_000)}\n${u.slice(-10_000)}`;
};
/** **우리 명령이 낸 글만**(시작 표지와 끝 표지 사이) — 로그인 셸의 시작 · 끝 파일이 찍은 글은 들지 않는다. 표지가 없으면(명령이 돌았는지 모른다) null.
 *  오류 출력에만 표지가 없으면 시작 파일이 두 출력을 합친 것이다(`exec 2>&1` — 명령 기록을 남기는 서버): 물음과 까닭도 표준 출력에 있다. */
const said = (r) => { const out = after(r?.stdout, 'begin'); return out == null ? null : { out, err: after(r?.stderr, 'begin') ?? out }; };
/** 명령을 보낸다 — 서버에서 돌지 않은 것이 분명하면 null: 값을 넣은 적이 없다(반증 A-9 — 끊긴 접속이라 요청이 나가지 않음: 통로가 `notStarted` 를 단다 · 게스트의 출력 자리가 막혀 스크립트를 시작하지 않음: `outputBlocked`).
 *  다른 오류는 그대로 던진다(부르는 쪽이 '답 없음' 으로 본다). */
const send = async (sh, cmd, ms, o) => { try { const r = await sh.exec(cmd, ms, o); return r?.outputBlocked === true ? null : r; } catch (e) { if (e?.notStarted === true) return null; throw e; } };

/* ── 명령 꼴 ────────────────────────────────────────────────────────────── */

/** 어느 셸에서든 작은따옴표 안에서 그대로 남는 글인가 — 느낌표(csh 의 이력) · 줄바꿈(csh) · 겹 역빗금과 끝 역빗금(fish)은 못 쓴다. */
const SHELL_UNSAFE = /[\r\n!]|\\\\|\\$/;
const shq = (s) => { if (SHELL_UNSAFE.test(s)) throw new Error('명령에 쓸 수 없는 글자가 있습니다'); return `'${s.replace(/'/g, "'\\''")}'`; };
/** 두 출력에 함께 찍는 표지 줄. */
const MARK = (word) => `echo; echo "PWR ${word}"; echo >&2; echo "PWR ${word}" >&2;`;
/**
 * 로그인 셸이 무엇이든 `/bin/sh` 가 읽는 한 줄 명령(순수). `outer` 에서 뒤 인자를 "$1" · "$2" 로 받는다 — 안쪽 스크립트를 따옴표로 겹겹이 싸지 않는다. 끝 코드는 `outer` 의 것이다.
 * 두 출력의 앞뒤에 표지를 찍는다(`said` 가 그 사이만 본다).
 * 확인한 셸: bash · dash · ksh · csh · tcsh · fish(배포판 다섯 가지). 제한 셸(rbash)은 `/` 가 든 명령을 막아 지원하지 않는다.
 */
export function shLine(outer, ...args) { return `/bin/sh -c ${shq(`${PATHFIX} ${MARK('begin')} ( ${outer} ); r=$?; ${MARK('fin')} exit $r`)} pwr ${args.map(shq).join(' ')}`.trimEnd(); }

/** 넣은 줄이 남았는가 — 남았으면 비밀번호를 묻지 않은 것이다(남은 줄은 읽어서 버린다). */
const LEFT = 'x=; if IFS= read -r x; then echo; echo "PWR left"; fi; x=;';
/** 지금 표준 입력이 무엇인가(파이프 번호 · 파일 이름). */
const FD0 = '$(readlink /proc/self/fd/0 2>/dev/null)';
/**
 * 승격된 셸 안에서 읽는 것(바꾸지 않는다): 정말 root 인가 · **sudo 가 이 명령의 표준 입력을 기록하는가**(`PWR log=no|yes|unknown`). `$1` 은 sudo 바깥의 표준 입력(`FD0`)이다.
 *  · 안팎이 같은 물건이면 `no` — sudo 를 거치지 않고 바로 이어진 입력은 기록할 수 없다.
 *  · 다르거나 읽지 못했으면 설정을 본다 — 이 계정의 목록(`sudo -l` · `-ll`)이나 sudoers 파일에 입력을 기록하는 말이 있으면 `yes`(끈다는 말 `!log_input` · NOLOG_INPUT 도 있는 것으로 친다).
 *    없다고 해서 곧 `no` 는 아니다: 본 sudo(1.8.23 · 1.9.5p2 · 1.9.15p5 · 1.9.17p2)는 use_pty · log_output 을 켜도 기록할 때만 표준 입력을 갈아 끼운다 — 설정에 없는데 바뀌었으면 다른 것이 끼어든 것으로 본다.
 *    1.8.23 앞의 sudo(이 성질을 확인하지 못했다)이고, 목록이 읽혔고, 다른 회사의 기록 모듈(`/etc/sudo.conf` 의 Plugin)도 없을 때만 `no` 다. 나머지는 `unknown` — 부르는 쪽은 기록하는 것으로 다룬다.
 *    목록은 이 서버 안에서만 본다(길어도 된다).
 */
const ROOT_INFO = `${PATHFIX} f=${FD0}; g=unknown; if [ -n "$f" ] && [ "$f" = "$1" ]; then g=no; else l=$(for o in -l -ll; do sudo -n $o -U "$SUDO_USER" 2>/dev/null </dev/null; done); ` +
  'case "$l" in *"may run the following commands"*) w="log_(std)?in"; if printf "%s\\n" "$l" | grep -qiE "$w" || grep -rqsiE "$w" /etc/sudoers /etc/sudoers.d /usr/etc/sudoers /usr/etc/sudoers.d; then g=yes; elif grep -siE "^[[:space:]]*Plugin" /etc/sudo.conf | grep -qv "sudoers[.]so"; then :; elif sudo -V 2>/dev/null </dev/null | grep -qE "^Sudo version 1[.]([0-7]|8[.]([0-9]|1[0-9]|2[0-2]))([.p].*)?$"; then g=no; fi;; esac; fi; ' +
  'echo; echo "PWR log=$g"; echo "PWR root=$(id -u)"';
/**
 * 값 줄 앞의 확인 — 안쪽 스크립트가 `PWR` 한 줄을 읽은 다음에야 값 줄을 읽는다. 첫 줄이 `PWR` 이 아니면 승격이 묻지 않아 넘어온 승격 값의 줄이다(버리고 다음 줄을 본다).
 *   둘 다 아니면 값을 받지 못한 것이다 — `PWR input` 을 찍고 아무것도 하지 않는다.
 */
const LINE_OK = 'IFS= read -r x; [ "$x" = PWR ] || IFS= read -r x; if [ "$x" = PWR ]; then x=; else echo; echo "PWR input"; exit 9; fi;';

/**
 * 승격이 거부되면 서버가 세는 실패의 수(실측 — EL7 · EL9 · Leap 15). sudo 는 거부되면 다시 묻고 뒤의 두 줄(확인 줄 · 값 줄)까지 답으로 읽어 **셋**, su 는 하나다. 묻지 않는 길은 0.
 *   값 한 줄만 넣는 `trySudo` 가 도중에 끊겨도 셋을 넘지 않는다(묻는 비용 `askCost` 는 따로다).
 */
export const SUDO_FAILS = 3;
export const escFails = (escalation) => (escalation === 'sudo' ? SUDO_FAILS : escalation === 'su' ? 1 : 0);

/** root 권한으로 도는 명령 한 줄과 그 표준 입력(승격 방식마다 — 승격 비밀번호가 첫 줄, 그 뒤가 확인 줄(`LINE_OK`)과 명령의 입력). 모르는 방식이면 null.
 *  su 는 환경 변수를 비우고 부른다(`env -i`) — root 셸이 로그인 계정이 심어 둔 BASH_ENV · PERL5OPT 를 물려받지 않게. */
function asRoot(escalation, script, value, { loginPw = '', rootPw = '' } = {}) {
  const inner = `${LINE_OK} ${script}`; const line = `PWR\n${value}`;
  if (escalation === 'root') return { cmd: shLine('/bin/sh -c "$1"', inner), stdin: line };
  if (escalation === 'sudo-nopasswd') return { cmd: shLine('sudo -n /bin/sh -c "$1"', inner), stdin: line };
  if (escalation === 'sudo') return { cmd: shLine('sudo -S -k -p "" /bin/sh -c "$1"', inner), stdin: `${oneLine(loginPw)}\n${line}` };
  if (escalation === 'su') return { cmd: shLine('env -i "PATH=$PATH" LC_ALL=C su root -c "$1"', `/bin/sh -c '${inner}'`), stdin: `${oneLine(rootPw)}\n${line}` };
  return null;
}

/* ── 점검(읽기 전용) ────────────────────────────────────────────────────── */

/**
 * sudo 가 **누구의** 비밀번호를 묻는가(한 줄 셸 조각). 비밀번호를 보내지 않는다: 표준 입력을 열어 둔 채 프롬프트 한 줄만 읽고 그 sudo 를 죽인다 — 답을 넣지 않은 물음은 실패로 세지 않는다
 *   (배포판 다섯 가지에서 pam_faillock 실패 수 0 으로 확인). 프롬프트가 나오는 즉시 끝난다(최대 2초). 서술자를 접속에 물리지 않는다(뒤에 남은 프로세스가 채널을 붙잡지 않게).
 * 왜: SUSE 의 기본 sudoers 는 `targetpw` 다 — 로그인 계정의 값을 넣으면 **root 의 실패**로 쌓여, 점검을 되풀이한 서버의 root 가 잠겼다.
 * **묻기만 해도 실패가 하나 쌓이는 서버**가 있다(`PWR cost=1`): `pam_tally`(EL7 · 옛 SUSE)는 인증을 시작할 때 하나 올리고, `timeout` 이 없으면 답 없이 끝난 물음이 실패로 남는다.
 *   점검에서는 그런 서버에 묻지 않는다(모름) — 엔진이 그 서버의 root 시도 상한 안에서만 `trySudo` 로 한 번 묻는다.
 * 물음이 나오기 전의 글은 `PWR say=` 로 싣고(잠김 · 만료 · 권한 없음을 가린다), 묻지 않고 열리면 `PWR open` 이다. `$K` 는 부르는 쪽이 정하는 시한이다.
 */
const ASK_COST = 'c=0; if grep -qs pam_tally /etc/pam.d/sudo /etc/pam.d/system-auth /etc/pam.d/common-auth; then c=1; fi; command -v timeout >/dev/null 2>&1 || c=1; echo "PWR cost=$c";';
const askSudo = (sec) => `p=$(printf "PWR ask=%%p;\\n;"); ( ( sleep ${sec + 1} 2>/dev/null & ) | $K sudo -S -k -p "$p" /bin/sh -c "echo PWR open" 2>&1 & ) 2>/dev/null | ` +
  'sed -n "/PWR ask=/{s/.*PWR ask=/PWR ask=/;p;q;};/have a tty/{s/.*/PWR ask=-;/;p;q;};/^PWR open/{p;q;};s/^/PWR say=/p"';
/**
 * 이 명령을 도는 계정이 su 를 쓸 수 있는가(한 줄 셸 스크립트 · 시도하지 않고 본다 — `PWR su=ok|no|no-root`): 실행 권한(4750) · `pam_wheel`(필수 줄인데 이 계정이 그 그룹이 아님).
 *   둘 다 흔한 보안 점검 조치다 — 막힌 서버에 su 를 넣으면 맞는 값도 거부되고 그 계정의 실패만 쌓인다. `root_only` 는 root 로 가는 su 만 막는다.
 *   root 세션에서는 권한을 내린 계정(nobody)으로 돌려 그 계정의 눈으로 본다(`trySuDropped` 가 쓰는 계정).
 */
const SU_STATE = `${PATHFIX} ` + 'S=no; for x in $(command -v su 2>/dev/null) /usr/bin/su /bin/su; do [ -x "$x" ] && S=ok; done; ' +
  'if [ "$S" = ok ]; then f=; for d in /etc/pam.d /usr/etc/pam.d /usr/lib/pam.d; do [ -z "$f" ] && [ -r "$d/su" ] && f=$d/su; done; ' +
  'if [ -n "$f" ]; then for x in $(awk "(\\$1==\\"auth\\" || \\$1==\\"-auth\\") && (\\$2==\\"required\\" || \\$2==\\"requisite\\") && \\$3 ~ /pam_wheel/ {t=0; g=\\"-\\"; r=0; for(i=4;i<=NF;i++){if(\\$i==\\"trust\\" || \\$i==\\"deny\\")t=1; if(\\$i==\\"root_only\\")r=1; if(\\$i ~ /^group=/)g=substr(\\$i,7)} if(t==0) print g \\":\\" r}" "$f" 2>/dev/null); do ' +
  'g=${x%:*}; if [ "$g" = - ]; then g=wheel; getent group wheel >/dev/null 2>&1 || g=$(getent group 0 | cut -d: -f1); fi; ' +
  'case " $(id -nG "$(id -un)" 2>/dev/null) " in *" $g "*) ;; *) if [ "${x##*:}" = 1 ]; then [ "$S" = ok ] && S=no-root; else S=no; fi;; esac; done; fi; fi; echo "PWR su=$S"';

/** 읽기 전용 점검 스크립트(순수) — `$1` 은 승격된 셸에서 읽을 것(`ROOT_INFO`), `$2` 는 su 를 쓸 수 있는지 보는 스크립트(`SU_STATE`)다. 한 줄이고 작은따옴표 · 느낌표가 없다. */
export function probeScript(accounts = [], passwd = '/etc/passwd') {
  const file = fileOf(passwd);
  const list = accounts.filter((a) => ACCOUNT_RE.test(String(a))).join(' ');
  return [
    `${PATHFIX} echo`,
    'u=$(id -u 2>/dev/null); echo "PWR uid=$u"; echo "PWR user=$(id -un 2>/dev/null)"',
    'if [ "$u" = 0 ]; then echo "PWR esc=root"; if command -v runuser >/dev/null 2>&1; then (cd / && runuser -u nobody -- /bin/sh -c "$2" 2>/dev/null </dev/null); fi; else ' +
      'E=none; if command -v sudo >/dev/null 2>&1; then ' +
        // 변경과 같은 꼴의 표준 입력(파이프)으로 연다 — 입력을 기록하는지는 그 파이프가 그대로 이어졌는지로 본다(`ROOT_INFO`)
        `o=$(: | { f=${FD0}; sudo -n /bin/sh -c "$1" pwr "$f" 2>/dev/null; }); case "$o" in *"PWR root=0"*) E=sudo-nopasswd; printf "%s\\n" "$o";; esac; ` +
        `${ASK_COST} if [ "$E$c" = none0 ]; then K="timeout -s KILL 2"; ${askSudo(2)}; fi; ` +
      'else echo "PWR ask=-;"; fi; echo "PWR esc=$E"; /bin/sh -c "$2" </dev/null; fi',
    ...(list ? [
      `for a in ${list}; do ` +
        'if getent -s files passwd "$a" >/dev/null 2>&1; then echo "PWR acct=$a local"; ' +
        'elif getent passwd "$a" >/dev/null 2>&1; then echo "PWR acct=$a directory"; ' +
        'elif command -v getent >/dev/null 2>&1; then echo "PWR acct=$a missing"; ' +
        'else echo "PWR acct=$a unknown"; fi; ' +
        // 그 계정을 쓰는 곳(읽을 수 있는 만큼 — 전부 찾는다고 보장하지 않는다): systemd 유닛의 User= · 사용자 crontab 유무
        'n=$(grep -rlE "^User=$a[[:space:]]*$" /etc/systemd/system 2>/dev/null | wc -l | tr -d " "); ' +
        'if [ -e "/var/spool/cron/$a" ] || [ -e "/var/spool/cron/crontabs/$a" ]; then c=y; elif [ "$u" = 0 ]; then c=n; else c=u; fi; ' +
        'echo "PWR use=$a svc=${n:-u} cron=$c"; ' +
        // 로그인 셸(v3.94): nologin · false 인 계정은 맞는 값이어도 `su` 로 확인할 수 없다(인증 뒤 셸이 곧바로 끝난다).
        //   로컬 파일 계정만 본다(읽기만). 앞에 S 를 붙여 '칸이 빔(= /bin/sh)' 과 '못 읽음' 을 가른다.
        `s=$(awk -F: -v a="$a" "\\$1==a{print \\"S\\" \\$7; f=1; exit} END{if(f==0) print \\"?\\"}" ${file} 2>/dev/null); ` +
        'case "$s" in S*/nologin|S*/false) k=nologin;; S*) k=login;; *) k=unknown;; esac; echo "PWR shell=$a $k"; done',
    ] : []),
    'echo "PWR end"',
  ].join('; ');
}

/** 비밀번호가 만료됐다는 말(su · sudo — 우리 표지 사이의 글에서만 본다). */
const EXPIRED = /password (has )?expired|password change required|required to change your (LDAP )?password|no longer valid; new one required|account or password is expired/i;
/** 만료된 계정에 명령 대신 하는 **sshd 자신의** 말(우리 표지가 없을 때만 본다) — 로그인 셸의 안내 글과 섞이지 않게 글자를 그대로 적는다. */
const SSHD_EXPIRED = /WARNING: Your password has expired|Password change required but no TTY available|You are required to change your password immediately/i;

/** 점검 출력 → 값(순수). 끝 표지가 없으면 잘린 출력으로 보고 null(못 읽음). */
export function parseProbe(stdout) {
  const s = tail(stdout);
  if (!/^PWR end$/m.test(s)) return null;
  const uid = /^PWR uid=(\d{1,10})$/m.exec(s)?.[1];
  const esc = /^PWR esc=(root|sudo-nopasswd|none)$/m.exec(s)?.[1] || null;
  const user = /^PWR user=([A-Za-z0-9._-]{1,32})$/m.exec(s)?.[1] || '';
  const accounts = {};
  for (const m of s.matchAll(/^PWR acct=([A-Za-z0-9._-]{1,32}) (local|directory|missing|unknown)$/gm)) accounts[m[1]] = m[2];
  const uses = {};
  for (const m of s.matchAll(/^PWR use=([A-Za-z0-9._-]{1,32}) svc=(\d{1,4}|u) cron=(y|n|u)$/gm)) uses[m[1]] = { services: m[2] === 'u' ? null : Number(m[2]), cron: m[3] === 'y' ? true : m[3] === 'n' ? false : null };
  const shells = {};
  for (const m of s.matchAll(/^PWR shell=([A-Za-z0-9._-]{1,32}) (login|nologin|unknown)$/gm)) shells[m[1]] = m[2];
  return {
    uid: uid == null ? null : Number(uid), user, escalation: esc, accounts, uses, shells,
    sudoAsk: /^PWR ask=([A-Za-z0-9._-]{1,32});$/m.exec(s)?.[1] || null,        // sudo 가 묻는 계정 · '-' = sudo 를 쓸 수 없음(없음 · 터미널 요구) · null = 못 읽음
    sudoLog: esc === 'sudo-nopasswd' ? { yes: true, no: false }[/^PWR log=(\w{2,7})$/m.exec(s)?.[1]] ?? null : null,   // sudo 가 입력(새 비밀번호)을 기록하는가 · null = 모름(기록하는 것으로 다룬다)
    askCost: { 1: true, 0: false }[/^PWR cost=([01])$/m.exec(s)?.[1]] ?? null,   // sudo 가 비밀번호를 **묻기만 해도** 그 계정의 실패가 하나 쌓이는 서버인가 · null = 모름
    su: /^PWR su=(ok|no|no-root)$/m.exec(s)?.[1] || null,                       // su 를 쓸 수 있는가(root 세션이면 권한을 내린 계정의 눈) · no-root = root 로 가는 su 만 막힘 · null = 모름
  };
}

/** 점검 한 번. 읽은 값 · `{ expired: true }`(비밀번호가 만료돼 명령을 받지 않는다) · null(못 읽음). */
export async function probeLinux(sh, accounts = []) {
  const r = await sh.exec(shLine('/bin/sh -c "$1" pwr "$2" "$3"', probeScript(accounts), ROOT_INFO, SU_STATE), T);
  const p = parseProbe(r.stdout);
  if (p) return p;
  return !said(r) && r.code !== 0 && r.code != null && SSHD_EXPIRED.test(`${tail(r.stdout)}\n${tail(r.stderr)}`) ? { expired: true } : null;
}

/* ── 승격 · 비밀번호 확인 ───────────────────────────────────────────────── */

/**
 * 확인의 답 낱말에는 뒤에 `:n` 이 붙을 수 있다 — 서버가 셌을 **인증 실패의 수**다(모르면 붙이지 않는다). `:0` 은 값을 인증에 넣지 않았다는 뜻이다.
 * @returns {[string, number|null]}
 */
export const wordOf = (w) => { const m = /^([a-z-]{2,20})(?::(\d))?$/.exec(String(w)); return m ? [m[1], m[2] == null ? null : Number(m[2])] : ['error', null]; };
const AUTH_FAIL = /authentication failure|incorrect password|sorry, try again|\d incorrect password attempt/i;
/** 물은 뒤의 `su: Permission denied`(pam_faillock) — `trySu` 에서는 가릴 수 없는 답이지만, 방금 그 값으로 열렸던 su 의 변경 명령에서는 값이 더는 맞지 않는다는 뜻이다. */
const SU_DENIED = /passw.{0,40}: su: permission denied/i;
/** 인증을 통과한 뒤에 하는 말 — 거부 문구와 함께 오면 값이 틀렸다는 뜻이 아닐 수 있다(Ubuntu 의 su 는 계정이 만료돼도 ‘Authentication failure’ 로 끝낸다). */
const ACCOUNT_OVER = /account has expired/i;
/** 계정이 잠겼다고 서버가 밝히는 말(pam_faillock · pam_tally · pam_tally2) — 그동안의 거부는 값에 대해 알려 주는 것이 없다. */
const LOCKED = /account (is |temporar(il)?y )?locked (due to|\()|left to unlock\)/i;
/** 비밀번호를 묻는 글 — 프롬프트는 터미널이 없어도 오류 출력에 찍힌다(LC_ALL=C). */
const PROMPT = /passw|passcode|passphrase/i;
const NO_TTY = /must be run from a terminal|must have a tty|standard in must be a tty|a terminal is required/i;
const NOT_SUDOER = /not in the sudoers|not allowed to (run|execute)|may not run sudo/i;

/** `trySudo` 가 물음을 기다리는 시간(초) — 이름 풀이가 막힌 서버의 sudo 는 10초 넘게 걸려 묻는다. 물음이 나오는 즉시 끝난다. 묻고 나서 한 번 더 부르므로 명령의 시한은 그 두 배를 넘긴다. */
const ASK_S = 15;
const SUDO_T = 40_000;
/** 묻고(`askSudo`) → **이 계정의** 비밀번호를 물을 때만 표준 입력의 값을 넣는다(`PWR give`). 묻지 않고 열리는 서버면 그 값을 버리고 연다. `PWR cost=1` = 묻기만 해도 그 계정의 실패가 하나 쌓이는 서버. */
const TRY_SUDO = `${ASK_COST} K="timeout -s KILL ${ASK_S}"; command -v timeout >/dev/null 2>&1 || K=; ` +
  `a=$(${askSudo(ASK_S)}); printf "%s\\n" "$a"; case "$a" in *"PWR ask=$(id -un);"*) ;; *"PWR open"*) IFS= read -r x; x=;; *) exit 9;; esac; ` +
  `echo "PWR give"; sudo -S -k -p "" /bin/sh -c "$1" pwr "${FD0}"`;
/**
 * 로그인 계정의 비밀번호로 sudo 가 되는가 — **변경과 같은 꼴**(root 의 /bin/sh)로 묻는다. 누구의 비밀번호를 묻는지 확인되기 전에는 값을 넣지 않는다.
 * @returns {Promise<string>} (`wordOf` 로 읽는다)
 *   ok = 된다(이 계정의 값이거나 묻지 않는다) · logged = 되지만 sudo 가 입력을 기록하거나 기록하지 않는다고 확인하지 못했다(새 값을 넘기면 안 된다) · not-allowed = 이 길로는 root 셸을 열 수 없다 ·
 *   other = **다른 계정의** 비밀번호를 묻는다(targetpw — 값을 넣지 않았다) · unknown = 누구의 것을 묻는지 알 수 없다(값을 넣지 않았다) · reject · expired · error = 답을 가리지 못함 ·
 *   lockout = 계정이 잠겼다고 한다(`:n` 이 붙으면 값을 넣기 전이다) · cut = 답이 오지 않음(끊김) · unsent = 명령이 나가지 않음
 *   other · unknown · lockout 의 `:n` 은 **물은 계정**(이 계정이 아닐 수 있다)에 쌓인 실패다.
 */
export async function trySudo(sh, loginPw) {
  const r = await send(sh, shLine(TRY_SUDO, ROOT_INFO), SUDO_T, { stdin: `${oneLine(loginPw)}\n` });
  if (!r) return 'unsent';
  const s = said(r); const out = s ? s.out : '';
  const root = /^PWR root=(\d{1,10})$/m.exec(out)?.[1];
  if (root === '0') return /^PWR log=no$/m.test(out) ? 'ok' : 'logged';
  if (root != null) return 'not-allowed';                                   // 다른 계정으로 바꿔 준다(runas_default) — root 가 아니다
  if (r.code == null || r.timedOut) return 'cut';
  if (!s) return 'error';
  const all = `${out}\n${s.err}`; const given = /^PWR give$/m.test(out); const cost = /^PWR cost=1$/m.test(out) ? 1 : 0;
  const asked = /^PWR ask=(.{1,64});$/m.exec(out)?.[1];
  if (asked === '-' || NOT_SUDOER.test(all) || NO_TTY.test(all) || r.code === 126 || r.code === 127) return 'not-allowed';
  if (!given && asked) return `other:${cost}`;
  if (LOCKED.test(all)) return given ? 'lockout' : `lockout:${cost}`;
  if (given && AUTH_FAIL.test(all)) return `reject:${2 + cost}`;            // `sudo -S` 는 거부되면 한 번 더 묻고, 입력이 끝나 그것도 실패로 센다(실측)
  if (EXPIRED.test(all)) return 'expired';
  return given ? 'error' : `unknown:${cost}`;
}

/**
 * su 의 답 읽기(순수) — `PWR su=` 는 그 계정의 셸이 실제로 열렸다는 표지, `PWR left` 는 넣은 줄이 남았다(= 비밀번호를 묻지 않았다)는 표지다.
 * 만료는 **인증 물음 다음에** 온 것만 값이 맞다는 뜻이다: 묻지 않고 통과한 뒤의 만료는 넣은 줄이 ‘Current password:’ 에 먹힌다(배포판 다섯 가지에서 확인 — 줄은 남지 않는데 값은 확인되지 않았다).
 */
function suAnswer(r) {
  const s = said(r); const out = s ? s.out : ''; const err = s ? s.err : '';   // 표지가 없으면(우리 명령이 돌았는지 모른다) 볼 글이 없다 — 끝에서 'error' 다
  const kept = /^PWR left$/m.test(out);
  const over = EXPIRED.exec(err)?.index ?? -1;
  const asked = !kept && PROMPT.test(over < 0 ? err : err.slice(0, over));
  if (/^PWR su=\d{1,10}$/m.test(out)) return kept ? 'pw-unasked' : asked ? 'ok' : 'error';
  if (r.code == null || r.timedOut) return 'cut';
  const all = `${out}\n${err}`;
  if (LOCKED.test(all)) return kept ? 'lockout:0' : 'lockout';
  if (over >= 0 && !asked) return 'expired:0';
  if (kept) return 'not-allowed';                                           // 묻지도 않고 거절했거나 su 를 실행하지 못했다
  if (/account is currently not available/i.test(all)) return asked ? 'noshell' : 'error';   // 인증은 통과했고 로그인 셸이 막혀 있다(nologin)
  if (AUTH_FAIL.test(all)) return over >= 0 || ACCOUNT_OVER.test(all) ? 'error' : 'reject';
  return over >= 0 ? 'expired' : 'error';
}
/** 그 계정의 셸이 열렸음을 알리는 명령(바꾸지 않는다). */
const SU_MARK = '/bin/sh -c \'echo; echo "PWR su=$(id -u)"\'';
/** su 를 부르고, 끝난 뒤 넣은 줄이 남았는지 본다(셸이 열렸든 열리지 않았든). */
const suBy = (drop = '') => `env -i "PATH=$PATH" LC_ALL=C ${drop}su "$1" -c "$2"; r=$?; ${LEFT} exit $r`;

/**
 * 그 계정의 비밀번호로 su 가 되는가(바꾸지 않는다). ⚠ 세션이 root 면 su 는 비밀번호를 묻지 않는다 — 그때는 'pw-unasked' 이고 값의 확인이 아니다(`trySuDropped` · 해시 대조를 쓸 것).
 * @returns {Promise<string>} (`wordOf` 로 읽는다)
 *   ok = 물었고 통과 · pw-unasked = 묻지 않고 통과(빈 비밀번호 + nullok · pam_wheel trust · uid 0 — 맞은 값 · 시도 기록 · 이전 값 · 검증됨 · 승격에 쓰지 않는다) · noshell = 통과했지만 로그인할 수 없는 셸 · expired = 값은 맞지만 만료(expired:0 = 묻지 않아 값은 모른다) · reject ·
 *   lockout = 계정이 잠겼다고 한다(값에 대해 알려 준 것이 없다 · lockout:0 = 묻기 전에 거절) · not-allowed = 묻지도 않고 거절 · error = 답을 가리지 못함(값은 들어갔다) · cut = 답이 오지 않음 · unsent = 명령이 나가지 않음
 */
export async function trySu(sh, account, password) {
  const r = await send(sh, shLine(suBy(), name(account), SU_MARK), T, { stdin: `${oneLine(password)}\n` });
  return r ? suAnswer(r) : 'unsent';
}
/**
 * root 세션에서 다른 계정의 비밀번호를 확인한다 — root 의 su 는 비밀번호를 묻지 않으므로 권한 없는 계정(nobody)으로 내려가서 su 한다. 답은 `trySu` 와 같다.
 * (`pam_wheel` 로 su 를 막은 서버에서는 쓸 수 없다 — nobody 는 그 그룹이 아니다. 해시 대조가 먼저이고, 막혔는지는 점검의 `su` 칸이 알려 준다.)
 */
export async function trySuDropped(sh, account, password) {
  const r = await send(sh, shLine(suBy('runuser -u nobody -- '), name(account), SU_MARK), T, { stdin: `${oneLine(password)}\n` });
  return r ? suAnswer(r) : 'unsent';
}
/** su 의 답 → 로그인 판정 · 값을 인증에 넣었는가(`sent`) — 통로의 답과 같은 꼴이다(엔진의 비용 표가 함께 읽는다). 묻지 않은 통과는 확인이 아니다('pw-unasked' — 값을 보내지 않은 것과 같다). @returns {{login:string, sent:boolean}} */
export function suLogin(w) {
  const [k, n] = wordOf(w); const is = (login, sent) => ({ login, sent });
  if (k === 'unsent') return is('unreachable', false);
  if (k === 'lockout') return is('lockout', n !== 0);
  if (k === 'pw-unasked') return is('pw-unasked', false);
  if (n === 0 || k === 'not-allowed') return is('error', false);
  if (k === 'ok' || k === 'noshell' || k === 'expired') return is('ok', true);
  if (k === 'reject') return is('reject', true);
  return is(k === 'cut' || k === 'timeout' ? 'timeout' : 'error', true);
}

/* ── 변경 ───────────────────────────────────────────────────────────────── */

/** shadow 둘째 칸 읽기(셸 조각 — 큰따옴표 안에서도 그대로). */
const shadowField = (account, shadow) => `awk -F: -v a=${name(account)} "\\$1==a{print \\$2}" ${fileOf(shadow)} 2>/dev/null`;
/**
 * root 권한으로 도는 변경 명령(순수 · 한 줄 · 작은따옴표와 느낌표 없음). 새 값은 표준 입력 한 줄(`계정:값`)이다.
 *  · **잠긴 계정은 바꾸지 않는다**(v3.93 재현 — chpasswd 는 해시 칸을 통째로 바꿔 잠금 표시 `!` · `*` 까지 지운다: root 를 잠가 둔 서버에 쓸 수 있는 root 비밀번호가 생겼다).
 *    잠겼으면 `PWR locked` 를 찍고 끝낸다(새 값은 읽지 않는다). shadow 를 못 읽으면(칸이 빔) 예전처럼 바꾼다.
 *  · 표지(v3.141): chpasswd 를 부르기 직전 `PWR go` · 끝나면(EXIT) `PWR rc=<끝 코드>` 와 `PWR hash=changed|same|unknown`(이 명령이 shadow 칸을 바꿨는가 — 해시 자체는 내보내지 않는다).
 *    판정(`changeAnswer`)은 이 셋만 본다. 마지막 명령은 chpasswd 이고 끝 코드도 그대로다.
 *  · 서버 쪽 시한(`timeout`)이 있으면 그 안에서만 돈다 — 우리가 포기한 뒤에 바뀌지 않게.
 *  · `PWR go` 는 오류 출력에도 찍는다 — 정책 거절은 그 뒤의 글(chpasswd 가 한 말)로만 가린다(root 셸의 시작 파일이 찍은 글이 아니라).
 * @param {string} account ACCOUNT_RE 를 지난 이름 · @param {string} [shadow] 시험용 경로
 */
export function rootChangeSh(account, shadow = '/etc/shadow') {
  const g = shadowField(account, shadow);
  return `${PATHFIX} echo; x=$(printf "\\041"); h=$(${g}); case "$h" in "$x"*|"*"*) echo "PWR locked"; exit 3;; esac; ` +
    `t(){ r=$?; n=$(${g}); echo "PWR rc=$r"; if [ -z "$n" ]; then echo "PWR hash=unknown"; elif [ "$n" = "$h" ]; then echo "PWR hash=same"; else echo "PWR hash=changed"; fi; }; trap t EXIT; ` +
    `${PICK_LIMIT} echo "PWR go"; echo "PWR go" >&2; $L chpasswd`;
}

const POLICY = /BAD PASSWORD|password (is|has|fails|does not)|too (short|simple|similar)|dictionary|palindrome|reuse|history/i;
/** 비밀번호 파일을 쓸 수 없었다(잠금 · 읽기 전용 · 공간 부족 · 인증 토큰 갱신 실패) — 정책 거절이 아니다. */
const NOT_POLICY = /lock (file )?\S+ already used|cannot (lock|open)|lock busy|read-only file system|no space left/i;
/**
 * 변경 명령의 답 판정(순수) — 표지로만. 끝 코드 0 이라도 표지가 없으면 바뀌었다고 하지 않고(재현 D11: 시작 파일이 셸을 갈아치운 서버는 아무 일도 하지 않고 0 으로 끝난다),
 * 끝 코드가 실패라도 해시가 바뀌었으면 미변경이라고 하지 않는다(재현 D7). 까닭을 가리는 글은 우리 표지 사이의 것만 본다(`said` · 반증 A-13).
 *  · **미변경은 표지가 말해 줄 때만**이다(반증 XD-4): 우리 표지가 하나도 없으면 출력을 읽지 못한 것이고(게스트의 출력 파일 등), 승격에서 끝났는지 바꾼 뒤인지 알 수 없다 → 결과 모름.
 *  · `up` = 승격을 지났는가: true 면 결과를 모를 뿐 승격에 넣은 값은 통했다 · false 면 까닭을 모른 채 승격에서 끝났다(거부였을 수 있다). 엔진이 승격 값의 시도를 셀 때 본다.
 * @returns {{ok:true, hashChanged?:true}|{ok:false, code:string, up?:false}|{ok:false, unknown:true, up?:true}}
 */
export function changeAnswer(r, escalation = 'root') {
  const s = body(r?.stdout);
  if (/^PWR locked$/m.test(s)) return { ok: false, code: 'account-locked' };
  if (/^PWR input$/m.test(s) || r?.outputBlocked === true) return { ok: false, code: 'change-error' };   // 아무것도 하지 않았다 — 값 줄을 받지 못했다(`LINE_OK`) · 게스트의 출력 자리가 막혀 스크립트가 돌지 않았다
  const go = /^PWR go$/m.test(s); const rc = /^PWR rc=(\d{1,3})$/m.exec(s)?.[1]; const hash = /^PWR hash=(changed|same|unknown)$/m.exec(s)?.[1] || null;
  if (go && rc === '0') return hash === 'changed' ? { ok: true, hashChanged: true } : hash === 'same' ? { ok: false, code: 'change-error' } : { ok: true };
  const unsure = { ok: false, unknown: true, ...(go ? { up: true } : {}) };
  // 끝 코드를 못 받았다(시한 · 세션 끊김 · 게스트 진행 확인 끊김) — chpasswd 가 돌았을 수 있다. 끝 표지가 '그대로' 를 확인해 준 경우만 미변경이다(반증 D2).
  if (r?.code == null || r.timedOut || r.flipped) return rc != null && hash === 'same' ? { ok: false, code: 'change-error' } : unsure;
  if (!go && (r.code === 0 || hash === 'changed' || !said(r))) return unsure;      // 명령이 돌았는지 알 수 없다
  const late = rc === '124' || rc === '137';                                       // 서버 쪽 시한(`PICK_LIMIT`)이 끊었다
  if (go && hash !== 'same' && (hash === 'changed' || rc == null || late)) return unsure;   // 실패라는데 바뀌었거나, 도중에 끊겨 모른다
  if (go && late) return { ok: false, code: 'timeout' };                           // 끊겼고 해시는 그대로다 — 바꾸지 않았다(반증 A-16)
  if (go) {
    const say = `${after(r.stdout, 'go') ?? ''}\n${after(r.stderr, 'go') ?? ''}`;   // chpasswd 가 한 말만
    if (EXPIRED.test(say)) return { ok: false, code: 'password-expired' };         // root 의 비밀번호가 만료된 서버 — SUSE 의 chpasswd 는 누구의 것이든 스스로 거절한다
    return { ok: false, code: !NOT_POLICY.test(say) && (POLICY.test(say) || /password has been already used/i.test(say)) ? 'policy-reject' : 'change-error' };
  }
  // 승격에서 끝났다 — chpasswd 는 불리지 않았다
  const w = said(r); const asks = escFails(escalation) > 0; const all = asks ? `${w.out}\n${w.err}` : '';
  const code = LOCKED.test(all) ? 'lockout' : EXPIRED.test(all) ? 'password-expired' : AUTH_FAIL.test(all) || (escalation === 'su' && SU_DENIED.test(all)) ? 'auth-reject' : 'change-error';
  return { ok: false, code, ...(asks && code === 'change-error' ? { up: false } : {}) };
}

/**
 * 계정 하나의 비밀번호를 바꾼다.
 * @param {{escalation:'root'|'sudo-nopasswd'|'sudo'|'su', loginPw?:string, rootPw?:string, account:string, newValue:string}} p
 * @returns {Promise<{ok:true, hashChanged?:true}|{ok:false, code:'policy-reject'|'auth-reject'|'change-error'|'account-locked'|'password-expired'|'lockout'|'timeout', up?:false}|{ok:false, unknown:true, up?:true}>}
 */
export async function changeLinux(sh, { escalation, loginPw = '', rootPw = '', account, newValue }) {
  const line = `${name(account)}:${oneLine(newValue)}\n`;
  const c = asRoot(escalation, rootChangeSh(account), line, { loginPw, rootPw });
  if (!c) return { ok: false, code: 'change-error' };
  return changeAnswer(await sh.exec(c.cmd, CHANGE_T, { stdin: c.stdin }), escalation);
}

/* ── 해시 대조 ──────────────────────────────────────────────────────────── */

/**
 * 새 값의 해시가 shadow 와 같은지 본다(그 서버의 crypt — shadow 가 쓰는 방식 그대로). 값은 **표준 입력 한 줄**, 인자는 계정 이름 · 파일 경로뿐이다
 * (해시도 명령줄 · 환경 변수에 싣지 않는다 — 스크립트가 파일을 직접 읽는다). 아무것도 바꾸지 않는다.
 * 출력: PWR hash=match | differ | unknown. 잠긴 칸(! · *) · 빈 칸 · crypt 가 모르는 방식은 unknown(틀렸다고 하지 않는다).
 * 도구는 perl → python3 → platform-python → python 순서(EL8 · EL9 최소 설치에는 perl 이 없다). ⚠ 파이썬은 `-I`(python2 는 -E -s) 로, `/` 에서 부른다 —
 *   그러지 않으면 root 가 로그인 계정의 홈에 심어 둔 crypt.py 를 실행한다(그 스크립트가 새 비밀번호를 읽는다).
 */
const HASH_PL = 'my ($a, $f) = @ARGV; my $p = <STDIN>; my $o = q(unknown); my $bad = chr(33); ' +
  'if (defined $p) { chomp $p; if (length($p) && open(my $h, q(<), $f)) { while (my $l = <$h>) { chomp $l; my @c = split(/:/, $l, 3); ' +
  'next unless defined $c[0] && $c[0] eq $a; my $s = $c[1]; last unless defined $s && length($s) >= 13 && index($s, $bad) && index($s, q(*)); ' +
  'my $x = crypt($p, $s); last unless defined $x && length($x) >= 13 && index($x, q(*)); $o = ($x eq $s) ? q(match) : q(differ); last; } } } ' +
  'print qq(PWR hash=$o), chr(10);';
const HASH_PY = 'import sys,warnings; warnings.simplefilter("ignore"); import crypt; a,f=sys.argv[1],sys.argv[2]; p=sys.stdin.readline()[:-1]; ' +
  's=([l.split(":")[1] for l in open(f) if l.split(":",1)[0]==a]+[""])[0]; g=len(p)>0 and len(s)>12 and s[0] not in chr(33)+"*"; ' +
  'x=crypt.crypt(p,s) if g else None; x=x if x and len(x)>12 and x[0] not in "*" else None; print("PWR hash="+("unknown" if x is None else "match" if x==s else "differ"))';
/** sh 의 큰따옴표 안에 넣을 글 — 역빗금은 쓰지 않는다(겹치면 fish 가 다르게 읽는다). */
const dq = (code) => { if (/['\\]/.test(code)) throw new Error('작은따옴표 · 역빗금을 쓸 수 없습니다'); return code.replace(/["$`]/g, '\\$&'); };
export function hashCheckSh(account, shadow = '/etc/shadow') {
  const args = `${name(account)} ${fileOf(shadow)}`;
  return `${PATHFIX} cd /; echo; if command -v perl >/dev/null 2>&1; then perl -e "${dq(HASH_PL)}" ${args}; exit; fi; ` +
    `for y in python3 /usr/libexec/platform-python; do if command -v "$y" >/dev/null 2>&1; then "$y" -I -c "${dq(HASH_PY)}" ${args} 2>/dev/null || echo "PWR hash=unknown"; exit; fi; done; ` +
    `if command -v python >/dev/null 2>&1; then python -E -s -c "${dq(HASH_PY)}" ${args} 2>/dev/null || echo "PWR hash=unknown"; exit; fi; echo "PWR hash=unknown"`;
}

/**
 * 값 확인 — root 권한으로 shadow 해시와 대조한다. **로그인 계정이 아닌 계정의 확인은 이것이 먼저다**(v3.141): su 는 막아 둔 서버가 많고(wheel 전용 · 4750), 막히지 않아도
 *   묻지 않고 통과시키거나(pam_wheel trust) 실패 횟수를 쌓는다. 로그인할 수 없는 계정(nologin)은 su 로는 아예 확인할 수 없다.
 * @returns {Promise<string>} (`wordOf` 로 읽는다) ok = 해시가 같다 · reject = 다르다 · unknown = 판정 못 함. `unknown:n` = 승격에서 끝났다(거부였거나 답을 모른다) — 승격에 넣은 값이 실패 n 개를 남겼을 수 있다
 */
export async function verifyHash(sh, { escalation, loginPw = '', rootPw = '', account, value }, shadow = '/etc/shadow') {
  const c = asRoot(escalation, hashCheckSh(account, shadow), `${oneLine(value)}\n`, { loginPw, rootPw });
  const r = c && await send(sh, c.cmd, T, { stdin: c.stdin });
  if (!r) return 'unknown';                                                         // 명령이 나가지 않았다
  const s = body(r.stdout); const m = /^PWR hash=(match|differ|unknown)$/m.exec(s)?.[1];
  if (m === 'match') return 'ok';
  if (m === 'differ') return 'reject';
  const n = m || /^PWR input$/m.test(s) ? 0 : escFails(escalation);                 // 안쪽 명령이 낸 표지가 있으면 승격은 지났다
  return n ? `unknown:${n}` : 'unknown';
}

/**
 * pwrotate/linux.js — Linux 서버 한 대에서 쓰는 명령(읽기 · 승격 확인 · 변경 · 검증).
 *
 * `sh` 는 `proxy/sshExec.js withSsh` 가 주는 것과 같은 모양이다: `sh.exec(cmd, timeoutMs, { stdin }) → { code, stdout, stderr }`.
 * (게스트 작업 통로는 같은 명령을 스크립트로 올려 실행한다 — chGuest.js.)
 *
 * 되돌리면 안 되는 규칙
 *  · **비밀번호는 명령줄에 넣지 않는다** — 전부 표준 입력으로 넘긴다(`chpasswd` · `sudo -S` · `su`). 프로세스 목록 · 셸 이력 · 원격 파일에 남지 않는다.
 *  · 계정 이름은 `ACCOUNT_RE` 를 지난 값만 명령에 넣고, 그래도 작은따옴표로 감싼다.
 *  · 점검(`probeLinux`)은 **바꾸지 않는 명령만** 보낸다(`id` · `sudo -n true` · `getent`).
 *  · 명령의 출력(stdout · stderr)을 그대로 돌려주지 않는다 — 분류 코드만 돌려준다(오류 문구에 입력이 되비칠 수 있다).
 *  · 이 컨테이너(Ubuntu 24.04)에서 실제 계정으로 확인한 것: `su` 는 터미널 없이 표준 입력에서 비밀번호를 읽고 남은 입력을 명령에 넘긴다.
 *    다른 배포판은 확인하지 못했다 — `su` 가 터미널을 요구하면 'error' 로 분류돼 승격 불가로 남는다(잠금은 만들지 않는다).
 *  · **su 의 끝 코드는 값의 근거가 아니다**(19회차 PN-M1) — su 가 비밀번호를 실제로 읽었는지(`trySu` 의 `PWR su=read`)를 함께 본다. 묻지 않은 su 는 'pw-unasked'.
 */
export const ACCOUNT_RE = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const PATHFIX = 'PATH=/usr/sbin:/sbin:/usr/bin:/bin:$PATH; export PATH; LC_ALL=C; export LC_ALL;';
const T = 20_000;

/** 스크립트에 넣는 파일 경로(코드가 정한 값 · 시험이 임시 파일을 넘긴다) — 셸 특수 문자가 없다. */
const FILE_RE = /^[A-Za-z0-9_./-]{1,200}$/;
const q = (a) => { if (!ACCOUNT_RE.test(String(a))) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' }); return `'${a}'`; };
// 20회차(반증 R20-L2 — 실제 su 로 재현): NUL 도 거른다 — NUL 하나짜리 값은 C 문자열로 빈 값이 되어 묻지 않는 su(빈 비밀번호 + nullok)가 '읽음' 표지로 'ok' 가 됐다
const oneLine = (v) => { const s = String(v ?? ''); if (/[\r\n\0]/.test(s) || s === '') throw Object.assign(new Error('값에 줄바꿈 · NUL 이 있거나 비어 있습니다'), { code: 'PW_BAD_VALUE' }); return s; };
const text = (r) => `${r?.stdout || ''}\n${r?.stderr || ''}`.slice(0, 4000);

/** 읽기 전용 점검 스크립트(순수). */
export function probeScript(accounts = [], passwd = '/etc/passwd') {
  if (!FILE_RE.test(String(passwd))) throw Object.assign(new Error('파일 경로 형식 오류'), { code: 'PW_BAD_ACCOUNT' });
  const list = accounts.filter((a) => ACCOUNT_RE.test(String(a))).map((a) => `'${a}'`).join(' ');
  return [
    PATHFIX,
    'echo "PWR uid=$(id -u)"',
    'echo "PWR user=$(id -un)"',
    'if [ "$(id -u)" = 0 ]; then echo "PWR esc=root"; elif sudo -n true >/dev/null 2>&1; then echo "PWR esc=sudo-nopasswd"; else echo "PWR esc=none"; fi',
    `for a in ${list || "''"}; do`,
    '  [ -n "$a" ] || continue',
    '  if getent -s files passwd "$a" >/dev/null 2>&1; then echo "PWR acct=$a local"',
    '  elif getent passwd "$a" >/dev/null 2>&1; then echo "PWR acct=$a directory"',
    '  elif command -v getent >/dev/null 2>&1; then echo "PWR acct=$a missing"',
    '  else echo "PWR acct=$a unknown"; fi',
    // 그 계정을 쓰는 곳(읽을 수 있는 만큼 — 전부 찾는다고 보장하지 않는다): systemd 유닛의 User= · 사용자 crontab 유무
    '  n=$(grep -rlE "^User=$a[[:space:]]*$" /etc/systemd/system 2>/dev/null | wc -l | tr -d " ")',
    '  if [ -e "/var/spool/cron/$a" ] || [ -e "/var/spool/cron/crontabs/$a" ]; then c=y; elif [ "$(id -u)" = 0 ]; then c=n; else c=u; fi',
    '  echo "PWR use=$a svc=${n:-u} cron=$c"',
    // 로그인 셸(v3.94): nologin · false 인 계정은 맞는 값이어도 `su` 로 확인할 수 없다(인증 뒤 셸이 곧바로 끝난다) — 검증이 다른 길(해시 대조)을 고르는 근거.
    //   로컬 파일 계정만 본다(읽기만). 앞에 S 를 붙여 '칸이 빔(= /bin/sh)' 과 '못 읽음' 을 가른다.
    `  s=$(awk -F: -v a="$a" '$1==a{print "S" $7; f=1; exit} END{if(!f) print "?"}' ${passwd} 2>/dev/null)`,
    '  case "$s" in S*/nologin|S*/false) k=nologin;; S*) k=login;; *) k=unknown;; esac',
    '  echo "PWR shell=$a $k"',
    'done',
    'echo "PWR end"',
  ].join('\n');
}

/** 점검 출력 → 값(순수). 끝 표지가 없으면 잘린 출력으로 보고 null(못 읽음). */
export function parseProbe(stdout) {
  const s = String(stdout || '').slice(0, 20_000);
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
  return { uid: uid == null ? null : Number(uid), user, escalation: esc, accounts, uses, shells };
}

export async function probeLinux(sh, accounts = []) {
  const r = await sh.exec(probeScript(accounts), T);
  return parseProbe(r.stdout);
}

const AUTH_FAIL = /authentication failure|incorrect password|sorry, try again|\d incorrect password attempt|인증 실패/i;

/** 로그인 계정의 비밀번호로 sudo 가 되는가. 'ok' | 'reject' | 'not-allowed' | 'error' */
export async function trySudo(sh, loginPw) {
  const r = await sh.exec(`${PATHFIX} sudo -S -k -p '' true`, T, { stdin: `${oneLine(loginPw)}\n` });
  if (r.code === 0) return 'ok';
  const out = text(r);
  if (/not in the sudoers|not allowed to (run|execute)|may not run sudo/i.test(out)) return 'not-allowed';
  if (AUTH_FAIL.test(out)) return 'reject';
  return 'error';
}

/*
 * 19회차 반증 PN-M1(재현 — 빈 비밀번호 + nullok 계정은 su 가 비밀번호를 묻지 않고 받아 준다: 이 컨테이너(Ubuntu 24.04 · Linux-PAM 1.5.3)에서 실제 계정으로 확인 ·
 *   root 의 su(pam_rootok)도 같다 · pam_wheel trust 도 그럴 것으로 본다 — 추정): 끝 코드만 보던 판은 **틀린 root 후보가 '맞은 값'**(시도 기록 ok · 원장의 이전 값 ·
 *   되돌리기 값)이 되고, 묻지 않는 su 로 확인한 새 값이 '검증됨' 이었다. SSH 로그인 단계의 none 수락(chSsh 'pw-unasked')과 같은 결함이다.
 * 가르는 법: su 가 끝난 뒤 **같은 셸이 표준 입력을 한 줄 더 읽는다**. su(PAM 대화 — 터미널이 아니면 한 바이트씩 한 줄만 읽는다)가 비밀번호를 읽었으면 남은 입력이 없고(끝),
 *   읽지 않았으면 값 줄이 그대로 남는다 → `PWR su=read | unread` 한 줄만 내보낸다(값은 셸 변수에만 · 출력하지 않는다). 표준 입력은 예전 그대로 값 한 줄이다(표지 줄을 더하지 않는다 —
 *   한꺼번에 읽는 옛 PAM 이면 표지까지 비밀번호로 읽어 맞는 값을 거부로 만든다). 로캘 · 문구에 기대지 않고, su 를 한 번 더 하지 않는다(pam_faillock 셈이 늘지 않는다).
 *   버퍼로 읽는 대화(남은 입력까지 삼킴)는 '끝' 이라 '읽음' 이다 — 실제로 읽었다. 511자를 넘는 값은 이 컨테이너(Linux-PAM 1.5.3)의 실제 su 가 줄 전체를 읽어 '읽음' 이다(20회차 R20-L3 실측 — 511 · 512 · 600자 모두 틀린 값이면 'reject' · 맞는 긴 값은 계정을 만들 수 없어 보지 못함 — 실기).
 * 'pw-unasked' = su 가 묻지 않고 받아 줬다(값의 판정이 아니다 — 맞은 값 · 시도 기록 · 이전 값 · 검증됨에 쓰지 않는다 · classify LOGIN).
 *   묻지 않은 채 실패한 su(터미널 요구 · 묻기 전 거절 — pam_access 등)는 'error' 다: 문구가 '인증 실패' 여도 그 값을 본 적이 없다(예전에는 맞는 값이 '거부' 로 적힐 수 있었다).
 *   표지를 받지 못했으면(시한 · 끊김) 끝 코드가 0 이어도 'error' — 확인하지 못한 것을 '맞음' 이라 하지 않는다.
 */
const SU_READ = 'r=$?; m=; IFS= read -r m; if [ -n "$m" ]; then echo "PWR su=unread"; else echo "PWR su=read"; fi; exit $r';
function suVerdict(r) {
  const mark = /^PWR su=(read|unread)$/m.exec(String(r?.stdout || '').slice(0, 4000))?.[1] || '';
  if (mark === 'unread') return r.code === 0 ? 'pw-unasked' : 'error';
  if (mark !== 'read') return 'error';
  if (r.code === 0) return 'ok';
  if (AUTH_FAIL.test(text(r))) return 'reject';
  return 'error';
}

/** 그 계정의 비밀번호로 su 가 되는가(바꾸지 않는다). 'ok' | 'reject' | 'pw-unasked' | 'error'. ⚠ 세션이 root 면 su 는 비밀번호를 묻지 않으므로 쓰지 말 것(그래도 'pw-unasked' 로 가려진다). */
export async function trySu(sh, account, password) {
  const r = await sh.exec(`${PATHFIX} su ${q(account)} -c true; ${SU_READ}`, T, { stdin: `${oneLine(password)}\n` });
  return suVerdict(r);
}

/**
 * root 세션에서 다른 계정의 비밀번호를 확인한다 — root 의 su 는 비밀번호를 묻지 않으므로 권한 없는 계정(nobody)으로 내려가서 su 한다.
 * (이 컨테이너에서 실제 계정으로 확인: 맞으면 0, 틀리면 'Authentication failure' · 빈 비밀번호 계정은 묻지 않고 0 — 'pw-unasked'.) 'ok' | 'reject' | 'pw-unasked' | 'error'
 */
export async function trySuDropped(sh, account, password) {
  const a = q(account);
  const r = await sh.exec(`${PATHFIX} if command -v runuser >/dev/null 2>&1; then runuser -u nobody -- su ${a} -c true; else su nobody -s /bin/sh -c "su ${a} -c true"; fi; ${SU_READ}`, T, { stdin: `${oneLine(password)}\n` });
  return suVerdict(r);
}

/**
 * root 권한으로 도는 변경 명령(순수 · 작은따옴표 없음 — `sh -c '…'` · `su -c '…'` 안에 그대로 넣는다).
 * v3.93 점검 ②-1(재현 — `passwd -l` 한 계정이 변경 뒤 `P` 로 풀렸다): **잠긴 계정은 바꾸지 않는다**. chpasswd 는 shadow 해시 칸을 통째로 바꿔
 * 잠금 표시(`!` · `*`)까지 지운다 — root 를 잠가 둔 서버(Ubuntu 기본 · 보안 강화 서버)에 쓸 수 있는 root 비밀번호가 생겼다.
 * shadow 둘째 칸이 `!` · `*` 로 시작하면 `PWR locked` 를 찍고 끝낸다(표준 입력의 새 값은 읽지 않는다). shadow 를 못 읽으면(칸이 빔) 예전처럼 바꾼다.
 * @param {string} account ACCOUNT_RE 를 지난 이름 · @param {string} [shadow] 시험용 경로
 */
export function rootChangeSh(account, shadow = '/etc/shadow') {
  if (!ACCOUNT_RE.test(String(account)) || !FILE_RE.test(String(shadow))) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' });
  // v3.94: 끝날 때(EXIT) shadow 칸을 다시 읽어 **이 명령이 해시를 바꿨는지** 한 줄로 남긴다(`PWR hash=changed` — 해시 자체는 내보내지 않는다).
  //   로그인할 수 없는 계정(nologin 셸)은 새 값 로그인으로 확인할 수 없어, 해시 대조 도구도 없을 때 이것이 남는 근거다. 마지막 명령은 그대로 chpasswd(끝 코드도 그대로).
  const g = `awk -F: -v a=${account} "\\$1==a{print \\$2}" ${shadow} 2>/dev/null`;
  return `PATH=/usr/sbin:/sbin:$PATH; h=$(${g}); case "$h" in "!"*|"*"*) echo "PWR locked"; exit 3;; esac; ` +
    `t(){ r=$?; n=$(${g}); if [ "$r" = 0 ] && [ -n "$n" ] && [ "$n" != "$h" ]; then echo "PWR hash=changed"; fi; }; trap t EXIT; chpasswd`;
}

/** sh 의 큰따옴표 안에 넣을 글(작은따옴표 없음 — `sh -c '…'` · `su -c '…'` 안에 그대로 들어간다). */
const dq = (code) => { if (code.includes("'")) throw new Error('작은따옴표를 쓸 수 없습니다'); return code.replace(/[\\"$`]/g, '\\$&'); };
/**
 * 새 값의 해시가 shadow 와 같은지 본다(perl 의 crypt = 그 서버의 libc — shadow 가 쓰는 방식 그대로). 값은 **표준 입력 한 줄**, 인자는 계정 이름 · 파일 경로뿐이다
 * (해시도 명령줄 · 환경 변수에 싣지 않는다 — perl 이 파일을 직접 읽는다). 아무것도 바꾸지 않는다.
 * 출력: PWR hash=match | differ | unknown. 잠긴 칸(! · *) · 빈 칸 · crypt 가 모르는 방식 · perl 없음은 unknown(틀렸다고 하지 않는다).
 */
const HASH_PL = [
  'my ($a, $f) = @ARGV; my $p = <STDIN>; my $o = q(unknown);',
  'if (defined $p) { chomp $p; if (length($p) && open(my $h, q(<), $f)) { while (my $l = <$h>) { chomp $l; my @c = split(/:/, $l, 3);',
  '  next unless defined $c[0] && $c[0] eq $a; my $s = $c[1]; last unless defined $s && length($s) >= 13 && $s !~ /^[!*]/;',
  '  my $x = crypt($p, $s); last unless defined $x && length($x) >= 13 && $x !~ /^[*]/; $o = ($x eq $s) ? q(match) : q(differ); last; } } }',
  'print qq(PWR hash=$o\\n);',
].join(' ');
export function hashCheckSh(account, shadow = '/etc/shadow') {
  if (!ACCOUNT_RE.test(String(account)) || !FILE_RE.test(String(shadow))) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' });
  return `PATH=/usr/sbin:/sbin:$PATH; if command -v perl >/dev/null 2>&1; then perl -e "${dq(HASH_PL)}" ${account} ${shadow}; else echo "PWR hash=unknown"; fi`;
}

/** root 권한으로 도는 명령 한 줄과 그 표준 입력(승격 방식마다 — 승격 비밀번호가 첫 줄, 그 뒤가 명령의 입력). 모르는 방식이면 null. */
function asRoot(escalation, inner, line, { loginPw = '', rootPw = '' } = {}) {
  if (escalation === 'root') return { cmd: `${PATHFIX} sh -c '${inner}'`, stdin: line };
  if (escalation === 'sudo-nopasswd') return { cmd: `${PATHFIX} sudo -n sh -c '${inner}'`, stdin: line };
  if (escalation === 'sudo') return { cmd: `${PATHFIX} sudo -S -k -p '' sh -c '${inner}'`, stdin: `${oneLine(loginPw)}\n${line}` };
  if (escalation === 'su') return { cmd: `${PATHFIX} su root -c '${inner}'`, stdin: `${oneLine(rootPw)}\n${line}` };
  return null;
}

/**
 * 로그인할 수 없는 계정(nologin · false 셸)의 값 확인 — root 권한으로 shadow 해시와 대조한다(`su` 로는 확인할 수 없다: 인증 뒤 셸이 곧바로 끝난다.
 * 비 root 의 `su -s` 는 제한 셸 계정에서 무시되고, root 의 `su` 는 비밀번호를 묻지 않아 검증이 아니다).
 * @returns {Promise<'ok'|'reject'|'unknown'>} 해시가 같다 · 다르다 · 판정 못 함
 */
export async function verifyHash(sh, { escalation, loginPw = '', rootPw = '', account, value }, shadow = '/etc/shadow') {
  const c = asRoot(escalation, hashCheckSh(account, shadow), `${oneLine(value)}\n`, { loginPw, rootPw });
  if (!c) return 'unknown';
  const r = await sh.exec(c.cmd, T, { stdin: c.stdin });
  const m = /^PWR hash=(match|differ|unknown)$/m.exec(String(r?.stdout || '').slice(0, 400))?.[1];
  return m === 'match' ? 'ok' : m === 'differ' ? 'reject' : 'unknown';
}

/**
 * 계정 하나의 비밀번호를 바꾼다.
 * @param {{escalation:'root'|'sudo-nopasswd'|'sudo'|'su', loginPw?:string, rootPw?:string, account:string, newValue:string}} p
 * @returns {Promise<{ok:true, hashChanged?:true}|{ok:false, code:'policy-reject'|'auth-reject'|'change-error'|'account-locked'}|{ok:false, unknown:true}>}
 */
export async function changeLinux(sh, { escalation, loginPw = '', rootPw = '', account, newValue }) {
  const line = `${String(account)}:${oneLine(newValue)}\n`;
  q(account);
  const c = asRoot(escalation, rootChangeSh(account), line, { loginPw, rootPw });
  if (!c) return { ok: false, code: 'change-error' };
  const r = await sh.exec(c.cmd, T, { stdin: c.stdin });
  // hashChanged — 이 명령이 shadow 해시를 바꿨다(rootChangeSh 의 끝 표지). 표지가 없으면 싣지 않는다(못 읽음 — 바뀌지 않았다는 뜻이 아니다).
  if (r.code === 0) return /^PWR hash=changed$/m.test(String(r.stdout || '').slice(0, 400)) ? { ok: true, hashChanged: true } : { ok: true };
  // 잠긴 계정 — chpasswd 를 부르지 않았다(분명히 미변경). 종료 코드가 없는 경우(게스트 진행 확인 끊김)보다 먼저 본다: 표지가 있으면 바꾸지 않은 것이다.
  if (/^PWR locked$/m.test(String(r.stdout || '').slice(0, 400))) return { ok: false, code: 'account-locked' };
  // 종료 코드를 못 받았다(시한 · 세션 끊김 · 게스트 진행 확인 끊김) — chpasswd 가 이미 돌았을 수 있다. '바뀌지 않음' 으로 단정하지 않는다(반증 D2):
  // 엔진이 새 값으로 인증해 확정한다.
  if (r.code == null || r.timedOut || r.flipped) return { ok: false, unknown: true };
  const out = text(r);
  if ((escalation === 'sudo' || escalation === 'su') && AUTH_FAIL.test(out) && !/pam_chauthtok|chpasswd:/i.test(out)) return { ok: false, code: 'auth-reject' };
  if (/BAD PASSWORD|pam_chauthtok|password (is|has|fails|does not)|too (short|simple|similar)|dictionary|palindrome|reuse|already used|history/i.test(out)) return { ok: false, code: 'policy-reject' };
  return { ok: false, code: 'change-error' };
}

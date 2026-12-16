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
 */
export const ACCOUNT_RE = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const PATHFIX = 'PATH=/usr/sbin:/sbin:/usr/bin:/bin:$PATH; export PATH; LC_ALL=C; export LC_ALL;';
const T = 20_000;

const q = (a) => { if (!ACCOUNT_RE.test(String(a))) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' }); return `'${a}'`; };
const oneLine = (v) => { const s = String(v ?? ''); if (/[\r\n]/.test(s) || s === '') throw Object.assign(new Error('값에 줄바꿈이 있거나 비어 있습니다'), { code: 'PW_BAD_VALUE' }); return s; };
const text = (r) => `${r?.stdout || ''}\n${r?.stderr || ''}`.slice(0, 4000);

/** 읽기 전용 점검 스크립트(순수). */
export function probeScript(accounts = []) {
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
  return { uid: uid == null ? null : Number(uid), user, escalation: esc, accounts, uses };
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

/** 그 계정의 비밀번호로 su 가 되는가(바꾸지 않는다). 'ok' | 'reject' | 'error'. ⚠ 세션이 root 면 su 는 비밀번호를 묻지 않으므로 쓰지 말 것. */
export async function trySu(sh, account, password) {
  const r = await sh.exec(`${PATHFIX} su ${q(account)} -c true`, T, { stdin: `${oneLine(password)}\n` });
  if (r.code === 0) return 'ok';
  if (AUTH_FAIL.test(text(r))) return 'reject';
  return 'error';
}

/**
 * root 세션에서 다른 계정의 비밀번호를 확인한다 — root 의 su 는 비밀번호를 묻지 않으므로 권한 없는 계정(nobody)으로 내려가서 su 한다.
 * (이 컨테이너에서 실제 계정으로 확인: 맞으면 0, 틀리면 'Authentication failure'.) 'ok' | 'reject' | 'error'
 */
export async function trySuDropped(sh, account, password) {
  const a = q(account);
  const r = await sh.exec(`${PATHFIX} if command -v runuser >/dev/null 2>&1; then runuser -u nobody -- su ${a} -c true; else su nobody -s /bin/sh -c "su ${a} -c true"; fi`, T, { stdin: `${oneLine(password)}\n` });
  if (r.code === 0) return 'ok';
  if (AUTH_FAIL.test(text(r))) return 'reject';
  return 'error';
}

/**
 * root 권한으로 도는 변경 명령(순수 · 작은따옴표 없음 — `sh -c '…'` · `su -c '…'` 안에 그대로 넣는다).
 * v3.93 점검 ②-1(재현 — `passwd -l` 한 계정이 변경 뒤 `P` 로 풀렸다): **잠긴 계정은 바꾸지 않는다**. chpasswd 는 shadow 해시 칸을 통째로 바꿔
 * 잠금 표시(`!` · `*`)까지 지운다 — root 를 잠가 둔 서버(Ubuntu 기본 · 보안 강화 서버)에 쓸 수 있는 root 비밀번호가 생겼다.
 * shadow 둘째 칸이 `!` · `*` 로 시작하면 `PWR locked` 를 찍고 끝낸다(표준 입력의 새 값은 읽지 않는다). shadow 를 못 읽으면(칸이 빔) 예전처럼 바꾼다.
 * @param {string} account ACCOUNT_RE 를 지난 이름 · @param {string} [shadow] 시험용 경로
 */
export function rootChangeSh(account, shadow = '/etc/shadow') {
  if (!ACCOUNT_RE.test(String(account)) || !/^[A-Za-z0-9_./-]{1,200}$/.test(shadow)) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' });
  return `PATH=/usr/sbin:/sbin:$PATH; h=$(awk -F: -v a=${account} "\\$1==a{print \\$2}" ${shadow} 2>/dev/null); case "$h" in "!"*|"*"*) echo "PWR locked"; exit 3;; esac; chpasswd`;
}

/**
 * 계정 하나의 비밀번호를 바꾼다.
 * @param {{escalation:'root'|'sudo-nopasswd'|'sudo'|'su', loginPw?:string, rootPw?:string, account:string, newValue:string}} p
 * @returns {Promise<{ok:true}|{ok:false, code:'policy-reject'|'auth-reject'|'change-error'|'account-locked'}>}
 */
export async function changeLinux(sh, { escalation, loginPw = '', rootPw = '', account, newValue }) {
  const line = `${String(account)}:${oneLine(newValue)}\n`;
  q(account);
  const inner = rootChangeSh(account);
  let cmd; let stdin;
  if (escalation === 'root') { cmd = `${PATHFIX} sh -c '${inner}'`; stdin = line; }
  else if (escalation === 'sudo-nopasswd') { cmd = `${PATHFIX} sudo -n sh -c '${inner}'`; stdin = line; }
  else if (escalation === 'sudo') { cmd = `${PATHFIX} sudo -S -k -p '' sh -c '${inner}'`; stdin = `${oneLine(loginPw)}\n${line}`; }
  else if (escalation === 'su') { cmd = `${PATHFIX} su root -c '${inner}'`; stdin = `${oneLine(rootPw)}\n${line}`; }
  else return { ok: false, code: 'change-error' };
  const r = await sh.exec(cmd, T, { stdin });
  if (r.code === 0) return { ok: true };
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

/**
 * ossec/script.js — 대상 안에서 도는 **읽기 전용** 점검 스크립트(v3.78 안 · 1차 '높음' 항목).
 *
 * 설계 `docs/design/os-security/README.md` §4(스크립트의 자기 보호 · 점검이 만든 흔적 빼기) · §10 D-06 · D-07 · D-17.
 *
 * 규칙 — 되돌리지 말 것:
 *  - **스크립트 글은 고정**이다. 끼워 넣는 값은 회차 표지(nonce) 하나뿐이고 그 값은 여기서 형식(16자리 소문자 16진수)을 다시 본다.
 *    사용자 · 대상 · 패턴에서 온 글자는 스크립트에 들어가지 않는다(패턴이 대상 안의 명령이 되면 안 된다 — 설계 §5-7 불변식 ①).
 *  - **ASCII 만**(Windows 파워셸 파일은 인코딩이 판마다 달리 읽힌다 — `curuser/agentScript.js` 와 같은 규칙). 시험이 바이트를 본다.
 *  - **상태를 바꾸지 않는다**: 설정 파일을 고치지 않고, 서비스를 켜고 끄지 않고, 계정을 만들지 않는다. 남기는 것은
 *    잠금 표지(끝나면 지움)와 Windows 보안 정책 내보내기 임시 파일(읽은 뒤 지움)뿐이다.
 *  - **읽은 값만** 출력한다 — 파일 본문 · 암호 해시 · 키 본문은 내보내지 않는다. 계정 이름 · 포트 번호 · 설정 줄의 값 · 시각만.
 *  - **자기 보호**: 같은 점검이 이미 돌면 바로 끝낸다(busy) · 낮은 우선순위 · 명령마다 시한(timeout 이 있으면 20초).
 *    대상 안의 프로세스를 포탈이 끝내지 못하므로(게스트 작업에 종료 요청이 없다) 스크립트가 스스로 짧게 끝나야 한다.
 *    감시 프로세스로 자기 자신을 죽이는 방식은 쓰지 않는다 — 끝난 뒤 같은 번호를 받은 다른 프로세스를 죽일 수 있다.
 *  - 출력 한 줄 = `OSSEC1 <종류> …`. 종류: H(머리 — nonce · pid · 권한) · V(항목 값) · E(못 읽음 사유) · N(해당 없음) · END.
 *    해석은 `parse.js` 하나이고, 항목 번호는 `catalog.js` 와 같아야 한다(시험이 대조).
 */
import crypto from 'node:crypto';

export const NONCE_RE = /^[0-9a-f]{16}$/;
/** 회차 표지 — 점검이 만든 흔적(이 프로세스 · 이 임시 파일)을 다음 탐지에서 빼는 데 쓴다(설계 §10 D-07). */
export const newNonce = () => crypto.randomBytes(8).toString('hex');

function assertNonce(n) {
  if (!NONCE_RE.test(String(n || ''))) throw new Error('점검 회차 표지 형식이 아닙니다');
  return n;
}

/* ── Linux(POSIX sh) ─────────────────────────────────────────────────────────────────── */
const LINUX_BODY = String.raw`umask 077
PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH
LC_ALL=C
export PATH LC_ALL
U=$(id -u 2>/dev/null)
L=""
if [ "$U" = "0" ] && [ -d /run ]; then L=/run/portal-ossec.lock
elif [ -n "$HOME" ] && [ -d "$HOME" ] && [ -w "$HOME" ]; then L="$HOME/.portal-ossec.lock"; fi
# the lines of one check are kept (o) and written together with one printf (fl) after the check: output read while the script still
# runs (the portal's per-target limit) or cut by a kill holds whole checks only - never the first lines of a check without the rest
# (a check cut after its 'module' line read its missing 'deny' line as the default). nothing is written on exit: a cut check is left out
Q=""
o() { Q="$Q""OSSEC1 $*
"; }
fl() { if [ -n "$Q" ]; then printf '%s' "$Q"; Q=""; fi; }
# the lock lives only where other accounts cannot create it first (root: /run, others: own HOME). no shared /tmp name:
# another account could create it in advance and keep every run busy. without a usable place, run without the lock.
# busy only when another check really holds the lock (the directory exists).
if [ -n "$L" ]; then
  if mkdir "$L" 2>/dev/null; then trap 'rmdir "$L" 2>/dev/null' EXIT
  elif [ -d "$L" ]; then
    if [ -n "$(find "$L" -maxdepth 0 -mmin +30 2>/dev/null)" ] && rmdir "$L" 2>/dev/null && mkdir "$L" 2>/dev/null; then trap 'rmdir "$L" 2>/dev/null' EXIT; else o "H nonce=$N busy=1"; fl; exit 0; fi
  fi
fi
trap 'exit 1' HUP INT TERM PIPE
renice -n 19 -p $$ >/dev/null 2>&1
if command -v ionice >/dev/null 2>&1; then ionice -c 3 -p $$ >/dev/null 2>&1; fi
T=""
if command -v timeout >/dev/null 2>&1; then T="timeout 20"; fi
o "H nonce=$N pid=$$ os=linux uid=$U v=1"; fl

# L-AC-01 empty password accounts: names and count only (no hashes). only lines with a name (a blank line is not an account)
# the count is printed only when awk read lines: an awk that cannot open the file (readable by test -r but denied on open - selinux, or gone
# in between) still runs END in gawk and printed 0, a pass. no lines read (or no number) is a read failure (a real shadow file has root)
if [ -r /etc/shadow ]; then
  SC=$(awk -F: '$1!="" && $2==""{c++} END{if (NR > 0) print c+0}' /etc/shadow 2>/dev/null)
  case $SC in
    ''|*[!0-9]*) o "E L-AC-01 fail" ;;
    *) o "V L-AC-01 count $SC"
       o "V L-AC-01 names $(awk -F: '$1!="" && $2==""{print $1}' /etc/shadow 2>/dev/null | head -n 20 | tr '\n' ' ')" ;;
  esac
else o "E L-AC-01 perm"; fi
fl

# L-AC-03 lockout module and deny
if [ -d /etc/pam.d ]; then
  # auth lines of one pam file: a line ending in '\' goes on in the next line (joined per file), a '#' starts a comment to the end of the line
  # (also after the arguments). '-auth' lines are auth lines too (the '-' only hides a missing module)
  pa() { [ -f "$1" ] || return 0; tr -d '\r' < "$1" 2>/dev/null | awk '{ n = length($0); if (n > 0 && substr($0, n, 1) == "\\") { b = b substr($0, 1, n - 1) " "; next } print b $0; b = "" } END { if (b != "") print b }' | sed 's/#.*//' | grep -E '^[[:space:]]*-?auth[[:space:]]'; }
  LR='pam_(faillock|tally2|tally)[.]so'
  PF=$(for F in /etc/pam.d/system-auth /etc/pam.d/password-auth /etc/pam.d/common-auth; do [ -r "$F" ] && pa "$F"; done | grep -E "$LR")
  MOD=$(printf '%s\n' "$PF" | grep -oE 'pam_(faillock|tally2|tally)' | head -n 1)
  if [ -z "$MOD" ]; then MOD=none; fi
  o "V L-AC-03 module $MOD"
  # the stacks logins really use (6th round: not 'both RHEL files must lock' - that failed a password-auth reaching the lock over a third file
  # and an unused password-auth): from a pam service follow '@include' and 'auth include|substack' (depth 8, '\' joined, '#' comments cut).
  # prints LOCK when a lock module is on the chain, UNREAD when a file on the chain cannot be read (or the chain loops - 64 files / 20000 lines at most:
  # a file read again from inside itself would start over)
  # read only a regular file: a folder is end of file to some awks (mawk - no error), so the chain would look lock-free. the shell lists the
  # regular files first (RL, ':' between names) and awk reads only a name on that list - awk runs no command (its system() gives -1 under bash
  # + mawk when the script was started with SIGCHLD ignored, and every file read as unread). listed: /etc/pam.d/* and the absolute names on
  # their lines (one level - a file named only from such a file is unread). a name with more than plain path characters (a pam name never
  # needs more) is not listed - unread
  ch() { awk -v D=/etc/pam.d -v S="$1" -v R="$RL" '
    function walk(f, d,   p, ln, b, n, r, x) {
      if (d > 8 || ++W > 64) { print "UNREAD"; return }
      p = (substr(f, 1, 1) == "/") ? f : D "/" f
      if (p !~ "^[-A-Za-z0-9._/]+$" || !(p in G)) { print "UNREAD"; return }
      b = ""
      while ((r = (getline ln < p)) > 0) {
        if (++L > 20000) { print "UNREAD"; return }
        gsub(/\r/, "", ln); n = length(ln)
        if (n > 0 && substr(ln, n, 1) == "\\") { b = b substr(ln, 1, n - 1) " "; continue }
        ln = b ln; b = ""; sub(/#.*/, "", ln); sub(/^[ \t]+/, "", ln)
        if (ln ~ /^@include[ \t]/) { split(ln, x, /[ \t]+/); walk(x[2], d + 1); continue }
        if (ln !~ /^-?auth[ \t]/) continue
        if (ln ~ /pam_(faillock|tally2|tally)[.]so/) print "LOCK"
        if (ln ~ /^-?auth[ \t]+(include|substack)[ \t]/) { split(ln, x, /[ \t]+/); walk(x[3], d + 1) }
      }
      if (r < 0) print "UNREAD"
      close(p)
    }
    BEGIN { n = split(R, z, ":"); for (i = 1; i <= n; i++) if (z[i] != "") G[z[i]] = 1; walk(S, 0) }'; }
  # remote logins: sshd (or, with no sshd pam file, a password-auth that has auth lines - the RHEL remote stack). local logins: login (or system-auth).
  # a missing start file is not checked (no such login) - a file on the chain that cannot be read is unread, never a fail
  NL=""; NU=""
  if [ "$MOD" != none ]; then
    RL=""; PR=""
    for F in /etc/pam.d/*; do
      case $F in *[!A-Za-z0-9._/-]*) continue ;; esac
      if [ -f "$F" ]; then RL="$RL:$F"; PR="$PR $F"; fi
    done
    if [ -n "$PR" ]; then
      for F in $(awk '{ sub(/#.*/, ""); for (i = 1; i <= NF; i++) if (substr($i, 1, 1) == "/") print $i }' $PR 2>/dev/null | sort -u); do
        case $F in *[!A-Za-z0-9._/-]*) continue ;; esac
        if [ -f "$F" ]; then RL="$RL:$F"; fi
      done
    fi
    RS=""; if [ -e /etc/pam.d/sshd ]; then RS=sshd; elif [ -n "$(pa /etc/pam.d/password-auth)" ]; then RS=password-auth; fi
    LS=""; if [ -e /etc/pam.d/login ]; then LS=login; elif [ -e /etc/pam.d/system-auth ]; then LS=system-auth; fi
    for SV in $RS $LS; do
      CR=$(ch "$SV")
      if printf '%s\n' "$CR" | grep -qx LOCK; then :
      elif printf '%s\n' "$CR" | grep -qx UNREAD; then NU="$NU $SV"
      else NL="$NL $SV"; fi
    done
  fi
  if [ -n "$NL" ]; then o "V L-AC-03 nolock$NL"; fi
  if [ -n "$NU" ]; then o "V L-AC-03 chain_unread$NU"; fi
  # deny=N on a pam line (a whole argument). lines without it: pam_faillock takes faillock.conf (or 3), pam_tally(2) does not lock (0)
  DR='(^|[[:space:]])deny=[0-9]+([[:space:]]|$)'
  ND=$(printf '%s\n' "$PF" | grep -cE "$DR")
  FM=$(printf '%s\n' "$PF" | grep 'pam_faillock[.]so' | grep -cvE "$DR")
  TM=$(printf '%s\n' "$PF" | grep -E 'pam_tally2?[.]so' | grep -cvE "$DR")
  # the looser value wins when the files disagree (0 = never lock, else the largest)
  PD=$(printf '%s\n' "$PF" | grep -oE "$DR" | grep -oE '[0-9]+' | awk '{v=$1+0; n++; if (v==0) z=1; if (v>m) m=v} END {if (n) print (z ? 0 : m)}')
  # faillock.conf: CV = the value pam_faillock uses, CU = cannot tell (unread - not the default 3)
  CV=""; CU=""
  CP=$(printf '%s\n' "$PF" | grep 'pam_faillock[.]so' | grep -oE '(^|[[:space:]])conf=[^[:space:]]+' | sed 's/.*conf=//' | sort -u)
  if [ -n "$CP" ] && [ "$CP" != "/etc/security/faillock.conf" ]; then CU=1
  elif [ -r /etc/security/faillock.conf ]; then
    # 'name = value' and 'name value' (the '=' is optional) and a trailing comment. a line whose value pam_faillock cannot take (empty, not a number)
    # keeps the earlier value - so the last line with a number wins. a value that starts with a number and goes on ('20 attempts') may be read
    # as that number - cannot tell: unread. deny lines but none with a number: unread, not the default 3
    DN=$(grep -cE '^[[:space:]]*deny([[:space:]]|=|$)' /etc/security/faillock.conf 2>/dev/null)
    DV=$(grep -E '^[[:space:]]*deny([[:space:]]|=|$)' /etc/security/faillock.conf 2>/dev/null | tr -d '\r' | sed -e 's/#.*//' -e 's/^[[:space:]]*deny[[:space:]=]*//' -e 's/[[:space:]]*$//')
    CV=$(printf '%s\n' "$DV" | grep -xE '[0-9]+' | tail -n 1)
    if printf '%s\n' "$DV" | grep -qE '^[0-9]+[^0-9]'; then CU=1; CV=""
    elif [ -z "$CV" ] && [ "$DN" != "0" ]; then CU=1; fi
  fi
  if [ "$ND" != "0" ]; then
    # the pam line wins over the file - but only on that line: other lines still use faillock.conf (pam_faillock) or do not lock (pam_tally)
    EV=$PD; EU=""
    if [ "$TM" != "0" ]; then EV=0; fi
    if [ "$FM" != "0" ]; then
      if [ -n "$CU" ]; then EU=1
      else FV=$CV; [ -n "$FV" ] || FV=3
        EV=$(printf '%s\n%s\n' "$EV" "$FV" | awk '{v=$1+0; if (v==0) z=1; if (v>m) m=v} END {print (z ? 0 : m)}'); fi
    fi
    if [ -n "$EU" ]; then o "V L-AC-03 pam_deny "; o "E L-AC-03 fail"; else o "V L-AC-03 pam_deny $EV"; fi
  else
    o "V L-AC-03 pam_deny "
    if [ -n "$CU" ]; then o "E L-AC-03 fail"; else o "V L-AC-03 conf_deny $CV"; fi
  fi
else o "E L-AC-03 nocmd"; fi
fl

# L-AC-04 names of UID 0 accounts
if [ -r /etc/passwd ]; then
  o "V L-AC-04 names $(awk -F: '$3==0{print $1}' /etc/passwd 2>/dev/null | head -n 20 | tr '\n' ' ')"
else o "E L-AC-04 perm"; fi
fl

# L-SSH-01/02 effective sshd settings (two lines only)
S=$(command -v sshd 2>/dev/null)
if [ -z "$S" ] && [ -x /usr/sbin/sshd ]; then S=/usr/sbin/sshd; fi
if [ -z "$S" ]; then o "N L-SSH-01"; o "N L-SSH-02"; else
  X=$($T "$S" -T 2>/dev/null | grep -iE '^(permitrootlogin|permitemptypasswords) ')
  if [ -n "$X" ]; then
    o "V L-SSH-01 permitrootlogin $(printf '%s\n' "$X" | awk 'tolower($1)=="permitrootlogin"{print $2; exit}')"
    o "V L-SSH-02 permitemptypasswords $(printf '%s\n' "$X" | awk 'tolower($1)=="permitemptypasswords"{print $2; exit}')"
  else o "E L-SSH-01 fail"; o "E L-SSH-02 fail"; fi
fi
fl

# L-FS-02 owner, group and mode of /etc/shadow
if [ -e /etc/shadow ]; then o "V L-FS-02 stat $(stat -c '%U %G %a' /etc/shadow 2>/dev/null)"; else o "N L-FS-02"; fi
fl

# L-SV-01 cleartext remote service ports (only these five are reported)
TL=""
# -p adds the listening process name when it can be read (root); without it the listing is the same as before
if command -v ss >/dev/null 2>&1; then P=$($T ss -ltnp 2>/dev/null); R=$?; TL=ss
elif command -v netstat >/dev/null 2>&1; then P=$($T netstat -ltnp 2>/dev/null); R=$?; TL=netstat; fi
if [ -z "$TL" ]; then o "E L-SV-01 nocmd"
elif [ "$R" != "0" ]; then o "E L-SV-01 fail"
elif ! command -v awk >/dev/null 2>&1; then o "E L-SV-01 nocmd"
else
  o "V L-SV-01 tool $TL"
  # '-' = none of the five; the judge treats a missing bad field as unread (a broken pipe must not read as pass)
  # count the listening sockets that were parsed - zero means the listing was not understood (not 'no cleartext ports')
  LC=$(printf '%s\n' "$P" | awk '{for(i=1;i<=NF;i++) if ($i ~ /[:.][0-9]+$/) {n++; break}} END {print n+0}')
  # 514/tcp is also syslog over tcp: when the listener is known to be rsyslogd / syslog-ng it is not the rsh service.
  # when the process name cannot be read the port is reported as before
  B=$(printf '%s\n' "$P" | awk '{a=""; for(i=1;i<=NF;i++) if ($i ~ /[:.][0-9]+$/) {a=$i; break}; if (a=="") next; sub(/.*[:.]/, "", a); if (a=="514" && ($0 ~ /users:[(][(]"(rsyslogd|syslog-ng)"/ || $0 ~ "[0-9]+/(rsyslogd|syslog-ng)")) next; print a}' | grep -xE '21|23|512|513|514' | sort -un | tr '\n' ' ')
  if [ -z "$B" ]; then B=-; fi
  o "V L-SV-01 listen $LC"
  o "V L-SV-01 bad $B"
fi
fl

# L-PT-01 last package install time (target clock)
LT=""; SRC=""
RQ=""; RR=0
if command -v rpm >/dev/null 2>&1; then
  # take the list only when rpm finished (a timed-out partial list would give an old date - false fail)
  RQ=$($T rpm -qa --qf '%{INSTALLTIME}\n' 2>/dev/null); RR=$?
  if [ "$RR" = "0" ]; then LT=$(printf '%s\n' "$RQ" | sort -n | tail -n 1); SRC=rpm; fi
fi
if [ -z "$LT" ] && [ -f /var/lib/dpkg/status ]; then LT=$(stat -c %Y /var/lib/dpkg/status 2>/dev/null); SRC=dpkg; fi
if [ -n "$LT" ]; then o "V L-PT-01 last $LT"; o "V L-PT-01 now $(date +%s 2>/dev/null)"; o "V L-PT-01 source $SRC"
elif [ "$RR" = "124" ]; then o "E L-PT-01 timeout"
elif [ "$RR" != "0" ]; then o "E L-PT-01 fail"
else o "E L-PT-01 nocmd"; fi
fl

# L-PT-02 distribution id and version (parsed, never sourced)
if [ -r /etc/os-release ]; then
  o "V L-PT-02 id $(sed -n 's/^ID=//p' /etc/os-release | head -n 1 | tr -d '"')"
  o "V L-PT-02 version $(sed -n 's/^VERSION_ID=//p' /etc/os-release | head -n 1 | tr -d '"')"
else o "E L-PT-02 nocmd"; fi
fl

o "END"; fl
`;

/**
 * Linux 점검 스크립트(sh). `runGuestScript` 가 `sh <파일>` 로 돌린다.
 * @param {{nonce:string}} o
 */
export function buildLinuxScript({ nonce }) {
  return `#!/bin/sh\n# portal os security check v1 (read-only)\nN=${assertNonce(nonce)}\n${LINUX_BODY}`;
}

/* ── Windows(PowerShell 파일 + 그것을 부르는 .bat) ───────────────────────────────────────── */
// 도우미 함수 이름은 모두 'Ossec' 접두 — PowerShell 의 명령 우선순위는 별칭 > 함수 > cmdlet 이고 이름은 대소문자를 가리지 않는다.
// 예전 이름 RV 는 기본 별칭 rv(Remove-Variable)에 가려져 레지스트리 항목이 늘 '못 읽음' 이었다(점검 R1). 시험이 기본 별칭 표와 대조한다.
const WIN_PS1_BODY = String.raw`$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
# the lines of one check are kept (OssecOut) and written with one call on the raw output stream (OssecFlush) after the check: output read
# while the script still runs or cut by the 300 s self-deadline holds whole checks only (a check cut after its local value read the policy
# value it never wrote as 'absent'). Console.Out is not used for the lines - its writer flushes in pieces of its own buffer size
$OssecNL = [string][char]13 + [string][char]10
$OssecBuf = New-Object System.Text.StringBuilder
$OssecStd = $null
try { $OssecStd = [Console]::OpenStandardOutput() } catch {}
function OssecOut([string]$s) { [void]$OssecBuf.Append('OSSEC1 ' + $s + $OssecNL) }
function OssecFlush() {
  if ($OssecBuf.Length -eq 0) { return }
  $t = $OssecBuf.ToString(); $OssecBuf.Length = 0
  if ($OssecStd) { $b = [Text.Encoding]::UTF8.GetBytes($t); $OssecStd.Write($b, 0, $b.Length); $OssecStd.Flush() } else { [Console]::Out.Write($t) }
}
function OssecVal([string]$id, [string]$k, $v) { $t = [string]$v; $t = $t -replace '[\r\n\t]', ' '; if ($t.Length -gt 300) { $t = $t.Substring(0, 300) }; OssecOut ('V ' + $id + ' ' + $k + ' ' + $t) }
function OssecErr([string]$id, [string]$code) { OssecOut ('E ' + $id + ' ' + $code) }
function OssecNA([string]$id) { OssecOut ('N ' + $id) }
function OssecQuery([string]$cls, [string]$flt) {
  if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
    if ($flt) { return Get-CimInstance -ClassName $cls -Filter $flt } else { return Get-CimInstance -ClassName $cls }
  }
  if ($flt) { return Get-WmiObject -Class $cls -Filter $flt } else { return Get-WmiObject -Class $cls }
}
function OssecReg([string]$path, [string]$name) {
  try { $k = Get-ItemProperty -LiteralPath $path -ErrorAction Stop } catch { return 'nokey' }
  if ($k.PSObject.Properties[$name]) { return [string]$k.$name } else { return 'absent' }
}
function OssecEpoch($d) { return [int64](($d.ToUniversalTime()) - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds }

$mx = $null; $got = $false
try { $mx = New-Object System.Threading.Mutex($false, 'Global\PortalOssecCheck'); try { $got = $mx.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $got = $true } } catch { $got = $true }
if (-not $got) { OssecOut ('H nonce=' + $N + ' busy=1'); OssecFlush; exit 0 }
# self-deadline: a hung WMI / secedit call must not hold the global mutex forever (next runs would all be busy).
# a hidden helper ends this process after 300 s; the mutex is then abandoned and the next run takes it (AbandonedMutexException above).
$wd = $null
# the helper takes a handle to this process right away and waits on it (no kill by PID number later - the number could be reused)
# absolute program paths (never a bare name - a bare name is looked up in the working folder first)
$OssecPs = Join-Path $env:windir 'System32\WindowsPowerShell\v1.0\powershell.exe'
try { $wd = Start-Process -FilePath $OssecPs -ArgumentList ('-NoProfile -NonInteractive -Command "$p = Get-Process -Id ' + $PID + ' -ErrorAction SilentlyContinue; if ($p -and -not $p.WaitForExit(300000)) { $p.Kill() }"') -WindowStyle Hidden -PassThru } catch {}
try {
  try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
  $adm = $false
  try { $adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch {}
  OssecOut ('H nonce=' + $N + ' pid=' + $PID + ' os=windows admin=' + [int]$adm + ' v=1'); OssecFlush

  # W-AC-01 built-in guest (SID ...-501)
  try { $g = @(OssecQuery 'Win32_UserAccount' "LocalAccount=True AND SID LIKE '%-501'"); if ($g.Count -gt 0) { OssecVal 'W-AC-01' 'disabled' ([int][bool]$g[0].Disabled) } else { OssecNA 'W-AC-01' } } catch { OssecErr 'W-AC-01' 'fail' }
  OssecFlush

  # W-AC-03/05 local security policy (export to a temp file, read two lines, delete)
  $inf = Join-Path $env:windir ('Temp\portal-ossec-' + $N + '.inf')
  try {
    $null = Start-Process -FilePath (Join-Path $env:windir 'System32\secedit.exe') -ArgumentList @('/export', '/cfg', ('"' + $inf + '"'), '/areas', 'SECURITYPOLICY', '/quiet') -Wait -NoNewWindow -PassThru
    if (Test-Path -LiteralPath $inf) {
      $lines = @(Get-Content -LiteralPath $inf)
      $lc = $lines | Where-Object { $_ -match '^\s*LockoutBadCount\s*=' } | Select-Object -First 1
      $pc = $lines | Where-Object { $_ -match '^\s*PasswordComplexity\s*=' } | Select-Object -First 1
      if ($lc) { OssecVal 'W-AC-03' 'lockout' (($lc -split '=', 2)[1].Trim()) } else { OssecVal 'W-AC-03' 'lockout' '' }
      if ($pc) { OssecVal 'W-AC-05' 'complexity' (($pc -split '=', 2)[1].Trim()) } else { OssecVal 'W-AC-05' 'complexity' '' }
    } else { OssecErr 'W-AC-03' 'perm'; OssecErr 'W-AC-05' 'perm' }
  } catch { OssecErr 'W-AC-03' 'fail'; OssecErr 'W-AC-05' 'fail' }
  finally { Remove-Item -LiteralPath $inf -Force -ErrorAction SilentlyContinue }
  OssecFlush

  # W-AC-04 blank password use limited to console
  try { OssecVal 'W-AC-04' 'value' (OssecReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Lsa' 'LimitBlankPasswordUse') } catch { OssecErr 'W-AC-04' 'fail' }
  OssecFlush

  # W-RD-01 remote desktop allowed and NLA (local and policy)
  try {
    $ts = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
    $pol = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services'
    OssecVal 'W-RD-01' 'deny' (OssecReg $ts 'fDenyTSConnections')
    OssecVal 'W-RD-01' 'deny_policy' (OssecReg $pol 'fDenyTSConnections')
    OssecVal 'W-RD-01' 'nla' (OssecReg ($ts + '\WinStations\RDP-Tcp') 'UserAuthentication')
    OssecVal 'W-RD-01' 'nla_policy' (OssecReg $pol 'UserAuthentication')
  } catch { OssecErr 'W-RD-01' 'fail' }
  OssecFlush

  # W-SV-01 SMBv1
  try {
    if (Get-Command Get-SmbServerConfiguration -ErrorAction SilentlyContinue) { OssecVal 'W-SV-01' 'smb1' ([int][bool](Get-SmbServerConfiguration).EnableSMB1Protocol); OssecVal 'W-SV-01' 'source' 'cmdlet' }
    else { OssecVal 'W-SV-01' 'smb1' (OssecReg 'HKLM:\SYSTEM\CurrentControlSet\Services\LanmanServer\Parameters' 'SMB1'); OssecVal 'W-SV-01' 'source' 'registry' }
  } catch { OssecErr 'W-SV-01' 'fail' }
  OssecFlush

  # W-PT-01 latest update install date (target clock)
  try {
    $h = Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1
    if ($h) { OssecVal 'W-PT-01' 'last' (OssecEpoch $h.InstalledOn); OssecVal 'W-PT-01' 'kb' $h.HotFixID } else { OssecVal 'W-PT-01' 'last' '' }
    OssecVal 'W-PT-01' 'now' (OssecEpoch (Get-Date))
  } catch { OssecErr 'W-PT-01' 'fail' }
  OssecFlush

  # W-PT-02 build number and product type
  try { $os = @(OssecQuery 'Win32_OperatingSystem' '')[0]; OssecVal 'W-PT-02' 'build' $os.BuildNumber; OssecVal 'W-PT-02' 'producttype' $os.ProductType } catch { OssecErr 'W-PT-02' 'fail' }
  OssecFlush

  # W-AV-01 Defender running mode and real-time protection
  try {
    if (Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue) { $s = Get-MpComputerStatus; OssecVal 'W-AV-01' 'mode' $s.AMRunningMode; OssecVal 'W-AV-01' 'rtp' ([int][bool]$s.RealTimeProtectionEnabled) }
    else { OssecErr 'W-AV-01' 'nocmd' }
  } catch { OssecErr 'W-AV-01' 'fail' }
  OssecFlush

  OssecOut 'END'; OssecFlush
} finally { if ($wd) { try { $wd.Kill() } catch {} }; if ($mx) { try { $mx.ReleaseMutex() } catch {} } }
`;

/**
 * Windows 점검 — 파워셸 파일 하나와 그것을 부르는 .bat(`runGuestScript` 는 cmd.exe 로 .bat 을 돌린다).
 * 파워셸 본문을 명령줄에 싣지 않는다(cmd 한 줄 8,191자 한도 — 설계 §10 D-17). 실행 정책이 그룹 정책으로 막혀 있으면 머리 줄이
 * 나오지 않고 오류 출력에 그 사실이 남는다 — `parse.js classifyNoOutput` 이 '실행 정책' 으로 가른다(조용히 통과로 치지 않는다).
 * @param {{nonce:string, dir?:string}} o
 * @returns {{ bat:string, ps1:string, ps1Path:string }}
 */
export function buildWindowsScript({ nonce, dir = 'C:\\Windows\\Temp' }) {
  const n = assertNonce(nonce);
  if (!/^[A-Za-z]:\\[A-Za-z0-9 _\\.-]{1,120}$/.test(dir) || dir.includes('..')) throw new Error('Windows 임시 폴더 형식이 아닙니다');
  const ps1Path = `${dir}\\portal-ossec-${n}.ps1`;
  const ps1 = `# portal os security check v1 (read-only)\r\n$N = '${n}'\r\n${WIN_PS1_BODY.replace(/\r?\n/g, '\r\n')}`;
  // L4(반증 10회차): 실행 파일은 절대 경로로 — cmd 는 이름만 준 실행 파일을 **작업 폴더에서 먼저** 찾는다(작업 폴더는 runGuestScript 가 System32 로 둔다 · 실기 미확인)
  const bat = `@echo off\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ps1Path}"\r\n`;
  return { bat, ps1, ps1Path };
}

/** 스크립트에 든 항목 번호 — 시험이 catalog 와 대조한다. */
export function scriptCheckIds(os) {
  const body = os === 'windows' ? WIN_PS1_BODY : LINUX_BODY;
  const ids = new Set();
  const re = os === 'windows' ? /'(W-[A-Z]{2,3}-\d{2})'/g : /\b(L-[A-Z]{2,3}-\d{2})\b/g;
  for (const m of body.matchAll(re)) ids.add(m[1]);
  return [...ids];
}

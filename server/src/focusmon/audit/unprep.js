/**
 * focusmon/audit/unprep.js — 접속 준비 **되돌리기**(v3.83.0 묶음 C ⑨ — 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '만든 계정 지우기 / 키 거두기' · '기존 화면 틀로 바로 구현').
 * 중앙과 엣지가 같은 파일을 쓴다 — 그 서버를 맡은 노드가 접속 준비와 같은 계정(‘접속 준비’ 를 직접 켠 키)으로 한다.
 *
 * 한 서버 되돌리기(서버당 시한 `UNPREP_TIMEOUT_MS`):
 *  ① 준비 계정 ② 접속 ③ 권한 확인(접속 준비와 같은 `PREP_PRIV_COMMAND` — 비밀번호 없는 sudo · root 가 아니면 끝 · 이 접속의 SSH_CONNECTION 도 받는다)
 *  ④ 되돌리기 파일(`unprepScript` — **이 노드의 공개키 블롭** · '계정도 지우기' 선택 · 이 접속의 주소 · 포트는 파일 안에 고정 · 명령 값은 수집 계정 이름 하나)을 root 로 한 번:
 *     · 키 거두기: 그 계정의 authorized_keys 에서 **이 노드 키(블롭이 같은 줄)만** 뺀다 — **그 계정의 권한으로**(runuser · 심링크 거부 · 같은 폴더의 임시 파일로 바꿔 넣기).
 *       다른 키 줄 · 주석은 그대로 둔다.
 *     · 계정 지우기(골랐을 때만): **포탈이 만든 표지(GECOS 'dvc-focusmon' — v3.83.0 부터 준비가 남긴다)** · 남은 키 없음 · 그 계정의 프로세스 없음 ·
 *       디스크 점검 sudoers 에 그 계정이 없음 · 홈에 skel · .ssh · 기록 파일 말고 다른 것 없음 · sshd 가 그 계정에 쓰는 홈 밖 키 소스 없음(이 접속의 주소 · 포트로 본 `sshd -T`) ·
 *       sshd 설정 본문(Include 포함)의 Match 블록 안에 키 소스 지시어 없음 — 모두 맞을 때만 `userdel -r`. 하나라도 아니거나 모르면 계정은 두고 까닭을 알린다.
 *  ⑤ 출력은 `##DQ` 표지 줄만(정해 둔 까닭 이름 · 수) — 원격 글은 결과 · 감사 · 화면에 싣지 않는다.
 *  · root 계정 · 준비 계정 자신에는 하지 않는다. 인증 거부는 자동으로 다시 시도하지 않는다(같은 키 연속 거부 기억은 설치 · 준비와 같이 쓴다).
 */
import crypto from 'node:crypto';
import { withSsh, isSshAuthError, isSshHostKeyError } from '../../proxy/sshExec.js';
import { READY_TIMEOUT_MS } from '../collector.js';
import { ACCT_RE, selfTimeoutLines } from './bundle.js';
import { installCredFor, PREP_FEATURE } from './installCred.js';
import { within, keyStopped, noteAuth } from './install.js';
import { PUBKEY_RE, pubKeyForLine, ACCT_MARK, PREP_PRIV_MS, PREP_UPLOAD_MS, PREP_CLEANUP_MS, PREP_MARGIN_MS, PREP_PRIV_COMMAND, parsePrivOut, connOf } from './prep.js';
import { SUDOERS_PATH } from './bundle.js';
import { isDemoTarget } from '../mock.js';

/** 시한 산수(시험 고정). */
export const UNPREP_REMOTE_LIMIT_S = 40;
export const UNPREP_EXEC_MS = 60_000;
export const UNPREP_TIMEOUT_MS = 140_000;
export const UNPREP_FILE_RE = /^\.dvc-fm-unprep\.[0-9a-f]{16}\.sh$/;
/** 되돌리기 파일이 멈춘 까닭. */
export const UNPREP_FAILS = Object.freeze(['args', 'not-root', 'acct-root', 'no-runuser', 'acct-home', 'key-symlink', 'key-write', 'acct-lookup']);
/** 계정을 두는 까닭(지우기를 골랐을 때 · 웹 `UNPREP_KEEP_TEXT`). */
export const UNPREP_KEEPS = Object.freeze(['unmarked', 'other-keys', 'busy', 'audit-sudoers', 'home-files', 'userdel', 'ssh-files', 'password', 'crontab', 'other-auth', 'sshd-unknown', 'home-unreadable', 'sshd-match']);
/**
 * 반증 3차 unprep3-2: 계정 지우기 전 sshd 설정 **본문**에서 보는 곳 — sshd 의 기본 설정 파일 · 상대 경로 Include 의 기준 폴더(sshd 가 컴파일 때 정한 /etc/ssh).
 *   파일 안에서는 이 두 값을 한 줄씩만 쓴다(시험은 그 줄을 샌드박스 경로로 바꿔 끼운다 — 실제 /etc/ssh 를 바꾸지 않는다).
 */
export const SSHD_CONFIG_PATH = '/etc/ssh/sshd_config';
export const SSHD_DIR = '/etc/ssh';
/** Include 를 따라가는 깊이 · 파일 수 상한(sshd 의 SERVCONF_MAX_DEPTH 16) — 넘치면 모름(계정을 둔다). */
export const SSHD_SCAN_DEPTH = 16;
export const SSHD_SCAN_FILES = 64;
/** Match 줄 뒤에 나오면 계정을 두는 키 소스 지시어(소문자 — 대소문자 무시로 견준다 · 값 none 은 뺀다). */
export const MATCH_KEY_DIRECTIVES = Object.freeze(['authorizedkeysfile', 'authorizedkeyscommand', 'authorizedprincipalsfile', 'authorizedprincipalscommand', 'trustedusercakeys']);
/**
 * 설정 파일 하나를 읽는 awk(값 m = 1 이면 그 파일 전체가 Match 안 — Match 안의 Include). 출력은 낱말 하나씩:
 *   K = Match 뒤 키 소스 지시어(값이 none 이 아님) · I<0|1>:<경로> = Include 인자(1 = Match 안) · X = 모르는 글자가 든 Include 인자 · 영숫자가 아닌 키워드 낱말(모름).
 *   Include 인자 글자는 영숫자 · . _ / @ + - 와 글롭 * ? 만(대괄호 글롭 · 따옴표 · # 은 모름 — 따옴표 안 공백을 낱말로 나눠 다른 파일로 읽지 않게 두는 쪽).
 *   sshd 처럼 키워드 뒤 = 를 허용 · # 줄 · 빈 줄은 건너뛴다. 실제 sshd 9.6 으로 확인: Include 한 파일 안의 Match 는 Include 가 끝나면 부모 파일로 번지지 않는다.
 *   반증 4차 unprep4-1(재현): sshd 는 키워드 낱말을 strdelim 으로 얻는다 — 따옴표를 벗기고('"Match"' · 'Mat"ch"' 도 Match) 맨 앞 '=' · 낱말 사이 CR 도 가름으로 본다
 *   (실제 sshd 9.6: '"Match" Address …' · '=Match …' · 'Match<CR>Address …' 모두 Match 블록). 그런 줄을 키워드로 못 보면 Match 블록을 전역으로 읽어 계정을 지웠다 —
 *   sshd 의 낱말 규칙을 흉내 내지 않고, **키워드 낱말이 영숫자만이 아니면 모름**(X — 계정을 둔다)으로 둔다(sshd 키워드는 모두 영숫자 · 맞는 줄은 sshd 와 같은 곳에서 끊긴다).
 *   줄 끝 CR 하나(CRLF 파일)는 sshd 도 줄 끝 공백으로 지운다 — 먼저 떼어 CRLF 파일의 빈 줄을 모름으로 보지 않는다.
 */
const MATCH_AWK = String.raw`BEGIN { inm = (m == 1) }
{ l = $0; if (substr(l, length(l), 1) == "\r") l = substr(l, 1, length(l) - 1)
  sub(/^[ \t]+/, "", l); if (l == "" || substr(l, 1, 1) == "#") next
  k = l; sub(/[ \t=].*$/, "", k); if (k !~ /^[A-Za-z0-9]+$/) { print "X"; exit }
  k = tolower(k); v = substr(l, length(k) + 1); sub(/^[ \t]*=?[ \t]*/, "", v)
  if (k == "match") { inm = 1; next }
  if (k == "include") { n = split(v, a, /[ \t]+/); for (i = 1; i <= n; i++) { p = a[i]; if (p == "") continue; if (p ~ "[^A-Za-z0-9._/@+*?-]") { print "X"; exit } print "I" inm ":" p } next }
  if (inm && (${MATCH_KEY_DIRECTIVES.map((d) => `k == "${d}"`).join(' || ')})) { gsub(/"/, "", v); n = split(v, a, /[ \t]+/); for (i = 1; i <= n; i++) if (a[i] != "" && tolower(a[i]) != "none") { print "K"; exit } }
}`;
/** 반증 3차 unprep3-1: 접속 값 검사는 접속 준비와 같은 함수(prep.connOf — fromIpOk · portOk)로 한다 — prep.js 가 portOk 를 내보내지 않아 정해 둔 꼴로 다시 읽혀 같은 값이 나오는지 본다. */
function connChecked(conn) {
  if (conn == null) return null;
  const c = typeof conn === 'object' && typeof conn.caddr === 'string' && typeof conn.laddr === 'string' ? connOf(`##DP conn ${conn.caddr} 1 ${conn.laddr} ${conn.lport}`) : null;
  if (!c || c.caddr !== conn.caddr || c.laddr !== conn.laddr || c.lport !== Number(conn.lport)) throw new Error('접속 주소 · 포트가 규칙에 맞지 않습니다');
  return c;
}
/** 결과 까닭(웹 `UNPREP_CODE_TEXT` 와 1:1). */
export const UNPREP_CODES = Object.freeze(['ok', 'partial', 'cred', 'bad-acct', 'acct-root', 'acct-prep', 'no-key', 'key-stopped', 'auth', 'hostkey', 'unreachable', 'timeout',
  'sudo-password', 'sudo-tty', 'upload', 'script', 'script-other', 'not-mine', 'lost', 'busy', 'queue-full']);

/**
 * 되돌리기 파일(대상 서버에서 root 로 한 번 · 인자 = 수집 계정 하나). 공개키 블롭 · 계정 지우기 선택은 파일 안에 고정한다.
 * @param {{blob:string}} key  이 노드의 집중 모니터링 공개키(검사를 지난 블롭)
 * @param {{removeAccount?:boolean, conn?:{caddr:string, laddr:string, lport:number}|null}} o
 *   conn = 이 접속의 SSH_CONNECTION(prep.parsePrivOut — 검사를 지난 값) · 모르면 null(키 거두기는 그대로 · 계정 지우기는 sshd-unknown 으로 둔다)
 */
export function unprepScript(key, { removeAccount = false, conn = null } = {}) {
  if (!key || typeof key.blob !== 'string' || !/^[A-Za-z0-9+/=]{40,}$/.test(key.blob)) throw new Error('공개키 블롭이 규칙에 맞지 않습니다');
  const c = connChecked(conn);
  const fail = (code, rc) => `{ echo '##DQ fail ${code}'; exit ${rc}; }`;
  return `#!/bin/sh
# 서버 집중 모니터링 — 접속 준비 되돌리기 파일 · 포탈이 대상 서버에서 root 로 한 번 돌린다(v3.83.0)
# 하는 일: 수집 계정의 authorized_keys 에서 이 노드의 키 줄만 뺀다(그 계정 권한으로)${removeAccount ? " → 포탈이 만든 계정(표지 '" + ACCT_MARK + "')이고 쓰이지 않으면 지운다" : ''}
PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH
# 묶음 C 반증 unprep-1(재현): 로케일을 물려받으면(UTF-8) grep 이 비 UTF-8 주석 줄을 이진으로 보고 출력에서 빼 다른 사람 키가 사라졌다 — C 로 고정 · grep 은 -a(텍스트)
LC_ALL=C; export LC_ALL
${selfTimeoutLines(UNPREP_REMOTE_LIMIT_S, 'unprep')}
umask 077
if [ "$#" -ne 1 ]; then ${fail('args', 64)}; fi
A="$1"
case "$A" in [A-Za-z_]*) ;; *) ${fail('args', 64)} ;; esac
case "$A" in *[!A-Za-z0-9._-]*) ${fail('args', 64)} ;; esac
[ "\${#A}" -le 32 ] || ${fail('args', 64)}
if [ "$(id -u)" != 0 ]; then ${fail('not-root', 77)}; fi
if [ "$A" = root ]; then ${fail('acct-root', 65)}; fi
BLOB='${key.blob}'
DEL=${removeAccount ? 1 : 0}
# 반증 3차 unprep3-1: 이 접속의 주소 · 포트(접속 준비와 같은 값 · 모르면 빈 값 — 계정 지우기는 둔다)
CADDR='${c ? c.caddr : ''}'
LADDR='${c ? c.laddr : ''}'
LPORT='${c ? Number(c.lport) : ''}'
SSHC='${SSHD_CONFIG_PATH}'
SSHE='${SSHD_DIR}'
trap 'exit 143' TERM INT HUP
E=$(getent passwd "$A"); R=$?
# getent 2 = 그 이름을 찾지 못함 — 계정이 없거나 이름 서비스가 내려가 다음 소스(files)에서도 못 찾은 경우가 같은 값이다(반증 2차 unprep2-1 — 가를 수 없다).
#   그래서 이때는 아무것도 하지 않고 '찾지 못함' 으로만 알린다(화면은 성공이라 하지 않는다). 그 밖의 종료값(없는 명령 · 데이터베이스 모름)은 멈춤(acct-lookup).
if [ "$R" = 2 ]; then echo '##DQ noacct'; echo '##DQ ok'; exit 0; fi
[ "$R" = 0 ] && [ -n "$E" ] || ${fail('acct-lookup', 68)}
U=$(printf '%s' "$E" | cut -d: -f3); G=$(printf '%s' "$E" | cut -d: -f5); D=$(printf '%s' "$E" | cut -d: -f6)
[ "$U" = 0 ] && ${fail('acct-root', 65)}
case "$D" in /*) ;; *) ${fail('acct-home', 66)} ;; esac
case "$D" in *[!A-Za-z0-9._/-]*) ${fail('acct-home', 66)} ;; esac
RU=$(command -v runuser 2>/dev/null || true)
[ -n "$RU" ] || ${fail('no-runuser', 69)}
echo '##DQ step key'
# 홈이 심링크 · 폴더가 아님 — 키 파일을 보지 않고 '없음' 이라 하지 않는다(반증 unprep-4 — 접속 준비와 같이 멈춘다) · 홈이 아예 없으면 키도 없다
if [ -L "$D" ] || { [ -e "$D" ] && [ ! -d "$D" ]; }; then ${fail('acct-home', 66)}; fi
if [ -d "$D" ]; then
  # 그 계정 권한으로: 이 노드 키 블롭이 든 줄만 빼고 같은 폴더의 임시 파일에 쓴 뒤 바꿔 넣는다(심링크 거부 · 권한 600 유지) · 남은 키 줄 수를 알린다
  # 반증 unprep-1 · unprep-2(재현): grep 의 실패(디스크 가득 · 쿼터 — 쓰다 만 파일)와 이진 판정(NUL · 비 UTF-8)으로 빈 파일 · 잘린 파일을 바꿔 넣었다 —
  #   grep 종료값(2 = 오류)과 줄 수(원래 − 뺀 줄 = 새 파일)를 맞춘 뒤에만 바꿔 넣는다 · 아니면 원본 그대로 key-write.
  W='cd "$1" || exit 81; F=.ssh/authorized_keys; if [ -L .ssh ] || [ -L "$F" ]; then exit 82; fi; [ -f "$F" ] || { echo "##DQ keys 0"; echo "##DQ absent"; exit 0; }; n=$(grep -acF -- "$2" "$F"); [ "$?" -le 1 ] || exit 84; if [ "\${n:-0}" -gt 0 ]; then a=$(grep -ac "" "$F") || exit 84; T=.ssh/.dvc-unprep.$$; umask 077; rm -f "$T"; grep -avF -- "$2" "$F" > "$T"; g=$?; if [ -L "$T" ]; then exit 82; fi; b=$(grep -ac "" "$T"); if [ "$g" -gt 1 ] || [ "\${b:-x}" != "$((a - n))" ]; then rm -f "$T"; exit 84; fi; chmod 600 "$T" && mv -f "$T" "$F" || { rm -f "$T"; exit 84; }; echo "##DQ removed $n"; else echo "##DQ absent"; fi; echo "##DQ keys $(grep -acvE "^[[:space:]]*(#|$)" "$F")"'
  # 반증 2차 unprep2-4: 안쪽(그 계정 권한)이 센 남은 키 수를 바깥(root) 판정에도 쓴다 — root 가 홈을 못 읽는 경우(NFS root_squash 등)에도 '남은 키 없음' 으로 열리지 않게
  # 반증 3차 unprep3-5(재현): 안쪽 출력을 다 모은 뒤에 찍으면 runuser 가 닫히다 시한에 끊길 때(PAM 세션 닫기 · NFS) 이미 한 일('##DQ removed n' · 'keys n')이 사라졌다 —
  #   안쪽 줄은 받는 대로 바깥 출력(fd 3)에 흘리고 같은 줄을 판정용으로도 모은다 · runuser 의 종료값은 바깥(root)이 '##DQ irc' 로 받아 둔다(파이프에 묻히지 않게 · 흘리지 않음)
  { O=$( { "$RU" -u "$A" -- /bin/sh -c "$W" dvcunprep "$D" "$BLOB" 3>&-; echo "##DQ irc $?"; } | while IFS= read -r l; do case "$l" in '##DQ irc '*) ;; *) printf '%s\\n' "$l" >&3 ;; esac; printf '%s\\n' "$l"; done ); } 3>&1
  R=$(printf '%s\\n' "$O" | sed -n 's/^##DQ irc \\([0-9][0-9]*\\)$/\\1/p' | tail -n 1)
  KN=$(printf '%s\\n' "$O" | sed -n 's/^##DQ keys \\([0-9][0-9]*\\)$/\\1/p' | tail -n 1)
  case "$R" in 0) ;; 81) ${fail('acct-home', 66)} ;; 82) ${fail('key-symlink', 73)} ;; *) ${fail('key-write', 74)} ;; esac
else
  echo '##DQ keys 0'; echo '##DQ absent'
fi
if [ "$DEL" = 1 ]; then
  echo '##DQ step acct'
  K=0
  if [ "$G" != '${ACCT_MARK}' ]; then echo '##DQ keep unmarked'; K=1; fi
  if [ "$K" = 0 ] && [ "\${KN:-0}" -gt 0 ]; then echo '##DQ keep other-keys'; K=1; fi
  if [ "$K" = 0 ] && [ -f "$D/.ssh/authorized_keys" ] && [ -n "$(grep -avE '^[[:space:]]*(#|$)' "$D/.ssh/authorized_keys" 2>/dev/null | head -n 1)" ]; then echo '##DQ keep other-keys'; K=1; fi
  # 반증 2차 unprep2-3(재현): 그 계정의 키가 홈 밖(중앙 AuthorizedKeysFile · AuthorizedKeysCommand · 인증서 CA)에 있을 수 있다 — sshd 가 그 계정에 쓰는 설정을 읽어 본다.
  #   다른 명령 · CA 가 있거나 · 홈 밖 키 파일에 줄이 있거나 · 설정을 읽지 못하면 둔다(접속 준비는 목록에 .ssh/authorized_keys 가 '있기만' 하면 넣었다)
  # 반증 3차 unprep3-1(재현): 가짜 접속(127.0.0.1 · localhost · laddr · lport 없음)으로 물으면 Match LocalPort 가 있는 서버(OpenSSH 8.0 ~ — RHEL 8 · 9)에서 sshd -T 가 늘 실패했다 —
  #   접속 준비(prep.js)와 같은 꼴로 이 접속의 주소 · 포트를 준다 · 접속 값을 모르면 묻지 않고 둔다
  if [ "$K" = 0 ] && { [ -z "$CADDR" ] || [ -z "$LADDR" ] || [ -z "$LPORT" ]; }; then echo '##DQ keep sshd-unknown'; K=1; fi
  if [ "$K" = 0 ]; then
    SD=$(command -v sshd 2>/dev/null || echo /usr/sbin/sshd)
    CF=$("$SD" -T -C "user=$A,host=$CADDR,addr=$CADDR,laddr=$LADDR,lport=$LPORT" 2>/dev/null) || CF=''
    if [ -z "$CF" ]; then echo '##DQ keep sshd-unknown'; K=1; fi
  fi
  # 반증 3차 unprep3-2(재현): sshd -T 는 이 노드의 접속 하나로 본 설정이다 — 다른 출발지(사람 · 배스천)의 Match Address · Host · User · Group 블록 안 홈 밖 키 소스는 보이지 않는다.
  #   그래서 설정 본문(sshd_config 와 Include 파일 — 상대 경로는 /etc/ssh 기준 · 글롭 펼침)에서 Match 줄 뒤에 키 소스 지시어가 하나라도 있으면 둔다(sshd-match).
  #   Match 안의 Include 는 그 파일 전체를 Match 안으로 본다 · 여러 단 Include · 못 읽는 설정 파일 · 모르는 글자의 Include 인자 · 상한을 넘김은 모름(sshd-unknown).
  if [ "$K" = 0 ]; then
    SX=''; SQ="0:$SSHC"; SL=0; SN=0
    set -f
    while [ -n "$SQ" ] && [ -z "$SX" ]; do
      SL=$((SL + 1))
      if [ "$SL" -gt ${SSHD_SCAN_DEPTH} ]; then SX=unknown; break; fi
      NQ=''
      for e in $SQ; do
        SN=$((SN + 1))
        if [ "$SN" -gt ${SSHD_SCAN_FILES} ]; then SX=unknown; break; fi
        m=\${e%%:*}; f=\${e#*:}
        if [ ! -f "$f" ] || [ ! -r "$f" ]; then SX=unknown; break; fi
        SO=$(awk -v m="$m" '${MATCH_AWK}' "$f" 2>/dev/null) || { SX=unknown; break; }
        for w in $SO; do
          case "$w" in
            K) SX=match ;;
            I[01]:*)
              im=\${w%%:*}; im=\${im#I}; a=\${w#*:}
              case "$a" in /*) ;; *) a="$SSHE/$a" ;; esac
              set +f
              # 글롭이 아무것도 못 찾으면 글자 그대로 남는다 — sshd 도 맞는 파일이 없는 Include 는 건너뛴다 · 찾은 이름에 모르는 글자가 있으면 모름
              for g in $a; do
                if [ -e "$g" ] || [ -L "$g" ]; then case "$g" in *[!A-Za-z0-9._/@+-]*) SX=unknown ;; *) NQ="$NQ $im:$g" ;; esac; fi
              done
              set -f ;;
            *) SX=unknown ;;
          esac
          [ -z "$SX" ] || break
        done
        [ -z "$SX" ] || break
      done
      SQ=$NQ
    done
    set +f
    case "$SX" in match) echo '##DQ keep sshd-match'; K=1 ;; '') ;; *) echo '##DQ keep sshd-unknown'; K=1 ;; esac
  fi
  if [ "$K" = 0 ]; then
    OA=$(printf '%s\\n' "$CF" | awk '($1 == "authorizedkeyscommand" || $1 == "authorizedprincipalscommand" || $1 == "trustedusercakeys") && $2 != "none" { print $1; exit }')
    if [ -n "$OA" ]; then echo '##DQ keep other-auth'; K=1; fi
  fi
  if [ "$K" = 0 ]; then
    set -f
    for p in $(printf '%s\\n' "$CF" | awk '$1 == "authorizedkeysfile" { $1 = ""; print; exit }'); do
      case "$p" in [Nn][Oo][Nn][Ee]) continue ;; esac
      # 반증 3차 unprep3-3(재현): %U(숫자 uid — OpenSSH 8.0 ~)를 풀지 않아 중앙 키 파일을 못 찾고 지웠다 · 풀고도 % 가 남으면(모르는 토큰) 모름
      case "$U" in ''|*[!0-9]*) echo '##DQ keep sshd-unknown'; K=1; break ;; esac
      q=$(printf '%s' "$p" | sed -e 's/%%/\\x01/g' -e "s|%u|$A|g" -e "s|%h|$D|g" -e "s|%U|$U|g")
      case "$q" in *%*) echo '##DQ keep sshd-unknown'; K=1; break ;; esac
      q=$(printf '%s' "$q" | tr '\\001' '%')
      case "$q" in /*) ;; *) q="$D/$q" ;; esac
      [ "$q" = "$D/.ssh/authorized_keys" ] && continue
      if [ -L "$q" ] || { [ -e "$q" ] && [ ! -r "$q" ]; }; then echo '##DQ keep other-keys'; K=1; break; fi
      if [ -f "$q" ] && [ -n "$(grep -avE '^[[:space:]]*(#|$)' "$q" 2>/dev/null | head -n 1)" ]; then echo '##DQ keep other-keys'; K=1; break; fi
    done
    set +f
  fi
  # 반증 unprep-3(재현): 비밀번호를 건 계정 · 예약 작업이 있는 계정은 사람이 쓰는 계정이다 — 접속 준비는 비밀번호 없이(!! · !) 만든다
  if [ "$K" = 0 ]; then SP=$(getent shadow "$A" 2>/dev/null | cut -d: -f2); case "$SP" in '!!'|'!'|'*'|'!*') ;; *) echo '##DQ keep password'; K=1 ;; esac; fi
  if [ "$K" = 0 ] && { [ -e "/var/spool/cron/$A" ] || [ -e "/var/spool/cron/crontabs/$A" ]; }; then echo '##DQ keep crontab'; K=1; fi
  # 반증 2차 unprep2-6: 시스템 crontab 의 사용자 칸 · at 대기열도 예약 작업이다
  if [ "$K" = 0 ]; then
    for cf in /etc/crontab /etc/cron.d/*; do
      [ -f "$cf" ] || continue   # 빈 cron.d 의 글롭 글자 · 없는 파일(awk 마다 다르게 멈춘다 — 파일마다 따로)
      if awk -v a="$A" '!/^[[:space:]]*#/ && NF >= 7 && $6 == a { f = 1 } END { exit !f }' "$cf" 2>/dev/null; then echo '##DQ keep crontab'; K=1; break; fi
    done
  fi
  if [ "$K" = 0 ] && command -v atq >/dev/null 2>&1 && atq 2>/dev/null | awk -v a="$A" '$NF == a { f = 1 } END { exit !f }'; then echo '##DQ keep crontab'; K=1; fi
  if [ "$K" = 0 ] && command -v pgrep >/dev/null 2>&1 && pgrep -u "$A" >/dev/null 2>&1; then echo '##DQ keep busy'; K=1; fi
  if [ "$K" = 0 ] && [ -f ${SUDOERS_PATH} ] && grep -qE "^$A[[:space:]]" ${SUDOERS_PATH} 2>/dev/null; then echo '##DQ keep audit-sudoers'; K=1; fi
  if [ "$K" = 0 ] && [ -d "$D" ] && [ ! -L "$D" ]; then
    # 홈에 skel 에서 온 것 · .ssh 말고 다른 것이 있으면 두는 쪽(그 계정을 누가 썼다).
    #   반증 unprep-3(재현): 기록 파일(.bash_history · .viminfo · .lesshst)은 대화형으로 쓴 흔적이라 두는 쪽 · .ssh 안에는 authorized_keys 하나만.
    #   반증 2차 unprep2-5 · 2-4: 이름은 한 줄에 하나(ls -b — 줄바꿈 · 제어 글자는 escape) · 글자 그대로 줄 대조(단어 나누기 없음) · 목록을 읽지 못하면 둔다(home-unreadable)
    AL=$(mktemp 2>/dev/null) || AL=''
    if [ -z "$AL" ]; then echo '##DQ keep home-unreadable'; K=1; fi
    if [ "$K" = 0 ]; then
      { ls -A -b /etc/skel 2>/dev/null; echo .ssh; } > "$AL"
      if ! HL=$(ls -A -b "$D" 2>/dev/null); then echo '##DQ keep home-unreadable'; K=1
      elif [ -n "$(printf '%s\\n' "$HL" | grep -vxF -f "$AL" | grep -v '^$' | head -n 1)" ]; then echo '##DQ keep home-files'; K=1; fi
      if [ "$K" = 0 ] && [ -d "$D/.ssh" ]; then
        if ! HL=$(ls -A -b "$D/.ssh" 2>/dev/null); then echo '##DQ keep home-unreadable'; K=1
        elif [ -n "$(printf '%s\\n' "$HL" | grep -vxF authorized_keys | grep -v '^$' | head -n 1)" ]; then echo '##DQ keep ssh-files'; K=1; fi
      fi
      rm -f "$AL"
    fi
  fi
  if [ "$K" = 0 ]; then
    # 반증 2차 unprep2-4: userdel 이 실패했어도 계정 줄은 지워졌을 수 있다(홈 지우기만 실패) — 그때는 지움 + 홈이 남았을 수 있음
    if userdel -r "$A" >/dev/null 2>&1; then echo '##DQ deleted'; elif getent passwd "$A" >/dev/null 2>&1; then echo '##DQ keep userdel'; else echo '##DQ deleted'; echo '##DQ homeleft'; fi
  fi
fi
echo '##DQ ok'
`;
}

export function unprepCommand({ sudo, file, acct }) {
  if (!UNPREP_FILE_RE.test(file) || !ACCT_RE.test(acct)) throw new Error('되돌리기 명령 값이 규칙에 맞지 않습니다');
  return `${sudo ? 'sudo -n ' : ''}/bin/sh "$HOME/${file}" ${acct}; echo "##DQ rc $?"; rm -f "$HOME/${file}"`;
}
export function unprepCleanupCommand(file) {
  if (!UNPREP_FILE_RE.test(file)) throw new Error('되돌리기 파일 이름이 규칙에 맞지 않습니다');
  return `rm -f "$HOME/${file}"`;
}

/** 되돌리기 파일 출력 → 표지만(순수 — 시험 고정). */
export function parseUnprepOut(text) {
  const out = { steps: [], fail: null, ok: false, rc: null, noacct: false, removed: 0, absent: false, keys: null, deleted: false, keep: null, homeLeft: false };
  for (const raw of String(text || '').split('\n').slice(0, 200)) {
    const l = raw.trim();
    if (!l.startsWith('##DQ ')) continue;
    const [, k, v] = l.split(' ');
    if (k === 'step' && ['key', 'acct'].includes(v) && !out.steps.includes(v)) out.steps.push(v);
    else if (k === 'fail' && out.fail == null) out.fail = UNPREP_FAILS.includes(v) ? v : 'other';
    else if (k === 'ok' && v === undefined) out.ok = true;
    else if (k === 'rc' && /^\d{1,3}$/.test(v || '')) out.rc = Number(v);
    else if (k === 'noacct' && v === undefined) out.noacct = true;
    else if (k === 'removed' && /^\d{1,4}$/.test(v || '')) out.removed = Number(v);
    else if (k === 'absent' && v === undefined) out.absent = true;
    else if (k === 'keys' && /^\d{1,5}$/.test(v || '')) out.keys = Number(v);
    else if (k === 'deleted' && v === undefined) out.deleted = true;
    else if (k === 'homeleft' && v === undefined) out.homeLeft = true;
    else if (k === 'keep' && out.keep == null) out.keep = UNPREP_KEEPS.includes(v) ? v : 'userdel';
  }
  return out;
}

/**
 * 한 서버 되돌리기.
 * @param {{id, name, host, port, username, demo?}} t
 * @param {{keys, connect?, expect:{removeAccount?, pick, edge, edgeVcs?, edgeLocal?, corpVcs?}, credOf?, onPhase?, timeoutMs?, now?}} o
 * @returns {Promise<object>} { mode:'unprep', ok, kind, error, unprep:{code, fail, step, rc, acct, key, src, priv, cred, noacct, removed, absent, keys, deleted, keep, asked}, ready:[], ms }
 */
export async function unprepOnce(t, { keys, connect = withSsh, expect = {}, credOf = installCredFor, onPhase = () => {}, timeoutMs = UNPREP_TIMEOUT_MS, now = () => Date.now() } = {}) {
  const t0 = now();
  const asked = expect?.removeAccount === true;
  const res = (code, extra = {}) => ({ mode: 'unprep', ok: code === 'ok' || code === 'partial', kind: code === 'ok' || code === 'partial' ? 'done' : 'not-ready', error: '', ready: [], ms: now() - t0,
    unprep: { code, fail: null, step: 0, rc: null, acct: '', key: '', src: null, priv: null, cred: null, noacct: false, removed: 0, absent: false, keys: null, deleted: false, keep: null, asked, ...extra } });
  const acct = String(t?.username || '');
  if (!ACCT_RE.test(acct)) return res('bad-acct');
  if (acct === 'root') return res('acct-root');
  if (t.demo || isDemoTarget(t.id)) {
    try { onPhase('되돌리기'); } catch { /* */ }
    return res('ok', { step: 4, acct: 'dvcadmin', key: 'demo-common', src: 'corp', priv: 'sudo', removed: 1, keys: 0, deleted: asked });
  }
  const info = keys?.keyInfo?.() || null;
  const m = PUBKEY_RE.exec(pubKeyForLine(info?.publicKey || '')); // v3.122.1 주석에 공백이 있는 복사 키도(블롭만 쓴다 — prep 과 같은 정리)
  if (!info?.usable || !m) return res('no-key');
  const credVcs = expect?.edge ? (typeof expect.edgeVcs === 'function' ? expect.edgeVcs() : []) : (Array.isArray(expect?.corpVcs) ? expect.corpVcs : []);
  const local = expect?.edge && typeof expect.edgeLocal === 'function' ? expect.edgeLocal() : null;
  const cred = credOf(t, { edge: !!expect?.edge, corpVcs: credVcs, pick: expect?.pick || null, withAuth: true, feature: PREP_FEATURE, local });
  if (!cred || cred.state !== 'ok' || !cred.auth) return res('cred', { cred: cred?.state || 'error', acct: cred?.acct || '', key: cred?.key || '', src: cred?.src || null });
  const who = { acct: cred.acct, key: cred.key, src: cred.src };
  if (String(cred.auth.username || '') === acct) return res('acct-prep', { step: 1, ...who });
  const fp = cred.auth.fingerprint || '';
  if (keyStopped(fp, now())) return res('key-stopped', { step: 1, ...who });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs); timer.unref?.();
  const file = `.dvc-fm-unprep.${crypto.randomBytes(8).toString('hex')}.sh`;
  let step = 1; let priv = null; let parsed = null; let execTimedOut = false;
  try {
    onPhase('접속');
    await connect({ host: t.host, port: t.port, username: cred.auth.username, privateKey: cred.auth.privateKey, passphrase: cred.auth.passphrase || undefined, readyTimeout: READY_TIMEOUT_MS, signal: ctl.signal }, async (api) => {
      step = 2; onPhase('권한 확인');
      // 반증 3차 unprep3-1: 접속 준비와 같은 권한 확인 + 이 접속의 SSH_CONNECTION(검사를 지난 값만) — 계정 지우기의 sshd 판정을 이 주소 · 포트로 한다.
      //   접속 값을 모르면 키 거두기는 그대로 하고, 계정 지우기는 파일이 'sshd-unknown' 으로 둔다(키 거두기는 sshd 설정과 무관 — 접속 준비처럼 멈추지 않는다)
      const pv = parsePrivOut((await api.exec(PREP_PRIV_COMMAND, PREP_PRIV_MS)).stdout);
      priv = pv.priv;
      if (priv === 'no' || priv === 'tty') return {};
      const text = unprepScript({ blob: m[2] }, { removeAccount: asked, conn: pv.conn });
      step = 3; onPhase('되돌리기 파일 올림');
      try { await within(api.writeFile(file, text, 0o600), PREP_UPLOAD_MS, '파일 올림'); } catch (e) {
        parsed = { upload: String(e?.message || e).slice(0, 80) };
        await api.exec(unprepCleanupCommand(file), PREP_CLEANUP_MS).catch(() => null);
        return {};
      }
      onPhase('키 거두기');
      let r;
      try { r = await api.exec(unprepCommand({ sudo: priv === 'sudo', file, acct }), UNPREP_EXEC_MS); } catch (e) {
        execTimedOut = /타임아웃/.test(String(e?.message || ''));
        await api.exec(unprepCleanupCommand(file), PREP_CLEANUP_MS).catch(() => null);
        throw e;
      }
      parsed = parseUnprepOut(r.stdout);
      return {};
    }, { signal: ctl.signal });
    noteAuth(fp, true, now());
  } catch (e) {
    if (isSshHostKeyError(e)) return res('hostkey', { step, ...who });
    if (isSshAuthError(e)) { noteAuth(fp, false, now()); return res('auth', { step: 1, ...who }); }
    if (ctl.signal.aborted || execTimedOut) return res('timeout', { step, priv, ...who });
    return res('unreachable', { step, priv, ...who });
  } finally { clearTimeout(timer); }
  if (priv === 'no' || priv === 'tty') return res(priv === 'tty' ? 'sudo-tty' : 'sudo-password', { step: 2, priv, ...who });
  if (parsed?.upload) return res('upload', { step: 3, priv, ...who });
  const marks = { noacct: !!parsed?.noacct, removed: parsed?.removed || 0, absent: !!parsed?.absent, keys: parsed?.keys ?? null, deleted: !!parsed?.deleted, homeLeft: !!parsed?.homeLeft, keep: parsed?.keep || null };
  const st = parsed?.steps?.includes('acct') ? 4 : parsed?.steps?.includes('key') ? 3 : 3;
  if (!parsed?.ok && !parsed?.fail && (parsed?.rc === 124 || parsed?.rc === 137)) return res('timeout', { step: st, rc: parsed.rc, priv, ...who, ...marks });
  if (!parsed?.ok) return res(parsed?.fail ? 'script' : 'script-other', { step: st, fail: parsed?.fail || null, rc: parsed?.rc ?? null, priv, ...who, ...marks });
  // 계정 지우기를 골랐는데 두었으면 partial(키는 거뒀다 · 계정은 까닭과 함께 남김)
  return res(asked && !marks.deleted && !marks.noacct ? 'partial' : 'ok', { step: 4, rc: parsed.rc, priv, ...who, ...marks });
}

export function unprepExec(credOpts = {}) {
  return (target, o) => unprepOnce(target, { ...o, expect: { ...(o.expect || {}), ...credOpts } });
}
export const UNPREP_BUDGET = Object.freeze({ total: READY_TIMEOUT_MS + PREP_PRIV_MS + PREP_UPLOAD_MS + UNPREP_EXEC_MS + PREP_CLEANUP_MS + PREP_MARGIN_MS });

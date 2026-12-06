#!/bin/bash -p
# ─────────────────────────────────────────────────────────────────────────────
# OTP(TOTP) 콘솔 등록 래퍼 — 리눅스 설치본에서 긴 경로/계정 지정 없이 실행한다.
#
#   sudo vmware-portal-otp --list                  (오프라인 설치본 — install.sh 가 만든 root 소유 래퍼)
#   sudo vmware-portal-otp admin
#   sudo vmware-portal-otp admin --confirm 123456
#   sudo vmware-portal-otp admin --disable
#
# ⚠ v2.741(감사 INJPKG-01): 이 파일은 앱 트리 안에 있어 서비스 계정이 고칠 수 있다 — `sudo <앱 경로>/otp-enroll.sh` 처럼 root 로
#   직접 실행하지 말 것(서비스 계정 권한을 얻은 공격자의 코드가 root 로 돈다). root 소유 래퍼(vmware-portal-otp)는 이 파일을
#   읽기 전에 서비스 계정으로 권한을 내린다.
#
# 이 스크립트는 다음을 자동으로 처리한다:
#   · 번들 Node 런타임 경로(<prefix>/runtime/node/bin/node) 탐색 — 시스템 node 폴백
#   · CONFIG_DIR 결정(환경변수 → portal.env → 기본 /etc/vmware-portal → 앱 내부 config)
#   · 서비스 계정으로 강등 실행(root 로 실행 시 — runuser → setpriv, sudo 아님) — users.json 이 root 소유가 되어
#     이후 포탈이 사용자 정보를 저장하지 못하는 사고를 방지
# ─────────────────────────────────────────────────────────────────────────────
# 반증 2회차 R-4: bash -p(환경의 함수 · BASH_ENV 를 가져오지 않는 모드)로만 돈다 — 'bash <이 파일>' 처럼 불렸으면 -p 로 다시 실행한다(vp_env_scrub 이 -p 를 요구한다).
case "$-" in *p*) ;; *) exec /bin/bash -p -- "$0" "$@" ;; esac
set -euo pipefail

# v2.741: 링크로 불려도 실제 위치를 쓴다(readlink -f — 예전에는 링크가 있는 폴더를 앱 폴더로 읽어 '도구를 찾을 수 없습니다' 로 끝났다).
APP_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"   # …/app
PREFIX="$(dirname "$APP_DIR")"                            # …/vmware-portal
TOOL="$APP_DIR/server/src/tools/otp-enroll.js"
SERVICE_NAME="${SERVICE_NAME:-vmware-portal}"
# 도구가 다음 단계를 안내할 때 쓸 호출 형태(v2.674) — root 로 실행했으면 sudo 를 붙여 안내한다.
#   root 소유 래퍼가 낮춰 불렀으면 그 래퍼의 호출 형태(VP_LAUNCHER_CMD — 예 'sudo /usr/local/bin/vmware-portal-otp')를 쓴다.
CMD_HINT="$0"; [[ "$(id -u)" -eq 0 ]] && CMD_HINT="sudo $0"
[[ "${VP_LAUNCHER:-}" == 1 && -n "${VP_LAUNCHER_CMD:-}" ]] && CMD_HINT="$VP_LAUNCHER_CMD"
if [[ "$(id -u)" -eq 0 && -z "${VP_LAUNCHER:-}" ]]; then
  ROOT_TOOL="${VP_ROOT_TOOLS_BASE:-/usr/local/libexec/vmware-portal}$PREFIX/vmware-portal-otp"
  if [[ -f "$ROOT_TOOL" && ! -L "$ROOT_TOOL" && "$(stat -c %u "$ROOT_TOOL" 2>/dev/null)" == 0 ]]; then
    exec "$ROOT_TOOL" "$@"   # 변조되지 않은 이 파일이 할 수 있는 안내 — 보안은 root 소유 래퍼가 맡는다
  fi
fi

[[ -f "$TOOL" ]] || { echo "✖ 등록 도구를 찾을 수 없습니다: $TOOL (v2.205.0 이상 필요)" >&2; exit 1; }

# 1) CONFIG_DIR — 환경변수가 최우선, 없으면 표준 위치의 portal.env, 그다음 기본값.
if [[ -z "${CONFIG_DIR:-}" ]]; then
  for env_file in /etc/vmware-portal/portal.env "$PREFIX/portal.env"; do
    if [[ -f "$env_file" ]]; then
      # portal.env 의 CONFIG_DIR 만 안전하게 추출(쉘 평가 없이).
      val="$(sed -n 's/^[[:space:]]*CONFIG_DIR[[:space:]]*=[[:space:]]*//p' "$env_file" | tail -1 | tr -d '"'"'"'')"
      [[ -n "$val" ]] && CONFIG_DIR="$val"
      break
    fi
  done
fi
CONFIG_DIR="${CONFIG_DIR:-/etc/vmware-portal}"
[[ -d "$CONFIG_DIR" ]] || CONFIG_DIR="$APP_DIR/server/config"   # git 소스/개발 환경 폴백

# 2) Node 런타임 — 오프라인 패키지의 번들 Node 우선.
NODE="$PREFIX/runtime/node/bin/node"
if [[ ! -x "$NODE" ]]; then
  NODE="$(command -v node || true)"
  [[ -n "$NODE" ]] || { echo "✖ Node 런타임을 찾을 수 없습니다(번들·시스템 모두)." >&2; exit 1; }
fi

# vp_env_key_value <키 이름> — stdin 의 env 파일 본문에서 그 키의 값(마지막 줄 우선). 보안 잔여 11-27 M3: packaging/offline/release-verify-lib.sh 의 같은 이름 함수와
#   글자 그대로 같은 사본이다(이 파일은 그 라이브러리를 읽을 수 없다 — 시험이 세 사본 · JS parseSecretsKey 를 대조한다). 고칠 때는 셋을 함께.
vp_env_key_value() {
  local key="$1" line="" body="" rest="" v="" val="" found=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    body="$line"
    if [[ "$body" == "export "* ]]; then body="${body:7}"; body="${body#"${body%%[![:space:]]*}"}"; fi
    [[ "$body" == "$key"* ]] || continue
    rest="${body:${#key}}"; rest="${rest#"${rest%%[![:space:]]*}"}"
    [[ "$rest" == =* ]] || continue
    v="${rest:1}"; v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
    if (( ${#v} >= 2 )) && { [[ "${v:0:1}" == '"' && "${v: -1}" == '"' ]] || [[ "${v:0:1}" == "'" && "${v: -1}" == "'" ]]; }; then v="${v:1:${#v}-2}"; fi
    val="$v"; found=1
  done
  if (( found )); then printf '%s' "$val"; fi
  return 0
}

# vp_drop_exec · vp_own_child · vp_sess_left · vp_sess_kill · vp_pipe_holders · vp_fwd_sig — vp_as_user 의 도우미(v3.83.0 묶음 C — 새 세션 · 출력 중계 · fd 닫기 · 신호 전달).
#   packaging/offline/release-verify-lib.sh 의 같은 이름 함수와 글자 그대로 같은 사본이다(설명은 그쪽 — 시험 secResidual1127G2Sudo 가 대조 · v3.84.0 병합).
vp_drop_exec() {
  local f n
  if (( BASHPID == $$ )); then echo "✖ vp_drop_exec 는 서브셸에서만 부릅니다(이 셸이 그 명령으로 바뀐다)." >&2; return 125; fi
  if [[ -d /proc/self/fd ]]; then
    for f in /proc/self/fd/*; do
      n="${f##*/}"
      if [[ "$n" =~ ^[0-9]+$ ]] && (( n > 2 )); then exec {n}>&-; fi
    done
  else
    for (( n = 3; n < 256; n++ )); do exec {n}>&-; done
  fi
  exec "$@"
}

vp_own_child() {
  local s=""
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || return 1
  if [[ -d /proc/self ]]; then
    { read -r -d '' s < "/proc/$1/stat"; } 2>/dev/null
    [[ -n "$s" ]] || return 1
    s="${s##*) }"
    [[ "${s%% *}" != Z ]] || return 1
    s="${s#* }"
    [[ "${s%% *}" == "$BASHPID" ]]
  else
    kill -0 "$1" 2>/dev/null
  fi
}

vp_sess_left() {
  local p s=""
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || return 1
  if command -v pgrep >/dev/null 2>&1; then
    for p in $(command pgrep -s "$1" 2>/dev/null); do
      s=""; { read -r -d '' s < "/proc/$p/stat"; } 2>/dev/null
      [[ -n "$s" ]] || continue
      s="${s##*) }"
      [[ "${s%% *}" == Z ]] || return 0
    done
    return 1
  fi
  kill -0 -- "-$1" 2>/dev/null
}

vp_sess_kill() {
  [[ "$2" =~ ^[1-9][0-9]*$ ]] || return 1
  if command -v pkill >/dev/null 2>&1; then command pkill --signal "$1" -s "$2" 2>/dev/null; return; fi
  kill "-$1" -- "-$2" 2>/dev/null
}

vp_pipe_holders() {
  local l="" ino=""
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || return 2
  l="$(readlink "/proc/$1/fd/0" 2>/dev/null)" || return 2
  [[ "$l" =~ ^pipe:\[([0-9]+)\]$ ]] || return 2
  ino="${BASH_REMATCH[1]}"
  command -v find >/dev/null 2>&1 || return 2
  find /proc/[0-9]*/task/[0-9]*/fd -maxdepth 1 -lname "pipe:\[$ino\]" 2>/dev/null | awk -F/ -v me="$1" '$3 != me { print $3 }'
  return 0
}

vp_fwd_sig() {
  local s=TERM
  case "$1" in
    INT) vpsig=130 ;;
    QUIT) vpsig=131 ;;
    TERM) (( vpsig )) || vpsig=143 ;;
    HUP) (( vpsig )) || vpsig=129; s=HUP ;;
    *) return 0 ;;
  esac
  vpfwd="$1"
  [[ -n "$pid" ]] || return 0
  if (( vpgrp )) && kill "-$s" -- "-$pid" 2>/dev/null; then return 0; fi
  if vp_own_child "$pid"; then kill "-$s" "$pid" 2>/dev/null; fi
  return 0
}
# vp_abs_tool <이름> — PATH 의 **절대 경로 항목만** 앞에서부터 훑어 처음 만나는 실행 가능한 일반 파일의 절대 경로를 출력한다(없으면 1 · 출력 없음).
#   권한을 내리는 도구(runuser · setpriv)는 이 판정 하나로 찾고, 찾은 경로를 그대로 실행한다(다른 프로세스가 이름으로 다시 찾지 않게 — v3.84.0 CI rc=127).
#   type -P · command -v 를 쓰지 않는다(반증 11j P1 · 11k Q1 — 재현): 빈 · 해제 PATH 는 현재 폴더를, POSIX 모드는 상대 결과('.' · 빈 항목)를 현재 폴더 기준
#   절대 경로로 돌려줘 '/* 확인' 을 지났다. 해시 표 · 함수 · 별칭도 보지 않는다. PATH 에 줄바꿈이 있으면 첫 줄의 항목만 본다(적게 찾는 쪽 — 실패 닫힘).
vp_abs_tool() {
  local n="${1-}" d="" p=()
  [[ -n "$n" && "$n" != */* ]] || return 1
  IFS=: read -r -a p <<< "${PATH-}" || return 1
  for d in "${p[@]}"; do
    [[ "$d" == /* ]] || continue
    if [[ -f "$d/$n" && -x "$d/$n" ]]; then printf '%s\n' "$d/$n"; return 0; fi
  done
  return 1
}

# vp_as_user <계정> 명령… — packaging/offline/release-verify-lib.sh 의 같은 이름 함수와 글자 그대로 같은 사본이다(이 파일은 그 라이브러리를 읽을 수 없다 —
#   시험 secResidual1127G2Sudo 가 세 사본을 대조한다). 보안 잔여 11-27 G2 후속: root 분기의 권한 내림은 sudo 가 아니라 이것으로 한다(아래 4) 설명).
vp_as_user() {
  local u="$1"; shift
  local __vp_e="" __vp_n="" __vp_known="" __vp_strip=() envx=() drop=() pdt=() pdk=()
  local pid="" rc=0 vpsig=0 vpfwd="" vpgrp=0 vptty=0 vpru="" vpsp=""
  if [[ "$(type -t compgen 2>/dev/null)" != builtin || ! -r "/proc/$$/environ" || ! -x /usr/bin/env ]]; then
    echo "✖ 이 셸이 넘길 환경을 확인할 수 없어(compgen · /proc/$$/environ · /usr/bin/env) '$u' 계정으로 내리지 않습니다 — root 셸의 환경 글자가 그대로 갈 수 있습니다." >&2
    return 126
  fi
  # 반증 6회차 참고 2(재현): 명령 치환이 실패하면(설명자 · 메모리 · 프로세스 수) 빈 목록이라 SECRETS_KEY · SUDO_USER 까지 떼고 0 으로 내렸다 — 끝 표지로 받았는지 확인한다.
  __vp_known="$(compgen -e; echo .)"
  if [[ "$__vp_known" != . && "$__vp_known" != *$'\n'. ]]; then
    echo "✖ 이 셸의 환경 목록을 읽지 못해 '$u' 계정으로 내리지 않습니다 — 넘길 변수를 가릴 수 없습니다." >&2
    return 126
  fi
  __vp_known=$'\n'"${__vp_known%.}"
  while IFS= read -r -d '' __vp_e; do
    # G2 후속 반증 4회차 U-4 · U-5: 이름 없는 '=값' · '=' 없는 글자는 bash 가 시작할 때 버려 자식에게 넘기지 않는다(variables.c — 시험 G2f 가 날 환경으로 확인).
    #   떼려고 하면 env -u '' 가 거절하고(125) · '=' 없는 글자는 글자 전체(값일 수 있다)를 명령줄(ps · 감사 기록)에 싣게 된다 — 건너뛴다.
    [[ "$__vp_e" == *=* && "$__vp_e" != =* ]] || continue
    __vp_n="${__vp_e%%=*}"
    # U-3: 줄바꿈이 든 이름은 줄로 이은 목록에서 부분 일치('PATH<줄바꿈>SECRETS_KEY')로 통과했다 — 그런 이름은 bash 가 아는 이름일 수 없으니 늘 뗀다
    [[ "$__vp_n" != *$'\n'* && "$__vp_known" == *$'\n'"$__vp_n"$'\n'* ]] || __vp_strip+=(-u "$__vp_n")
  done < "/proc/$$/environ"
  envx=(/usr/bin/env "${__vp_strip[@]}")   # 세 경로 모두 권한을 내리는 명령 앞에 — 이름만 떼고 값은 환경으로(위 설명)
  if [[ -t 0 || -t 1 || -t 2 ]] || ( : </dev/tty ) 2>/dev/null; then vptty=1; fi
  # pdeathsig 는 터미널이 있는 두 경로(pty · 떼어 냄)만 쓴다 — 터미널이 없으면 확인하지 않는다(그 경로는 중계도 runuser --pty 도 없다).
  # 확인한 그 파일을 부른다(v3.84.0 CI 실측 — G2c rc=127): 예전에는 이 셸의 PATH 로 확인(type -P)하고 /usr/bin/env 가 '내보낸' PATH 로 다시 찾았다.
  #   환경에 PATH 없이 시작한 bash 는 PATH 를 내보내지 않아 env 가 기본 경로에서 찾다 실패했다(127 — 경로가 다르면 확인하지 않은 다른 파일을 부를 수도 있다).
  #   찾기는 vp_abs_tool 하나(PATH 의 절대 경로 항목만 — 상대 · 빈 · 해제 PATH · POSIX 모드에서도 현재 폴더를 보지 않는다). 둘 다 없으면 아래에서 126.
  vpru="$(vp_abs_tool runuser)" || vpru=""
  vpsp="$(vp_abs_tool setpriv)" || vpsp=""
  if (( vptty )) && [[ -n "$vpsp" ]] && "$vpsp" --pdeathsig KILL -- true 2>/dev/null; then pdt=("$vpsp" --pdeathsig TERM --); pdk=("$vpsp" --pdeathsig KILL --); fi
  if [[ -n "$vpru" ]]; then
    if [[ -t 0 && -t 1 ]] && "$vpru" --help 2>&1 | grep -q -- '--pty'; then
      # 표준 입력은 '<&0' 으로 터미널 그대로 — 작업 제어 없는 bash 는 뒤에 띄운 명령의 표준 입력을 /dev/null 로 바꾼다(리다이렉션이 있으면 그대로 — 실측).
      trap 'vp_fwd_sig INT' INT; trap 'vp_fwd_sig QUIT' QUIT; trap 'vp_fwd_sig TERM' TERM; trap 'vp_fwd_sig HUP' HUP
      vp_drop_exec "${envx[@]}" "${pdt[@]}" "$vpru" -u "$u" --pty -- "$@" <&0 &
      pid=$!
      [[ -z "$vpfwd" ]] || vp_fwd_sig "$vpfwd"
      while :; do wait "$pid"; rc=$?; vp_own_child "$pid" || break; done
      trap - INT QUIT TERM HUP
      (( vpsig )) && rc=$vpsig
      return "$rc"
    fi
    drop=("${envx[@]}" "$vpru" -u "$u" --)
  elif [[ -n "$vpsp" ]]; then
    drop=("${envx[@]}" "$vpsp" --reuid="$(id -u "$u")" --regid="$(id -g "$u")" --init-groups --)
  else
    echo "✖ runuser·setpriv 가 없어(PATH 의 절대 경로 항목에서 찾지 못했거나 찾기 판정 vp_abs_tool 이 실패 — 현재 폴더 · 상대 항목은 보지 않습니다) '$u' 계정으로 권한을 내릴 수 없습니다 — root 로 앱 트리를 실행하지 않습니다." >&2
    return 126
  fi
  if (( ! vptty )); then ( vp_drop_exec "${drop[@]}" "$@" ); return; fi
  if ! { command -v setsid >/dev/null 2>&1 && setsid --help 2>&1 | grep -q -- '--wait'; }; then
    echo "✖ 터미널에서 가짜 터미널(pty) 없이 내려가 실행하려면 setsid --wait 가 필요합니다 — 없어서 실행하지 않습니다(터미널 입력 주입 · 가로채기를 막을 수 없다). 출력 · 입력을 넘기지 말고 터미널에서 그대로 실행하세요." >&2
    return 126
  fi
  local vpo vpe po pe left=0 cut=0 i
  exec {vpo}> >(trap '' INT QUIT; exec "${pdk[@]}" cat) ; po=$!
  exec {vpe}> >(trap '' INT QUIT; exec {vpo}>&-; exec "${pdk[@]}" cat >&2) ; pe=$!
  # 떼어 낸 도구는 새 세션이라 터미널 신호(Ctrl-C · Ctrl-\ · 끊김)를 받지 못한다 — 본 셸이 받아 그 세션에 전한다(vp_fwd_sig — Ctrl-C 130 · Ctrl-\ 131).
  #   반증 4차 launcher4-2 정정: 예전 주석의 '뒤에 띄운 명령은 INT · QUIT 을 무시로 물려받는다' 는 vp_drop_exec(반증 3차) 뒤로 사실이 아니다 —
  #   그 exec 가 bash 가 '&' 자식에 건 무시를 원래대로 되돌려, 내려간 쪽은 INT · QUIT 을 기본 처리로 받는다(SigIgn 실측). 그래서 SIGTERM 으로 전한다.
  vpgrp=1
  trap 'vp_fwd_sig INT' INT; trap 'vp_fwd_sig QUIT' QUIT; trap 'vp_fwd_sig TERM' TERM; trap 'vp_fwd_sig HUP' HUP
  if [[ -t 0 ]]; then vp_drop_exec setsid --wait "${drop[@]}" "$@" </dev/null >&"$vpo" 2>&"$vpe" &
  else vp_drop_exec setsid --wait "${drop[@]}" "$@" <&0 >&"$vpo" 2>&"$vpe" &
  fi
  pid=$!
  exec {vpo}>&- {vpe}>&-
  [[ -z "$vpfwd" ]] || vp_fwd_sig "$vpfwd"
  while :; do wait "$pid"; rc=$?; vp_own_child "$pid" || break; done
  # 주 자식을 거뒀다 — 이제 그 pid 하나에는 신호를 보내지 않는다(다른 프로세스가 받았을 수 있다). 정리 중 신호는 종료 코드를 남기고 정리를 서두른다.
  local vpstop=0 held=""
  trap 'vpsig=130; vpstop=1' INT
  trap 'vpsig=131; vpstop=1' QUIT
  trap '(( vpsig )) || vpsig=143; vpstop=1' TERM
  trap '(( vpsig )) || vpsig=129; vpstop=1' HUP
  # ① 그 세션에 남은 프로세스 — TERM → 1초 유예 → KILL
  if vp_sess_left "$pid"; then
    left=1; vp_sess_kill TERM "$pid"
    for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do (( vpstop )) && break; vp_sess_left "$pid" || break; sleep 0.05; done
    if vp_sess_left "$pid"; then vp_sess_kill KILL "$pid"; fi
  fi
  # ② 중계는 이미 받은 출력을 마저 쓰는 동안 기다린다(| less · 멈춘 터미널 — 시한으로 끊으면 파이프에 남은 출력을 잃는다: 이번 작업 중 1초 시한 판으로
  #    8만 바이트를 느린 소비자에 넘겨 65536 만 닿는 것을 실측했다).
  #    세션 밖 프로세스가 그 파이프를 쥐었거나(세션을 또 빠져나간 자식 — 0.25초 뒤 · 그 뒤 1초마다 본다) 중단하면 중계를 끝낸다.
  #    어느 쪽이든 런처는 중계가 끝난 뒤에만 돌아온다 — 그 뒤에는 서비스 계정 프로세스가 이 터미널에 쓸 길이 없다(늦은 쓰기는 EPIPE).
  #    쥔 쪽을 찾지 못하면(/proc · find 없음 · 인자 상한) 끊지 않고 기다린다 — 런처가 끝나지 않을 뿐 돌아온 뒤 쓰는 길은 열리지 않는다(Ctrl-C 로 끊는다).
  i=0
  while vp_own_child "$po" || vp_own_child "$pe"; do
    (( vpstop )) && break
    if (( i % 20 == 5 )); then
      held="$( { vp_pipe_holders "$po"; vp_pipe_holders "$pe"; } 2>/dev/null | sort -un | tr '\n' ' ' )"; held="${held% }"
      [[ -n "$held" ]] && break
    fi
    i=$(( i + 1 )); sleep 0.05
  done
  for i in "$po" "$pe"; do if vp_own_child "$i"; then cut=1; kill -KILL "$i" 2>/dev/null; fi; done
  if (( cut )); then for i in 1 2 3 4 5 6 7 8 9 10; do { vp_own_child "$po" || vp_own_child "$pe"; } || break; sleep 0.05; done; fi   # 실제로 끝난 뒤 돌아간다(쓰던 한 조각까지)
  trap - INT QUIT TERM HUP
  (( left )) && echo "ⓘ 도구가 끝난 뒤에도 남은 프로세스('$u' 계정 세션)를 끝냈습니다 — 런처가 돌아온 뒤 이 터미널에 쓰지 못하게." >&2
  if (( cut )) && [[ -n "$held" ]]; then
    echo "ⓘ 세션을 빠져나간 프로세스(pid $held)가 출력 파이프를 쥐고 있어 출력 중계를 끝냈습니다 — 그 뒤의 출력은 이 터미널에 오지 않습니다." >&2
  elif (( cut )); then
    echo "ⓘ 중단해 출력 중계를 끝냈습니다(아직 쓰지 못한 출력은 버렸습니다)." >&2
  fi
  (( vpsig )) && rc=$vpsig
  return "$rc"
}

# vp_env_scrub — 권한을 내리기 전에 root 셸의 export 를 허용 목록(PATH · TERM · LANG · LANGUAGE · LC_* · TZ · SECRETS_KEY · SUDO_USER)만 남긴다 — sudo 의 env_reset 이
#   하던 몫이다(runuser · setpriv 는 환경을 그대로 넘긴다: root 셸의 다른 비밀 · NODE_OPTIONS 류가 서비스 계정 프로세스로 가지 않게). 내보낸 함수도 뗀다.
#   셸 변수는 지우지 않고 export 표시만 뗀다. user-admin.sh 에 글자 그대로 같은 사본이 있다(시험이 대조).
#   반증(2026-12-06) 반영: SUDO_USER 는 남긴다(user-admin.js 감사 줄의 '(sudo:<이름>)' — sudo 시절과 root 소유 래퍼가 남기던 호출자) ·
#   compgen 이 없는 bash(progcomp 없이 빌드)면 정리할 수 없으므로 실패로 끝낸다(부르는 쪽 `|| exit 126`) · 지역 변수는 겹치기 어려운 이름(같은 이름의 export 를
#   가리면 그 export 가 남는다) · umask 는 sudo 처럼 022 와 합친다(runuser · setpriv 는 root 셸의 umask 를 그대로 넘긴다 — 더 엄격한 값은 그대로).
#   반증 2회차 R-4(재현): 환경의 BASH_FUNC_export%% · BASH_FUNC_umask%% 같은 함수가 export · umask 를 가리면 정리 없이 rc=0 으로 지나갔다(NODE_OPTIONS · LD_PRELOAD 가 남음 ·
#   umask 0000 유지) — 그래서 bash -p(환경의 함수 · BASH_ENV · SHELLOPTS 를 가져오지 않는다)에서만 정리하고, 아니면 실패로 끝낸다. 래퍼 셋은 #!/bin/bash -p 이고
#   'bash 래퍼' 처럼 불렸으면 첫 줄에서 -p 로 다시 실행한다. -p 는 환경의 BASH_FUNC_ 글자를 자식에게 그대로 넘긴다(함수로 가져오지 않을 뿐) — 받는 쪽은 node 와 bash -p 다.
vp_env_scrub() {
  # 반증 6회차 W-2(재현): 아래 지역 변수와 같은 이름의 export(환경의 IFS 등)는 지역 변수에 가려 'export -n' 이 지역 쪽에 걸렸다 — 사후 확인이 1 로 막았지만(실패 닫힘)
  #   정리가 가능한 경우였다. 지역 변수를 만들기 전에 그 이름들의 export 표시부터 뗀다(허용 목록 밖 이름이라 어차피 뗄 것들).
  export -n IFS __vp_scrub_n __vp_scrub_f __vp_scrub_l __vp_scrub_r 2>/dev/null || true
  local __vp_scrub_n="" __vp_scrub_f="" IFS=$' \t\n'
  case "$-" in
    *p*) ;;
    *) echo "✖ 이 셸이 bash -p 가 아니어서(환경의 함수 · BASH_ENV 를 가져오는 모드 — export · umask 같은 이름의 함수가 정리를 가릴 수 있다) root 셸의 환경을 정리할 수 없습니다 — 서비스 계정으로 넘기지 않고 멈춥니다." >&2
       return 1 ;;
  esac
  if [[ "$(type -t compgen 2>/dev/null)" != builtin ]]; then
    echo "✖ compgen 을 확인하지 못해(이 bash 에 없거나, 파일 설명자 · 메모리 · 프로세스 수가 모자라 명령 치환이 실패) root 셸의 환경을 정리할 수 없습니다 — 서비스 계정으로 넘기지 않고 멈춥니다." >&2
    return 1
  fi
  # G2 후속 반증 4회차 U-2(재현): 예전 '< <(compgen -e)' 는 /dev/fd 가 없으면 읽기가 실패해 아무것도 떼지 않고 0 을 돌려줬다(실패 열림) —
  #   명령 치환(파이프)으로 받되 끝 표지('.')로 받았는지 확인한다. 떼고 나서 한 번 더 읽어 허용 목록 밖 이름 · 내보낸 함수가 남았으면 실패한다.
  #   반증 5회차 V-1(재현): 끝 표지는 이중 잠금이 아니다 — 명령 치환 실패가 위 compgen 확인 뒤에 시작되면(메모리 · pids 고갈) 두 회차가 모두 빈 목록을 읽어
  #   사후 확인도 지나간다. 표지 확인이 유일한 잠금이다(시험 G2g 의 DEBUG 덫 갈래).
  #   반증 5회차 V-3: 줄마다 나머지를 복사하던 나누기는 큰 환경에서 제곱(1만 6천 개 21초) — 이름은 식별자(글롭 · 공백 글자 없음)라 단어 나누기로 한 번에 돈다.
  #   식별자 밖 글자가 섞였으면(있을 수 없지만 글롭이 끼면 다른 이름을 뗀다) 실패한다.
  local __vp_scrub_l="" __vp_scrub_r=""
  for __vp_scrub_r in scrub check; do
    __vp_scrub_l="$(compgen -e; echo .)"
    if [[ "$__vp_scrub_l" != . && "$__vp_scrub_l" != *$'\n'. ]]; then echo "✖ root 셸의 환경 목록을 읽지 못해 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1; fi
    __vp_scrub_l="${__vp_scrub_l%.}"
    case "$__vp_scrub_l" in *[!A-Za-z0-9_$'\n']*) echo "✖ root 셸의 환경 목록에 변수 이름이 아닌 글자가 있어 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1 ;; esac
    for __vp_scrub_n in $__vp_scrub_l; do
      case "$__vp_scrub_n" in
        PATH|TERM|LANG|LANGUAGE|LC_*|TZ|SECRETS_KEY|SUDO_USER) ;;
        *) if [[ "$__vp_scrub_r" == check ]]; then echo "✖ root 셸의 환경 변수 '$__vp_scrub_n' 을(를) 정리하지 못해 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1; fi
           export -n -- "$__vp_scrub_n" 2>/dev/null || true ;;
      esac
    done
    # 내보낸 함수 — bash -p 라 환경의 함수는 들어오지 않아 보통 0개다(이 셸이 export -f 한 것만). 함수 이름에는 글롭 글자가 올 수 있어 줄 단위로 나눈다.
    __vp_scrub_l="$(declare -Fx; echo .)"
    if [[ "$__vp_scrub_l" != . && "$__vp_scrub_l" != *$'\n'. ]]; then echo "✖ root 셸의 함수 목록을 읽지 못해 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1; fi
    __vp_scrub_l="${__vp_scrub_l%.}"
    while [[ -n "$__vp_scrub_l" ]]; do
      __vp_scrub_f="${__vp_scrub_l%%$'\n'*}"; __vp_scrub_l="${__vp_scrub_l#*$'\n'}"
      [[ -n "$__vp_scrub_f" ]] || continue
      __vp_scrub_n="${__vp_scrub_f##* }"
      if [[ "$__vp_scrub_r" == check ]]; then echo "✖ root 셸이 내보낸 함수 '$__vp_scrub_n' 을(를) 정리하지 못해 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1; fi
      export -nf -- "$__vp_scrub_n" 2>/dev/null || true
    done
  done
  # 반증 5회차 V-2: 예전 'umask "$(… $(umask) | 022 …)"' 는 명령 치환이 실패하면 umask 를 그대로 둔 채 0 이었다 — 기호 모드는 지금 값을 읽지 않는다.
  umask go-w || { echo "✖ umask 를 022 와 합치지 못해 서비스 계정으로 넘기지 않고 멈춥니다." >&2; return 1; }
  return 0
}

# 3) 실행 계정 — root 라면 서비스 계정으로 강등(파일 소유권 보존).
RUN_USER=""
if [[ "$(id -u)" -eq 0 ]]; then
  RUN_USER="$(systemctl show -p User --value "$SERVICE_NAME" 2>/dev/null || true)"
  [[ -z "$RUN_USER" || "$RUN_USER" == "root" ]] && RUN_USER="$(stat -c '%U' "$CONFIG_DIR" 2>/dev/null || echo '')"
  [[ "$RUN_USER" == "root" ]] && RUN_USER=""
fi

if [[ -n "$RUN_USER" ]] && id "$RUN_USER" &>/dev/null; then
  # 보안 잔여 11-27 M3(반증 1회차 M-2): root 로 낮춰 부를 때 portal.env 의 SECRETS_KEY 를 **환경으로** 넘긴다 — 서비스 계정이 못 읽는 portal.env(root:root)에서도
  #   도구가 봉인된 OTP 키를 열고 새로 봉인하게. 링크 · 일반 파일이 아니면 읽지 않는다(64KB 상한).
  # 4) G2 후속(2026-12-05 — 재현): 권한은 sudo 로 내리지 않는다. `sudo --preserve-env=SECRETS_KEY` 는 그 값을 명령줄 env 인자와 같은 경로로 정책 플러그인에 넘겨
  #   sudo 기록(/var/log/secure · journald — 원격 syslog 면 호스트 밖)에 'ENV=SECRETS_KEY=<값>' 으로 평문을 남긴다(sudo 1.9.15p5 실측 — 예전 주석의 '환경이라 sudo 로그에
  #   안 남는다' 는 틀렸다). runuser 는 PAM 세션 줄(session opened for user …)만, setpriv 는 아무것도 기록하지 않는다(실측). 키는 명령줄(/proc/<pid>/cmdline)에도
  #   싣지 않는다 — export 된 채 환경으로만 간다. root 셸의 다른 export 는 vp_env_scrub 이 뗀다.
  if [[ -z "${SECRETS_KEY:-}" && -f "$CONFIG_DIR/portal.env" && ! -L "$CONFIG_DIR/portal.env" ]]; then
    SKEY="$(head -c 65536 -- "$CONFIG_DIR/portal.env" 2>/dev/null | vp_env_key_value SECRETS_KEY || true)"
    if [[ ${#SKEY} -ge 16 ]]; then export SECRETS_KEY="$SKEY"; fi
    unset SKEY
  fi
  vp_env_scrub || exit 126   # 정리하지 못하면 내리지 않는다(실패 닫힘 — 반증 N-2)
  rc=0
  vp_as_user "$RUN_USER" env CONFIG_DIR="$CONFIG_DIR" SERVICE_NAME="$SERVICE_NAME" OTP_ENROLL_CMD="$CMD_HINT" "$NODE" "$TOOL" "$@" || rc=$?
  exit "$rc"
fi
# SERVICE_NAME 도 넘긴다(v2.674) — 도구의 완료 문구가 재시작할 서비스 이름을 이 래퍼가 본 이름 그대로 말하게.
exec env CONFIG_DIR="$CONFIG_DIR" SERVICE_NAME="$SERVICE_NAME" OTP_ENROLL_CMD="$CMD_HINT" "$NODE" "$TOOL" "$@"

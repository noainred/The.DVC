# shellcheck shell=bash
#
# 오프라인 설치 패키지 서명 확인(검토 S-10, v2.730) — install.sh 가 source 한다.
#
# 기존 설치본(신뢰하는 코드)이 있으면 **그 설치본의** Node 런타임·확인 도구(server/src/upgrade/verifyCli.js)·신뢰 공개키
# (+ CONFIG_DIR/release-signing-keys.conf)로 새 패키지 파일과 서명 manifest 를 확인한다 — 포탈 안의 자동 업그레이드와
# **같은 판정 함수**다. 통과하지 못하면 아무것도 바꾸기 전에 멈춘다.
#
# ⚠ 정직한 한계: 이 함수는 새 패키지 안의 install.sh 가 부른다. 패키지 자체를 바꾼 공격자는 install.sh 도 바꿀 수 있으므로,
#   진짜 확인은 **풀기 전에** 기존 설치본의 도구로 하는 것이다:
#     sudo vmware-portal-verify --file <패키지.tar.gz> --manifest vmware-portal-<버전>.manifest.json   (root 소유 사본 — v2.741)
#   이 자동 확인은 '잘못 받은 패키지'·'보관 중 손상·변조' 를 잡는 두 번째 그물이다(docs/RELEASE-SIGNING.md).
#
# ── root 소유 도구(v2.741 감사 INJPKG-01) ─────────────────────────────────────────────────────────────────────
# 서비스 계정(vmportal)은 $PREFIX·$CONFIG_DIR 를 쓸 수 있다(install.sh 의 chown -R · 유닛 ReadWritePaths). 그래서 root 가 그 트리의
#   스크립트·node 를 실행하거나 그 트리의 파일을 신뢰 기준으로 읽으면, 서비스 계정 권한을 얻은 공격자가 root 로 올라가거나
#   서명 확인을 무력화할 수 있다(예전 /usr/local/bin/vmware-portal-* 는 앱 트리의 .sh 를 가리키는 링크였다). 규칙:
#   ① root 로 부르는 래퍼(vmware-portal-otp·-users·-verify)는 앱 트리 밖 root 소유 사본(vp_root_tools_dir)이다.
#      otp·users 래퍼는 앱 트리를 읽기 전에 서비스 계정으로 권한을 내린다(재시작만 root 사본이 한다).
#   ② 서명 확인 도구(node·server/src·공개키 목록)는 root 소유 사본(<도구 폴더>/verify)만 신뢰 기준으로 쓴다 — 그 사본은
#      install.sh 가 **방금 확인한 패키지**에서 만든다(서비스 계정이 쓸 수 있는 앱 트리에서 복사하지 않는다).
#   ③ root 로 읽는 portal.env 정책·호스트 키 파일은 uid 0 소유일 때만 받는다(호스트 키 파일은 signature.js 가 판정).
#   ④ (v2.742 INJPKG-01) 호스트 키 파일은 서비스 계정 소유 CONFIG_DIR 안에 있어 root 소유여도 지워지거나 바꿔치기될 수 있다 —
#      install.sh 가 그 파일의 root 소유 사본을 <도구 폴더>/trust/ 에 두고(vp_stage_trust_copy), root 로 도는 확인은 그 사본의
#      **회수 항목**을 함께 합친다(env VP_ROOT_TRUST_COPY → signature.js). 원본을 지워도 회수가 사라지지 않는다.
#   ⚠ 정직한 한계: 사본은 install.sh 를 실행할 때만 바뀐다 — 앱 안 업그레이드(서비스 계정)로 들어온 새 공개키 목록은
#     다음 install.sh 실행 전까지 root 확인에 반영되지 않는다(서비스 계정이 root 신뢰 기준을 바꿀 수 없게 한 대가).
#     호스트 키 파일의 회수를 **푼** 경우도 같다 — 지난 사본의 회수가 다음 install.sh 까지 남는다(지우려면 사본을 root 가 직접 지운다).
VP_ROOT_TOOLS_BASE_DEFAULT=/usr/local/libexec/vmware-portal
# vp_root_tools_dir <prefix> — 그 설치본의 root 소유 도구 폴더(설치본마다 따로 — prefix 를 그대로 잇는다).
vp_root_tools_dir() { printf '%s%s\n' "${VP_ROOT_TOOLS_BASE:-$VP_ROOT_TOOLS_BASE_DEFAULT}" "$1"; }
# 호스트 키 파일 이름 — signature.js HOST_KEYS_NAME 과 같다. 사본은 <도구 폴더>/trust/ 에 같은 이름으로 둔다.
VP_HOST_KEYS_NAME=release-signing-keys.conf

# vp_path_root_only <경로> — 경로와 그 위 모든 폴더가 root 소유이고 그룹·기타가 쓸 수 없는가(sticky 폴더 /tmp 는 허용 —
#   남이 root 항목을 바꾸거나 지울 수 없다). 하나라도 아니면 그 경로는 서비스 계정이 갈아끼울 수 있다.
vp_path_root_only() {
  local p st uid mode
  p="$(readlink -f -- "$1" 2>/dev/null)" || return 1
  [[ "$p" == /* ]] || return 1
  while :; do
    st="$(stat -c '%u %a' -- "$p" 2>/dev/null)" || return 1
    uid="${st%% *}"; mode="${st##* }"
    [[ "$uid" == 0 ]] || return 1
    if (( 8#$mode & 8#022 )) && ! (( 8#$mode & 8#1000 )); then return 1; fi
    [[ "$p" == / ]] && return 0
    p="$(dirname -- "$p")"
  done
}

# vp_tree_root_only <폴더> — 그 아래 전부가 root 소유 · 그룹/기타 쓰기 없음 · 심볼릭 링크 없음.
vp_tree_root_only() {
  local bad
  [[ -d "$1" ]] || return 1
  bad="$(find "$1" \( -type l -o ! -uid 0 -o -perm /022 \) -print -quit 2>/dev/null)" || return 1
  [[ -z "$bad" ]]
}

# vp_anchor_ok <도구 폴더> — root 소유 서명 확인 사본을 신뢰 기준으로 쓸 수 있는가.
vp_anchor_ok() {
  local v="$1/verify"
  [[ -x "$v/node" && -f "$v/server/src/upgrade/verifyCli.js" ]] || return 1
  vp_path_root_only "$v" && vp_tree_root_only "$v"
}

# vp_path_controllers <절대 경로> — 그 경로를 찾아가는 길 전체를 root 말고 누가 바꿀 수 있는가(v2.744 최종 수정분 검토 VERIFY-01).
#   / 부터 모든 폴더·링크·마지막 항목을 lstat 으로 한 단계씩 본다 — 링크를 무작정 따라가지 않고, 링크를 만나면 그 링크(소유자) 다음에
#   **링크 대상의 길**을 이어서 본다(vp_path_root_only 의 readlink -f 는 '링크가 놓인 폴더' 를 보지 않는다 — 서비스 계정 폴더 안의 링크가
#   root 소유 폴더를 가리키면 통과했다).
#   반환 0 = 판정함 — stdout 에 그 길의 비-root 소유자 'uid:gid'(uid 기준 중복 없이 처음 나온 순서 · 공백 구분 · 비었으면 root 만 바꿀 수 있다).
#   반환 1 = 판정할 수 없음 — stdout 에 사유: 'stat:<경로>'(확인 실패) · 'writable:<경로>'(그룹·기타가 쓸 수 있다 — 소유자 밖의 계정도
#            바꿀 수 있다. sticky 폴더는 남의 항목을 바꾸지 못하므로 허용) · 'loop:<경로>'(링크 40단계 초과) · 'relative'(절대 경로가 아님).
vp_path_controllers() {
  local p="${1:-}" cur="" nxt="/" comp="" st="" uid="" gid="" mode="" typ="" t="" hops=0 seen=" " i=0 sticky=0 res=""
  local -a todo=() lt=()
  if [[ "$p" != /* ]]; then printf 'relative'; return 1; fi
  IFS=/ read -r -a todo <<< "${p#/}"
  while :; do
    # 병합 반증 범위 밖 지적: %F(파일 종류)는 로캘을 따른다 — 한글 로캘이면 'symbolic link' · 'directory' 비교가 어긋났다(닫는 쪽 — sticky 폴더 · 링크 길을 거절). C 로 고정한다.
    if ! st="$(LC_ALL=C stat -c '%u %g %a %F' -- "$nxt" 2>/dev/null)"; then printf 'stat:%s' "$nxt"; return 1; fi
    read -r uid gid mode typ <<< "$st"
    if [[ "$uid" != 0 && "$seen" != *" $uid:"* ]]; then seen+="$uid:$gid "; fi
    if [[ "$typ" == symbolic* ]]; then
      hops=$((hops + 1))
      if (( hops > 40 )); then printf 'loop:%s' "$nxt"; return 1; fi
      if ! t="$(readlink -- "$nxt")"; then printf 'stat:%s' "$nxt"; return 1; fi
      if [[ "$t" == /* ]]; then cur=""; fi
      lt=()
      IFS=/ read -r -a lt <<< "${t#/}"
      todo=("${lt[@]}" "${todo[@]:i}"); i=0
    else
      sticky=0
      if [[ "$typ" == directory ]] && (( 8#$mode & 8#1000 )); then sticky=1; fi
      if (( 8#$mode & 8#022 )) && (( sticky == 0 )); then printf 'writable:%s' "$nxt"; return 1; fi
      cur="${nxt%/}"
    fi
    nxt=""
    while (( i < ${#todo[@]} )); do
      comp="${todo[i]}"; i=$((i + 1))
      case "$comp" in
        ''|.) ;;
        ..) cur="${cur%/*}" ;;
        *) nxt="$cur/$comp"; break ;;
      esac
    done
    if [[ -z "$nxt" ]]; then break; fi
  done
  res="${seen# }"; printf '%s' "${res% }"
  return 0
}

# vp_path_controllers_text <사유> — vp_path_controllers 의 판정 불가 사유를 사람이 읽는 문장으로.
vp_path_controllers_text() {
  case "${1:-}" in
    stat:*) printf '%s 를 확인하지 못했습니다' "${1#stat:}" ;;
    writable:*) printf '%s 를 그룹·기타가 쓸 수 있습니다(소유자 밖의 계정도 바꿀 수 있다)' "${1#writable:}" ;;
    loop:*) printf '%s 에서 링크가 너무 많이 이어집니다' "${1#loop:}" ;;
    relative) printf '절대 경로가 아닙니다' ;;
    *) printf '경로를 판정하지 못했습니다(%s)' "${1:-?}" ;;
  esac
}

# ── 설치 폴더 자리 판정 — install.sh · uninstall.sh 공용(dbg10 I: 두 스크립트가 같은 함수 하나를 쓴다 · 판정 코어는 하나) ─────────────
# 예전에는 아래 두 함수가 install.sh 안에만 있었다. 제거(uninstall.sh)도 같은 판정이 필요해(반증 10회차 L2 · 사용자 결정 D1) 이 파일로 옮겼다 —
#   두 스크립트 모두 같은 폴더의 이 파일을 source 한다(설치 패키지에 함께 들어 있다 — build-package.sh).

# vp_enter_child <이름> — 지금 폴더(cwd)의 **바로 아래 이름**으로 들어간다. 그 이름이 링크가 아닌 폴더이고(lstat), 들어간 곳이 들어가기 전에 그 이름에서 본
#   폴더(장치:inode)와 같고, 들어간 곳의 '..' 가 방금 있던 폴더(장치:inode)일 때만 0(cwd 가 바뀐다 — 실패하면 부르는 쪽이 멈추거나 서브셸을 끝낸다).
#   dbg6(반증 5회차 L-3 · 4회차 M-1 의 뿌리 — 구조 재설계): 예전에는 '들어간 곳이 맞는가' 를 pwd -P 와 계산한 실제 경로의 **글자**로 견줬다. 경로 글자는 모양이 여럿이다 —
#   위 폴더가 '/' 면 readlink 뒤에 붙인 '/' 로 '//이름'(4회차 M-1), 길에 '/' 로 가는 링크가 있으면 bash 의 pwd -P 가 '//portal' 을 낸다(bash 5.2.21 실측 — 5회차 L-3).
#   '같은 곳인가' 는 글자가 아니라 장치:inode 로, '링크가 아닌가' 는 그 이름을 lstat(stat 은 인자를 따라가지 않는다)해서 본다 — 위 길의 링크(/lnk → /)는 그대로 지나고,
#   마지막 이름이 링크로 바뀌었거나 그사이 다른 폴더로 바뀌었으면 inode 가 달라 멈춘다. 설치(설치 폴더 · 작업 폴더 · 4) 설정 이전)와 제거(설치 폴더)가 이 함수 하나를 쓴다.
vp_enter_child() {
  local n="$1" id up
  case "$n" in ''|.|..|*/*) return 1 ;; esac
  [[ -d "./$n" && ! -L "./$n" ]] || return 1
  id="$(stat -c '%d:%i' -- "./$n" 2>/dev/null)" || return 1
  up="$(stat -c '%d:%i' -- . 2>/dev/null)" || return 1
  cd -P -- "./$n" 2>/dev/null || return 1
  [[ "$(stat -c '%d:%i' -- . 2>/dev/null)" == "$id" && "$(stat -c '%d:%i' -- .. 2>/dev/null)" == "$up" ]]
}

# vp_prefix_parent_ok <prefix> — 설치 폴더를 찾아가는 **위 길**을 root 말고 누가 바꿀 수 있는가(반증 3회차 M-1 · L-1).
#   0 = root 만 · 1 = 다른 계정도(VP_PARENT_WHY 에 사유). 이 판정 하나로 install.sh 와 uninstall.sh 가 멈출지 정한다(사용자 결정 D1 — 1 이면 기본은 멈추고
#   --allow-shared-parent 일 때만 알리고 계속한다).
#   ① 준 경로의 위 폴더 길을 마디마다(링크는 링크가 놓인 폴더까지) vp_path_controllers 로 — 실제 경로의 위 폴더만 보면 '남의 폴더 안 링크' 를 놓친다(L-1).
#      그 함수는 sticky 폴더를 받는다 — 그 안의 **다음 마디가 root 소유**면 맞다(남이 root 항목을 바꾸지 못한다 · 남의 소유면 그 소유자를 답한다).
#   ② 바로 위 폴더는 sticky 여도 안 된다 — 그 안의 다음 마디가 곧 설치 폴더이고, 설치 폴더는 5) 뒤 서비스 계정 소유라 그 계정이 이름을 바꿀 수 있다
#      (sticky 를 받던 vp_path_root_only 판정이 이 경우 조용했다 — M-1). 그래서 바로 위 폴더는 그룹 · 기타 쓰기가 아예 없어야 한다.
#   ③ dbg10 I(D1 — 이제 이 판정을 **아무것도 바꾸기 전에** 한다): 첫 설치라 위 폴더가 아직 없으면(install.sh 가 umask 022 로 mkdir -p 한다) 있는 가장 가까운
#      조상을 ①·② 로 보고, 그 조상에 ACL 이 걸려 있으면(ls 의 '+' — 기본 ACL 은 umask 를 무시하고 새 폴더에 남의 쓰기를 줄 수 있다) 판정하지 못한 것으로 친다.
#      root 만 쓸 수 있는 조상 아래에 root 가 umask 022 로 만든 폴더는 root 만 바꿀 수 있다.
vp_prefix_parent_ok() {
  local parent c m a acl
  VP_PARENT_WHY=""
  parent="$(dirname -- "$1")"
  a="$parent"
  while [[ ! -e "$a" && ! -L "$a" && "$a" != / ]]; do a="$(dirname -- "$a")"; done
  if ! c="$(vp_path_controllers "$a")"; then VP_PARENT_WHY="$(vp_path_controllers_text "$c")"; return 1; fi
  if [[ -n "$c" ]]; then VP_PARENT_WHY="그 길에 root 가 아닌 소유자가 있습니다(uid:gid $c)"; return 1; fi
  if ! m="$(LC_ALL=C stat -L -c '%a' -- "$a" 2>/dev/null)" || ! [[ "$m" =~ ^[0-7]{3,4}$ ]]; then VP_PARENT_WHY="$a 를 확인하지 못했습니다"; return 1; fi
  # 반증 12회차 I L-7: 그 자리(링크를 푼 대상)가 폴더가 아니면(일반 파일 등) 그 사유를 그대로 — 예전에는 '있는 가장 가까운 조상' 이 일반 파일이면 'ACL 이 있어' 로,
  #   바로 위 폴더 자리가 일반 파일이면 통과로 갔다(설치는 그 뒤 mkdir 에서 멈췄다). install.sh 는 맨 앞(vp_prefix_dir_ok)에서 먼저 거른다 — 여기는 방어.
  if [[ ! -d "$a" ]]; then
    VP_PARENT_WHY="$a 가 폴더가 아닙니다(링크를 푼 대상 기준) — 그 아래에 설치 폴더의 위 폴더($parent)를 둘 수 없습니다"
    return 1
  fi
  if (( 8#$m & 8#022 )); then
    VP_PARENT_WHY="$a 를 다른 계정도 쓸 수 있습니다(권한 $m — sticky 여도 설치 폴더는 서비스 계정 소유라 그 계정이 이름을 바꿀 수 있습니다)"
    return 1
  fi
  if [[ "$a" != "$parent" ]]; then
    # 첫 칸은 'drwxr-xr-x' 에 ACL 이면 '+' · SELinux 문맥만 있으면 '.' 가 붙는다(GNU ls) — '.' 는 ACL 이 아니다
    # 반증 11회차 I L1: 그 조상이 링크(/srv/disk → /data)면 링크를 **푼 대상**을 본다(-L) — 위 두 단계(vp_path_controllers · stat -L)도 대상을 본다.
    #   예전 'ls -ld' 는 링크 자체('lrwxrwxrwx')를 보아 대상이 root 0755 · ACL 없음이어도 'ACL 이 있어' 로 멈췄다(사유가 사실과 다르고 안내한 고치는 법으로 풀리지 않았다).
    #   매달린 링크는 맨 위 vp_path_controllers 가 먼저 멈춘다(stat 실패 — 판정하지 못함).
    acl="$(LC_ALL=C ls -ldL -- "$a" 2>/dev/null)" || acl="?"
    acl="${acl%% *}"
    if [[ ! "$acl" =~ ^d[rwxsStT-]{9}\.?$ ]]; then
      VP_PARENT_WHY="$a 에 ACL 이 있어(또는 확인하지 못해 — ls -ldL 첫 칸 '$acl') 그 아래에 새로 만들 위 폴더($parent)를 누가 바꿀 수 있는지 알 수 없습니다"
      return 1
    fi
  fi
  return 0
}

# ── 끝내는 신호 표(반증 13회차 I L13-1 · L13-2 · L13-5) — 잠금을 쥔 부모 · 일하는 자식 · install.sh 교체 구간이 같은 표 하나를 쓴다 ─────────────────────
# signal(7) 의 기본 동작이 '끝냄(Term)' · '코어(Core)' 인 신호 가운데 bash 가 처리기를 걸 수 있는 것 전부:
#   HUP INT QUIT ILL TRAP ABRT BUS FPE USR1 SEGV USR2 PIPE ALRM TERM STKFLT XCPU XFSZ VTALRM PROF IO PWR SYS + 실시간 신호 RTMIN ~ RTMAX.
#   빠지는 것(남긴 것): KILL · STOP(막을 수 없다) · C 라이브러리가 예약한 실시간 신호 32 · 33(bash 가 처리기를 걸지 못한다 — 실측: trap 을 걸어도 그 신호로 끝난다).
#   기본 동작이 무시 · 계속 · 멈춤인 신호(CHLD CONT URG WINCH · TSTP TTIN TTOU)는 셸을 끝내지 않아 표에 없다(멈춘 부모는 잠금을 그대로 쥔다).
#   예전(12회차)에는 부모가 INT · TERM · HUP · QUIT 넷만 견뎌, 그 밖의 신호(USR1 · ALRM · PIPE …) 하나면 부모만 죽고 자식이 잠금 없이 돌았다(L13-1 재현).
#   이름은 이 셸이 아는 것만 넣는다(trap -p 로 확인 — 모르는 이름을 trap 에 넘기면 set -e 셸이 끝난다) · 번호는 kill -l 한 번(하위 셸 하나)으로 얻는다(아키텍처마다 번호가 다르다).
#   ⚠ 동기 결함 신호(SEGV · BUS · ILL · FPE · TRAP · SYS)도 표에 있다 — 밖에서 보낸 것은 막고, bash **자신의 결함**이면 처리기가 같은 자리를 다시 돌 수 있다
#     (bash 결함일 때만 · 잠금이 남는 쪽 — kill -KILL 로 끝낸다).
VP_TERM_SIGNAMES=(); VP_TERM_SIGNUMS=()
VP_CORE_SIGNAMES=' QUIT ILL TRAP ABRT BUS FPE SEGV XCPU XFSZ SYS '
vp_term_sigs_init() {
  local IFS=$' \t\n' s i lo hi out rt=0 names=() nums=()
  VP_TERM_SIGNAMES=(); VP_TERM_SIGNUMS=()
  for s in HUP INT QUIT ILL TRAP ABRT BUS FPE USR1 SEGV USR2 PIPE ALRM TERM STKFLT XCPU XFSZ VTALRM PROF IO PWR SYS; do
    if trap -p "$s" >/dev/null 2>&1; then names+=("$s"); fi
  done
  if trap -p RTMIN >/dev/null 2>&1 && trap -p RTMAX >/dev/null 2>&1; then rt=1; fi
  if (( rt )); then out="$(kill -l "${names[@]}" RTMIN RTMAX 2>/dev/null)" || out=""; else out="$(kill -l "${names[@]}" 2>/dev/null)" || out=""; fi
  read -r -d '' -a nums <<< "$out" || :
  # 번호를 이름마다 하나씩 얻지 못했으면(일어나지 않아야 한다) 표를 비워 둔다 — vp_install_lock 이 잠금을 두지 않고 멈춘다(닫히는 쪽 · 반쯤 찬 표로 돌지 않는다)
  if (( ${#nums[@]} != ${#names[@]} + 2 * rt )); then return 0; fi
  for i in "${nums[@]}"; do [[ "$i" =~ ^[0-9]+$ ]] || return 0; done
  if (( rt )); then i=${#nums[@]}; lo="${nums[i-2]}"; hi="${nums[i-1]}"; nums=("${nums[@]:0:i-2}"); fi
  VP_TERM_SIGNAMES=("${names[@]}"); VP_TERM_SIGNUMS=("${nums[@]}")
  if (( rt )); then
    for (( i = lo; i <= hi; i++ )); do if (( i == lo )); then VP_TERM_SIGNAMES+=(RTMIN); else VP_TERM_SIGNAMES+=("RTMIN+$(( i - lo ))"); fi; VP_TERM_SIGNUMS+=("$i"); done
  fi
  return 0
}
vp_term_sigs_init
# vp_trap_term_sigs <처리> — 표의 신호 전부에 같은 처리를 건다: '-'(기본 동작으로) · ':'(아무것도 하지 않는다 — 부모가 기다리는 동안) ·
#   함수 이름(그 함수를 '<함수> <이름> <번호>' 로 부른다 — vp_sig_stop · install.sh 의 vp_swap_trap). 내장(trap)만 쓴다 — 부모가 잠금 fd 를 쥔 채 부른다.
vp_trap_term_sigs() {
  local h="$1" i
  for i in "${!VP_TERM_SIGNUMS[@]}"; do
    case "$h" in
      -|:) trap -- "$h" "${VP_TERM_SIGNUMS[i]}" ;;
      *) trap -- "$h ${VP_TERM_SIGNAMES[i]} ${VP_TERM_SIGNUMS[i]}" "${VP_TERM_SIGNUMS[i]}" ;;
    esac
  done
}
# vp_sig_stop <이름> <번호> — 자식(실제 설치 · 제거)이 표의 신호를 받았을 때(vp_install_lock 이 자식에 건다 · install.sh 교체 구간 밖).
#   bash 는 그때 돌던 **전경 명령이 끝난 뒤에** 이 처리를 부른다 — 자식에게만 온 신호여도 그 명령(chown -R · restorecon -R · 제거의 rm -rf …)이 끝날 때까지
#   자식이 살아 있고 잠금도 그대로다(반증 13회차 I L13-2: 예전에는 자식 셸만 바로 죽고 그 명령은 잠금 없이 고아로 돌았다 — 다음 실행이 겹칠 수 있었다).
#   알리고 128+번호로 끝난다 — 부모가 같은 신호로 끝난다(vp_exit_like). 이 처리가 시작한 뒤 온 신호는 버린다(':' — 처리를 기본으로 되돌리면 표준 오류가
#   끊긴 채(| tee 가 죽음 등)일 때 알림을 쓰다 SIGPIPE 로 죽어, 보낸 TERM 이 PIPE 로 바뀌었다 — 시험이 고정). 그래서 **이 처리를 시작한 신호의 꼴로 끝나는데,
#   그 신호가 먼저 보낸 신호라는 보장은 없다**(반증 14회차 I L14-5 — 예전 주석의 '첫 신호의 꼴' 은 틀렸다): 돌던 명령이 끝나기를 기다리는 동안 신호가 둘 이상 쌓이면
#   온 차례는 남지 않고 **INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호**의 처리가 먼저 돈다(반증 16회차 I16-3 — 16회차 글 '번호가 낮은 신호부터' 는 HUP(1) 과
#   INT(2) 가 함께 쌓이면 틀렸다). bash 는 전경 명령을 기다리는 동안 INT 만 따로 받아 두었다가 그 명령이 끝나면 INT 처리를 먼저 부르고, 나머지 쌓인 처리는 번호 차례로 돈다
#   (원인은 bash jobs.c wait_for 의 SIGINT 처리로 추정 — 소스는 확인하지 못했다). 재현(bash 5.2.21 · 손자가 exec 를 마친 뒤 자식에게만): 표의 신호 53개 순서쌍 2,756벌 전부 ·
#   셋 205벌 · 간격 0 — 이 규칙과 어긋남 0(예: TERM 뒤 INT → INT · HUP 뒤 INT · INT 뒤 HUP → INT · TERM 뒤 HUP → HUP · USR1 · HUP · TERM → HUP).
#   먼저 온 신호를 셸에서 알 길이 없어 동작이 아니라 글을 고쳤다(ossecDbg13I 가 규칙으로 고정 — HUP · INT 두 차례 포함).
vp_sig_stop() {
  vp_trap_term_sigs ':'
  echo "✖ ${0##*/} 가 신호 $1 을 받아 멈췄습니다(그때 돌던 명령이 끝난 뒤 — 잠금은 그때까지 쥐었습니다). 끝까지 하지 않았습니다 — 무엇이 바뀌었는지 확인한 뒤 다시 실행하세요." >&2 || :
  exit "$(( 128 + $2 ))"   # 따옴표 — 처리가 불린 자리의 IFS 에 숫자가 있으면(local IFS=1 인 함수 안) 끝 코드가 쪼개져 exit 가 2 · 1 로 끝났다(반증 14회차 I 관찰)
}
# vp_exit_like <끝 코드> — 부모(잠금을 쥔 셸)가 자식의 끝 코드로 끝난다. 그 코드가 128+n 이고 n 이 코어를 남기지 않는 끝내는 신호(표 · KILL)면 표의 처리를 풀고
#   **같은 신호로 스스로 끝난다** — 부르는 셸이 '신호로 끝남' 으로 본다(반증 13회차 I L13-5: 예전에는 부모의 trap 이 Ctrl-C 를 받아 130 으로 '정상 종료' 해,
#   install.sh 를 차례로 부르는 스크립트가 멈추지 않고 다음 줄로 갔다 — bash 는 자식이 신호로 죽었을 때만 함께 멈춘다). 셸의 끝 코드($?)는 예전처럼 128+n 이다.
#   코어를 남기는 신호(QUIT · SEGV · ABRT …)는 다시 보내지 않고 128+n 으로 끝난다(부모 bash 가 코어를 남긴다). 자식이 정상 종료로 128+n 을 낸 경우도 같은 꼴이다(셸로는 가를 수 없다).
#   내장(kill · trap · exit)만 쓴다 — 부모가 잠금 fd 를 쥔 채 부른다. 그 신호를 처음부터 무시로 물려받은 셸이면 kill 이 끝내지 못해 128+n 으로 끝난다.
vp_exit_like() {
  local rc="$1" n i
  if (( rc > 128 )); then
    n=$(( rc - 128 ))
    if (( n == 9 )); then kill -9 "$BASHPID"; fi
    for i in "${!VP_TERM_SIGNUMS[@]}"; do
      if [[ "${VP_TERM_SIGNUMS[i]}" == "$n" && "$VP_CORE_SIGNAMES" != *" ${VP_TERM_SIGNAMES[i]} "* ]]; then vp_trap_term_sigs -; kill -"$n" "$BASHPID"; fi
    done
  fi
  exit "$rc"
}

# vp_install_lock <이 스크립트 경로> <처음 인자…> — install.sh · uninstall.sh 를 한 번에 하나만 돌린다(dbg10 I L1: 두 설치가 겹치면 나중 쪽의 5) 소유 변경이 먼저 쪽의
#   root 전용 작업 폴더를 서비스 계정에 넘겼다 — 교체 구조의 전제가 깨진다). 0 = 잡혔다(자식) · 1 = 못 잡았다(사유를 알렸다 — 부르는 쪽이 아무것도 바꾸지 않고 멈춘다) ·
#   잠금을 잡은 쪽(부모)은 돌아오지 않는다(자식의 끝 코드로 끝난다).
#   반증 12회차 I — 구조를 다시 설계(사용자 결정 2 'root 전용 폴더 안으로'): 잠금은 10회차 L1 → 11회차 I-M1 → N1 → 12회차 L-1 · L-2 · L-3 으로 회차마다 고친 줄이
#   새 결함을 만들었다(옛 0644 파일을 지우고 새로 · 쥔 root 찾기 · 경로 대조 재시도 · 잠금 fd 를 자식이 물려받음). 그 갈래를 모두 걷어 내고 이 불변식만 남긴다
#   (반증 13회차 I — 구조는 그대로 두고 가장자리를 닫음: ① 바로 위 폴더 sticky · 잠금 파일 소유 · 실패 사유 · ④ 신호 표 · 자식의 신호 처리 · 신호로 끝난 꼴):
#   ① 자리 — root 전용 폴더 VP_INSTALL_LOCK_DIR(/run/vmware-portal-install — root 소유 · 그룹/기타 · 특수 비트 없음) 안의 install.lock(root 소유 · 그룹/기타 권한 없음).
#      폴더를 지나갈 수 있는 계정이 root 뿐이라 다른 계정은 파일 권한과 상관없이 그 파일을 열 수도 쥘 수도 없다(옛 I-M1 · L-1 의 길이 없다).
#      폴더의 위 길(/run)이 root 전용이 아니면(vp_path_controllers — **바로 위 폴더는 sticky 여도 안 된다**: sticky 면 다른 계정이 그 이름을 먼저 만들 수 있다) ·
#      폴더가 링크 · 폴더 아님 · 남의 소유 · 넓은 권한이면 · 잠금 파일이 링크 · 일반 파일 아님 · 남의 소유 · 그룹/기타 권한이면 열지 않고 멈춘다.
#      바로잡으라 하지 않는다 — root 말고는 그렇게 만들 수 없는 상태라 관리자가 확인하고, 다른 계정이 그 안의 파일을 이미 열었을 수 있어(권한을 고쳐도 연 fd 는 남아
#      잠금을 쥔다 — 반증 13회차 I L13-4 재현) **폴더째 치우는** 것만 안내한다. 만들지 못했으면(읽기 전용 · 가득 참 …) mkdir 이 알린 사유를 그대로 싣는다(L13-3).
#   ② 이 스크립트들은 잠금 폴더 · 파일을 **지우지도 · 옮기지도 · 비우지도 않는다**(남은 것은 재부팅 때 /run 과 함께 사라진다). 그래서 그 자리를 여는 실행은 모두 같은 inode 를
#      다투고 flock -n 이 하나만 통과시킨다 — 세 실행이 겹쳐도 지우기 · 바꿔 넣기 경합이 생길 자리가 없다(옛 L-2 · N1 · '경로 대조 재시도' 가 필요 없다).
#   ③ 잠금 fd 는 **부모 하나만** 쥔다 — 잠금을 잡은 셸은 아무 일도 하지 않고, 같은 스크립트를 같은 인자로 자식으로 다시 실행해(자식에게는 잠금 fd 를 닫아 넘긴다) 끝나기를
#      기다린 뒤 그 끝 코드로 끝난다. 설치 · 제거는 자식이 하므로 자식과 그 아래(runuser · setpriv · systemctl · node · 대역 …)는 잠금 fd 를 갖지 않는다 — 보안 서비스 계정으로
#      내려간 프로세스가 fd 를 가져가 잠금을 붙잡거나 파일에 쓰던 길(옛 L-3)이 없고, 잠금은 정확히 부모가 끝날 때(= 자식이 끝날 때) 풀린다. 부모가 잠금을 연 뒤 부르는
#      바깥 명령은 flock(잡기) 하나뿐이다(vp_trap_term_sigs · vp_exit_like 는 내장만 — 시험이 함수 본문을 대조한다).
#   ④ 부모는 **끝내는 신호 표 전부**(VP_TERM_SIGNUMS — 위 표)를 받아도 자식이 끝날 때까지 기다린다(trap ':' — 처리기는 exec 에서 기본으로 돌아가 자식에게는 넘어가지 않는다) —
#      잠금이 자식보다 먼저 풀리지 않는다. 부모에게만 보낸 신호는 부모를 끝내지 않고(버려진다) 끝은 자식을 따른다(자식이 신호로 끝났으면 같은 신호로 — vp_exit_like · L13-5).
#      막지 못하는 것: SIGKILL · 예약 실시간 신호 32 · 33(root 만 보낼 수 있다 — 그때는 자식이 잠금 없이 끝까지 돈다 · 남긴 것).
#      자식은 같은 표에 vp_sig_stop 을 건다 — 자식에게만 온 신호도 그때 돌던 명령이 끝난 뒤에야 자식을 끝낸다(고아 명령 없이 · 잠금은 그때까지 — L13-2).
#   ⑤ 자식은 부모가 둔 환경 표지(부모 pid:fd)를 스크립트 맨 앞에서 읽어 지우고(VP_LOCK_HELD_BY — 자식이 부르는 프로그램에 넘기지 않는다), 그 pid 가 제 부모이고
#      그 프로세스의 그 fd 가 잠금 파일(장치:inode)일 때만 잡힌 것으로 본다 — 아니면 멈춘다(닫히는 쪽 · 스스로 잡으러 가지 않는다).
#   ⑥ 옛 자리(/run/vmware-portal-install.lock — v3.87.4 의 잠금)는 열지도 지우지도 않는다(그 파일을 다루던 판정이 I-M1 · L-1 · L-2 의 뿌리였다 · 운영 서버에 남은 것은 root 0600).
#      그 판이 이 판과 같은 순간에 함께 돌면 서로 막지 않는다(남긴 것 — 두 판을 동시에 돌리는 관리자 조작이 필요하다).
VP_INSTALL_LOCK_DIR=/run/vmware-portal-install
vp_install_lock() {
  local self="$1" d="$VP_INSTALL_LOCK_DIR" up f c m um mkerr rc=0 held="${VP_LOCK_HELD_BY:-}" hp hfd
  shift
  f="$d/install.lock"; up="$(dirname -- "$d")"
  # ⑤ 자식 — 부모가 정말 이 잠금 파일을 열고 있는가(/proc 의 그 fd 와 장치:inode 대조 · 파일을 열지 않는다) · 맞으면 ④ 자식의 신호 처리를 걸고 돌아간다
  if [[ -n "$held" ]]; then
    hp="${held%%:*}"; hfd="${held#*:}"
    if [[ "$hp" =~ ^[0-9]+$ && "$hfd" =~ ^[0-9]+$ && "$hp" == "$PPID" ]] && [[ "/proc/$hp/fd/$hfd" -ef "$f" ]]; then vp_trap_term_sigs vp_sig_stop; return 0; fi
    echo "✖ 잠금을 쥔 부모 실행을 확인하지 못했습니다(환경 VP_INSTALL_LOCK_HELD · 부모 pid $PPID) — 아무것도 바꾸지 않고 멈춥니다." \
         "그 값을 환경에 둔 채 실행했다면 지우고(unset VP_INSTALL_LOCK_HELD) 다시 실행하세요." >&2
    return 1
  fi
  if ! command -v flock >/dev/null 2>&1; then
    echo "✖ flock(util-linux)이 없어 설치 · 제거가 겹치지 않게 막을 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다(dnf install util-linux)." >&2; return 1
  fi
  # ④ 끝내는 신호 표가 비었으면(이 셸에서 번호를 얻지 못함) 부모가 신호를 견딜 수 없다 — 잠금을 두지 않고 멈춘다(닫히는 쪽)
  if (( ${#VP_TERM_SIGNUMS[@]} == 0 )); then
    echo "✖ 이 셸에서 끝내는 신호 표(kill -l)를 만들지 못해 잠금을 쥔 실행이 신호를 견디게 할 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다(bash 로 실행하세요)." >&2; return 1
  fi
  # ① 자리 — 위 길(/run)은 root 전용(바로 위 폴더는 sticky 도 안 됨) · 폴더는 없으면 root 0700 으로 만들고(mkdir 은 있던 것을 바꾸지 않는다) 있던 것은 lstat 으로 본다
  c=""
  if ! c="$(vp_path_controllers "$up")"; then
    echo "✖ 잠금 폴더 자리($up)를 판정하지 못해 잠금을 두지 않습니다 — $(vp_path_controllers_text "$c"). 아무것도 바꾸지 않고 멈춥니다." >&2; return 1
  fi
  if [[ -n "$c" ]]; then
    echo "✖ 잠금 폴더 자리($up)의 길에 root 가 아닌 소유자가 있어(uid:gid $c) 잠금을 두지 않습니다 — 그 계정이 잠금 자리를 바꿀 수 있습니다. 아무것도 바꾸지 않고 멈춥니다." >&2; return 1
  fi
  if ! m="$(LC_ALL=C stat -L -c '%a' -- "$up" 2>/dev/null)" || ! [[ "$m" =~ ^[0-7]{3,4}$ ]] || (( 8#$m & 8#022 )); then
    echo "✖ 잠금 폴더 자리($up)를 다른 계정도 쓸 수 있습니다(권한 ${m:-확인 못 함} — sticky 여도 다른 계정이 잠금 폴더 이름을 먼저 만들 수 있다) — 잠금을 두지 않습니다. 아무것도 바꾸지 않고 멈춥니다." >&2; return 1
  fi
  if [[ ! -e "$d" && ! -L "$d" ]]; then
    um="$(umask)"; umask 077
    if ! mkerr="$(mkdir -m 0700 -- "$d" 2>&1)" && [[ ! -e "$d" && ! -L "$d" ]]; then
      umask "$um"
      mkerr="${mkerr//$'\n'/ }"
      echo "✖ 잠금 폴더($d)를 만들지 못했습니다(${mkerr:0:300}) — 아무것도 바꾸지 않고 멈춥니다. 그 사유(mkdir 이 알린 것)를 고친 뒤 다시 실행하세요." >&2; return 1
    fi
    umask "$um"
  fi
  if [[ -L "$d" || ! -d "$d" ]]; then
    echo "✖ 잠금 폴더($d)가 링크이거나 폴더가 아닙니다 — 이 스크립트가 둔 것이 아닙니다. 확인해 치운 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다." >&2; return 1
  fi
  if ! m="$(LC_ALL=C stat -c '%u %a' -- "$d" 2>/dev/null)" || ! [[ "$m" =~ ^0\ [0-7]{3,4}$ ]] || (( 8#${m#* } & 8#7077 )); then
    echo "✖ 잠금 폴더($d)가 root 소유 · 그룹/기타 권한 없음(0700)이 아닙니다(소유 uid · 권한: ${m:-확인 못 함}) — 다른 계정이 그 안의 잠금 파일을 열었을 수 있어 쓰지 않습니다." \
         "권한을 고치지 말고(이미 연 프로세스가 잠금을 계속 쥔다) 도는 install.sh · uninstall.sh 가 없는지 확인한 뒤 폴더째 치우고(rm -rf -- $d) 다시 실행하세요. 아무것도 바꾸지 않았습니다." >&2; return 1
  fi
  # 그 폴더 안은 root 만 만들 수 있다 — 링크 · FIFO 등(열다가 멈출 수 있다) · 남의 소유 · 그룹/기타 권한은 이 스크립트가 둔 것이 아니라 열지 않는다
  if [[ -L "$f" ]] || { [[ -e "$f" ]] && [[ ! -f "$f" ]]; }; then
    echo "✖ 잠금 파일($f)이 링크이거나 일반 파일이 아닙니다 — 이 스크립트가 둔 것이 아닙니다. 확인해 치운 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다." >&2; return 1
  fi
  if [[ -e "$f" ]] && { ! m="$(LC_ALL=C stat -c '%u %a' -- "$f" 2>/dev/null)" || ! [[ "$m" =~ ^0\ [0-7]{3,4}$ ]] || (( 8#${m#* } & 8#7077 )); }; then
    echo "✖ 잠금 파일($f)이 root 소유 · 그룹/기타 권한 없음이 아닙니다(소유 uid · 권한: ${m:-확인 못 함}) — 이 스크립트가 둔 것이 아닙니다(다른 계정이 열었을 수 있다)." \
         "도는 install.sh · uninstall.sh 가 없는지 확인한 뒤 잠금 폴더째 치우고(rm -rf -- $d) 다시 실행하세요. 아무것도 바꾸지 않았습니다." >&2; return 1
  fi
  um="$(umask)"; umask 077
  if ! exec {VP_LOCK_FD}>>"$f"; then
    umask "$um"
    echo "✖ 잠금 파일($f)을 열지 못했습니다(사유는 바로 위 bash 오류 줄) — 아무것도 바꾸지 않고 멈춥니다." >&2; return 1
  fi
  umask "$um"
  # ② · ③ 잠금 — 이 아래에서 잠금 fd 를 받는 바깥 명령은 flock 하나 · 자식은 fd 를 닫아 받는다
  if ! flock -n "$VP_LOCK_FD"; then
    exec {VP_LOCK_FD}>&-
    echo "✖ 다른 install.sh 또는 uninstall.sh 가 지금 돌고 있습니다(잠금 $f) — 그 실행이 끝난 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다." >&2
    # 반증 14회차 I L14-2: 예전 안내(lslocks | grep vmware-portal-install)는 아무것도 보여 주지 않았다 — 잠금은 바깥 명령 flock 이 걸어 커널이 그 flock 의 pid(곧 끝남)를
    #   적고, lslocks 는 그 pid 의 fd 표로 경로를 찾다 못 찾아 '(unknown) … /…' 로만 낸다(util-linux 2.39 재현 · Rocky 9 의 2.37 도 같은 원리로 추정). 잠금 fd 를 쥔 것은
    #   잡은 셸(부모)이라 fd 표(/proc/<pid>/fd)에서 그 파일을 가리키는 프로세스를 찾는다 — 끝의 * 는 폴더가 치워진 뒤의 ' (deleted)' 꼴까지 받는다(시험이 쥔 동안 실제로 돌려 본다).
    #   반증 16회차 I16-2: 예전 안내 'find /proc/[0-9]*/fd -lname … 2>/dev/null' 은 root 셸에서만 맞았다 — 흔한 실행은 'sudo ./install.sh' 라 이 알림을 본 셸은 일반 계정이고,
    #   그 셸에 붙이면 남의 /proc/<pid>/fd 를 읽지 못한 오류를 2>/dev/null 이 숨겨 0줄(쥔 실행이 없다고 읽힌다) · 문서의 'sudo find /proc/[0-9]*/fd …' 도 글롭을 부르는 계정의
    #   셸이 펼쳐 /proc 가 hidepid 면 0줄이었다(재현). 이제 sudo 로 · 글롭은 따옴표 안의 -path 로(find 가 root 로 맞춰 본다 — 부르는 셸의 /proc 보기와 무관) · 오류는 숨기지 않는다
    #   (-ignore_readdir_race 는 도중에 끝난 프로세스의 '없음' 만 숨긴다 — 권한 오류는 그대로 보인다). 0줄의 뜻도 함께 말한다.
    echo "  (돌고 있는 것: ps -ef | grep -E 'install\\.sh|uninstall\\.sh' · 잠금을 쥔 프로세스는 root 로 찾습니다 — sudo find /proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '/proc/[0-9]*/fd/*' -lname '$f*' — 나온 /proc/<pid>/fd/<n> 의 <pid> 가 잠금을 잡은 셸입니다(ps -fp <pid>) · sudo 없이 일반 계정으로 돌리면 남의 프로세스를 읽지 못해(Permission denied) 찾지 못합니다 · 권한 오류 없이 아무것도 나오지 않으면 잠금을 쥔 실행이 없습니다)" >&2
    return 1
  fi
  # ④ 부모는 자식이 끝날 때까지 기다린다(표의 신호를 받아도 — trap 은 자식이 끝난 뒤 돈다) · 자식이 신호로 끝났으면 같은 신호로 끝난다
  vp_trap_term_sigs ':'
  VP_INSTALL_LOCK_HELD="$BASHPID:$VP_LOCK_FD" "$BASH" -- "$self" "$@" {VP_LOCK_FD}>&- || rc=$?
  vp_exit_like "$rc"
}

# vp_unit_tmp_name <단위 파일> — install.sh 의 vp_unit_render 가 mktemp 에 넘기는 임시 파일 이름 틀: 같은 폴더 · 숨김 · **고유 표지 'vp-tmp'** + mktemp 의 6자.
#   반증 12회차 I L-6: 11회차 판의 틀(.<단위>.XXXXXX)은 '점 + 단위 이름 + 점 + 6자' 라 관리자의 숨김 사본(.vmware-portal.service.backup · .rpmnew)과 이름으로 가를 수 없었고,
#   정리가 그것을 지웠다. 이름 틀은 이 함수 하나 — 만드는 쪽(vp_unit_render)과 치우는 쪽(vp_unit_tmp_sweep)이 함께 쓴다.
vp_unit_tmp_name() { printf '%s/.%s.vp-tmp.XXXXXX' "$(dirname -- "$1")" "${1##*/}"; }
# vp_unit_tmp_sweep <단위 파일> — vp_unit_render 가 그 단위 자리 옆에 만드는 임시 파일(vp_unit_tmp_name)이 지난 실행에서 남았으면 지운다(반증 11회차 I L7).
#   mktemp 와 mv -T 사이에 신호 · 전원이 끊기면 그 파일이 남았고 다음 실행 · 제거가 치우지 않았다(systemd 는 숨김 파일을 단위로 읽지 않아 동작 영향은 없다 — 문서 근거).
#   반증 12회차 I L-6: 지우는 것은 **정확한 꼴**(점 + 단위 이름 + '.vp-tmp.' + mktemp 의 영숫자 6자) · 링크가 아닌 일반 파일만 · 지운 것을 알린다.
#   지난 판(v3.87.4 · 11회차 판)의 꼴(.<단위>.XXXXXX)은 관리자 사본과 가를 수 없어 **지우지 않고 알리기만** 한다 — mktemp 의 꼴(영숫자 6자 · 대문자나 숫자가 하나라도)일 때만
#   (.backup · .rpmnew 같은 소문자 단어는 알리지도 않는다 — 소문자 6자로만 된 mktemp 이름은 놓친다: 알림만 놓치는 쪽).
#   install.sh(렌더 직전)와 uninstall.sh(단위를 지울 때)가 이 함수 하나를 쓴다.
vp_unit_tmp_sweep() {
  local u="$1" d n s b
  d="$(dirname -- "$u")"; n="${u##*/}"
  for s in "$d/.$n.vp-tmp."??????; do
    b="${s##*/}"; b="${b#".$n.vp-tmp."}"
    [[ "$b" =~ ^[A-Za-z0-9]{6}$ && -f "$s" && ! -L "$s" ]] || continue
    if rm -f -- "$s"; then echo "==> 지난 실행이 남긴 단위 임시 파일을 지웠습니다: $s"; fi
  done
  for s in "$d/.$n."??????; do
    b="${s##*/}"; b="${b#".$n."}"
    [[ "$b" =~ ^[A-Za-z0-9]{6}$ && "$b" =~ [A-Z0-9] && -f "$s" && ! -L "$s" ]] || continue
    echo "⚠ 지난 판이 단위를 쓰다 남겼을 수 있는 임시 파일이 있습니다: $s — 이름만으로는 관리자 사본과 가를 수 없어 지우지 않았습니다(systemd 는 숨김 파일을 단위로 읽지 않습니다). 필요 없으면 확인한 뒤 직접 지우세요."
  done
  return 0
}

# vp_sel_spec <prefix> — semanage fcontext 에 넘기는 그 설치 폴더의 경로 규칙(정규식 — 'prefix(/.*)?').
#   반증 11회차 I L7: 예전에는 "${PREFIX}(/.*)?" 를 그대로 넘겨 --prefix 의 '.' 이 정규식의 '아무 글자' 가 됐다(/data/my.portal 규칙이 /data/myXportal 에도 맞음 —
#   SELinux 서버에서 이웃 경로의 기본 라벨이 usr_t 가 될 수 있었다). --prefix 에 쓸 수 있는 글자(vp_check_prefix — 영숫자 . _ - /) 가운데 정규식 뜻이 있는 것은 '.' 뿐이라
#   '.' 만 '\.' 로 바꾼다. install.sh(등록 · 안내) · uninstall.sh(지우기)가 이 함수 하나를 쓴다.
vp_sel_spec() {
  local p="$1"
  p="${p//./\\.}"
  printf '%s(/.*)?' "$p"
}

# vp_policy_reader <후보 node>… — root 로 portal.env 를 읽을 때 실행해도 되는 node 하나(v2.744 최종 수정분 검토 VERIFY-02).
#   후보 가운데 **길 전체가 root 전용**(vp_path_controllers 가 비-root 소유자 없이 판정)이고 실행할 수 있는 첫 node 를 돌려준다. 없으면 빈 값 —
#   호출부는 node 없이(vp_safe_read 의 시한 있는 한 번 열기) 읽는다. 예전에는 서비스 계정이 바꿀 수 있는 옛 설치본 node 를 정책 한 줄을
#   읽으려고 root 로 실행했다(--skip-signature-check 로 도구를 실행하지 않는 경로에서도).
vp_policy_reader() {
  local n c
  for n in "$@"; do
    [[ -n "$n" && -x "$n" ]] || continue
    if c="$(vp_path_controllers "$n")" && [[ -z "$c" ]]; then printf '%s' "$n"; return 0; fi
  done
  return 0
}

# vp_root_read <파일> <node> [사본 경로] — root 로 도는 확인이 서비스 계정이 쓸 수 있는 파일을 **한 번만** 연다(v2.744 최종 검토 — RZ-REV-03 의 형제).
#   `[[ -f && ! -L ]]` 로 확인한 뒤 bash 로 다시 열면 그 사이에 FIFO 로 바꿔 root 를 무기한 매달리게 하거나(열기가 막힌다) 링크로 바꿔
#   따라가게 할 수 있다. node 가 O_NOFOLLOW·O_NONBLOCK·O_NOCTTY 로 한 번 열고, 연 fd 로 일반 파일·하드 링크 없음·크기 상한을 본 뒤 그 fd 에서 읽는다.
#   ⚠ node 는 **root 로 실행해도 되는 것**만 넘긴다(root 소유 확인 사본 · 길 전체가 root 전용인 node — vp_policy_reader). 이 함수가 그 node 를 실행한다.
#   stdout 첫 줄 = '<소유 uid> <권한 8진>'. 사본 경로를 주면 내용은 그 파일(새로 만든다 — O_EXCL)에, 안 주면 첫 줄 뒤에 그대로 싣는다.
#   반환 0 = 읽음 · 10 = 일반 파일이 아님(링크·FIFO·폴더·장치·소켓·하드 링크·상한 초과) · 11 = 파일 없음 ·
#        12 = 그 밖의 열기·읽기·사본 쓰기 오류(권한 없음 EACCES · 경로 중간이 폴더가 아님 ENOTDIR 등 — v2.744 최종 수정분 검토 VERIFY-04:
#             예전에는 10 으로 접어 '링크·FIFO·장치' 라는 틀린 원인을 말했다) · 3 = node 없음(실행 불가) · 그 밖 = node 비정상 종료.
#   실패(10·11·12)면 stdout 에 사유 한 마디 — 'link' · 'notreg' · 'nlink:<수>' · 'size:<바이트>' · 'absent' · 'open:<코드>' · 'io:<코드>' · 'dst:<코드>'.
vp_root_read() {
  local f="$1" node="$2" out="${3:-}" r=0
  [[ -n "$node" && -x "$node" ]] || return 3
  "$node" -e 'const fs=require("fs"),C=fs.constants;const a=process.argv.slice(1);const src=a[0],max=Number(a[1]),out=a[2]||"";
const q=(m,c)=>{process.stdout.write(String(m));process.exit(c)};
let fd,st,buf,off=0;
try{fd=fs.openSync(src,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK|C.O_NOCTTY)}catch(e){const c=e.code||"error";
if(c==="ENOENT")q("absent",11);if(c==="ELOOP")q("link",10);if(c==="ENXIO"||c==="EISDIR"||c==="EAGAIN"||c==="EWOULDBLOCK")q("notreg",10);q("open:"+c,12)}
try{st=fs.fstatSync(fd)}catch(e){q("io:"+(e.code||"error"),12)}
if(!st.isFile())q("notreg",10);if(st.nlink!==1)q("nlink:"+st.nlink,10);if(!(st.size<=max))q("size:"+st.size,10);
try{buf=Buffer.alloc(st.size);while(off<st.size){const n=fs.readSync(fd,buf,off,st.size-off,off);if(n<=0)break;off+=n}}catch(e){q("io:"+(e.code||"error"),12)}
const head=st.uid+" "+(st.mode&0o7777).toString(8)+"\n";
if(out){try{const o=fs.openSync(out,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o644);fs.writeSync(o,buf,0,off);fs.closeSync(o)}catch(e){q("dst:"+(e.code||"error"),12)}process.stdout.write(head)}
else{process.stdout.write(head);process.stdout.write(buf.subarray(0,off))}' "$f" "${VP_ROOT_READ_MAX_BYTES:-16777216}" ${out:+"$out"} || r=$?
  return $r
}

# vp_safe_read <파일> [node] [권한을 내릴 uid:gid] — 서비스 계정이 쓸 수 있는 파일을 **한 번만** 열어 읽는다(v2.744 최종 수정분 검토 VERIFY-03·06).
#   node 를 주면 vp_root_read 다. node 가 없거나(3) 비정상 종료하면 예전처럼 '확인 뒤 bash 로 다시 열기'(시한 없음 — 그 사이 FIFO 로 바꾸면
#   root 가 무기한 매달렸다)를 하지 않고, lstat 확인 뒤 **시한(VP_ROOT_READ_TIMEOUT 초, 기본 10) 안에서** bash 가 한 번 열고 연 fd 의
#   종류·링크 수·inode(지금 그 경로에 있는 파일과 같은가 — 링크로 바꿔치기했으면 다르다)·크기를 본 뒤 그 fd 에서 읽는다.
#   uid:gid 를 주면(root 일 때만 뜻이 있다) 그 시한 있는 읽기를 그 계정 권한으로 한다 — root 가 서비스 계정 경로를 직접 열지 않게.
#   ⚠ 정직한 한계: node 없는 경로는 bash 의 열기가 링크를 따라간다 — 확인(lstat)과 열기 사이에 timeout·하위 셸·bash 기동이 끼어 있어
#     창이 수십 ms 다(VB 검토 strace 실측 33.7ms — strace 부하 포함). 그 사이 링크로 바꾸면 그 대상을 한 번 연 뒤 inode 가 달라 버리고
#     (내용은 쓰지 않는다), FIFO 를 가리키는 링크면 열기가 시한까지 기다린다. 그래서 node 를 쓸 수 있으면 언제나 node 쪽(vp_root_read)을 쓴다 —
#     root 가 이 폴백을 직접 여는 것은 root 로 실행할 node 가 하나도 없는 경우뿐이다(옛 설치본 node 를 권한 내려 실행할 수 없는 root 분기).
#   stdout·반환은 vp_root_read 와 같다(+ 124 = 시한 초과 · 사유 'open:no-timeout'(timeout 명령 없음)·'open:no-drop'(권한을 내릴 수 없음)).
vp_safe_read() {
  local f="$1" node="${2:-}" as="${3:-}" out="" r=0 err="" u="" max="${VP_ROOT_READ_MAX_BYTES:-16777216}" secs="${VP_ROOT_READ_TIMEOUT:-10}"
  local -a pre=()
  if [[ -n "$node" ]]; then
    if out="$(vp_root_read "$f" "$node")"; then printf '%s' "$out"; return 0; else r=$?; fi
    case "$r" in 10|11|12) printf '%s' "$out"; return "$r" ;; esac
    # 3 = node 를 실행할 수 없다 · 그 밖 = node 비정상 종료 — 아래 시한 있는 한 번 열기로(사유는 호출부가 묻지 않는다)
  fi
  [[ "$max" =~ ^[0-9]+$ ]] || max=16777216
  [[ "$secs" =~ ^[1-9][0-9]*$ ]] || secs=10
  if ! err="$(LC_ALL=C stat -c '%F' -- "$f" 2>&1)"; then
    case "$err" in
      *"No such file"*) printf 'absent'; return 11 ;;
      *"Not a directory"*) printf 'open:ENOTDIR'; return 12 ;;
      *"Permission denied"*) printf 'open:EACCES'; return 12 ;;
      *) printf 'open:stat'; return 12 ;;
    esac
  fi
  case "$err" in
    symbolic*) printf 'link'; return 10 ;;
    regular*) ;;
    *) printf 'notreg'; return 10 ;;
  esac
  if ! command -v timeout >/dev/null 2>&1; then printf 'open:no-timeout'; return 12; fi
  if [[ -n "$as" && "$(id -u)" == 0 ]]; then
    # G2 후속 반증 3회차 T-8: 내린 읽기 프로세스에는 root 셸의 환경을 넘기지 않는다(PATH 만 — 값이 비밀이 아닌 것 · 지역 고정으로 stat 출력도 C 로)
    #   반증 11j P2(재현): 셸의 PATH 로 확인하고 timeout 이 '내보낸' PATH 로 다시 찾았다 — PATH 를 내보내지 않은 셸에서 127 이거나 확인하지 않은 다른 파일(기본 경로)을
    #   불렀다. vp_abs_tool(vp_as_user 와 같은 판정 하나)로 찾은 절대 경로를 넘긴다.
    local vpd=""
    if vpd="$(vp_abs_tool setpriv)"; then pre=("$vpd" --reuid="${as%%:*}" --regid="${as##*:}" --clear-groups -- /usr/bin/env -i PATH="${PATH-}")
    elif vpd="$(vp_abs_tool runuser)" && u="$(getent passwd "${as%%:*}" | cut -d: -f1)" && [[ -n "$u" ]]; then pre=("$vpd" -u "$u" -- /usr/bin/env -i PATH="${PATH-}")
    else printf 'open:no-drop'; return 12
    fi
  fi
  r=0
  ( cd / && exec timeout -k 2 "$secs" "${pre[@]}" bash -c 'f=$1; max=$2
if ! exec 3<"$f"; then if [ -r "$f" ]; then printf "open:error"; else printf "open:EACCES"; fi; exit 12; fi
a=$(LC_ALL=C stat -L -c "%d:%i %u %a %h %s %F" /dev/fd/3 2>/dev/null) || { printf "io:stat"; exit 12; }
b=$(stat -c "%d:%i" -- "$f" 2>/dev/null) || { printf "notreg"; exit 10; }
read -r id uid mode nl sz typ <<< "$a"
case "$typ" in regular*) ;; *) printf "notreg"; exit 10 ;; esac
[ "$id" = "$b" ] || { printf "notreg"; exit 10; }
[ "$nl" = 1 ] || { printf "nlink:%s" "$nl"; exit 10; }
[ "$sz" -le "$max" ] || { printf "size:%s" "$sz"; exit 10; }
printf "%s %s\n" "$uid" "$mode"
head -c "$max" <&3' _ "$f" "$max" 2>/dev/null ) || r=$?
  return $r
}

# vp_root_read_text <파일> <반환 코드> <사유 한 마디> — vp_root_read·vp_safe_read 실패를 **실제 원인**대로 말한다(v2.744 최종 수정분 검토 VERIFY-04).
vp_root_read_text() {
  local f="$1" rc="$2" why="${3:-}" c=""
  case "$rc:$why" in
    10:link) printf '%s 는 심볼릭 링크라 따라가 읽지 않습니다' "$f" ;;
    10:nlink:*) printf '%s 는 하드 링크라(링크 수 %s) 읽지 않습니다' "$f" "${why#nlink:}" ;;
    10:size:*) printf '%s 가 크기 상한(%s바이트)을 넘어(%s바이트) 읽지 않습니다' "$f" "${VP_ROOT_READ_MAX_BYTES:-16777216}" "${why#size:}" ;;
    10:*) printf '%s 가 일반 파일이 아니거나(FIFO·폴더·장치·소켓) 확인 사이에 바뀌어 읽지 않습니다' "$f" ;;
    12:open:no-timeout) printf 'timeout 명령이 없어 %s 를 시한 없이 열지 않습니다' "$f" ;;
    12:open:no-drop) printf 'setpriv·runuser 가 없어(PATH 의 절대 경로 항목에서 찾지 못했거나 찾기 판정 vp_abs_tool 이 실패) 권한을 내려 %s 를 열 수 없습니다 — root 로 열지 않습니다' "$f" ;;
    12:open:*)
      c="${why#open:}"
      case "$c" in
        EACCES|EPERM) printf '%s 를 열 권한이 없습니다(%s — 이 계정은 그 파일이나 폴더를 읽을 수 없습니다)' "$f" "$c" ;;
        ENOTDIR) printf '%s 의 경로 중간이 폴더가 아니라 열 수 없습니다(ENOTDIR)' "$f" ;;
        ENAMETOOLONG) printf '%s 의 경로가 너무 길어 열 수 없습니다(ENAMETOOLONG)' "$f" ;;
        *) printf '%s 를 열지 못했습니다(%s)' "$f" "$c" ;;
      esac ;;
    12:io:*) printf '%s 를 읽는 중 오류가 났습니다(%s)' "$f" "${why#io:}" ;;
    12:dst:*) printf '%s 의 사본을 쓰지 못했습니다(%s)' "$f" "${why#dst:}" ;;
    124:*|137:*) printf '%s 를 읽는 데 시한(%s초)을 넘겨 끊었습니다(확인 사이에 FIFO 등으로 바뀌었을 수 있다)' "$f" "${VP_ROOT_READ_TIMEOUT:-10}" ;;
    *) printf '%s 를 읽지 못했습니다(코드 %s)' "$f" "$rc" ;;
  esac
}

# vp_root_env_policy <config_dir> [node] — portal.env 의 UPGRADE_SIGNATURE_POLICY 를 **root 소유이고 그룹·기타가 쓸 수 없는 파일일 때만** 돌려준다.
#   연 파일(fd)의 소유자·권한을 보므로 확인 뒤 바꿔치기가 끼어들지 않는다. 믿을 수 없으면 값을 쓰지 않고 한 줄 알린다(stderr).
#   v2.744: 한 번만 연다(vp_safe_read — node 가 있으면 vp_root_read, 없거나 비정상 종료면 시한 있는 한 번 열기).
#   v2.744(최종 수정분 검토 VERIFY-05): 권한도 본다 — root 소유라도 그룹·기타가 쓸 수 있으면(root:vmportal 0660 등) 서비스 계정이 정책을
#     warn 으로 낮출 수 있었다. 형제 vp_stage_trust_copy · install.sh vp_rma_env_request 와 같은 '& 022' 판정이다.
#   ⚠ node 는 root 로 실행해도 되는 것만 넘긴다(vp_policy_reader) — 이 함수가 그 node 를 실행한다.
vp_root_env_policy() {
  local f="$1/portal.env" node="${2:-}" res="" rc=0 st="" uid="" mode="" body="" v="" re=$'(^|\n)UPGRADE_SIGNATURE_POLICY='
  if res="$(vp_safe_read "$f" "$node")"; then rc=0; else rc=$?; fi
  case "$rc" in
    0) ;;
    11) return 0 ;;
    *) echo "ⓘ $(vp_root_read_text "$f" "$rc" "$res") — 그 안의 UPGRADE_SIGNATURE_POLICY 를 root 확인에 쓰지 않습니다." >&2; return 0 ;;
  esac
  st="${res%%$'\n'*}"; uid="${st%% *}"; mode="${st##* }"
  if [[ "$res" == *$'\n'* ]]; then body="${res#*$'\n'}"; fi
  if [[ "$uid" == 0 && "$mode" =~ ^[0-7]+$ ]] && ! (( 8#$mode & 8#022 )); then
    v="$(printf '%s\n' "$body" | grep -E '^UPGRADE_SIGNATURE_POLICY=' 2>/dev/null | tail -1 | cut -d= -f2- || true)"
  elif [[ "$body" =~ $re ]]; then
    if [[ "$uid" == 0 ]]; then
      echo "ⓘ $f 는 root 소유지만 그룹·기타가 쓸 수 있어(권한 $mode — 서비스 계정이 쓸 수 있다) 그 안의 UPGRADE_SIGNATURE_POLICY 를 root 확인에 쓰지 않습니다(sudo chmod go-w 로 고치세요)." >&2
    else
      echo "ⓘ $f 는 root 소유가 아니라(서비스 계정이 쓸 수 있다) 그 안의 UPGRADE_SIGNATURE_POLICY 를 root 확인에 쓰지 않습니다." >&2
    fi
  fi
  printf '%s' "$v"
  return 0
}

# vp_drop_exec 명령… — fd 3 이상을 모두 닫고 그 명령으로 바뀐다(exec). **서브셸에서만** 부른다 — '( vp_drop_exec … )' 또는 'vp_drop_exec … &'.
#   v3.83.0 묶음 C 반증 3차 launcher3-1 — 권한을 내리는 실행이 root 의 fd 3 이상(감싸기 스크립트 · rc 파일의 'exec 3>&1' 터미널 · root 가 연 파일 ·
#   중계 파이프 {vpo}·{vpe})을 서비스 계정에 물려주지 않게. runuser · setpriv · setsid 는 fd 를 닫지 않는다(sudo 는 닫는다 — 그래서 sudo 로 부르면
#   예전에도 막혔다). 0·1·2 는 부르는 쪽이 리다이렉션으로 정한 그대로(중계 fd 는 1·2 로 복제된 뒤 닫힌다).
#   /proc/self/fd 를 훑는다(이 서브셸의 fd — 글롭을 읽은 디렉터리 fd 는 이미 닫혀 있고, 닫힌 fd 를 닫는 것은 해가 없다). /proc 가 없으면 3..255.
#   255(bash 가 스크립트 파일을 읽는 fd)도 닫는다 — 바로 exec 하므로 더 읽을 일이 없다. 명령을 실행하지 못하면 이 서브셸이 126 · 127 로 끝난다.
#   { } 본문인 까닭: ( ) 본문이면 'vp_drop_exec … &' 가 한 번 더 갈라져 $! 가 setsid 의 pid(= 새 세션 id)가 아니게 된다(실측).
#   신호 처리: 이 exec(bash 내장)는 bash 가 '&' 자식에 건 SIGINT · SIGQUIT 무시를 원래대로 되돌린다 — 내려간 쪽은 그 둘을 기본 처리로 받는다
#   (반증 4차 launcher4-2 실측 SigIgn · 시험이 고정. 예전 주석의 '무시로 물려받는다' 는 이 함수를 거친 뒤로 사실이 아니다). 'trap "" …' 로 건 무시는 남는다.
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

# vp_own_child <pid> — 이 셸(BASHPID)의 살아 있는 자식인가. 좀비 · 끝나 거둔 뒤 다른 프로세스가 받은 pid 는 아니다(그 pid 에 신호를 보내지 않게).
#   /proc 가 없으면 kill -0 으로 갈음한다. 명령 치환($( )) 안에서 부르지 않는다 — 그 안의 BASHPID 는 하위 셸이라 늘 '아니다' 가 된다(실측).
#   stat 은 통째로 읽고 마지막 ') ' 뒤를 본다 — 프로세스 이름(comm)에 ') ' · 줄바꿈을 넣어 상태 칸을 속이지 못하게(vp_sess_left 도 같다).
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

# vp_sess_left <세션 id> — 그 세션에 살아 있는(좀비 아님) 프로세스가 남았는가(pgrep -s). pgrep 이 없으면 같은 번호의 프로세스 그룹으로 본다.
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

# vp_sess_kill <신호> <세션 id> — 그 세션의 프로세스 전부에 신호(pkill -s — 세션 안에서 프로세스 그룹을 바꾼 것까지). pkill 이 없으면 같은 번호의 프로세스 그룹에.
#   ⚠ 그 세션에 프로세스가 남아 있을 때만 부른다(vp_sess_left) — 남은 프로세스가 세션 id 를 쥐는 동안에는 그 번호가 다른 프로세스에 다시 쓰이지 않는다.
vp_sess_kill() {
  [[ "$2" =~ ^[1-9][0-9]*$ ]] || return 1
  if command -v pkill >/dev/null 2>&1; then command pkill --signal "$1" -s "$2" 2>/dev/null; return; fi
  kill "-$1" -- "-$2" 2>/dev/null
}

# vp_pipe_holders <중계 pid> — 그 중계가 읽는 파이프(fd 0)를 중계 말고 쥐고 있는 프로세스의 pid 를 한 줄씩 찍는다(= 아직 쓸 수 있는 쪽).
#   링크만 읽는다(find -lname — 대상을 stat 하지 않아 걸린 NFS 등에 매이지 않는다). 스레드마다 fd 표가 다를 수 있어 task/*/fd 까지 본다.
#   확인하지 못하면(중계가 이미 끝남 · /proc · find 없음) 아무것도 찍지 않는다 — 부르는 쪽은 '못 찾음' 을 '없음' 으로 쓰지 않는다(vp_as_user ②).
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

# vp_fwd_sig <INT|QUIT|TERM|HUP> — vp_as_user 가 기다리는 동안 본 셸이 받은 신호를 내려간 쪽에 전한다. **vp_as_user 의 trap 에서만** 부른다
#   (그 지역 변수 pid · vpgrp · vpsig · vpfwd 를 본다 — bash 의 동적 범위).
#   v3.83.0 묶음 C 반증 4차 launcher4-1 — 종료 코드를 남기고(INT 130 · QUIT 131 · TERM 143 · HUP 129 — 앞의 것이 있으면 TERM · HUP 은 덮지 않는다)
#   INT · QUIT · TERM 은 SIGTERM 으로, HUP 은 HUP 으로 전한다. INT · QUIT 을 그대로 전하지 않는 까닭: 내려간 쪽은 그 둘을 기본 처리로 받는다
#   (vp_drop_exec) — runuser 는 TERM 만 잡아 자식에 전하고(SigCgt 실측 · util-linux 2.39) INT · QUIT 에는 정리 없이 끝난다(QUIT 은 코어).
#   떼어 낸 실행(vpgrp=1)은 그 세션의 프로세스 그룹(= pid)에, pty 실행은 runuser 하나에 보낸다. 그 pid 하나에는 이 셸의 살아 있는 자식일 때만
#   (vp_own_child — 거둔 뒤 다른 프로세스가 받은 번호에 보내지 않게). pid 가 아직 없으면(띄우는 중) 적어 두기만 한다 — 띄운 직후 vp_as_user 가 다시 부른다.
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

# vp_as_user <계정> 명령… — 권한을 그 계정으로 내린 뒤 실행한다(runuser → setpriv). 터미널이면 새 pty 를 만든다
#   (낮은 권한 프로세스가 root 의 터미널에 입력을 밀어 넣지 못하게 — runuser --pty). 내릴 수 없으면 실행하지 않는다.
#   넘기는 환경은 **이 셸이 내보내는 변수(compgen -e — vp_env_scrub 뒤면 허용 목록)뿐**이다(G2 후속 반증 3회차 T-3 — 재현): bash 는 자기가 모르는 환경 글자
#   (식별자가 아닌 이름 'A-B' · -p 가 가져오지 않은 함수 글자 'BASH_FUNC_which%%' — RHEL root 셸의 which 함수)를 그대로 자식에게 넘기고, 서비스 계정 쪽 bash -c 가
#   그 함수를 가져왔다. 그 이름들을 이 프로세스의 처음 환경(/proc/$$/environ)에서 찾아 env -u 로 뗀다 — **이름만** 명령줄에 싣고 값(SECRETS_KEY 포함)은 환경으로만 간다
#   (env -i 이름=값 은 키를 ps · /proc/<pid>/cmdline 에 싣는다). 확인할 수 없으면(compgen · /proc · /usr/bin/env 없음) 내리지 않는다(126).
#   sudo 로 내리지 않는 이유(보안 잔여 11-27 G2 후속 — 실측): sudo 는 --preserve-env=목록 · VAR=값 인자를
#   기록 줄의 ENV= · COMMAND= 에 평문으로 남긴다(/var/log/secure · journald). runuser 는 PAM 세션 줄만 · setpriv 는 아무것도 남기지 않는다.
#   otp-enroll.sh · user-admin.sh 에 글자 그대로 같은 사본이 있다(시험 secResidual1127G2Sudo 가 대조 — 고칠 때는 셋을 함께).
#   v3.83.0 묶음 C 반증 keys-1 · launcher2-1 · launcher2-2(재현) — pty 를 쓰지 못하는 경로(표준 입력이 파이프 — keys 런처가 키를 넘길 때 ·
#   출력을 넘김 · runuser --pty 없음 · setpriv)에서 터미널이 있으면, 내려간 프로세스에 **터미널을 하나도 주지 않는다**:
#     · 새 세션(setsid — 제어 터미널 없음: /dev/tty · TIOCSTI 불가)
#     · 표준 입력은 터미널이면 /dev/null(대화형 입력은 pty 경로만) · 파이프면 그대로
#     · 표준 출력 · 오류는 root 가 파이프로 중계(터미널 fd 를 쥐지 못한다 — 남겨 둔 자식이 root 의 다음 입력을 읽거나 터미널 설정을 바꾸지 못한다)
#     · Ctrl-C · Ctrl-\ · 끊김 · 종료 신호는 그 세션에 전달(새 세션은 터미널 신호를 받지 못한다 — 예전 판은 Ctrl-C 가 듣지 않았다)
#   setsid --wait 가 없으면 그 경로는 실행하지 않는다. 터미널이 전혀 없으면(cron · systemd) 떼어 내지 않고 실행한다.
#   v3.83.0 묶음 C 반증 3차(재현) — 2차 판의 틈 셋을 구조로 막았다:
#     · launcher3-1: 세 경로(pty · 떼어 냄 · 터미널 없음) 모두 vp_drop_exec 로 fd 3 이상을 닫고 내려간다 — 'exec 3>&1' 감싸기로 부르면
#       fd 3 의 root 터미널(읽기 · tcsetattr)과 root 가 연 파일 · 중계 파이프가 서비스 계정에 넘어갔다(fd 0~2 만 바꿨다).
#     · launcher3-2(회귀): 중계 cat 은 INT · QUIT 무시로 띄운다 — 런처와 같은 전경 그룹이라 Ctrl-C · Ctrl-\ 에 먼저 죽어, 그 세션에 전한
#       SIGTERM 뒤의 정리 출력(도구 · runuser)이 사라지고 도구가 SIGPIPE 로 죽었다. Ctrl-\ 도 그 세션에 전하고 131 로 끝낸다(Ctrl-C 는 130).
#     · launcher3-3: 주 자식이 끝나면 그 세션(세션 id = $! — 떼어 낸 자식은 프로세스 그룹 우두머리가 아니어서 setsid 가 갈라지지 않고 제자리에서
#       새 세션을 만든다)에 남은 프로세스를 거둔다(TERM → 1초 유예 → KILL). 중계는 이미 받은 출력을 마저 쓰게 기다리되, 세션 밖 프로세스가
#       그 파이프를 쥐었거나(세션을 또 빠져나간 자식) 중단하면 끝낸다 — 런처는 중계가 끝난 뒤에만 돌아오므로 그 뒤에 서비스 계정 프로세스가
#       root 터미널에 쓰지 못한다(늦은 쓰기는 EPIPE). 예전 판은 1초 기다리기만 하고 중계를 남겼다('1초 뒤 놓는다' 는 기다림만 놓았다).
#   v3.83.0 묶음 C 반증 4차 launcher4-1(재현) — '런처는 중계가 끝난 뒤에만 돌아온다' 를 본 셸이 신호로 끝날 때도 지킨다:
#     · 이 함수는 본 셸(런처 그 자체)에서 부른다 — 파이프라인 하위 셸에서 부르면('printf … | vp_as_user' — 예전 keys 런처) trap 이 하위 셸에만 걸려,
#       본 셸이 TERM · HUP 에 바로 끝나고 하위 셸 · 중계 · 도구가 남아 root 프롬프트가 돌아온 뒤에도 서비스 계정 출력이 왔다.
#     · trap 은 띄우기 **전에** 건다(띄운 직후 · pid 를 적기 전에 온 신호도 놓치지 않게 — vp_fwd_sig 가 적어 두고 띄운 뒤 전한다).
#     · pty 경로도 뒤에 띄워 wait 로 기다리고 신호를 runuser 에 전한다 — 예전 판은 '( … )' 전경 실행이라 본 셸이 TERM 에 바로 끝나고
#       runuser --pty 가 혼자 남아 root 프롬프트가 돌아온 뒤에도 출력을 더 날랐다(반증 4차 재현 · 이번 시험의 기준판 대조).
#     · 기다림 고리는 vp_own_child 로 끝을 본다(예전 'kill -0' 은 거둔 뒤 다른 프로세스가 그 번호를 받으면 끝나지 않을 수 있었다).
#     · 본 셸이 SIGKILL 로 끝나면 trap 이 돌지 않는다 — 그래서 이 터미널에 서비스 계정 출력을 나르는 root 프로세스(중계 cat · runuser --pty)는
#       부모(본 셸)가 죽으면 함께 끝나게 띄운다(PR_SET_PDEATHSIG — setpriv --pdeathsig: 중계는 KILL · runuser 는 TERM 으로 받아 자식을 끝내고
#       터미널 설정을 되돌린다 — 실측. 그 자식이 TERM 을 무시하면 runuser 의 유예 2초 동안은 더 나른다). setpriv 가 없거나 그 선택지가 없으면(옛 util-linux)
#       예전처럼 남는다 · 띄우고 prctl 까지 몇 ms 사이도 남는다.
#       runuser --pty 의 PAM 세션(pam_keyinit revoke 포함)이 그 설정을 지우지 않음은 이 환경(Ubuntu · util-linux 2.39)에서만 봤다 — RHEL 은 추정.
#   v3.84.0 병합(보안 잔여 11-27 G2 후속 ↔ v3.83.0 묶음 C — 두 판이 같은 함수를 따로 고쳤다): 위 환경 이름 떼기(envx = /usr/bin/env -u 이름…)는
#   아래 세 경로(pty · 떼어 냄 · 터미널 없음) 모두 권한을 내리는 명령 바로 앞에 붙는다(떼어 냄은 setsid 뒤 · pty 는 pdeathsig 앞). 도구 있음은 type -P(파일만 — 함수 이름 무시).
#   otp-enroll.sh · user-admin.sh 의 사본도 도우미 여섯(vp_drop_exec · vp_own_child · vp_sess_left · vp_sess_kill · vp_pipe_holders · vp_fwd_sig)과 함께 글자 그대로 같다.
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

# vp_env_scrub — 권한을 내리기 전에 root 셸의 export 를 허용 목록(PATH · TERM · LANG · LANGUAGE · LC_* · TZ · SECRETS_KEY · SUDO_USER)만 남긴다(sudo env_reset 이 하던 몫 —
#   runuser · setpriv 는 환경을 그대로 넘긴다) · 내보낸 함수를 뗀다 · umask 를 022 와 합친다 · bash -p 가 아니면(환경의 함수가 export · umask 를 가릴 수 있다) 실패.
#   otp-enroll.sh · user-admin.sh 에 글자 그대로 같은 사본이 있다(시험 secResidual1127G2Sudo 가 대조 — 고칠 때는 셋을 함께).
#   G2 후속 반증 2회차(2026-12-06): root 소유 래퍼(vp_write_launcher)가 이 정리 없이 runuser 로 내렸다 — sudo 로 내리던 시절에는 sudo 의 env_reset 이 root 셸의
#   다른 비밀 · NODE_OPTIONS 류를 뗐는데, sudo 를 빼면서 root 셸에서 바로 부르면(sudo 없이) 그 export 가 서비스 계정 프로세스까지 갔다(시험 G3d).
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

# vp_env_key_value <키 이름> — stdin 의 env 파일 본문에서 그 키의 값(마지막 줄 우선)을 stdout 으로(없으면 아무것도 내지 않는다). 셸 평가 없음.
#   해석은 server/src/tools/portalEnvKey.js parseSecretsKey 와 같다(주석 · 빈 줄 무시 · 'export ' 접두 · 감싼 따옴표 하나 제거 · 앞뒤 공백 제거) —
#   otp-enroll.sh · user-admin.sh 에 글자 그대로 같은 사본이 있고 시험이 세 사본 · JS 해석을 같은 입력으로 대조한다(보안 잔여 11-27 M3 — secResidual1127TotpSeal).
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

# vp_launcher_secrets_key <config_dir> [node] — root 래퍼(otp · users)가 portal.env 의 SECRETS_KEY 를 읽어 stdout 으로(없으면 빈 값) — 보안 잔여 11-27 M3(반증 1회차 M-2).
#   왜: 자격증명 저장 방식 = 암호화이면 users.json 의 OTP 키가 봉인되는데, 키가 portal.env 에만 있고 그 파일이 root:root(아래 install.sh 가 RMA sudoers 를
#     넓힐 때 권하는 소유)면 서비스 계정으로 낮춘 도구는 키를 읽지 못해 **새 OTP 를 등록할 수 없었다**(잠금 복구 경로 상실). root 인 이 래퍼가 대신 읽어
#     **환경으로** 넘긴다 — 명령줄(sudo 로그 · /proc/<pid>/cmdline)에 싣지 않는다. 서비스 계정이 받는 값은 포탈 자신(같은 계정)이 systemd 에서 받는 값과 같다(새 노출 없음).
#   파일은 서비스 계정이 갈아끼울 수 있는 CONFIG_DIR 안이라 한 번만 연다(vp_safe_read — 링크 · FIFO · 하드 링크 · 64KB 초과 거절). 소유자는 따지지 않는다 —
#     값은 root 판정에 쓰지 않고 낮은 권한 도구에 넘길 뿐이며, 도구가 포탈의 키 확인 값(secrets-keycheck)으로 같은 키인지 다시 확인한다.
vp_launcher_secrets_key() {
  local f="$1/portal.env" node="${2:-}" res="" rc=0 body=""
  if res="$(VP_ROOT_READ_MAX_BYTES=65536 vp_safe_read "$f" "$node")"; then rc=0; else rc=$?; fi
  case "$rc" in
    0) ;;
    11) return 0 ;;
    *) echo "ⓘ $(VP_ROOT_READ_MAX_BYTES=65536 vp_root_read_text "$f" "$rc" "$res") — 그 안의 SECRETS_KEY 를 도구에 넘기지 않습니다(도구가 직접 찾습니다)." >&2; return 0 ;;
  esac
  if [[ "$res" == *$'\n'* ]]; then body="${res#*$'\n'}"; fi
  printf '%s' "$body" | vp_env_key_value SECRETS_KEY
  return 0
}

# vp_write_launcher <파일> <종류 otp|users|verify|keys> <prefix> <서비스 계정> <서비스 이름> <config_dir> <도구 폴더>
#   root 소유 래퍼를 만든다. 값은 printf %q 로 넣고, 판정 함수는 이 파일의 정의를 그대로 싣는다(declare -f — 사본을 두 벌 두지 않는다).
#   keys(v3.83.0 묶음 C ⑨ — 받는 곳 키 가져오기): 'import <키 파일>' 이면 root 가 그 파일을 **한 번만** 연다(vp_root_read — root 소유 확인 사본 node) —
#     길 전체가 root 만 바꿀 수 있고(vp_path_controllers) · 파일이 root 소유 · 0600 계열 · 첫 줄이 개인키 머리일 때만. 내용은 표준 입력으로
#     서비스 계정 권한의 도구(ssh-key-import.sh import --stdin)에 넘긴다 — 앱 트리를 root 로 돌리지 않고, 키가 아닌 root 파일을 서비스 계정에 넘기지 않는다.
vp_write_launcher() {
  local out="$1" kind="$2" prefix="$3" user="$4" svc="$5" cdir="$6" tools="$7" tool=""
  case "$kind" in otp) tool=otp-enroll.sh ;; users) tool=user-admin.sh ;; verify) tool="" ;; keys) tool=ssh-key-import.sh ;; *) return 1 ;; esac
  {
    echo '#!/bin/bash -p'
    echo '# bash -p — 환경의 함수(BASH_FUNC_…) · BASH_ENV · SHELLOPTS 를 가져오지 않는다(root 셸 환경의 함수가 이 래퍼의 명령을 가리지 못하게 — G2 후속 반증 2회차 R-4).'
    echo "# vmware-portal root 래퍼($kind) — install.sh 가 만든 root 소유 사본(v2.741 감사 INJPKG-01). 손으로 고치지 마세요."
    echo "# VP_LAUNCHER_PREFIX=$prefix"
    echo '# 앱 트리(<prefix>/app)·런타임은 서비스 계정이 쓸 수 있다 — root 로 그 파일을 읽거나 실행하지 않는다.'
    echo 'set -uo pipefail'
    printf 'PREFIX=%q\nSERVICE_USER=%q\nSERVICE_NAME=%q\nCONFIG_DIR=%q\nTOOLS=%q\nTOOL=%q\nKIND=%q\n' "$prefix" "$user" "$svc" "$cdir" "$tools" "$tool" "$kind"
    declare -f vp_drop_exec vp_own_child vp_sess_left vp_sess_kill vp_pipe_holders vp_fwd_sig vp_abs_tool vp_as_user vp_env_scrub vp_root_read vp_safe_read vp_root_read_text vp_root_env_policy vp_path_root_only vp_tree_root_only vp_anchor_ok vp_path_controllers vp_path_controllers_text vp_env_key_value vp_launcher_secrets_key
    cat <<'BODY'
if [[ "$KIND" == verify ]]; then
  # 서명 확인 — root 소유 사본(node·server/src·공개키 목록)만 신뢰 기준으로 쓴다.
  if ! vp_anchor_ok "$TOOLS"; then
    echo "✖ root 소유 서명 확인 도구가 없거나 안전하지 않습니다($TOOLS/verify) — install.sh 로 다시 설치하세요." >&2
    exit 2
  fi
  POLICY="${UPGRADE_SIGNATURE_POLICY:-}"
  [[ -n "$POLICY" ]] || POLICY="$(vp_root_env_policy "$CONFIG_DIR" "$TOOLS/verify/node")"
  # v2.742(INJPKG-01): 호스트 키 파일의 root 소유 사본 — 그 회수 항목을 함께 합친다(없으면 signature.js 가 '없음' 으로 본다).
  exec env CONFIG_DIR="$CONFIG_DIR" UPGRADE_SIGNATURE_POLICY="$POLICY" VP_ROOT_TRUST_COPY="$TOOLS/trust/release-signing-keys.conf" \
    "$TOOLS/verify/node" "$TOOLS/verify/server/src/upgrade/verifyCli.js" "$@"
fi
APP_TOOL="$PREFIX/app/$TOOL"
if [[ "$(id -u)" -ne 0 ]]; then exec /bin/bash -p "$APP_TOOL" "$@"; fi   # root 가 아니면 권한 경계가 없다 — 앱 트리 래퍼 그대로
id "$SERVICE_USER" >/dev/null 2>&1 || { echo "✖ 서비스 계정 '$SERVICE_USER' 이 없습니다 — root 로 앱 트리를 실행하지 않습니다." >&2; exit 1; }
# 보안 잔여 11-27 M3(반증 1회차 M-2): portal.env 의 SECRETS_KEY 를 root 로 읽어 **환경으로** 넘긴다(명령줄 아님) — 서비스 계정이 못 읽는 portal.env(root:root)에서도
#   도구가 봉인된 OTP 키를 열고 새로 봉인할 수 있게. root 로 실행해도 되는 node(root 소유 확인 사본)가 있으면 그것으로 한 번만 연다.
#   v3.84.0 병합: keys(받는 곳 키 가져오기)는 SECRETS_KEY 를 쓰지 않는다 — 그 도구에는 넘기지 않는다(필요한 것만).
if [[ "$KIND" == otp || "$KIND" == users ]]; then
  VP_KNODE=""; if vp_anchor_ok "$TOOLS"; then VP_KNODE="$TOOLS/verify/node"; fi
  VP_SKEY="$(vp_launcher_secrets_key "$CONFIG_DIR" "$VP_KNODE")"
  if [[ ${#VP_SKEY} -ge 16 ]]; then export SECRETS_KEY="$VP_SKEY"; fi
  unset VP_SKEY VP_KNODE
else
  unset SECRETS_KEY   # 병합 반증 M6: root 셸이 export 한 값도 넘기지 않는다(vp_env_scrub 은 otp · users 를 위해 이 이름을 남긴다)
fi
if [[ "$(id -u "$SERVICE_USER")" -eq 0 ]]; then   # 서비스가 root 로 도는 설치(--user root) — 앱 트리도 root 소유다
  exec env CONFIG_DIR="$CONFIG_DIR" SERVICE_NAME="$SERVICE_NAME" VP_LAUNCHER=1 VP_LAUNCHER_CMD="sudo $0" /bin/bash -p "$APP_TOOL" "$@"
fi
[[ -f "$APP_TOOL" ]] || { echo "✖ 도구를 찾을 수 없습니다: $APP_TOOL" >&2; exit 1; }
cd / 2>/dev/null || true   # root 의 작업 폴더(/root 등)는 서비스 계정이 들어갈 수 없다
# 보안 잔여 11-27 G2 후속: 내리기 전에(키 가져오기 포함) root 셸의 다른 export 를 정리한다 — sudo 없이 root 셸에서 불러도 서비스 계정에 넘기지 않는다(정리하지 못하면 내리지 않는다).
#   v3.84.0 병합: keys 분기(v3.83.0 묶음 C)도 이 정리 뒤에 — 예전 판의 keys 는 정리 없이 내렸다(otp · users 에서 재현한 G3d 와 같은 경로라 root 셸의 export 가
#   서비스 계정 도구까지 갈 수 있었다 — keys 로 따로 재현하지는 않았다).
vp_env_scrub || exit 126
if [[ "$KIND" == keys && "${1:-}" == import ]]; then
  # 'import' 의 키 파일(옵션이 아닌 인자 하나)을 root 가 읽어 표준 입력으로 넘긴다 — 나머지 인자는 그대로(--stdin 을 붙여).
  F=""; NPOS=0; REST=(); SKIP=0
  for a in "${@:2}"; do
    if (( SKIP )); then REST+=("$a"); SKIP=0; continue; fi
    case "$a" in
      --corp|--server|--name) REST+=("$a"); SKIP=1 ;;
      -*) REST+=("$a") ;;
      *) F="$a"; NPOS=$((NPOS + 1)) ;;
    esac
  done
  if (( NPOS > 1 )); then echo "✖ 키 파일은 하나만 줍니다." >&2; exit 2; fi
  if (( NPOS == 1 )); then
    if ! vp_anchor_ok "$TOOLS"; then echo "✖ root 소유 확인 도구($TOOLS/verify)가 없어 키 파일을 안전하게 열 수 없습니다 — install.sh 로 다시 설치하세요." >&2; exit 2; fi
    [[ "$F" == /* ]] || { echo "✖ 키 파일은 절대 경로로 주세요(예: /root/.ssh/id_ed25519)." >&2; exit 2; }
    if ! C="$(vp_path_controllers "$F")"; then echo "✖ $(vp_path_controllers_text "$C") — 키 파일을 읽지 않습니다." >&2; exit 2; fi
    if [[ -n "$C" ]]; then
      echo "✖ 키 파일까지의 길을 root 말고도 바꿀 수 있는 계정이 있습니다(uid:gid $C) — 그 사이에 다른 파일로 바꿔치기할 수 있어 읽지 않습니다." >&2
      echo "  root 전용 폴더로 옮긴 뒤 다시 하세요: install -m 600 -o root -g root <원본> /root/<이름>" >&2
      exit 2
    fi
    if OUT="$(VP_ROOT_READ_MAX_BYTES=65536 vp_root_read "$F" "$TOOLS/verify/node")"; then :; else
      rc=$?; echo "✖ $(VP_ROOT_READ_MAX_BYTES=65536 vp_root_read_text "$F" "$rc" "$OUT")" >&2; exit 2
    fi
    HEAD="${OUT%%$'\n'*}"; BODY="${OUT#*$'\n'}"; OUT=""
    U="${HEAD%% *}"; M="${HEAD##* }"
    if [[ "$U" != 0 ]]; then BODY=""; echo "✖ 키 파일이 root 소유가 아닙니다(uid $U) — install -m 600 -o root 로 옮긴 뒤 다시 하세요." >&2; exit 2; fi
    if [[ ! "$M" =~ ^[0-7]+$ ]] || (( 8#$M & 8#077 )); then BODY=""; echo "✖ 다른 계정이 읽을 수 있는 키 파일입니다(권한 $M) — chmod 600 뒤 다시 하세요(받는 곳도 이런 키를 승인하지 않습니다)." >&2; exit 2; fi
    FIRST="${BODY%%$'\n'*}"; FIRST="${FIRST%$'\r'}"
    if [[ ! "$FIRST" =~ ^-----BEGIN\ [A-Z0-9\ ]*PRIVATE\ KEY-----$ ]]; then BODY=""; echo "✖ 개인키 파일이 아닙니다(첫 줄이 '-----BEGIN … PRIVATE KEY-----' 가 아님) — 서비스 계정에 넘기지 않습니다." >&2; exit 2; fi
    # v3.83.0 묶음 C 반증 4차 launcher4-1: vp_as_user 는 이 셸(런처 본 셸)에서 부른다 — 'printf … | vp_as_user' 면 하위 셸에서 돌아
    #   그 trap 이 이 셸에 없어, 이 셸이 TERM · HUP 에 바로 끝나고 하위 셸 · 중계 · 도구가 남아 root 터미널에 계속 썼다.
    #   키는 프로세스 대체(root 하위 셸의 printf → 파이프)로 넘긴다 — here-string 은 파이프 버퍼를 넘으면(bash 5.1+) · 옛 bash 는 늘 임시 파일에 키를 쓴다.
    vp_as_user "$SERVICE_USER" env CONFIG_DIR="$CONFIG_DIR" SERVICE_NAME="$SERVICE_NAME" VP_LAUNCHER=1 VP_LAUNCHER_CMD="sudo $0" /bin/bash -p "$APP_TOOL" import --stdin "${REST[@]}" < <(printf '%s\n' "$BODY" 2>/dev/null)
    rc=$?; BODY=""
    exit $rc
  fi
fi
vp_as_user "$SERVICE_USER" env CONFIG_DIR="$CONFIG_DIR" SERVICE_NAME="$SERVICE_NAME" VP_LAUNCHER=1 VP_LAUNCHER_CMD="sudo $0" /bin/bash -p "$APP_TOOL" "$@"
rc=$?
if [[ "$KIND" == users && $rc -eq 10 ]]; then
  # 도구가 '지금 재시작' 을 골랐다(종료코드 10) — 재시작만 root 사본이 한다(앱 트리 코드는 root 로 돌지 않는다).
  echo "==> ${SERVICE_NAME} 재시작 중…"
  if systemctl restart "$SERVICE_NAME"; then echo "==> 재시작했습니다."; exit 0; fi
  echo "✖ 재시작에 실패했습니다 — sudo systemctl status ${SERVICE_NAME} 로 확인하세요." >&2; exit 1
fi
exit $rc
BODY
  } > "$out"
  chmod 0755 "$out"
}

# vp_stage_trust_copy <config_dir> <지금 도구 폴더> <새 도구 폴더> <검사용 node>
#   호스트 신뢰 키 파일(<config_dir>/release-signing-keys.conf)의 root 소유 사본을 <새 도구 폴더>/trust/ 에 둔다(v2.742 INJPKG-01).
#   규칙: 원본이 root 소유 · 그룹/기타 쓰기 없음 · JSON 으로 읽히면 그 내용으로 바꾼다(연 파일 fd 에서 읽는다 — 확인 뒤 바꿔치기 차단).
#     원본이 없거나 · root 소유가 아니거나 · 읽히지 않으면 **지난 사본을 그대로** 둔다 — 그 상태는 서비스 계정이 만들 수 있으므로
#     (CONFIG_DIR 를 쓸 수 있다) 원본을 지우는 것만으로 회수가 풀리면 안 된다. 반환 0 = 준비(사본 없음 포함) · 1 = 실패.
vp_stage_trust_copy() {
  local src="$1/$VP_HOST_KEYS_NAME" cur="$2/trust/$VP_HOST_KEYS_NAME" dir="$3/trust" node="$4" st="" rc=0 hdr=""
  local dst="$dir/$VP_HOST_KEYS_NAME" fresh=0 keep="root 소유 사본(회수 목록)을 바꾸지 않습니다 — 지난 사본이 있으면 그대로 둡니다."
  ( umask 022; mkdir -p -- "$dir" ) || return 1
  rm -f -- "$dst.part"
  # v2.744(최종 검토 — RZ-REV-03 의 형제): 확인 뒤 bash 로 다시 열지 않고 vp_root_read 로 한 번만 연다(FIFO 로 바꿔 root 를 매달거나
  #   링크로 바꿔 따라가게 하지 못하게).
  # v2.744(최종 수정분 검토 VERIFY-06): node 를 실행할 수 없으면(없음·실행 불가 마운트·비정상 종료) 원본을 **열지 않는다** — 그때는 아래
  #   JSON 검사도 할 수 없어 사본을 바꿀 수 없는데, 예전 경로는 '확인 뒤 다시 열기'(시한 없음)로 원본을 열어 root 를 매달 수 있었다.
  if [[ -z "$node" || ! -x "$node" ]]; then
    if [[ -e "$src" || -L "$src" ]]; then
      echo "ⓘ 검사용 node(${node:-없음})를 실행할 수 없어 $src 를 읽지 않습니다 — $keep"
    fi
  else
    if hdr="$(vp_root_read "$src" "$node" "$dst.part")"; then rc=0; else rc=$?; fi
    case "$rc" in
      0)
        st="${hdr%%$'\n'*}"
        if [[ "${st%% *}" == 0 && "${st##* }" =~ ^[0-7]+$ ]] && ! (( 8#${st##* } & 8#022 )); then
          if "$node" -e 'const fs=require("fs");const f=process.argv[1];if(fs.statSync(f).size>262144)process.exit(1);const d=JSON.parse(fs.readFileSync(f,"utf8"));if(!d||typeof d!=="object"||Array.isArray(d))process.exit(1)' "$dst.part" 2>/dev/null; then
            fresh=1
          else
            echo "⚠ $src 를 신뢰 키 문서(JSON)로 읽지 못해 root 소유 사본을 바꾸지 않습니다 — 지난 사본이 있으면 그대로 둡니다."
          fi
        else
          echo "ⓘ $src 는 root 소유가 아니거나 그룹·기타가 쓸 수 있어 root 소유 사본(회수 목록)을 바꾸지 않습니다 — 지난 사본이 있으면 그대로 둡니다."
        fi ;;
      11) ;;
      10|12) echo "ⓘ $(vp_root_read_text "$src" "$rc" "$hdr") — $keep" ;;
      *) echo "ⓘ 검사용 node 가 정상 종료하지 않아(코드 $rc) $src 를 읽지 않습니다 — $keep" ;;
    esac
  fi
  if [[ $fresh -eq 1 ]]; then
    mv -f -- "$dst.part" "$dst" || return 1
    echo "==> 호스트 신뢰 키 파일의 root 소유 사본을 만들었습니다: $cur"
    return 0
  fi
  rm -f -- "$dst.part"
  if [[ -f "$cur" ]]; then
    cp -- "$cur" "$dst" || return 1
    [[ -e "$src" || -L "$src" ]] || echo "ⓘ $src 가 없어 지난 root 소유 사본($cur)의 회수 목록을 그대로 둡니다 — 회수를 풀려면 그 사본을 root 가 직접 지우세요(docs/RELEASE-SIGNING.md 8절)."
  fi
  return 0
}

# vp_install_root_tools <prefix> <script_dir> <서비스 계정> <서비스 이름> <config_dir>
#   방금 확인한 패키지(script_dir — root 가 푼 폴더)에서 root 소유 도구 폴더를 새로 만든다(만든 뒤 한 번에 바꾼다).
#   반환 0 = 서명 확인 사본까지 준비됨 · 1 = 래퍼만(사본 실패 — vmware-portal-verify 는 걸지 않는다) · 2 = 실패
vp_install_root_tools() {
  local prefix="$1" sdir="$2" user="$3" svc="$4" cdir="$5" tools tmp anchor_rc=0
  tools="$(vp_root_tools_dir "$prefix")"
  ( umask 022; mkdir -p -- "$(dirname -- "$tools")" ) || return 2
  tmp="$tools.new.$$"
  rm -rf -- "$tmp"
  ( umask 022; mkdir -p -- "$tmp/verify/server" ) || return 2
  if [[ -x "$sdir/runtime/node/bin/node" && -f "$sdir/app/server/src/upgrade/verifyCli.js" && -f "$sdir/app/server/package.json" ]]; then
    # -a 를 쓰지 않는다 — tar 가 보존한 빌드 머신 소유자(uid)를 옮겨 오지 않게(아래에서 root 로 다시 맞춘다).
    cp -- "$sdir/runtime/node/bin/node" "$tmp/verify/node" \
      && cp -R -- "$sdir/app/server/src" "$tmp/verify/server/src" \
      && cp -- "$sdir/app/server/package.json" "$tmp/verify/server/package.json" \
      && { [[ ! -f "$sdir/app/package.json" ]] || cp -- "$sdir/app/package.json" "$tmp/verify/package.json"; } \
      || anchor_rc=1
  else
    anchor_rc=1
  fi
  [[ $anchor_rc -eq 0 ]] || rm -rf -- "$tmp/verify"
  vp_write_launcher "$tmp/vmware-portal-otp" otp "$prefix" "$user" "$svc" "$cdir" "$tools" || return 2
  vp_write_launcher "$tmp/vmware-portal-users" users "$prefix" "$user" "$svc" "$cdir" "$tools" || return 2
  if [[ $anchor_rc -eq 0 ]]; then
    vp_write_launcher "$tmp/vmware-portal-verify" verify "$prefix" "$user" "$svc" "$cdir" "$tools" || return 2
    # v3.83.0 묶음 C ⑨: 키 가져오기는 root 소유 확인 사본(node)으로 키 파일을 연다 — 사본이 없으면 걸지 않는다
    vp_write_launcher "$tmp/vmware-portal-keys" keys "$prefix" "$user" "$svc" "$cdir" "$tools" || return 2
  fi
  # 호스트 키 파일의 root 소유 사본(회수 보존) — 실패하면 지난 도구 폴더(지난 사본)를 그대로 둔다(바꾸면 사본이 사라진다).
  vp_stage_trust_copy "$cdir" "$tools" "$tmp" "$sdir/runtime/node/bin/node" || { rm -rf -- "$tmp"; return 2; }
  chown -R 0:0 -- "$tmp" && chmod -R u+rwX,go+rX,go-w -- "$tmp" || { rm -rf -- "$tmp"; return 2; }
  [[ $anchor_rc -ne 0 ]] || chmod 0755 -- "$tmp/verify/node"
  rm -rf -- "$tools.old.$$"
  if [[ -e "$tools" ]]; then mv -- "$tools" "$tools.old.$$" || { rm -rf -- "$tmp"; return 2; }; fi
  mv -- "$tmp" "$tools" || return 2
  rm -rf -- "$tools.old.$$"
  return $anchor_rc
}

# verify_release_package <prefix> <script_dir> <config_dir> <version> <package_file|""> <manifest_file|""> <skip 0|1>
#   반환 0 = 설치 계속 · 1 = 멈춤
verify_release_package() {
  local prefix="$1" sdir="$2" cdir="$3" ver="$4" pkg="$5" man="$6" skip="$7"
  local base; base="$(basename "$sdir")"
  if [[ -z "$pkg" && -f "$sdir/../$base.tar.gz" ]]; then pkg="$sdir/../$base.tar.gz"; fi
  if [[ -z "$man" && -f "$sdir/../vmware-portal-$ver.manifest.json" ]]; then man="$sdir/../vmware-portal-$ver.manifest.json"; fi

  local node js trust runas_uid="" runas_gid="" tools anchored=0 noverify="" rnode="" res=""
  local old_node="$prefix/runtime/node/bin/node" old_js="$prefix/app/server/src/upgrade/verifyCli.js"
  tools="$(vp_root_tools_dir "$prefix")"
  if vp_anchor_ok "$tools"; then
    # v2.741(INJPKG-01): 지난 install.sh 가 만든 root 소유 사본 — 서비스 계정이 바꿀 수 없는 신뢰 기준이다.
    node="$tools/verify/node"; js="$tools/verify/server/src/upgrade/verifyCli.js"; trust="existing"; anchored=1
  elif [[ -d "$prefix/app" && -x "$old_node" && -f "$old_js" ]]; then
    node="$old_node"; js="$old_js"; trust="existing"
    # root 소유 사본이 아직 없는 설치본(v2.741 이전) — 앱 트리의 도구는 서비스 계정이 쓸 수 있으므로 root 로 실행하지 않고
    #   그 도구를 바꿀 수 있는 계정 권한으로 실행한다(서비스 계정이 변조했다면 이 확인을 믿을 수 없다 — 그 사실을 말한다).
    #   ⚠ 권한을 내리는 것은 **root 로 실행할 때만**이다 — root 가 아니면 넘을 권한 경계가 없고(지금 계정이 이미 그 권한이다)
    #     setpriv·runuser 는 다른 계정으로 바꿀 수 없어 확인이 통째로 실패한다(v2.741 CI — uid 1001 에서 setgroups 거부).
    #   v2.744(최종 수정분 검토 VERIFY-01): 실행 계정은 old_js 의 소유자 하나가 아니라 **node·js 를 찾아가는 길 전체**(vp_path_controllers —
    #     폴더·링크·파일을 lstat 으로 · 링크는 대상의 길까지)를 바꿀 수 있는 계정으로 정한다. 예전 'stat -c %u old_js || echo 0' 은
    #     ① 중간 링크를 따라가(app 을 root 소유 폴더로 가는 링크로 바꾸면 0) ② node 를 보지 않았고 ③ stat 이 실패하면 0 — 곧 서비스 계정이
    #     바꾼 node 를 root 로 실행했다. 길 전체가 root 전용이면 root 로(--user root 설치), 바꿀 수 있는 비-root 계정이 하나면 그 계정으로,
    #     판정할 수 없거나 여러 계정이 바꿀 수 있으면 **실행하지 않는다**(아래에서 멈추거나 --skip-signature-check 면 확인 없이 넘긴다).
    local ou="" og="" ctl_n="" ctl_j="" c="" seen=" " n=0
    if [[ "$(id -u)" == 0 ]]; then
      if ! ctl_n="$(vp_path_controllers "$old_node")"; then
        noverify="기존 설치본의 확인 도구(node)를 누가 바꿀 수 있는지 판정하지 못했습니다 — $(vp_path_controllers_text "$ctl_n")"
      elif ! ctl_j="$(vp_path_controllers "$old_js")"; then
        noverify="기존 설치본의 확인 도구(verifyCli.js)를 누가 바꿀 수 있는지 판정하지 못했습니다 — $(vp_path_controllers_text "$ctl_j")"
      else
        for c in $ctl_n $ctl_j; do
          if [[ "$seen" != *" ${c%%:*}:"* ]]; then seen+="$c "; n=$((n + 1)); ou="${c%%:*}"; og="${c##*:}"; fi
        done
        if (( n == 0 )); then ou=0
        elif (( n > 1 )); then
          ou=""; noverify="기존 설치본의 확인 도구를 여러 계정(uid $(printf '%s ' $seen | sed 's/:[0-9]*//g; s/ $//; s/ /·/g'))이 바꿀 수 있어 어느 계정으로도 안전하게 실행할 수 없습니다"
        fi
      fi
    fi
    if [[ -n "$noverify" ]]; then
      :   # 아래에서 멈춘다(그 도구를 root 로 실행하지 않는다)
    elif [[ "$(id -u)" == 0 && "$ou" != 0 ]]; then
      runas_uid="$ou"; runas_gid="$og"
      echo "⚠ 기존 설치본에 root 소유 서명 확인 도구가 없습니다(v2.741 이전) — 이번 확인은 기존 설치본의 도구를 그 소유 계정(uid $ou) 권한으로 실행합니다."
      echo "  그 계정이 변조됐다면 이 확인을 믿을 수 없습니다. 이번 설치가 root 소유 확인 도구($tools)를 만듭니다."
    fi
  else
    node="$sdir/runtime/node/bin/node"; js="$sdir/app/server/src/upgrade/verifyCli.js"; trust="package"
    if [[ -d "$prefix/app" ]]; then
      echo "⚠ 기존 설치본에 서명 확인 도구가 없습니다(v2.730 이전). 이번 설치는 호스트에 신뢰 기준이 없어 새 패키지 안의 도구로 확인합니다 —"
      echo "  이 확인은 무결성(손상·잘못 받은 파일)만 봅니다. 배포자 확인은 신뢰하는 다른 서버의 release-verify.sh 로 하세요."
    fi
  fi

  if [[ -n "$noverify" ]]; then
    # v2.744(최종 수정분 검토 VERIFY-01): 예전에는 이 경우 root 로 열렸다(실패하면 열리는 기본값). 이제 실행하지 않는다.
    if [[ "$skip" == "1" ]]; then
      echo "⚠ --skip-signature-check: ${noverify}. 그 도구를 실행하지 않고(root 로 실행하지 않는다) 서명 확인 없이 설치를 계속합니다."
      return 0
    fi
    echo "✗ ${noverify}." >&2
    echo "  서명을 확인할 수 없어 설치를 멈춥니다. 아무것도 바뀌지 않았습니다." >&2
    echo "  조치: ① 기존 설치 폴더($prefix)와 그 위 폴더를 서비스 계정 하나(또는 root)만 쓸 수 있게 고친 뒤 다시 실행하세요" >&2
    echo "         (예: sudo chown -R <서비스 계정>: \"$prefix\" · 그룹·기타 쓰기 빼기 sudo chmod -R go-w \"$prefix\")." >&2
    echo "        ② 또는 신뢰하는 다른 서버에서 release-verify.sh 로 패키지와 manifest 를 확인한 뒤 --skip-signature-check 로 설치하세요(docs/RELEASE-SIGNING.md)." >&2
    return 1
  fi

  # root 로 portal.env 를 읽을 node(v2.744 최종 수정분 검토 VERIFY-02) — root 로 실행해도 되는 것만: root 소유 확인 사본(위 vp_anchor_ok)
  #   · 새 패키지의 node(trust=package — 바로 아래 _vp_verify_run 과 install.sh 의 VP_CFG_NODE 가 어차피 root 로 실행한다) ·
  #   길 전체가 root 전용인 옛 설치본 node(--user root). 서비스 계정이 바꿀 수 있는 옛 설치본 node 는 정책 한 줄을 읽으려고 root 로
  #   실행하지 않는다(예전에는 --skip-signature-check 로 도구를 실행하지 않는 경로에서도 실행했다). 없으면 node 없이 시한 있는 한 번 열기로 읽는다.
  #   ⚠ 새 패키지 node 를 vp_policy_reader 로 거르지 말 것(VB 검토 — 재현): 관리자가 자기 홈(비-root 소유)에 패키지를 풀고 sudo 로 설치하면
  #     길 전체가 root 전용이 아니라 거부되어, 정책 읽기만 링크를 따라 여는 bash 폴백으로 떨어졌다 — 같은 node 를 곧 root 로 실행하므로
  #     거부해서 얻는 보호는 없고 portal.env 바꿔치기 방어만 약해진다.
  if [[ $anchored -eq 1 || "$trust" == "package" ]]; then rnode="$node"; else rnode="$(vp_policy_reader "$node")"; fi
  local pol="${UPGRADE_SIGNATURE_POLICY:-}"
  if [[ -z "$pol" ]]; then
    if [[ -n "$runas_uid" || "$(id -u)" != 0 ]]; then
      # 소유 계정 권한으로 도는 옛 도구는 예전처럼 portal.env 정책을 따른다(그 도구 자체가 그 계정의 신뢰 수준이다).
      #   root 가 아닌 실행도 같다 — 넘는 권한 경계가 없으므로 root 소유 파일만 받는 규칙이 지킬 것이 없다.
      #   v2.744(최종 수정분 검토 VERIFY-03): root 가 서비스 계정 경로를 grep 으로 직접 열지 않는다(FIFO 면 시한 없이 매달리고 링크면 따라갔다) —
      #   그 소유 계정 권한으로 시한 안에서 한 번 연다(vp_safe_read — node 를 실행하지 않는다 · 소유자는 예전처럼 따지지 않는다).
      local body="" rrc=0
      if [[ -n "$runas_uid" ]]; then
        if res="$(vp_safe_read "$cdir/portal.env" "" "$runas_uid:$runas_gid")"; then rrc=0; else rrc=$?; fi
        if [[ $rrc -eq 0 ]]; then
          if [[ "$res" == *$'\n'* ]]; then body="${res#*$'\n'}"; fi
          pol="$(printf '%s\n' "$body" | grep -E '^UPGRADE_SIGNATURE_POLICY=' 2>/dev/null | tail -1 | cut -d= -f2- || true)"
        elif [[ $rrc -ne 11 ]]; then
          echo "ⓘ $(vp_root_read_text "$cdir/portal.env" "$rrc" "$res") — 그 안의 UPGRADE_SIGNATURE_POLICY 를 쓰지 않습니다(정책은 확인 도구의 기본값을 따릅니다)." >&2
        fi
      else
        pol="$(grep -E '^UPGRADE_SIGNATURE_POLICY=' "$cdir/portal.env" 2>/dev/null | tail -1 | cut -d= -f2- || true)"   # root 가 아니다 — 예전 그대로
      fi
    else
      pol="$(vp_root_env_policy "$cdir" "$rnode")"   # root 로 도는 확인 — root 소유·그룹/기타 쓰기 없는 portal.env 의 정책만 받는다(한 번만 연다)
    fi
  fi

  # _vp_verify_run 인자… — 고른 도구를 실행한다. 소유 계정 권한으로 낮출 때는 패키지·manifest 를 그 계정이 읽을 수 있는
  #   root 소유 임시 폴더에 복사해 넘긴다(이름은 그대로 — manifest 의 파일 이름과 대조한다).
  _vp_verify_run() {
    if [[ -z "$runas_uid" ]]; then
      # v2.742(INJPKG-01): root 소유 도구 폴더의 호스트 키 사본 — root 로 도는 확인이 그 회수 항목을 함께 합친다(옛 도구는 무시한다).
      CONFIG_DIR="$cdir" UPGRADE_SIGNATURE_POLICY="$pol" VP_ROOT_TRUST_COPY="$tools/trust/$VP_HOST_KEYS_NAME" "$node" "$js" "$@"
      return
    fi
    local drop=() vpd=""
    # 반증 11k Q1 후속: 권한을 내리는 도구는 vp_abs_tool 하나로 찾고 그 절대 경로로 부른다(command -v 는 POSIX 모드 · 상대 PATH 에서 현재 폴더의 파일을 돌려준다).
    if vpd="$(vp_abs_tool setpriv)"; then drop=("$vpd" --reuid="$runas_uid" --regid="$runas_gid" --clear-groups --)
    elif vpd="$(vp_abs_tool runuser)" && getent passwd "$runas_uid" >/dev/null 2>&1; then drop=("$vpd" -u "$(getent passwd "$runas_uid" | cut -d: -f1)" --)
    else echo "✖ setpriv·runuser 가 없어(PATH 의 절대 경로 항목에서 찾지 못했거나 찾기 판정 vp_abs_tool 이 실패) 권한을 내릴 수 없습니다 — 기존 설치본의 도구를 root 로 실행하지 않습니다." >&2; return 3
    fi
    # G2 후속 반증 3회차 T-8: 소유 계정이 쓸 수 있는 옛 도구에 root 셸의 환경(다른 비밀 · NODE_OPTIONS 류)을 넘기지 않는다 — 도구가 읽는 둘 + PATH 만(값이 비밀이 아닌 것)
    ( cd / && "${drop[@]}" /usr/bin/env -i PATH="$PATH" CONFIG_DIR="$cdir" UPGRADE_SIGNATURE_POLICY="$pol" "$node" "$js" "$@" )
  }

  if [[ -z "$pkg" || -z "$man" || ! -f "$pkg" || ! -f "$man" ]]; then
    # v2.735.1: 기존 설치본에 서명 공개키가 아직 하나도 설정되지 않았으면(키 등록 전 릴리스) 그 설치본의 정책이 warn 이다 —
    #   그 도구에 직접 묻는다(--policy). 이 인자를 모르는 옛 도구는 3 을 돌려주고, 그때는 예전처럼 '필수' 로 본다.
    if [[ "$trust" == "existing" && "$skip" != "1" ]]; then
      local polout=""
      polout="$(_vp_verify_run --policy 2>/dev/null || true)"
      if [[ "$polout" == "policy=warn source=unconfigured"* ]]; then
        echo "⚠ 서명 manifest 를 찾지 못했지만 기존 설치본에 서명 공개키가 아직 설정되지 않아(키 등록 전 릴리스) 경고 후 설치를 계속합니다."
        echo "  배포자 확인이 빠진 설치입니다 — 서명 키가 등록된 릴리스부터 확인이 다시 필수가 됩니다(docs/RELEASE-SIGNING.md)."
        return 0
      fi
    fi
    if [[ "$trust" == "existing" && "$skip" != "1" ]]; then
      echo "✗ 업그레이드 설치는 서명 확인이 필요합니다 — 패키지 파일과 서명 manifest 를 찾지 못했습니다." >&2
      echo "  패키지 파일 : ${pkg:-(없음)}  (기본: 압축을 푼 폴더 옆의 $base.tar.gz)" >&2
      echo "  manifest    : ${man:-(없음)}  (기본: 같은 위치의 vmware-portal-$ver.manifest.json — 릴리스 자산에서 함께 받으세요)" >&2
      echo "  다른 위치면 --package <파일> --manifest <파일> 로 지정하세요. 확인 없이 진행하려면 --skip-signature-check(권장하지 않음)." >&2
      return 1
    fi
    if [[ "$skip" == "1" && "$trust" == "existing" ]]; then
      echo "⚠ --skip-signature-check: 패키지 서명을 확인하지 않고 설치합니다(패키지·manifest 없음)."
    else
      echo "ⓘ 서명 manifest 를 찾지 못해 확인을 건너뜁니다(신규 설치). 배포자 확인은 docs/RELEASE-SIGNING.md 의 '오프라인 패키지' 절을 보세요."
    fi
    return 0
  fi

  local rc=0 how vtmp="" vpkg="$pkg" vman="$man"
  if [[ "$trust" == "package" ]]; then how='패키지 안의 도구 — 무결성만'
  elif [[ -n "$runas_uid" ]]; then how="기존 설치본의 도구·신뢰 키 — 소유 계정(uid $runas_uid) 권한"
  elif [[ "$node" == "$tools/verify/node" ]]; then how='root 소유 확인 도구·신뢰 키'
  else how='기존 설치본의 도구·신뢰 키'
  fi
  echo "==> 패키지 서명 확인(${how})"
  if [[ -n "$runas_uid" ]]; then
    vtmp="$(mktemp -d "${TMPDIR:-/var/tmp}/vmware-portal-verify.XXXXXX")" \
      && chgrp "$runas_gid" "$vtmp" && chmod 0750 "$vtmp" \
      && vpkg="$vtmp/$(basename -- "$pkg")" && vman="$vtmp/$(basename -- "$man")" \
      && cp -- "$pkg" "$vpkg" && cp -- "$man" "$vman" \
      && chgrp "$runas_gid" "$vpkg" "$vman" && chmod 0640 "$vpkg" "$vman" \
      || { echo "✖ 확인용 임시 사본을 만들지 못했습니다(${vtmp:-mktemp 실패})." >&2; [[ -z "$vtmp" ]] || rm -rf -- "$vtmp"; vtmp=""; rc=3; }
  fi
  if [[ $rc -eq 0 ]]; then _vp_verify_run --file "$vpkg" --manifest "$vman" --version "$ver" || rc=$?; fi
  [[ -z "$vtmp" ]] || rm -rf -- "$vtmp"
  if [[ $rc -eq 0 ]]; then return 0; fi
  if [[ "$skip" == "1" ]]; then
    echo "⚠ --skip-signature-check: 서명 확인 실패(코드 $rc)를 무시하고 설치를 계속합니다 — 배포자를 확인하지 않은 코드입니다."
    return 0
  fi
  if [[ "$trust" == "package" && $rc -eq 2 ]]; then
    echo "ⓘ 새 패키지 안의 신뢰 키로는 확인할 수 없습니다(코드 2 — 신규 설치라 호스트에 신뢰 기준이 없음). 설치를 계속합니다."
    return 0
  fi
  echo "✗ 서명 확인에 실패해 설치를 멈춥니다(코드 $rc). 아무것도 바뀌지 않았습니다." >&2
  return 1
}

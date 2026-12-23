#!/usr/bin/env bash
#
# Offline installer for the VMware Global Monitoring Portal on Rocky Linux 9.
# Runs entirely from the bundled package — no internet, no npm, no compiler.
#
# Installs:
#   - bundled Node.js runtime  -> /opt/vmware-portal/runtime/node
#   - portal app               -> /opt/vmware-portal/app  (atomic, with backup)
#   - config (env file)        -> /etc/vmware-portal/portal.env
#   - systemd service          -> /etc/systemd/system/vmware-portal.service
#   - dedicated system user    -> vmportal
#
# Usage:  sudo ./install.sh [--port 4000] [--prefix /opt/vmware-portal] [--user vmportal]
#                          [--package <설치 패키지.tar.gz>] [--manifest <vmware-portal-<버전>.manifest.json>]
#                          [--skip-signature-check] [--allow-shared-parent]
#
# --allow-shared-parent(dbg10 I · 사용자 결정 D1): 설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 install.sh 는 기본으로 **아무것도 바꾸지 않고
#   멈춘다**(그 계정이 설치 폴더 이름 자리에 다른 폴더를 옮겨 두면 설치가 그 폴더를 바꾸고 소유를 서비스 계정에 넘긴다). 위험을 알고 그대로 진행할 때만 준다
#   (알리고 계속한다). 기본 /opt/vmware-portal 과 포탈 안의 자동 업그레이드(이 스크립트를 거치지 않는다)는 해당하지 않는다.
#
# v2.730(검토 S-10): 기존 설치본 위에 다시 설치(업그레이드)할 때는 **기존 설치본의** 확인 도구·신뢰 공개키로
#   새 패키지 파일과 서명 manifest 를 먼저 확인한다(release-verify-lib.sh). 기본 위치는 압축을 푼 폴더 옆의
#   <패키지>.tar.gz 와 vmware-portal-<버전>.manifest.json 이다. 확인에 실패하면 아무것도 바꾸지 않고 멈춘다.

set -euo pipefail
# 반증 12회차 I(설치 · 제거 잠금 — release-verify-lib.sh vp_install_lock): 잠금을 잡은 셸이 이 스크립트를 같은 인자로 **자식으로 다시 실행**한다(잠금 fd 는 그 셸만 쥔다).
#   처음 인자를 그대로 두고, 자식 표지(부모 pid:fd)는 바깥 명령을 하나도 부르기 전에 읽어 지운다(이 스크립트가 부르는 프로그램에 넘기지 않는다). uninstall.sh 와 같은 두 줄.
VP_ARGV=("$@")
VP_LOCK_HELD_BY="${VP_INSTALL_LOCK_HELD:-}"; unset VP_INSTALL_LOCK_HELD

PREFIX="/opt/vmware-portal"
SERVICE_USER="vmportal"
SERVICE_NAME="vmware-portal"
CONFIG_DIR="/etc/vmware-portal"
PORT="4000"
PKG_FILE=""
MANIFEST_FILE=""
SKIP_SIG=0
ALLOW_SHARED_PARENT=0
# 반증 13회차 I L13-8: CDPATH 가 내보내져 있으면 상대 폴더로 들어가는 cd 가 그 경로를 한 줄 출력해 SCRIPT_DIR 이 두 줄이 됐다(다시 실행 · 꾸러미 확인이 틀린 경로) — CDPATH 를 비우고 cd 한다.
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VP_SELF="$SCRIPT_DIR/${BASH_SOURCE[0]##*/}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    --user) SERVICE_USER="$2"; shift 2 ;;
    --package) PKG_FILE="$2"; shift 2 ;;
    --manifest) MANIFEST_FILE="$2"; shift 2 ;;
    --skip-signature-check) SKIP_SIG=1; shift ;;
    --allow-shared-parent) ALLOW_SHARED_PARENT=1; shift ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done

# v2.689(B4): 두 값은 아래 sed 치환(`s/^PORT=.*/…/`·`s|@PREFIX@|…|`)과 경로 조립에 그대로 들어간다.
# 검증하지 않으면 `--port '1/;d'` 같은 값이 sed 표현식이 되고, 슬래시가 섞이면 설치가 중간에 멈춘다.
# root 확인보다 먼저 검사한다 — 잘못된 인자는 무엇도 건드리기 전에 거절한다.
if ! [[ "$PORT" =~ ^[0-9]{1,5}$ ]] || (( 10#$PORT < 1 || 10#$PORT > 65535 )); then
  echo "--port 는 1~65535 의 숫자여야 합니다: '$PORT'" >&2; exit 1
fi
# v2.741(감사 INJPKG-03): 문자 검사만으로는 /usr·/etc·/var/lib·// 같은 시스템 경로가 통과해 아래 `chown -R 서비스계정`
#   (uninstall 의 `rm -rf`)으로 이어졌다. 정규화(연속 슬래시·끝 슬래시) 뒤 시스템 경로 자체와 그 바로 아래(/usr/local·/var/lib·
#   /home/<사용자> 등)를 거부하고, 이미 있는 폴더는 이 포탈의 설치본(app·runtime)이거나 비어 있을 때만 받는다.
#   ⚠ uninstall.sh 의 vp_check_prefix 와 같은 규칙이다(test/audit2741l.test.js 가 두 함수를 같은 입력으로 대조한다).
vp_check_prefix() {
  local p="$1" top rest
  if ! [[ "$p" =~ ^/[A-Za-z0-9._/-]+$ ]] || [[ "$p" =~ (^|/)\.\.(/|$) ]]; then
    echo "--prefix 는 영문·숫자·. _ - / 만 쓴 절대 경로여야 합니다('..' 불가): '$1'" >&2; return 1
  fi
  while [[ "$p" == *//* ]]; do p="${p//\/\//\/}"; done
  while [[ "$p" == */ && "$p" != / ]]; do p="${p%/}"; done
  if [[ "$p" =~ (^|/)\.(/|$) ]]; then echo "--prefix 에 '.' 경로 조각을 쓸 수 없습니다: '$1'" >&2; return 1; fi
  top="${p#/}"; top="${top%%/*}"; rest="${p#/"$top"}"
  case "$top" in
    ''|bin|boot|dev|etc|lib|lib32|lib64|libx32|proc|root|run|sbin|sys|usr|var|home|opt|srv|tmp|mnt|media|snap|lost+found)
      ;;
    *) VP_PREFIX="$p"; return 0 ;;
  esac
  # 시스템 최상위 폴더 자체는 언제나 거부, 그 아래는 폴더마다 다르다.
  if [[ -z "$rest" ]]; then echo "--prefix 로 시스템 폴더 자체('$p')를 쓸 수 없습니다 — 그 아래 전용 폴더(예: /opt/vmware-portal)를 지정하세요." >&2; return 1; fi
  case "$top" in
    bin|boot|dev|etc|lib|lib32|lib64|libx32|proc|root|run|sbin|sys|snap|lost+found)
      echo "--prefix 로 시스템 폴더('/$top') 아래를 쓸 수 없습니다: '$p'" >&2; return 1 ;;
    usr|var|home)
      # /usr/local·/usr/lib·/var/lib·/var/log·/home/<사용자> 처럼 바로 아래 폴더는 다른 프로그램·사용자가 함께 쓴다.
      if [[ "${rest#/}" != */* ]]; then echo "--prefix 로 공용 폴더('$p')를 쓸 수 없습니다 — 그 아래 전용 폴더(예: $p/vmware-portal)를 지정하세요." >&2; return 1; fi ;;
  esac
  VP_PREFIX="$p"; return 0
}
# vp_prefix_dir_ok <prefix> — 이미 있는 폴더는 이 포탈의 설치본(app·runtime·이전 백업 · 끊긴 설치의 작업 폴더 .vp-install.*)이거나 비어 있을 때만(lost+found 만 있는 마운트 지점 포함).
#   다른 프로그램의 폴더를 서비스 계정 소유로 바꾸지 않게 한다(chown -R).
#   반증 12회차 I L-7: 아직 없으면 있는 가장 가까운 조상(링크를 푼 대상)이 폴더여야 한다 — 일반 파일 · 매달린 링크 아래면 설치 폴더를 만들 수 없다
#   (예전에는 위 길 판정이 'ACL 이 있어'(조상) · 통과(바로 위 폴더)로 가고, 통과면 계정을 만든 뒤 mkdir 에서 멈췄다). --prefix 자체가 매달린 링크면 아래 '있는 것'
#   갈래가 거절한다(예전에는 -e 가 거짓이라 통과해 같은 자리에서 멈췄다).
vp_prefix_dir_ok() {
  local p="$1" shown="${2:-$1}" e n=0 a
  if [[ ! -e "$p" && ! -L "$p" ]]; then
    a="$(dirname -- "$p")"
    while [[ ! -e "$a" && ! -L "$a" && "$a" != / ]]; do a="$(dirname -- "$a")"; done
    if [[ ! -d "$a" ]]; then
      echo "--prefix '$shown' 의 위 경로 $a 가 폴더가 아니어서(일반 파일 · 매달린 링크 등) 설치 폴더를 만들 수 없습니다 — 아무것도 바꾸지 않고 멈춥니다." >&2; return 1
    fi
    return 0
  fi
  [[ -d "$p" && ! -L "$p" ]] || { echo "--prefix '$shown' 는 폴더가 아닙니다(또는 심볼릭 링크)." >&2; return 1; }
  [[ -d "$p/app" || -d "$p/runtime" ]] && return 0
  for e in "$p"/* "$p"/.[!.]*; do
    [[ -e "$e" || -L "$e" ]] || continue
    case "${e##*/}" in lost+found|app.bak.*|app.new.*|.vp-install.*) ;; *) n=$((n + 1)) ;; esac
  done
  if (( n > 0 )); then
    echo "--prefix '$shown' 는 이미 다른 파일이 든 폴더입니다(포탈 설치본 app/·runtime/ 이 없음) — 서비스 계정 소유로 바꾸지 않도록 멈춥니다. 빈 전용 폴더를 지정하세요." >&2
    return 1
  fi
  return 0
}
# v2.742(감사 LEFT-07): --user 는 유닛(User=)·sudoers 줄·chown 에 그대로 들어간다 — 형식만 검사한다(useradd 기본 규칙의 부분집합).
#   ⚠ --user root 는 문서화된 지원 모드(서비스를 root 로 돌리는 설치 — 래퍼가 그 경우를 따로 다룬다)라 거부하지 않는다.
#   uninstall.sh 의 vp_check_user 와 글자 그대로 같은 함수다(test/audit2742a.test.js 가 대조한다).
vp_check_user() {
  if ! [[ "$1" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
    echo "--user 는 영문 소문자·숫자·_ - 로 된 계정 이름(첫 글자는 소문자 또는 _, 32자 이하)이어야 합니다: '$1'" >&2; return 1
  fi
  return 0
}
# vp_prefix_unit_visible <prefix(정규화된 것)> — 서비스 단위가 그 자리를 볼 수 있는가(dbg10 I — 반증 10회차 '실기 필요' 3 을 코드로 막음). 설치에만 쓴다.
#   포탈 단위 · 보안 서비스 단위는 둘 다 ProtectHome=true · PrivateTmp=true 다. systemd.exec(5): ProtectHome=true 는 /home · /root · /run/user 를 그 단위의
#   프로세스에게 '비어 있고 접근할 수 없게' 하고, PrivateTmp=true 는 /tmp · /var/tmp 를 그 단위만의 새 폴더로 바꿔 단다 — 그 아래에 둔 node · 앱은 단위 안에서
#   보이지 않아 단위가 시작하지 못하고 Restart=always 로 되풀이한다(종료 코드는 추정 — 두 단위 모두 WorkingDirectory=$PREFIX/app 이 ExecStart 보다 먼저라 200/CHDIR,
#   포탈 단위의 ReadWritePaths=$PREFIX 가 먼저 걸리면 226/NAMESPACE 일 수 있다 · 203/EXEC 는 그 둘을 지난 경우 — systemd 실기 확인 전. 거부의 근거는 '보이지 않는다' 자체다).
#   그래서 그 자리는 처음부터 받지 않는다.
#   준 경로와 링크를 푼 경로(readlink -m — 없는 마디도 그대로 잇는다) 둘 다 본다(위 길의 링크가 그 자리를 가리켜도 단위 안에서는 같은 폴더가 비어 있다).
#   ⚠ vp_check_prefix 에 넣지 않는다 — 그 함수는 uninstall.sh 와 글자 그대로 같아야 하고(audit2741l), 제거는 예전에 그 자리에 깐 설치본도 지울 수 있어야 한다.
vp_prefix_unit_visible() {
  local x r
  r="$(readlink -m -- "$1" 2>/dev/null)" || r="$1"
  for x in "$1" "$r"; do
    case "$x/" in
      /home/*|/root/*|/run/user/*|/tmp/*|/var/tmp/*)
        echo "--prefix '$1' 는 서비스 단위가 보지 못하는 자리입니다($x — /home · /root · /run/user · /tmp · /var/tmp 아래): 포탈 · 보안 서비스 단위의" \
             "ProtectHome=true · PrivateTmp=true 가 그 폴더를 단위 안에서 비우므로 node 를 실행하지 못합니다. 다른 전용 폴더(예: /opt/vmware-portal · /data/vmware-portal)를 지정하세요." >&2
        return 1 ;;
    esac
  done
  return 0
}
VP_PREFIX=""
vp_check_prefix "$PREFIX" || exit 1
PREFIX="$VP_PREFIX"
vp_prefix_unit_visible "$PREFIX" || exit 1
vp_check_user "$SERVICE_USER" || exit 1

# vp_chown_tree_except <폴더> <계정:그룹> <건드리지 않을 파일> — chown -R 과 같지만(링크는 따라가지 않는다) 그 파일 하나만 뺀다.
#   v2.742(감사 INJPKG-01): root 소유 호스트 키 파일을 chown -R 로 서비스 계정에 넘겼다가 되돌리면, 그 사이 서비스 계정이 열어 둔
#   쓰기 핸들이 되돌린 뒤에도 살아 있어 root 소유 파일에 자기 키를 넣을 수 있다 — 애초에 넘기지 않는다.
vp_chown_tree_except() {
  local dir="$1" owner="$2" keep="$3"
  chown -h -- "$owner" "$dir" || return 1
  if [[ -f "$keep" && ! -L "$keep" ]]; then
    find "$dir" -mindepth 1 \( -samefile "$keep" -prune \) -o -exec chown -h -- "$owner" {} + || return 1
  else
    chown -R -- "$owner" "$dir" || return 1
  fi
}
# vp_chown_install_tree <계정:그룹> — (cwd = 고정한 설치 폴더) chown -R 과 같지만(링크는 따라가지 않는다 · -h) 바로 아래의 작업 폴더 .vp-install.* 는 넘기지 않는다.
#   dbg10 I L1(반증 10회차 — 재현): 예전 'chown -R … .' 은 '이 설치는 건드리지 않습니다' 라고 알린 지난 실행의 작업 폴더와, 겹쳐 도는 다른 install.sh 가 지금
#   복사 중인 작업 폴더까지 서비스 계정 소유로 넘겼다 — 교체 구조(dbg2)의 전제 '작업 폴더는 root 만 들어간다' 가 깨졌다. 작업 폴더는 언제나 root 0700 으로 남긴다
#   (겹침 자체는 vp_install_lock 이 막는다 · 이 함수는 끊긴 실행이 남긴 폴더와 잠금 이전 판이 남긴 폴더 몫).
vp_chown_install_tree() {
  chown -h -- "$1" . || return 1
  find . -mindepth 1 \( -path './.vp-install.*' -prune \) -o -exec chown -h -- "$1" {} +
}
# vp_chown_retry <폴더> <계정:그룹> <건드리지 않을 파일 | ''> — 5) 의 chown -R(· vp_chown_tree_except)이 실패했을 때만 부른다(dbg1 I6).
#   포탈이 도는 채 재설치하면 포탈의 원자 쓰기 임시 파일(.tmp-* → rename)이 chown 이 목록을 읽은 뒤 사라져 chown 이 1 로 끝났고,
#   set -e 로 설치가 그 줄에서 끝났다(런타임 · 앱은 이미 새 것 · 단위 렌더 · 재시작이 빠짐 — 재현 dbg1 fable C-4).
#   몇 번 다시 하고, 그래도 실패면 **실제로 소유가 안 바뀐 것이 남았는지**를 본다(find 는 링크를 따라가지 않는다 · 건드리지 않을 파일은 빼고).
#   남은 것이 없으면 0(사라진 파일만 탓한 것) · 남았으면 사유와 함께 1(호출 줄이 set -e 로 멈춘다).
#   ⚠ INJPKG-01: 다시 할 때도 같은 함수로 — root 소유 호스트 키 파일을 넘기지 않고(vp_chown_tree_except) 링크를 따라가지 않는다(-h · -R 기본 -P).
#   dbg10 I L1: 설치 폴더(<폴더> 가 '.' · 고정한 자리)는 바로 아래 작업 폴더(.vp-install.*)를 빼고 넘긴다(vp_chown_install_tree) — 다시 할 때도 · 남은 것을 볼 때도 같다.
vp_chown_retry() {
  local dir="$1" owner="$2" keep="$3" shown="${4:-$1}" i u g left
  local -a skip=()
  if [[ "$dir" == . ]]; then skip=(-path './.vp-install.*' -prune -o); fi
  for i in 1 2 3; do
    sleep 1
    if [[ "$dir" == . ]]; then
      if vp_chown_install_tree "$owner" 2>/dev/null; then return 0; fi
    elif [[ -n "$keep" ]]; then
      if vp_chown_tree_except "$dir" "$owner" "$keep" 2>/dev/null; then return 0; fi
    elif chown -R -- "$owner" "$dir" 2>/dev/null; then
      return 0
    fi
  done
  u="${owner%%:*}"; g="${owner#*:}"
  # 확인할 수 없으면 '남은 것 없음' 으로 치지 않는다(find 가 계정 이름을 몰라 빈 출력을 내는 경우 등)
  # 반증 11회차 I L2: 무엇을 확인하지 못했는지(계정 · 그룹 · 폴더)를 사유에 싣는다 — 예전 문구는 그룹이 없어 멈춘 경우에도 그룹을 가리키지 않았다.
  left=""
  if [[ ! -d "$dir" || -L "$dir" ]]; then left="$shown 이 폴더가 아니거나 링크입니다"
  elif ! getent passwd "$u" >/dev/null 2>&1; then left="계정 $u 이 없습니다"
  elif ! getent group "$g" >/dev/null 2>&1; then left="그룹 $g 이 없습니다"
  fi
  if [[ -n "$left" ]]; then
    echo "✖ $shown 의 소유자를 $owner 로 바꾸지 못했고(위 chown 오류) 남은 것을 확인할 수도 없습니다($left) — 설치를 멈춥니다." >&2
    echo "  런타임 · 앱은 이미 이 패키지로 바뀌었고 서비스 단위 설치 · 재시작은 하지 않았습니다. 원인을 고친 뒤 install.sh 를 다시 실행하세요." >&2
    return 1
  fi
  if [[ -n "$keep" && -f "$keep" && ! -L "$keep" ]]; then
    left="$(find "$dir" \( -samefile "$keep" -prune \) -o \( ! -user "$u" -o ! -group "$g" \) -print -quit 2>/dev/null || true)"
  else
    left="$(find "$dir" "${skip[@]}" \( ! -user "$u" -o ! -group "$g" \) -print -quit 2>/dev/null || true)"
  fi
  if [[ -z "$left" ]]; then
    echo "⚠ $shown 의 chown 이 오류를 냈지만(도는 포탈이 쓰고 지운 임시 파일 등 — 위 오류) 남은 파일은 모두 $owner 소유입니다 — 설치를 계속합니다."
    return 0
  fi
  echo "✖ $shown 안에 소유자를 $owner 로 바꾸지 못한 것이 남았습니다(예: $left) — 설치를 멈춥니다(포탈이 읽거나 쓰지 못한다)." >&2
  echo "  런타임 · 앱은 이미 이 패키지로 바뀌었고 서비스 단위 설치 · 재시작은 하지 않았습니다. 그 파일을 확인한 뒤(변경 불가 속성 lsattr · 읽기 전용 마운트) install.sh 를 다시 실행하세요." >&2
  return 1
}
# vp_cd_prefix — (서브셸 안에서 부른다 — cwd 가 바뀐다) 설치 폴더로 들어가, 2) 에서 고정한 **그 폴더**(장치:inode)인지 본다. 0 = 들어감.
#   반증 3회차 M-1: 설치 폴더는 서비스 계정 소유라, 위 폴더가 sticky(1777)여도 그 계정이 자기 폴더 이름을 바꾸고 그 자리에 바깥으로 가는 링크를 둘 수 있다
#   (sticky 는 남의 항목만 막는다). 그래서 2) 뒤에도 root 가 설치 폴더 안을 바꾸는 곳(5) 소유 변경 · SELinux 보정 · 4) 설정 이전)은 '$PREFIX/…' 경로를
#   쓰지 않고 이 함수로 들어간 자리에서 상대 경로로 한다. 경로가 아니라 장치:inode 로 보는 이유 — 다른 계정이 쓸 수 있는 위 폴더면 같은 이름 자리에
#   그 안의 다른 root 폴더를 옮겨 놓을 수 있다(경로 대조는 같은 이름이라 통과한다). 장치:inode 가 같으면 그 폴더 자체다(경로 대조는 더할 것이 없어
#   두지 않는다 — 4회차 변이 D04 생존으로 확인 · 설치 폴더가 다른 곳으로 옮겨졌어도 그 폴더 안을 바꾸는 것이라 바깥에 작용하지 않는다).
vp_cd_prefix() {
  cd -P -- "$PREFIX" 2>/dev/null || return 1
  [[ "$(stat -c '%d:%i' -- . 2>/dev/null)" == "$VP_PREFIX_ID" ]]
}
# vp_prefix_parent_ok(설치 폴더의 위 길 판정) · vp_enter_child(이름으로 들어가기)는 release-verify-lib.sh 에 있다(dbg10 I — uninstall.sh 와 같은 함수 하나).

# vp_rma_env_request <portal.env> — RMA sudoers 를 넓히는 요청 값(RMA_SERVICE_UNITS·RMA_ALLOW_REBOOT)과 그 파일을 믿을 수 있는지.
#   v2.742(감사 INJPKG-03): portal.env 는 chown -R 로 서비스 계정 소유가 되고 포탈도 직접 쓴다(central/token.js) — 그 값으로 root 가
#   sudoers 를 넓히면 서비스 계정이 임의 유닛 제어·재부팅 권한을 스스로 줄 수 있었다. 연 파일(fd)의 소유자·권한을 보고 그 fd 에서
#   읽는다(확인 뒤 바꿔치기 차단 — vp_root_env_policy 와 같은 방식). chown -R **전에** 부른다(HOSTKEYS_ROOT 와 같은 이유).
#   결과(전역): VP_RMA_ENV_ROOT(1 = uid 0 소유 · 그룹/기타 쓰기 없음) · VP_RMA_UNITS(마지막 줄, 공백 구분) · VP_RMA_REBOOT(1 = true 줄 있음)
#   ⚠ grep 파이프를 쓰지 않는다 — set -o pipefail 에서 '줄 없음'(grep 1)이 설치를 조용히 끝냈다(v2.742 에 함께 고친 결함).
#   v2.744(최종 검토 RZ-REV-03): 예전에는 '[[ -f && ! -L ]]' 확인 뒤 그 경로를 다시 열었다(exec {fd}<) — 그 사이 서비스 계정이 이름을
#   FIFO 로 바꿔치기하면 root 설치기가 열기에서 시한 없이 멈췄고(쓰는 쪽이 열릴 때까지 — 재현 200회 중 5회), 링크로 바꾸면 따라 열었다.
#   이제 vp_cfg_snap(O_NOFOLLOW|O_NONBLOCK 한 번 열기 · 그 fd 에서 복사 · 소유자·권한 보존)으로 root 전용 임시 폴더에 옮긴 사본을 연다 —
#   사본의 소유자·권한이 곧 원본을 연 fd 의 것이라 '믿을지' 판정은 예전과 같다. 사본을 못 만들면(링크·FIFO·하드 링크·상한 초과 등 —
#   vp_cfg_snap 이 사유를 알린다) 요청 값을 읽지 않는다(요청 없음 — 넓히지 않는 쪽).
#   ⚠ vp_cfg_snap 이 정의되지 않았으면(이 함수만 떼어 부르는 테스트 — audit2742a) 예전처럼 경로를 직접 연다. install.sh 안에서는 언제나 있다.
vp_rma_env_request() {
  local f="$1" rd="$1" t="" fd st line
  VP_RMA_ENV_ROOT=0; VP_RMA_UNITS=""; VP_RMA_REBOOT=0
  [[ -e "$f" || -L "$f" ]] || return 0
  if declare -F vp_cfg_snap >/dev/null && declare -F vp_cfg_tmp >/dev/null; then
    if ! t="$(vp_cfg_tmp "$f")"; then
      echo "⚠ 임시 폴더를 만들지 못해 $f 의 RMA sudoers 요청 값(RMA_SERVICE_UNITS·RMA_ALLOW_REBOOT)을 읽지 않았습니다 — 요청이 없는 것으로 봅니다." >&2
      return 0
    fi
    if ! vp_cfg_snap "$f" "$t/portal.env"; then
      echo "⚠ $f 를 안전하게 읽지 못해(위 안내) RMA sudoers 요청 값(RMA_SERVICE_UNITS·RMA_ALLOW_REBOOT)을 읽지 않았습니다 — 요청이 없는 것으로 봅니다." >&2
      rm -rf -- "$t"
      return 0
    fi
    rd="$t/portal.env"
  fi
  if [[ ! -f "$rd" || -L "$rd" ]] || ! exec {fd}<"$rd"; then
    if [[ -n "$t" ]]; then rm -rf -- "$t"; fi
    return 0
  fi
  st="$(stat -L -c '%u %a' "/dev/fd/$fd" 2>/dev/null || echo 'x 0')"
  if [[ "${st%% *}" == 0 ]] && ! (( 8#${st##* } & 8#022 )); then VP_RMA_ENV_ROOT=1; fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      RMA_SERVICE_UNITS=*) VP_RMA_UNITS="${line#RMA_SERVICE_UNITS=}" ;;
      RMA_ALLOW_REBOOT=true*) VP_RMA_REBOOT=1 ;;
    esac
  done <&"$fd"
  exec {fd}<&-
  if [[ -n "$t" ]]; then rm -rf -- "$t"; fi
  VP_RMA_UNITS="${VP_RMA_UNITS//,/ }"
  return 0
}

# vp_rma_sudoers <계정> <portal.env 를 믿는가 1|0> <요청 유닛(공백 구분)> <요청 reboot 1|0> <지금 sudoers 파일>
#   RMA sudoers 내용을 stdout 으로 낸다. 믿을 수 있는 portal.env(root 소유)면 요청 그대로(예전 동작), 아니면 **지금 설치된(root 가
#   만든) sudoers 에 이미 있는 줄만** 남긴다 — 서비스 계정이 쓸 수 있는 값으로는 줄일 수만 있고 넓힐 수 없다(원격 RMA 배포가
#   root 로 쓴 줄은 업그레이드 설치 뒤에도 남는다). 더하지 않은 항목은 VP_RMA_IGNORED(공백 구분)에 남긴다.
vp_rma_sudoers() {
  local user="$1" trusted="$2" units="$3" reboot="$4" cur="$5" line u v re had_reboot=0
  local -a req=()
  local -A have=()
  VP_RMA_IGNORED=""
  if [[ "$trusted" != 1 && -f "$cur" && ! -L "$cur" ]]; then
    re='^'"$user"' ALL=\(root\) NOPASSWD: /usr/bin/systemctl (start|stop|restart) ([A-Za-z0-9][A-Za-z0-9@._-]{0,79})\.service$'
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ "$line" =~ $re ]]; then have["${BASH_REMATCH[2]}|${BASH_REMATCH[1]}"]=1
      elif [[ "$line" == "$user ALL=(root) NOPASSWD: /usr/bin/systemctl reboot" ]]; then had_reboot=1
      fi
    done < "$cur"
  fi
  printf '# vmware-portal RMA: 프리셋이 요구하는 systemctl 명령만 허용(commands.js sudo:true)\n%s ALL=(root) NOPASSWD: /usr/bin/systemctl restart vmware-portal.service\n' "$user"
  read -r -a req <<< "$units" || true   # 단어 나누기만 — 글롭(*)을 파일 이름으로 펼치지 않는다
  for u in "${req[@]}"; do
    [[ "$u" =~ ^[A-Za-z0-9][A-Za-z0-9@._-]{0,79}$ ]] || continue
    if [[ "$trusted" == 1 ]] || [[ -n "${have["$u|start"]:-}" && -n "${have["$u|stop"]:-}" && -n "${have["$u|restart"]:-}" ]]; then
      for v in start stop restart; do printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl %s %s.service\n' "$user" "$v" "$u"; done
    else
      VP_RMA_IGNORED="${VP_RMA_IGNORED:+$VP_RMA_IGNORED }$u"
    fi
  done
  if [[ "$reboot" == 1 ]]; then
    if [[ "$trusted" == 1 || $had_reboot -eq 1 ]]; then printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl reboot\n' "$user"
    else VP_RMA_IGNORED="${VP_RMA_IGNORED:+$VP_RMA_IGNORED }reboot"
    fi
  fi
  return 0
}

# ── 호스트 접근 제어 firewall-cmd 인자 검사 래퍼 — 보안 잔여 11-27 M-5 ──────────────────────────────────────────────
# 예전 sudoers 는 서비스 계정에 /usr/bin/firewall-cmd 를 **인자 제한 없이** 허용했다 — 서비스 계정(같은 계정으로 도는 RMA 인스턴스 포함 ·
#   RMA 유닛은 NoNewPrivileges=false)이 탈취되면 기본 존 바꾸기 · direct passthrough · panic · forward-port · 파일 읽기(--*-from-file)로
#   방화벽 전체를 바꿀 수 있었다(2026-09-12 감사 M-5). 이제 root 소유 래퍼(패키지의 vmware-portal-firewall-cmd)를 두고 sudoers 는 그 파일
#   하나만 허용한다. 래퍼는 포탈이 실제로 쓰는 인자 형태만 받는다. 경로는 server/src/hostaccess/exec.js FW_WRAPPER · uninstall.sh 와 같다(시험이 대조).
#   호스트 단위 하나다(prefix 와 무관 — /etc/sudoers.d/vmware-portal-hostaccess 와 수명이 같다).
#   ⚠ 바꿔치기 방지는 '그 길 전체를 root 만 바꿀 수 있는가' 판정(vp_path_controllers — 링크가 놓인 폴더까지) 하나가 전부다 — sudo 는 명령 파일의
#     소유자를 보지 않는다. 포탈 서버의 확인(exec.js wrapperState)은 이상을 알리고 멈추는 장치다.
VP_FW_WRAPPER=/usr/local/libexec/vmware-portal-firewall-cmd

# vp_fw_wrapper_install <원본(root 가 푼 패키지 안)> <설치 경로> — 0 = 길 전체가 root 전용인 곳에 root 소유 0755 일반 파일로 놓였다 · 1 = 실패(사유를 알린다)
vp_fw_wrapper_install() {
  local src="$1" dst="$2" dir tmp c
  dir="$(dirname -- "$dst")"
  if [[ ! -f "$src" || -L "$src" ]]; then echo "⚠ 패키지에 방화벽 인자 검사 래퍼($src)가 없거나 일반 파일이 아닙니다." >&2; return 1; fi
  if ! declare -F vp_path_controllers >/dev/null; then echo "⚠ release-verify-lib.sh 가 없어 래퍼를 둘 폴더의 길을 확인할 수 없습니다 — 래퍼를 두지 않습니다." >&2; return 1; fi
  ( umask 022; mkdir -p -- "$dir" ) || { echo "⚠ $dir 를 만들지 못했습니다." >&2; return 1; }
  if ! c="$(vp_path_controllers "$dir")" || [[ -n "$c" ]]; then
    echo "⚠ $dir 로 가는 길을 root 말고도 바꿀 수 있어($c) 방화벽 래퍼를 두지 않습니다." >&2; return 1
  fi
  if [[ -d "$dst" && ! -L "$dst" ]]; then echo "⚠ $dst 가 폴더라 방화벽 래퍼를 두지 않습니다." >&2; return 1; fi
  tmp="$dst.new.$$"
  rm -f -- "$tmp"
  if ! install -o 0 -g 0 -m 0755 -- "$src" "$tmp"; then rm -f -- "$tmp"; echo "⚠ 방화벽 래퍼를 복사하지 못했습니다." >&2; return 1; fi
  # rename — 그 자리에 링크가 있어도 따라가지 않고 링크를 갈아끼운다
  if ! mv -fT -- "$tmp" "$dst"; then rm -f -- "$tmp"; echo "⚠ 방화벽 래퍼를 제자리에 두지 못했습니다." >&2; return 1; fi
  if [[ ! -f "$dst" || -L "$dst" || "$(stat -c '%u %a' -- "$dst" 2>/dev/null)" != "0 755" ]] || [[ "$(sha256sum < "$src")" != "$(sha256sum < "$dst")" ]]; then
    echo "⚠ 방화벽 래퍼($dst)를 root 소유 0755 로 확인하지 못했습니다." >&2; return 1
  fi
  if ! c="$(vp_path_controllers "$dst")" || [[ -n "$c" ]]; then echo "⚠ 방화벽 래퍼($dst)의 길을 root 말고도 바꿀 수 있습니다($c)." >&2; return 1; fi
  if command -v restorecon >/dev/null 2>&1; then restorecon -F -- "$dst" 2>/dev/null || true; fi   # SELinux 기본 라벨
  return 0
}

# vp_hostaccess_sudoers <계정> <래퍼 준비 1|0> <래퍼 경로> <지금 sudoers 파일> — 내용을 stdout 으로 · VP_HA_LEGACY(1 = 옛 줄을 남겼다)
#   래퍼가 준비됐으면 래퍼 하나만(옛 무제한 줄은 지운다 — 좁히기). 못 했으면 새로 넓히지 않는다 — 그 계정의 옛 줄이 **지금 파일에** 있을 때만 남기고
#   (기능 유지 · 알린다), 없으면 sshd 줄만 둔다.
vp_hostaccess_sudoers() {
  local user="$1" ok="$2" wrapper="$3" cur="$4" legacy
  legacy="$user ALL=(root) NOPASSWD: /usr/bin/firewall-cmd"
  VP_HA_LEGACY=0
  printf '# vmware-portal 호스트 접근 제어(v2.485 · 보안 잔여 11-27 M-5): firewalld 는 인자 검사 래퍼로만 + sshd 서비스 중지/재개만 허용\n'
  if [[ "$ok" == 1 ]]; then
    printf '%s ALL=(root) NOPASSWD: %s\n' "$user" "$wrapper"
  elif [[ -f "$cur" && ! -L "$cur" ]] && grep -qxF -- "$legacy" "$cur" 2>/dev/null; then
    printf '%s\n' "$legacy"
    VP_HA_LEGACY=1
  fi
  printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl stop sshd.service, /usr/bin/systemctl start sshd.service, /usr/bin/systemctl disable sshd.service, /usr/bin/systemctl enable sshd.service\n' "$user"
  return 0
}

# ── CONFIG_DIR 파일 안전 쓰기 — v2.744(감사 INJPKG-01) ──────────────────────────────────────────────────────────────
# CONFIG_DIR 은 서비스 계정 소유(chmod 0750, 아래 5)라 서비스 계정이 그 안의 파일을 지우고 심볼릭 링크·하드 링크로 바꿔 둘 수 있다.
#   예전에는 root 로 도는 이 스크립트가 rma-<인스턴스>.env·settings-owners.txt·portal.env 를 경로 그대로 chown·chmod·cat >·
#   printf >·sed -i·>> 해서 링크를 따라갔다 — 서비스 계정이 고른 임의 파일(/etc/shadow 등)이 서비스 계정 소유·0640 이 되거나
#   root 소유로 새로 만들어졌다(로컬 권한 상승, 재현됨). v2.741·v2.742 가 앱 트리·portal.env 값에 세운 '서비스 계정을 믿지 않는다'
#   규칙을 CONFIG_DIR 파일 권한 경로에도 적용한다. 규칙 셋:
#   ① 경로는 lstat 으로만 판정한다(vp_cfg_state) — 링크·일반 파일 아님·하드 링크면 건드리지 않고 알린다.
#   ② 내용·소유자·권한은 root 전용 임시 폴더(CONFIG_DIR 의 부모 아래 — 서비스 계정이 쓸 수 없다)에서 다 맞춘다.
#   ③ 제자리에는 rename(mv -T)으로만 놓는다 — rename 은 링크를 따라가지 않으므로 ①의 확인 뒤에 바꿔치기해도 따라가지 않는다.
#      읽어야 하는 원본은 vp_cfg_snap 으로 그 임시 폴더에 옮긴 사본에서 읽는다(재귀 없음 · 링크를 따라가지 않음 · 일반 파일만).
#   ⚠ 하드 링크는 fs.protected_hardlinks(배포판 기본 1)가 남의 파일에 거는 것을 막는다는 전제다 — ①이 링크 수 1 만 받는다.

# vp_cfg_state <파일> — 0 = 일반 파일(링크 아님·링크 수 1) · 1 = 없음(매달린 링크도 없음) · 2 = 건드리면 안 됨(stderr 에 알린다).
vp_cfg_state() {
  local f="$1" n
  if [[ -L "$f" ]]; then
    echo "⚠ $f 는 심볼릭 링크입니다 — root 로 따라가 쓰거나 소유자·권한을 바꾸지 않도록 건너뜁니다(서비스 계정이 심은 링크일 수 있습니다)." >&2
    echo "  링크를 지우고 내용을 확인한 일반 파일로 둔 뒤 install.sh 를 다시 실행하세요." >&2
    return 2
  fi
  [[ -e "$f" ]] || return 1
  if [[ ! -f "$f" ]]; then
    echo "⚠ $f 는 일반 파일이 아닙니다 — 건너뜁니다." >&2
    return 2
  fi
  n="$(stat -c %h -- "$f" 2>/dev/null || echo 0)"
  if [[ "$n" != 1 ]]; then
    echo "⚠ $f 는 하드 링크입니다(링크 수 $n) — 다른 파일과 같은 내용일 수 있어 건너뜁니다. 일반 파일로 다시 만든 뒤 install.sh 를 다시 실행하세요." >&2
    return 2
  fi
  return 0
}

# vp_cfg_tmp <대상 파일> — root 전용 임시 폴더(0700)를 대상 폴더의 부모 아래에 만들고 그 경로를 낸다(같은 파일 시스템이라 rename 이
#   한 번에 된다). 부모에 못 만들면 기본 임시 폴더에 — 그때 mv 는 대상을 지우고 새로(O_EXCL) 만들어 옮기므로 역시 링크를 따라가지 않는다.
vp_cfg_tmp() {
  local base
  base="$(dirname -- "$(dirname -- "$1")")"
  mktemp -d -- "$base/.vmware-portal-cfg.XXXXXX" 2>/dev/null || mktemp -d 2>/dev/null
}

# vp_cfg_snap <원본> <사본(없는 경로 — root 전용 임시 폴더 안)> — 원본이 일반 파일(링크 아님·링크 수 1·상한 이하)일 때만 내용·소유자·
#   권한·시각(·SELinux 라벨·ACL·확장 속성)을 사본으로 옮긴다. 반환 0 = 옮김 · 1 = 읽기·쓰기 실패 · 2 = 건너뜀(stderr 에 사유).
#   v2.744(회귀 검토 GJ-R2): 예전 'cp -a' 는 재귀라, 확인 뒤 원본을 폴더로 바꿔치기하면 root 가 서비스 계정 트리를 root 전용 임시 폴더에
#   통째로 복사한 뒤에야 거절했다(설치 지연·루트 파일 시스템 I/O — 재현됨). 지금은
#   ① 패키지 node(VP_CFG_NODE)로 원본을 O_NOFOLLOW|O_NONBLOCK 으로 한 번 열고, 그 fd 를 fstat 해 확인한 뒤 그 fd 에서 읽는다 —
#      확인 뒤 링크·폴더·FIFO(열기에서 매달리지 않는다)·하드 링크·큰 파일로 바꿔치기해도 따라가거나 복사하지 않는다.
#   ② node 를 쓸 수 없으면(없음·실행 불가) lstat 확인 + 재귀 없는 'cp -P --preserve=all'(원본을 O_NOFOLLOW 로 열고 같은 inode 인지
#      확인한다) + 시한(확인 뒤 FIFO 로 바뀌면 cp 가 열기에서 멈춘다) + 사본 크기 확인.
#   상한은 VP_CFG_MAX_BYTES(기본 16MiB — CONFIG_DIR 의 설정 파일은 수 KB 다. 넘으면 그 사실을 알리고 건너뛴다).
#   v2.744(최종 검토 RZ-REV-02): POSIX ACL(system.posix_acl_access)·그 밖의 확장 속성(xattr)도 옮긴다 — 예전 node 경로는 내용·소유자·
#   권한·시각·SELinux 라벨만 옮겨, 같은 파일이 cp 폴백(--preserve=all)으로는 ACL 을 지키고 node 경로로는 잃었다(vp_cfg_fix 가 그 사본을
#   제자리에 놓으면 관리자가 건 ACL 이 조용히 사라졌다). node 에는 xattr API 가 없으므로, node 가 연 fd 를 자식의 fd 3 으로 넘기고
#   'cp --attributes-only --preserve=all -- /dev/fd/3 <사본>' 으로 옮긴다 — /dev/fd/3 은 이미 연 파일(같은 inode)을 가리키는 마법 링크라
#   경로를 다시 찾지 않는다(링크를 따라가지 않는다는 성질 그대로 · chcon --reference=/dev/fd/3 과 같은 방식). 옮기지 못하면(파일 시스템
#   미지원 등) 사본은 쓰되 그 사실을 한 줄 알린다. cp 가 사본 크기를 바꾸면(내용을 건드리면) 사본을 버린다(1). cp 폴백도 cp 가 속성을
#   옮기지 못했다고 말하면 그 첫 줄을 알린다(예전에는 2>/dev/null 로 버렸다).
vp_cfg_snap() {
  local src="$1" dst="$2" max="${VP_CFG_MAX_BYTES:-}" node="${VP_CFG_NODE:-}" secs="${VP_CFG_COPY_TIMEOUT:-}" why="" r=0 st err=""
  [[ "$max" =~ ^[0-9]+$ ]] || max=16777216
  [[ "$secs" =~ ^[1-9][0-9]*$ ]] || secs=60
  local js='const fs=require("fs"),C=fs.constants,[src,dst,mx,sc]=process.argv.slice(1),max=Number(mx);
const q=(m,c)=>{process.stdout.write(String(m));process.exit(c)};
let fd,o,t=0,xw="";
try{fd=fs.openSync(src,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK|C.O_NOCTTY)}catch(e){q(e.code==="ELOOP"?"link":e.code==="ENOENT"?"absent":"open:"+e.code,10)}
const s=fs.fstatSync(fd);
if(!s.isFile())q("notreg",10);
if(s.nlink!==1)q("nlink:"+s.nlink,10);
if(!(s.size<=max))q("size:"+s.size,10);
try{o=fs.openSync(dst,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600)}catch(e){q("dst:"+e.code,11)}
try{const b=Buffer.alloc(65536);let n;
while((n=fs.readSync(fd,b,0,b.length,null))>0){t+=n;if(t>max)q("size:"+t,10);let w=0;while(w<n)w+=fs.writeSync(o,b,w,n-w)}
fs.fchownSync(o,s.uid,s.gid);fs.fchmodSync(o,s.mode&0o7777);fs.futimesSync(o,s.atime,s.mtime)}catch(e){q("io:"+(e.code||"error"),11)}
try{const x=require("child_process").spawnSync("cp",["--attributes-only","--preserve=all","--","/dev/fd/3",dst],{stdio:["ignore","ignore","pipe",fd],encoding:"utf8",timeout:Number(sc)*1000});
const m=String(x.stderr||"").trim().split("\n")[0];
if(x.error)xw=x.error.code||"error";else if(x.status!==0||m)xw=m||("cp "+x.status)}catch(e){xw=e.code||"error"}
try{if(fs.fstatSync(o).size!==t)q("io:attrs-size",11)}catch(e){q("io:"+(e.code||"error"),11)}
if(fs.existsSync("/sys/fs/selinux/enforce")){try{require("child_process").spawnSync("chcon",["--reference=/dev/fd/3","--",dst],{stdio:["ignore","ignore","ignore",fd]})}catch(e){}}
fs.closeSync(o);fs.closeSync(fd);
if(xw)process.stdout.write("xattr:"+xw.replace(/\s+/g," ").slice(0,300))'
  if [[ -n "$node" && -x "$node" ]]; then
    why="$("$node" -e "$js" -- "$src" "$dst" "$max" "$secs" 2>/dev/null)" || r=$?
    case $r in
      0) if [[ "$why" == xattr:* ]]; then
           echo "⚠ $src 의 ACL·확장 속성을 사본에 옮기지 못했습니다(${why#xattr:}) — 내용·소유자·권한·시각은 옮겼습니다." >&2
         fi
         return 0 ;;
      10) case "$why" in
            link) echo "⚠ $src 는 심볼릭 링크입니다 — root 로 따라가 읽지 않도록 복사하지 않습니다." >&2 ;;
            absent) echo "⚠ $src 가 없어졌습니다 — 복사하지 않습니다." >&2 ;;
            notreg) echo "⚠ $src 는 일반 파일이 아닙니다(폴더·FIFO 등) — 복사하지 않습니다." >&2 ;;
            nlink:*) echo "⚠ $src 는 하드 링크입니다(링크 수 ${why#nlink:}) — 복사하지 않습니다." >&2 ;;
            size:*) echo "⚠ $src 가 너무 큽니다(${why#size:}바이트 — 상한 ${max}바이트) — 복사하지 않습니다(정상 설정 파일은 수 KB 입니다)." >&2 ;;
            *) echo "⚠ $src 를 열지 못했습니다(${why}) — 복사하지 않습니다." >&2 ;;
          esac
          rm -f -- "$dst"; return 2 ;;
      11) echo "⚠ $src 를 복사하지 못했습니다(${why})." >&2; rm -f -- "$dst"; return 1 ;;
    esac
    # node 가 실행은 됐지만 0·10·11 이 아닌 코드로 끝났다(라이브러리 누락 127 · 실행 형식 126 · 잘못된 NODE_OPTIONS 9 · 예외 1 · 신호) — 아래 cp 경로로.
    #   v2.744(최종 검토 RZ-REV-01): r 을 되돌리지 않아 cp 가 성공해도 '복사하지 못했습니다(그사이 링크로 바뀌었을 수 있다)' + 2 로 끝났다
    #   (주석이 약속한 폴백이 죽어 있었고, 원인을 서비스 계정의 바꿔치기로 잘못 지목했다). 실제 원인(node 비정상 종료)을 한 번 알린다.
    #   (실행 불가 마운트·node 없음은 위 -x 가 거짓이라 여기 오지 않고 r=0 인 채 cp 경로로 간다.)
    rm -f -- "$dst"
    if [[ -z "${VP_CFG_NODE_WARNED:-}" ]]; then
      echo "⚠ 패키지 node($node)가 정상 종료하지 않아(종료 코드 $r) 설정 파일 사본을 cp 로 만듭니다(재귀 없는 cp · 시한 · 크기 확인)." >&2
      VP_CFG_NODE_WARNED=1
    fi
    r=0
  fi
  if [[ -L "$src" ]]; then echo "⚠ $src 는 심볼릭 링크입니다 — root 로 따라가 읽지 않도록 복사하지 않습니다." >&2; return 2; fi
  if [[ ! -f "$src" ]]; then echo "⚠ $src 는 일반 파일이 아닙니다(폴더·FIFO 등이거나 없음) — 복사하지 않습니다." >&2; return 2; fi
  st="$(stat -c '%h %s' -- "$src" 2>/dev/null || echo 'x 0')"
  if [[ "${st%% *}" != 1 ]]; then echo "⚠ $src 는 하드 링크입니다(링크 수 ${st%% *}) — 복사하지 않습니다." >&2; return 2; fi
  if (( ${st##* } > max )); then
    echo "⚠ $src 가 너무 큽니다(${st##* }바이트 — 상한 ${max}바이트) — 복사하지 않습니다(정상 설정 파일은 수 KB 입니다)." >&2; return 2
  fi
  local -a to=()
  if command -v timeout >/dev/null 2>&1; then to=(timeout "$secs"); fi
  err="$("${to[@]}" cp -P --preserve=all -- "$src" "$dst" 2>&1 >/dev/null)" || r=$?
  if [[ $r -ne 0 ]]; then
    rm -f -- "$dst"
    if [[ $r -eq 124 ]]; then echo "⚠ $src 복사가 시한(${secs}초)을 넘겨 끊었습니다(그사이 FIFO 등으로 바뀌었을 수 있다) — 복사하지 않습니다." >&2
    else echo "⚠ $src 를 복사하지 못했습니다(그사이 링크·일반 파일 아님으로 바뀌었을 수 있다) — 복사하지 않습니다." >&2
    fi
    return 2
  fi
  st="$(stat -c '%s' -- "$dst" 2>/dev/null || echo x)"
  if [[ -L "$dst" || ! -f "$dst" || ! "$st" =~ ^[0-9]+$ ]] || (( st > max )); then
    rm -f -- "$dst"
    echo "⚠ $src 의 사본이 일반 파일이 아니거나 상한(${max}바이트)을 넘었습니다(그사이 바뀌었을 수 있다) — 복사하지 않습니다." >&2; return 2
  fi
  # cp --preserve=all 은 ACL·확장 속성을 옮기지 못해도 성공(0)으로 끝내고 그 사실을 stderr 에만 쓴다 — 버리지 않고 알린다(RZ-REV-02).
  if [[ -n "$err" ]]; then
    echo "⚠ $src 의 속성 일부(ACL·확장 속성 등)를 사본에 옮기지 못했습니다(${err%%$'\n'*}) — 내용·소유자·권한은 옮겼습니다." >&2
  fi
  return 0
}

# vp_cfg_attrs <원본 사본> <새 파일> <대상 이름(안내용)> — root 전용 임시 폴더 안의 두 파일 사이에서 ACL·확장 속성(·SELinux 라벨·소유자·
#   권한)을 옮긴다(내용·시각은 그대로). vp_cfg_set_line 이 새로 쓴 파일이 원본의 ACL 을 잃지 않게(v2.744 최종 검토 RZ-REV-02 — 예전
#   'sed -i' 는 ACL 을 지켰다). 두 경로 모두 서비스 계정이 쓸 수 없는 임시 폴더 안이라 경로로 열어도 된다.
#   반환 0 = 옮김(옮기지 못한 속성은 한 줄 알린다) · 1 = cp 가 새 파일의 크기를 바꿨다(내용을 건드림 — 쓰지 않는다).
vp_cfg_attrs() {
  local from="$1" to="$2" label="$3" sz sz2 err="" r=0
  sz="$(stat -c %s -- "$to" 2>/dev/null || echo x)"
  err="$(cp --attributes-only --preserve=all --no-preserve=timestamps -- "$from" "$to" 2>&1 >/dev/null)" || r=$?
  sz2="$(stat -c %s -- "$to" 2>/dev/null || echo y)"
  if [[ "$sz" != "$sz2" ]]; then
    echo "⚠ $label 의 속성을 옮기다 새 파일의 크기가 바뀌었습니다($sz → $sz2바이트) — 이 파일을 쓰지 않습니다." >&2
    return 1
  fi
  if [[ $r -ne 0 || -n "$err" ]]; then
    err="${err%%$'\n'*}"
    echo "⚠ $label 의 ACL·확장 속성을 새 파일에 옮기지 못했습니다(${err:-cp 종료 코드 $r}) — 내용·소유자·권한은 맞췄습니다." >&2
  fi
  return 0
}

# vp_cfg_place <준비한 파일> <대상> <new|replace> — 준비한 일반 파일을 rename 으로 제자리에 놓는다.
#   new = 그 자리에 무엇이든(매달린 링크 포함) 있으면 놓지 않는다(2) · replace = 그 자리의 이름만 바꾼다(링크를 따라가지 않는다).
vp_cfg_place() {
  local src="$1" dst="$2" how="$3"
  [[ -f "$src" && ! -L "$src" ]] || return 1
  if [[ "$how" == new ]]; then
    mv -n -T -- "$src" "$dst" 2>/dev/null || true
    if [[ -e "$src" || -L "$src" ]]; then
      echo "⚠ $dst 가 그사이에 생겨(서비스 계정이 만든 것일 수 있다) 새로 만들지 않았습니다 — 확인한 뒤 install.sh 를 다시 실행하세요." >&2
      return 2
    fi
    return 0
  fi
  mv -f -T -- "$src" "$dst" 2>/dev/null || { echo "⚠ $dst 를 바꾸지 못했습니다(폴더로 바뀌었을 수 있다) — 건너뜁니다." >&2; return 1; }
  return 0
}

# vp_cfg_create <대상> <소유 계정:그룹> <권한> — 없는 파일을 stdin 내용으로 만든다(임시 폴더에서 내용·소유자·권한을 맞춘 뒤 new 로 놓는다).
#   반환 0 = 만듦 · 1 = 실패 · 2 = 대상이 있어(또는 그사이 생겨) 만들지 않음.
vp_cfg_create() {
  local dst="$1" owner="$2" mode="$3" t rc=0
  t="$(vp_cfg_tmp "$dst")" || { echo "⚠ 임시 폴더를 만들지 못해 $dst 를 만들지 않았습니다." >&2; return 1; }
  if cat > "$t/new" && chown -- "$owner" "$t/new" && chmod -- "$mode" "$t/new"; then
    vp_cfg_place "$t/new" "$dst" new || rc=$?
  else
    echo "⚠ $dst 를 만들지 못했습니다(내용·소유자·권한)." >&2; rc=1
  fi
  rm -rf -- "$t"
  return $rc
}

# vp_cfg_copy_new <원본> <대상> — 없는 대상에 원본(일반 파일일 때만)을 vp_cfg_snap 으로 옮긴다(소유자·권한 보존). 반환은 vp_cfg_create 와 같다.
#   원본이 링크·폴더·FIFO·하드 링크·상한 초과면 사본을 만들지 않는다(v2.744 회귀 검토 GJ-R2 — 예전 cp -a 는 폴더를 통째로 복사했다).
vp_cfg_copy_new() {
  local src="$1" dst="$2" t rc=0
  t="$(vp_cfg_tmp "$dst")" || return 1
  if vp_cfg_snap "$src" "$t/new" && [[ -f "$t/new" && ! -L "$t/new" ]]; then
    vp_cfg_place "$t/new" "$dst" new || rc=$?
  else
    echo "⚠ $src 를 옮기지 못했습니다(일반 파일이 아님) — 건너뜁니다." >&2; rc=1
  fi
  rm -rf -- "$t"
  return $rc
}

# vp_cfg_fix <대상> <소유 계정:그룹> <권한(chmod 표기)> [<원래 소유 uid 조건>] — 있는 일반 파일의 소유자·권한을 맞춘다.
#   경로에 chown·chmod 하지 않는다(chmod 는 링크를 따라간다) — vp_cfg_snap 사본을 맞춰 replace 로 바꿔 놓는다. 이미 맞으면 건드리지 않는다.
#   uid 조건을 주면 사본(=그때 그 자리에 있던 파일)의 소유자가 그 uid 일 때만 맞춘다. 반환 0 = 맞음/맞춤 · 1 = 실패 · 2 = 건너뜀.
vp_cfg_fix() {
  local dst="$1" owner="$2" mode="$3" need="${4:-}" t rc=0 before after
  t="$(vp_cfg_tmp "$dst")" || { echo "⚠ 임시 폴더를 만들지 못해 $dst 의 소유자·권한을 맞추지 않았습니다." >&2; return 1; }
  # v2.744(회귀 검토 GJ-R2): 사본은 vp_cfg_snap(재귀 없음 — 확인 뒤 폴더로 바꿔치기해도 트리를 복사하지 않는다)
  if vp_cfg_snap "$dst" "$t/cur" && [[ -f "$t/cur" && ! -L "$t/cur" ]] \
     && { [[ -z "$need" ]] || [[ "$(stat -c %u -- "$t/cur" 2>/dev/null)" == "$need" ]]; }; then
    before="$(stat -c '%u:%g %a' -- "$t/cur")"
    if chown -- "$owner" "$t/cur" && chmod -- "$mode" "$t/cur"; then
      after="$(stat -c '%u:%g %a' -- "$t/cur")"
      if [[ "$before" != "$after" ]]; then vp_cfg_place "$t/cur" "$dst" replace || rc=$?; fi
    else
      rc=1
    fi
  else
    echo "⚠ $dst 의 소유자·권한을 맞추지 않았습니다(그사이 링크·일반 파일 아님·다른 소유자로 바뀌었을 수 있다)." >&2; rc=2
  fi
  rm -rf -- "$t"
  return $rc
}

# vp_cfg_set_line <대상> <KEY> <VALUE> — 있는 일반 파일에서 'KEY=' 로 시작하는 줄을 전부 KEY=VALUE 로 바꾸고 없으면 끝에 붙인다
#   (예전 'grep … || echo … >>' + 'sed -i s#^KEY=.*#…#' 와 같은 결과 — 마지막 줄에 줄바꿈이 없어도 이어 붙이지 않는다).
#   바뀐 것이 없으면 쓰지 않는다. 소유자·권한·SELinux 라벨은 원본 그대로(vp_cfg_snap 사본에서 고쳐 replace 로 놓는다).
#   v2.744(회귀 검토 GJ-R1): 예전에는 bash 문자열에 한 줄씩 덧붙였다(out+=) — 덧붙일 때마다 전체를 다시 복사해 크기의 제곱에 비례했다
#   (서비스 계정이 portal.env 를 키우면 root 설치기가 수 분~수 시간 멈춘다 — 실측 3.3MB 5.9초). 지금은 awk 한 번(선형)이고 결과는 예전과
#   같다(줄 맨 앞 'KEY=' 글자 그대로 일치 — CONFIG_DIR_X= 와 섞지 않는다 · 마지막 줄 줄바꿈 보충 · 없으면 끝에 추가). 키·값은 ENVIRON
#   으로 넘긴다(awk -v 는 값의 역슬래시를 해석한다). 크기 상한은 vp_cfg_snap 이 건다(넘으면 알리고 건너뛴다).
vp_cfg_set_line() {
  local dst="$1" key="$2" val="$3" t rc=0
  t="$(vp_cfg_tmp "$dst")" || { echo "⚠ 임시 폴더를 만들지 못해 $dst 의 $key 줄을 맞추지 않았습니다." >&2; return 1; }
  if ! vp_cfg_snap "$dst" "$t/cur" || [[ ! -f "$t/cur" || -L "$t/cur" ]]; then
    echo "⚠ $dst 를 읽지 못해(그사이 링크·일반 파일 아님으로 바뀌었거나 상한을 넘었을 수 있다) $key 줄을 맞추지 않았습니다." >&2
    rm -rf -- "$t"; return 2
  fi
  # shellcheck disable=SC2016  # $0 은 awk 의 것이다
  if ! VP_K="$key" VP_V="$val" LC_ALL=C awk 'BEGIN { k = ENVIRON["VP_K"] "="; r = ENVIRON["VP_K"] "=" ENVIRON["VP_V"]; s = 0 }
      index($0, k) == 1 { print r; s = 1; next }
      { print }
      END { if (!s) print r }' < "$t/cur" > "$t/new"; then
    echo "⚠ $dst 의 $key 줄을 만들지 못했습니다(awk 실패) — 건드리지 않았습니다." >&2
    rm -rf -- "$t"; return 1
  fi
  if ! cmp -s -- "$t/cur" "$t/new"; then
    # v2.744(최종 검토 RZ-REV-02): 새 파일은 원본 사본($t/cur)의 ACL·확장 속성도 받는다(vp_cfg_attrs) — 예전 'sed -i' 는 지켰다.
    if chown --reference="$t/cur" -- "$t/new" && chmod --reference="$t/cur" -- "$t/new" && vp_cfg_attrs "$t/cur" "$t/new" "$dst"; then
      { command -v chcon >/dev/null 2>&1 && chcon --reference="$t/cur" -- "$t/new" 2>/dev/null; } || true
      vp_cfg_place "$t/new" "$dst" replace || rc=$?
    else
      rc=1
    fi
  fi
  rm -rf -- "$t"
  return $rc
}

# vp_rma_env_file <config_dir> <인스턴스> <서비스 계정> — RMA 인스턴스 환경 파일(rma-<인스턴스>.env)을 준비한다.
#   없으면 기본 내용으로 만들고(서비스 계정 소유·0640), 있으면 소유자·권한만 맞춘다. 반환 0 = 그 인스턴스를 기동해도 된다 ·
#   그 밖 = 링크·일반 파일 아님 등으로 건너뛰었다(그 인스턴스를 기동하지 않는다 — systemd 가 root 로 그 링크를 따라 읽지 않게).
vp_rma_env_file() {
  local cdir="$1" inst="$2" user="$3" f st=0
  f="$cdir/rma-$inst.env"
  vp_cfg_state "$f" || st=$?
  case $st in
    1) printf 'RMA_INSTANCE=%s\nRMA_PRIORITY=100\n' "$inst" | vp_cfg_create "$f" "$user:$user" 0640 || return $? ;;
    0) vp_cfg_fix "$f" "$user:$user" 0640 || st=$?
       # 2 = 그사이 링크 등으로 바뀜 → 기동하지 않는다 · 1 = 임시 폴더·소유자 맞추기 실패(파일은 확인한 일반 파일) → 알리고 기동은 한다
       if [[ $st -eq 2 ]]; then return 2; fi
       if [[ $st -ne 0 ]]; then echo "⚠ $f 의 소유자·권한(서비스 계정 · 0640)을 맞추지 못했습니다 — 파일은 그대로 두고 인스턴스는 기동합니다." >&2; fi ;;
    *) return 2 ;;
  esac
  return 0
}

# vp_cfg_settings_owners <config_dir> — '설정' 화면 접근 계정 파일이 없으면 주석만 담은 예시를 만든다(root 소유 0600 —
#   아래 5) 의 chown -R 이 서비스 계정 소유로 넘긴다. 예전과 같은 최종 상태). 링크면 만들지 않고 알린다.
vp_cfg_settings_owners() {
  local f="$1/settings-owners.txt" st=0
  vp_cfg_state "$f" || st=$?
  [[ $st -eq 1 ]] || return 0
  if vp_cfg_create "$f" 0:0 0600 <<'OWNERS'
# '설정' 탭을 볼 수 있는 계정 목록 — 한 줄에 하나(# 은 주석).
# 여기에 적은 계정은 포탈 UI에서 지울 수 없습니다(서버 파일이 우선 합산).
# 수퍼관리자 noainred 는 항상 자동 포함됩니다.
# 예)
# noainred
OWNERS
  then
    echo "==> 설정 접근 계정 파일 생성: $f"
  fi
  return 0
}

# vp_gen_secret — AUTH_SECRET 으로 쓸 32바이트 난수를 64자리 16진(소문자)으로 stdout 에 낸다. 반환 0 = 냄 · 1 = 쓸 수 있는 도구가 없다(아무것도 내지 않는다).
#   v2.744(최종 수정분 검토 PKG-01): 예전에는 4) 에서 "$PREFIX/runtime/node/bin/node" 를 root 로 실행했다. 부모 $PREFIX/runtime 은 지난 설치의
#   5) chown -R 로 서비스 계정 소유라, 2) 가 root 로 새로 복사한 node 를 3) 의 mv·cp -a(수 초) 동안 서비스 계정이 rename 으로 갈아끼울 수 있었다
#   (같은 부모 안의 rename 은 옮기는 폴더의 쓰기 권한을 요구하지 않는다 — 재현됨: 서비스 계정이 둔 스크립트가 uid 0 으로 실행됐다).
#   아래 VP_CFG_NODE 규칙('$PREFIX/runtime/node 는 root 로 실행하지 않는다')을 이 경로도 따른다. root 가 믿는 도구만 쓴다 — 순서:
#   ① 패키지 node(VP_CFG_NODE — 이 스크립트와 같은 신뢰) ② openssl rand ③ od(/dev/urandom). 결과가 64자리 16진이 아니면 다음 도구로 넘어가고,
#   전부 실패하면 1 이다(빈 AUTH_SECRET 금지 — 부르는 쪽이 portal.env 를 만들지 않고 멈춘다). $PREFIX·CONFIG_DIR 아래 파일은 어떤 경우에도 실행하지 않는다.
vp_gen_secret() {
  local s="" node="${VP_CFG_NODE:-}"
  if [[ -n "$node" && -x "$node" ]]; then
    s="$("$node" -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' 2>/dev/null)" || s=""
  fi
  if ! [[ "$s" =~ ^[0-9a-f]{64}$ ]] && command -v openssl >/dev/null 2>&1; then
    s="$(openssl rand -hex 32 2>/dev/null)" || s=""
  fi
  if ! [[ "$s" =~ ^[0-9a-f]{64}$ ]] && command -v od >/dev/null 2>&1 && [[ -r /dev/urandom ]]; then
    s="$(od -An -tx1 -N32 /dev/urandom 2>/dev/null | tr -d ' \n')" || s=""
  fi
  [[ "$s" =~ ^[0-9a-f]{64}$ ]] || return 1
  printf '%s\n' "$s"
}

[[ $EUID -eq 0 ]] || { echo "이 스크립트는 root 권한으로 실행해야 합니다 (sudo)." >&2; exit 1; }
vp_prefix_dir_ok "$PREFIX" || exit 1

# 패키지 구조 확인 — 실패 시 '무엇이 없는지'와 '가장 흔한 원인'까지 알려준다.
# 이 오류의 대부분은 (1) 설치 패키지가 아닌 업그레이드 번들/소스를 받았거나
# (2) 압축을 푼 폴더가 아닌 곳(설치 대상 /opt/vmware-portal 등)에서 실행한 경우다.
if [[ ! -d "$SCRIPT_DIR/runtime/node" || ! -d "$SCRIPT_DIR/app" ]]; then
  {
    echo "패키지 구조가 올바르지 않습니다 — 이 스크립트와 같은 폴더에 runtime/node 와 app/ 이 있어야 합니다."
    echo ""
    echo "  실행 위치 : $SCRIPT_DIR"
    echo "  runtime/node : $([[ -d "$SCRIPT_DIR/runtime/node" ]] && echo '있음' || echo '없음  ← 누락')"
    echo "  app/         : $([[ -d "$SCRIPT_DIR/app" ]] && echo '있음' || echo '없음  ← 누락')"
    echo "  같은 폴더 내용: $(ls -A "$SCRIPT_DIR" 2>/dev/null | head -8 | tr '\n' ' ')"
    echo ""
    echo "흔한 원인과 해결:"
    echo " 1) 받은 파일이 '설치 패키지'가 아닙니다."
    echo "    설치 패키지 : vmware-portal-offline-<버전>-el9-x64.tar.gz  (약 70MB, Node 런타임 포함) ← 이것이 필요"
    echo "    업그레이드 번들: vmware-portal-<버전>.tar.gz               (약 13MB, 앱만 — 설치용 아님)"
    echo "    git 소스      : 설치 스크립트만 있고 런타임/빌드 결과가 없음 — packaging/offline/build-package.sh 로 먼저 빌드"
    echo " 2) 압축을 푼 폴더가 아닌 곳에서 실행했습니다. 아래처럼 풀린 폴더로 이동해 실행하세요:"
    echo "      tar -xzf vmware-portal-offline-<버전>-el9-x64.tar.gz"
    echo "      cd vmware-portal-offline-<버전>-el9-x64"
    echo "      sudo ./install.sh --port ${PORT}"
    echo ""
    echo "설치 대상 폴더($PREFIX)에서 실행하는 것이 아닙니다 — 그 폴더는 설치가 만들어 줍니다."
  } >&2
  exit 1
fi

# dbg10 I: 이 판의 install.sh 는 같은 꾸러미의 release-verify-lib.sh(서명 확인 · 설치 폴더 자리 판정 vp_prefix_parent_ok · vp_enter_child · 잠금)와 포탈 단위 원본이
#   있어야 돈다 — 없으면 꾸러미가 손상된 것이다(build-package.sh 가 늘 함께 넣는다). 아무것도 바꾸기 전에 멈춘다(예전에는 단위 원본이 없으면 런타임 · 앱을 바꾼 뒤
#   단위 렌더에서 멈추며 이전 단위를 0바이트로 남겼다 — 반증 10회차 L8).
# 반증 11회차 I L4: 목록이 lib · 포탈 단위 둘뿐이라 보안 서비스 단위 원본이 없으면 알림 없이 보안 서비스를 뺐다(재설치는 지난 단위를 끄고 지우며 '위 사유' 를 가리켰지만
#   사유 줄이 없었다 · 첫 설치는 관련 줄이 하나도 없었다). 이제 build-package.sh 가 꾸러미에 늘 넣는 설치 파일(4) Installer assets — install.sh · uninstall.sh ·
#   README.md · VERSION 빼고)을 **모두** 여기서 본다 — 하나라도 없으면 손상된 꾸러미다(RMA 템플릿 · 방화벽 래퍼 · portal.env.example 도 예전에는 없으면 각자 그 자리에서 빠졌다).
#   목록 하나(VP_PKG_FILES)를 시험이 build-package.sh 의 목록 · 이 스크립트의 "$SCRIPT_DIR/<이름>" 사용처와 대조한다.
VP_PKG_FILES=(release-verify-lib.sh vmware-portal.service vmware-portal-sec.service vmware-portal-rma@.service vmware-portal-firewall-cmd portal.env.example vmware-portal-collector.service local-collector.sh)
for VP_E in "${VP_PKG_FILES[@]}"; do
  if [[ ! -f "$SCRIPT_DIR/$VP_E" ]]; then
    echo "패키지 구조가 올바르지 않습니다 — 이 스크립트와 같은 폴더에 $VP_E 가 없습니다(손상된 꾸러미). 아무것도 바꾸지 않고 멈춥니다 — 설치 패키지를 다시 받아 푸세요." >&2
    exit 1
  fi
done
# shellcheck source=release-verify-lib.sh
source "$SCRIPT_DIR/release-verify-lib.sh"
# dbg10 I L1 · 반증 12회차 I(구조 재설계): 설치 · 제거는 한 번에 하나만(겹치면 나중 쪽의 5) 이 먼저 쪽의 root 전용 작업 폴더를 넘겼다 — 재현). lib 를 읽자마자 잡는다 —
#   잡은 셸은 이 스크립트를 자식으로 다시 실행하고 기다리기만 하며(돌아오지 않는다), 아래의 확인(위 길 · 단위 링크 · 계정)부터 끝까지는 그 자식이 잠금 아래에서 한 번 한다.
#   잠금 fd 는 잡은 셸만 쥔다 — 이 아래에서 부르는 프로그램(runuser · systemctl · node …)은 갖지 않는다. 잠금 자리(/run/vmware-portal-install/)는 첫 실행 때 생기고 남는다.
vp_install_lock "$VP_SELF" "${VP_ARGV[@]}" || exit 1

# 사용자 결정 D1(2026-12-11 — dbg10 I · 반증 10회차 남긴 것 1 · 5): 설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 **기본은 아무것도 바꾸지 않고 멈춘다**.
#   그 계정은 이 설치가 자리를 고정하기 전에(서명 확인 · 계정 단계 동안 포함) 설치 폴더 이름 자리에 다른 root 폴더를 두거나 링크를 겨눌 수 있고, 그러면 이 설치가
#   그 폴더의 runtime 을 지우고 app 을 app.bak.<초> 로 바꾼 뒤 새 꾸러미를 놓고 **그 폴더 전체의 소유를 서비스 계정에 넘긴다**(설치 폴더 밖 작용).
#   자리를 고정한 뒤의 이름 맞바꿈은 밖에 작용하지 않지만 SELinux 라벨 복원(restorecon)과 서비스 단위는 경로를 따른다(남긴 것 2). 위 길이 root 전용이면 이 셋이
#   모두 생기지 않는다 — root 만 바꿀 수 있는 길은 판정 뒤에도 그대로라 판정은 여기 한 번이다(첫 설치라 위 폴더가 없으면 가장 가까운 조상으로 — 판정 함수 ③).
#   --allow-shared-parent 면 예전처럼 알리고 계속한다. 기본 /opt/vmware-portal(/ · /opt 는 root 0755)과 포탈 안의 자동 업그레이드 · 관리자 화면 업그레이드
#   (server/src/upgrade — 이 스크립트를 거치지 않는다)는 해당하지 않는다.
VP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?
if [[ $VP_E -ne 0 ]]; then
  if [[ $ALLOW_SHARED_PARENT -ne 1 ]]; then
    echo "✖ 설치 폴더의 위 길($(dirname -- "$PREFIX") 쪽)을 root 말고 다른 계정도 바꿀 수 있어 설치를 멈춥니다 — $VP_PARENT_WHY. 아무것도 바꾸지 않았습니다." >&2
    echo "  그 계정은 설치가 자리를 고정하기 전에 설치 폴더 이름 자리에 다른 root 폴더를 옮겨 둘 수 있습니다 — 그러면 이 설치가 그 폴더의 runtime 을 지우고 app 을 바꾸고" \
         "그 폴더 전체의 소유를 서비스 계정에 넘깁니다(설치 폴더 밖 작용)." >&2
    echo "  고치는 법: 위 폴더를 root 소유 · 그룹/기타 쓰기 없음(sticky 도 아님)으로 두고 다시 실행하세요(예: chown root:root <폴더> && chmod go-w,-t <폴더>)." >&2
    echo "  위험을 알고 그대로 진행하려면 --allow-shared-parent 를 더해 다시 실행하세요(알림만 하고 계속합니다)." >&2
    exit 1
  fi
  echo "⚠ 설치 폴더의 위 길($(dirname -- "$PREFIX") 쪽)을 root 말고 다른 계정도 바꿀 수 있습니다 — $VP_PARENT_WHY. --allow-shared-parent 로 알리고 계속합니다."
  echo "  ① 위 폴더를 다른 계정이 쓸 수 있거나(sticky 아님) 준 경로가 다른 계정 폴더 안의 링크를 지나면, 그 계정은 설치가 자리를 고정하기 **전에**(서명 확인 · 계정 단계 동안 포함) 설치 폴더 이름 자리에" \
       "다른 root 폴더(비었거나 app · runtime 을 가진)를 두거나 링크를 다른 곳으로 겨눌 수 있습니다 — 그러면 이 설치가 그 폴더의 runtime 을 지우고 app 을 app.bak.<초> 로 바꾼 뒤" \
       "새 꾸러미를 놓고 그 폴더 전체의 소유를 서비스 계정에 넘깁니다(설치 폴더 밖 작용)."
  echo "  ② 설치가 자리를 고정한 뒤의 이름 맞바꿈(위 폴더가 sticky 여도 설치 폴더를 가진 서비스 계정은 할 수 있다)은 바깥에 작용하지 않지만 설치를 멈추게 할 수 있고," \
       "SELinux 라벨 복원(restorecon)과 서비스 단위가 실행하는 경로는 그 이름을 따릅니다. 위 폴더를 root 소유 · 그룹/기타 쓰기 없음(sticky 도 아님)으로 두세요."
fi
# dbg10 I L7: 포탈 단위 자리가 링크(systemctl mask · link)면 아무것도 바꾸기 전에 멈춘다 — 예전에는 따라가 썼다(mask 면 /dev/null 에 써서 내용이 버려지고 재시작이 실패).
#   갈아끼우면 관리자가 건 mask 를 조용히 푼다. 보안 서비스 단위 자리가 링크면 그 단위만 깔지 않는다(6) — 포탈은 그대로 설치한다).
if [[ -L "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
  echo "✖ 포탈 서비스 단위 자리(/etc/systemd/system/${SERVICE_NAME}.service)가 링크입니다(→ $(readlink -- "/etc/systemd/system/${SERVICE_NAME}.service" 2>/dev/null || echo '?')) — systemctl mask · link 로 관리자가 건 것이라" \
       "따라가 쓰거나 갈아끼우지 않고 멈춥니다. 아무것도 바꾸지 않았습니다. 확인한 뒤 systemctl unmask ${SERVICE_NAME}(또는 그 링크를 치우고) install.sh 를 다시 실행하세요." >&2
  exit 1
fi
# vp_portal_account_ok <계정> — 포탈 계정 · 그룹을 이 설치가 쓸 수 있는가(반증 11회차 I L2). 0 = 쓸 수 있음 · 1 = 아님(VP_ACCT_WHY · VP_ACCT_FIX 에 사유 · 할 일).
#   설치 전체가 '계정 이름 = 그룹 이름' 을 쓴다 — 5) 의 소유 변경(계정:계정) · 단위 Group= · RMA 환경 파일. 예전에는 확인하지 않아 그 그룹이 없으면
#   런타임 · 앱을 바꾼 **뒤** 5) 에서 'chown: invalid group' 으로 멈췄고 사유가 그룹임을 말하지 않았다(USERGROUPS_ENAB no 서버의 첫 설치 — useradd 가 그룹을 만들지 않음 ·
#   기본 그룹이 다른 이름인 기존 계정을 --user 로 준 경우 — 재현). 이제 아무것도 바꾸기 전에 본다:
#   ① 계정이 있으면 같은 이름의 그룹이 있어야 한다(없으면 멈춤 — 그룹을 대신 만들거나 기본 그룹을 바꾸지 않는다: 남의 계정이다).
#   ② 계정이 없으면 같은 이름의 그룹도 없어야 한다 — 1) 의 useradd --user-group 이 둘을 함께 만든다(USERGROUPS_ENAB 와 상관없이). 그룹만 남아 있으면 쓰지도 지우지도
#      않고 멈춘다(구성원이 있으면 그 사람이 설정 폴더(0750 — portal.env 의 비밀)를 읽게 된다 · 보안 서비스 계정의 '그룹만 남음' 과 같은 원칙).
vp_portal_account_ok() {
  local u="$1" ent gid gname
  VP_ACCT_WHY=""; VP_ACCT_FIX=""
  if ent="$(getent passwd "$u" 2>/dev/null)"; then
    if getent group "$u" >/dev/null 2>&1; then return 0; fi
    IFS=: read -r _ _ _ gid _ <<<"$ent"
    gname="$(getent group "$gid" 2>/dev/null | cut -d: -f1 || true)"
    VP_ACCT_WHY="계정 $u 은 있는데 같은 이름의 그룹이 없습니다(그 계정의 기본 그룹: ${gname:-?}(gid ${gid:-?}))"
    VP_ACCT_FIX="같은 이름의 그룹을 만든 뒤(groupadd $u — 필요하면 usermod -g $u $u 로 기본 그룹도) 다시 실행하거나, 다른 --user 를 주세요(기본 vmportal 은 install.sh 가 계정 · 그룹을 함께 만듭니다)."
    return 1
  fi
  if ent="$(getent group "$u" 2>/dev/null)"; then
    VP_ACCT_WHY="계정 $u 은 없는데 같은 이름의 그룹만 있습니다(${ent})"
    VP_ACCT_FIX="install.sh 는 그 그룹을 쓰거나 지우지 않습니다(구성원이 있으면 설정 폴더를 읽게 됩니다). 그 그룹을 쓰는 곳이 없으면 groupdel $u 뒤 다시 실행하거나, 다른 --user 를 주세요."
    return 1
  fi
  return 0
}
if ! vp_portal_account_ok "$SERVICE_USER"; then
  echo "✖ 포탈 계정을 쓸 수 없어 설치를 멈춥니다 — ${VP_ACCT_WHY}. 이 설치는 설치 폴더 · 설정 폴더 · 서비스 단위의 그룹으로 계정과 같은 이름의 그룹을 씁니다. 아무것도 바꾸지 않았습니다." >&2
  echo "  ${VP_ACCT_FIX}" >&2
  exit 1
fi
# v2.744(회귀 검토 GJ-R2): vp_cfg_snap 이 root 로 실행하는 node — 패키지의 것(이 스크립트와 같은 신뢰. 위에서 이 폴더의
#   release-verify-lib.sh 를 root 로 source 했다). $PREFIX/runtime/node 는 5) 의 chown -R 뒤 서비스 계정 소유라 root 로 실행하지 않는다.
#   없거나 실행되지 않으면(실행 불가 마운트 등) vp_cfg_snap 이 cp 경로로 떨어진다.
VP_CFG_NODE="$SCRIPT_DIR/runtime/node/bin/node"

VERSION="$(cat "$SCRIPT_DIR/VERSION" 2>/dev/null || echo unknown)"
echo "==> VMware Global Monitoring Portal 오프라인 설치 (v${VERSION}) — Rocky Linux 9"

# 0) 패키지 서명 확인(v2.730 검토 S-10) — 런타임·앱을 바꾸기 **전에**(기존 런타임·도구가 신뢰 기준이다). 판정 함수는 위에서 source 한 release-verify-lib.sh.
if ! verify_release_package "$PREFIX" "$SCRIPT_DIR" "$CONFIG_DIR" "$VERSION" "$PKG_FILE" "$MANIFEST_FILE" "$SKIP_SIG"; then
  exit 1
fi

# 1) Service user ------------------------------------------------------------
# dbg10 I L6(2026-12-12 사용자 결정 '만든 계정만 지움'): 새로 만들 때 설명 칸에 표지('VMware Portal service')를 단다 — uninstall.sh --purge 는 그 표지가 있고
#   로그인 셸이 없는 계정만 지운다(보안 서비스 계정의 'VMware Portal security service' 와 같은 원리 · 같은 판정 vp_account_made_here). 이미 있는 계정(--user 로 준
#   공용 계정 · 예전 판이 표지 없이 만든 계정)에는 표지를 달지 않는다 — 그 계정은 purge 가 지우지 않고 알린다.
# 반증 11회차 I L2: --user-group 으로 같은 이름의 그룹을 함께 만든다(보안 서비스 계정과 같게) — USERGROUPS_ENAB no 서버의 useradd 는 그룹을 만들지 않아(useradd(8))
#   5) 의 소유 변경(계정:계정)이 'invalid group' 으로 멈췄다. 계정이 있는지는 맨 앞 판정(vp_portal_account_ok)과 같은 getent 로 본다 — 계정이 없는데 같은 이름의 그룹이
#   남아 있으면 그 판정이 이미 멈췄다.
if ! getent passwd "$SERVICE_USER" >/dev/null 2>&1; then
  echo "==> 시스템 사용자 생성: $SERVICE_USER"
  useradd --system --no-create-home --shell /sbin/nologin --user-group --comment "VMware Portal service" "$SERVICE_USER"
fi

# 2) Runtime -----------------------------------------------------------------
# 109회차 A-2: 런타임·앱은 **옆에 다 복사한 뒤에** 바꾼다 — 복사가 중간에 실패하면(디스크 부족 — 이 스크립트는 app.bak.* 를 정리하지 않아
#   재설치할수록 찬다) 기존 런타임·앱은 그대로다(예전에는 런타임을 먼저 지우고 복사해 반쪽 설치로 끝났다 — 재현).
# dbg2 I(구조 재설계 — 1회차의 '교체 직전에 한 번 더 본다' 는 반증 R-1 에서 확인과 동작 사이 경합으로 뚫렸다):
#   위협 — $PREFIX 는 지난 설치의 5) chown -R 로 서비스 계정 소유다(앱 내 업그레이드가 그 계정으로 $PREFIX/app 을 바꾸므로 유지한다).
#   그 계정이 침해됐다면 이 스크립트가 도는 **동안에도** $PREFIX 바로 아래와 그 하위의 이름을 rename 으로 갈아끼울 수 있다(같은 부모 안의
#   rename 은 옮기는 폴더의 쓰기 권한을 요구하지 않는다). 그래서 root 가 '$PREFIX/runtime/node' 처럼 서비스 계정이 바꿀 수 있는 중간 폴더를
#   지나는 경로로 지우거나 복사하면, 확인을 몇 번 더해도 확인과 동작 사이에 runtime 을 링크로 바꿔 설치 폴더 밖을 지우게 할 수 있었다
#   (R-1 — inotify 로 18~20/20 적중) · cp -a 도중 하위 폴더를 링크로 바꿔 밖의 파일 권한을 바꾸게 할 수 있었다(R-2).
#   원리 — 확인을 더하지 않고 경로가 지나는 자리를 없앤다:
#   ① 자리는 현재 폴더(cwd)로 고정한다 — 폴더의 inode 는 이름이 rename 돼도 그대로라 상대 경로는 갈아끼울 수 없다.
#   ② 복사 · 지우기는 root 만 들어갈 수 있는 작업 폴더($PREFIX/.vp-install.<무작위> · root 0700) **안에서만** 상대 경로로 한다 —
#      서비스 계정은 그 안의 이름을 바꿀 수 없다(들어갈 수도 없다).
#   ③ 제자리 교체는 설치 폴더 **바로 아래 이름의 rename(mv -T)** 으로만 하고, 설치 폴더는 작업 폴더에서 본 '..' 로 부른다(dbg4 — 아래 ③ 근거) —
#      rename 은 마지막 이름이 링크여도 따라가지 않는다(링크면 링크 자체가 옮겨지고 · 내용 있는 폴더면 실패한다).
#   dbg4(반증 3회차 M-1): 예전에는 '$PREFIX 의 부모 폴더들은 root 소유' 를 전제로 교체를 "$PREFIX/runtime" 같은 경로로 했다 — 위 폴더가 sticky(/tmp 등)면
#   그 전제가 깨져도 알림이 조용했고, 서비스 계정이 설치 폴더 이름을 바깥으로 가는 링크로 바꿔 root 가 바깥을 지우고 덮었다(재현 3/3). 이제 교체 · 되돌리기 ·
#   정리는 그 전제가 필요 없다. 남는 전제(경로로 받는 restorecon · 서비스 단위)는 아래 전제 알림이 사실대로 알린다.
#   ⚠ 설치 폴더에 들어간 뒤로는 이 구간 · 4) 설정 이전 · 5) 소유 변경 · SELinux 보정에서 $PREFIX · $APP_DST · $BAK 를 경로로 받아 바꾸는 줄을 두지 말 것
#     (작업 폴더에서 본 '..' · vp_cd_prefix 안의 '.' 로만 — test/ossecDbg4I.test.js '정적' 이 막는다).
#   복사본은 root 로 실행하지 않는다(위 VP_CFG_NODE 규칙 그대로).
# vp_stage_tree <원본 폴더> <작업 폴더 안 상대 경로> <이름> — 원본을 작업 폴더 안으로 통째로 복사한다(실패하면 알리고 1 — 정리는 부르는 쪽 vp_work_abort).
#   -T: 대상이 이미 있으면 그 **안으로** 넣지 않는다(작업 폴더는 방금 만든 빈 폴더라 이미 있을 수 없다 — 방어 깊이).
vp_stage_tree() {
  local src="$1" dst="$2" label="$3"
  if ! cp -a -T -- "$src" "$dst"; then
    echo "✖ $label 복사에 실패했습니다 — 기존 런타임·앱은 바꾸지 않았고 서비스도 건드리지 않았습니다." >&2
    echo "  디스크 여유 공간을 확인하세요(df -h $PREFIX · 지난 백업 $PREFIX/app.bak.* 는 정상 동작을 확인했다면 지워도 됩니다). 고친 뒤 install.sh 를 다시 실행하세요." >&2
    return 1
  fi
  return 0
}
# vp_plain_dir_or_absent <경로> <이름> — 없거나(매달린 링크도 아님) 링크가 아닌 진짜 폴더면 0, 그 밖(링크 · 파일 등)은 사유를 알리고 1(dbg1 I1).
#   조기 안내다 — 방어선은 위 구조(작업 폴더 · rename)다. 설치 시작 때부터 runtime · app 이 링크면 그 자리에서 사유를 말하고 멈춘다
#   (이 확인을 지난 뒤 링크로 바뀌어도 아래 rename 은 링크 자체만 옮긴다 — 밖의 파일을 지우거나 바꾸지 않는다).
vp_plain_dir_or_absent() {
  local p="$1" label="$2"
  if [[ -L "$p" ]]; then
    echo "✖ $label($p)이 심볼릭 링크입니다 — 이 설치가 만든 것이 아니라 아무것도 바꾸지 않고 멈춥니다." >&2
    echo "  서비스 계정이 바꿨을 수 있습니다(침해 여부를 확인하세요). 링크를 지우고 원래 폴더를 되돌린 뒤 install.sh 를 다시 실행하세요." >&2
    return 1
  fi
  if [[ -e "$p" && ! -d "$p" ]]; then
    echo "✖ $label($p)이 폴더가 아닙니다 — 아무것도 바꾸지 않고 멈춥니다. 그 파일을 확인해 치운 뒤 install.sh 를 다시 실행하세요." >&2
    return 1
  fi
  return 0
}
# vp_work_abort — 아무것도 바꾸지 않은 채(또는 다 되돌린 뒤) 멈출 때: 작업 폴더 안의 복사본만 지우고(cwd 상대 — root 전용 폴더 안) 작업 폴더를 지운다.
#   옛 런타임(./runtime.old)이 작업 폴더에 남아 있으면 부르지 않는다(vp_work_stuck).
#   작업 폴더는 '..'(= 고정한 설치 폴더 — 아래 ③ 근거)에서 그 이름으로 지운다. 서비스 계정이 이름을 바꿔 두었으면 rmdir 이 실패하거나 그 계정의 빈 폴더를 지울 뿐이다.
vp_work_abort() {
  rm -rf -- ./runtime ./app || true
  cd .. 2>/dev/null && rmdir -- "./${VP_WORK:?}" 2>/dev/null || echo "⚠ 작업 폴더($PREFIX/$VP_WORK)를 지우지 못했습니다 — 확인한 뒤 직접 지우세요." >&2
  cd / || true
  return 0
}
# vp_work_stuck — 되돌리기까지 실패했을 때: 지금 무엇이 어디에 있는지 그대로 알리고 아무것도 더 지우지 않는다(조용히 넘어가지 않는다).
#   부르는 곳은 모두 작업 폴더 안(cwd)이다 — 안에 **지금 실제로 있는 것만** 적는다(반증 2회차 F-3). 부르는 갈래(4b · 4c · 4d 실패)마다 작업 폴더에는
#   늘 새 꾸러미 복사본(runtime 또는 app)이 남아 있다 — '비어 있음' 갈래는 닿지 않아 두지 않는다(반증 3회차 L-4 K4).
#   반증 3회차 L-2: ① 백업 이름을 정했는데 그 자리에 없으면(누가 옮김) 그 사실을 적는다 ② 제자리 runtime · app 이 이 설치가 둔 것 기준으로 무엇인지
#   적는다(4d 실패 + 새 런타임 빼기 실패면 제자리 runtime 은 **새** 런타임이다 — 옛 앱과 섞인 상태).
vp_work_stuck() {
  local inside="" rt="" app=""
  echo "✖ 되돌리기도 실패했습니다 — 설치 폴더가 반쯤 바뀐 상태일 수 있습니다. 아무것도 더 지우지 않고 멈춥니다. 지금 있는 곳:" >&2
  if [[ -n "$BAK" ]]; then
    if [[ -e "../$VP_BAK_NAME" || -L "../$VP_BAK_NAME" ]]; then
      echo "  옛 앱: $BAK (제자리 $APP_DST 로 옮기면 되돌아갑니다 — 그 자리에 다른 것이 있으면 먼저 확인)" >&2
    elif [[ "$VP_APP_AT" != old ]]; then
      echo "  옛 앱: 백업 이름($BAK)에 없습니다 — 이 설치가 옮긴 뒤 누가 옮겼을 수 있습니다(침해 여부를 확인하세요). $PREFIX 의 app.bak.* 와 제자리 $APP_DST 를 확인하세요." >&2
    fi
  fi
  if [[ -e ./runtime.old || -L ./runtime.old ]]; then inside+=" · runtime.old(옛 런타임)"; fi
  if [[ -e ./runtime || -L ./runtime ]]; then inside+=" · runtime(새 꾸러미의 런타임 복사본)"; fi
  if [[ -e ./app || -L ./app ]]; then inside+=" · app(새 꾸러미의 앱 복사본)"; fi
  echo "  작업 폴더: $PREFIX/$VP_WORK (root 전용) — 안에 ${inside# · }" >&2
  case "$VP_RT_AT" in old) rt="옛 런타임" ;; new) rt="**새** 꾸러미의 런타임(옛 앱과 맞지 않을 수 있습니다)" ;; *) rt="이 설치가 둔 것 없음(비어 있어야 합니다)" ;; esac
  case "$VP_APP_AT" in old) app="옛 앱" ;; new) app="새 꾸러미의 앱" ;; *) app="이 설치가 둔 것 없음(비어 있어야 합니다)" ;; esac
  echo "  제자리(이 설치가 마지막으로 둔 것 기준): $PREFIX/runtime = $rt · $APP_DST = $app — ls -la 로 실제를 확인한 뒤 옛 것을 제자리로 옮기고(mv -T) install.sh 를 다시 실행하세요." >&2
  cd / || true
}
# vp_undo_app — 백업으로 옮긴 옛 앱을 제자리로(백업이 없으면 할 일 없음). 작업 폴더에서 본 상대 경로(아래 ③).
vp_undo_app() {
  [[ -n "$BAK" ]] || return 0
  if mv -T -- "../$VP_BAK_NAME" ../app; then VP_APP_AT=old; echo "  기존 앱을 되돌렸습니다($APP_DST) — 서비스는 건드리지 않았습니다." >&2; return 0; fi
  return 1
}
echo "==> Node.js 런타임 설치: $PREFIX/runtime/node"
APP_DST="$PREFIX/app"
vp_plain_dir_or_absent "$PREFIX/runtime" "런타임 폴더" || exit 1
vp_plain_dir_or_absent "$APP_DST" "앱 폴더" || exit 1
# vp_enter_child <이름> — release-verify-lib.sh(위 '공용 판정 함수' 에서 source) — 이름이 링크 아님(lstat) · 들어간 곳의 장치:inode · '..' 의 장치:inode(dbg6 구조 1).
# ① 자리 고정. v3.78(반증 3-3): umask 027(CIS 강화) 서버에서 새로 만드는 $PREFIX 가 0750 이 되어 보안 서비스 계정(기타 사용자)이 들어가지 못했다 —
#   새로 만드는 폴더만 0755 로(이미 있는 폴더의 권한은 바꾸지 않는다 — 좁혀 둔 곳이면 6) 의 vp_sec_can_run 이 알리고 단위를 깔지 않는다).
#   위 폴더로 들어간 뒤(그 길의 링크는 따라간다 — 위 길은 전제 알림의 몫) 설치 폴더 **이름**으로 vp_enter_child — 그 이름이 링크면(시작 때 vp_prefix_dir_ok 가 거른 뒤
#   그사이 바뀐 것) 멈춘다(반증 3회차 M-1: 링크 대상을 설치 폴더로 받으면 그 안의 runtime · app 을 바꿨다). 들어간 폴더의 장치:inode 를 VP_PREFIX_ID 로 적는다
#   (뒤 단계의 vp_cd_prefix · 작업 폴더의 '..' 판정). $PREFIX 는 vp_check_prefix 가 정규화했다(끝 '/' · 연속 '//' 없음 · '.' · '..' 마디는 거부) — 이름 부분이 비지 않는다.
#   경로 글자(pwd -P · readlink)는 판정에 쓰지 않는다(위 vp_enter_child 주석). 안내에는 준 경로($PREFIX)만 보인다.
( umask 022; mkdir -p -- "$PREFIX" )
if ! cd -P -- "$(dirname -- "$PREFIX")" 2>/dev/null || ! vp_enter_child "${PREFIX##*/}"; then
  echo "✖ 설치 폴더($PREFIX)로 들어가지 못했습니다 — 그 이름이 폴더가 아니거나 링크이거나, 들어가는 사이 다른 것으로 바뀌었습니다. 아무것도 바꾸지 않고 멈춥니다." >&2
  echo "  (위 길의 링크는 괜찮습니다 — 설치 폴더 이름 자체가 링크면 실제 폴더 경로를 --prefix 로 주세요.)" >&2
  cd /; exit 1
fi
VP_PREFIX_ID="$(stat -c '%d:%i' -- .)"
# 들어간 폴더를 다시 본다(시작 때의 vp_prefix_dir_ok 는 경로로 봤다 — 그 뒤 다른 계정이 쓸 수 있는 위 폴더면 같은 이름 자리에 다른 폴더를 옮겨 놓을 수 있다).
vp_prefix_dir_ok . "$PREFIX" || { cd /; exit 1; }
# 전제(반증 2회차 I-4 → 3회차 M-1 · L-1 → dbg10 D1): 이 설치가 root 로 설치 폴더 안을 바꾸는 곳은 모두 고정한 자리(cwd · 장치:inode)에서 하므로 위 폴더를
#   누가 바꿀 수 있든 설치 폴더 **밖**에 작용하지 않는다(아래 ③ · 4) · 5)). 위 길을 다른 계정이 바꿀 수 있는 경우는 맨 앞(서명 확인 전)의 판정이 기본으로 멈추고,
#   --allow-shared-parent 일 때만 알리고 여기까지 온다(판정은 그때 한 번 — root 전용 길은 그 뒤에도 root 만 바꿀 수 있다).
# dbg1 I2: 앱 백업 이름은 런타임을 바꾸기 **전에** 정한다 — `date +%s` 라 서비스 계정이 미리 알고 그 이름의 링크를 심어 둘 수 있었다
#   (폴더로 가는 링크면 옛 앱이 그 폴더 **안으로** 옮겨졌고 · 매달린 링크면 mv 가 실패해 런타임만 바뀐 채 끝났다 — 재현 dbg1 C/bak · C/bak2).
#   이미 있는 이름(파일 · 폴더 · 링크)은 피해 다음 초로 — 숫자 꼬리를 지켜 앱 내 업그레이드의 정리(upgrade.js pruneOldBackups)가 그대로 센다.
#   50개가 모두 있으면 멈춘다(누가 일부러 심은 것 — 아무것도 바꾸지 않은 때). 고른 뒤 그 이름이 생겨도 아래 mv -T 가 실패할 뿐이다(안으로 옮기지 않는다).
#   있는지는 고정한 자리(cwd = 설치 폴더)에서 이름으로 본다. BAK 는 안내 · 4) 설정 이전에 쓰는 표시용 전체 경로다.
BAK=""; VP_BAK_NAME=""
if [[ -d ./app ]]; then
  BAK="$APP_DST.bak.$(date +%s)"
  VP_BAK_S="${BAK##*.}"; VP_BAK_N=0
  if ! [[ "$VP_BAK_S" =~ ^[0-9]{1,12}$ ]]; then echo "✖ 앱 백업 이름의 시각(date +%s)을 읽지 못했습니다('$VP_BAK_S') — 아무것도 바꾸지 않고 멈춥니다." >&2; cd /; exit 1; fi
  while [[ -e "./${BAK##*/}" || -L "./${BAK##*/}" ]]; do
    VP_BAK_N=$((VP_BAK_N + 1))
    if (( VP_BAK_N > 50 )); then
      echo "✖ 앱 백업 이름($APP_DST.bak.<초>)이 $((10#$VP_BAK_S)) ~ $((10#$VP_BAK_S + 50)) 모두 이미 있습니다 — 이 설치가 만든 것이 아닐 수 있어 아무것도 바꾸지 않고 멈춥니다." >&2
      echo "  $PREFIX 의 app.bak.* 를 확인(링크 · 남의 파일이면 침해 여부 확인)해 치운 뒤 install.sh 를 다시 실행하세요." >&2
      cd /; exit 1
    fi
    BAK="$APP_DST.bak.$((10#$VP_BAK_S + VP_BAK_N))"
  done
  VP_BAK_NAME="${BAK##*/}"
fi
# 지난 실행이 남긴 작업 폴더는 건드리지 않는다(경로로 지우지 않는다 — 이름은 서비스 계정이 바꿀 수 있다). 알리기만 한다.
for VP_E in ./.vp-install.*; do
  [[ -e "$VP_E" || -L "$VP_E" ]] || continue
  VP_E="$PREFIX/${VP_E#./}"
  printf '⚠ 지난 설치가 남긴 임시 폴더가 있습니다(%s) — 이 설치는 건드리지 않습니다. 내용을 확인한 뒤 직접 지우세요: sudo rm -rf -- %q\n' "$VP_E" "$VP_E"
done
# ② root 전용 작업 폴더. mkdir 는 이름이 이미 있으면(링크 포함) 실패하고 마지막 이름의 링크를 따라가지 않는다.
#   dbg6(반증 5회차 M-1 · 4회차 M-2 의 뿌리 — 구조 재설계): 예전에는 '( umask 077; mkdir ) 이 0700 을 만든다' 고 보고 만든 뒤 권한을 **확인해서 거부**했다 —
#   setgid 설치 폴더(2700 · 4회차)와 **기본 ACL**(커널이 umask 를 무시 — 755 · 750 · 770 … · 5회차 실측 11가지 중 8가지)에서 늘 멈추고 '침해' 를 안내했다.
#   이제 권한은 **직접 정한다**. 순서가 중요하다: 만들기 → 들어가기(vp_enter_child — 이름이 링크 아님 · 장치:inode · '..' 가 고정한 설치 폴더) → 소유자가 이 프로세스인가
#   → chmod 0700 · 특수 비트 지움(u-s,g-s,o-t — GNU chmod 의 숫자 꼴은 폴더의 setgid 를 지우지 않는다) · ACL 지움(setfacl 이 있으면 -b · 없으면 chmod 가 ACL 마스크를
#   '---' 로 만들어 이름 있는 항목이 아무것도 못 하는 것에 기댄다 — 실측: 기본 ACL u:<서비스>:rwx 로 770 이던 폴더가 chmod 0700 뒤 mask::--- · 그 계정의 touch 거부)
#   → 권한 확인(vp_work_mode_ok) → **그 뒤에** 비었는지. 기본 ACL 로 다른 계정(설치 폴더의 주인인 서비스 계정도 걸 수 있다 — 5회차 실측)이 만든 직후 안에 무엇을
#   넣었을 수 있으므로 권한을 닫은 **뒤에** 본다. 닫기 전에 그 계정이 열어 둔 fd 가 있어도, 권한은 연산마다 그 inode 의 지금 권한으로 확인하므로 닫힌 뒤에는 그 fd 로도
#   안에 만들거나 지울 수 없다(실측: 닫은 뒤 touch 거부). 비었으면 그 뒤로 안의 것은 이 설치가 만든 것뿐이다.
VP_WORK=""
for VP_I in 1 2 3 4 5; do
  VP_E=".vp-install.$$.${SRANDOM:-$RANDOM}$RANDOM"
  if ( umask 077; mkdir -- "./$VP_E" ) 2>/dev/null; then VP_WORK="$VP_E"; break; fi   # umask 077 은 기본 ACL · setgid 가 없을 때의 첫 권한일 뿐 — 권한은 아래에서 직접 정한다
done
if [[ -z "$VP_WORK" ]]; then
  echo "✖ 설치 폴더($PREFIX) 안에 작업 폴더를 만들지 못했습니다 — 아무것도 바꾸지 않고 멈춥니다(읽기 전용 · 공간 부족 확인)." >&2
  cd /; exit 1
fi
# vp_work_mode_ok — 작업 폴더(cwd)가 이 프로세스 소유이고 권한이 정확히 0700(특수 비트 없음)인가 — 위에서 직접 정한 **뒤에** 확인한다(dbg6).
#   예전(dbg5)에는 만든 그대로를 보고 setgid 는 받았지만, 이제 g-s 까지 지운 뒤라 0700 만 받는다.
vp_work_mode_ok() {
  local st m
  st="$(stat -c '%u %a' -- . 2>/dev/null)" || return 1
  m="${st##* }"
  [[ "${st%% *}" == "$EUID" && "$m" =~ ^[0-7]{3,4}$ ]] || return 1
  (( (8#$m & 8#7777) == 8#700 ))
}
if ! vp_enter_child "$VP_WORK" || [[ "$(stat -c '%u' -- . 2>/dev/null)" != "$EUID" ]]; then
  echo "✖ 방금 만든 작업 폴더($PREFIX/$VP_WORK)가 그사이 바뀌었습니다(링크 · 다른 폴더 · 다른 소유) — 이 설치가 만든 것이 아니라 아무것도 바꾸지 않고 멈춥니다." >&2
  echo "  서비스 계정이 바꿨을 수 있습니다(침해 여부를 확인하세요). $PREFIX/.vp-install.* 를 확인해 치운 뒤 install.sh 를 다시 실행하세요." >&2
  cd /; exit 1
fi
if command -v setfacl >/dev/null 2>&1; then setfacl -b -- . 2>/dev/null || true; fi   # 실패해도(ACL 을 안 쓰는 파일 시스템 등) 아래 chmod 가 마스크를 닫는다
if ! chmod 0700 . || ! chmod u-s,g-s,o-t . || ! vp_work_mode_ok; then
  echo "✖ 작업 폴더($PREFIX/$VP_WORK)의 권한을 root 전용(0700)으로 맞추지 못했습니다 — 아무것도 바꾸지 않고 멈춥니다(파일 시스템 · ACL 확인)." >&2
  cd /; exit 1
fi
if [[ -n "$(ls -A -- . 2>/dev/null)" ]]; then
  echo "✖ 방금 만든 작업 폴더($PREFIX/$VP_WORK)에 이 설치가 넣지 않은 것이 있습니다 — 아무것도 바꾸지 않고 멈춥니다." >&2
  echo "  설치 폴더의 기본 ACL(getfacl $PREFIX)로 다른 계정이 들어왔을 수 있습니다(침해 여부를 확인하세요). 확인해 치운 뒤 install.sh 를 다시 실행하세요." >&2
  cd /; exit 1
fi
# ③ 이제부터 설치 폴더는 **'..'** 로만 부른다(반증 3회차 M-1 — 예전에는 교체 · 되돌리기 · 정리가 "$PREFIX/runtime" · "$APP_DST" · "$BAK" 처럼 $PREFIX 를
#   다시 지나는 경로였다. 위 폴더가 sticky 여도 서비스 계정이 설치 폴더 이름을 바깥으로 가는 링크로 바꾸면, root 가 그 바깥의 runtime 을 지우고 app 을 덮었다 — 재현 3/3).
#   근거(실측 · 실제 nobody 계정): root 0700 작업 폴더는 서비스 계정이 **같은 부모 안에서 개명**은 할 수 있어도 **다른 부모로 옮길 수는 없다**(그 폴더의 쓰기 권한이
#   필요 — Permission denied) → 작업 폴더의 '..' 는 늘 고정한 설치 폴더다. 작업 폴더가 비었을 때 지워져도 '..' 는 같은 폴더를 가리키고(실측) 그 안 쓰기만 실패한다.
#   설치 폴더 자체가 다른 곳으로 옮겨져도 '..' 는 그 폴더를 따라간다 — 바뀌는 것은 늘 서비스 계정 자신의 폴더 안이다.
# ③-1 복사(작업 폴더 안 상대 경로). 새 runtime 폴더는 옛 runtime 의 권한을 잇는다(좁혀 둔 곳을 넓히지 않게 · 단 그룹 · 기타 쓰기와 특수 비트는 뺀다) —
#   옛 것이 없거나 폴더가 아니면 0755(v3.78 반증 3-3: 보안 서비스 계정이 들어가야 한다). 종류와 권한을 한 번의 lstat 으로 읽는다(링크의 권한을 잇지 않게).
#   dbg6(반증 5회차 L-2): GNU chmod 의 숫자 꼴은 폴더의 setgid 를 지우지 않아(setgid 설치 폴더에서 새 runtime 이 2755 — 실측) 특수 비트는 기호 꼴(u-s,g-s,o-t)로 따로 지운다.
VP_RT_MODE=755
VP_E="$(LC_ALL=C stat -c '%F:%a' -- ../runtime 2>/dev/null || true)"   # LC_ALL=C: %F 는 번역된다(ko_KR 이면 '디렉터리')
if [[ "$VP_E" =~ ^directory:([0-7]{3,4})$ ]]; then VP_RT_MODE="$(printf '%o' $(( 8#${BASH_REMATCH[1]} & 8#755 )))"; fi
if ! ( umask 022; mkdir -- ./runtime ) || ! chmod -- "$VP_RT_MODE" ./runtime || ! chmod u-s,g-s,o-t ./runtime \
   || ! vp_stage_tree "$SCRIPT_DIR/runtime/node" ./runtime/node "Node.js 런타임" || ! vp_stage_tree "$SCRIPT_DIR/app" ./app "앱"; then
  vp_work_abort; exit 1
fi
# 3) App (swap with backup; aligns with the in-app auto-upgrade) -------------
# ④ 교체 — 모두 rename(mv -T --) · 설치 폴더는 '..'. 순서: 옛 앱 → 백업 · 옛 런타임 → 작업 폴더 · 새 런타임 → 제자리 · 새 앱 → 제자리.
#   실패하면 한 단계씩 되돌린다. 되돌리기도 실패하면 무엇이 어디 있는지 알리고 멈춘다(vp_work_stuck — 옛 런타임이 든 작업 폴더를 지우지 않는다).
#   VP_RT_AT · VP_APP_AT — 제자리에 이 설치가 마지막으로 둔 것(old · new · none — vp_work_stuck 의 안내용).
# dbg10 I L13: ④ 도중 신호(INT · TERM · HUP)로 끊기면 예전에는 'Terminated' 한 줄뿐이었다 — 설치 폴더에 app · runtime 이 없는 채(백업 · 작업 폴더만) 남아도
#   무엇이 어디 있는지 · 무엇을 하면 되는지 말하지 않았다(도는 포탈은 계속 돌지만 다음 재시작에서 뜨지 못한다). 되돌리지는 않는다 — rename 네 번 사이의 아주
#   좁은 창이고, 다시 실행하면 새 런타임 · 앱이 놓인다(반증 10회차 재현). 지금 실제로 있는 것만 적고(cwd = 작업 폴더 · '..' = 고정한 설치 폴더) 끝낸다.
vp_swap_trap() {
  local sig="$1" n="$2" here="" there=""
  vp_trap_term_sigs ':'   # 반증 13회차 I: 안내를 쓰는 동안 온 신호는 버린다 — 이 처리를 시작한 신호의 꼴(128+n)로 끝난다(lib vp_sig_stop 과 같은 까닭 · 함께 쌓인 신호면 INT 가 있으면 INT · 없으면 번호가 가장 낮은 쪽 — 14회차 L14-5 · 16회차 I16-3)
  set +e                  #   표준 오류가 끊겨 안내 쓰기가 실패해도(EPIPE) set -e 로 1 이 되지 않고 끝까지 간다(위 버림이 없으면 SIGPIPE 로 죽었다)
  if [[ -e ../runtime || -L ../runtime ]]; then here+=" · runtime 있음"; else here+=" · runtime 없음"; fi
  if [[ -e ../app || -L ../app ]]; then here+=" · app 있음"; else here+=" · app 없음"; fi
  if [[ -n "$VP_BAK_NAME" ]] && [[ -e "../$VP_BAK_NAME" || -L "../$VP_BAK_NAME" ]]; then here+=" · 옛 앱 백업 $VP_BAK_NAME 있음"; fi
  if [[ -e ./runtime.old || -L ./runtime.old ]]; then there+=" · runtime.old(옛 런타임)"; fi
  if [[ -e ./runtime || -L ./runtime ]]; then there+=" · runtime(새 꾸러미의 런타임 복사본)"; fi
  if [[ -e ./app || -L ./app ]]; then there+=" · app(새 꾸러미의 앱 복사본)"; fi
  echo "" >&2
  echo "✖ 런타임 · 앱을 바꾸는 도중 신호($sig)로 멈췄습니다 — 설치 폴더가 반쯤 바뀐 상태일 수 있습니다. 되돌리지 않고 끝냅니다. 지금 있는 곳:" >&2
  echo "  설치 폴더 $PREFIX:${here}" >&2
  echo "  작업 폴더 $PREFIX/$VP_WORK(root 전용):${there:- 비어 있음}" >&2
  echo "  install.sh 를 다시 실행하세요 — 새 런타임 · 앱을 다시 놓습니다(제자리에 runtime · app 이 없으면 도는 포탈은 다음 재시작에서 뜨지 못하니 그 전에)." >&2
  echo "  작업 폴더는 다음 실행이 건드리지 않습니다 — 설치가 끝난 뒤 내용을 확인하고 직접 지우세요." >&2
  cd / || true
  exit "$((128 + n))"   # 따옴표 — IFS 에 숫자가 있어도 끝 코드가 쪼개지지 않게(lib vp_sig_stop 과 같은 까닭 · 반증 14회차 I 관찰)
}
# 반증 13회차 I L13-2: 교체 구간도 끝내는 신호 표 전부(lib VP_TERM_SIGNUMS — 예전 INT · TERM · HUP 셋뿐이라 그 밖의 신호는 안내 없이 끝났다) · 구간 밖은 자식의 처리(vp_sig_stop)로 되돌린다.
vp_trap_term_sigs vp_swap_trap
VP_HAD_RT=0; VP_RT_AT=none; VP_APP_AT=none
if [[ -e ../runtime || -L ../runtime ]]; then VP_HAD_RT=1; VP_RT_AT=old; fi
if [[ -n "$BAK" ]]; then VP_APP_AT=old; fi
if [[ -n "$BAK" ]]; then
  echo "==> 기존 앱 백업: $BAK"
  if ! mv -T -- ../app "../$VP_BAK_NAME"; then
    vp_work_abort
    echo "✖ 기존 앱을 백업($BAK)으로 옮기지 못했습니다 — 그 이름이 방금 생겼을 수 있습니다(이 설치가 만든 것이 아님). 런타임 · 앱 · 서비스는 바꾸지 않았습니다." >&2
    echo "  $PREFIX 의 app.bak.* 를 확인(링크 · 남의 파일이면 침해 여부 확인)한 뒤 install.sh 를 다시 실행하세요." >&2
    exit 1
  fi
  VP_APP_AT=none
fi
if (( VP_HAD_RT )); then
  if ! mv -T -- ../runtime ./runtime.old; then
    echo "✖ 기존 런타임($PREFIX/runtime)을 옮기지 못했습니다 — 런타임은 바꾸지 않았습니다." >&2
    if vp_undo_app; then vp_work_abort; else vp_work_stuck; fi
    exit 1
  fi
  VP_RT_AT=none
fi
if ! mv -T -- ./runtime ../runtime; then   # -T: 그사이 그 이름에 폴더가 생겨도 그 안으로 들어가지 않는다(빈 폴더면 바꿔 놓고 내용이 있거나 링크면 실패)
  echo "✖ 새 런타임을 제자리($PREFIX/runtime)에 놓지 못했습니다." >&2
  VP_OK=1
  if (( VP_HAD_RT )); then
    if mv -T -- ./runtime.old ../runtime; then VP_RT_AT=old; else VP_OK=0; fi
  fi
  vp_undo_app || VP_OK=0
  if (( VP_OK )); then vp_work_abort; echo "  런타임 자리를 확인한 뒤 install.sh 를 다시 실행하세요." >&2; else vp_work_stuck; fi
  exit 1
fi
VP_RT_AT=new
echo "==> 앱 설치: $APP_DST"
if ! mv -T -- ./app ../app; then
  echo "✖ 새 앱을 제자리($APP_DST)에 놓지 못했습니다." >&2
  VP_OK=1
  if mv -T -- ../runtime ./runtime; then
    VP_RT_AT=none
    if (( VP_HAD_RT )); then
      if mv -T -- ./runtime.old ../runtime; then VP_RT_AT=old; else VP_OK=0; fi
    fi
  else
    VP_OK=0
  fi
  vp_undo_app || VP_OK=0
  if (( VP_OK )); then vp_work_abort; else vp_work_stuck; fi
  exit 1
fi
VP_APP_AT=new
# ⑤ 정리 — 옛 런타임은 작업 폴더 안에서 지운다(cwd 상대). 지난 판(v3.78 이전)이 남긴 임시 이름 app.new.install 도 작업 폴더로 옮겨 지운다(rename 은 링크를 따라가지 않는다).
if (( VP_HAD_RT )); then rm -rf -- ./runtime.old || echo "⚠ 옛 런타임($PREFIX/$VP_WORK/runtime.old)을 다 지우지 못했습니다 — 확인한 뒤 직접 지우세요." >&2; fi
if [[ -e ../app.new.install || -L ../app.new.install ]] && mv -T -- ../app.new.install ./stale.app.new.install; then
  rm -rf -- ./stale.app.new.install || true
fi
vp_trap_term_sigs vp_sig_stop   # ④ 끝 — 위 안내는 교체 구간에만(구간 밖은 lib 잠금 함수가 자식에 건 처리)
cd .. 2>/dev/null && rmdir -- "./${VP_WORK:?}" 2>/dev/null || echo "⚠ 작업 폴더($PREFIX/$VP_WORK)를 지우지 못했습니다 — 확인한 뒤 직접 지우세요(설치는 끝났습니다)." >&2
cd /

# 4) Config — lives in $CONFIG_DIR (OUTSIDE the app), so upgrades never touch it
mkdir -p "$CONFIG_DIR"
# v2.744(감사 INJPKG-01): CONFIG_DIR 안의 파일은 서비스 계정이 링크로 바꿔 둘 수 있다 — 경로를 따라가 쓰지 않는다(위 vp_cfg_* 규칙).
PENV="$CONFIG_DIR/portal.env"
PENV_ST=0; vp_cfg_state "$PENV" || PENV_ST=$?
if [[ $PENV_ST -eq 1 ]]; then
  echo "==> 환경설정 생성: $PENV"
  # generate a persistent AUTH_SECRET so tokens survive restarts
  # v2.744(최종 수정분 검토 PKG-01): 서비스 계정이 갈아끼울 수 있는 $PREFIX/runtime/node 를 root 로 실행하지 않는다 — vp_gen_secret
  #   (패키지 node → openssl → od). 만들지 못하면 빈 AUTH_SECRET 으로 portal.env 를 만들지 않고 멈춘다(예전에도 node 가 실패하면 set -e 로
  #   여기서 멈췄다 — 이제 사유를 말한다).
  SECRET=""
  if ! SECRET="$(vp_gen_secret)" || ! [[ "$SECRET" =~ ^[0-9a-f]{64}$ ]]; then
    echo "✖ AUTH_SECRET(32바이트 난수)을 만들지 못해 $PENV 를 만들지 않고 설치를 멈춥니다 — 패키지 node(${VP_CFG_NODE:-없음})·openssl·od(/dev/urandom) 중 쓸 수 있는 것이 없었습니다." >&2
    echo "  $PREFIX/runtime/node 는 서비스 계정이 바꿀 수 있어 root 로 실행하지 않습니다. 런타임·앱은 이미 이 패키지로 바뀌었고 서비스 유닛 설치·재시작은 하지 않았습니다 — 원인을 고친 뒤 install.sh 를 다시 실행하세요." >&2
    exit 1
  fi
  # 예전과 같은 내용(예시 + AUTH_SECRET·PORT)·소유자(root — 아래 5) 의 chown -R 이 서비스 계정에 넘긴다)·권한(0640)
  if sed -e "s/^AUTH_SECRET=.*/AUTH_SECRET=${SECRET}/" -e "s/^PORT=.*/PORT=${PORT}/" "$SCRIPT_DIR/portal.env.example" \
       | vp_cfg_create "$PENV" 0:0 0640; then
    PENV_ST=0
  else
    PENV_ST=2; echo "⚠ $PENV 를 만들지 못했습니다(위 안내)."
  fi
elif [[ $PENV_ST -eq 0 ]]; then
  echo "==> 기존 환경설정 유지: $PENV"
fi
# ensure the app reads user config from $CONFIG_DIR
if [[ $PENV_ST -eq 0 ]]; then
  vp_cfg_set_line "$PENV" CONFIG_DIR "$CONFIG_DIR" || echo "⚠ $PENV 의 CONFIG_DIR 줄을 맞추지 못했습니다(위 안내)."
else
  echo "⚠ $PENV 를 일반 파일로 쓸 수 없어(위 안내) 만들거나 고치지 않았습니다 — 포탈 설정이 이 파일에 있으니 고친 뒤 install.sh 를 다시 실행하세요."
fi

# '설정' 화면 접근 계정 파일 — 없으면 주석만 담은 예시를 만들어 둔다(운영자가 편집).
# UI 저장분과 합쳐 적용되므로, 모든 관리자가 설정에 못 들어가는 잠금 상황의 복구 경로가 된다.
vp_cfg_settings_owners "$CONFIG_DIR"

# Migrate user config from an older in-app location (current or backed-up app)
# into $CONFIG_DIR so existing registrations/users/settings are kept.
# v2.744(INJPKG-01): 대상이 링크면 건너뛰고(vp_cfg_state 가 알린다), 원본은 일반 파일만 · 놓을 때는 rename(vp_cfg_copy_new).
for f in vcenters.json users.json upgrade.json; do
  MIG_ST=0; vp_cfg_state "$CONFIG_DIR/$f" || MIG_ST=$?
  if [[ $MIG_ST -eq 1 ]]; then
    # 113회차 R5: 첫 설치(BAK 가 비어 있다)에서는 첫 후보가 '/server/config/<파일>' — 파일시스템 루트의 남의 파일이었다(있으면 root 가 설정으로 가져온다). 백업이 있을 때만 본다.
    # dbg2 I2-F1: 후보 경로의 중간 이름($BAK 자체 · server · config)은 서비스 계정 소유라 링크로 바꿔 둘 수 있다 — 경로로 읽으면 root 가
    #   설치 폴더 밖의 같은 이름 파일(root 만 읽는 것일 수 있음)을 설정 폴더로 가져오고 5) 의 chown 뒤 서비스 계정이 읽었다(이름이 이 셋인 임의 파일 읽기).
    #   교체 구간과 같은 원리: 서브셸에서 고정한 설치 폴더로 들어가(cwd 고정) '<앱 또는 백업 이름>/server/config' 를 한 마디씩 링크 아님 · 장치:inode 로 들어갔을 때만
    #   './<파일>' 을 원본으로 넘긴다(마지막 이름은 vp_cfg_snap 이 O_NOFOLLOW · 링크 수 1 로 지킨다). 들어간 뒤 그 폴더가 옮겨져도 cwd 는 같은 폴더라
    #   원본은 확인한 그 폴더(서비스 계정의 것)의 파일이다 — root 소유 폴더는 서비스 계정이 다른 부모로 옮길 수 없다(그 폴더 쓰기 권한이 필요).
    #   dbg4(반증 3회차 M-1): 설치 폴더 자체도 경로로 지나지 않는다 — vp_cd_prefix(고정한 그 폴더인지 · 장치:inode)로 들어간 뒤 그 안의 이름으로.
    for VP_MIG_NAME in ${BAK:+"${BAK##*/}"} "${APP_DST##*/}"; do
      VP_MIG_RC=0
      (
        if ! vp_cd_prefix; then
          echo "⚠ 설치 폴더($PREFIX)가 이 설치가 고정한 자리가 아닙니다(그사이 바뀜) — 옛 위치의 $f 를 설정으로 가져오지 않습니다." >&2
          exit 10
        fi
        # dbg6: 마디마다 vp_enter_child(이름이 링크 아님 · 장치:inode · '..') — 경로 글자 대조(pwd -P)를 쓰지 않는다. 없는 마디는 조용히 건너뛴다.
        for VP_E in "$VP_MIG_NAME" server config; do
          [[ -e "./$VP_E" || -L "./$VP_E" ]] || exit 10
          if ! vp_enter_child "$VP_E"; then
            echo "⚠ $PREFIX/$VP_MIG_NAME/server/config 의 '$VP_E' 가 폴더가 아니거나 링크입니다(설치 폴더 밖으로 이어질 수 있음) — 이 설치가 만든 것이 아니라 그 안의 $f 를 설정으로 가져오지 않습니다." >&2
            exit 10
          fi
        done
        [[ -f "./$f" && ! -L "./$f" ]] || exit 10
        if vp_cfg_copy_new "./$f" "$CONFIG_DIR/$f"; then echo "==> 기존 설정 이전: $f -> $CONFIG_DIR/"; fi
        exit 0
      ) || VP_MIG_RC=$?
      if [[ $VP_MIG_RC -eq 0 ]]; then break; fi
    done
  fi
done

# 5) Permissions -------------------------------------------------------------
# v2.741(감사 INJPKG-01): 호스트 신뢰 키 파일(release-signing-keys.conf)은 root 로 도는 서명 확인이 root 소유일 때만 읽는다
#   (signature.js). root 가 둔 파일을 아래 chown -R 이 서비스 계정 소유로 바꾸지 않게 소유자를 되돌린다. 서비스 계정 소유인
#   예전 파일은 바꾸지 않는다(내용을 이 설치가 보증할 수 없다) — 확인한 뒤 root 로 바꾸라고 알린다.
HOSTKEYS="$CONFIG_DIR/release-signing-keys.conf"
HOSTKEYS_ROOT=0
if [[ -f "$HOSTKEYS" && ! -L "$HOSTKEYS" && "$(stat -c %u -- "$HOSTKEYS" 2>/dev/null)" == 0 ]]; then HOSTKEYS_ROOT=1; fi
# v2.742(INJPKG-03): RMA sudoers 를 넓히는 portal.env 값은 chown -R 전에 — 그때의 소유자로 믿을지 정한다(아래 6-0).
vp_rma_env_request "$CONFIG_DIR/portal.env"
# dbg1 I6: 도는 포탈의 임시 파일이 사라져 chown 이 1 이어도 설치를 반쪽으로 끝내지 않는다 — 다시 하고, 바뀌지 않은 것이 남았을 때만 멈춘다(vp_chown_retry).
# dbg4(반증 3회차 M-1): 설치 폴더는 경로로 받지 않고 고정한 그 폴더(vp_cd_prefix)에 들어가 '.' 를 바꾼다 — 그사이 이름이 바깥으로 가는 링크나
#   다른 폴더로 바뀌었으면 소유를 넘기지 않고 멈춘다(GNU chown -R 은 맨 앞 링크를 따라가지 않지만, 같은 이름 자리에 옮겨 놓은 다른 폴더는 그대로 넘겼다).
if ! (
  if ! vp_cd_prefix; then
    echo "✖ 설치 폴더($PREFIX)가 이 설치가 고정한 자리(들어갔던 그 폴더)가 아닙니다 — 그사이 이름이 바뀐 것(위 폴더를 바꿀 수 있는 계정)일 수 있어 소유자를 바꾸지 않고 멈춥니다." >&2
    echo "  런타임 · 앱은 이미 이 패키지로 바뀌었고 서비스 단위 설치 · 재시작은 하지 않았습니다. 위 폴더 · 설치 폴더를 확인한 뒤 install.sh 를 다시 실행하세요." >&2
    exit 1
  fi
  # dbg10 I L1: 바로 아래 작업 폴더(.vp-install.* — root 0700)는 넘기지 않는다(vp_chown_install_tree · 다시 할 때 · 남은 것 판정도 같다)
  vp_chown_install_tree "$SERVICE_USER:$SERVICE_USER" || vp_chown_retry . "$SERVICE_USER:$SERVICE_USER" "" "$PREFIX"
); then exit 1; fi
VP_CHOWN_KEEP=""
if [[ $HOSTKEYS_ROOT -eq 1 ]]; then VP_CHOWN_KEEP="$HOSTKEYS"; fi
if [[ $HOSTKEYS_ROOT -eq 1 ]]; then
  # v2.742(INJPKG-01): root 소유 호스트 키 파일은 넘기지 않는다(넘겼다 되돌리는 사이 열린 쓰기 핸들이 남는다).
  vp_chown_tree_except "$CONFIG_DIR" "$SERVICE_USER:$SERVICE_USER" "$HOSTKEYS"
else
  chown -R "$SERVICE_USER:$SERVICE_USER" "$CONFIG_DIR"
fi || vp_chown_retry "$CONFIG_DIR" "$SERVICE_USER:$SERVICE_USER" "$VP_CHOWN_KEEP"
chmod 0750 "$CONFIG_DIR"
if [[ $HOSTKEYS_ROOT -eq 1 ]]; then
  # v2.744(감사 INJPKG-01): 위 HOSTKEYS_ROOT 판정과 여기 사이에는 chown -R 이 돈다(큰 트리면 수 초) — 그사이 서비스 계정이 이 파일을
  #   지우고 링크(/etc/shadow 등)로 바꾸면 예전 'chown 0:0 · chmod go-w · chmod o+r' 이 링크를 따라가 그 파일을 모두가 읽게 만들었다.
  #   지금은 사본에서 맞춰 rename 으로 놓는다(vp_cfg_fix) — 그 자리가 지금도 root 소유 일반 파일일 때만.
  vp_cfg_fix "$HOSTKEYS" 0:0 go-w,o+r 0 || echo "⚠ $HOSTKEYS 의 권한(go-w,o+r)을 맞추지 않았습니다(위 안내) — 내용을 확인한 뒤 root:root 소유·chmod 644 의 새 파일로 두세요."
elif [[ -e "$HOSTKEYS" || -L "$HOSTKEYS" ]]; then
  echo "⚠ $HOSTKEYS 는 root 소유가 아닙니다 — root 로 실행하는 서명 확인(install.sh·vmware-portal-verify)은 이 파일의 키 추가를 받지 않고 회수 항목만 합칩니다."
  echo "  내용을 확인한 뒤 root:root 소유·chmod 644 의 **새 파일**로 바꾸세요(기존 파일을 chown 하면 서비스 계정이 열어 둔 핸들로 계속 쓸 수 있다 — docs/RELEASE-SIGNING.md 8절)."
fi

# SELinux 라벨 처리(best-effort — 어떤 실패도 설치를 막지 않는다)
# ① 영구 규칙: 사용자 지정 --prefix 가 /opt·/usr 밖이면(/data·/srv·/home 등) 그 경로의
#    정책 기본 라벨 자체가 default_t/var_t 라 restorecon 을 해도 systemd 가 실행을 거부한다
#    (기동 무한 재시작: 203/EXEC Permission denied). /opt 와 같은 usr_t 를 semanage 로
#    영구 등록해 restorecon·전체 재라벨(autorelabel) 후에도 유지되게 한다.
# ② 복원: 패키지를 /tmp 나 /root 아래에서 풀면 cp -a 가 user_tmp_t/admin_home_t 라벨을
#    /opt 까지 그대로 가져온다(root 쉘 직접 실행은 되므로 설치 중에는 안 드러남). 경로
#    기본 라벨(usr_t/etc_t)로 복원해 어디서 풀어도 안전하게 만든다.
# ③ 검증: 실제 남은 라벨을 확인해 실행 불가 타입이면 chcon 으로 임시 보정하고, 영구
#    반영 방법(semanage 설치)을 안내한다. SELinux 미사용이면 전체를 조용히 건너뛴다.
SEL_MODE="$(getenforce 2>/dev/null || echo Disabled)"
if [[ "$SEL_MODE" == "Enforcing" || "$SEL_MODE" == "Permissive" ]]; then
  echo "==> SELinux(${SEL_MODE}) 라벨 처리"
  # 반증 11회차 I L7: 규칙은 정규식이다 — '.' 을 '\.' 로 바꾼 vp_sel_spec(release-verify-lib.sh · uninstall.sh 와 같은 함수)로 넘긴다(/data/my.portal 규칙이 /data/myXportal 에
  #   맞지 않게). 예전 판이 '.' 을 그대로 넘겨 등록한 규칙이 남아 있으면(글자가 다를 때만) 먼저 지운다 — 이웃 경로의 기본 라벨을 usr_t 로 바꾸던 그 규칙이다.
  VP_SEL_SPEC="$(vp_sel_spec "$PREFIX")"
  if [[ "$PREFIX" != /opt/* && "$PREFIX" != /usr/* ]] && command -v semanage >/dev/null 2>&1; then
    if [[ "$VP_SEL_SPEC" != "${PREFIX}(/.*)?" ]]; then semanage fcontext -d "${PREFIX}(/.*)?" 2>/dev/null || true; fi
    semanage fcontext -a -t usr_t "$VP_SEL_SPEC" 2>/dev/null \
      || semanage fcontext -m -t usr_t "$VP_SEL_SPEC" 2>/dev/null || true
  fi
  if command -v restorecon >/dev/null 2>&1; then
    restorecon -R "$PREFIX" "$CONFIG_DIR" 2>/dev/null || true
  fi
  # dbg4: 라벨 확인 · 임시 보정도 고정한 설치 폴더(vp_cd_prefix) 안에서 상대 경로로(chcon -R 은 경로가 아니라 '.' — 라벨 종류만 바꾸므로 같은 결과).
  #   restorecon 은 경로로 받는다 — 정책 기본 라벨을 경로로 찾기 때문이다(전제 알림이 이 사실을 알린다).
  NODE_TYPE="$( ( vp_cd_prefix && stat -c %C ./runtime/node/bin/node ) 2>/dev/null | awk -F: '{print $3}' || true)"
  case "$NODE_TYPE" in
    default_t|var_t|tmp_t|user_tmp_t|user_home_t|admin_home_t|home_root_t|mnt_t)
      echo "⚠ SELinux: ${PREFIX} 라벨(${NODE_TYPE})은 systemd 가 실행을 거부하는 타입입니다."
      ( vp_cd_prefix && chcon -R -t usr_t . ) 2>/dev/null \
        && echo "   chcon 으로 usr_t 임시 보정했습니다(전체 재라벨 시 원복될 수 있음)." || true
      if ! command -v semanage >/dev/null 2>&1; then
        echo "   영구 반영(권장): dnf install policycoreutils-python-utils 후"
        echo "     semanage fcontext -a -t usr_t '${VP_SEL_SPEC}' && restorecon -R '${PREFIX}'"
      fi
      ;;
  esac
fi

# 6) systemd service ---------------------------------------------------------
echo "==> systemd 서비스 설치: $SERVICE_NAME"
# v3.78: OS 보안 점검의 보안 서비스는 **이 격리 단위 하나로만** 돈다(2026-12-04 사용자 결정 '격리 단위 하나' — 포탈의 자식으로 띄우는 길은
#   개발 · 데모(mock)에만 남겼다: server/src/ossec/mode.js). 단위를 깔지 못하면 포탈 단위에서 보안 서비스 네 줄을 빼고, 포탈 화면이
#   '설치 필요' 와 사유를 보인다(점검을 돌리지 않는다).
# 보안 서비스는 **포탈과 다른 OS 계정**(vmportal-sec)으로 돈다 — 같은 계정이면 침해된 보안 서비스가 /proc/<포탈 pid>/environ 으로
#   포탈의 비밀을 읽었다(5축 점검 2-1 · 재현).
VP_SEC_UNIT=0; VP_SEC_USER="vmportal-sec"; VP_SEC_WHY=""; VP_SEC_FIX=""
# vp_sec_account_ok <계정> <포탈 계정> — **이미 있는** 계정을 보안 서비스에 써도 되는가(재점검 N3). 남이 만든 사람 계정 · 구성원이 있는 그룹을
#   쓰면 그 사람이 보안 서비스의 토큰(0640) · 소켓(0660)에 닿는다. 시스템 계정(0 < uid < UID_MIN) · 포탈 계정과 다른 uid · 로그인 셸 없음 ·
#   같은 이름의 기본 그룹 · 그 그룹에 다른 구성원(보조 · 기본 그룹 모두) 없음. 0 = 써도 됨 · 1 = 안 됨(VP_SEC_WHY 에 사유 · VP_SEC_FIX 에 할 일).
#   dbg1 I3: 숫자가 겹치는 다른 이름도 본다 — 같은 gid 를 쓰는 다른 이름의 그룹에 구성원이 있으면(그 사람은 그 gid 를 보조 그룹으로 가진다) ·
#     같은 uid 를 쓰는 다른 이름의 계정이 있으면(그 계정이 곧 보안 서비스 계정 — DB 0600 까지) 거부.
#   dbg1 I4: 구성원이 **계정 자신뿐**이면 받아들인다(노출이 늘지 않는다). 포탈 계정을 포함한 그 밖의 구성원은 거부 — 포탈 계정이
#     /etc/group 의 구성원이면 포탈 계정의 다른 프로세스(RMA · 콘솔 도구)도 토큰 · 소켓에 닿는다(포탈 단위는 SupplementaryGroups 로 그 프로세스에만 준다).
#   dbg1 I7: UID_MIN · uid 는 10진으로 고정(앞자리 0 + 8 · 9 가 산술 오류로 '거짓' 이 되어 uid 검사가 통과했다) · 형식이 이상하면 거부.
#   ⚠ 열거(getent passwd · group 키 없이)에 기댄다 — SSSD/LDAP 가 열거를 끈 환경에서는 디렉터리 쪽 겹침을 보지 못한다(알 방법이 없음 — 남긴 것).
vp_sec_account_ok() {
  local name="$1" portal="$2" ent grp uid gid shell ggid gmem others uidmin ou ouid og gn gg gm gx m mem
  local fx=""
  VP_SEC_WHY=""; VP_SEC_FIX="지워도 되는 계정이면 userdel $name 후 install.sh 를 다시 실행하세요(이 설치가 만든 계정이 아니면 이름을 먼저 확인)."
  if ! ent="$(getent passwd "$name")"; then VP_SEC_WHY="계정 정보를 읽지 못함"; return 1; fi
  IFS=: read -r _ _ uid gid _ _ shell <<<"$ent"
  uidmin="$(awk '$1=="UID_MIN"{print $2; exit}' /etc/login.defs 2>/dev/null || true)"
  uidmin="${uidmin%$'\r'}"
  if [[ -z "$uidmin" ]]; then uidmin=1000
  elif ! [[ "$uidmin" =~ ^[0-9]{1,9}$ ]]; then VP_SEC_WHY="/etc/login.defs 의 UID_MIN 을 읽지 못함('${uidmin:0:20}')"; VP_SEC_FIX="/etc/login.defs 의 UID_MIN 줄을 숫자로 고친 뒤 install.sh 를 다시 실행하세요."; return 1
  fi
  if ! [[ "$uid" =~ ^[0-9]{1,9}$ ]] || (( 10#$uid == 0 || 10#$uid >= 10#$uidmin )); then VP_SEC_WHY="시스템 계정이 아님(uid ${uid})"; return 1; fi
  if [[ "$(id -u "$portal" 2>/dev/null || true)" == "$uid" ]]; then
    VP_SEC_WHY="포탈 계정($portal)과 uid 가 같음"
    VP_SEC_FIX="uid ${uid} 를 함께 쓰는 두 계정을 정리(한쪽의 uid 를 바꾸기 — 포탈 계정은 지우지 마세요)한 뒤 install.sh 를 다시 실행하세요."
    return 1
  fi
  case "$shell" in /sbin/nologin|/usr/sbin/nologin|/bin/false|/usr/bin/false) ;; *) VP_SEC_WHY="로그인 셸이 있음(${shell:-없음})"; return 1 ;; esac
  if ! grp="$(getent group "$name")"; then VP_SEC_WHY="같은 이름의 그룹이 없음"; return 1; fi
  IFS=: read -r _ _ ggid gmem <<<"$grp"
  if [[ "$ggid" != "$gid" ]]; then VP_SEC_WHY="기본 그룹이 같은 이름의 그룹이 아님"; return 1; fi
  mem=""
  IFS=, read -r -a m <<<"$gmem"
  for gm in "${m[@]}"; do
    if [[ -n "$gm" && "$gm" != "$name" ]]; then mem+="$gm "; fx+=" gpasswd -d $gm $name ;"; fi
  done
  if [[ -n "$mem" ]]; then
    mem="${mem% }"; VP_SEC_WHY="그룹에 구성원이 있음(${mem// /,})"
    VP_SEC_FIX="그 구성원을 그룹에서 빼세요 —"
    # dbg2 R-3: 예전의 따옴표 없는 전개(for gm in ${mem//,/ })는 구성원 칸의 * ? [ 를 현재 폴더 파일 이름으로 펼쳤다 — 위 배열 순회에서 바로 조립한다(글로브 없음)
    VP_SEC_FIX+="$fx"
    VP_SEC_FIX="${VP_SEC_FIX% ;} — 그 뒤 install.sh 를 다시 실행하세요(포탈 계정은 구성원이 아니어도 단위의 SupplementaryGroups 로 닿습니다)."
    return 1
  fi
  # 같은 gid 를 쓰는 다른 이름의 그룹(groupadd -o · 로컬과 디렉터리의 gid 대역 겹침)의 구성원
  others=""
  while IFS=: read -r gn _ gg gm; do
    [[ "$gg" == "$ggid" && "$gn" != "$name" ]] || continue
    IFS=, read -r -a m <<<"$gm"
    for gx in "${m[@]}"; do
      if [[ -n "$gx" && "$gx" != "$name" ]]; then others+="$gn:$gx "; fi
    done
  done < <(getent group || true)
  if [[ -n "$others" ]]; then
    VP_SEC_WHY="같은 gid(${ggid})를 쓰는 다른 그룹에 구성원이 있음(${others% })"
    VP_SEC_FIX="그 그룹의 gid 를 바꾸거나 구성원을 뺀 뒤 install.sh 를 다시 실행하세요."
    return 1
  fi
  # 그 그룹을 기본 그룹으로 쓰는 다른 계정 · 같은 uid 를 쓰는 다른 이름의 계정 — 셸 read 로 센다(awk 의 필드 번호를 이 함수의 위치 인자로 읽는 스윕 rebut113 R2 를 피한다)
  others=""; mem=""
  while IFS=: read -r ou _ ouid og _; do
    [[ "$ou" != "$name" ]] || continue
    if [[ "$og" == "$gid" ]]; then others+="$ou "; fi
    if [[ "$ouid" =~ ^[0-9]{1,9}$ ]] && (( 10#$ouid == 10#$uid )); then mem+="$ou "; fi
  done < <(getent passwd || true)
  if [[ -n "$mem" ]]; then
    VP_SEC_WHY="같은 uid(${uid})를 쓰는 다른 계정이 있음(${mem% })"
    VP_SEC_FIX="uid ${uid} 를 함께 쓰는 계정을 정리(한쪽의 uid 를 바꾸기)한 뒤 install.sh 를 다시 실행하세요."
    return 1
  fi
  if [[ -n "$others" ]]; then
    VP_SEC_WHY="그 그룹을 기본 그룹으로 쓰는 다른 계정이 있음(${others% })"
    VP_SEC_FIX="그 계정들의 기본 그룹을 바꾼 뒤 install.sh 를 다시 실행하세요."
    return 1
  fi
  return 0
}
# vp_sec_can_run <계정> — 보안 서비스 계정(포탈 트리에서는 '기타 사용자')이 런타임을 실행하고 보안 서비스 코드를 읽을 수 있는가(재점검 N9 —
#   설치 폴더를 0750 등으로 좁혀 두었으면 단위가 매번 실패한다). **root 소유 /usr/bin/test 만** 그 계정으로 돌려 권한을 본다(입력 /dev/null).
#   서비스 계정이 바꿀 수 있는 $PREFIX 의 파일은 실행하지 않는다(반증 3-2 · audit2744va PKG-01 — 처음 판은 그 계정으로 node --check 를 돌렸다:
#   바꿔 놓은 프로그램이 root 관리자의 터미널 세션에 입력을 밀어 넣거나(TIOCSTI — runuser 는 새 세션을 만들지 않는다) 끝나지 않을 수 있었다).
#   runuser · /usr/bin/test 가 없으면 확인하지 못했다고 알리고 깐다(단위가 실패하면 포탈 화면 '보안 서비스' 탭이 systemctl status 를 안내한다).
#   dbg10 I L10: 실패하면 / 부터 그 경로의 마디마다 같은 방식(root 소유 /usr/bin/test · 입력 /dev/null)으로 그 계정이 **처음 막힌 곳**을 찾아 VP_SEC_BLOCKED 에 둔다 —
#   예전 안내는 설치 폴더 안 세 곳만 가리켜, 위 폴더(예: /srv/priv 0750)가 닫힌 경우 그대로 해도 풀리지 않았다(반증 10회차 재현).
vp_sec_can_run() {
  local u="$1" f
  VP_SEC_BLOCKED=""
  if ! command -v runuser >/dev/null 2>&1 || [[ ! -x /usr/bin/test ]]; then
    echo "⚠ runuser 또는 /usr/bin/test 가 없어 보안 서비스 계정($u)이 앱 · 런타임을 읽을 수 있는지 확인하지 못했습니다."
    return 0
  fi
  if ! runuser -u "$u" -- /usr/bin/test -x "$PREFIX/runtime/node/bin/node" </dev/null; then
    VP_SEC_BLOCKED="$(vp_sec_first_block "$u" -x "$PREFIX/runtime/node/bin/node")" || VP_SEC_BLOCKED=""
    return 1
  fi
  for f in "$PREFIX/app/server/src/ossec/service/main.js" "$PREFIX/app/server/package.json"; do
    if ! runuser -u "$u" -- /usr/bin/test -r "$f" </dev/null; then
      VP_SEC_BLOCKED="$(vp_sec_first_block "$u" -r "$f")" || VP_SEC_BLOCKED=""
      return 1
    fi
  done
  return 0
}
# vp_sec_first_block <계정> <-x|-r> <파일> — / 부터 위 폴더마다 그 계정으로 'test -x'(지나가기), 마지막 파일은 <-x|-r> 를 돌려 처음 실패한 곳을 낸다(없으면 1).
vp_sec_first_block() {
  local u="$1" op="$2" p="$3" cur="" part
  local -a parts=()
  if ! runuser -u "$u" -- /usr/bin/test -x / </dev/null; then printf '/'; return 0; fi
  IFS=/ read -r -a parts <<< "${p#/}"
  for part in "${parts[@]}"; do
    [[ -n "$part" ]] || continue
    cur+="/$part"
    if [[ "$cur" == "$p" ]]; then
      if ! runuser -u "$u" -- /usr/bin/test "$op" "$cur" </dev/null; then printf '%s' "$cur"; return 0; fi
    elif ! runuser -u "$u" -- /usr/bin/test -x "$cur" </dev/null; then
      printf '%s' "$cur"; return 0
    fi
  done
  return 1
}
# vp_unit_render <원본> <단위 파일> <보안 서비스 네 줄 빼기 0|1> — 자리표시를 채운 단위를 **같은 폴더의 임시 파일**에 쓰고, 비어 있지 않을 때만 rename(mv -T)으로
#   제자리에 놓는다(dbg10 I L7 · L8). 0 = 놓음 · 1 = 렌더 실패(이전 단위를 그대로 둔다) · 2 = 그 자리가 링크(쓰지도 갈아끼우지도 않는다).
#   L8: 예전에는 제자리 덮어쓰기('sed … > 단위')라 원본이 없거나(꾸러미 손상) 공간이 모자라면 이전 단위가 0바이트로 남았다(다음 daemon-reload · 재부팅에 포탈이 뜨지 못함).
#   L7: 예전에는 그 자리의 링크(systemctl mask → /dev/null · systemctl link)를 따라가 썼다 — mask 면 내용이 버려지고 포탈은 '응답 없음' 을 보였다.
#     갈아끼우면 관리자가 건 mask 를 조용히 푼다 — 그래서 링크면 손대지 않고 부르는 쪽이 알린다.
#   sed 하나로 채우기와 빼기를 함께 한다(파이프의 앞 명령 실패를 놓치지 않게). 임시 파일은 그 폴더에서 만들어 SELinux 라벨도 그 폴더의 것이다.
vp_unit_render() {
  local src="$1" dst="$2" drop="${3:-0}" t
  local -a ex=(-e "s|@PREFIX@|$PREFIX|g" -e "s|@USER@|$SERVICE_USER|g" -e "s|@SEC_USER@|$VP_SEC_USER|g" -e "s|@CONFIG_DIR@|$CONFIG_DIR|g")
  if [[ "$drop" == 1 ]]; then
    ex+=(-e '/^Environment=OSSEC_SERVICE=systemd$/d' -e '/^Environment=OSSEC_DIR=/d' -e '/^SupplementaryGroups=/d' -e '/^Wants=vmware-portal-sec\.service$/d')
  fi
  if [[ -L "$dst" ]]; then return 2; fi
  # 반증 11회차 I L7: 지난 실행이 mktemp 와 mv -T 사이에 끊겨(신호 · 전원) 남긴 임시 파일을 먼저 치운다(release-verify-lib.sh — uninstall.sh 와 같은 함수 · 알린다)
  vp_unit_tmp_sweep "$dst"
  t="$(mktemp -- "$(vp_unit_tmp_name "$dst")" 2>/dev/null)" || return 1
  if sed "${ex[@]}" -- "$src" > "$t" && [[ -s "$t" ]] && chmod 0644 -- "$t" && mv -f -T -- "$t" "$dst"; then return 0; fi
  rm -f -- "$t"
  return 1
}
VP_SEC_UNIT_FILE=/etc/systemd/system/vmware-portal-sec.service
if [[ -f "$SCRIPT_DIR/vmware-portal-sec.service" ]]; then
  if [[ "$SERVICE_USER" == "$VP_SEC_USER" ]]; then
    # dbg1 I5: --user vmportal-sec — 포탈 계정이 곧 그 이름이다. 지우라고 안내하면 포탈이 뜨지 못한다(지금 렌더하는 포탈 단위의 User=).
    #   설치는 계속한다(이미 그 이름으로 도는 설치본의 업그레이드를 막지 않는다) · 단위만 깔지 않는다.
    echo "⚠ 포탈 계정(--user $SERVICE_USER)이 보안 서비스 계정 이름과 같아 보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요') —"
    echo "  보안 서비스는 포탈과 다른 OS 계정으로만 돕니다. 보안 서비스를 쓰려면 포탈을 다른 계정으로 설치해야 합니다(--user 를 다른 이름으로 · 기본값 vmportal). 포탈 계정은 지우지 마세요."
  elif id "$VP_SEC_USER" &>/dev/null; then
    if vp_sec_account_ok "$VP_SEC_USER" "$SERVICE_USER"; then
      VP_SEC_UNIT=1
    else
      echo "⚠ 이미 있는 계정 $VP_SEC_USER 를 보안 서비스에 쓰지 않습니다 — ${VP_SEC_WHY}. 보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요')."
      echo "  ${VP_SEC_FIX}"
    fi
  elif VP_SEC_GRP="$(getent group "$VP_SEC_USER" 2>/dev/null)"; then
    # dbg1 I9: 계정은 없고 같은 이름의 그룹만 남았다(userdel 이 구성원 때문에 그룹을 남긴 경우 등) — useradd --user-group 이 '그룹이 이미 있음' 으로
    #   실패한다. 그 그룹을 지우거나 그대로 쓰지 않는다(누가 들어 있는지 이 설치가 보증할 수 없다) — 사유와 할 일만 알린다.
    IFS=: read -r _ _ _ VP_SEC_GMEM <<<"$VP_SEC_GRP"
    echo "⚠ 계정 $VP_SEC_USER 은 없는데 같은 이름의 그룹만 남아 있어 보안 서비스 계정을 만들지 않습니다 — 보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요')."
    if [[ -n "$VP_SEC_GMEM" ]]; then
      echo "  그 그룹을 쓰는 곳이 없으면 구성원(${VP_SEC_GMEM})을 먼저 빼고(gpasswd -d <구성원> $VP_SEC_USER) groupdel $VP_SEC_USER 뒤 install.sh 를 다시 실행하세요."
    else
      echo "  그 그룹을 쓰는 곳이 없으면 groupdel $VP_SEC_USER 뒤 install.sh 를 다시 실행하세요(그 그룹을 기본 그룹으로 쓰는 계정이 있으면 먼저 바꾸세요)."
    fi
  elif useradd --system --no-create-home --home-dir /nonexistent --shell /sbin/nologin --user-group --comment "VMware Portal security service" "$VP_SEC_USER"; then
    VP_SEC_UNIT=1
  else
    echo "⚠ 보안 서비스 계정($VP_SEC_USER)을 만들지 못했습니다 — 보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요' · OS 보안 점검을 돌리지 않음)."
  fi
  if [[ $VP_SEC_UNIT -eq 1 ]] && ! vp_sec_can_run "$VP_SEC_USER"; then
    VP_SEC_UNIT=0
    echo "⚠ 보안 서비스 계정($VP_SEC_USER)이 $PREFIX 의 런타임 · 앱을 실행 · 읽지 못합니다(설치 폴더의 '기타 사용자' 읽기 · 실행 권한) — 보안 서비스 단위를 깔지 않습니다."
    if [[ -d "$VP_SEC_BLOCKED" ]]; then
      echo "  처음 막힌 곳: $VP_SEC_BLOCKED 폴더($(stat -c '%U:%G %a' -- "$VP_SEC_BLOCKED" 2>/dev/null || echo '?')) — 그 계정(기타 사용자)이 지나가지 못합니다. 통과만 여세요: chmod o+x $VP_SEC_BLOCKED"
      echo "  (그 뒤에도 막히면 다음 실행이 다음 마디를 알립니다.)"
    elif [[ -n "$VP_SEC_BLOCKED" ]]; then
      echo "  처음 막힌 곳: $VP_SEC_BLOCKED 파일($(stat -c '%U:%G %a' -- "$VP_SEC_BLOCKED" 2>/dev/null || echo '?')) — 그 계정(기타 사용자)이 읽거나 실행하지 못합니다."
    else
      echo "  ① 설치 폴더를 좁혀 두었으면 통과만 여세요: chmod o+x $PREFIX $PREFIX/app $PREFIX/runtime"
    fi
    # 막힌 곳이 설치 폴더의 런타임 · 앱 안(꾸러미에서 복사한 트리)이면 꾸러미를 좁은 umask 로 푼 경우일 수 있다 — 그 안쪽 파일까지 닫혀 있다
    if [[ -z "$VP_SEC_BLOCKED" || "$VP_SEC_BLOCKED" == "$PREFIX/app"* || "$VP_SEC_BLOCKED" == "$PREFIX/runtime"* ]]; then
      echo "  ② 설치 패키지를 일반 계정이 umask 027 등으로 풀었으면 앱 안쪽 파일까지 닫혀 있습니다(cp -a 가 그 권한을 옮긴다 — 반증 3b-4) —"
      echo "     root 로 'umask 022' 에서 패키지를 다시 푼 뒤 install.sh 를 다시 실행하세요."
    fi
    echo "  그때까지 포탈 화면은 '설치 필요' 를 보입니다."
  fi
else
  # 반증 11회차 I L4: 맨 앞 꾸러미 확인(VP_PKG_FILES)이 이 원본이 없으면 이미 멈춘다 — 여기는 그 뒤에 사라진 경우의 방어다. 사유 없이 빼지 않는다
  #   (아래 '지난 설치가 깐 보안 서비스 단위를 끄고 지웠습니다(… 위 사유)' 가 가리킬 줄).
  echo "⚠ 꾸러미에 보안 서비스 단위 원본($SCRIPT_DIR/vmware-portal-sec.service)이 없어 보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요') — 설치 패키지를 다시 받아 푼 뒤 install.sh 를 다시 실행하세요."
fi
# 6-00) 보안 서비스(v3.78 OS 보안 점검 — 설계 docs/design/os-security §5-14 · 결정 42) — 격리된 별도 단위(다른 OS 계정).
#   보안 서비스의 폴더는 systemd 가 StateDirectory 로 만든다(/var/lib/vmware-portal-sec · 0750 · 그 계정 소유) — root 가 서비스 계정 소유
#   폴더 안에 만들지 않는다(서비스 계정이 미리 심어 둔 링크를 따라가는 INJPKG 계열을 피한다).
#   dbg10 I: 보안 단위를 포탈 단위보다 **먼저** 렌더한다 — 렌더에 실패하거나 그 자리가 링크(mask)면 깔지 않는 것으로 정한 뒤 포탈 단위에서 네 줄을 뺀다
#   (예전 순서는 포탈 단위에 Wants= · SupplementaryGroups= 를 넣은 뒤 보안 단위를 썼다).
if [[ $VP_SEC_UNIT -eq 1 ]]; then
  VP_E=0; vp_unit_render "$SCRIPT_DIR/vmware-portal-sec.service" "$VP_SEC_UNIT_FILE" 0 || VP_E=$?
  if [[ $VP_E -ne 0 ]]; then
    VP_SEC_UNIT=0
    if [[ $VP_E -ne 2 ]]; then
      echo "⚠ 보안 서비스 단위($VP_SEC_UNIT_FILE)를 쓰지 못했습니다(공간 · 권한) — 이번에는 깔지 않은 것으로 칩니다(포탈 화면 '설치 필요')."
    fi
  fi
fi
# 재점검 N5: 이번에 깔지 않는데 지난 설치의 단위가 남아 있으면 끄고 지운다 — 남겨 두면 포탈 단위(네 줄을 뺀)와 어긋난 단위가 부팅마다 뜬다
#   (거부된 계정 · 읽지 못하는 앱으로). 보안 기록(/var/lib/vmware-portal-sec)은 그대로 둔다(uninstall.sh --purge 만 지운다).
#   dbg10 I L7: 이 설치는 그 자리에 **일반 파일**만 놓는다(vp_unit_render) — 링크(매달린 링크 포함)는 관리자가 건 mask · link 라 끄거나 지우지 않고 알린다
#   (예전에는 '지난 설치가 깐 단위' 라며 지워 mask 를 풀었다 — 반증 10회차 재현).
if [[ $VP_SEC_UNIT -eq 0 ]]; then
  if [[ -L "$VP_SEC_UNIT_FILE" ]]; then
    echo "⚠ 보안 서비스 단위 자리($VP_SEC_UNIT_FILE)가 링크입니다(→ $(readlink -- "$VP_SEC_UNIT_FILE" 2>/dev/null || echo '?')) — systemctl mask · link 로 관리자가 건 것이라 쓰지도 지우지도 않습니다."
    echo "  보안 서비스 단위를 깔지 않습니다(포탈 화면 '설치 필요'). 쓰려면 systemctl unmask vmware-portal-sec(또는 그 링크를 치우고) 뒤 install.sh 를 다시 실행하세요."
  elif [[ -f "$VP_SEC_UNIT_FILE" ]]; then
    systemctl disable --now vmware-portal-sec.service >/dev/null 2>&1 || true
    rm -f -- "$VP_SEC_UNIT_FILE"
    echo "⚠ 지난 설치가 깐 보안 서비스 단위를 끄고 지웠습니다(이번에 깔지 않음 — 위 사유). 보안 기록 /var/lib/vmware-portal-sec 은 그대로 둡니다."
  fi
fi
VP_E=0; vp_unit_render "$SCRIPT_DIR/vmware-portal.service" "/etc/systemd/system/${SERVICE_NAME}.service" "$(( VP_SEC_UNIT == 1 ? 0 : 1 ))" || VP_E=$?
if [[ $VP_E -ne 0 ]]; then
  if [[ $VP_E -eq 2 ]]; then
    echo "✖ 포탈 서비스 단위 자리(/etc/systemd/system/${SERVICE_NAME}.service)가 그사이 링크가 됐습니다 — 따라가 쓰거나 갈아끼우지 않고 멈춥니다." >&2
  else
    echo "✖ 포탈 서비스 단위(/etc/systemd/system/${SERVICE_NAME}.service)를 쓰지 못했습니다(꾸러미의 원본 · 공간 · 권한) — 이전 단위를 그대로 두고 멈춥니다." >&2
  fi
  echo "  런타임 · 앱은 이미 이 패키지로 바뀌었고 서비스 재시작은 하지 않았습니다. 원인을 고친 뒤 install.sh 를 다시 실행하세요." >&2
  exit 1
fi
# 6-00-c) 로컬 수집 프로세스(2026-12-16 설계 docs/design/cpu-stability R3-B) — **켜 둔 설치만** 새 템플릿으로 다시 쓰고(같은 vp_unit_render — 임시 파일 · rename ·
#   링크면 손대지 않음) 아래 포탈 재시작 뒤에 함께 재시작한다. 처음 켜는 것은 local-collector.sh enable 이 한다(여기서는 켜지 않는다).
VP_COLLECTOR_ON=0
if [[ -f "$SCRIPT_DIR/vmware-portal-collector.service" ]] && systemctl is-enabled --quiet vmware-portal-collector 2>/dev/null; then
  VP_E=0; vp_unit_render "$SCRIPT_DIR/vmware-portal-collector.service" "/etc/systemd/system/vmware-portal-collector.service" 0 || VP_E=$?
  if [[ $VP_E -eq 0 ]]; then VP_COLLECTOR_ON=1
  else echo "⚠ 로컬 수집 프로세스 단위를 다시 쓰지 못했습니다(${VP_E} — 2 면 그 자리가 링크) — 이전 단위로 둡니다. 포탈 설치는 계속합니다."; fi
fi

# 6-0) RMA(원격 명령 에이전트, v2.416) 템플릿 유닛 — 항상 설치하되 인스턴스는 portal.env 의
# RMA_ENABLED=true 일 때만 기동한다(기본 off — 각 법인 담당자가 명시적으로 켠다).
# 인스턴스 이름은 RMA_INSTANCES(공백 구분, 기본 'default'). 여러 개면 한 서버에 여러 프로세스.
if [[ -f "$SCRIPT_DIR/vmware-portal-rma@.service" ]]; then
  # dbg10 I L7 · L8: 임시 파일 + rename(이전 단위를 0바이트로 남기지 않는다) · 그 자리가 링크(mask)면 쓰지 않는다
  VP_E=0; vp_unit_render "$SCRIPT_DIR/vmware-portal-rma@.service" "/etc/systemd/system/vmware-portal-rma@.service" 0 || VP_E=$?
  if [[ $VP_E -eq 2 ]]; then
    echo "⚠ RMA 템플릿 단위 자리(/etc/systemd/system/vmware-portal-rma@.service)가 링크(mask 등)라 쓰지 않았습니다 — RMA 인스턴스가 뜨지 않을 수 있습니다(systemctl unmask 뒤 install.sh 다시)."
  elif [[ $VP_E -ne 0 ]]; then
    echo "⚠ RMA 템플릿 단위를 쓰지 못했습니다(공간 · 권한 — 지난 단위는 그대로)."
  fi
  # sudoers: 포탈 서비스 재시작 프리셋(commands.js portal-restart)만 허용 — visudo 검증 실패 시 설치하지 않음.
  # v2.418: portal.env 의 RMA_SERVICE_UNITS(쉼표/공백 구분)·RMA_ALLOW_REBOOT 로 start/stop/restart·reboot 줄 추가.
  # v2.742(INJPKG-03): 그 값은 portal.env 가 root 소유일 때만 sudoers 를 **넓힌다**(위 5) 에서 chown -R 전에 읽었다). 아니면 지금 설치된
  #   sudoers 에 이미 있는 줄만 남긴다(vp_rma_sudoers — 줄일 수는 있고 넓힐 수는 없다).
  SUDO_TMP="$(mktemp)"
  vp_rma_sudoers "$SERVICE_USER" "$VP_RMA_ENV_ROOT" "$VP_RMA_UNITS" "$VP_RMA_REBOOT" /etc/sudoers.d/vmware-portal-rma > "$SUDO_TMP"
  if [[ -n "$VP_RMA_IGNORED" ]]; then
    echo "⚠ $CONFIG_DIR/portal.env 가 root 소유가 아니라(서비스 계정이 쓸 수 있다) RMA sudoers 에 새로 더하지 않았습니다: $VP_RMA_IGNORED"
    echo "  이미 허용돼 있던 줄은 그대로 둡니다. 더하려면 portal.env 내용을 확인한 뒤 sudo chown root:root $CONFIG_DIR/portal.env 후 install.sh 를 다시 실행하세요"
    echo "  (설치가 끝나면 다시 서비스 계정 소유가 됩니다). 원격 RMA 배포(설정 › RMA)는 root 로 sudoers 를 직접 씁니다."
  fi
  # 보안 잔여 11-27 M-5(형제 경로): RMA 에 방화벽 유닛을 맡기면 같은 서비스 계정이 방화벽 전체를 끌 수 있다(firewall-cmd 를 래퍼로 좁힌 뜻이 없어진다).
  #   root 가 portal.env 로 명시한 값이라 막지 않고 알린다(정책 결정은 사용자 몫).
  if grep -qE 'systemctl (start|stop|restart) (firewalld|nftables|iptables|ip6tables|ebtables|ipset)\.service$' "$SUDO_TMP" 2>/dev/null; then
    echo "⚠ RMA_SERVICE_UNITS 에 방화벽 유닛(firewalld·nftables·iptables 등)이 있습니다 — 포탈 서비스 계정이 방화벽을 끌 수 있습니다(호스트 접근 제어의 인자 검사 래퍼를 우회). 꼭 필요한지 확인하세요."
  fi
  if visudo -cf "$SUDO_TMP" >/dev/null 2>&1; then install -m 0440 "$SUDO_TMP" /etc/sudoers.d/vmware-portal-rma; fi
  rm -f "$SUDO_TMP"
fi

# v2.485 호스트 접근 제어(설정 › Security › 호스트 접근 제어): 포탈이 firewalld 로 SSH/웹 클라이언트 제어·OS 방화벽 추가
# 규칙을 적용하려면 서비스 계정에 firewall-cmd 와 sshd 서비스 start/stop/enable/disable 의 sudo 가 필요하다.
# 보안 잔여 11-27 M-5: firewall-cmd 는 root 소유 인자 검사 래퍼($VP_FW_WRAPPER)로만 허용한다(위 vp_fw_wrapper_install 설명).
#   순서: 래퍼 → sudoers → (아래) 서비스 재시작 — sudoers 가 없는 파일을 가리키는 순간을 만들지 않는다. 래퍼 원본은 root 가 푼(서명 확인을 거친)
#   패키지에서만 복사한다(서비스 계정이 쓸 수 있는 앱 트리에서 복사하지 않는다). visudo 검증 실패 시 설치하지 않는다(화면이 필요한 줄을 안내).
#   자동 업그레이드(서비스 계정)는 이 파일들을 바꾸지 못한다 — 옛 설치본은 이 install.sh 를 root 로 다시 실행해야 좁혀진다.
if command -v firewall-cmd &>/dev/null; then
  VP_FW_OK=0; VP_HA_LEGACY=0
  if vp_fw_wrapper_install "$SCRIPT_DIR/vmware-portal-firewall-cmd" "$VP_FW_WRAPPER"; then VP_FW_OK=1; fi
  HA_TMP="$(mktemp)"
  vp_hostaccess_sudoers "$SERVICE_USER" "$VP_FW_OK" "$VP_FW_WRAPPER" /etc/sudoers.d/vmware-portal-hostaccess > "$HA_TMP"
  if visudo -cf "$HA_TMP" >/dev/null 2>&1; then
    install -m 0440 "$HA_TMP" /etc/sudoers.d/vmware-portal-hostaccess
    if [[ $VP_FW_OK -eq 1 ]]; then echo "==> 호스트 접근 제어: firewall-cmd 는 인자 검사 래퍼($VP_FW_WRAPPER)로만 허용합니다"; fi
  else
    echo "⚠ 호스트 접근 제어 sudoers 검증(visudo)에 실패해 기존 파일을 그대로 둡니다."
    # 기존 파일이 옛 방식이면 새 래퍼를 지운다 — 래퍼가 있으면 포탈은 래퍼를 부르는데 옛 sudoers 는 래퍼를 허용하지 않는다(옛 방식으로 계속 돌게).
    if [[ $VP_FW_OK -eq 1 ]] && grep -qxF -- "$SERVICE_USER ALL=(root) NOPASSWD: /usr/bin/firewall-cmd" /etc/sudoers.d/vmware-portal-hostaccess 2>/dev/null; then
      rm -f -- "$VP_FW_WRAPPER"; VP_FW_OK=0; VP_HA_LEGACY=1
    fi
  fi
  rm -f "$HA_TMP"
  if [[ $VP_HA_LEGACY -eq 1 ]]; then
    echo "⚠ 방화벽 인자 검사 래퍼를 쓰지 못해 옛 sudoers 줄(firewall-cmd 인자 제한 없음)을 그대로 둡니다 — 포탈 계정이 탈취되면 방화벽 전체를 바꿀 수 있습니다. 위 원인을 고친 뒤 install.sh 를 다시 실행하세요."
  elif [[ $VP_FW_OK -ne 1 ]]; then
    echo "⚠ 방화벽 인자 검사 래퍼를 설치하지 못해 호스트 접근 제어의 방화벽 적용을 허용하지 않았습니다(sshd 줄만). 위 원인을 고친 뒤 install.sh 를 다시 실행하세요."
  fi
fi

systemctl daemon-reload
systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || true
# v3.78: 보안 서비스 — 부팅 때도 뜨게 켜 둔다. 다시 시작은 포탈 재시작이 함께 한다(PartOf · Wants).
VP_SEC_ENABLE_RC=0
if [[ $VP_SEC_UNIT -eq 1 ]]; then systemctl enable vmware-portal-sec >/dev/null 2>&1 || VP_SEC_ENABLE_RC=$?; fi
systemctl restart "$SERVICE_NAME"
if [[ "${VP_COLLECTOR_ON:-0}" == 1 ]]; then systemctl restart vmware-portal-collector 2>&1 || echo "⚠ 로컬 수집 프로세스 재시작 실패 — journalctl -u vmware-portal-collector"; fi

# 6-0-1) RMA 인스턴스 기동(RMA_ENABLED=true 인 경우)
# v2.744(INJPKG-01): portal.env 가 링크 등이면(위 4 에서 알렸다) root 가 그 링크를 따라 읽지 않는다.
# v2.744(최종 검토 RZ-REV-03): 예전에는 '[[ -f && ! -L ]]' 확인 뒤 grep 이 그 경로를 다시 열었다 — 그 사이 서비스 계정이 이름을 FIFO 로
#   바꿔치기하면 설치가 시한 없이 멈췄고(유닛은 이미 재시작한 뒤라 6-1 root 도구 갱신이 돌지 않는다) 링크로 바꾸면 따라 읽었다.
#   이제 vp_cfg_snap 사본(root 전용 임시 폴더)에서 읽는다. 사본을 못 만들면 RMA 인스턴스를 기동하지 않고 알린다(사유는 vp_cfg_snap 이 먼저 알린다).
RMA_ON=0; RMA_INSTANCES=""; RMA_PENV_T=""
if [[ $PENV_ST -eq 0 ]]; then
  if ! RMA_PENV_T="$(vp_cfg_tmp "$PENV")"; then
    RMA_PENV_T=""
    echo "⚠ 임시 폴더를 만들지 못해 $PENV 의 RMA 설정(RMA_ENABLED·RMA_INSTANCES)을 보지 않았습니다 — RMA 인스턴스를 기동하지 않습니다."
  elif vp_cfg_snap "$PENV" "$RMA_PENV_T/portal.env"; then
    if grep -qE '^RMA_ENABLED=true' "$RMA_PENV_T/portal.env" 2>/dev/null; then
      RMA_ON=1
      RMA_INSTANCES="$(grep -E '^RMA_INSTANCES=' "$RMA_PENV_T/portal.env" | tail -1 | cut -d= -f2- || true)"   # 줄이 없으면 grep 1 — pipefail 로 설치가 끝나지 않게
    fi
  else
    echo "⚠ $PENV 를 안전하게 읽지 못해(위 안내) RMA 설정(RMA_ENABLED·RMA_INSTANCES)을 보지 않았습니다 — RMA 인스턴스를 기동하지 않습니다."
  fi
  if [[ -n "$RMA_PENV_T" ]]; then rm -rf -- "$RMA_PENV_T"; fi
fi
if [[ $RMA_ON -eq 1 ]]; then
  for inst in ${RMA_INSTANCES:-default}; do
    if [[ "$inst" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]; then
      # v2.744(감사 INJPKG-01): 예전에는 '-f' 가드 밖에서 chown·chmod 를 경로에 그대로 해서 서비스 계정이 심은 링크를 따라갔다
      #   (rma-<이름>.env → /etc/shadow 면 shadow 가 서비스 계정 소유·0640 이 됐다 — 재현됨). 링크면 그 인스턴스를 기동하지도 않는다.
      if ! vp_rma_env_file "$CONFIG_DIR" "$inst" "$SERVICE_USER"; then
        echo "⚠ RMA 인스턴스 '$inst' 는 환경 파일($CONFIG_DIR/rma-$inst.env)을 준비하지 못해 기동하지 않습니다(위 안내)."
        continue
      fi
      systemctl enable "vmware-portal-rma@$inst" >/dev/null 2>&1 || true
      systemctl restart "vmware-portal-rma@$inst" 2>&1 || true
      echo "==> RMA 인스턴스 기동: vmware-portal-rma@$inst"
    else
      echo "⚠ RMA_INSTANCES 항목 '$inst' 은 이름 형식(영숫자·._-)에 맞지 않아 건너뜁니다."
    fi
  done
fi

# 6-1) root 로 부르는 콘솔 도구 — 앱 트리 밖 root 소유 사본(v2.741 감사 INJPKG-01) ------------------------
# 예전에는 /usr/local/bin/vmware-portal-{otp,verify,users} 가 앱 트리의 .sh 를 가리키는 링크였다. 앱 트리는 서비스 계정이
#   쓸 수 있으므로(chown -R · 유닛 ReadWritePaths) 서비스 계정 권한을 얻은 공격자가 그 파일을 고치면 다음 `sudo vmware-portal-…`
#   가 root 로 그 코드를 실행했다. 이제 root 소유 래퍼(release-verify-lib.sh vp_install_root_tools)를 가리킨다 —
#   otp·users 는 앱 트리를 읽기 전에 서비스 계정으로 권한을 내리고, verify 는 방금 확인한 패키지로 만든 root 소유 사본만 쓴다.
TOOLS_DIR=""
TOOLS_RC=2
if declare -F vp_install_root_tools >/dev/null; then
  TOOLS_DIR="$(vp_root_tools_dir "$PREFIX")"
  TOOLS_RC=0
  vp_install_root_tools "$PREFIX" "$SCRIPT_DIR" "$SERVICE_USER" "$SERVICE_NAME" "$CONFIG_DIR" || TOOLS_RC=$?
  if [[ $TOOLS_RC -eq 1 ]]; then
    echo "⚠ root 소유 서명 확인 사본을 만들지 못했습니다($TOOLS_DIR/verify) — vmware-portal-verify 를 걸지 않습니다. 다음 install.sh 가 다시 만듭니다."
  elif [[ $TOOLS_RC -ne 0 ]]; then
    echo "⚠ root 소유 콘솔 도구 폴더를 만들지 못했습니다($TOOLS_DIR) — 콘솔 도구 바로가기를 걸지 않습니다."
  fi
fi
# vp_link <링크 이름> <root 래퍼 이름> <설명>
#   113회차 R2(통째 실행으로 재현): 설명을 `$4` 로 읽었는데 부르는 세 곳은 인자를 셋만 준다 — set -u 라 첫 링크(vmware-portal-otp)를 건 직후
#   'install.sh: $4: unbound variable' 로 **설치가 1 로 끝났다**. 서비스는 이미 재시작된 뒤라 포탈은 돌지만 vmware-portal-verify · vmware-portal-users
#   링크, 7) firewalld 포트 허용, '설치 완료' · 최초 로그인 안내가 전부 빠졌다(구간 실행 테스트는 이 함수를 부르지 않았다).
vp_link() {
  local link="/usr/local/bin/$1" target="$TOOLS_DIR/$2" label="${3:-콘솔 도구}" cur
  # 이 설치본의 예전 링크(앱 트리를 가리킴)는 어떤 경우에도 남기지 않는다 — 그것이 root 상승 경로다.
  if [[ -L "$link" ]]; then
    cur="$(readlink "$link")"
    if [[ "$cur" == "$APP_DST/"* ]]; then rm -f -- "$link"; fi
  fi
  if [[ -n "$TOOLS_DIR" && -f "$target" && -x "$target" ]]; then
    ln -sfn "$target" "$link" 2>/dev/null && echo "==> $label: $1 (→ $target · root 소유 사본)"
  fi
  return 0   # best-effort — 링크 실패로 설치를 멈추지 않는다(set -e)
}
# OTP 콘솔 등록 도구 — admin/operator 는 OTP 전용이라 첫 관리자 등록·잠금 복구에 이 도구가 필요하다.
if [[ -x "$APP_DST/otp-enroll.sh" ]]; then vp_link vmware-portal-otp vmware-portal-otp "OTP 등록 도구"; fi
# 릴리스 서명 확인 도구(v2.730 검토 S-10) — 다음 오프라인 업그레이드 전에 이 설치본(신뢰 기준)으로 새 패키지를 확인한다.
if [[ -x "$APP_DST/release-verify.sh" ]]; then vp_link vmware-portal-verify vmware-portal-verify "패키지 서명 확인 도구"; fi
# 계정 관리 콘솔 메뉴(v2.723) — 계정 생성·편집·비밀번호·계정별 로그인 방식·OTP·삭제. (/usr/local/bin/vmware-portal-users)
if [[ -x "$APP_DST/user-admin.sh" ]]; then vp_link vmware-portal-users vmware-portal-users "계정 관리 메뉴"; fi
# 받는 곳 키 가져오기(v3.83.0 묶음 C ⑨) — 이 노드의 root 키를 화면 승인 대기로 놓는다(키 저장소는 바꾸지 않는다 · 승인은 화면 + OTP). (/usr/local/bin/vmware-portal-keys)
if [[ -x "$APP_DST/ssh-key-import.sh" ]]; then vp_link vmware-portal-keys vmware-portal-keys "SSH 키 가져오기(받는 곳)"; fi

# 7) firewalld (optional, best-effort) ---------------------------------------
if command -v firewall-cmd &>/dev/null && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-port="${PORT}/tcp" >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
  echo "==> firewalld: ${PORT}/tcp 허용"
fi

sleep 1
echo ""
if systemctl is-active --quiet "$SERVICE_NAME"; then
  echo "✅ 설치 완료. 포탈이 실행 중입니다."
else
  echo "⚠ 서비스가 아직 활성화되지 않았습니다. 로그를 확인하세요."
fi
# dbg10 I L9: 보안 서비스 단위를 깔았으면 그 상태도 본다 — 예전에는 enable · 기동 실패가 설치 출력 어디에도 나오지 않고 '✅' 로 끝나, 화면의 '응답 없음' 으로만 드러났다
#   (mask · SELinux 라벨 · 격리 줄을 모르는 옛 systemd · 진입점이 없는 앱(ConditionPathExists) 등). 설치는 이미 끝났다 — 알리기만 한다.
if [[ $VP_SEC_UNIT -eq 1 ]]; then
  if [[ $VP_SEC_ENABLE_RC -ne 0 ]]; then
    echo "⚠ 보안 서비스 단위를 부팅 때 켜도록 두지 못했습니다(systemctl enable vmware-portal-sec 종료 코드 $VP_SEC_ENABLE_RC) — systemctl status vmware-portal-sec 로 확인하세요."
  fi
  if ! systemctl is-active --quiet vmware-portal-sec; then
    echo "⚠ 보안 서비스(vmware-portal-sec)가 실행 중이 아닙니다 — OS 보안 점검 화면이 '응답 없음' 을 보입니다. 확인: systemctl status vmware-portal-sec · journalctl -u vmware-portal-sec -n 50"
  fi
fi
echo "    URL    : http://<이 서버 IP>:${PORT}"
echo "    상태   : systemctl status ${SERVICE_NAME}"
echo "    로그   : journalctl -u ${SERVICE_NAME} -f"
echo "    설정   : ${CONFIG_DIR}/portal.env  (수정 후 systemctl restart ${SERVICE_NAME})"
echo "    RMA    : portal.env 에 RMA_ENABLED=true (+RMA_PASSWORD) 후 install.sh 재실행 또는"
echo "             systemctl enable --now vmware-portal-rma@default  (원격 명령 에이전트, 엣지 전용)"
echo ""
echo "  ── 최초 로그인 (admin/operator 는 OTP 전용) ─────────────────────────"
echo "    1) 임의 생성된 최초 비밀번호 확인:"
echo "       sudo cat ${CONFIG_DIR}/initial-admin-password.txt"
echo "       (로그인 화면에도 이 경로가 팝업으로 안내됩니다. DEFAULT_ADMIN_PASSWORD 를"
echo "        미리 지정했다면 그 값을 쓰세요.)"
echo "    2) admin 으로 로그인 → 화면의 안내에 따라 OTP(QR) 등록을 마치면"
echo "       비밀번호는 자동 삭제되고 이후에는 OTP 6자리로만 로그인합니다."
echo "    · 웹 없이 콘솔에서 등록하려면: sudo vmware-portal-otp admin"
echo "    · 계정 생성·편집·비밀번호·로그인 방식(콘솔 메뉴): sudo vmware-portal-users"
echo "    · 이 노드의 SSH 개인키(예: root 키)를 화면 승인 대기로 놓기: sudo vmware-portal-keys import /root/.ssh/id_ed25519 --corp <vCenter id>  (목록: sudo vmware-portal-keys list)"

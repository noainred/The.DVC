#!/usr/bin/env bash
#
# Uninstall the VMware Global Monitoring Portal from a Rocky Linux 9 host.
# Usage:  sudo ./uninstall.sh [--purge] [--prefix /opt/vmware-portal] [--user vmportal] [--force] [--allow-shared-parent]
#         (--purge also removes config + user · --user 는 install.sh --user 로 설치했을 때 그 계정 · --prefix 는 install.sh --prefix 로 설치했을 때 같은 값)
#         --purge 는 설정 폴더와 함께 로컬 수집 프로세스 설정 폴더(<설정 폴더>-collector — local-collector.sh 가 만든 것 · 중앙 공유 토큰 · 봉인 키가 든다)도 지운다(반증 16회차 I16-1).
#
# dbg10 I(반증 10회차 L2 · L4 · L5 · 사용자 결정 D1):
#   · 아무것도 지우기 전에 --prefix 가 포탈 설치본인지 본다 — 아니면(경로를 잘못 줌) 서비스 · 단위 · sudoers · 설정 · 계정까지 아무것도 바꾸지 않고 멈춘다.
#     설치 폴더를 이미 지웠고 나머지만 지우려면 --force(설치 폴더는 어떤 경우에도 설치본일 때만 지운다).
#   · --prefix 가 링크면 멈춘다(링크만 지우고 설치본을 남겼다) — 실제 폴더 경로를 준다.
#   · 설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 멈춘다(install.sh 와 같은 판정 vp_prefix_parent_ok) — 위험을 알고 진행할 때만 --allow-shared-parent.
#   · 설치 폴더는 위 폴더로 들어가 그 이름으로 자리를 고정한 뒤(vp_enter_child) **그 자리에서** 설치본인지 다시 보고 안을 지운다(확인과 'rm -rf 경로' 사이의 이름 맞바꿈 차단).
#   · install.sh 와 같은 잠금(vp_install_lock) — 설치와 제거가 겹치지 않는다. 잠금을 잡은 셸은 이 스크립트를 자식으로 다시 실행하고 기다리기만 한다(반증 12회차 I).

set -euo pipefail
# 반증 12회차 I(설치 · 제거 잠금 — release-verify-lib.sh vp_install_lock): install.sh 와 같은 두 줄 — 처음 인자 · 자식 표지(바깥 명령을 부르기 전에 읽어 지운다).
VP_ARGV=("$@")
VP_LOCK_HELD_BY="${VP_INSTALL_LOCK_HELD:-}"; unset VP_INSTALL_LOCK_HELD

PREFIX="/opt/vmware-portal"
CONFIG_DIR="/etc/vmware-portal"
SERVICE_USER="vmportal"
SERVICE_NAME="vmware-portal"
PURGE=0
FORCE=0
ALLOW_SHARED_PARENT=0
# 반증 13회차 I L13-8: CDPATH 가 내보내져 있으면 상대 폴더로 들어가는 cd 가 그 경로를 한 줄 출력해 SCRIPT_DIR 이 두 줄이 됐다(다시 실행 · 꾸러미 확인이 틀린 경로) — CDPATH 를 비우고 cd 한다.
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VP_SELF="$SCRIPT_DIR/${BASH_SOURCE[0]##*/}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --purge) PURGE=1; shift ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    --user) SERVICE_USER="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --allow-shared-parent) ALLOW_SHARED_PARENT=1; shift ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done

# v2.689: 아래에서 `rm -rf "$PREFIX"` 를 하므로 install.sh 와 같은 규칙으로 먼저 거른다
# ('/'·'..'·공백·셸 특수문자가 든 값으로 엉뚱한 경로를 지우지 않게).
# v2.741(감사 INJPKG-03): 문자 검사만으로는 /usr·/etc·/var/lib·// 같은 시스템 경로가 통과했다 — install.sh 와 **같은 함수**
#   (test/audit2741l.test.js 가 두 정의가 글자 그대로 같은지 대조한다). 그리고 지우기 전에 그 폴더가 정말 이 포탈의 설치본인지 본다.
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
# v2.742(감사 LEFT-07): --user 형식 검사 — install.sh 의 vp_check_user 와 글자 그대로 같은 함수다(test/audit2742a.test.js 가 대조한다).
vp_check_user() {
  if ! [[ "$1" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
    echo "--user 는 영문 소문자·숫자·_ - 로 된 계정 이름(첫 글자는 소문자 또는 _, 32자 이하)이어야 합니다: '$1'" >&2; return 1
  fi
  return 0
}
VP_PREFIX=""
vp_check_prefix "$PREFIX" || exit 1
PREFIX="$VP_PREFIX"
vp_check_user "$SERVICE_USER" || exit 1
# vp_purge_keep_uid0 <계정> — 그 계정이 uid 0(--user root 로 설치한 경우 · root 와 uid 를 함께 쓰는 다른 이름 포함)이면 지우지 않는다고 알리고 0, 아니면 1.
#   시스템 관리자 계정이다 — 어떤 표지 · 판정보다 먼저 본다(반증 11회차 I L3: 예전에는 표지 판정이 먼저라 '--purge --user root' 가 '직접 userdel root' 를 권했고,
#   이 보호 문구는 닿지 않았다). 판정과 문구는 이 함수 하나 — vp_purge_marked_user(맨 앞) · vp_purge_user(방어) 가 함께 쓴다.
vp_purge_keep_uid0() {
  if [[ "$(id -u "$1" 2>/dev/null || true)" != 0 ]]; then return 1; fi
  echo "⚠ 계정 '$1' 은 uid 0 이라 지우지 않습니다(서비스를 root 로 돌린 설치 — 시스템 관리자 계정)."
  return 0
}
# vp_purge_user <계정> — --purge 의 계정 삭제. uid 0(--user root 로 설치한 경우)은 지우지 않는다 — 시스템 관리자 계정이다(vp_purge_keep_uid0).
#   dbg10 I: userdel 이 실패해도(그 계정의 프로세스가 남음 등) 조용히 넘어가지 않고 알린다.
vp_purge_user() {
  local u="$1" uid
  uid="$(id -u "$u" 2>/dev/null || true)"
  if [[ -z "$uid" ]]; then return 0; fi
  if vp_purge_keep_uid0 "$u"; then return 0; fi
  userdel "$u" 2>/dev/null || true
  if id -u "$u" >/dev/null 2>&1; then echo "⚠ 계정 '$u' 을 지우지 못했습니다(그 계정의 프로세스가 남았을 수 있다) — 확인한 뒤 userdel $u"; fi
  return 0
}
# vp_account_made_here <계정> <설명> — 이 설치가 만든 계정인가: 설명 칸이 install.sh 가 useradd --comment 로 단 표지와 같고 로그인 셸이 없다.
#   0 = 맞음 · 1 = 아님 · 2 = 계정 없음. --purge 가 남의 계정을 지우지 않게 하는 판정 하나(반증 3-9).
vp_account_made_here() {
  local ent gecos shell
  ent="$(getent passwd "$1")" || return 2
  IFS=: read -r _ _ _ _ gecos _ shell <<<"$ent"
  if [[ "$gecos" != "$2" ]] || [[ "$shell" != /sbin/nologin && "$shell" != /usr/sbin/nologin ]]; then return 1; fi
  return 0
}
# vp_purge_own_group <이름> <gid> — 이 설치가 만든 계정을 지운 뒤 같은 이름의 그룹이 남았으면 지운다(dbg10 I — 반증 10회차 '실기 필요' 6 을 코드로 막음).
#   userdel 은 USERGROUPS_ENAB yes 일 때만 같은 이름의 기본 그룹을 함께 지운다(shadow-utils) — no 인 서버에서는 그룹만 남고, 다음 install.sh 가 '그룹만 남음'
#   갈래로 보안 단위를 깔지 않았다. 지우는 것은 '이 설치가 만든 것만' — 지운 계정의 기본 그룹(이름 · gid 가 같음)이고 · 계정이 정말 지워졌고 · 구성원이 없고 ·
#   그 그룹을 기본 그룹으로 쓰는 계정이 없을 때만. 아니면 지우지 않고 알린다(실기 확인 전 — userdel 의 그룹 처리는 문서 근거).
vp_purge_own_group() {
  local n="$1" gid="$2" ent g mem u og
  [[ "$gid" =~ ^[0-9]+$ ]] || return 0
  if getent passwd "$n" >/dev/null 2>&1; then return 0; fi
  ent="$(getent group "$n")" || return 0
  IFS=: read -r _ _ g mem <<<"$ent"
  if [[ "$g" != "$gid" ]]; then echo "⚠ 그룹 $n 이 남았지만 지운 계정의 기본 그룹(gid $gid)이 아니라 지우지 않습니다."; return 0; fi
  if [[ -n "$mem" ]]; then echo "⚠ 그룹 $n 이 남았고 구성원($mem)이 있어 지우지 않습니다 — 확인한 뒤 groupdel $n"; return 0; fi
  while IFS=: read -r u _ _ og _; do
    if [[ "$og" == "$gid" ]]; then echo "⚠ 그룹 $n 을 기본 그룹으로 쓰는 계정($u)이 있어 지우지 않습니다."; return 0; fi
  done < <(getent passwd || true)
  if groupdel "$n" 2>/dev/null; then echo "==> 남은 그룹 제거: $n"; else echo "⚠ 그룹 $n 을 지우지 못했습니다 — 확인한 뒤 groupdel $n"; fi
  return 0
}
# install.sh 가 계정을 **새로 만들 때** 설명 칸에 다는 표지(시험이 install.sh 의 useradd --comment 와 글자 그대로 대조한다).
VP_PORTAL_MARK="VMware Portal service"
VP_SEC_MARK="VMware Portal security service"
# vp_purge_marked_user <계정> <표지> — --purge 의 계정 삭제는 **이 설치가 만든 계정일 때만**(설명 칸 표지 · 로그인 셸 없음 — vp_account_made_here).
#   지운 뒤 같은 이름의 그룹이 남았으면 vp_purge_own_group 이 같은 원리로 정리한다. 표지가 없는 계정은 지우지 않고 알린다.
#   반증 3-9(보안 서비스 계정) · dbg10 I L6(포탈 계정 — 2026-12-12 사용자 결정 '만든 계정만 지움': 예전에는 --user 로 준 이미 있던 공용 계정도 userdel 했다).
vp_purge_marked_user() {
  local u="$1" mark="$2" rc=0 gid
  if vp_purge_keep_uid0 "$u"; then return 0; fi
  vp_account_made_here "$u" "$mark" || rc=$?
  if [[ $rc -eq 2 ]]; then return 0; fi
  if [[ $rc -ne 0 ]]; then
    echo "⚠ 계정 $u 은 이 설치가 만든 계정인지 알 수 없어(설명 칸의 표지 '$mark' · 로그인 셸 없음이 아님 — 이미 있던 계정으로 설치했거나 표지를 달기 전 판이 만든 계정) 지우지 않았습니다 — 필요하면 확인한 뒤 직접 userdel $u"
    return 0
  fi
  gid="$(getent passwd "$u" | cut -d: -f4)" || gid=""
  vp_purge_user "$u"
  vp_purge_own_group "$u" "$gid"
}
# vp_purge_sec_user — 보안 서비스 계정(v3.78). install.sh 는 같은 이름의 남의 계정을 쓰지 않는데(vp_sec_account_ok), --purge 가 그 계정을 지우던 것을 막는다(반증 3-9).
vp_purge_sec_user() { vp_purge_marked_user vmportal-sec "$VP_SEC_MARK"; }
# vp_prefix_is_install <prefix> — rm -rf 대상이 이 포탈의 설치본(앱 진입점 또는 번들 Node 런타임)인가.
vp_prefix_is_install() { [[ -f "$1/app/server/src/index.js" || -x "$1/runtime/node/bin/node" ]]; }
# vp_note_sibling_backups <prefix> — 설치 폴더 **옆**의 '<prefix>.bak.*' 는 지우지 않고 알리기만 한다(109회차 A-1).
#   예전에는 'rm -rf "$PREFIX" "$PREFIX".bak.*' 로 함께 지웠다. 이 포탈의 백업은 설치 폴더 **안**(<prefix>/app.bak.<시각> — install.sh ·
#   앱 내 업그레이드)에만 생기므로 그 글롭에 걸리는 것은 관리자가 손으로 떠 둔 사본(cp -a /opt/vmware-portal /opt/vmware-portal.bak.<날짜>)
#   뿐이었다 — 설치본인지 확인도 없이(위 vp_prefix_is_install 은 <prefix> 만 본다) 조용히 지워졌다.
vp_note_sibling_backups() {
  local p="$1" b
  for b in "$p".bak.*; do
    [[ -e "$b" || -L "$b" ]] || continue
    echo "    참고: $b 는 지우지 않았습니다 — 이 포탈이 만든 것이 아닙니다(포탈의 백업은 설치 폴더 안 app.bak.<시각> 이었습니다). 필요 없으면 직접 지우세요."
  done
  return 0
}

# 로컬 수집 프로세스(v3.91 · local-collector.sh enable)의 설정 폴더 표지 — 중앙(server/src/localCollector/assign.js MARKER)이 '설치 스크립트가 만든 폴더' 로 보는 것과 같은 꼴.
VP_COLLECTOR_MARK_RE='^[[:space:]]*LOCAL_COLLECTOR[[:space:]]*=[[:space:]]*["'"'"']?(1|true)["'"'"']?[[:space:]]*$'
# vp_purge_collector_dir <폴더> <서비스 계정> — --purge 때 로컬 수집 프로세스 설정 폴더(<CONFIG_DIR>-collector)를 지운다(반증 16회차 I16-1).
#   그 폴더에는 local-collector.sh 가 쓴 portal.env(중앙 공유 토큰 EDGE_TOKEN=CENTRAL_TOKEN · 봉인 키 SECRETS_KEY · 0640 root:서비스 계정)와 중앙이 맞춘 봉인 키 · 정책 파일
#   (secrets-key · secrets-policy*.json) · 봉인한 vCenter 자격증명(vcenters.json), 그 프로세스(포탈 한 벌)가 만든 설정 · DB · initial-admin-password.txt 가 있다.
#   예전 --purge 는 CONFIG_DIR 만 지워 이 비밀이 '설정 및 사용자 제거' 뒤에도 남았다(서비스 계정 · 그룹을 지운 뒤라 주인 없는 uid · 주인 없는 gid 의 그룹 읽기 —
#   그 gid 를 나중에 받은 그룹이 읽는다). 설정 폴더와 같은 규칙으로 지우되, 이 설치가 만든 꼴일 때만(설치 폴더 · 계정과 같은 '만든 것만' 원칙):
#   링크면 지우지 않는다(링크만 지우고 대상의 비밀을 남긴다 — 알림) · 폴더가 아니면 · 소유가 root 나 그 서비스 계정이 아니면 · portal.env 가 링크 아닌 일반 파일이 아니거나
#   표지(LOCAL_COLLECTOR=1)가 없으면 지우지 않고 알린다(남은 비밀을 말한다). 위 폴더(/etc)는 root 만 바꿀 수 있어 확인과 지우기 사이에 그 이름을 바꿀 계정이 없다
#   (서비스 계정은 폴더 안만 바꿀 수 있다 — GNU rm -r 은 안의 링크를 따라가지 않는다). 수집 단위는 위에서 이미 멈췄다(disable --now).
vp_purge_collector_dir() {
  local d="$1" u="$2" own uid
  [[ -e "$d" || -L "$d" ]] || return 0
  if [[ -L "$d" ]]; then
    echo "⚠ 로컬 수집 프로세스 설정 자리($d)가 링크입니다(→ $(readlink -- "$d" 2>/dev/null || echo '?')) — 이 설치가 둔 것이 아니라 지우지 않았습니다. 링크 대상에 중앙 공유 토큰 · 봉인 키(portal.env · secrets-key)가 남아 있을 수 있습니다 — 확인한 뒤 직접 정리하세요."
    return 0
  fi
  if [[ ! -d "$d" ]]; then echo "⚠ 로컬 수집 프로세스 설정 자리($d)가 폴더가 아닙니다 — 이 설치가 둔 것이 아니라 지우지 않았습니다. 확인한 뒤 직접 정리하세요."; return 0; fi
  own="$(stat -c '%u' -- "$d" 2>/dev/null)" || own=""
  uid="$(id -u "$u" 2>/dev/null || true)"
  if [[ "$own" != 0 ]] && [[ -z "$uid" || "$own" != "$uid" ]]; then
    echo "⚠ 로컬 수집 프로세스 설정 폴더($d)의 소유(uid ${own:-확인 못 함})가 root 나 서비스 계정 $u 이 아니라 이 설치가 만든 것인지 알 수 없어 지우지 않았습니다 — 그 안의 portal.env · secrets-key · vcenters.json 에 중앙 공유 토큰 · 봉인 키 · vCenter 자격증명이 있을 수 있습니다. 확인한 뒤 직접 지우세요(rm -rf -- $d)."
    return 0
  fi
  if [[ -L "$d/portal.env" || ! -f "$d/portal.env" ]] || ! grep -Eq -- "$VP_COLLECTOR_MARK_RE" "$d/portal.env" 2>/dev/null; then
    echo "⚠ $d 는 local-collector.sh 가 만든 로컬 수집 프로세스 설정 폴더인지 알 수 없어(portal.env 의 LOCAL_COLLECTOR=1 표지 없음) 지우지 않았습니다 — 그 안에 비밀(portal.env · secrets-key · vcenters.json)이 있으면 확인한 뒤 직접 지우세요(rm -rf -- $d)."
    return 0
  fi
  if rm -rf -- "$d"; then echo "==> 로컬 수집 프로세스 설정 제거: $d (중앙 공유 토큰 · 봉인 키 · 넘긴 vCenter 자격증명 포함)"
  else echo "⚠ 로컬 수집 프로세스 설정 폴더($d)의 일부를 지우지 못했습니다(위 오류) — 중앙 공유 토큰 · 봉인 키가 남았을 수 있습니다. 확인한 뒤 직접 지우세요."; fi
  return 0
}
# vp_purge_config_dir <폴더> — --purge 의 설정 폴더 지우기. 링크면 지우지 않는다(링크만 지우고 대상의 설정 · 비밀을 남긴 채 '제거' 라 하게 된다 — 반증 16회차 I16-1 과 같은 규칙).
vp_purge_config_dir() {
  if [[ -L "$1" ]]; then
    echo "⚠ 설정 자리($1)가 링크입니다(→ $(readlink -- "$1" 2>/dev/null || echo '?')) — 링크만 지우고 대상의 설정 · 비밀을 남기게 되므로 지우지 않았습니다. 확인한 뒤 직접 정리하세요."
    return 0
  fi
  rm -rf -- "$1"
}

[[ $EUID -eq 0 ]] || { echo "root 권한으로 실행하세요 (sudo)." >&2; exit 1; }

# 공용 판정 함수(vp_prefix_parent_ok · vp_enter_child · vp_install_lock · vp_root_tools_dir) — install.sh 와 같은 함수 하나(같은 꾸러미의 release-verify-lib.sh).
if [[ ! -f "$SCRIPT_DIR/release-verify-lib.sh" ]]; then
  echo "✖ 이 스크립트와 같은 폴더에 release-verify-lib.sh 가 없습니다 — 설치 패키지를 푼 폴더에서 실행하세요. 아무것도 바꾸지 않았습니다." >&2
  exit 1
fi
# shellcheck source=release-verify-lib.sh
source "$SCRIPT_DIR/release-verify-lib.sh"
# dbg10 I L1 · 반증 12회차 I(구조 재설계): install.sh 와 같은 잠금 — 설치와 제거가 겹치지 않는다. lib 를 읽자마자 잡는다 — 잡은 셸은 이 스크립트를 자식으로 다시 실행하고
#   기다리기만 하며, 아래의 확인(링크 · 설치본 · 위 길)부터 끝까지는 그 자식이 잠금 아래에서 한 번 한다(잠금 fd 는 잡은 셸만 쥔다 — 아래의 systemctl 등은 갖지 않는다).
vp_install_lock "$VP_SELF" "${VP_ARGV[@]}" || exit 1

# dbg10 I L5: --prefix 가 링크면 멈춘다 — 예전에는 설치본 확인이 링크를 따라가 통과한 뒤 'rm -rf 경로' 가 링크만 지우고 '제거 완료' 라 했다(설치본은 그대로).
if [[ -L "$PREFIX" ]]; then
  echo "✖ --prefix '$PREFIX' 는 심볼릭 링크입니다(→ $(readlink -- "$PREFIX" 2>/dev/null || echo '?')) — 링크만 지우고 설치본을 남기게 되므로 아무것도 바꾸지 않고 멈춥니다." >&2
  echo "  실제 폴더 경로를 --prefix 로 주세요(확인: readlink -f $PREFIX)." >&2
  exit 1
fi
# dbg10 I L4: 설치본 확인을 맨 앞으로 — 예전에는 서비스 중지 · 단위 · sudoers 삭제(되돌릴 수 없는 단계) 뒤에 확인했고, --purge 면 설정 · 보안 기록 · 계정까지
#   지운 뒤 '제거 완료' 였다(경로를 잘못 준 경우 — 반증 10회차 재현).
VP_HAVE_INSTALL=0
if vp_prefix_is_install "$PREFIX"; then
  VP_HAVE_INSTALL=1
elif [[ $FORCE -ne 1 ]]; then
  echo "✖ $PREFIX 에 포탈 설치본(app/server/src/index.js 또는 runtime/node)이 없습니다 — 경로가 틀렸을 수 있어 아무것도 바꾸지 않고 멈춥니다." >&2
  echo "  install.sh 를 --prefix 로 다른 곳에 설치했으면 같은 값을 주세요(sudo ./uninstall.sh --prefix <설치 폴더>)." >&2
  echo "  설치 폴더를 이미 지웠고 나머지(서비스 · 단위 · sudoers · --purge 의 설정 · 계정)만 지우려면 --force 를 더하세요(설치 폴더는 설치본일 때만 지웁니다)." >&2
  exit 1
else
  echo "⚠ --force: $PREFIX 에 포탈 설치본이 없어 설치 폴더는 지우지 않고 나머지만 정리합니다."
fi
# 사용자 결정 D1: 설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 기본은 멈춘다(install.sh 와 같은 판정 — vp_prefix_parent_ok).
#   그 계정은 이 확인과 아래 '자리 고정' 사이에 설치 폴더 이름 자리에 설치본 꼴의 다른 폴더를 옮겨 둘 수 있다 — 그러면 그 폴더를 지운다(반증 10회차 L2).
#   지울 설치 폴더가 있을 때만 본다(--force 로 설치 폴더 없이 나머지만 지울 때는 지우는 폴더가 없다).
if [[ $VP_HAVE_INSTALL -eq 1 ]]; then
  VP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?
  if [[ $VP_E -ne 0 ]]; then
    if [[ $ALLOW_SHARED_PARENT -ne 1 ]]; then
      echo "✖ 설치 폴더의 위 길($(dirname -- "$PREFIX") 쪽)을 root 말고 다른 계정도 바꿀 수 있어 제거를 멈춥니다 — $VP_PARENT_WHY. 아무것도 바꾸지 않았습니다." >&2
      echo "  그 계정은 이 확인과 지우기 사이에 설치 폴더 이름 자리에 설치본 꼴의 다른 폴더를 옮겨 둘 수 있습니다 — 그러면 그 폴더를 지웁니다." >&2
      echo "  위 폴더를 root 소유 · 그룹/기타 쓰기 없음(sticky 도 아님)으로 두고 다시 실행하거나, 위험을 알고 진행하려면 --allow-shared-parent 를 더하세요." >&2
      exit 1
    fi
    echo "⚠ 설치 폴더의 위 길($(dirname -- "$PREFIX") 쪽)을 root 말고 다른 계정도 바꿀 수 있습니다 — $VP_PARENT_WHY. --allow-shared-parent 로 알리고 계속합니다"
    echo "  (그 계정이 이 확인 뒤 설치 폴더 이름 자리에 설치본 꼴의 다른 폴더를 옮겨 두면 그 폴더를 지웁니다 — 자리를 고정한 뒤의 맞바꿈은 고정한 그 폴더 안만 지웁니다)."
  fi
fi
echo "==> 서비스 중지/비활성화: $SERVICE_NAME"
systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
# RMA 인스턴스(vmware-portal-rma@*) 전부 정지 + 템플릿·sudoers 제거
for u in $(systemctl list-units --all --plain --no-legend 'vmware-portal-rma@*' 2>/dev/null | awk '{print $1}'); do
  systemctl disable --now "$u" 2>/dev/null || true
done
systemctl disable --now vmware-portal-collector 2>/dev/null || true   # 2026-12-16 로컬 수집 프로세스(R3-B) — 설정 디렉터리(<CONFIG_DIR>-collector)는 CONFIG_DIR 과 같은 규칙: --purge 가 아니면 남기고 --purge 면 지운다(아래 vp_purge_collector_dir · 반증 16회차 I16-1 — 예전 주석은 '같은 규칙' 이라 하고 퍼지에서도 남겼다)
rm -f /etc/systemd/system/vmware-portal-rma@.service /etc/systemd/system/vmware-portal-collector.service /etc/sudoers.d/vmware-portal-rma /etc/sudoers.d/vmware-portal-hostaccess
# 보안 잔여 11-27 M-5: 호스트 접근 제어의 firewall-cmd 인자 검사 래퍼(install.sh VP_FW_WRAPPER) — sudoers 를 먼저 지운 뒤(가리킬 것이 없는 순간이 없게).
#   sudoers 파일과 같은 호스트 단위 하나라 같은 규칙이다(한 호스트에 여러 prefix 를 설치했으면 함께 지워진다).
rm -f -- /usr/local/libexec/vmware-portal-firewall-cmd
# v3.78 보안 서비스(OS 보안 점검) 단위 — 보안 기록(/var/lib/vmware-portal-sec)과 계정(vmportal-sec)은 --purge 일 때만 지운다.
systemctl disable --now vmware-portal-sec 2>/dev/null || true
rm -f /etc/systemd/system/vmware-portal-sec.service
# 반증 11회차 I L7 · 12회차 L-6: install.sh 가 단위를 쓰다 끊겨(신호 · 전원) 남긴 임시 파일 가운데 이 판의 꼴(.<단위>.vp-tmp.XXXXXX)만 지우고, 지난 판의 꼴(.<단위>.XXXXXX)은
#   관리자 사본과 가를 수 없어 알리기만 한다 — install.sh 와 같은 함수(release-verify-lib.sh vp_unit_tmp_sweep · 반증 13회차 I L13-7: 이 주석이 옛 꼴을 지운다고 적고 있었다)
for VP_E in "${SERVICE_NAME}.service" vmware-portal-sec.service vmware-portal-rma@.service vmware-portal-collector.service; do vp_unit_tmp_sweep "/etc/systemd/system/$VP_E"; done
systemctl daemon-reload

# v2.741(INJPKG-01): install.sh 가 만든 root 소유 콘솔 도구 폴더(앱 트리 밖)와 그것을 가리키는 링크.
#   dbg10 I L3: vmware-portal-keys(v3.83.0 묶음 C ⑨ — install.sh 6-1 의 vp_link)도 지운다(예전에는 빠져 매달린 링크로 남았다 · 시험이 install.sh 의 vp_link 이름과 대조).
#   이 블록을 옛 링크 블록(앱 트리를 가리키던 v2.741 이전 판)보다 **먼저** 둔다 — 예전에는 옛 블록이 새 도구 폴더를 가리키는 링크에 '유지(이 설치본이 아님)' 를 알린 뒤
#   이 블록이 같은 링크를 지웠다.
TOOLS_DIR="$(vp_root_tools_dir "$PREFIX")"
for name in vmware-portal-otp vmware-portal-users vmware-portal-verify vmware-portal-keys; do
  link="/usr/local/bin/$name"
  if [[ -L "$link" && "$(readlink "$link")" == "$TOOLS_DIR/$name" ]]; then
    rm -f "$link" && echo "==> 콘솔 도구 링크 제거: $link"
  fi
done
if [[ -d "$TOOLS_DIR" && ! -L "$TOOLS_DIR" ]]; then rm -rf -- "$TOOLS_DIR" && echo "==> root 소유 콘솔 도구 제거: $TOOLS_DIR"
elif [[ -L "$TOOLS_DIR" ]]; then
  # install.sh 는 그 자리에 폴더만 만든다(vp_install_root_tools) — 링크는 이 설치가 둔 것이 아니라 지우지도 따라가지도 않고 알린다(반증 11회차 I L5 m18 — 예전에는 조용히 남겼다).
  echo "⚠ root 소유 콘솔 도구 자리($TOOLS_DIR)가 링크입니다(→ $(readlink -- "$TOOLS_DIR" 2>/dev/null || echo '?')) — 이 설치가 둔 것이 아니라 지우지 않았습니다. 확인한 뒤 직접 정리하세요."
fi
# dbg10 I L3: install.sh 가 mkdir -p 로 만든 빈 위 폴더(<기준>/opt 등)를 기준 폴더까지 **비었을 때만** 지운다(rmdir — 다른 설치본의 도구가 있으면 비지 않아 그대로).
VP_TOOLS_BASE="${VP_ROOT_TOOLS_BASE:-$VP_ROOT_TOOLS_BASE_DEFAULT}"
VP_D="$(dirname -- "$TOOLS_DIR")"
while [[ "$VP_D" == "$VP_TOOLS_BASE" || "$VP_D" == "$VP_TOOLS_BASE"/* ]]; do
  rmdir -- "$VP_D" 2>/dev/null || break
  [[ "$VP_D" != "$VP_TOOLS_BASE" ]] || break
  VP_D="$(dirname -- "$VP_D")"
done

# v2.689(B5): install.sh 가 만든 OTP 등록 도구 링크. **이 설치본을 가리킬 때만** 지운다 —
# 다른 prefix 로 설치한 포탈의 링크를 지우지 않게(ln -sf "$PREFIX/app/otp-enroll.sh" 와 같은 문자열 비교).
OTP_LINK="/usr/local/bin/vmware-portal-otp"
if [[ -L "$OTP_LINK" ]]; then
  if [[ "$(readlink "$OTP_LINK")" == "$PREFIX/app/otp-enroll.sh" ]]; then
    rm -f "$OTP_LINK" && echo "==> OTP 등록 도구 링크 제거: $OTP_LINK"
  else
    echo "==> OTP 등록 도구 링크 유지: $OTP_LINK → $(readlink "$OTP_LINK") (이 설치본이 아님)"
  fi
fi

# v2.723: 계정 관리 메뉴 링크도 같은 규칙(이 설치본을 가리킬 때만).
USERS_LINK="/usr/local/bin/vmware-portal-users"
if [[ -L "$USERS_LINK" ]]; then
  if [[ "$(readlink "$USERS_LINK")" == "$PREFIX/app/user-admin.sh" ]]; then
    rm -f "$USERS_LINK" && echo "==> 계정 관리 메뉴 링크 제거: $USERS_LINK"
  else
    echo "==> 계정 관리 메뉴 링크 유지: $USERS_LINK → $(readlink "$USERS_LINK") (이 설치본이 아님)"
  fi
fi

# 2026-10-09 검토 S-10: 패키지 서명 확인 도구 링크도 같은 규칙(이 설치본을 가리킬 때만).
VERIFY_LINK="/usr/local/bin/vmware-portal-verify"
if [[ -L "$VERIFY_LINK" ]]; then
  if [[ "$(readlink "$VERIFY_LINK")" == "$PREFIX/app/release-verify.sh" ]]; then
    rm -f "$VERIFY_LINK" && echo "==> 패키지 서명 확인 도구 링크 제거: $VERIFY_LINK"
  else
    echo "==> 패키지 서명 확인 도구 링크 유지: $VERIFY_LINK → $(readlink "$VERIFY_LINK") (이 설치본이 아님)"
  fi
fi

# dbg10 I L2: 설치 폴더는 **자리를 고정한 뒤 그 자리에서** 지운다(install.sh 교체 구간과 같은 구조) — 위 폴더로 들어가 설치 폴더 이름으로 vp_enter_child
#   (이름이 링크 아님 · 장치:inode · '..'), 들어간 그 폴더가 설치본인지 다시 보고(상대 경로) 안의 것을 지운 뒤, 위 폴더에서 그 이름이 아직 **같은 폴더**(장치:inode)일
#   때만 rmdir 한다. 예전에는 '확인(경로) → rm -rf 경로' 라 그 사이에 이름을 맞바꾸면 다른 폴더를 지웠다(반증 10회차 재현). GNU rm -r 은 안의 링크를 따라가지 않는다.
VP_RM_RC=0
if [[ $VP_HAVE_INSTALL -eq 1 ]]; then
  (
    cd -P -- "$(dirname -- "$PREFIX")" 2>/dev/null && vp_enter_child "${PREFIX##*/}" || exit 10
    vp_prefix_is_install . || exit 11
    VP_ID="$(stat -c '%d:%i' -- .)" || exit 11
    echo "==> 앱/런타임 제거: $PREFIX"
    find . -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + || exit 12
    cd .. || exit 13
    [[ "$(stat -c '%d:%i' -- "./${PREFIX##*/}" 2>/dev/null)" == "$VP_ID" ]] || exit 13
    rmdir -- "./${PREFIX##*/}" || exit 13
  ) || VP_RM_RC=$?
  case $VP_RM_RC in
    0) ;;
    10) echo "⚠ 설치 폴더($PREFIX)로 들어가지 못했습니다(그사이 링크 · 다른 것으로 바뀌었을 수 있다) — 지우지 않았습니다. 확인한 뒤 직접 정리하세요." >&2 ;;
    11) echo "⚠ 들어간 설치 폴더($PREFIX)가 포탈 설치본이 아닙니다(그사이 바뀌었을 수 있다) — 지우지 않았습니다. 확인한 뒤 직접 정리하세요." >&2 ;;
    12) echo "⚠ 설치 폴더($PREFIX) 안의 일부를 지우지 못했습니다(위 오류) — 확인한 뒤 직접 지우세요." >&2 ;;
    *) echo "⚠ 설치 폴더($PREFIX) 안은 지웠지만 빈 폴더를 지우지 못했습니다(그사이 이름이 바뀌었을 수 있다) — 확인한 뒤 직접 지우세요." >&2 ;;
  esac
  vp_note_sibling_backups "$PREFIX"
fi

# 설치가 /opt·/usr 밖 prefix 에 등록한 SELinux 영구 라벨 규칙 정리(best-effort).
#   반증 11회차 I L7: install.sh 와 같은 규칙 글자(vp_sel_spec — '.' 을 '\.' 로)를 지우고, 예전 판이 '.' 을 그대로 등록한 규칙도(글자가 다를 때만) 지운다.
if [[ "$PREFIX" != /opt/* && "$PREFIX" != /usr/* ]] && command -v semanage >/dev/null 2>&1; then
  VP_SEL_SPEC="$(vp_sel_spec "$PREFIX")"
  semanage fcontext -d "$VP_SEL_SPEC" 2>/dev/null || true
  if [[ "$VP_SEL_SPEC" != "${PREFIX}(/.*)?" ]]; then semanage fcontext -d "${PREFIX}(/.*)?" 2>/dev/null || true; fi
fi

if [[ "$PURGE" -eq 1 ]]; then
  echo "==> 설정 및 사용자 제거(purge)"
  vp_purge_config_dir "$CONFIG_DIR"
  # 반증 16회차 I16-1: 로컬 수집 프로세스 설정 폴더(중앙 공유 토큰 · 봉인 키)도 — 서비스 계정을 지우기 **전에**(소유 확인이 그 계정의 uid 를 본다)
  vp_purge_collector_dir "${CONFIG_DIR}-collector" "$SERVICE_USER"
  vp_purge_marked_user "$SERVICE_USER" "$VP_PORTAL_MARK"
  # v3.78 보안 서비스 계정 · 보안 기록(StateDirectory) — --purge 일 때만
  rm -rf /var/lib/vmware-portal-sec
  vp_purge_sec_user
else
  echo "==> 설정 유지: $CONFIG_DIR  (완전 삭제는 --purge)"
  if [[ -e "${CONFIG_DIR}-collector" || -L "${CONFIG_DIR}-collector" ]]; then echo "==> 로컬 수집 프로세스 설정 유지: ${CONFIG_DIR}-collector  (중앙 공유 토큰 · 봉인 키가 든다 — 완전 삭제는 --purge)"; fi
fi

# firewalld 포트 허용(install.sh 가 --add-port 한 것)은 지우지 않는다 — 다른 서비스가 같은 포트를 쓸 수 있다.
if command -v firewall-cmd >/dev/null 2>&1; then
  echo "    참고: 설치 때 연 포트는 그대로입니다. 필요하면: firewall-cmd --permanent --remove-port=<포트>/tcp && firewall-cmd --reload"
fi

if [[ $VP_HAVE_INSTALL -eq 1 && $VP_RM_RC -eq 0 ]]; then
  echo "✅ 제거 완료."
else
  echo "✅ 제거 완료(설치 폴더는 지우지 않았습니다 — 위 안내)."
fi

#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# 받는 곳(ssh-keys-inbox) 키 가져오기 래퍼(v3.82.0 묶음 C ⑨ — '엣지 OS root 키 가져오기 콘솔 도구').
#
#   sudo vmware-portal-keys list
#   sudo vmware-portal-keys import /root/.ssh/id_ed25519 --corp <vCenter id>
#
# ⚠ 이 파일은 앱 트리 안에 있어 서비스 계정이 고칠 수 있다 — `sudo <앱 경로>/ssh-key-import.sh` 처럼 root 로 직접 실행하지 말 것.
#   root 소유 래퍼(vmware-portal-keys)가 키 파일을 root 로 **한 번만** 열어(root 소유 · 0600 · 길 전체 root 전용) 표준 입력으로 넘기고,
#   이 파일은 서비스 계정 권한으로 돈다(VP_LAUNCHER=1). 키 저장소에는 쓰지 않는다 — 승인은 포탈 화면(설정 소유자 + OTP).
# ─────────────────────────────────────────────────────────────────────────────
set -uo pipefail

APP_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"   # …/app (링크로 불려도 실제 위치)
PREFIX="$(dirname "$APP_DIR")"
TOOL="$APP_DIR/server/src/sshaccess/inboxImportCli.js"

[[ -f "$TOOL" ]] || { echo "✖ 키 가져오기 도구를 찾을 수 없습니다: $TOOL (v3.82.0 이상 필요)" >&2; exit 1; }

if [[ "$(id -u)" -eq 0 && "${VP_LAUNCHER:-}" != 1 ]]; then
  ROOT_TOOL="${VP_ROOT_TOOLS_BASE:-/usr/local/libexec/vmware-portal}$PREFIX/vmware-portal-keys"
  if [[ -f "$ROOT_TOOL" && ! -L "$ROOT_TOOL" && "$(stat -c %u "$ROOT_TOOL" 2>/dev/null)" == 0 ]]; then
    exec "$ROOT_TOOL" "$@"   # 변조되지 않은 이 파일이 할 수 있는 안내 — 보안은 root 소유 래퍼가 맡는다
  fi
  echo "✖ root 소유 래퍼(vmware-portal-keys)가 없습니다 — install.sh 로 다시 설치하거나, 서비스 계정으로 실행하세요(그 계정이 읽을 수 있는 0600 키 파일만)." >&2
  exit 1
fi

if [[ -z "${CONFIG_DIR:-}" ]]; then
  for env_file in /etc/vmware-portal/portal.env "$PREFIX/portal.env"; do
    if [[ -f "$env_file" ]]; then
      val="$(sed -n 's/^[[:space:]]*CONFIG_DIR[[:space:]]*=[[:space:]]*//p' "$env_file" | tail -1 | tr -d '"'"'"'')"
      [[ -n "$val" ]] && CONFIG_DIR="$val"
      break
    fi
  done
fi
CONFIG_DIR="${CONFIG_DIR:-/etc/vmware-portal}"
[[ -d "$CONFIG_DIR" ]] || CONFIG_DIR="$APP_DIR/server/config"

NODE="$PREFIX/runtime/node/bin/node"
if [[ ! -x "$NODE" ]]; then
  NODE="$(command -v node || true)"
  [[ -n "$NODE" ]] || { echo "✖ Node 런타임을 찾을 수 없습니다(번들·시스템 모두)." >&2; exit 1; }
fi

cd "$APP_DIR/server" 2>/dev/null || true
exec env CONFIG_DIR="$CONFIG_DIR" "$NODE" "$TOOL" "$@"

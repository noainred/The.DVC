#!/usr/bin/env bash
#
# Build a fully self-contained OFFLINE installation package for Rocky Linux 9.
#
# The resulting tarball installs on an air-gapped Rocky 9 host with no internet,
# npm, or compiler. It bundles:
#   - the Node.js runtime (linux-x64)
#   - the portal app with server production dependencies vendored (node_modules)
#   - the pre-built web client (web/dist)
#   - install/uninstall scripts + a systemd unit
#
# Two ways to build:
#   ONLINE  (default): downloads the Node.js runtime and installs deps via npm.
#   OFFLINE (--offline): no network at all — reuses an already-downloaded Node
#           tarball (--node-tarball) and the repo's existing node_modules. Run
#           `npm run install:all` once on an internet machine first, then this
#           script can be re-run on an air-gapped build host.
#
# Usage:
#   packaging/offline/build-package.sh [--node-version 22.23.5] [--out DIR]
#   packaging/offline/build-package.sh --offline --node-tarball /path/node-v22.23.5-linux-x64.tar.xz
#   packaging/offline/build-package.sh ... --node-sha256 <64자리 sha256>   # 저장소에 고정되지 않은 다른 버전을 넣을 때만
#
# 런타임 무결성(보안 잔여 11-27 G4): Node 압축본은 풀기 전에 packaging/node-runtime.sha256(저장소 고정값)과 대조한다.
#   온라인 받기는 SHASUMS256.txt(같은 채널 — 전송 손상)와 저장소 고정값(다른 채널) 둘 다 맞아야 하고, --node-tarball 도 같은 고정값과 맞아야 한다.
#   고정되지 않은 버전은 nodejs.org SHASUMS256.txt 의 서명을 확인한 뒤 --node-sha256 으로 명시한다(환경 변수로는 받지 않는다 —
#   셸에 남은 값이 조용히 고정값을 건너뛰지 않게).

set -euo pipefail

NODE_VERSION="${NODE_VERSION:-22.23.5}"
# 검증 버전(server/src/util/runtimeCheck.js RUNTIME_CONTRACT.releaseVersion 과 같아야 한다 — 시험이 대조). 아래 판정·문구는 이 변수 하나만 쓴다.
VERIFIED_NODE_VERSION="22.23.5"
NODE_SHA256=""
ARCH="x64"
OUT_DIR=""
OFFLINE="${OFFLINE:-0}"
NODE_TARBALL="${NODE_TARBALL:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --node-version) NODE_VERSION="$2"; shift 2 ;;
    --node-tarball) NODE_TARBALL="$2"; shift 2 ;;
    --node-sha256) NODE_SHA256="$2"; shift 2 ;;
    --offline) OFFLINE=1; shift ;;
    --out) OUT_DIR="$2"; shift 2 ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done

# 보안 잔여 11-27 G4 — 런타임 압축본 해시 확인(풀기 전 · mktemp · 웹 빌드보다 먼저 — 실패가 싸게).
NODE_PIN_FILE="$REPO_ROOT/packaging/node-runtime.sha256"
if [[ -n "$NODE_SHA256" ]]; then
  NODE_SHA256="$(printf '%s' "$NODE_SHA256" | tr '[:upper:]' '[:lower:]')"
  [[ "$NODE_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR: --node-sha256 은 64자리 16진수 sha256 이어야 합니다." >&2; exit 1; }
fi
vp_node_pin_check() { # <압축본 경로> <기대 파일 이름(node-vX.Y.Z-linux-ARCH.tar.xz)>
  local file="$1" name="$2" actual expected n
  actual="$(sha256sum -- "$file" | cut -d' ' -f1)" || actual=""
  [[ "$actual" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR: Node 런타임 압축본의 해시를 계산하지 못했습니다($file)." >&2; return 1; }
  if [[ -n "$NODE_SHA256" ]]; then
    if [[ "$actual" == "$NODE_SHA256" ]]; then
      echo "    런타임 해시 확인: --node-sha256 명시값 일치(저장소 고정값이 아님 — 운영 배포 전 확인)"
      return 0
    fi
    echo "ERROR: Node 런타임 압축본의 해시가 --node-sha256 명시값과 다릅니다 — 변조·손상되었거나 다른 파일입니다." >&2
    return 1
  fi
  [[ -r "$NODE_PIN_FILE" ]] || { echo "ERROR: 저장소 고정값 파일(packaging/node-runtime.sha256)을 읽지 못했습니다 — 런타임 무결성을 확인할 수 없어 중단합니다." >&2; return 1; }
  # 기대 이름은 압축본 파일 이름이 아니라 NODE_VERSION 에서 만든다(이름을 믿지 않는다 — 내용 해시로 판정).
  expected="$(awk -v n="$name" '$0 !~ /^#/ && NF == 2 && $2 == n { print $1 }' "$NODE_PIN_FILE")"
  n="$(printf '%s' "$expected" | grep -c . || true)"
  if [[ "$n" != "1" ]]; then
    echo "ERROR: Node ${NODE_VERSION} 은 저장소에 고정된 해시가 없습니다(packaging/node-runtime.sha256 의 ${name}) — 검증 버전 ${VERIFIED_NODE_VERSION} 을 쓰거나," >&2
    echo "       nodejs.org SHASUMS256.txt 의 서명을 확인한 뒤 --node-sha256 <해시> 로 명시하세요. (NODE_VERSION 환경 변수가 있으면 기본값이 바뀝니다 — 공식 node 도커 이미지가 설정합니다.)" >&2
    return 1
  fi
  if [[ "$actual" != "$expected" ]]; then
    echo "ERROR: Node 런타임 압축본의 해시가 저장소 고정값(packaging/node-runtime.sha256)과 다릅니다 — 변조·손상되었거나 다른 버전입니다." >&2
    echo "       검증 버전 ${VERIFIED_NODE_VERSION} 의 node-v${VERIFIED_NODE_VERSION}-linux-${ARCH}.tar.xz 를 받으세요. 다른 버전을 꼭 넣어야 하면 nodejs.org SHASUMS256.txt 의 서명을 확인한 뒤 --node-sha256 <해시> 로 지정하세요." >&2
    return 1
  fi
  echo "    런타임 해시 확인: 저장소 고정값 일치(${name})"
}
if [[ -n "$NODE_TARBALL" ]]; then
  [[ -f "$NODE_TARBALL" ]] || { echo "node tarball not found: $NODE_TARBALL" >&2; exit 1; }
  echo "==> Node 런타임 압축본 해시 확인: $NODE_TARBALL"
  vp_node_pin_check "$NODE_TARBALL" "node-v${NODE_VERSION}-linux-${ARCH}.tar.xz" || exit 1
fi

VERSION="$(node -p "require('$REPO_ROOT/package.json').version" 2>/dev/null || echo 0.0.0)"
PKG_NAME="vmware-portal"
# Distro stamp in the artifact name; el9 packages are RHEL9-compatible (Rocky /
# CentOS Stream / Alma / RHEL 9). Override with STAMP env, e.g. STAMP=cent9-x64.
STAMP="${STAMP:-el9-${ARCH}}"
BUILD_DIR="$(mktemp -d)"
STAGE="$BUILD_DIR/${PKG_NAME}-offline-${VERSION}-${STAMP}"
OUT_DIR="${OUT_DIR:-$REPO_ROOT/dist-offline}"
NODE_PKG="node-v${NODE_VERSION}-linux-${ARCH}"
NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_PKG}.tar.xz"
NODE_SHA_URL="https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"

echo "==> Building offline package for ${PKG_NAME} v${VERSION} (Rocky Linux 9, ${ARCH})"
[[ "$OFFLINE" == "1" ]] && echo "    mode: OFFLINE (no network)" || echo "    mode: online (bundled Node v${NODE_VERSION})"
mkdir -p "$STAGE" "$OUT_DIR"
trap 'rm -rf "$BUILD_DIR"' EXIT

# 1) Obtain the Node.js runtime --------------------------------------------
mkdir -p "$STAGE/runtime"
if [[ -n "$NODE_TARBALL" ]]; then
  echo "==> Using local Node.js tarball: $NODE_TARBALL"   # 해시는 위(인자 파싱 직후 — 보안 잔여 11-27 G4)에서 이미 확인했다
  tar -xf "$NODE_TARBALL" -C "$STAGE/runtime"
elif [[ "$OFFLINE" == "1" ]]; then
  echo "ERROR: --offline 모드에서는 --node-tarball 로 미리 받은 Node 압축본을 지정해야 합니다." >&2
  echo "       https://nodejs.org/dist/v${NODE_VERSION}/${NODE_PKG}.tar.xz 를 미리 받아 복사하세요." >&2
  exit 1
else
  echo "==> Downloading Node.js runtime"
  curl -fsSL "$NODE_URL" -o "$BUILD_DIR/${NODE_PKG}.tar.xz"
  # v2.480(3차 감사): SHASUMS 다운로드 실패 시 검증을 조용히 건너뛰던 것(set -e 는 if 조건에 미적용) → 실패는 빌드 중단
  curl -fsSL "$NODE_SHA_URL" -o "$BUILD_DIR/SHASUMS256.txt" || { echo "ERROR: SHASUMS256.txt 다운로드 실패 — Node 런타임 무결성을 검증할 수 없어 빌드를 중단합니다" >&2; exit 1; }
  ( cd "$BUILD_DIR" && grep " ${NODE_PKG}.tar.xz\$" SHASUMS256.txt | sha256sum -c - )
  echo "    checksum OK"
  # 보안 잔여 11-27 G4: SHASUMS256.txt 는 압축본과 같은 채널이다 — 저장소 고정값과도 맞아야 푼다.
  vp_node_pin_check "$BUILD_DIR/${NODE_PKG}.tar.xz" "${NODE_PKG}.tar.xz" || exit 1
  tar -xJf "$BUILD_DIR/${NODE_PKG}.tar.xz" -C "$STAGE/runtime"
fi
# Normalize the extracted runtime directory to runtime/node
EXTRACTED="$(find "$STAGE/runtime" -maxdepth 1 -type d -name 'node-v*' | head -1)"
[[ -n "$EXTRACTED" ]] || { echo "Node runtime extraction failed" >&2; exit 1; }
mv "$EXTRACTED" "$STAGE/runtime/node"

NODE_BIN="$STAGE/runtime/node/bin/node"
NPM_CLI="$STAGE/runtime/node/lib/node_modules/npm/bin/npm-cli.js"
# 검토 I-06: 런타임 계약은 Node 22.x(검증 버전 = VERIFIED_NODE_VERSION — server/src/util/runtimeCheck.js RUNTIME_CONTRACT). 다른 major 를 넣으면
# 장비 통신(전역 fetch + undici Agent)이 실패할 수 있다 — 패키지는 만들되 크게 경고한다(포탈도 기동 때 같은 점검을 한다).
BUNDLED_NODE_VER="$("$NODE_BIN" -v 2>/dev/null || echo unknown)"
if [[ "$BUNDLED_NODE_VER" != v22.* ]]; then
  echo "⚠⚠ 번들 Node 런타임이 ${BUNDLED_NODE_VER} 입니다 — 지원 범위는 Node 22.x(검증 ${VERIFIED_NODE_VERSION})입니다. 장비 통신이 실패할 수 있습니다(docs/INSTALL.md 부록 A.0)." >&2
elif [[ "$BUNDLED_NODE_VER" != "v${VERIFIED_NODE_VERSION}" ]]; then
  echo "ⓘ 번들 Node 런타임 ${BUNDLED_NODE_VER} — 계약(22.x) 안이지만 검증 버전(${VERIFIED_NODE_VERSION})과 다릅니다."
fi
run_npm() { "$NODE_BIN" "$NPM_CLI" "$@"; }

# 2) Build the web client (prebuilt static assets — no build on target) ------
echo "==> Building web client"
if [[ "$OFFLINE" == "1" ]]; then
  [[ -d "$REPO_ROOT/web/node_modules" ]] || {
    echo "ERROR: offline 빌드에는 web/node_modules 가 필요합니다. 먼저 온라인에서 'npm run install:all' 실행." >&2; exit 1; }
else
  run_npm --prefix "$REPO_ROOT/web" ci --no-audit --no-fund
fi
run_npm --prefix "$REPO_ROOT/web" run build   # vite (local) — no network needed

# 3) Stage the app + server production dependencies --------------------------
echo "==> Staging app + server dependencies"
APP="$STAGE/app"
mkdir -p "$APP/server" "$APP/web"
cp -r "$REPO_ROOT/server/src" "$APP/server/src"
cp -r "$REPO_ROOT/server/config" "$APP/server/config"
# 보안(L-9, 2026-09-12): 빌드 호스트의 '런타임' config(개발 중 생성된 DB·시크릿·수집 설정)가
# 패키지에 섞여 나가지 않게, 스테이징 복사본에서 예제(*.example.json)를 제외한 config 산출물을 지운다.
# 실 설정은 설치 시 CONFIG_DIR(/etc/vmware-portal)에서 읽으므로 패키지에는 예제만 있으면 된다.
# v2.741(감사 INJPKG-05): 거부 목록이 아니라 **허용 목록**이다 — 예제(*.example.json)만 남기고 나머지(점 파일·하위 폴더·
#   원자 쓰기 임시 파일 .*.tmp-*·*.bak·*.conf·rma-*.env·이름 없는 새 확장자)는 전부 지운다. 거부 목록은 나열하지 않은 확장자를
#   그대로 실었다. 저장소에 추적되는 server/config 파일은 *.example.json 뿐이다(test/audit2741l.test.js 가 git ls-files 로 고정).
#   두 빌드(offline·Windows)의 식은 같아야 한다(test/audit2597.test.js 가 대조).
find "$APP/server/config" -mindepth 1 -maxdepth 1 \
  ! -name '*.example.json' -exec rm -rf {} + 2>/dev/null || true
# v2.597(감사 DEPS2597-01): Windows 빌드(v2.591 P2)와 같은 식 — initial-admin-password.txt·*.corrupt.*·backups/ 등
#   하위 폴더가 남지 않게. 두 빌드의 find 식은 같아야 한다(test/audit2597.test.js 가 대조).
cp "$REPO_ROOT/server/package.json" "$REPO_ROOT/server/package-lock.json" "$APP/server/"
cp "$REPO_ROOT/package.json" "$APP/"
# OTP 콘솔 등록 래퍼(v2.591 P5): install.sh 가 이 파일이 있을 때만 /usr/local/bin/vmware-portal-otp 를 건다.
# 예전 스테이징은 이것을 복사하지 않아 문서(INSTALL.md·README)가 안내하는 잠금 복구 도구가 설치본에 없었다.
cp "$REPO_ROOT/otp-enroll.sh" "$APP/otp-enroll.sh" && chmod 0755 "$APP/otp-enroll.sh"
# 계정 관리 콘솔 메뉴 래퍼(v2.723): install.sh 가 이 파일이 있을 때만 /usr/local/bin/vmware-portal-users 를 건다.
cp "$REPO_ROOT/user-admin.sh" "$APP/user-admin.sh" && chmod 0755 "$APP/user-admin.sh"
# 받는 곳 키 가져오기 래퍼(v3.83.0 묶음 C ⑨): install.sh 가 이 파일이 있을 때만 /usr/local/bin/vmware-portal-keys 를 건다(root 소유 사본 경유).
cp "$REPO_ROOT/ssh-key-import.sh" "$APP/ssh-key-import.sh" && chmod 0755 "$APP/ssh-key-import.sh"
# 릴리스 서명 확인 래퍼(v2.730 검토 S-10): 설치본이 다음 패키지를 확인하는 신뢰 기준이 된다(install.sh 가 vmware-portal-verify 를 건다).
#   ⚠ 서명 **개인키**·서명 스크립트(scripts/)는 패키지에 넣지 않는다 — 공개키 목록(server/src/upgrade/release-signing-keys.json)만 들어간다.
cp "$SCRIPT_DIR/release-verify.sh" "$APP/release-verify.sh" && chmod 0755 "$APP/release-verify.sh"
# 서버 집중 모니터링 실서버 확인 도구(v3.83.0 묶음 C ①②③ — 읽기 전용 · 대상 RHEL 서버에 올려 돌린다 · 설치본은 이 파일을 실행하지 않는다)
mkdir -p "$APP/tools" && cp "$REPO_ROOT/packaging/tools/focusmon-rhel-check.sh" "$APP/tools/focusmon-rhel-check.sh" && chmod 0755 "$APP/tools/focusmon-rhel-check.sh"
cp -r "$REPO_ROOT/web/dist" "$APP/web/dist"
# 서비스 바로가기 허브(별도 페이지·별도 프로세스, Python 표준 라이브러리 전용).
# 포탈 본체와 무관하게 동작하므로 소스만 담고 기동은 운영자가 systemd 로 켠다.
if [[ -d "$REPO_ROOT/pyportal" ]]; then
  mkdir -p "$APP/pyportal"
  tar -C "$REPO_ROOT/pyportal" --exclude='data' --exclude='__pycache__' -cf - . \
    | tar -C "$APP/pyportal" -xf -
fi
# UAG 모니터(별도 실행 프로그램, Node 내장 모듈 전용) — 소스만 동봉, 기동은 운영자 선택.
# 실행: <PREFIX>/runtime/node/bin/node <PREFIX>/app/uagmon/server.js (uagmon/README.md 참고)
if [[ -d "$REPO_ROOT/uagmon" ]]; then
  mkdir -p "$APP/uagmon"
  tar -C "$REPO_ROOT/uagmon" --exclude='data' -cf - . | tar -C "$APP/uagmon" -xf -
fi
[[ -f "$REPO_ROOT/README.md" ]] && cp "$REPO_ROOT/README.md" "$APP/"

if [[ "$OFFLINE" == "1" ]]; then
  # The server has no devDependencies, so the existing tree is production-only.
  [[ -d "$REPO_ROOT/server/node_modules" ]] || {
    echo "ERROR: offline 빌드에는 server/node_modules 가 필요합니다. 먼저 'npm run install:all' 실행." >&2; exit 1; }
  cp -a "$REPO_ROOT/server/node_modules" "$APP/server/node_modules"
else
  run_npm --prefix "$APP/server" ci --omit=dev --no-audit --no-fund
fi

# 4) Installer assets --------------------------------------------------------
echo "==> Adding installer + systemd unit"
cp "$SCRIPT_DIR/install.sh" "$SCRIPT_DIR/uninstall.sh" "$STAGE/"
cp "$SCRIPT_DIR/release-verify-lib.sh" "$STAGE/"   # v2.730(S-10): install.sh 가 source 하는 패키지 서명 확인
cp "$SCRIPT_DIR/vmware-portal.service" "$STAGE/"
cp "$SCRIPT_DIR/vmware-portal-rma@.service" "$STAGE/"
cp "$SCRIPT_DIR/vmware-portal-firewall-cmd" "$STAGE/"   # 보안 잔여 11-27 M-5: install.sh 가 root 소유로 두는 firewall-cmd 인자 검사 래퍼
cp "$SCRIPT_DIR/vmware-portal-sec.service" "$STAGE/"   # v3.78 OS 보안 점검의 보안 서비스(격리 단위 — install.sh 6-00)
cp "$SCRIPT_DIR/vmware-portal-collector.service" "$SCRIPT_DIR/local-collector.sh" "$STAGE/"   # 2026-12-16 로컬 수집 프로세스(설계 cpu-stability R3-B)
cp "$SCRIPT_DIR/portal.env.example" "$STAGE/"
cp "$SCRIPT_DIR/OFFLINE-INSTALL.md" "$STAGE/README.md"
chmod +x "$STAGE/install.sh" "$STAGE/uninstall.sh" "$STAGE/local-collector.sh"
chmod 0755 "$STAGE/vmware-portal-firewall-cmd"
echo "${VERSION}" > "$STAGE/VERSION"

# 5) Pack the full installer package -----------------------------------------
TARBALL="$OUT_DIR/${PKG_NAME}-offline-${VERSION}-${STAMP}.tar.gz"
echo "==> Packing installer package ${TARBALL}"
# v2.742(감사 INJPKG-04): 항목 소유자를 root(0)로 고정한다 — 빌드 runner 의 uid(CI 1001)가 그대로 들어가면 root 로 풀 때(GNU tar 는
#   root 면 소유자를 되살린다) install.sh·app/·runtime/ 이 그 uid 소유가 된다(호스트에 같은 uid 계정이 있으면 설치 전에 고칠 수 있다).
tar --owner=0 --group=0 --numeric-owner -czf "$TARBALL" -C "$BUILD_DIR" "$(basename "$STAGE")"
( cd "$OUT_DIR" && sha256sum "$(basename "$TARBALL")" > "$(basename "$TARBALL").sha256" )

# 6) Pack the auto-upgrade bundle ---------------------------------------------
# Members live under "vmware-portal/" so the in-app upgrader (watch folder /
# admin UI) can swap the app dir. The Node runtime is NOT included — only the
# app (server + node_modules + web/dist + package.json) is replaced on upgrade.
BUNDLE="$OUT_DIR/${PKG_NAME}-${VERSION}.tar.gz"
echo "==> Packing upgrade bundle ${BUNDLE}"
cp -a "$APP" "$BUILD_DIR/${PKG_NAME}"
tar --owner=0 --group=0 --numeric-owner -czf "$BUNDLE" -C "$BUILD_DIR" "${PKG_NAME}"
( cd "$OUT_DIR" && sha256sum "$(basename "$BUNDLE")" > "$(basename "$BUNDLE").sha256" )

echo ""
echo "✅ Build complete:"
echo "    설치 패키지 : $TARBALL  ($(du -h "$TARBALL" | cut -f1))"
echo "                  → 최초 설치/수동 재설치: 풀고 sudo ./install.sh"
echo "    업그레이드 번들: $BUNDLE  ($(du -h "$BUNDLE" | cut -f1))"
echo "                  → 자동/수동 업그레이드: 감시 폴더에 넣거나 관리자 UI로 적용"
echo "    ⚠ v2.730: 설치·업그레이드에는 서명 manifest(vmware-portal-${VERSION}.manifest.json)가 함께 필요합니다 —"
echo "      CI 는 scripts/release-sign.mjs 로 만듭니다(로컬 빌드는 서명되지 않습니다 · docs/RELEASE-SIGNING.md)."

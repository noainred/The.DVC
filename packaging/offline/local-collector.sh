#!/usr/bin/env bash
# local-collector.sh — 로컬 수집 프로세스 켜기/끄기/상태(설계 docs/design/cpu-stability R3-B, 2026-12-16)
#
# 중앙 포탈과 같은 서버에 vCenter 수집 전용 두 번째 프로세스를 띄운다(기존 위임 수집 — EDGE_MODE=all — 을 루프백으로 쓴다).
# ⚠ **중앙 서버 전용**(v3.91.1): 법인 엣지(portal.env 에 CENTRAL_URL 이 있는 서버)에서는 enable 이 거절된다 — 엣지에서 넘긴 vCenter 는
#   중앙으로 가는 전송에서 빠지고, 이 스크립트가 넣는 CENTRAL_TOKEN 이 엣지의 보내는 토큰(EDGE_TOKEN)을 가릴 수 있다. status · disable 은 엣지에서도 된다.
#   sudo ./local-collector.sh enable  [--config-dir /etc/vmware-portal] [--prefix /opt/vmware-portal] [--user vmportal] [--port 4100] [--token <개별 토큰>]
#   sudo ./local-collector.sh status
#   sudo ./local-collector.sh disable [--force]
# 켠 뒤: 중앙 화면 '설정 › 서버 성능 측정 › CPU › 로컬 수집 프로세스' 에서 넘길 vCenter 를 고른다(그 전에는 아무것도 수집하지 않는다).
# 끄기 전에: 같은 화면에서 넘긴 vCenter 를 모두 되돌린다(아니면 그 vCenter 는 수집이 멈춘 채 '오래됨' 으로 보인다 — --force 로만 무시).
set -euo pipefail

CONFIG_DIR="/etc/vmware-portal"
PREFIX="/opt/vmware-portal"
SERVICE_USER="vmportal"
PORT="4100"
TOKEN=""
FORCE=0
UNIT="vmware-portal-collector"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cmd="${1:-}"; shift || true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --config-dir) CONFIG_DIR="${2%/}"; shift 2 ;;
    --prefix) PREFIX="${2%/}"; shift 2 ;;
    --user) SERVICE_USER="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    *) echo "알 수 없는 인자: $1" >&2; exit 2 ;;
  esac
done

die() { echo "✗ $*" >&2; exit 1; }
[[ "$cmd" =~ ^(enable|disable|status)$ ]] || die "사용법: sudo $0 enable|status|disable [옵션] — 파일 머리말 참고"
[[ $EUID -eq 0 ]] || die "root 로 실행하세요(sudo)"
# 경로 · 값 형식(아래 sed 치환과 파일 경로에 그대로 들어간다 — 구분자 · 공백 · 줄바꿈을 막는다)
[[ "$CONFIG_DIR" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "--config-dir 형식이 아닙니다: $CONFIG_DIR"
[[ "$PREFIX" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "--prefix 형식이 아닙니다: $PREFIX"
[[ "$SERVICE_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "--user 형식이 아닙니다: $SERVICE_USER"
[[ "$PORT" =~ ^[0-9]{4,5}$ ]] && (( PORT >= 1024 && PORT <= 65535 )) || die "--port 는 1024~65535 입니다: $PORT"
[[ -z "$TOKEN" || "$TOKEN" =~ ^[A-Za-z0-9._~+/=-]{16,512}$ ]] || die "--token 형식이 아닙니다(16자 이상 · 공백 없음)"

COL_DIR="${CONFIG_DIR}-collector"
CENV="$CONFIG_DIR/portal.env"
UNIT_FILE="/etc/systemd/system/${UNIT}.service"

# portal.env 에서 KEY 값 읽기(따옴표 제거 · 마지막 줄 우선 — systemd EnvironmentFile 과 같은 해석)
# ⚠ 키 줄이 없으면 **빈 값을 돌려주고 성공**해야 한다(v3.91.1) — grep 은 못 찾으면 1 이고, set -euo pipefail 아래 `X="$(envget …)"` 대입이 그 1 로
#   스크립트를 메시지 없이 끝냈다(v3.91.0: portal.env 에 PORT · CENTRAL_TOKEN · SECRETS_KEY · WAN_TLS_CA_FILE 줄이 모두 있지 않으면 enable 이 조용히 exit 1).
#   등호 앞뒤 공백도 받는다(`KEY = 값`) — systemd 가 그 꼴을 받아들이는지는 여기서 확인하지 못했지만, 받아들인다면 엣지(CENTRAL_URL)를 중앙으로 보게 된다. 넓게 읽는 쪽이 안전하다.
envget() { [[ -f "$2" ]] || return 0; { grep -E "^[[:space:]]*$1[[:space:]]*=" "$2" || true; } | tail -1 | sed -E "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//; s/^[\"']//; s/[\"'][[:space:]]*$//" ; }

# v3.91.1: 법인 엣지 안내 — v3.91.0 스크립트를 엣지에서 이미 돌린 서버가 되돌릴 길을 알 수 있게(status · disable 이 부른다).
is_edge() { [[ -n "$(envget CENTRAL_URL "$CENV")" ]]; }
edge_note() {
  is_edge || return 0
  echo "⚠ 이 서버는 법인 엣지입니다(portal.env 에 CENTRAL_URL) — 로컬 수집 프로세스는 중앙 서버 전용입니다."
  echo "  넘긴 vCenter 가 있으면 중앙 화면에서 오래됨으로 보입니다: 이 엣지 화면(설정 › 서버 성능 측정 › CPU › 로컬 수집 프로세스)에서 모두 되돌린 뒤 disable 하세요."
  if grep -q 'local-collector.sh: 로컬 수집 프로세스 push 인증' "$CENV" 2>/dev/null; then
    echo "⚠ 이 스크립트가 예전에 portal.env 에 넣은 CENTRAL_TOKEN 이 남아 있습니다('local-collector.sh: 로컬 수집 프로세스 push 인증' 주석 줄과 그 아랫줄)."
    echo "  AGENT_CENTRAL_TOKEN 이 없는 엣지에서는 이 값이 중앙으로 보내는 토큰(EDGE_TOKEN)을 가립니다 — disable 뒤 그 두 줄을 지우고 'systemctl restart vmware-portal' 하세요."
  fi
}

status() {
  echo "== 유닛"; systemctl is-enabled "$UNIT" 2>/dev/null || true; systemctl is-active "$UNIT" 2>/dev/null || true
  local p; p="$(envget PORT "$COL_DIR/portal.env")"; p="${p:-$PORT}"
  # v3.91.1(반증 2회차): /api/health 는 로그인 뒤 경로라 살아 있어도 401 이었다 — 로그인 화면이 쓰는 인증 전 경로로 본다.
  #   판정은 중앙 화면(assign.js probeLocalCollector)과 같다(반증 3회차): 200 이고 포탈의 응답 모양("authEnabled")일 때만 응답함 — 그 포트의 다른 프로그램이 준 200 을 응답으로 치지 않는다.
  #   응답을 파이프로 자르지 않는다 — curl 실패(7 · 28)나 SIGPIPE(141)가 pipefail 로 스크립트를 끝내, 아래 '넘긴 vCenter' 와 엣지 안내가 안 나오던 자리다.
  echo "== 응답(127.0.0.1:$p)"
  if command -v curl >/dev/null; then
    local out code; out="$(curl -s -m 3 -w '\n%{http_code}' "http://127.0.0.1:$p/api/auth/config" 2>/dev/null || true)"; code="${out##*$'\n'}"
    if [[ "$code" == 200 && "$out" == *'"authEnabled":'* ]]; then echo "응답함"
    elif [[ "$code" == 200 ]]; then echo "응답 없음(포탈의 응답이 아닙니다)"
    else echo "응답 없음(HTTP ${code:-000})"; fi
  else echo "(curl 없음)"; fi
  echo "== 넘긴 vCenter"
  if [[ -f "$COL_DIR/vcenters.json" ]]; then grep -o '"id": *"[^"]*"' "$COL_DIR/vcenters.json" | sed 's/"id": *//' || true; else echo "(없음)"; fi
  edge_note
}

if [[ "$cmd" == status ]]; then status; exit 0; fi

if [[ "$cmd" == disable ]]; then
  n=0; [[ -f "$COL_DIR/vcenters.json" ]] && n="$(grep -c '"id"' "$COL_DIR/vcenters.json" || true)"
  if [[ "$n" -gt 0 && $FORCE -ne 1 ]]; then
    edge_note
    die "넘긴 vCenter 가 ${n}개 있습니다 — 먼저 이 서버의 포탈 화면(설정 › 서버 성능 측정 › CPU › 로컬 수집 프로세스)에서 모두 되돌리세요. 그래도 끄려면 --force(그 vCenter 는 중앙에서 다시 직접 수집으로 바꿀 때까지 멈춥니다)."
  fi
  systemctl disable --now "$UNIT" 2>/dev/null || true
  echo "✓ $UNIT 를 껐습니다. 설정 디렉터리 $COL_DIR 는 지우지 않았습니다(다시 켤 때 그대로 씁니다 — 중앙 공유 토큰 · 봉인 키가 든다: 지우려면 직접 rm -rf · 포탈을 지울 때는 uninstall.sh --purge 가 함께 지운다)."
  edge_note
  exit 0
fi

# ── enable ──────────────────────────────────────────────────────────────
[[ -f "$CENV" ]] || die "$CENV 가 없습니다 — 중앙 포탈을 먼저 설치하세요(install.sh)"
# v3.91.1: 법인 엣지에서는 켜지 않는다 — 아무것도 만들거나 바꾸기 전에(아래의 CENTRAL_TOKEN 생성 · 포탈 재시작보다 먼저) 거절한다.
is_edge && die "이 서버는 법인 엣지입니다(portal.env 에 CENTRAL_URL) — 로컬 수집 프로세스는 중앙 서버 전용입니다. 엣지에서 넘긴 vCenter 는 중앙으로 가는 전송에서 빠집니다."
[[ -x "$PREFIX/runtime/node/bin/node" && -f "$PREFIX/app/server/src/index.js" ]] || die "$PREFIX 에 포탈이 설치돼 있지 않습니다(--prefix 확인)"
[[ -f "$SCRIPT_DIR/${UNIT}.service" ]] || die "유닛 템플릿 ${UNIT}.service 가 이 스크립트 옆에 없습니다(설치 패키지 폴더에서 실행하세요)"
id "$SERVICE_USER" >/dev/null 2>&1 || die "서비스 계정 $SERVICE_USER 가 없습니다(--user 확인)"
grep -q -- "-${CONFIG_DIR}-collector" /etc/systemd/system/vmware-portal.service 2>/dev/null \
  || die "중앙 유닛(/etc/systemd/system/vmware-portal.service)이 이 기능 이전 판입니다 — 이 버전의 install.sh 로 먼저 업그레이드하세요(중앙이 $COL_DIR 에 쓸 수 있어야 합니다)."

CPORT="$(envget PORT "$CENV")"; CPORT="${CPORT:-4000}"
[[ "$CPORT" != "$PORT" ]] || die "중앙 포트($CPORT)와 같은 포트는 쓸 수 없습니다 — --port 로 다른 값"
if [[ -n "$(envget TLS_CERT_FILE "$CENV")" && "$(envget TLS_HTTP_ALSO "$CENV")" != "true" ]]; then
  die "중앙이 TLS 로만 열려 있습니다 — 루프백 평문 push 를 받으려면 중앙 portal.env 에 TLS_HTTP_ALSO=true 를 두세요(평문 포트는 방화벽으로 밖을 막으면 됩니다)."
fi
if [[ "$(envget CENTRAL_REQUIRE_AGENT_TOKEN "$CENV")" == "true" && -z "$TOKEN" ]]; then
  die "중앙이 개별 토큰만 받습니다(CENTRAL_REQUIRE_AGENT_TOKEN=true) — 중앙 화면에서 'local-collector' 개별 토큰을 발급해 --token 으로 주세요."
fi
RESTART_CENTRAL=0
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(envget CENTRAL_TOKEN "$CENV")"
  if [[ -z "$TOKEN" ]]; then
    TOKEN="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    printf '\n# 2026-12-16 local-collector.sh: 로컬 수집 프로세스 push 인증(중앙 ↔ 엣지 공유 토큰)\nCENTRAL_TOKEN=%s\n' "$TOKEN" >> "$CENV"
    RESTART_CENTRAL=1
    echo "• 중앙 portal.env 에 CENTRAL_TOKEN 이 없어 새로 만들었습니다(중앙을 재시작합니다)."
  fi
fi

install -d -m 0750 -o "$SERVICE_USER" -g "$SERVICE_USER" "$COL_DIR"
TMP="$(mktemp)"
{
  echo "# 로컬 수집 프로세스(local-collector.sh 가 만듦 — 2026-12-16 설계 cpu-stability R3-B). 이 표지를 지우면 중앙이 이 디렉터리에 쓰지 않습니다."
  echo "LOCAL_COLLECTOR=1"
  echo "EDGE_MODE=all"
  echo "AGENT_NAME=local-collector"
  echo "PORT=$PORT"
  echo "CENTRAL_URL=http://127.0.0.1:$CPORT"
  echo "EDGE_TOKEN=$TOKEN"
  echo "DATA_SOURCE=live"
  sk="$(envget SECRETS_KEY "$CENV")"; [[ -n "$sk" ]] && echo "SECRETS_KEY=$sk"
  # 중앙의 로그 · TLS 신뢰 설정 중 수집에 필요한 것만 옮긴다(사설 CA 로 서명된 vCenter 인증서).
  ca="$(envget WAN_TLS_CA_FILE "$CENV")"; [[ -n "$ca" ]] && echo "WAN_TLS_CA_FILE=$ca"
  true
} > "$TMP"
install -m 0640 -o root -g "$SERVICE_USER" "$TMP" "$COL_DIR/portal.env"
rm -f "$TMP"

# 단위 파일은 임시 파일에 채워 비어 있지 않을 때만 rename 으로 놓는다 · 그 자리가 링크(mask 등)면 손대지 않는다(install.sh vp_unit_render 와 같은 규칙).
[[ -L "$UNIT_FILE" ]] && die "$UNIT_FILE 가 링크입니다(mask · link) — 관리자가 건 것이라 바꾸지 않습니다. 확인 후 지우고 다시 실행하세요."
UT="$(mktemp -- "/etc/systemd/system/.${UNIT}.service.vp-tmp.XXXXXX")"
if sed -e "s|@PREFIX@|$PREFIX|g" -e "s|@USER@|$SERVICE_USER|g" -e "s|@CONFIG_DIR@|$CONFIG_DIR|g" -- "$SCRIPT_DIR/${UNIT}.service" > "$UT" \
   && [[ -s "$UT" ]] && chmod 0644 -- "$UT" && mv -f -T -- "$UT" "$UNIT_FILE"; then :; else rm -f -- "$UT"; die "단위 파일을 쓰지 못했습니다($UNIT_FILE)"; fi
systemctl daemon-reload
[[ $RESTART_CENTRAL -eq 1 ]] && systemctl restart vmware-portal
systemctl enable "$UNIT" >/dev/null 2>&1 || true
systemctl restart "$UNIT"
sleep 3
systemctl is-active --quiet "$UNIT" || die "$UNIT 가 뜨지 않았습니다 — journalctl -u $UNIT -n 50 을 확인하세요"
echo "✓ 로컬 수집 프로세스가 켜졌습니다 — 127.0.0.1:$PORT · 설정 $COL_DIR · 중앙 http://127.0.0.1:$CPORT"
echo "  다음: 중앙 화면 '설정 › 서버 성능 측정 › CPU › 로컬 수집 프로세스' 에서 넘길 vCenter 를 고르세요(고르기 전에는 아무것도 수집하지 않습니다)."

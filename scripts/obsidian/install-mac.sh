#!/usr/bin/env bash
# scripts/obsidian/install-mac.sh — 맥북에 '하루 한 번 옵시디언 노트 갱신' 을 등록한다(launchd · 관리자 권한 없이 이 계정에만).
#
# 사용: bash install-mac.sh --out <볼트 안의 폴더> [--at 08:40] [--wip <작업 폴더>]… [--chats] [--node <node 실행 파일>]
#       bash install-mac.sh --update        도구만 이 폴더의 것으로 새로 복사한다(설정 · 예약은 그대로)
#       bash install-mac.sh --notion <데이터 소스 id>    노트를 노션에도 올린다(노션 연결 키를 물어 키체인에 넣고, 바로 한 번 돌린다)
#       bash install-mac.sh --notion-off    노션에 올리기만 그만둔다(노션의 페이지는 그대로 · 키체인의 키는 지운다)
#       bash install-mac.sh --remove        예약만 뗀다(노트와 받아 둔 자료는 그대로)
#  --wip    그 폴더에만 있는 변경(커밋 · 푸시하지 않은 것)도 노트로 남긴다
#  --chats  이 컴퓨터의 Claude Code 대화 기록(~/.claude/projects)도 노트로 남긴다
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL='com.noainred.the-dvc-notes'; BASE="$HOME/Library/Application Support/the-dvc-notes"; PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"; JOB="gui/$(id -u)/$LABEL"
OUT=''; AT='08:40'; NODE="$(command -v node || true)"; CHATS=''; WIP=(); KEY=(-a "$(id -un)" -s the-dvc-notion)
NOTION=''; [ ! -f "$BASE/config.env" ] || NOTION="$(sed -n 's/^NOTION=//p' "$BASE/config.env" | tail -1)"   # 다시 설치해도 노션 설정은 남긴다
fail() { echo "$1"; exit 2; }
need() { [ -n "${2:-}" ] || fail "$1 뒤에 값을 주세요"; }
# 매일 도는 자리는 이 터미널의 폴더가 아니다 — 상대 경로나 따옴표 안의 ~ 는 엉뚱한 곳이 된다.
full() { case "$2" in /*) ;; *) fail "$1 은 / 로 시작하는 전체 경로로 주세요: $2";; esac; }
# 도구는 복사해서 쓴다 — 저장소의 main 이 바뀌어도 이 컴퓨터에서 도는 코드는 저절로 바뀌지 않는다.
copy_tools() {
  rm -rf "$BASE/tools.new"; mkdir -p "$BASE/tools.new/scripts/obsidian" "$BASE/tools.new/server/src/util"
  cp "$HERE"/*.mjs "$HERE"/*.sh "$BASE/tools.new/scripts/obsidian/"; cp "$HERE/../../server/src/util/isMainModule.js" "$BASE/tools.new/server/src/util/"
  printf '{"type":"module"}\n' > "$BASE/tools.new/package.json"
  rm -rf "$BASE/tools"; mv "$BASE/tools.new" "$BASE/tools"; cp "$HERE/run.sh" "$BASE/run.sh.new"; mv "$BASE/run.sh.new" "$BASE/run.sh"
}
set_notion() { { sed '/^NOTION=/d' "$BASE/config.env"; printf 'NOTION=%s\n' "$1"; } > "$BASE/config.env.new"; mv "$BASE/config.env.new" "$BASE/config.env"; }
while [ $# -gt 0 ]; do case "$1" in
  --out) need "$@"; OUT="$2"; shift 2;; --at) need "$@"; AT="$2"; shift 2;; --node) need "$@"; NODE="$2"; shift 2;; --wip) need "$@"; full --wip "$2"; WIP+=("$2"); shift 2;; --chats) CHATS="$HOME/.claude/projects"; shift;;
  --remove) launchctl bootout "$JOB" 2>/dev/null || true; rm -f "$PLIST"; echo "예약을 뗐습니다. 노트와 $BASE 는 그대로 있습니다."; exit 0;;
  --update) [ -f "$BASE/config.env" ] || fail '설치한 적이 없습니다. --out 을 주고 먼저 설치하세요'; copy_tools; echo '도구를 새로 복사했습니다. 다음 갱신부터 씁니다.'; exit 0;;
  --notion) need "$@"; [[ "$2" =~ ^[0-9a-fA-F-]{32,36}$ ]] || fail '--notion 에는 노션 데이터 소스의 id 를 주세요'
    [ -f "$BASE/config.env" ] || fail '설치한 적이 없습니다. --out 을 주고 먼저 설치하세요'; copy_tools
    # 키는 이 창에서 보이지 않게 두 번 묻는다. 이미 넣었으면 그 키를 쓴다(바꾸려면 --notion-off 뒤에 다시).
    if security find-generic-password "${KEY[@]}" >/dev/null 2>&1; then echo '키체인에 있는 노션 연결 키를 씁니다.'
    else echo '노션 연결 키를 붙여 넣고 Enter 를 누르세요. 같은 키를 한 번 더 넣습니다(화면에는 보이지 않습니다).'; security add-generic-password "${KEY[@]}" -w || fail '키를 넣지 못했습니다. 다시 실행하세요'; fi
    set_notion "$2"; launchctl kickstart "$JOB" || fail '켰지만 지금 돌리지는 못했습니다. 매일 갱신 때 올립니다'
    echo '노션에 올리기를 켜고 갱신을 시작했습니다. 처음에는 두 시간쯤 걸립니다. 그동안 뚜껑을 닫지 마세요(닫으면 다음 갱신이 이어서 합니다).'; echo "기록: $BASE/update.log"; exit 0;;
  --notion-off) [ ! -f "$BASE/config.env" ] || set_notion ''; security delete-generic-password "${KEY[@]}" >/dev/null 2>&1 || true; echo '노션에 올리기를 껐습니다. 노션에 있는 페이지는 그대로 있습니다.'; exit 0;;
  *) fail "모르는 옵션입니다: $1";; esac; done
[ -n "$OUT" ] || fail '--out 에 볼트 안의 폴더를 주세요'
full --out "$OUT"; [ -d "$(dirname "$OUT")" ] || fail "볼트 폴더가 없습니다: $(dirname "$OUT")"
[[ "$AT" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || fail '--at 은 08:40 꼴로 주세요'
[ -x "$NODE" ] || fail 'node 를 찾지 못했습니다(--node 로 알려 주세요)'
full --node "$NODE"
"$NODE" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' || fail 'Node 22.13 이상이 필요합니다(권한 모드)'
# git 은 매일 도는 run.sh 가 쓰는 것으로 본다(터미널의 git 과 다를 수 있다).
[ "$(env PATH='/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin' git version | sed -E 's/^git version ([0-9]+)\.([0-9]+).*/\1 \2/' | awk '{print ($1 > 2 || ($1 == 2 && $2 >= 41)) ? 1 : 0}')" = 1 ] || fail 'git 2.41 이상이 필요합니다'

mkdir -p "$BASE/data"; copy_tools
# 비어 있지 않은 폴더(남의 글)면 여기서 멈춘다. 비었으면 장부를 만들어 '이 도구의 폴더' 로 표시한다.
"$NODE" "$BASE/tools/scripts/obsidian/vault.mjs" --init --out "$OUT"
[ -d "$BASE/repo/.git" ] || git clone -q -c core.symlinks=false --filter=blob:none https://github.com/noainred/The.DVC.git "$BASE/repo"
git -C "$BASE/repo" config core.symlinks false   # 저장소에 올라온 링크가 이 컴퓨터의 다른 파일을 가리켜도 따라가지 않게(글 파일로 받는다)
{ printf 'OUT=%q\nNODE=%q\nCHATS=%q\nWIP=(' "$OUT" "$NODE" "$CHATS"; [ "${#WIP[@]}" = 0 ] || printf ' %q' "${WIP[@]}"; printf ' )\nNOTION=%s\n' "$NOTION"; } > "$BASE/config.env"
mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$BASE/run.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>$((10#${AT%:*}))</integer><key>Minute</key><integer>$((10#${AT#*:}))</integer></dict>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
</dict></plist>
P
launchctl bootout "$JOB" 2>/dev/null || true
# 앞의 예약이 아직 닫히는 중이면 등록이 거절된다(5: Input/output error) — 잠깐 기다렸다 다시 한다.
ok=''; for _ in 1 2 3 4 5 6; do if launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null; then ok=1; break; fi; sleep 2; done
[ -n "$ok" ] || { echo "예약을 등록하지 못했습니다. 파일은 만들어 두었습니다. 잠시 뒤 다시 실행하거나 직접 등록하세요: launchctl bootstrap gui/$(id -u) \"$PLIST\""; exit 1; }
echo "매일 $AT 에 갱신합니다. 지금 한 번 돌리려면: launchctl kickstart $JOB"
echo "처음 돌 때 macOS 가 문서 폴더 접근을 물으면 허용해 주세요. 기록: $BASE/update.log"

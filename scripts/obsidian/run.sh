#!/bin/bash
# 옵시디언 노트의 매일 갱신 — launchd 가 부른다(install-mac.sh 가 이 파일을 작업 폴더에 복사해 둔다).
# 최신 main 을 재료로 받고, 설치 때 복사한 도구(tools/)로 노트를 만든다. 잠자고 있던 시각이면 깨어난 뒤에 돈다(launchd 의 동작).
# 손으로 돌릴 때: bash run.sh [--delete-ok]   (--delete-ok = 한 번에 많이 없어지는 노트도 지운다)
BASE="$(cd "$(dirname "$0")" && pwd)"; LOG="$BASE/update.log"; OK="$BASE/last-ok"; TOOLS="$BASE/tools/scripts/obsidian"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin" LC_ALL=en_US.UTF-8 GIT_TERMINAL_PROMPT=0
[ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1000000 ] && { tail -c 200000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; }
exec >> "$LOG" 2>&1
echo "=== $(date '+%Y-%m-%d %H:%M:%S')"
tell() { osascript -e "display notification \"$1\" with title \"the DVC 옵시디언 노트\"" 2>/dev/null || true; }
# 한 번에 하나만 — 손으로 돌린 것과 매일 도는 것이 겹치면 노트와 노션의 페이지가 두 번 쓰인다.
# 번호를 적은 파일을 만든 뒤 이름을 붙인다(ln 은 이미 있으면 실패한다) — 만들고 적는 사이의 틈이 없게.
LOCK="$BASE/running"; echo $$ > "$LOCK.$$"
if ! ln "$LOCK.$$" "$LOCK" 2>/dev/null; then
  old="$(cat "$LOCK" 2>/dev/null)"
  if [ -n "$old" ] && ps -ww -p "$old" -o command= 2>/dev/null | grep -q 'run\.sh'; then echo "이미 돌고 있습니다(프로세스 $old)"; rm -f "$LOCK.$$"; exit 6; fi
  echo '앞의 갱신이 도중에 꺼졌습니다 — 이어서 합니다'; mv -f "$LOCK.$$" "$LOCK"
fi
rm -f "$LOCK.$$"
# 도중에 멈추면 시킨 일도 함께 끝낸다(limit.mjs 가 그 아래까지 끝낸다).
trap 'pkill -TERM -P $$ 2>/dev/null; [ "$(cat "$LOCK" 2>/dev/null)" = $$ ] && rm -f "$LOCK"' EXIT
NODE='node'; NOTION=''
# shellcheck disable=SC1091
source "$BASE/config.env" || { tell '설정(config.env)을 읽지 못했습니다. 다시 설치해 주세요.'; exit 2; }
[ -x "$NODE" ] || { echo "node 가 없습니다: $NODE"; tell 'node 를 찾지 못해 갱신하지 못했습니다. install-mac.sh 를 다시 실행해 주세요.'; exit 2; }
# 두 단계 모두 시한을 둔다 — 끝나지 않는 실행이 하나 있으면 launchd 는 다음 날의 실행을 시작하지 않는다.
limit() { "$NODE" "$TOOLS/limit.mjs" "$@"; }
limit 60 /usr/bin/true || { echo "노트 도구가 없거나 깨졌습니다: $TOOLS"; tell '노트 도구가 없거나 깨졌습니다. install-mac.sh --update 를 실행해 주세요.'; exit 2; }
if ! { limit 1800 git -C "$BASE/repo" fetch -q --prune --filter=blob:none origin '+refs/heads/*:refs/remotes/origin/*' && limit 1800 git -C "$BASE/repo" checkout -q --force --detach refs/remotes/origin/main; }; then
  echo '최신 소스를 받지 못했습니다 — 노트는 그대로 둡니다'
  # 잠깐 끊긴 날까지 알리면 시끄럽다. 사흘 넘게 갱신하지 못했을 때만 알린다.
  [ -n "$(find "$OK" -mtime -3 2>/dev/null)" ] || tell '사흘 넘게 갱신하지 못했습니다. update.log 를 확인해 주세요.'
  exit 1
fi
limit 5400 bash "$TOOLS/update.sh" "$BASE" ${1:+"$1"}; code=$?
case $code in
  0) touch "$OK";;
  4) touch "$OK"; tell '노트는 갱신했지만 일부를 마치지 못했습니다. update.log 를 확인해 주세요.';;
  5) tell '노트 폴더를 찾지 못했습니다. 볼트를 옮겼으면 다시 설치해 주세요.';;
  124) tell '갱신이 90분을 넘겨 멈췄습니다. update.log 를 확인해 주세요.';;
  *) tell '노트를 갱신하지 못했습니다. update.log 를 확인해 주세요.';;
esac
echo "끝 코드 $code"
# 노션에 올리기(고른 경우에만). 노트를 갱신한 날에만 한다. 키는 키체인에서 꺼내 표준 입력으로 바로 넘긴다 — 파일 · 인자 · 기록에 남기지 않는다.
if [ -n "$NOTION" ] && { [ $code = 0 ] || [ $code = 4 ]; }; then
  # Node 25 부터는 권한 모드가 네트워크도 막는다. 그 앞의 판은 이 옵션을 모른다.
  net="$("$NODE" -p 'Number(process.versions.node.split(".")[0]) >= 25 ? "--allow-net" : ""')"
  # 여기서는 limit 대신 exec 로 부른다 — 파이프의 양쪽은 딸린 셸이라, 함수로 부르면 멈출 때 그 셸만 끝나고 올리기는 남는다.
  exec "$NODE" "$TOOLS/limit.mjs" 120 security find-generic-password -a "$(id -un)" -s the-dvc-notion -w | exec "$NODE" "$TOOLS/limit.mjs" 10800 caffeinate -i "$NODE" --permission $net --allow-fs-read="$BASE" --allow-fs-read="$OUT" --allow-fs-write="$BASE/data" \
    "$TOOLS/notion.mjs" --out "$OUT" --db "$NOTION" --book "$BASE/data/notion.json" --minutes 170 --check 40 ${1:+"$1"}; n=$?
  case $n in
    0|3|4|6) ;;   # 못 올린 것 · 남은 것은 노션의 '노션 올리기 기록' 페이지와 update.log 에 있고, 다음 날 이어서 한다
    2) tell '노션 연결 키가 없거나 맞지 않아 노션에 올리지 못했습니다. update.log 를 확인해 주세요.';;
    *) tell '노션에 올리지 못했습니다. update.log 를 확인해 주세요.';;
  esac
  echo "노션 끝 코드 $n"
fi
exit $code

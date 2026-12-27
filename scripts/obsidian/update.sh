#!/usr/bin/env bash
# scripts/obsidian/update.sh — 옵시디언 노트를 한 번 갱신한다(받아 둔 저장소 → 재료 → 그림 → 노트). 쓰는 법은 docs/OBSIDIAN.md.
#
#  · 매일 도는 것은 맥북에 깔린 run.sh 이고(install-mac.sh 가 이 폴더의 도구째 복사해 둔다), 최신 main 을 받은 뒤 이 파일을 부른다.
#  · 저장소(repo/)는 **재료로만** 읽는다. 도는 코드는 설치할 때 복사한 도구다. main 의 코드가 실행되는 곳은 기능 목록을 뽑는 한 단계뿐이고,
#    그 단계는 저장소 폴더만 읽을 수 있다(대화 기록 · 볼트를 읽지도 쓰지도 못한다).
#  · 못 받은 재료는 앞서 받은 것으로 이어 간다(PR · 그림). 노트를 못 만들면 볼트는 그대로 두고 실패로 끝난다.
#
# 사용: bash update.sh <작업 폴더> [--delete-ok]     작업 폴더 안에 repo/(저장소) · config.env(설정) 가 있어야 한다.
# 끝 코드: 0 다 됨 · 4 노트는 갱신했지만 못 마친 것이 있음 · 5 볼트 폴더가 없음 · 그 밖 실패(노트 그대로)
set -uo pipefail
BASE="$(cd "${1:?작업 폴더를 주세요}" && pwd)"; MORE="${2:-}"; REPO="$BASE/repo"; DATA="$BASE/data"; SHOTS="$BASE/shots"; TOOLS="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$TOOLS/../.." && pwd)"
OUT=''; NODE='node'; CHATS=''; CHROME=''; UMD=''; WIP=()
# shellcheck disable=SC1091
source "$BASE/config.env"
[ -n "$OUT" ] || { echo '[update] config.env 에 OUT(볼트 안의 폴더)이 없습니다'; exit 2; }
# 볼트를 옮기거나 이름을 바꿨는데 옛 자리에 노트 수천 개를 새로 만들지 않게 — 설치 때 만든 장부가 있는 폴더에만 쓴다.
[ -f "$OUT/.the-dvc-notes.json" ] || { echo "[update] 노트 폴더를 찾지 못했습니다: $OUT — 볼트를 옮겼으면 --out 을 새 자리로 주고 다시 설치하세요"; exit 5; }
mkdir -p "$DATA" "$SHOTS" || exit 1
warn=0; main=refs/remotes/origin/main
log() { git -C "$REPO" -c core.quotePath=false "$@"; }

# 임시 파일에 다 받은 뒤 바꾼다 — 받다가 끊긴 반쪽 이력으로 노트를 지우지 않게.
log log --format='%x1e%H%x1f%P%x1f%aI%x1f%s%x1f%b' "$main" > "$DATA/commits.tmp" && mv "$DATA/commits.tmp" "$DATA/commits.txt" || exit 1
log log --first-parent -m --name-status --no-renames --format='%x1e%H' "$main" > "$DATA/files.tmp" && mv "$DATA/files.tmp" "$DATA/files.txt" || exit 1
log for-each-ref --no-merged "$main" --sort=-committerdate --format='%(refname:lstrip=3)%1f%(committerdate:iso-strict)%1f%(ahead-behind:refs/remotes/origin/main)' refs/remotes/origin > "$DATA/branches.tmp" && mv "$DATA/branches.tmp" "$DATA/branches.txt" || exit 1
log log --source --remotes=origin --not "$main" --format='%x1e%H%x1f%S%x1f%aI%x1f%s' > "$DATA/branch-commits.tmp" && mv "$DATA/branch-commits.tmp" "$DATA/branch-commits.txt" || exit 1
"$NODE" --permission --allow-fs-read="$REPO" --allow-fs-read="$ROOT" "$TOOLS/tools-json.mjs" --src "$REPO" > "$DATA/tools.tmp" && mv "$DATA/tools.tmp" "$DATA/tools.json" || exit 1

"$NODE" "$TOOLS/fetch-prs.mjs" "$DATA" || { [ -s "$DATA/prs.json" ] || exit 1; warn=1; }
"$NODE" "$TOOLS/shots.mjs" --src "$REPO" --out "$SHOTS" ${CHROME:+--chrome "$CHROME"} ${UMD:+--umd "$UMD"} || warn=1
# 머지되지 않은 브랜치에만 있는 시안 — 꺼내지 못하면 앞서 꺼낸 것으로 이어 간다.
"$NODE" "$TOOLS/drafts.mjs" --repo "$REPO" --branches "$DATA/branches.txt" --out "$DATA/drafts" || warn=1
[ ! -s "$DATA/drafts/list.json" ] || "$NODE" "$TOOLS/shots.mjs" --src "$DATA/drafts" --out "$BASE/shots-drafts" ${CHROME:+--chrome "$CHROME"} ${UMD:+--umd "$UMD"} || warn=1

if [ -n "$CHATS" ] || [ -s "$DATA/cloud-sessions.json" ]; then
  mkdir -p "$OUT/15 Claude 세션"
  "$NODE" --permission --allow-fs-read="$BASE" --allow-fs-read="$ROOT" --allow-fs-read="$OUT" ${CHATS:+--allow-fs-read="$CHATS"} --allow-fs-write="$OUT/15 Claude 세션" \
    "$TOOLS/sessions.mjs" --out "$OUT/15 Claude 세션" --prs "$DATA/prs.json" --cloud "$DATA/cloud-sessions.json" ${CHATS:+--local "$CHATS"} $MORE || warn=1
fi
if [ "${#WIP[@]}" -gt 0 ]; then
  args=(); for d in "${WIP[@]}"; do args+=(--repo "$d"); done
  "$NODE" "$TOOLS/wip.mjs" --out "$OUT/16 반영 전 작업/맥북" --main "$REPO" "${args[@]}" $MORE || warn=1
fi

"$NODE" --permission --allow-fs-read="$BASE" --allow-fs-read="$ROOT" --allow-fs-read="$OUT" --allow-fs-write="$OUT" "$TOOLS/vault.mjs" --src "$REPO" --data "$DATA" --shots "$SHOTS" --draft-shots "$BASE/shots-drafts" --out "$OUT" $MORE; code=$?
case $code in 0) ;; 3) warn=1;; *) exit 1;; esac
[ "$warn" = 0 ] || { echo '[update] 노트는 갱신했지만 위에 적힌 일부를 마치지 못했습니다'; exit 4; }
echo '[update] 끝났습니다'

# ── 공통 조각(실행 파일 · 준비 확인이 같은 판정을 쓴다) ──
SYS=/sys
CONF=/etc/dvc/disk-bench.conf
GB=1073741824
# 쓰고 난 뒤에도 이만큼은 비어 있어야 한다(둘 다)
KEEP_GB=20
KEEP_PCT=20
set -f
# 설정 값 한 줄(뒤의 # 설명은 뺀다) — 너무 길면 잘라 쓰지 않고 쓸 수 없는 값으로 본다(잘린 경로가 다른 자리가 되지 않게)
cfg() { cv=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\([^#]*\).*/\1/p" "$CONF" 2>/dev/null | tail -n 1 | head -c 1001 | tr -d '\r'); if [ "${#cv}" -gt 1000 ]; then echo '/?'; else echo "$cv"; fi; }
# root 소유이고 그룹 · 다른 계정이 쓸 수 없는가(심링크 아님)
owned() {
  [ ! -L "$1" ] || return 1
  case "$(stat -c '%u:%a' "$1" 2>/dev/null)" in 0:*[2367]?|0:*[2367]) return 1 ;; 0:*) return 0 ;; esac
  return 1
}
# 그 폴더와 위쪽 폴더 전부
owned_path() { p=$1; while :; do owned "$p" || return 1; [ "$p" != / ] || return 0; p=$(dirname "$p"); done; }
# 정말 없는가 — 위쪽 폴더를 지나갈 권한이 없어서 안 보이는 것은 '없음' 이 아니다
gone() {
  if [ -e "$1" ] || [ -L "$1" ]; then return 1; fi
  p=$(dirname "$1"); while [ ! -d "$p" ] && [ "$p" != / ]; do p=$(dirname "$p"); done
  [ -x "$p" ]
}
conf_state() {
  if gone "$CONF"; then echo none; return; fi
  if [ ! -e "$CONF" ] && [ ! -L "$CONF" ]; then echo unreadable; return; fi
  if [ -f "$CONF" ] && owned_path "$CONF"; then :; else echo bad; return; fi
  [ -r "$CONF" ] || { echo unreadable; return; }
  # 뺄 디스크를 잘못 적었으면 조용히 재지 않고 멈춘다
  ALL=$(disk_names)
  for x in $(skip_names); do echo "$ALL" | grep -qx -e "$x" || { echo skip; return; }; done
  echo ok
}
# 서버 설정의 뺄 디스크 → 디스크 이름(여러 줄 · 쉼표 · 따옴표 · /dev/… · by-id 도 받는다)
skip_names() {
  sv=$(sed -n 's/^[[:space:]]*skip_devices[[:space:]]*=\([^#]*\).*/\1/p' "$CONF" 2>/dev/null | head -c 4001 | tr ",;\"'\r\n" '      ')
  if [ "${#sv}" -gt 4000 ]; then echo '/too-long'; return; fi   # 없는 이름이라 conf_state 가 skip 으로 멈춘다 — 뒤에 적은 디스크를 재지 않게
  for x in $sv; do
    case "$x" in /dev/*) y=$(readlink -f "$x" 2>/dev/null); basename "${y:-$x}" ;; *) echo "$x" ;; esac
  done
}
disk_names() {
  ls -1 "$SYS/block" 2>/dev/null | grep -E '^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$' | grep -E '^.{1,31}$' | sort
}
disk_bytes() { s=''; read -r s 2>/dev/null < "$SYS/block/$1/size"; case "$s" in ''|*[!0-9]*) echo 0 ;; *) echo $((s * 512)) ;; esac; }
# 디스크마다 "이름 까닭" 한 줄(잴 디스크는 까닭이 없다) — 잴 디스크 → 뺀 디스크 → SAN 차례로 128개까지 · 넘은 수는 "+ 개수" 로 밝힌다(말없이 버리지 않는다)
disk_table() {
  SKN=" $(skip_names | tr '\n' ' ') "; TRS=" $(lsblk -d -n -o NAME,TRAN 2>/dev/null | awk '{ printf "%s:%s ", $1, $2 }')"
  for d in $(disk_names); do echo "$d $(disk_skip "$d")"; done | awk '
    $2 == "san" { s[++n] = $0; next }
    NF > 1 { m[++k] = $0; next }
    { put($0) }
    END { for (i = 1; i <= k; i++) put(m[i]); for (i = 1; i <= n; i++) put(s[i]); if (c > 128) print "+ " (c - 128) }
    function put(l) { if (++c <= 128) print l }'
}
# 고른 디스크의 lsblk 줄만(LUN 이 많아도 로컬 디스크의 모델이 잘리지 않게)
disk_info() { lsblk -d -n -b -P -o NAME,MODEL,SIZE,ROTA,TRAN 2>/dev/null | awk -v L=" $1 " '{ x = $1; gsub(/^NAME="|"$/, "", x); if (index(L, " " x " ")) print }'; }
# 재지 않는 까닭(disk_table 안에서만 부른다): san(FC · iSCSI · 다중 경로 · NVMe 패브릭) · conf(서버 설정에서 뺌) · small(1 GiB 미만) — 없으면 빈 글
disk_skip() {
  case "$SKN" in *" $1 "*) echo conf; return ;; esac
  case "$TRS" in *" $1:fc "*|*" $1:fcoe "*|*" $1:iscsi "*) echo san; return ;; esac
  # NVMe — 자체 다중 경로(RHEL 9 기본)면 device 가 하위 시스템이라 그 아래 컨트롤러마다 본다
  case "$1" in nvme*) for c in . $(ls -1 "$SYS/block/$1/device/" 2>/dev/null | grep -E '^nvme[0-9]+$'); do case "$(head -c 16 "$SYS/block/$1/device/$c/transport" 2>/dev/null)" in tcp*|rdma*|fc*) echo san; return ;; esac; done ;; esac
  for h in $(ls -1 "$SYS/block/$1/holders" 2>/dev/null); do case "$(head -c 6 "$SYS/block/$h/dm/uuid" 2>/dev/null)" in mpath-) echo san; return ;; esac; done
  [ "$(disk_bytes "$1")" -ge "$GB" ] || echo small
}
# 블록 장치 → 그 아래 통짜 디스크 이름들
under() { lsblk -n -l -s -o NAME,TYPE "$1" 2>/dev/null | awk '$2 == "disk" { print $1 }' | sort -u; }
mount_src() { findmnt -n -o SOURCE --target "$1" 2>/dev/null | head -n 1 | sed 's/\[.*$//'; }
os_disks() { case "$(mount_src /)" in /dev/*) under "$(mount_src /)" ;; esac; }
write_gb() { v=$(cfg write_size_gb | tr -d ' \t'); case "$v" in ''|*[!0-9]*|????*) echo 4 ;; *) if [ "$v" -lt 1 ]; then echo 1; elif [ "$v" -gt 16 ]; then echo 16; else echo "$v"; fi ;; esac; }
# 쓰기 자리 하나 판정 → "<상태> <디스크|-> <전체 바이트> <여유 바이트>" · 상태 ok 아니면 쓰지 않는다
dir_state() {
  case "$1" in /*) ;; *) echo 'path - 0 0'; return ;; esac
  case "$1" in *[!A-Za-z0-9._/-]*|*/../*|*/..|*/./*|*/.|*//*|/) echo 'path - 0 0'; return ;; esac
  if gone "$1"; then echo 'none - 0 0'; return; fi
  if [ ! -d "$1" ]; then if [ -e "$1" ]; then echo 'none - 0 0'; else echo 'noread - 0 0'; fi; return; fi
  owned_path "$1" || { echo 'owner - 0 0'; return; }
  if [ -e "$1/.dvc-disk-bench" ] || [ -L "$1/.dvc-disk-bench" ]; then { [ -d "$1/.dvc-disk-bench" ] && owned "$1/.dvc-disk-bench"; } || { echo 'folder - 0 0'; return; }; fi
  src=$(mount_src "$1")
  case "$src" in /dev/*) ;; *) echo 'nodev - 0 0'; return ;; esac
  # LVM 씬 풀 · 스냅샷 — df 의 여유와 풀 · COW 의 여유가 다르다(풀이 차면 다른 볼륨의 쓰기가 실패한다)
  if lsblk -n -l -s -o NAME "$src" 2>/dev/null | grep -qE '[^-]-(cow|real|tpool)$|_(tdata|tmeta|vdata)$'; then echo 'thin - 0 0'; return; fi
  set -- "$1" $(under "$src")
  case "$#" in 1) echo 'nodev - 0 0'; return ;; 2) ;; *) echo 'multi - 0 0'; return ;; esac
  sp=$(df -P -k "$1" 2>/dev/null | awk 'NR == 2 && $2 ~ /^[0-9]+$/ && $4 ~ /^[0-9]+$/ { printf "%.0f %.0f", $2 * 1024, $4 * 1024 }')
  if [ -z "$sp" ]; then echo "space $2 0 0"; return; fi
  t=${sp% *}; a=${sp#* }; r=$((a - $(write_gb) * GB))
  if [ "$r" -gt $((KEEP_GB * GB)) ] && [ $((r / 1024 * 100)) -gt $((t / 1024 * KEEP_PCT)) ]; then echo "ok $2 $t $a"; else echo "space $2 $t $a"; fi
}
# 전용 폴더에 남은 임시 파일 바이트 — 볼 수 없으면 '-'(0 이 아니다)
left_bytes() {
  if gone "$1/.dvc-disk-bench"; then echo 0; return; fi
  if [ ! -r "$1/.dvc-disk-bench" ] || [ ! -x "$1/.dvc-disk-bench" ]; then echo -; return; fi
  find "$1/.dvc-disk-bench" -maxdepth 1 -type f -name 'bench.*.dat' -printf '%s\n' 2>/dev/null | awk '{ s += $1 } END { printf "%.0f", s }'
}
# 2초 표본의 바쁨(%) — "이름 값" 줄
busy_all() {
  { cat /proc/uptime; cat /proc/diskstats; echo ==; sleep 2; cat /proc/uptime; cat /proc/diskstats; } 2>/dev/null | awk '
    $0 == "==" { two = 1; next }
    NF == 2 { u[two + 0] = $1; next }
    NF >= 13 { if (two) b[$3] = $13; else a[$3] = $13 }
    END { d = (u[1] - u[0]) * 1000; if (d > 0) for (k in b) if ((k in a) && b[k] >= a[k]) { p = (b[k] - a[k]) * 100 / d; printf "%s %.0f\n", k, (p > 100 ? 100 : p) } }'
}
fio_ver() { command -v fio >/dev/null 2>&1 || return 0; v=$(fio --version 2>/dev/null | head -n 1 | head -c 40 | tr -dc 'A-Za-z0-9._-'); case "$v" in fio-[3-9]*|fio-[1-9][0-9]*) if fio --enghelp 2>/dev/null | grep -qw libaio; then echo "$v"; fi ;; esac; }
# 프로세스의 시작 시각(부팅 뒤 틱) — 번호가 다시 쓰여도 다른 프로세스로 안다
born() { sed 's/^.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }
# ── 공통 조각 끝 ──

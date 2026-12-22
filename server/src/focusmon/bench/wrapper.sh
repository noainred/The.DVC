#!/bin/sh
# dvc-disk-bench — 서버 집중 모니터링 '디스크 속도 측정' 실행 파일(포탈 설치 묶음). root 소유 · sudoers 에서 quick · read · write 세 낱말만 허용한다.
# 디스크 장치는 읽기 전용으로만 연다. 쓰기는 서버 설정(/etc/dvc/disk-bench.conf)의 write_dirs 안 전용 폴더의 임시 파일에만 한다.
# 표준 입력의 첫 줄이 clean 이면 재지 않고 남은 임시 파일만 지운다. 출력은 표준 출력뿐이고 1초마다 한 줄을 써서, 받는 쪽이 끊기면 멈추고 치운다.
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
LC_ALL=C
export LC_ALL
unset ENV BASH_ENV CDPATH PYTHONPATH PYTHONHOME LD_PRELOAD LD_LIBRARY_PATH TMPDIR
IFS=' 	
'
umask 022
PROG=/usr/local/libexec/dvc/dvc_disk_bench.py
BUSY_MAX=30
LIMIT_S=800
# 이 서버에서 다시 잴 수 있는 간격(초) — 포탈의 30분과 따로 여기서도 막는다(수집 계정으로 되풀이해 부하를 걸지 못하게)
GAP_S=1500
LAST=/run/dvc-disk-bench.last
PIDF=/run/dvc-disk-bench.pid
if [ "$#" -ne 1 ]; then echo '##DB ERR args'; exit 64; fi
case "$1" in quick|read|write) MODE=$1 ;; *) echo '##DB ERR args'; exit 64 ;; esac
#@@COMMON@@
now_s() { cut -d. -f1 /proc/uptime; }
T0=$(now_s)
D=''; C=''; F=''; N=''; MEAS=''; OWN=''
# 도는 프로세스 번호와 시작 시각을 적는다(준비 확인이 '도는 중' 을 이걸로 안다)
pids() { for q in "$@"; do echo "$q $(born "$q")"; done > "$PIDF.new" && mv -f "$PIDF.new" "$PIDF"; }
say() { echo "$@" || exit 141; }
# 끝낼 때: 도는 측정을 끝내고(TERM → 5초 뒤 KILL 은 timeout 이 한다) 임시 파일을 지운다
finish() {
  rc=$?
  trap '' HUP INT TERM PIPE
  trap - EXIT
  if [ -n "$C" ]; then kill -TERM "$C" 2>/dev/null; i=0; while kill -0 "$C" 2>/dev/null && [ "$i" -lt 8 ]; do sleep 1; i=$((i + 1)); done; fi
  alive=''; if [ -n "$C" ] && kill -0 "$C" 2>/dev/null; then alive=1; fi   # 디스크가 응답하지 않으면 KILL 로도 끝나지 않는다
  left=0
  if [ -n "$F" ]; then rm -f "$F"; rmdir "$(dirname "$F")" 2>/dev/null; if [ -e "$F" ]; then left=1; fi; fi
  [ -z "$D" ] || rm -rf "$D"
  [ -z "$MEAS" ] || now_s > "$LAST"
  if [ -n "$alive" ]; then pids "$C"; elif [ -n "$OWN" ]; then rm -f "$PIDF"; fi
  if [ -n "$N" ]; then [ -z "$alive" ] || echo "##DB $N ALIVE"; echo "##DB $N CLEAN $left"; echo "##DB $N END $rc"; fi 2>/dev/null
  exit "$rc"
}
trap finish EXIT
trap 'exit 143' HUP INT TERM
trap 'exit 141' PIPE
if ! command -v flock >/dev/null 2>&1 || [ ! -d /run ]; then echo '##DB ERR nolock'; exit 69; fi
# 시키는 말은 잠금을 쥐기 전에 읽는다(표준 입력을 붙들고 있어도 다른 실행을 막지 못하게)
ACT=''
[ -t 0 ] || ACT=$(timeout 5 head -c 16 2>/dev/null | head -n 1 | tr -dc 'a-z')
umask 077
exec 9>/run/dvc-disk-bench.lock || { echo '##DB ERR nolock'; exit 69; }
chmod 0600 /run/dvc-disk-bench.lock
umask 022
flock -n 9 || { echo '##DB ERR running'; exit 75; }
OWN=1; pids $$
N=$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -dc '0-9a-f')
case "$N" in ????????????????) ;; *) N=''; echo '##DB ERR nonce'; exit 70 ;; esac
say "##DB BEGIN 1 $N $MODE"
stop() { say "##DB $N STOP $*"; exit 3; }
CS=$(conf_state)
case "$CS" in bad|unreadable) stop conf ;; skip) [ "$ACT" = clean ] || stop skip ;; esac
# 남은 임시 파일(강제 종료 · 재부팅) — 잠금을 쥐었으므로 지금 도는 측정의 것이 아니다
for w in $(cfg write_dirs); do
  set -- $(dir_state "$w")
  case "$1" in
    path|none|noread) continue ;;
    owner|folder) L=$(left_bytes "$w"); [ "${L:-0}" = 0 ] || say "##DB $N LEFT $w $L $L"; continue ;;   # 믿을 수 없는 자리는 지우지 않는다 — 남았다고 말한다
  esac
  L=$(left_bytes "$w")
  if [ "${L:-0}" != 0 ] || [ -d "$w/.dvc-disk-bench" ]; then
    find "$w/.dvc-disk-bench" -xdev -maxdepth 1 -type f -name 'bench.*.dat' -exec rm -f {} + 2>/dev/null
    rmdir "$w/.dvc-disk-bench" 2>/dev/null
    say "##DB $N LEFT $w ${L:-0} $(left_bytes "$w")"
  fi
done
if [ "$ACT" = clean ]; then exit 0; fi
P=$(head -c 20 "$LAST" 2>/dev/null | tr -dc '0-9'); if [ -n "$P" ] && [ "$P" -le "$T0" ] && [ $((T0 - P)) -lt "$GAP_S" ]; then stop recent $((GAP_S - T0 + P)); fi
D=$(mktemp -d /tmp/dvc-disk-bench.XXXXXXXX) || { D=''; stop tmp; }
cd "$D" || stop tmp
FIO=$(fio_ver); PY=''
if [ -n "$FIO" ]; then say "##DB $N TOOL fio $FIO"
else
  PY=$(command -v python3 2>/dev/null)
  V=$([ -z "$PY" ] || "$PY" -I -S -c 'import sys; print("%d.%d.%d" % sys.version_info[:3] if sys.version_info >= (3, 6) else "")' 2>/dev/null)
  [ -n "$V" ] || stop notool
  say "##DB $N TOOL self $V"
fi
# 재는 디스크 고르기
disk_table > "$D/disks"
say "##DB $N DISKS"
disk_info "$(cut -d' ' -f1 "$D/disks" | tr '\n' ' ')"
OSD=$(os_disks)
PLAN=''; NP=0
while read -r d w; do
  if [ "$d" = + ]; then say "##DB $N CUT $w"
  elif [ -n "$w" ]; then say "##DB $N SKIP $d $w"; else PLAN="$PLAN $d"; NP=$((NP + 1)); fi
done < "$D/disks"
for d in $OSD; do say "##DB $N OSDISK $d"; done
[ "$NP" -gt 0 ] || stop nodisk
# RAID 구성(있는 도구로 — 읽기만). 컨트롤러가 답하지 않아도 30초면 넘어간다
for T in perccli64 perccli storcli64 storcli /opt/MegaRAID/perccli/perccli64 /opt/MegaRAID/storcli/storcli64; do
  R=$(command -v "$T" 2>/dev/null) || continue
  R=$(readlink -f "$R"); owned_path "$R" || continue   # 검사한 바로 그 파일을 실행한다
  say "##DB $N RAID"
  timeout -k 5 30 "$R" /call/vall show all nolog 2>/dev/null </dev/null | grep -E '^/c[0-9]+/v[0-9]+ :|^[0-9]+/[0-9]+ +RAID|^PDs for VD|^[0-9 ]*:[0-9]+ +[0-9]+ |^OS Drive Name' | head -n 2000 | cut -c1-200
  break
done
# 바쁨 — 재는 디스크 가운데 가장 바쁜 값
B=$(busy_all); MX=0; MD=''
for d in $PLAN; do v=$(echo "$B" | awk -v d="$d" '$1 == d { print $2 }'); if [ -z "$v" ]; then stop nobusy "$d"; fi; if [ "$v" -ge "$MX" ]; then MX=$v; MD=$d; fi; done
say "##DB $N BUSY $MX $MD"
[ "$MX" -lt "$BUSY_MAX" ] || stop busy "$MX" "$MD"
# 쓰기 자리 → 디스크(디스크마다 첫 자리 하나)
WMAP=''
if [ "$MODE" = write ]; then
  for w in $(cfg write_dirs); do
    set -- $(dir_state "$w")
    st=$1; wd=$2
    if [ "$st" = ok ]; then
      case " $PLAN " in *" $wd "*) ;; *) st=notmeasured ;; esac
      case " $WMAP " in *" $wd="*) st=dup ;; esac
    fi
    if [ "$st" = ok ]; then WMAP="$WMAP $wd=$w"; fi
    say "##DB $N WDIR $w $st $wd ${3:-0} ${4:-0}"
  done
fi
SZ=$(($(write_gb) * GB))
say "##DB $N WSIZE $SZ"
for d in $PLAN; do
  I=rseq
  if [ "$MODE" != quick ]; then I="$I rr1"; if [ -n "$FIO" ]; then I="$I rr32"; fi; fi
  case " $WMAP " in *" $d="*) I="$I wseq wr1" ;; esac
  say "##DB $N PLAN $d $I"
done
IO=''
if command -v ionice >/dev/null 2>&1; then IO='ionice -c2 -n7'; fi
# 한 단계: 이름표 · 시한(초) · 명령… — 1초마다 한 줄(받는 쪽이 끊기면 SIGPIPE → finish)
step() {
  lab=$1; lim=$2; shift 2
  rest=$((LIMIT_S - $(now_s) + T0))
  [ "$rest" -gt 5 ] || stop deadline
  if [ "$lim" -gt "$rest" ]; then lim=$rest; fi
  say "##DB $N STEP $lab"
  timeout -k 5 "$lim" nice -n 19 $IO "$@" >"$D/out" 2>"$D/err" </dev/null &   # 잠금(9)을 물려준다 — 이 파일만 강제로 죽어도 측정이 끝날 때까지 새 실행이 시작되지 않는다
  C=$!; pids $$ "$C"
  n=0
  while kill -0 "$C" 2>/dev/null; do
    sleep 1; n=$((n + 1)); say "##DB $N ."
    if [ "$n" -gt $((lim + 15)) ]; then stop stuck "$lab"; fi
  done
  wait "$C"; rc=$?; C=''
  say "##DB $N OUT $(head -c 60000 "$D/out" | tr '\n\r\t' '   ')"
  if [ "$rc" -ne 0 ]; then say "##DB $N NOTE $(head -c 300 "$D/err" | tr '\n\r\t' '   ' | tr -dc '[:print:]')"; fi
  say "##DB $N RC $rc"
}
# 읽기(invalidate=0 — 기본값은 장치를 열 때마다 밀린 쓰기를 강제로 내린다): 종류 디스크 초 시작 길이 QD
rd() {
  if [ -n "$FIO" ]; then
    case "$1" in rseq) rw=read; bs=1M ;; *) rw=randread; bs=4k ;; esac
    step "$2 $1" $(($3 + 20)) fio --readonly --invalidate=0 --name=b --filename="/dev/$2" --rw=$rw --bs=$bs --direct=1 --ioengine=libaio --iodepth="$6" --thread --time_based --runtime="$3" --offset="$4" --size="$5" --norandommap --randrepeat=0 --percentile_list=99 --output-format=json
  else
    case "$1" in rseq) k=rseq ;; *) k=rrand ;; esac
    step "$2 $1" $(($3 + 20)) "$PY" -I -S "$PROG" $k "/dev/$2" "$3" "$4" "$5"
  fi
}
MEAS=1; now_s > "$LAST"
for d in $PLAN; do
  S=$(($(disk_bytes "$d") / 1048576 * 1048576))
  # 순차 읽기 — 장치 처음부터 끝까지 고르게 놓은 다섯 구간
  Z=$((S / 5 / 1048576 * 1048576)); ZL=$Z; if [ "$ZL" -gt $((16 * GB)) ]; then ZL=$((16 * GB)); fi
  if [ "$MODE" = quick ]; then ZS=2; else ZS=3; fi
  G=$(((S - ZL) / 4 / 1048576))   # 마지막 구간의 끝이 장치 끝이다(회전 디스크의 가장 느린 안쪽까지)
  for z in 0 1 2 3 4; do rd rseq "$d" "$ZS" $((G * z * 1048576)) "$ZL" 8; done
  if [ "$MODE" != quick ]; then
    rd rr1 "$d" 15 0 "$S" 1
    if [ -n "$FIO" ]; then rd rr32 "$d" 15 0 "$S" 32; fi
  fi
  W=''
  for m in $WMAP; do case "$m" in "$d="*) W=${m#*=} ;; esac; done
  if [ -n "$W" ]; then
    set -- $(dir_state "$W")   # 여유 · 소유자를 쓰기 직전에 한 번 더
    if [ "$1" != ok ]; then say "##DB $N WDIR $W $1 $2 ${3:-0} ${4:-0}"; continue; fi
    [ -d "$W/.dvc-disk-bench" ] || mkdir -m 0755 "$W/.dvc-disk-bench" || { say "##DB $N WDIR $W folder $d 0 0"; continue; }
    F="$W/.dvc-disk-bench/bench.$N.dat"
    if [ -n "$FIO" ]; then
      ( umask 077; set -C; : > "$F" ) 2>/dev/null || { F=''; say "##DB $N WDIR $W folder $d 0 0"; continue; }
      step "$d wseq" 90 fio --name=b --filename="$F" --rw=write --bs=1M --direct=1 --ioengine=libaio --iodepth=8 --thread --size="$SZ" --runtime=60 --end_fsync=1 --refill_buffers=1 --percentile_list=99 --output-format=json
    else step "$d wseq" 90 "$PY" -I -S "$PROG" wseq "$F" 60 0 "$SZ"; fi
    # 시한에 걸려 덜 썼으면 쓴 데까지만 랜덤으로 — 파일 크기는 fio 가 미리 잡아 둔 값이라 도구가 말한 쓴 바이트로 본다
    A=$(grep -oE '"(io_)?bytes" *: *[0-9]{1,18}' "$D/out" 2>/dev/null | tr -dc '0-9\n' | sort -n | tail -n 1); A=$((${A:-0} / 1048576 * 1048576))
    if [ "$A" -gt "$SZ" ]; then A=$SZ; fi
    if [ "$A" -ge 1048576 ]; then
      if [ -n "$FIO" ]; then step "$d wr1" 35 fio --name=b --filename="$F" --rw=randwrite --bs=4k --direct=1 --ioengine=libaio --iodepth=1 --thread --time_based --runtime=15 --size="$A" --norandommap --randrepeat=0 --refill_buffers=1 --percentile_list=99 --output-format=json
      else step "$d wr1" 35 "$PY" -I -S "$PROG" wrand "$F" 15 0 "$A"; fi
    fi
    rm -f "$F"; rmdir "$W/.dvc-disk-bench" 2>/dev/null
    if [ -e "$F" ]; then stop left "$W"; fi
    F=''
  fi
done
exit 0

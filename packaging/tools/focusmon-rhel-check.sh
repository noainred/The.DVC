#!/bin/sh
# 서버 집중 모니터링 — 실서버 확인 도구(읽기 전용) · 생성물: scripts/focusmon-rhel-check.mjs — 손으로 고치지 마세요.
# 수집 스크립트 판본: fcb99c4f3531
#
# 하는 일: 이 서버에서 ① 접속 준비 ② 디스크 점검 자동 설치가 기대는 동작을 **읽기만** 해 보고,
#          ③ 집중 모니터링 수집 원문을 짧게(기본 12초) 받아 **결과 파일 하나**에 남긴다.
# 하지 않는 일: 파일 · 계정 · 설정 · 서비스를 바꾸지 않는다(결과 파일 하나만 새로 만든다) · 비밀번호를 묻지 않는다
#          (sudo 는 -n — 비밀번호 없이 되는 경우에만 root 로 '읽기' 명령을 돈다. 안 되면 그 항목은 '-' 로 남는다).
# 결과 파일에 들어가는 것: 판(버전) 글자 · 종료값 · 설정 값 몇 개(sshd 의 허용/거부 목록은 **개수만**) · 수집 원문(호스트 이름 · 프로세스 이름 · 디스크 · 인터페이스 이름 포함).
#          비밀번호 · 키 · 파일 내용은 넣지 않는다. 호스트 이름은 scripts/focusmon-fixture.mjs 가 픽스처로 바꿀 때 가린다.
#
# 사용법(수집 계정 또는 아무 일반 계정으로): sh focusmon-rhel-check.sh [-o 결과파일] [-t 수집초(3~120)]
set -u
PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH
LC_ALL=C; export LC_ALL
OUT=''; DUR=12
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) [ "$#" -ge 2 ] || { echo '사용법: sh focusmon-rhel-check.sh [-o 결과파일] [-t 수집초]' >&2; exit 64; }; OUT="$2"; shift 2 ;;
    -t) [ "$#" -ge 2 ] || { echo '사용법: sh focusmon-rhel-check.sh [-o 결과파일] [-t 수집초]' >&2; exit 64; }; DUR="$2"; shift 2 ;;
    -h|--help) echo '사용법: sh focusmon-rhel-check.sh [-o 결과파일] [-t 수집초(3~120)]'; exit 0 ;;
    *) echo "모르는 인자: $1" >&2; exit 64 ;;
  esac
done
case "$DUR" in ''|*[!0-9]*) echo '수집초는 3~120 의 정수입니다.' >&2; exit 64 ;; esac
if [ "$DUR" -lt 3 ] || [ "$DUR" -gt 120 ]; then echo '수집초는 3~120 의 정수입니다.' >&2; exit 64; fi
[ -n "$OUT" ] || OUT="./focusmon-rhel-check-$(date +%Y%m%d-%H%M%S).txt"
if [ -e "$OUT" ] || [ -L "$OUT" ]; then echo "이미 있습니다(덮어쓰지 않습니다): $OUT" >&2; exit 73; fi
umask 077
set -C
exec 3>"$OUT" || { echo "결과 파일을 만들지 못했습니다: $OUT" >&2; exit 73; }
set +C
w() { printf '%s\n' "$*" >&3; }
# 한 줄 값(앞 120자 · 줄바꿈 · 탭은 공백) — 판 글자 · 설정 값만 싣는다
one() { tr '\n\t' '  ' | cut -c1-120 | sed 's/^ *//; s/ *$//'; }
TO=''; command -v timeout >/dev/null 2>&1 && TO='timeout -k 2'
lim() { s="$1"; shift; if [ -n "$TO" ]; then $TO "$s" "$@"; else "$@"; fi; }
w '##CK 1 fcb99c4f3531'
w '##CK meta'
w "k date $(date +%s)"
w "k kernel $(uname -r 2>/dev/null | one)"
w "k release $(head -n 1 /etc/redhat-release 2>/dev/null | one)"
w "k user $(id -un 2>/dev/null | one) $(id -u 2>/dev/null)"
w "k bash $(bash --version 2>/dev/null | head -n 1 | one)"
w "k sudo $(sudo -V 2>/dev/null | head -n 1 | one)"
w "k openssh $(ssh -V 2>&1 | head -n 1 | one)"
w "k script $(script --version 2>&1 | head -n 1 | one)"
w "k coreutils $(timeout --version 2>/dev/null | head -n 1 | one)"
w "k python3 $(python3 -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])' 2>/dev/null | one)"
w "k selinux $(getenforce 2>/dev/null | one)"
HAVE=''
for c in sshd runuser useradd usermod userdel chage restorecon visudo findmnt flock ionice nice timeout script sha256sum stat getent sftp-server; do
  if command -v "$c" >/dev/null 2>&1; then HAVE="$HAVE $c"; fi
done
[ -x /usr/libexec/openssh/sftp-server ] && HAVE="$HAVE libexec-sftp-server"
w "k have$HAVE"
w "k home-opts $(findmnt -n -o OPTIONS --target "$HOME" 2>/dev/null | one)"
w "k usrlocal $(stat -c '%u:%g:%a' /usr/local /usr/local/sbin /usr/local/libexec 2>/dev/null | one)"
w "k usrlocal-fstype $(stat -f -c '%T' /usr/local 2>/dev/null | one)"
# coreutils timeout 의 KILL 유예(-k) — 설치 · 준비 파일의 원격 시한이 기대는 동작(124 = 시한 · 137 = KILL)
if [ -n "$TO" ]; then w "k timeout-term $(timeout -k 1 1 sh -c 'sleep 5' >/dev/null 2>&1; echo $?)"; w "k timeout-kill $(timeout -k 1 1 sh -c 'trap "" TERM; sleep 5' >/dev/null 2>&1; echo $?)"; fi
# util-linux script — 가짜 터미널로 종료값을 표지로 받을 수 있는가(접속 준비의 requiretty 판정)
if command -v script >/dev/null 2>&1; then w "k script-qc $(lim 10 script -qc 'echo DVC-CHECK-RC=7' /dev/null </dev/null 2>/dev/null | tr -d '\r' | grep -c 'DVC-CHECK-RC=7')"; fi
w '##CK sudo'
SE=$(sudo -n true 2>&1 </dev/null); SR=$?
case "$SR:$SE" in 0:*) SC=ok ;; *tty*) SC=tty ;; *password*|*암호*) SC=password ;; *) SC=no ;; esac
command -v sudo >/dev/null 2>&1 || SC=none
w "k sudo-n $SR $SC"
w "k sudo-l-self $(sudo -n -l >/dev/null 2>&1 </dev/null; echo $?)"
if [ "$SC" = ok ]; then
  # 여기부터 root 로 **읽기만** 한다(sudo -n · 각 명령 10초 시한)
  w '##CK sshd'
  SSHD=$(command -v sshd 2>/dev/null || true); [ -n "$SSHD" ] || { [ -x /usr/sbin/sshd ] && SSHD=/usr/sbin/sshd; }
  if [ -n "$SSHD" ]; then
    T=$(lim 10 sudo -n "$SSHD" -T 2>/dev/null); w "k sshd-T $?"
    for k in pubkeyauthentication authorizedkeysfile authenticationmethods usepam strictmodes permitrootlogin subsystem; do
      w "k $k $(printf '%s\n' "$T" | awk -v k="$k" 'tolower($1)==k{ $1=""; print; exit }' | one)"
    done
    for k in allowusers denyusers allowgroups denygroups; do w "k $k-count $(printf '%s\n' "$T" | awk -v k="$k" 'tolower($1)==k{ n += NF - 1 } END { print n + 0 }')"; done
    # 접속 준비가 쓰는 꼴: -C user=,host=,addr=,laddr=,lport= (OpenSSH 7.4 가 laddr · lport 를 받는가)
    TC=$(lim 10 sudo -n "$SSHD" -T -C "user=$(id -un),host=127.0.0.1,addr=127.0.0.1,laddr=127.0.0.1,lport=22" 2>&1 >/dev/null); w "k sshd-T-C $? $(printf '%s' "$TC" | head -n 1 | one)"
  else
    w 'k sshd-T -'
  fi
  w '##CK sudoers'
  w "k includedir $(lim 10 sudo -n grep -Ec '^[#@]includedir[[:space:]]+/etc/sudoers.d' /etc/sudoers 2>/dev/null)"
  w "k requiretty $(lim 10 sudo -n sh -c 'cat /etc/sudoers /etc/sudoers.d/* 2>/dev/null' | grep -Ec '^[[:space:]]*Defaults.*[^!]requiretty')"
  w "k disk-audit-sudoers $(lim 10 sudo -n test -e /etc/sudoers.d/dvc-disk-audit && echo yes || echo no)"
  # 접속 준비의 sudo 판정 꼴: sudo -n -l -U <계정> <명령> — 허용 0 · 허용 안 됨 1 + 다른 글 없음(sudo 1.8.23 에서 같은가)
  UE=$(lim 10 sudo -n sudo -n -l -U nobody /bin/sh 2>&1 >/dev/null); UR=$?
  w "k l-U-denied $UR $(printf '%s\n' "$UE" | grep -v 'unable to resolve host' | grep -vc '^[[:space:]]*$')"
  RE=$(lim 10 sudo -n sudo -n -l -U root /bin/sh 2>&1 >/dev/null); RR=$?
  w "k l-U-root $RR $(printf '%s\n' "$RE" | grep -v 'unable to resolve host' | grep -vc '^[[:space:]]*$')"
else
  w '##CK sshd'
  w 'k sshd-T -'
  w '##CK sudoers'
  w 'k includedir -'
fi
# 포탈이 실제로 보내는 수집 스크립트(주기 2초 · 프로세스 5초) 그대로 — 함수 안의 따옴표 heredoc(셸이 펼치지 않는다) · 표준 입력은 /dev/null
collect_src() {
cat <<'DVC_FM_CHECK_COLLECT_EOF'
LC_ALL=C; export LC_ALL
I=2; P=5; TE=15; MAXN=10800; FE=60
echo '##HELLO 1'
echo "uname $(uname -srm 2>/dev/null)"
echo "rel $(head -n 1 /etc/redhat-release 2>/dev/null)"
echo "tck $(getconf CLK_TCK 2>/dev/null)"
echo "page $(getconf PAGESIZE 2>/dev/null)"
echo "ncpu $(grep -c ^processor /proc/cpuinfo 2>/dev/null)"
echo "hidepid $(grep -c hidepid /proc/mounts 2>/dev/null)"
echo "dacct $(cat /proc/sys/kernel/task_delayacct 2>/dev/null || echo -) $(grep -c nodelayacct /proc/cmdline 2>/dev/null)"
echo "host $(hostname 2>/dev/null)"
echo '##END'
ck() { read -r x 2>/dev/null </proc/$$/stat || { CKBAD=1; return 0; }; set -- ${x##*) }; if [ $# -ge 15 ]; then CK=$(( ${12} + ${13} + ${14} + ${15} )); else CKBAD=1; fi; }
CK=0; CKBAD=; ck; L=$CK; CB=0; CC=0; CP=0
n=0; KL=-1
while [ $n -lt $MAXN ]; do
  echo "##T $(cut -d" " -f1 /proc/uptime) $(date +%s)"
  echo '##STAT'; awk '/^(cpu[0-9]* |procs_running |procs_blocked |ctxt |processes )/{print;next} /^intr /{print $1,$2}' /proc/stat 2>/dev/null | head -n 1104
  echo '##LOAD'; cat /proc/loadavg 2>/dev/null
  echo '##MEM'; head -n 129 /proc/meminfo 2>/dev/null
  echo '##NET'; head -n 259 /proc/net/dev 2>/dev/null
  echo '##DISK'; head -n 1025 /proc/diskstats 2>/dev/null
  echo '##VM'; grep -E '^(pswpin|pswpout|pgmajfault|pgscan|pgsteal)' /proc/vmstat 2>/dev/null | head -n 64
  echo '##SNMP'; cat /proc/net/snmp /proc/net/netstat 2>/dev/null | grep -E '^(Tcp|TcpExt):' | head -n 8
  echo '##SOCK'; head -n 8 /proc/net/sockstat 2>/dev/null
  if [ $(( (n * I) % FE )) -lt $I ]; then
    echo '##FS'; ( timeout -s KILL 3 df -P -l -T -k -x tmpfs -x devtmpfs -x squashfs -x overlay -x iso9660 2>/dev/null; echo "rc $?" ) | head -n 258
    echo '##FSI'; ( timeout -s KILL 3 df -P -l -i -x tmpfs -x devtmpfs -x squashfs -x overlay -x iso9660 2>/dev/null; echo "rc $?" ) | head -n 258
    KO=$( { timeout -s KILL 3 dmesg -x 2>/dev/null; echo "##RC $?"; } | awk -v L="$KL" '{if($0~/^##RC [0-9]+$/){rc=$2;next}if(!match($0,/\[ *[0-9]+\.[0-9]+\]/))next;s=substr($0,RSTART+1,RLENGTH-2);gsub(/ /,"",s);ts=s+0;if(ts>last){last=ts;ls=s}if(ts<=L+0)next;if(match($0,/Killed process [0-9]+ \([^)]*\)/)){x=substr($0,RSTART,RLENGTH);sub(/^[^(]*\(/,"",x);sub(/\)$/,"",x);gsub(/[^A-Za-z0-9._:@+-]/,"_",x);if(x=="")x="_";os[no%20]=s;oc[no%20]=substr(x,1,64);no++;next}if($0~/[Oo][Uu][Tt] [Oo][Ff] [Mm][Ee][Mm][Oo][Rr][Yy]|[Oo][Oo][Mm]-[Kk]ill|oom_reaper|Kill process/)next;if($0~/^[a-z]+ *:(emerg|alert|crit|err) *:/){ne++;if(ts>lt){lt=ts;lts=s}}}END{k=(no>20?no-20:0);for(i=k;i<no;i++)print "o",os[i%20],oc[i%20];if(no>20)print "on",no;print "e",ne+0,(lts==""?0:lts);if(ls!="")print "last",ls;if(L+0<0)print "f";if(rc!="")print "rc",rc}' )
    echo '##KMSG'; printf '%s\n' "$KO" | head -n 25; echo "b $(tr -cd '0-9a-f-' </proc/sys/kernel/random/boot_id 2>/dev/null | cut -c1-36)"
    KN=$(printf '%s\n' "$KO" | awk '$1=="last"{print $2}' | tail -n 1); [ -n "$KN" ] && KL=$KN
  fi
  ck; CB=$((CB + CK - L)); L=$CK
  if [ $((n % TE)) -eq 0 ]; then
    echo '##NETTOPO'
    for d in /sys/class/net/*; do
      x="${d##*/}"; [ "$x" = lo ] && continue
      s=$(cat "$d/speed" 2>/dev/null); [ -n "$s" ] || s=-1
      o=$(cat "$d/operstate" 2>/dev/null); [ -n "$o" ] || o=unknown
      p=0; [ -e "$d/device" ] && p=1
      m=-; [ -L "$d/master" ] && m=$(readlink "$d/master" 2>/dev/null) && m="${m##*/}"
      b=-; sl=-; a=-
      if [ -d "$d/bonding" ]; then b=$(cut -d" " -f1 "$d/bonding/mode" 2>/dev/null); sl=$(tr " " "," < "$d/bonding/slaves" 2>/dev/null); a=$(cat "$d/bonding/active_slave" 2>/dev/null); fi
      echo "i $x $s $o $p ${m:--} ${b:--} ${sl:--} ${a:--}"
    done 2>/dev/null | head -n 257
    echo '##BLK'; lsblk -P -b -o NAME,KNAME,PKNAME,TYPE,SIZE,MOUNTPOINT 2>/dev/null | head -n 513
    echo '##PS'; ps -e -o pid=,user:32= 2>/dev/null | head -n 20001
    echo '##UNIT'; timeout -s KILL 5 grep -H -m1 -E ':name=systemd:|^0::' /proc/[0-9]*/cgroup 2>/dev/null | awk -F: '{split($1,a,"/");p=a[3];if(p!~/^[0-9]+$/)next;x=substr($0,length($1)+length($2)+length($3)+4);n=split(x,b,"/");u="";for(i=1;i<=n;i++)if(b[i]~/\.(service|scope)$/){u=b[i];break}if(u=="")next;gsub(/[^A-Za-z0-9@._:-]/,"_",u);print p,substr(u,1,96)}' | head -n 20001
    ck; CC=$((CC + CK - L)); L=$CK
  fi
  if [ $(( (n * I) % P )) -lt $I ]; then
    echo '##PROC'; grep -H '' /proc/[0-9]*/stat 2>/dev/null | awk 'function e(  s,p,q,o,c,n,f,a,sp){if(cf!~/^\/proc\/[0-9]+\/stat$/)return;split(cf,a,"/");s=bf;sp=index(s," ");if(sp<2||substr(s,1,sp-1)!=a[3])return;p=0;while((q=index(substr(s,p+1),")"))>0)p+=q;o=index(s,"(");if(o<1||p<=o)return;c=substr(s,o+1,p-o-1);gsub(/[^A-Za-z0-9._:@+-]/,"_",c);if(c=="")c="_";n=split(substr(s,p+2),f," ");if(n<22)return;print a[3],f[12]+f[13],f[18],f[20],f[22],c,f[2],f[12],f[13],f[17],f[21],f[10],(n>=40?f[40]:"-"),f[1]}{k=index($0,":");if(k<2)next;fp=substr($0,1,k-1);if(fp!=cf){if(cf!="")e();cf=fp;bf=substr($0,k+1)}else bf=bf "_" substr($0,k+1)}END{if(cf!="")e()}' | head -n 20001
    echo '##IO'; timeout -s KILL 3 grep -H -E '^(read_bytes|write_bytes):' /proc/[0-9]*/io 2>/dev/null | awk '{split($1,a,"/");p=a[3];if(p!~/^[0-9]+$/)next;if(index($1,"read_bytes"))r[p]=$2;else w[p]=$2}END{for(p in r)if(p in w)print p,r[p],w[p]}' | head -n 20001
    ck; CP=$((CP + CK - L)); L=$CK
  fi
  if [ $((n % TE)) -eq 0 ]; then
    echo '##SELF'
    read -r x 2>/dev/null </proc/$$/stat && echo "s ${x##*) }"
    read -r x 2>/dev/null </proc/$PPID/stat && echo "p ${x##*) }"
    [ -z "$CKBAD" ] && echo "c $CB $CC $CP"
  fi
  echo '##END'
  n=$((n + 1))
  sleep $I
done
DVC_FM_CHECK_COLLECT_EOF
}
w "##CK collect $DUR"
lim "$DUR" bash -c "$(collect_src)" </dev/null >&3 2>/dev/null
w "##CK collect-rc $?"
w '##CK end'
exec 3>&-
echo "결과 파일: $OUT — 포탈 담당자에게 전해 주세요(scripts/focusmon-fixture.mjs 가 시험 픽스처로 바꿉니다)."

PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH
LC_ALL=C; export LC_ALL
echo '##BR 1'
echo "##BR os $(uname -s 2>/dev/null)"
#@@COMMON@@
P=$(command -v python3 2>/dev/null)
echo "##BR py $([ -z "$P" ] || "$P" -I -S -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])' 2>/dev/null)"
echo "##BR fio $(fio_ver)"
for f in /usr/local/sbin/dvc-disk-bench /usr/local/libexec/dvc/dvc_disk_bench.py; do if [ -r "$f" ]; then echo "##BR file $f $(sha256sum "$f" 2>/dev/null | cut -c1-64) $(stat -c '%u:%g:%a' "$f" 2>/dev/null)"; elif [ -e "$f" ]; then echo "##BR file $f unreadable -"; else echo "##BR file $f - -"; fi; done
for d in /usr/local/libexec/dvc /usr/local/libexec /usr/local/sbin /usr/local; do echo "##BR dir $d $(stat -c '%u:%g:%a' "$d" 2>/dev/null || echo -)"; done
for a in quick read write; do if sudo -n -l /usr/local/sbin/dvc-disk-bench $a >/dev/null 2>&1; then echo "##BR sudo $a ok"; else echo "##BR sudo $a no"; fi; done
# 측정 프로그램이 적어 둔 번호 · 시작 시각이 지금 프로세스와 같으면 도는 중 — 볼 수 없으면 모름
R=no; PF=/run/dvc-disk-bench.pid
if ! gone "$PF"; then if [ ! -r "$PF" ] || [ ! -r /proc/1/stat ]; then R=unknown; else while read -r p b; do case "$p$b" in ''|*[!0-9]*) ;; *) if [ -n "$b" ] && [ "$(born "$p")" = "$b" ]; then R=yes; fi ;; esac; done < "$PF"; fi; fi
echo "##BR running $R"
CS=$(conf_state); echo "##BR conf $CS"
if [ "$CS" = ok ]; then
  echo "##BR wsize $(write_gb)"
  for w in $(cfg write_dirs); do echo "##BR wdir $w $(dir_state "$w")"; L=$(left_bytes "$w"); echo "##BR left $w ${L:--}"; done
fi
T=$(disk_table); DN=$(echo "$T" | cut -d' ' -f1 | tr '\n' ' ')
disk_info "$DN"
echo "$T" | while read -r d w; do if [ "$d" = + ]; then echo "##BR cut $w"; elif [ -n "$d" ]; then echo "##BR disk $d $w"; fi; done
for d in $(os_disks); do echo "##BR osdisk $d"; done
busy_all | while read -r k v; do case " $DN " in *" $k "*) echo "##BR busy $k $v" ;; esac; done
echo '##BR end'

#!/usr/bin/env node
/**
 * scripts/focusmon-rhel-check.mjs — 서버 집중 모니터링 **실서버 확인 도구**(읽기 전용 셸 파일)를 만든다(v3.83.0 묶음 C ①②③).
 *
 * 왜: 접속 준비(v3.18.0) · 디스크 점검 자동 설치(v3.17.0) · 수집 스크립트(v2.976~)가 기대는 동작 — `sshd -T -C` 의 laddr · lport 꼴(OpenSSH 7.4),
 *   `sudo -n -l -U <계정> <명령>` 의 종료값(sudo 1.8.23), `script -qc`(util-linux 2.23), `timeout -k`(coreutils 8.22), requiretty · includedir · SFTP ·
 *   noexec — 을 **실제 RHEL 7 에서 본 적이 없다**(이 개발 환경 원문만). 사용자가 RHEL 7 서버에서 이 파일을 한 번 돌려 결과 파일을 주면
 *   `scripts/focusmon-fixture.mjs` 가 수집 원문을 시험 픽스처로 바꾸고, 판정에 쓰는 값들을 요약한다.
 *
 * 생성물: `packaging/tools/focusmon-rhel-check.sh`(손으로 고치지 않는다 — 시험이 생성 결과와 대조한다).
 * 수집 원문은 포탈이 실제로 보내는 스크립트(`server/src/focusmon/script.js scriptFor(2, 5)`)를 **그대로** 싣는다(사본을 두 벌 두지 않는다).
 *
 * 사용: node scripts/focusmon-rhel-check.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../server/src/util/isMainModule.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(ROOT, 'packaging', 'tools', 'focusmon-rhel-check.sh');
const EOF_COLLECT = 'DVC_FM_CHECK_COLLECT_EOF';

/** 확인 도구 본문(순수 — 수집 스크립트를 받아 만든다). */
export function buildCheckScript(collect) {
  if (typeof collect !== 'string' || !collect.length) throw new Error('수집 스크립트가 비었습니다');
  if (collect.includes(EOF_COLLECT)) throw new Error('수집 스크립트에 끝 표지가 들어 있습니다');
  const sha = crypto.createHash('sha256').update(collect).digest('hex').slice(0, 12);
  return `#!/bin/sh
# 서버 집중 모니터링 — 실서버 확인 도구(읽기 전용) · 생성물: scripts/focusmon-rhel-check.mjs — 손으로 고치지 마세요.
# 수집 스크립트 판본: ${sha}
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
w() { printf '%s\\n' "$*" >&3; }
# 한 줄 값(앞 120자 · 줄바꿈 · 탭은 공백) — 판 글자 · 설정 값만 싣는다
one() { tr '\\n\\t' '  ' | cut -c1-120 | sed 's/^ *//; s/ *$//'; }
TO=''; command -v timeout >/dev/null 2>&1 && TO='timeout -k 2'
lim() { s="$1"; shift; if [ -n "$TO" ]; then $TO "$s" "$@"; else "$@"; fi; }
w '##CK 1 ${sha}'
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
if command -v script >/dev/null 2>&1; then w "k script-qc $(lim 10 script -qc 'echo DVC-CHECK-RC=7' /dev/null </dev/null 2>/dev/null | tr -d '\\r' | grep -c 'DVC-CHECK-RC=7')"; fi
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
      w "k $k $(printf '%s\\n' "$T" | awk -v k="$k" 'tolower($1)==k{ $1=""; print; exit }' | one)"
    done
    for k in allowusers denyusers allowgroups denygroups; do w "k $k-count $(printf '%s\\n' "$T" | awk -v k="$k" 'tolower($1)==k{ n += NF - 1 } END { print n + 0 }')"; done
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
  w "k l-U-denied $UR $(printf '%s\\n' "$UE" | grep -v 'unable to resolve host' | grep -vc '^[[:space:]]*$')"
  RE=$(lim 10 sudo -n sudo -n -l -U root /bin/sh 2>&1 >/dev/null); RR=$?
  w "k l-U-root $RR $(printf '%s\\n' "$RE" | grep -v 'unable to resolve host' | grep -vc '^[[:space:]]*$')"
else
  w '##CK sshd'
  w 'k sshd-T -'
  w '##CK sudoers'
  w 'k includedir -'
fi
# 포탈이 실제로 보내는 수집 스크립트(주기 2초 · 프로세스 5초) 그대로 — 함수 안의 따옴표 heredoc(셸이 펼치지 않는다) · 표준 입력은 /dev/null
collect_src() {
cat <<'${EOF_COLLECT}'
${collect}${collect.endsWith('\n') ? '' : '\n'}${EOF_COLLECT}
}
w "##CK collect $DUR"
lim "$DUR" bash -c "$(collect_src)" </dev/null >&3 2>/dev/null
w "##CK collect-rc $?"
w '##CK end'
exec 3>&-
echo "결과 파일: $OUT — 포탈 담당자에게 전해 주세요(scripts/focusmon-fixture.mjs 가 시험 픽스처로 바꿉니다)."
`;
}

export async function generate() {
  const { scriptFor } = await import(path.join(ROOT, 'server', 'src', 'focusmon', 'script.js'));
  return buildCheckScript(scriptFor(2, 5));
}

// 진입 판정은 공용 util/isMainModule.js 하나(실제 경로 · 확장자 없는 진입 — 링크로 불리면 출력 없이 끝 코드 0 으로 끝나던 결함).
if (isMainModule(import.meta)) {
  const text = await generate();
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) { console.error(`${path.relative(ROOT, OUT)} 가 생성 결과와 다릅니다 — node scripts/focusmon-rhel-check.mjs 로 다시 만드세요.`); process.exit(1); }
    console.log('focusmon-rhel-check.sh 최신'); process.exit(0);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text, { mode: 0o755 });
  console.log(`썼습니다: ${path.relative(ROOT, OUT)}`);
}

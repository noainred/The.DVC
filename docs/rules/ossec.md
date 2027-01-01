# OS 보안 점검(`server/src/ossec/`) — 옮긴 불변조건 원문 · 회차 반영 상세

> 2026-12-12(반증 10회차)에 `server/src/ossec/CLAUDE.md` 가 디렉터리 상한(15,000B · `server/test/claudeMdSize.test.js`)에 닿아 절 둘을 **원문 그대로** 옮기고,
> 10회차 반영분의 상세를 여기에 둔다. 요약 · 지금 규칙은 그 CLAUDE.md 에 있다. 설치 · 제거 · 게스트 출력 · 스크립트 · 계정 판정 · 회차 끊김을 고치기 전에 읽을 것 — 되돌리지 말 것.
> 회차별 경위 · 재현 · 변이 수는 `docs/rules/audits.md` 'OS 보안 점검 디버깅' 절 · 설계는 `docs/design/os-security/README.md` §5-14.

## 목차

- 같은 계정의 다른 표기(main v3.131.3 · 2026-12-24) · 병합 — 회차 장치(16 · 17 · 19 · 20회차) × 표기 장부(2026-12-25 · 끝의 두 절)
- 단위 · 설치(`packaging/offline/`) — CLAUDE.md 에서 옮긴 원문(2026-12-12)
- 게스트 출력 · 스크립트 — CLAUDE.md 에서 옮긴 원문(2026-12-12)
- 반증 10회차 반영 상세(2026-12-12)
- 반증 14회차 반영 상세(2026-12-14 ~ 15) — SSH 거부는 비밀번호가 서버에 닿았을 때만 · SSH 비밀번호 한 번 · 일곱 도구(게스트 테스트 · 게스트 계정 추가) · CI 샤드 · root 단계 러너 의존
- 반증 13회차 반영 상세(2026-12-13) — 끝내는 신호 표 하나 · 잠금 자리 가장자리 · /dev 스윕 · 뺀 대상 목록 조각 · 회차 표지(C11) · 장부 가장자리 · 두 도구 장부 편입 · 정지 대상 선택 표지
- 반증 12회차 반영 상세(2026-12-13) — 포탈 전체 하나의 계정 장부 · 설치 잠금 root 전용 폴더 · 지난 판정 모델 · 큰 조회 조각 + 양보 · 정지 대상 선택 표지 대조(clientRef)
- 옮긴 원문(11회차 — 2026-12-12) · 반증 11회차 반영 상세 — 세 도구 공용 대상 준비 · 계정 장부 · 지난 판정 기준 · 시작 표지 · 아는 값 · 설치 잠금 · 포탈 계정 그룹 — 연결 상한 · 시작 표지 · 멈춤 감시 · 진단 · 세 도구 한 판정 코어 · 오류 갈래 · 항목 줄 한 번에 · 판정 칸 · 끊긴 회차 · 수명표 · 범위 알림 조각 · 예외 정리 · 도구 권한

## 단위 · 설치(`packaging/offline/`) — 옮긴 원문

- 보안 단위는 포탈과 다른 OS 계정 `vmportal-sec`(같은 계정이면 `/proc/<포탈>/environ` 으로 AUTH_SECRET 을 읽었다 — systemd 255 실측). 이미 있는 계정은 시스템 계정 · 로그인 셸 없음 ·
  같은 이름 그룹 · 그 그룹 · gid · uid 를 다른 계정 · 그룹이 쓰지 않음 · 구성원은 자기 자신뿐 · 포탈과 uid 다름일 때만(`vp_sec_account_ok` · 수는 10진).
  그룹만 남았으면 useradd 를 부르지 않음 · `--user vmportal-sec` 면 보안 단위를 깔지 않음 · 계정이 런타임 · 코드에 닿는지는 root 소유 `/usr/bin/test` 만 그 계정으로(`vp_sec_can_run` — `$PREFIX` 의 파일을 root 세션에서 돌리지 않음) ·
  못 깔면 포탈 단위의 네 줄을 빼고 지난 보안 단위를 끄고 지움 · `uninstall.sh --purge` 는 이 설치가 만든 계정만.
- 단위: StateDirectory(0750 · 소켓 0660 · 토큰 0640 · DB 0600) · 포탈 `SupplementaryGroups=vmportal-sec` · ProtectProc=invisible · ProcSubset=pid · 설정 폴더를 빈 tmpfs 로 · ProtectSystem=strict ·
  PrivateNetwork · AF_UNIX · 권한 0 · EnvironmentFile 없음 · `ConditionPathExists=` 진입점(옛 판 되돌림 뒤 재시작 반복 방지). root 가 서비스 계정 소유 폴더 안에 보안 폴더를 만들지 말 것.
- **런타임 · 앱 교체: 확인을 더하지 말고 경로가 지나는 자리를 없앤다** — `$PREFIX` 는 서비스 계정 소유라 도중에 이름을 갈아끼울 수 있다(1회차의 '한 번 더 확인' 은 18~20/20 뚫림).
  자리는 cwd 로 고정(`cd -P` + `pwd -P` 대조) · 복사 · 지우기는 root 0700 작업 폴더 `$PREFIX/.vp-install.*` 안에서 상대 경로로만 · 제자리 교체는 `$PREFIX` 바로 아래 이름의 `mv -T` 만 ·
  단계별 되돌리기(못 되돌리면 지우지 않고 알림) · 지난 작업 폴더는 알리기만 · 설정 이전도 `cd -P` 대조 뒤 `./파일`. `$PREFIX` 아래 두 단계 이상을 경로로 지우거나 복사하는 줄 금지(시험) · 전제: 부모는 root 소유.
  새 `$PREFIX` 는 umask 022(027 서버에서 0750 이라 영영 안 깔렸다) · 새 runtime 권한은 옛 권한 & 0755(없으면 0755).
- `chown -R` 은 `vp_chown_retry`(사라진 파일 하나로 설치가 끝나지 않게 · 남은 것은 find 로 판정 · 확인 불가면 멈춤).

- **정정(2026-12-12 · 반증 10회차 I L12)**: 위 원문의 '자리는 cwd 로 고정(`cd -P` + `pwd -P` 대조)' 와 '전제: 부모는 root 소유' 는 낡았다.
  이름으로 들어가기는 `vp_enter_child` 하나(이름 lstat 이 링크 아님 · 들어간 곳과 `..` 의 장치:inode — 경로 글자 `pwd -P` 대조 금지 · 6회차 `ossecDbg6I` 가 고정) · 설치 폴더에 다시 들어갈 때는
  `vp_cd_prefix`(장치:inode) · 설정 이전도 마디마다 `vp_enter_child` 뒤 `./파일`. 부모 소유는 전제가 아니라 **검사 후 거부**다(아래 D1).
- 반증 10회차 I(2026-12-12 — 상세 경위는 `docs/rules/audits.md` 10회차 절):
  - **위 길 판정(D1 · 사용자 결정 '거부 + 우회 인자')**: `vp_prefix_parent_ok` 를 `release-verify-lib.sh` 하나에 두고 install.sh · uninstall.sh 가 함께 쓴다(두 번째 정의 없음 — 시험).
    아무것도 바꾸기 전(**정정(13회차 I L13-7) — 지금 순서**: 꾸러미 확인 → lib → 잠금 → 위 길 판정 → 포탈 단위 링크 확인 → 계정 → 서명 확인 · 10회차 판은 위 길 판정 → 단위 링크 → 잠금 → 서명 → 계정이었다 — 아래 '- 순서:' 줄)에 한 번 · root 말고 바꿀 수 있으면 끝 코드 1 · `--allow-shared-parent` 일 때만 알리고 계속.
    첫 설치라 위 폴더가 없으면 가장 가까운 조상을 같은 규칙으로 보고 그 조상에 ACL(`ls -ld` 첫 칸 `+` · SELinux `.` 는 아님)이 있으면 판정 못 함(1). 바로 위 폴더는 sticky 여도 그룹 · 기타 쓰기 금지.
    자동 업그레이드는 install.sh 를 부르지 않고 엣지 배포는 `--prefix` 없이 기본 경로(시험이 고정) — 기본 `/opt/vmware-portal` 은 걸리지 않는다.
  - 잠금: `vp_install_lock`(root 전용 `/run` 자리의 `/run/vmware-portal-install.lock` · `flock -n` · 자리가 링크 · 일반 파일 아님 · 길이 root 전용 아님이면 열지 않음) — 설치 · 제거가 한 번에 하나(L1). flock 이 없으면 멈춤(닫히는 쪽).
    **정정(11회차 I-M1 · N1)**: 10회차 판은 잠금 파일을 0644 로 만들어 권한 없는 계정이 쥐면 설치 · 제거가 멈췄다 → 잠금 파일은 root 0600 · 판정은 연 fd(장치:inode · 잡은 뒤 경로 대조 · 세 번) ·
    root 0600 이 아닌 옛 파일은 그 잠금을 쥔 쪽만 지우고, 남이 쥐었으면 그 파일을 연 root 프로세스(실제 · 유효 uid)가 있으면 멈춤 · root 아닌 계정뿐이면 지우고 새로.
    **다시 정정(12회차 — 사용자 결정 'root 전용 폴더 안으로')**: 위 두 판(옛 자리 파일 · 옛 파일 처리 · root 보유자 판정)은 회차마다 새 결함을 냈다(L-1 권한 없는 계정의 su 쥐기 · L-2 세 실행 겹침 · L-3 하위 프로세스 fd 상속) →
    잠금은 `/run/vmware-portal-install/`(root 0700) 안 `install.lock` · 잡은 셸은 같은 스크립트를 자식으로 다시 실행해 기다리기만(자식 · 그 아래는 fd 없음) · 폴더 · 파일을 지우지도 옮기지도 않음 · 옛 자리 파일은 열지도 지우지도 않음 — 아래 '반증 12회차 반영 상세' · 신호 · 자리 가장자리는 '반증 13회차 반영 상세'.
  - 5) 소유 변경은 작업 폴더 `.vp-install.*` 를 넘기지 않는다(`vp_chown_install_tree` · L1). 교체 ④ 도중 신호면 지금 상태를 알리고 128+신호로 끝냄(L13 — 되돌리지 않음).
  - 단위는 `vp_unit_render`(같은 폴더 임시 파일 + sed 한 번 + `mv -f -T` — 실패하면 이전 단위 그대로 · L8) · 자리가 링크(mask)면 쓰지 않음 · 지난 단위 지우기는 일반 파일만(L7) · 포탈 단위 mask · 꾸러미 손상은 맨 앞에서 멈춤 ·
    보안 단위를 포탈 단위보다 먼저 렌더(실패하면 깔지 않은 것으로 · 지난 보안 단위도 끄고 지움) · 설치 끝에 보안 단위 is-active 를 보고 알림(L9) · 막히면 처음 막힌 마디를 알림(L10 · `vp_sec_first_block`).
  - `--prefix` 거부 추가: 링크(L5) · 단위가 가리는 자리 `/home` · `/root` · `/run/user` · `/tmp` · `/var/tmp`(`vp_prefix_unit_visible` — ProtectHome · PrivateTmp · systemd.exec(5) · install.sh 전용 —
    `vp_check_prefix` 는 uninstall.sh 와 글자 그대로 같아야 해서 넣지 않음). 화면 안내 `mode.js installPrefixUnitVisible` 이 같은 규칙(셸 함수와 대조 시험 — `ossecDbg10S` 메인 절).
  - uninstall.sh: 맨 앞(서비스 중지 전)에 설치본 확인 — 아니면 끝 코드 1 · `--force`(설치 폴더는 어떤 경우에도 설치본일 때만 지움)(L4) · 자리 고정(`vp_enter_child`) 뒤 그 자리에서 다시 확인하고 비움 ·
    빈 폴더는 같은 장치:inode 일 때만 rmdir(L2) · `vmware-portal-keys` 링크 · 빈 도구 폴더까지 지우고 '유지' 와 '제거' 를 함께 알리지 않음(L3).
  - `--purge`(사용자 결정 '만든 계정만 지움'): install.sh 가 포탈 계정을 새로 만들 때 설명 칸에 'VMware Portal service' 표지 · `vp_purge_marked_user` 하나(보안 서비스 계정과 판정 코어
    `vp_account_made_here` 공유) · 표지 없는 계정은 지우지 않고 알림 · 남은 빈 그룹 정리(실기 6 · L6).
  - 통째 실행 시험 `server/test/ossecDbg10I.test.js`(D2 — 사설 이름공간 + tmpfs 루트 + chroot · 대역 10개 · `env -i` · 표지 파일 없으면 아무것도 안 함 · 매 실행 뒤 호스트 `/` · 마운트 · `/etc` · `/etc/passwd` 그대로 단언) — CI root 단계.

- (옮긴 원문 13회차 — `server/src/ossec/CLAUDE.md` 상한) 소켓 경로 stat 이 bigint 만인 이유: 숫자형 stat 은 realpathSync 와 공유 statValues 를 써 뒤의 모듈 경로가 링크를 풀지 않았다.

## 게스트 출력 · 스크립트 — 옮긴 원문

- 게스트 출력(`gpu/guestops.js`): /tmp 에 직접 두지 않고 전용 폴더에 — 이름이 명령줄에 보이기 **전에** `MakeDirectoryInGuest` 로 만들고 실행 줄은 확인만(`linuxRunLine` — 진짜 폴더 · 링크 아님 · 우리 소유 · chmod 700) ·
  안 되면 '있으면 우리 것인지 확인 · 없으면 `mkdir -m 700`'(`outDirFallback`) · 113 이면 읽지 않음 — 실행기만 결과(`out-blocked`) · 다른 호출처는 던짐(`blockedAsResult`) · 우리 것이 확인된 폴더만 지움(정리는 로그아웃 전 — `holdLogout`).
  옛 `set -C` 는 FIFO 를 막지 못했다(위조 통과 재현). `MakeDirectoryInGuest` · Windows 줄(`/s /c "…"`)은 실기 미검증.
- 스크립트(`script.js`)는 고정 — 끼우는 값은 회차 표지 하나 · 읽기 전용 · 파일 본문 · 암호 해시 · 키를 내보내지 않음 · 줄마다 `timeout 20` · 잠금은 남이 먼저 못 만드는 곳에만(root /run · 자기 HOME) ·
  rpm 은 끝났을 때만 · 포트 칸은 '-' 로 늘 · POSIX sh · ASCII · os-release 를 source 하지 않음. /etc/shadow 빈 줄은 계정 아님 ·
  faillock: `\` 줄 이음 · `#` 뒤 버림 · sshd · login 의 include 사슬에 잠금(보통 파일만 · nolock/chain_unread) · 파일끼리 다르면 느슨한 쪽(deny 없으면 conf 값) · conf 는 수인 마지막 줄 · 수 뒤 글 · 딴 `conf=` 는 못 읽음 · rsyslog · syslog-ng 의 514 는 r-서비스 아님(`-ltnp`) · awk 정규식 안에 `[/]` 금지.
  Windows: .bat 이 `.ps1` 을 `-ExecutionPolicy Bypass` 로(그룹 정책이 막으면 '실행 정책' 못 읽음) · PowerShell 도우미 이름은 `Ossec` 접두(별칭이 함수보다 앞선다 — `RV` 가 `rv` 에 가려졌다).

## 반증 10회차 반영 상세(2026-12-12)

경위 · 재현 · 변이 수는 `docs/rules/audits.md` 'v3.87.4 OS 보안 점검 디버깅 10회차' 절.

### 보안 서비스(`service/`)
- **연결 상한**(S10-1): `MAX_CONN = RUN_VC_PARALLEL × CONFIG_RANGES.concurrency.max + CONN_SPARE(32)` = 96. 실행기 최대 동시 수(64)보다 작던 32 가 회차를 '응답 없음' 으로 멈췄다
  (일꾼 64 에서 942건 실패 재현). 넘는 연결은 끊지 않고 받기를 멈춘 채 **기다리게** 한다(줄 128 · 4초 — 포탈 health 시한 5초보다 짧게) · 줄이 넘치거나 기다림 시한이면 끊되
  세고 로그(1분에 한 줄) · `health.conn`(관리자 판본) · 요청 읽기 시한 `REQUEST_READ_MS` 15초. 시험이 부등식(실행기 상수 = 계약 상수) · fd 예산을 고정.
- **시작 표지**(남긴 것 4): 토큰 확인 · 남은 소켓 확인 · 지우기 · 듣기는 `start.lock` 폴더를 mkdir 한 번으로 **잡은 쪽만**(`main.js withStartLock`) — 죽은 소켓이 남은 채 둘이 같은 순간
  뜨면 20번 중 6번 둘 다 떴다. 30초 넘은 표지는 이름을 바꿔 치움 · 10초 기다려 already-running(끝 코드 3). 첫 설치의 토큰 겹쳐 쓰기 틈도 같이 막힌다.
- **멈춤 감시**(S10-5 · `service/stallWatch.js`): 워커 스레드가 단조 시계 심박(Atomics)을 봐 60초 넘게 없으면 stderr 한 줄 + SIGKILL → 단위 `Restart=always` 로 다시 뜸(실기 미확인 —
  `RestartPreventExitStatus=3` 은 SIGKILL 과 무관). 감시 자신의 차례도 늦었으면(통째 멈춤 · SIGSTOP) 판단하지 않는다. main 진입점에서 켠다.
- **진단**(S10-3 · `main.js createDiag`): status 없는 오류 · 거부 · too-large · 정리 · 다시 판정 실패를 세고 같은 종류는 1분에 한 줄(`[ossec] 뜻밖의 오류(호출 X): 코드 — 첫 줄`) ·
  `health.errors`(관리자 판본). 라우트는 500(503 제외)이면 `[ossec] 라우트 …` 한 줄 — 응답에 원문을 싣지 않는다.
- 감독기(S10-4): 묻는 중 표지 `st.probing` — reconcile · spawnChild 가 본다(남의 서비스 무응답 때 둘을 띄웠다).
- 노트 상한 `RUN_NOTE_MAX` 1600 — 실행기 최악 1,245자(`ossecDbg10R` 이 예산 ≤ 상한을 고정 · 노트를 더하면 둘을 함께 본다 · 넘으면 서비스가 끝을 조용히 자른다).
- 실패 코드 글(`FAILURE_TEXT`): `guest-perm` · `guest-xfer` · `vm-stopped` 추가 · `vc-nobasis` · `acct-unconfirmed` 에 '30분 뒤 첫 주기 점검이 한 번 다시 확인'.

### 판정(`judge.js` · `parse.js`) — 끊긴 출력(D1 · C5)
- `NEED_FIELDS`(18항목 전부): 판정에 쓰는 칸이 하나라도 없으면 못 읽음(END 가 있어도). L-AC-03 은 pam_deny 가 빈 값이면 conf_deny 도 필요(`needFieldsOf`).
- '칸 없음 = 기본값 · 꺼짐' 으로 추론하는 항목은 카탈로그 전수에서 L-AC-03(nolock 없음 = 잠금 있음 · deny 없음 = 기본 3회) · W-RD-01(정책 칸 없음 = 로컬 값 · deny 없음 = 켜짐) 둘뿐 —
  `ABSENT_DEFAULT_CHECKS` · `parsed.end !== true` 면 판정하지 않는다. 나머지는 한 줄 표지값(W-AC-04 'absent' · L-SV-01 '-' · W-SV-01 registry+absent · W-AV-01 mode)이라 끊김에 안전.
- 줄바꿈 없이 끝난 마지막 **항목 줄**(V · E · N)은 버림('lockout 10' 이 'lockout 1' 로 잘려 통과). H · END 줄은 둔다.
- 칸이 모자라 못 읽은 수명 항목은 칸을 저장하지 않고 다시 판정하지 않는다.
- 시험(`ossecDbg10S`): 온전한 출력 14가지를 글자 경계 전부(5,000곳+)에서 잘라 거짓 통과 · 실패 · 해당 없음 0 · **NEED 명세는 시험에 따로 적어** 모듈 값과 대조(모듈 값으로 짠 대조는 칸을 뺀 변이를 통과했다) ·
  칸 이름이 스크립트에 있는지(Linux `V <id> <칸>` · Windows `'<id>' '<칸>'`).
- L-FS-02(사용자 결정): 그룹 읽기(040)는 root · shadow 그룹일 때만 · 그룹 칸이 없으면 못 읽음 · GNU stat 의 UNKNOWN 그룹에 읽기가 있으면 실패(보수적).
- W-PT-02(S10-7): 빌드 번호는 10진 3~6자리만 · 제품 종류 1 · 2 · 3 밖이면 '제품 종류 값을 모름(n)' — `lifecycle.windowsEol` 도 같은 규칙.

### 스크립트(`script.js`) — 항목 줄 한 번에(D1)
- Linux: `o` 는 모으기만(`Q`) · 항목 무리마다 `fl` 이 printf 한 번. Windows: `OssecOut` 은 StringBuilder 에 모으기만 · `OssecFlush` 가 `[Console]::OpenStandardOutput()` 에 Write 한 번
  (`Console.Out` 은 자기 버퍼 크기로 쪼개 내보낸다). 출구 덫 · finally 에서 남은 줄을 내보내지 않는다 — 포탈의 대상 시한으로 읽다 끊기거나 kill 되면 끊긴 항목은 통째로 빠진다.
  재현: 반증 `d1_partial` dash · bash 40/40 → 0/40 · strace 로 OSSEC1 을 실은 write 수 = 덩어리 수.
- 사슬 걷기(faillock include)는 awk `system("test -f …")` 를 쓰지 않는다 — 셸이 만든 보통 파일 목록 `RL`(`/etc/pam.d/*` 와 그 줄의 절대 경로 한 단계)만 읽는다.
  SIGCHLD 무시로 띄워지면 bash + mawk 의 system() 이 -1 이라 모든 파일이 '못 읽음' 이었다. 목록 밖 경로(둘째 단계 · `./x` · 하위 폴더 · 점 파일)는 못 읽음(타협 — 거짓 통과 · 실패가 아님).
- Windows 실행 파일은 절대 경로(`.bat` 의 `"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"` · secedit · 감시 도우미) · OS 보안 호출만 `GuestProgramSpec.workingDirectory = C:\Windows\System32`
  (L4 — cmd 는 이름만 준 실행 파일을 작업 폴더에서 먼저 찾는다 · 실기 미확인 · C: 가 아닌 설치면 실패할 수 있음).

### 실행기(`runner.js`) · 계정 판정(`acctGate.js`)
- **세 도구 한 판정 코어**(D2 · 사용자 결정): `acctGate.createAcctRun` 을 OS 보안 실행기 · OS 판별(`inventory/osScanner.js`) · 게스트 조사(`security/guestScanScheduler.js`)가 같이 쓴다 —
  상태 기계(`createAcctBook`) · 계정 문 · 확인 · 디스크 기록 갈래 · 메모리 식힘(세 도구 공용) · 주기 판단 · 다시 로그인 규칙. 예전 두 도구는 확인 없는 '연속 3회' 차단기로 같은 기록
  (`acct|<vCenter>|<계정>`)을 써서 일부 VM 만 거부하는 환경에서 그 vCenter 의 OS 보안 주기 회차까지 무기한 멈췄다. 도구별로 판정을 복제하지 않는다.
- 기록 갈래(`acctStopKind`): vc-only(그 vCenter 에서 통한 적 없이 연속 3) · unconfirmed(확인하지 못함 · 옛 판 두 도구의 '연속 N회') · account(확인해도 거부 · 어디서도 안 통함 · 모르는 글 — 보수적).
- soft 기록(vc-only · unconfirmed)은 멈춘 지 30분(`SOFT_RETRY_AFTER_MS`) 뒤 첫 **주기** 실행이 **한 번** 다시(사용자 결정 '다음 주기에 한 번 다시') — 그 vCenter 는 첫 통함까지 대상을
  하나씩(probation — 추가 거부 ≤ 3) · 다시 멈추면 `RETRY_SPENT_MARK` 를 달아 수동 회복 · 확인된 끊김(account)은 soft 로 덮어 낮추지 않는다. 기록 파일을 못 읽는 동안은 계정 기록을 보지 않는다
  (VM 단위 탐침이 판정). probation 은 거부 아닌 오류(Tools · 시한)에는 열리지 않는다(타협 — 그 vCenter 는 끝까지 하나씩 · 잠금 쪽으로 보수적) · 수동 회차에는 probation 이 없다.
- 자동 재시도 예외는 위 하나와 **세션 끊긴 vCenter 의 다시 로그인 한 번**(D4 — fault `NotAuthenticated` 만 · 등록부 다시 읽음 · 위임 · 끔 · 점검중 · vCenter 인증 정지면 안 함 ·
  끊긴 대상 · 남은 대상은 결과를 넣지 않고 노트 · 다음 회차에 앞으로) 둘뿐(authGuard 규칙).
- 계정 전체 끊김은 그 회차가 그 계정으로 돌 예정이던 vCenter 전부에 기록(D5 — `planAccounts` · 예전 4/8). 계정 키 단위 기록 하나는 고르지 않았다 — 기록 id 에 소금 없는 비밀번호 파생 해시가 들어간다.
- 수동 전체 회차는 VM 단위 정지 대상을 기본으로 **건너뛴다**(실패 코드 `vm-stopped` · 사용자 결정 '정지 VM 은 기본 건너뜀' — 수동 전체마다 거부 VM 수만큼 거부가 쌓였다) ·
  `retryStopped`(라우트 `req.body.retryStopped === true` · 화면 '정지 대상도 다시 시도')일 때만 맨 뒤에 시도 · 고른 대상 회차는 건너뛰지 않는다. OS 판별 · 게스트 조사의 수동도 이제 30분 식힘(한 코어의 결과).
- 등록부는 vCenter 시작 때 + 도는 동안 60초마다 다시 본다(L1 — 끔 · 위임 · 점검중이 되면 남은 대상을 시작하지 않음 · `vcPaused` 노트 · 감지 지연 ≤ 60초).
- 오류 갈래(L2 · `guestops.guestErrorKind`): guest-perm(NoPermission · GuestPermissionDenied) · guest-xfer(포탈 ↔ ESXi 전송 단계) · vc-session · tools · error — 출처 표지 · fault 타입이 먼저, 문구는 좁게.
  갈래마다 첫 3건 로그(이름 60자 · 사유 160자 · 토큰 가림) · 노트 '실행 실패 n대(상위 2)'. VM 단위도 `authStopFor`(탐침 규칙)로 묻고 못 읽음 정지는 결과를 넣지 않는다(L3).
- 관리자 참조(L5 · `guestManagerRefs`): vCenter 를 시작할 때 한 번 얻어 게스트 작업 · 확인 호출에 넘긴다(moref 꼴 검사 — 아니면 예전처럼 조회).
- `VC_PARALLEL` = `config.js RUN_VC_PARALLEL`(C1 — 서비스 연결 상한 산수와 한 값).

### 회차 끊김 · 주기(C2)
- `runs.cut`: 서비스가 `last-schedule` 의 `runningId`(null 또는 id 형식 — 아니면 400)를 받으면 끝 기록 없는 다른 회차를 닫는다(finished = 마지막 결과 시각 · done = 받은 결과 수 ·
  note = `CUT_NOTE` · cut = 1) — 칸이 없으면(화면 보기) 닫지 않고, 시작 1분 안(`CUT_MIN_AGE_MS`)은 닫지 않는다(늦게 닿은 확인이 막 시작한 회차를 닫는 경합). begin 도 같은 꼴로 닫는다.
- 실행기가 멈춘 회차(`run.halt` — 응답 없음 · 설치 필요 · 길 바뀜 · 뜻밖의 오류)는 끝 기록에 `halted: true` → cut.
- `scheduleDue` · `nextScheduledAt` 의 `recentScheduled`(주기 회차 최근 2개): 그 슬롯의 주기 회차가 0개면 돎 · 1개이고 끝 기록이 없거나 cut 이며 따라잡기 창 안이면 **한 번 더** · 2개 이상이면 안 돎(`SLOT_RUNS_MAX`).
- 포탈 업그레이드 대기 목록(`upgrade/manager.js restartBlockers`)에 도는 OS 보안 회차(`runningOssecRuns`).
- 남긴 것: 응답 없음 한 번으로 회차를 멈추는 `STOP_RUN` 은 그대로(짧은 health 재확인은 하지 않음 — 연결 상한을 고쳐 잘 닿지 않는 길 · 멈추면 cut 으로 슬롯 한 번 더).

### 수명표(`lifecycle.js`) · 매일 다시 판정
- 내장 표는 제조사 문서와 대조(2026-12-12 · `verified='partial'` · `BUILTIN_LABEL` 하나를 출처 글 · 근거 글이 씀) — 줄마다 출처 URL · 대조일 · 'URL 받지 못함' · '다시 대조 못 함' 주석.
  더함: Rocky · AlmaLinux 10 → 2035-05-31 · Debian 13 → 2030-06-30(LTS 끝) · Ubuntu 26.04 → **2031-04-30**(release-cycle 'May 2031' · 릴리스 노트 'April 2031' 이 어긋나 이른 쪽 — 늦은 쪽이 틀리면 한 달 거짓 통과).
  고침: Ubuntu 22.04 · 24.04 → 5월 31일(예전 6월 30일 — 늦은 쪽이라 거짓 통과 쪽 오류). 넣지 않음: RHEL 10(정비 지원 종료일 확인 못 함 — 못 읽음). 대조 못 한 줄: RHEL 7 · CentOS 7/8 · Debian 9.
- 다시 판정(사용자 결정 '매일 다시 판정'): `scheduleRejudge(kind)` 하나(코어 · 조각 · 양보 · 트랜잭션 공유)의 기준 시각을 **그 차례의 지금 시각**으로 — 차례는 표 바뀜 · 기동 · `maybeDailyRejudge`(10분마다 확인 · 24시간).
  끝난 차례의 시각은 kv → `health.lifecycleBasisAt` · 현황 `lifecycleBasisAt` · 항목 `lifeBasisAt`(예외가 얹혀도 원래 항목으로). 90일 패치 항목 · 기록 · 지난 판정 · 수집 시각은 그대로.
  업그레이드로 서비스가 다시 뜰 때 기동 차례가 새 표로 저장된 결과를 다시 판정한다(v3.78 칸 없는 저장분만 다음 점검까지).

### 범위 알림 조각(C3 · S10-10)
- 실행기 `presenceChunks`(256KB · 5000개) · 조각마다 `part`(0부터) · 마지막이 아닌 조각에 `more` · 한 조각이 거부되면 그 vCenter 의 남은 조각은 보내지 않음.
- 서비스는 (회차 · vCenter) 마다 모았다가 마지막 조각에서만 범위 밖을 표시(보류 10분 · 열쇠 200 · 대상 20만) · `part` 로 차례 대조 — 앞 조각을 잃었으면(보류 시한 · 서비스 재시작) 이번에 표시하지 않고 `incomplete`.

### 설정 · 라우트
- 예외 정리(S10-6 · 사용자 결정): exception-add 가 기한이 지난 지 30일(`EXCEPTION_EXPIRED_KEEP_DAYS`)이 **넘은** 예외를 먼저 지우고 상한을 본다(딱 30일은 남김) · 지운 수는 서비스 응답 → 라우트 응답 `prunedExceptions` · 감사 로그 detail
  (설정 문서에는 싣지 않음) · 현황 `limits.exceptionKeepDays`. 빼기(exclusion)는 그대로(결정 24).
- **도구 권한**(X-1 · 높음): `routes/api/osSecurity.js` 의 등록 경로 10개 모두 첫 게이트가 `toolsPerm = requirePerm('tools')` — 조회 네 경로(`/tools/os-security` · `/checks` · `/runs` · `/service`)가 빠져
  도구 권한 없는 viewer 가 200 을 받았다(다른 /tools 372 경로는 403 · 설계 결정 3 '도구 권한 + 법인 범위'). 설치 필요 503 보다 먼저 본다. 시험이 가짜 api 로 등록 경로 전부의 첫 게이트와 소스의 등록 줄 수를 대조.
- 현황 `byVcenter[].busy`(S10-9 — 화면 '겹침' 열).

## 옮긴 원문(11회차 — 2026-12-12 · `server/src/ossec/CLAUDE.md` 상한 때문에)

- `supervisor.js`: 단위면 부르기만 · 자식 환경은 `childEnv` 의 고른 이름만(process.env 를 펼치지 말 것) · 끝 코드 3 이면 남의 것을 쓰고 1분마다 확인 · SIGTERM → 1.5초 → SIGKILL ·
  걸린 자식은 health 3번 연속 무응답에 SIGKILL 후 재기동 · `OSSEC_PARENT_PID` · 1분마다 `reconcile`(mock 이 아니면 끝내고 다시 띄우지 않음) · 끝남은 exit · close · (pid 없는) error 중 처음 하나만.
- id: vCenter id 는 등록부와 같은 규칙(`VC_ID_RE` — 1~128자 · 제어 문자만 거부) · 대상 id `vm|<idPart(vCenter id)>|<instanceUuid>`(안전 글자 밖 %XX · 짝 없는 대리 문자 %uXXXX).
- 설치 안내(`installHint`): `canWriteOf` 판본에만 · `supervisorStatus` 에 싣지 않음 · install.sh 가 거부할 배치(앱 자리 · 설정 폴더 · 계정 · 포트 · 경로 `installPrefixOk` · 포탈 계정이 `SEC_USER`)면
  명령 없이 `why` 만 · 4000 이 아니면 `--port` · 경로는 `shellArg`.
- 서비스 폴더(`ossecDirFor`): 단위 `OSSEC_DIR`(StateDirectory `/var/lib/vmware-portal-sec`) · 자식 `CONFIG_DIR/ossec`(자식에 OSSEC_DIR 를 넘기지 않음).
- 시작하지 못함(begin 전): `registry-unreadable` · `creds-unreadable`(데모 제외) · `no-targets`(회차를 만들지 않음 — 범위 알림은 보냄 · 주기는 슬롯마다 한 번 `presenceSlot`).
- 후보에서 뺌: 꺼진 VM · 뺀 대상 · 끈 vCenter · 고른 대상 밖 · 위임 · vCLS 시스템 VM(`isSystemVm` → `skipped.system`).

## 반증 11회차 반영 상세(2026-12-12)

경위 · 재현 · 변이 수는 `docs/rules/audits.md` '반증 11회차 · 수정' 절. 사용자 결정 4건: 끊긴 회차는 지난 판정 기준에서 뺌 · 수동에도 probation · 게스트 조사 계정 단위 장부 · 화면 확인 시계 36초 이어 읽기.

### 보안 서비스 · 판정(S)
- **지난 판정 기준(S11-1 · 결정 a)**: 주기 회차가 시작할 때 바로 앞 주기 회차가 끊겼고(cut) 그 시작이 `CATCHUP_MS`(3시간) 안이면 `runs.resume_of` 에 적는다(보안 서비스가 스스로 가림 — 실행기 계약 그대로).
  지난 판정 계산은 `handlers.js prevBasisOf` 하나 · 예외 얹기는 `itemsOf` · `prevItemsOf` 둘 — 현황 delta · 항목별 · 항목 상세 · 대상 상세 · 못 읽은 대상의 지난 판정이 같은 기준.
  응답 칸: 이력 `cut` · `basis` · 대상 `prevAt` · 회차 `resumeOf`. 끊긴 회차의 결과 자체 · 수동 회차 · 다음 주 회차는 그대로. 3만 대상 성능: 적재 평균 그대로 · 조회 경로에 행마다 더한 일 없음.
- **다시 판정 기준 시각(S11-2)**: `max(차례 시각, 행의 수집 시각)` — 차례 도중 들어온 더 새 수집을 이른 기준으로 덮어 '지남' 을 '통과' 로 되돌리지 않음(시계 역행 기동 차례 포함).
- **시작 표지(S11-3)**: `service/startLock.js` 하나 — 표지에 쥔 pid · 그 프로세스가 죽었으면 바로 치움 · 30초 넘음 · 30초 넘게 미래(시계 역행)도 치움 · 표지를 못 잡은 시한은 `start-lock-busy` **끝 코드 1**
  (단위 `RestartPreventExitStatus=3` 이 '다시 띄우지 않음' 으로 읽는 3 은 살아 있는 서비스가 소켓에 답할 때만) · 치우기 실패에 헛돌지 않음 · 놓을 때 자기 표지만.
  교훈: 단위가 뜻을 정한 끝 코드는 확인된 사실에만 쓴다(시한 · 모름은 1).
- **다음 예정(S11-4)**: `isCutRun(r, runningId)` — 지금 도는 회차는 끊긴 회차가 아니다 · 설정 조회 라우트는 서비스에 묻기 전에 실행기 상태를 넘긴다.
- **아는 값만(S11-5)**: W-RD-01 `regKnown` · L-AC-03 `LOCK_MODULES` · L-SV-01 `CLEARTEXT_PORTS`(두 목록은 스크립트와 대조 시험) · 코드 → 글 표는 `textOf`(Object.hasOwn — `constructor` 류 코드도 '실행 실패'). L-SV-01 의 모르는 낱말('8080')은 이제 못 읽음(예전 실패).
- 실패 글 `vc-nobasis-spent` · `acct-unconfirmed-spent`(C6 — '다시 시도해도 거부' · 주기는 더 시도하지 않음 · 계정을 고친 뒤 30분 뒤 지금 점검).

### 실행기 · 계정 판정(R)
- **대상 준비 공용(R11-M1)**: vCLS 제외 `isSystemVm` · Windows VM 에 Linux 공용 계정 안 씀 `guestCredsOf` · vCenter 안 차례 섞기 `shuffleTargets` · VM 단위 판단 `vmStopOf` 를 `acctGate.js` 에 두고 세 도구가 쓴다
  (OS 판별 · 게스트 조사에 완충이 없어 그 기록이 OS 보안 주기 회차를 멈췄다). 게스트 조사는 고르는 VM 그대로 · 차례만 섞음 · 작업 계정에는 Windows 규칙 없음.
- **기록 판단(L1 · L2)**: 주기의 기록 판단은 보기만(`peek`) · 통함은 같은 암호의 기록만 지움(같은 이름 · 다른 암호가 주기마다 3번씩 거부를 되풀이했다) ·
  그 vCenter 의 '통함 없는 거부' 를 실행 · 도구를 가리지 않고 셈(`vcLanes` · 30분 창 — 멈춤을 당기기만) · 다시 시도의 한 번에 하나는 프로세스 하나 · `RETRY_SPENT_MARK` 는 다시 시도가 다시 멈췄을 때만.
- 화면의 '정지 대상도 다시 시도' 는 다음 전체 지금 점검 한 번(202 로 시작하면 풂 — 11회차 W11-1).
- **결정 ①** 수동 회차에도 probation(`manualProbation` — soft 기록이 있고 멈춘 지 30분 지난 vCenter 는 첫 통함까지 하나씩 · 고른 대상 회차도 같은 규칙 · 확인된 끊김 account 는 해당 없음).
- **결정 ②** 게스트 조사는 같은 계정을 쓰는 작업들이 `createAcctRun` 하나를 함께 쓴다(장부 둘 — 공용 계정 · 작업 계정 · 장부 수명 30분 창 · 작업 계정은 같은 vCenter · 계정 키의 작업 무리에 기록을 함께).
- **계정 잠금 상한(한 계정 키의 게스트 거부)**: 어디서도 안 통함 vCenter 1곳 3 · 둘 이상 4 · 게스트 조사 같은 계정 작업 J 개 4(예전 3J) · 처음 멈춤 `max(3, 동시 수 + 2)` + 확인 1~2 ·
  다시 시도(주기 · 수동) vCenter 당 ≤ 3 · 세션 다시 로그인 추가 0 · 예외 둘 겹침 3 · 세 도구가 서로 다른 vCenter 에서 함께 시작하고 계정이 어디서도 안 통하면 장부마다 4(최악 12 — 계산값 · 남긴 것).
- 게스트 작업(K1 · L7): 게스트가 계정을 받아들인 뒤의 오류(`logonAccepted` · 전송 실패)는 통함으로 봄 · 끝나지 않은 대상은 시한 판정이 먼저 · 크기 0 의 받기 실패는 빈 출력으로 분류에 맡김 · 받기 요청 자체 실패는 `error`.
- L-AC-01: awk 가 읽은 줄이 0 이면 `E L-AC-01 fail`(못 읽음 — gawk 처럼 END 만 돌아 0 으로 통과하던 길). 노트 최악 1,323자(예산 1400 ≤ `RUN_NOTE_MAX` 1600).

### 설치 · 제거(I)
- L1 조상 ACL 은 링크를 푼 대상(`ls -ldL` — 매달린 링크는 거부) · L2 `vp_portal_account_ok`(맨 앞 — 계정이 있으면 같은 이름 그룹 필요 · 없으면 같은 이름 그룹도 없어야 · 그룹만 남았으면 멈추고 groupdel 안내) + `useradd --user-group` ·
  L3 `vp_purge_keep_uid0` 가 표지 판정 앞(uid 0 은 이름과 무관하게 지우지 않음) · L4 `VP_PKG_FILES`(build-package.sh 가 늘 넣는 설치 파일 전부 맨 앞 확인 — 시험이 목록 대조) ·
  L7 `vp_unit_tmp_sweep`(남은 단위 임시 파일 — 렌더 전 · 제거 때) · `vp_sel_spec`(semanage 규칙 '.' → '\.' · 예전 규칙도 지움) · 잠금 N1(위 정정).
- 동작 변화(메인 수용): 계정 없이 같은 이름 그룹만 남은 서버는 설치가 멈춘다(보안 서비스 계정 규칙과 같음 — 대안 재사용 `useradd -g`).

## 반증 12회차 반영 상세(2026-12-13)

경위 · 재현 · 변이 수는 `docs/rules/audits.md` '반증 12회차 · 수정' 절. 12회차 반증의 중간 넷(S12-1 · R12-M1 ~ M3)은 모두 11회차 수정이 만든 것이었고, 계정 판정 · 설치 잠금은 회차마다 고친 줄이 새 결함을 만들어
루트 규칙대로 **구조를 다시 설계**했다. 사용자 결정 5건: 포탈 전체 하나의 장부 · 설치 잠금 root 전용 폴더 · 3만 대상 조회 조각 + 양보 · 정지 대상 선택은 서버가 돌려줌 · 거부 상한 4 유지.

### 계정 판정 — 포탈 전체 하나의 장부(R)
- **장부**: 계정 키(`acctKeyOf`)마다 프로세스에 하나(`acctGate.js` LEDGER) — 세 도구 · 모든 실행이 같은 장부. **실행**은 장부에 붙는 손잡이(`createAcctRun` — 실행 문(동시 수) · 세션 공급자 · 기록 쓰기 · manual · `close()`).
  **마당** = 그 계정에 붙은 실행이 하나라도 있는 동안 — 마지막 실행이 close 하면 끝나 vCenter 셈 · 장부 안 멈춤 · 줄을 지우고, 근거 없음(통함으로만 지움) · 굳은 끊김 · 근거는 이어 간다(시각이 아니라 상태로 정리 — 11회차 30분 창 경계 R12-K1 이 없어짐).
- **셈**: vCenter 멈춤은 **서로 다른 VM 수**(같은 VM 의 되풀이 거부는 한 번 — R12-M1) · 계정 판정은 **거부 로그온마다**(같은 VM 을 다시 두드려도 실제 실패 로그온이라 상한에 든다).
- **문**: 장부 문은 마당의 첫 통함 전 · 결정을 미룬 동안 · 확인 중에만 1 · 실행 문은 실행마다(R12-M3 — 게스트 조사는 작업마다 4) · vCenter 마다 줄(의심 · 다시 시도 vCenter 는 한 번에 하나 — 처음 멈춤의 '+ 2' 를 막음).
- **확인 세션**: 장부에 붙은 실행들의 세션을 쓰고, 없으면 확인을 보내는 실행이 다시 로그인(게스트 조사도 — R12-M2). 확인을 판정하지 못하면: 거부 4가 vCenter 둘 이상이면 계정 전체(nobasis) · 모두 같은 VM 하나면 끊지 않음.
- **기록 자리**: 출처별(`acct|<vCenter>|<계정>|vm` · `|vc-win` — R12-K2 같은 이름 · 다른 암호) · 옛 자리 기록도 읽음 · id 에 비밀번호 파생 값 없음. 메모리 상한: 장부 4,096 · 메모리 식힘 4,096 · 장부 안 vCenter 1,024.
- **상한(무작위 겹침 시험으로 고정)**: 어디서도 안 통함 · 식힘 안 4(vCenter 하나면 3 — 무작위 300회 최악 4 · 세 도구 겹침 4, 11회차 8 ~ 12) · 식힘 뒤 주기 '한 번 다시' 5(탐침 1) ·
  굳은 끊김 뒤 주기 0 · 수동은 누를 때마다 1 · 통하던 계정이 도중에 어디서나 거부: 그 순간 안에 있던 대상 + 3 + 확인 ≤ 2 · 처음 멈춤 max(3, 그곳 첫 거부 순간 안에 있던 수)(예전 max(3, N + 2)) ·
  같은 이름 · 다른 암호 A3/B3 → A1/B1 → 0/0 · 30분 넘게 떨어진 작업 누적 3,4,4.
- **사용자 결정 '상한 4 유지'**: 아직 한 번도 통하지 않은 계정(재시작 직후 · 암호를 바꾼 직후)에서 앞 실행이 거부 VM 둘을 남기면 다음 실행의 첫 거부 하나로 그 vCenter 가 멈출 수 있다(재현 12.9%) — 30분 뒤 주기 한 번 다시로 풀림. 상한 5 는 잠금 문턱 5 도메인에서 계정을 잠글 수 있어 고르지 않음.
- 동작 변화(운영자가 느낌): 굳은 끊김이 이어지면 식힘 뒤 주기는 그 계정의 모든 vCenter 를 건너뜀 · 한 번도 통하지 않은 계정의 다시 시도 · 식힘 뒤 수동이 3번 → 1번.
- 두 도구 응답에 식힘 길이 `coolMin`(계약 C9 — 화면 `authSkipText.js` 가 '30분' 을 박지 않음) · 다른 도구 `.bat` 실행 파일 절대 경로(nvidia-smi · tasklist · findstr · net) · 수동 회차 노트 '첫 통함까지 하나씩'.

### 설치 · 제거 잠금(I)
- 자리: `/run/vmware-portal-install/`(root 소유 · 그룹 · 기타 · 특수 비트 없음 · 새로 만들 때 0700 · 위 길 `/run` 도 root 전용) 안의 `install.lock` — 링크 · 폴더 아님 · 남의 소유 · 넓은 권한 · setgid · 파일이 링크 · FIFO 면 열지 않고 멈춤(바로잡지 않음).
- 구조: 잠금을 잡은 셸(부모)은 일하지 않고 같은 스크립트를 같은 인자로 `"$BASH" -- "$self" "$@" {VP_LOCK_FD}>&-` 로 다시 실행해 기다린 뒤 자식의 끝 코드로 끝난다 — 자식과 그 아래(runuser · setpriv · systemctl · node)는 구조상 잠금 fd 를 갖지 않는다.
  불변식 ① 다른 계정은 열 수 없음 ② 폴더 · 파일을 지우지도 옮기지도 비우지도 않음(모든 실행이 같은 inode 를 다툼) ③ fd 는 부모만 ④ 부모는 끝내는 신호 표 전부(13회차 — `VP_TERM_SIGNUMS` 53개)를 받아도 자식이 끝날 때까지 기다림 ⑤ 자식은 표지(부모 pid:fd)와 `/proc` 장치:inode 를 대조 ⑥ 옛 자리는 쓰지 않음.
- 걷어 냄: 옛 0644 처리 · `vp_lock_root_holders` · 경로 대조 재시도 · `VP_INSTALL_LOCK`. 옛 자리 `/run/vmware-portal-install.lock` 은 열지도 지우지도 않음(v3.87.4 와 이 판을 같은 순간에 함께 돌리면 서로 막지 않음 — 문서에 '두 판을 겹쳐 돌리지 않는다').
- 순서: 꾸러미 확인 → lib → 잠금 → 위 길 판정 → 포탈 단위 링크 확인 → 계정 → 서명 확인. 하네스 `/dev` 는 공용 헬퍼 `server/test/_nsDev.js`(장치마다 bind + `remount,bind,ro` · 호스트 장치 uid:gid 까지 단언 — 6I · 10I).
- 단위 임시 파일 이름 `.<단위>.vp-tmp.XXXXXX`(`vp_unit_tmp_name`) · 그 꼴만 지움(관리자 `.backup` · `.rpmnew` 는 건드리지 않음) · 위 경로가 폴더가 아니면 `vp_prefix_dir_ok` 가 맨 앞에서.

### 보안 서비스 · 판정(S)
- **지난 판정 모델(S12-1)**: 못 읽은 행은 '가장 새 판정' 을 지난 판정으로 갖고, 그 판정이 견준 판정(`prev_base`)과 그 판정을 낸 회차(`prev_run`)를 함께 둔다 · 건너뛰기는 **판정된 결과**에만 · 잇는 고리 전체(`resumeChainOf` · 상한 16 · S12-2) ·
  기준을 정하는 곳은 `prevBasisOf` 하나. 교훈: 칸 하나가 두 뜻(알려진 판정 · 견줄 기준)을 지면 한 갈래를 고칠 때 다른 갈래가 무너진다.
- **큰 조회 조각 + 양보(S12-4 · 결정)**: 현황 · 항목별 · 항목 상세 · 대상 목록을 생성기 코어 하나로 — 동기 판 `query`(시험 전용) · 양보 판 `queryAsync`(서비스 호출) · 읽기 전용 둘째 연결 `openOssecReadDb` 의 읽기 트랜잭션 스냅샷 안에서 500행씩 · 15ms 조각마다 루프를 내줌 ·
  합류는 아직 시작 전이거나 같은 세대일 때만 · 계산 중 세대가 바뀐 값은 캐시에 남기지 않음 · `journal_size_limit`(조회가 쉼 없이 이어지면 WAL 이 255MB 까지 컸다 → 10.4MB). 예전 판과 1,890건 대조 같음 ·
  3만 대상 최악 부하 health 시한 초과 49 → 0 · 루프 정지 최대 951ms → 38ms. 교훈: 양보하는 집계는 쪽마다 읽기만으로는 한 시점이 아니다 — 스냅샷과 세대 규칙을 함께 둔다.
- 시작 표지 놓기는 자기 표지만(owner 가 내 값 · 또는 내가 만든 그 폴더 — 장치:inode:생성 시각 · S12-3) · `-spent` 글은 '다시 시도(첫 주기 점검의 한 번 또는 지금 점검)도 거부됨'.
- **계약 C8 · 표지**: 라우트 회차 칸은 허용 목록(`RUN_KEYS_ALL` — retryStopped · id · started · trigger · finished · cut · resumeOf · clientRef 는 모든 판본 · actor 는 관리자 판본 · 수 넷은 범위 없는 계정) ·
  `POST /run` 은 본문 `clientRef`(형식 `/^[A-Za-z0-9_-]{8,40}$/` — 밖이면 null)를 실행기에 넘기고 202 에 되돌림(감사 로그에 싣지 않음) · 실행기 `runnerStatus()` 의 running · last 에 retryStopped(수동 전체만) · clientRef.

### 화면(W)
- 정지 대상 선택의 수명은 지켜보기 상태 기계 `pick` — 풀리는 증거는 그 POST 의 202(같은 clientRef) 또는 실행 상태의 같은 clientRef 회차(retryStopped true)뿐(남의 회차를 내 것으로 보지 않음 — 메인 결정: 시계 비교 ±10분 대신 표지 대조) ·
  결과를 모르는 기다림에는 시한(보류에는 시한) · POST 를 스스로 다시 보내지 않음.
- 쓰기 결과는 공용 `writeOutcome.js`(`settingsOutcome` · `runOutcome`) — 모르면 '저장됐는지 모릅니다' · 폼 · 편집을 남김 · 답 없는 쓰기 · 5xx 도 '모름'(예전 '다시 해 보세요' 는 이미 닿은 쓰기를 두 번 하게 했다).
- 못 읽은 · 겹친 대상의 이력 basis 줄은 '(끊긴 회차 · 알려진 지난 판정)'(S12-1 새 모델 — 그 줄에 없는 비교를 말하지 않음) · 한 번 더 도는 회차는 '다시 도는 회차'.

## 반증 13회차 반영 상세(2026-12-13)

경위 · 재현 · 변이 수는 `docs/rules/audits.md` '반증 13회차 · 수정' 절. 13회차 반증은 높음 0 · 중간 3(R13-M1 ~ M3 — 장부 가장자리) · 낮음 25. 구조(장부 · 잠금 · 지난 판정 모델 · pick)는 그대로 두고 가장자리를 닫았다.
사용자 결정 4건: 두 도구(깊은 검색 · GPU 게스트 수집)도 장부에 · 판정 못 한 확인은 한 번 다시 뒤 수동 회복 · '정지 대상도 시도' 회차 표지를 보임 · secResidual1127G2Sudo `/dev` 는 같은 헬퍼로.

### 계정 판정 — 장부 가장자리 · 다섯 도구(R)
- **R13-M1 확인 후보는 사실**: 후보는 '통했고 그 뒤 거부하지 않은 VM'(다섯 도구 모두 통함에 vmId) · 계정 확인은 거부가 없던 vCenter 의 후보부터 · 거부한 vCenter 의 후보 거부만으로 계정을 끊지 않음 ·
  6시간 안에 통한 vCenter 도 마지막 통함 뒤 서로 다른 VM 셋이면 그 vCenter 후보로 확인(통함 → 셈 지움 · 거부/판정 못 함 → 그 vCenter 만 멈춤).
- **R13-M2(결정 '한 번 다시 뒤 수동 회복')**: 이어진 무른 끊김이 다시 판정 못 하면 굳은 끊김 + 표지 — 30번 합 4(반증 15).
- **R13-M3**: 끊김 동안 장부 문 1(굳은 끊김 뒤 수동은 누를 때마다 1 — 마당이 이어져도).
- **cap(수정 중 발견 — 원본에도)**: 거부가 나면 장부 안 수를 늘리지 않음(깨끗한 통함 · 확인 통함에서 풂) — 물결을 넘어 붙어 있는 실행이 '그 순간 안 + 3' 을 깼다(300회 중 12회 · 최대 +11 → 2,400회 최악 +2) ·
  닫힌 줄은 '셈 + 그곳 안 < 3' 일 때만 들임(처음 멈춤 +1 34/1,000 → 0) · 확인 고리가 결론 없이 끝나도 셈이 찬 vCenter 는 멈춤(안전망).
- L1 끊김 기록을 쓴 계정(원래 표기)으로 관리자 해제 판정 · L2 기록 쓰기는 가드마다 · L3 본 멈춤은 그 실행이 끝날 때까지 · L4 `peekAcctStop` 하나 · L5 끊김 · 근거 없음 장부는 8,192 까지 덜어내지 않음 ·
  C10 OS 판별 응답에 `threshold`(화면 `authSkipText` 는 응답 값 · 없으면 숫자 없이) · 작업 계정 VM 기록은 같은 작업 계정 무리로(`jobVmGuardOf` — 11R '결정 ② · L2' 흔들림의 원인: 두 작업이 같은 VM 을 다시 두드림) · C11 'begin' 에 `retryStopped`.
- **결정 1 — 심층 검색 · GPU 게스트 수집도 같은 장부**: `createAcctRun` · 대상 준비(`isSystemVm` · `guestCredsOf` — Windows VM 에 Linux 공용 계정 금지 · `shuffleTargets`) · 정지 기록 공용.
  심층 검색 수동 한 번(최대 500대): 어디서도 안 통하면 4 · 식힘 안 0 · 그 뒤 누를 때마다 1(예전 최대 500) · 손으로 넣은 계정은 `|input` 자리 · 응답 `auth` · 건너뛴 사유는 vCenter 마다 한 줄(화면이 VM 오류보다 먼저 — `deepSearchProbeText.js`).
  GPU 게스트 수집: 포탈 전체 4 · 다음 폴 0(예전 VM 마다 1) · 진단 `acctSkippedVms` · `acctUnread` · `vcAcctStopped` · `acctCut` · 결과 행 `acctSkipped`(실패가 아니다 — 중앙 정제 `central/gpuGuestDiag.js` 화이트리스트 · 화면 `gpuGuestAcctText.js`) · `lastRun.acctSkippedVms`(범위 계정 응답에는 없음).
- 상한 표(한 계정 키의 게스트 거부 로그온 — 다섯 도구): 어디서도 안 통함 · 식힘 안 3(vCenter 하나) / 4 · 주기만 5 · 굳은 끊김 뒤 주기 0 · 수동 누를 때마다 1 · 통하던 계정 전부 거부 = 첫 거부 순간 안 + 3 + 확인 ≤ 2 · 확인 판정 못 함 = 그 순간 안 + 3 + 한 번 다시 1 ·
  처음 멈춤 max(3, 그곳 안) + 확인 거부 ≤ 1 · 같은 작업 계정 두 작업 3 · 확인 호출 거부는 계정 확인 ≤ 2 · vCenter 확인 ≤ 1(그 vCenter 마다). 시험 `ossecDbg13R`(무작위 2,000 · 2,400 · 400회).
- 교훈: setTimeout 하네스가 놓친 차례(그 순간 놀던 실행 · 차례를 얻고 시작 전)를 빠른 양보(setImmediate) 하네스가 찾는다 — '그 순간 안' 상한은 자리를 얻은 대상으로 세고 놀던 실행이 늘리지 못하게 해야 참.

### 설치 · 제거 잠금(I)
- **끝내는 신호 표 하나**(`release-verify-lib.sh` `VP_TERM_SIGNUMS` — signal(7) Term · Core 가운데 bash 가 잡는 것 전부 · RTMIN ~ RTMAX · `vp_term_sigs_init` 이 `kill -l` 한 번 · 못 만들면 잠금 거부):
  부모(`vp_trap_term_sigs ':'` — 견딤) · 자식(`vp_sig_stop` — 돌던 명령이 끝난 뒤 128+n · 처리 안에서 뒤 신호는 버림) · 교체 구간(`vp_swap_trap` · `set +e`)이 함께 쓴다.
  부모는 `vp_exit_like` 로 자식의 끝을 신호 꼴 그대로 넘김(128+n 이 코어 아닌 끝내는 신호 · KILL 이면 같은 신호로 스스로 — Ctrl-C 면 감싼 스크립트도 멈춤). 못 막는 것: KILL · 예약 실시간 32 · 33.
- 자리: 바로 위 폴더 sticky 거부 · 잠금 파일도 root · 그룹/기타 권한 없음 · 틀리면 '바로잡기' 가 아니라 '폴더째 치우기' 안내(연 fd 가 남는다) · mkdir 실패는 원문 사유 · 위 길 사유는 문장. `SCRIPT_DIR` 은 `CDPATH= cd --`.
- 하네스: `/dev` 통째 묶기 스윕은 뜻으로(`_nsDev.js findWholeDevBinds` · 저장소 시험 전체 · 표본 `fixtures/devBindSweep.json`) · secResidual1127G2Sudo G4 는 `nsDevCoverLines` + 앞뒤 장치 단언 · CI root 단계 목록에 추가. — **17회차 I16-4 에서 허용 목록으로 다시 설계**: 묶기 종류 mount 는 `_nsDev.js` 안에서만(`findBindMounts` · `BIND_ALLOWED_FILES` — 헬퍼 안 묶기 줄 8개와 헬퍼 출력은 표본 자료의 고정 글과 글자로).
- 교훈: 신호 처리를 '기본으로 되돌린 뒤 알림' 으로 쓰면 표준 오류가 끊긴 환경에서 알림이 SIGPIPE 로 끝을 바꾼다(처리 안에서는 버리고 `set -e` 를 끈다) ·
  node 는 실시간 신호로 끝난 자식을 exit 에서 code 0 으로 알린다(그 갈래 시험은 waitpid 상태로) · bash 는 예약 실시간 32 · 33 에 처리기를 걸지 못한다 · `CDPATH` 는 같은 이름의 다른 폴더로 들어가게 한다.

### 보안 서비스 · 판정(S)
- **S13-1** 뺀 대상 목록(`state=excluded`)도 쪽 · 양보 — `idPages`(id 500개 쪽 · 없는 id 도 셈) + 요약 칸 문장 `oneSum` + 쪽마다 yield. 답은 예전 판과 같음(직접 대조 63건 다름 0) · 3만 · 뺀 대상 5,000 최장 정지 85 ~ 93ms → 19 ~ 25ms.
- **S13-2** 시험 공백 다섯(N13 · N14 쪽 넘김 — SQL 로 따로 센 수와 대조 · N1 · N17 마지막 연결이 닫혀야 `-wal` · `-shm` 이 사라짐 · N19 읽기 연결 PRAGMA). 스윕: 생성기 코어 조회 전부(`planOf` 보기 × state 갈래 — 소스에서 읽음)가 동기 = 양보 · 조각당 읽은 행 ≤ 2,000.
- 설정 문맥 기억(원문이 같으면 다시 해석하지 않음 · 깊게 얼림) — 예외 5,000 설정 health 한 번 최대 22.5 ~ 35.1 → 8.6 ~ 10.9ms.
- **계약 C11**: `runs.retry_stopped`(INTEGER 0/1 · `ensureColumn` 이주 — 옛 회차 0) · 'begin' 의 `retryStopped === true` 만 1 · `runView` 는 정확히 1일 때만 true(회차 목록 · 현황/health `lastRun` · 끝 기록). 포탈이 다시 시작해도 마지막 회차 표지가 남는다.
- 교훈: 같은 코어를 두 판이 쓰면 '동기 = 양보' 대조는 코어 자체의 결함(쪽 넘김)을 못 잡는다 — 코어 밖의 기대값(SQL 로 따로 센 수)과 함께 둔다.

### 화면(W)
- **W13-1(구조)** 표지의 수명을 기다림에서 뗐다 — `pick.refs`(이 화면이 지금 선택으로 보낸 POST 의 표지 · 상한 8 · 24시간 · 사람이 바꾸거나 풀리면 비움) · 시한으로 내린 뒤 · 다시 누른 409 뒤의 증거(running · last · recentRefs)로도 푼다.
  'unread' 로 내린 뒤 목록을 실은 성공 응답이 기억한 표지를 보이지 않으면 'unseen'. 속성 시험은 가짜 세상이 표지를 따로 세어(거울) 매 사건 대조한다.
- **W13-2** 기다림은 시한 **뒤에 보낸** 읽기가 닿은 뒤에만 내린다(없으면 곧바로 한 번 읽음) — 글('보이지 않음')의 근거와 내리는 조건이 같다.
- **W13-3 · 결정 ①** 모든 지금 점검 POST 에 `clientRef`(`{clientRef}` · `{targetIds, clientRef}` · `{retryStopped:true, clientRef}`) — 결과 모름 알림의 수명은 상태 기계 `unk`, 그 표지의 회차가 보이면 '시작한 것을 확인했습니다'.
  선택을 푸는 증거는 여전히 **선택을 실은 표지 ∧ retryStopped true** 회차뿐(선택 없는 POST 표지는 기억에 넣지 않음).
- **결정 ② · 불변식 P5**: 선택이 켜져 있고 결과를 모르는 선택 POST 가 있으면(기다림 · 24시간 안의 기억 표지) 다시 누른 전체 점검은 선택을 싣지 않는다(`post.held` · 선택 글 머리와 결과 글 꼬리로 알림).
  다시 싣는 때는 셋뿐 — 증거로 정해짐 · 사람이 선택을 풀었다 다시 고름 · 기억 24시간이 지남(**16회차 P6 로 바뀜** — 하루가 지나면 선택을 내리고 다시 싣지 않음). 그래서 기억은 많아야 하나(상한 8 은 방어 줄).
- **W13-4** 주기 설정 '모름' 뒤 다음 읽기가 보낸 값과 견줌(같음 → '저장돼 있습니다' · 다름 → 지금 서버 값).
- **결정 ③** 띠 · 지금 회차 머리 · 마지막 회차 머리 · 전체 현황 마지막 회차 줄에 '정지 대상도 시도' — 실행기 칸이 먼저, 없으면 회차 기록 칸(C11 `retryStopped` — 참거짓만).
- 쓰기 결과 글은 공용 `writeOutcome.js` 그대로 · 409 busy 글은 서버 글 그대로(띠 표지가 그 회차를 밝힘).

## 반증 14회차 반영 상세(2026-12-14 ~ 15)

경위 · 재현 · 변이 수는 `docs/rules/audits.md` '반증 14회차 · 수정' 절. 14회차 반증(스냅샷 d3a65b9c4)은 높음 0 · 중간 3(R14-M1 ~ M3 — 13회차에 처음 장부에 든 GPU 게스트 수집의 SSH 길 · 장부 밖 로그온 길) · 낮음 25.
사용자 결정: 중간 3건을 고친 뒤 게시(낮음은 다음 판) · 두 길(게스트 테스트 · 게스트 계정 추가)도 장부에 · CI 서버 시험을 나눠 병렬.

### 계정 판정 — SSH 길 · 일곱 도구(R)
- **R14-M1 ① SSH 거부는 비밀번호가 서버에 닿았을 때만**: `proxy/sshExec.js` 한 번만 모드(`singlePasswordAttempt`)는 먼저 `none` 으로 서버가 받는 방식을 묻고(RFC 4252 5.2 · OpenSSH 클라이언트 순서)
  password 가 있으면 password 한 번 · 없고 keyboard-interactive 가 있으면 k-i 한 번 · 둘 다 없으면 보내지 않는다 — `onPasswordSent` = 서버가 받는 방식으로 비밀번호를 실제로 보냄(빈 비밀번호 포함).
  GPU SSH(`gpu/sshCollect.js`)는 보냈을 때만 `authFailed`(장부의 거부 · VM 기록) · 아니면 `sshPwRefused`('SSH 비밀번호 로그인을 받지 않음' — 계정 거부가 아니다). 대가: 로그인마다 왕복 하나(v3.25 전과 같은 수).
  교훈: '보냄' 알림은 보낸 순간이 아니라 **서버가 그 방식을 받는다는 것을 안 뒤** 에 울려야 '방식 불허' 와 '틀린 비밀번호' 를 가른다(예전 처리기는 첫 시도로 password 를 골라 publickey 만 받는 서버에도 알림이 울렸다).
  **v3.141 정정**: '보냈을 때만 거부' 를 지키던 것은 GPU 수집뿐이었다 — 베어메탈 스토리지 · 사용률 · 진단 스냅샷 · 서버 읽기 · 연결 시험 · 한 번 로그인 · 설치된 키 읽기 · Hyper-V · 예약 SSH 점검은 키만 받는 서버의 오류를 거부로 셌다(재현: 그런 서버 하나로 그 공통 계정을 쓰는 전체의 수집이 멈춤). 판정은 `sshaccess/loginMark.js noPwLoginText` 하나 · 시험 `sshNoPwLogin3141`.
- **R14-M1 ② 공용 VM 기록(`vm|`)은 어느 방식도 계정을 받아들이지 않았을 때만** · 게스트 작업이 받아들이고 SSH 만 비밀번호를 거부하면 SSH 폴백 전용 `ssh|<vc>|<vm>`(GPU 게스트 수집 · 게스트 테스트만 봄 —
  있으면 auto 가 SSH 로 넘어가지 않음 · SSH 로 통하면 지움 · 지문이 바뀌면 풀림). ssh| 가 없으면 그 SSH 거부는 장부가 세지 않아(계정은 통함) 폴마다 1 이 쌓인다.
- **R14-M2 SSH 비밀번호는 로그인 한 번에 한 번**: `collectVmGpuSsh` · `detectPhysicalGpu` 도 한 번만 모드. 스윕(`ossecDbg14R`) — `withSsh` 호출부 표(한 번만 7파일 9곳 · 예외 17파일 29곳 장비 수집 · 배포) ·
  장부를 쓰는 파일은 `withSsh` 를 직접 부르지 않는다. 상한 표의 수가 SSH 길에서도 실패 로그온 수다(재현 8 → 4).
- **R14-M3 장부를 쓰는 도구는 일곱**(사용자 결정 '두 길도 장부에'): + GPU 게스트 테스트 · 게스트 계정 추가 — 공용 손잡이 `guest/acctManual.js`(`createManualAcctRun` — 수동 실행 하나 · 그 vCenter 의 끊김만 알림) ·
  대상 준비 공용(vCLS · Windows VM 에 Linux 공용 계정 금지 · 손으로 넣은 계정 `|input`) · 건너뛴 VM 은 응답 행에 사유(테스트 `acctSkipped` · 계정 추가 `skipped` — 실패 수에 넣지 않음).
  식힘 안 0 · 그 뒤 누를 때마다 1(재현: 식힘 안 테스트 확인 호출 12 · SSH 24 → 0 · 계정 추가 12 → 0 · 31 · 62분 뒤 1).
  VM 단위 기록은 그 VM 의 주기 도구가 쓰는 계정일 때만 쓰고 지운다. 계정 추가는 그 기록이 있는 VM 을 건너뛰고(심층 검색과 같음), 게스트 테스트는 시도한다(멈춘 VM 을 다시 확인하는 길 — 계정 단위는 장부가 막음).
  게스트 테스트의 받아들임(확인 호출 · SSH 로그인 · 결과)은 장부의 통함(같은 `succeed` · 같은 세대 규칙) — 그 vCenter 의 계정 기록이 풀린다(다른 vCenter 의 기록은 그대로).
  auto 테스트는 게스트 작업이 계정을 거부하면 SSH 로 보내지 않는다(폴러 v2.590 F2 와 같게 — 예전 VM 하나에 3).
- R14-L2 확인 후보는 게스트 작업으로 받아들인 VM 만(SSH 로만 통한 VM 은 통함이되 후보 아님) · R14-L7 폴러도 `vmStopOf` — 정지 기록 파일을 못 읽는 동안은 인증 실패가 아니라 건너뜀(`acctUnread`).
- 상한 표(14회차 줄 — 13회차 표에 더함): SSH 길도 같은 수(거부 1 = 실패 로그온 1) · 게스트 테스트 · 게스트 계정 추가 식힘 안 0 · 그 뒤 누를 때마다 1 · ssh| 는 VM 마다 자격증명 하나에 1(장부 밖 — 남긴 것).
- 13회차 절의 '다섯 도구' 는 그때의 기록이다(이제 일곱). '포탈 전체 4' 는 **프로세스(중앙 · 엣지 각각)마다**다(R14-L8 — 화면 글은 '이 수집을 돌린 포탈(중앙 또는 그 엣지) 안에서').

### CI · 설치 root 단계(메인)
- **서버 단위테스트는 job 셋**(`server-tests` matrix 1..3 · `node --test --test-shard=N/3` — 인자는 `server/package.json` test 와 같음 · 시험 `ciShard3875`): 12-13 부터 러너 처리량이 약 2.8배 느려져 한 job 45분 시한에 두 번 걸렸다(시험 실패 0).
- root 단계가 GitHub 러너에서 처음 돌며 드러난 환경 의존 셋(반증 14회차 I L14-1 이 미리 짚음 — 러너에서 실제로 막혀 중간으로 셈): G3b 는 저장소를 링크하지 않고 /tmp 고정물에 복사(러너 `/home/runner` 0750 — 서비스 계정이 못 지남) ·
  G4 대조는 감지기가 잡은 sudo 줄에 `ENV=` 가 있을 때만(러너 sudo 는 싣지 않음 — 진단만) · L13-3 은 mkdir 글 두 꼴(GNU · 러너). 교훈: **CI 의 root 단계에 새 시험을 넣으면 머지 전에 러너에서 한 번 돌았는지 본다**(시한으로 취소된 실행은 그 단계를 건너뛴다).

## 옮긴 원문(16회차 — 2026-12-20 · `server/src/ossec/CLAUDE.md` 상한 때문에)

- 수명표(`lifecycle.js`) 내장 표는 제조사 문서와 대조(`verified='partial'` · 어긋나면 이른 쪽 · 확인 못 한 판은 넣지 않음) — 화면 · 보고에 밝힌다. v3.79 꾸러미 표(op 'lifecycle' · 다시 검사)가 먼저 ·
  출처 `life` · **표가 바뀔 때 · 기동 · 하루 한 번 그때 시각으로 다시 판정**(`scheduleRejudge` 하나 — 범위 밖 행 포함 · `lifecycleBasisAt`) · 표 날짜 못 읽음 → 못 읽음 — `secfeed/CLAUDE.md`.
- 설정 검증: 기한은 수만 · 하루 뒤 ~ 365일(+1시간 `UNTIL_SLACK_MS`) · 사유는 보이지 않는 글자를 뺀 글자 · 숫자 2자 이상 · 대상 OS 와 다른 항목 예외는 400 · 기한 지난 같은 예외는 교체 · 예외 등록 때 지난 지 30일 넘은 예외 정리(감사 로그) ·
  `vcenters` 는 원형 없는 객체 · 수 칸 범위는 `CONFIG_RANGES` 하나 · 크기 상한은 라우트가 바이트로.

## 반증 14 · 15회차 낮음 반영 — 16회차(2026-12-19 ~ 20 · 기준 main v3.108.0 1e53a4134)

사용자 결정(12-19): ① W14-1 '하루 뒤 선택 내림' ② 남긴 것 #A · #B '게스트 작업으로 확인' ③ 재시작 관련 셋(#4 · #7 · #9) 수용 ④ 진행 '전체 검증'.
메인 결정: #C 계정 단위 SSH 문(문턱 3) · W14-4 표지를 서비스 탭 줄에도 · 14회차 L10(R 시험 비용) 유지. 수정은 다섯 묶음(S · I · R-a · R-b · W — 파일이 겹치지 않게) + 메인 연결.

### S — 통신(14회차 S 낮음 2)
- **S14-1**: 되보내기 표지 기억은 `rpc.js rememberNonce` 하나 — 받은 차례의 줄을 Map 마다 WeakMap 에 두고 **줄 머리에서만** 정리(요청당 일 = 지운 수 + 상수 · 분할 상환).
  뜻은 그대로(2만에서 시작해 5분 지난 표지만 1만까지 · 판정은 요청 시각 · 5분 안 표지는 지우지 않음). 창보다 먼 미래 표지(시계 역행)는 요청마다 8개까지 줄 뒤로.
  14회차 반증의 '첫 새 표지에서 멈춤' 안도 상수가 아니었다(V8 Map 이 지운 칸을 건너뛰느라 크기 비례 — 2만 19µs · 20만 54µs).
  실측(같은 스크립트 · 같은 때): 7만 요청 뒤 요청당 CPU 3.751 → 0.061ms · 3만 장면 health 중앙 1,042 ~ 1,125 → 574 ~ 580ms(남은 몫은 조회 고리 포화 — **12회차 '원인은 포화' 판정은 반만 맞았다** · 정정).
- **S14-2**: 살아남던 변이 M7 · M9 · M16 을 잡는 시험(코드 변경 없음). 새 시험 `ossecDbg16S` · 변이 17 중 16(**R6 을 동치로 적었으나 동치가 아니었다** — 17회차 정정: 시계가 10분 넘게 뒤로 돌면 기억 크기가 갈림 · 근거 '같은 서버 시계에서 생기지 않음' 도 틀림 · 17회차에 힙으로 바꿈 · 원래 적은 말: R6 동치 — 창 안 미래 표지도 뒤로 보냄).
- 타협: 2만 → 1만 정리(1만 건 삭제)가 한 요청에 몰린다(단발 1.2 ~ 3.7ms — 예전과 같은 일). **17회차 정정**: 그것만이 아니었다 — 줄 판은 시계가 뒤로 돈 뒤 막힌 머리가 풀리는 요청 하나에 4만 건(10분 역행 · 4.9 ~ 6.4ms) · 5만 7천 건(30분 · 10.7ms)을 몰아 지웠다. 17회차 힙 판은 역행 장면의 몰림이 없다(한 요청 최대 2건) — 남은 몰림은 낮은 요청률에서 2만을 처음 넘는 요청의 1만 건(힙 2.0 ~ 2.4ms)과 시계가 앞으로 크게 돈 직후.

### I — 설치 잠금 · 하네스(14회차 I 낮음 L14-2 ~ L14-6)
- **L14-2** 잠금 쥔 프로세스 안내: `lslocks | grep` 은 0줄이었다(잠금은 곧 끝나는 `flock` 명령이 걸어 lslocks 가 `(unknown) … /...`) → `find /proc/[0-9]*/fd -lname '<잠금 파일>*'` → 17회차 I16-2: 그 명령도 root 셸에서만 맞았다 — `sudo find /proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '/proc/[0-9]*/fd/*' -lname …`(따옴표 안 글롭 · 오류를 숨기지 않음 · hidepid 에서도 나옴).
  (나온 pid = 잡은 셸 · 끝 `*` 는 치운 뒤 `(deleted)` 꼴). 12I 가 쥔 동안 실제로 돌려 고정. util-linux 2.39 확인 · Rocky 9 의 2.37 은 같은 원리로 추정(실기).
- **L14-3** `/dev` 통째 묶기 스윕(`test/_nsDev.js`): 정적 꼴 일곱(경로 접두 mount · 여러 줄 배열 · 배열 변수 · `${D:-/dev}` · `/./` · case `*)`)과 가까운 꼴을 잡는다 · 표본 70. → 17회차 I16-4: 꼴을 더하는 방식을 멈추고 허용 목록으로 다시 설계(16회차 탐침 45 중 29 놓침).
  mount 가 아닌 도구(bwrap · nspawn · docker) · fstab 간접은 범위 밖(저장소에 0건 — 생기면 더함).
- **L14-4** 시험 공백: CI root 단계 열 파일 목록 고정(16I) · 잠금 자리 위 폴더 sticky + 그룹 쓰기(1775 · 1770) 멈춤(13I). **정정**: 14회차 보고의 '0775 에서만 갈린다' 는 틀림 — 0775 는 위 길 판정이 먼저 막는다.
- **L14-5** '첫 신호의 꼴로 끝난다' 는 틀림 — 처리를 시작한 신호의 꼴이고, 돌던 명령을 기다리는 동안 둘 이상 쌓이면 bash 가 번호가 낮은 처리부터 돈다(먼저 온 신호를 셸에서 알 수 없어 글을 동작에 맞춤 · 13I 가 세 벌 고정). → **17회차 I16-3 정정**: 그 일반화도 틀렸다 — 규칙은 '쌓인 것 가운데 INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호'(bash 5.2.21 순서쌍 2,756벌 · 셋 205벌 재현과 어긋남 0 · 번호 규칙만으로 틀리는 쌍은 HUP+INT · 원인은 jobs.c wait_for 로 추정).
- **L14-6** 13I 정리는 ChildProcess 를 적고 끝나지 않은 우리 자식에만 SIGKILL(pid 재사용 위험 제거). 관찰: `vp_sig_stop` · `vp_swap_trap` 끝 코드 산술에 따옴표(IFS 에 숫자 → 143 이 2 · 1).
- 시험 `ossecDbg16I` · 변이 28/28. 14회차 남긴 것 #7(스윕 정적 근사)은 닫힘 · #17 은 Rocky 의 `find -lname` 확인으로 바뀜(실기).

### R-a — GPU 수집 경로 · SSH 실행 · 장부 코어
- **결정 2(#A · #B)**: SSH 가 비밀번호를 받고 그 계정을 거부했는데 어느 방식도 받아들이지 않았으면 판정 하나 `gpu/sshCollect.js confirmSshRejection`(GPU 폴 · 게스트 테스트 공용) →
  장부 손잡이 `acctGate channelRejected`: 그 SSH 거부를 먼저 장부의 거부로 세고, 자리가 있을 때만('계정 셈 + 안 ≤ 3' · '그 vCenter 셈 + 그곳 안 ≤ 3' — `roomForCheck`) 같은 VM 에
  `ValidateCredentialsInGuest` 하나 — 받아들임 → `ssh|` · 확인 통함(`verifiedOk`) / 거부 → 장부 거부 하나 더 + `vm|` / 판정 못 함(Tools · 시한) → 지금처럼 `vm|` / 보내지 않음 → `ssh|` 만.
  상한 표 그대로(확인도 셈 — 어디서도 4 · 겹친 누름 6회 합 4 · 다섯 도구 [4,0,0,1,0]). 재현: 재시작 직후 GPU VM 4대로 계정 nobasis 끊김 · vm| 4 · OS 판별 0대 → 끊김 없음 · vm| 0 · ssh| 3 · 2대.
- **R14-L3 닫음**: SSH 의 받아들임(접속 + 비밀번호를 보내 받아들여짐 — `sshPwSent`)은 결과가 없어도 장부의 통함 · SSH 먼저 차례에서 게스트 작업이 거부하면 `vm|`.
- **#C**: 계정마다 SSH 문(`poller sshSlot`) — 한 폴에서 아직 받아들여지지 않은 계정은 'SSH 거부 + 안의 시도 < 3' 일 때만 새 SSH · 거부 3 이면 그 계정의 SSH 를 30분 멈춤(그 계정의 모든 VM).
  첫 폴 틀린 비밀번호 12 → 3. 메모리 기억(재시작이면 다시 ≤ 3 — 결정 3 과 같은 한계). 멈춤이 폴 안에서 지나면 새 창(교착 — 변이 Q10 이 찾음).
  대가: 일부 VM 만 막는 무리를 방식 'ssh' 로 수집하면 통하는 VM 도 멈춤 동안 빈다. `ssh|` 는 방식 'ssh' 폴에도 듣는다.
- **R15-L5** 한 번만 모드(`proxy/sshExec.js`): 부분 성공(2단계 인증)이면 쓰지 않은 다음 방식으로 한 번 · 완전 거부 뒤에는 가지 않음 · 비밀번호가 문자열이 아니면 password · k-i 를 고르지 않음 ·
  비밀번호를 받기 전에 받아 준 로그인(none · 질문 없는 k-i)은 접속은 막지 않고 표지(`onPasswordSent` 가 울리지 않음 · ready 로그) — GPU 길(폴러 · 게스트 테스트)만 통함 근거에서 뺀다.
  ~~다른 6곳(sshaccess · bmusage · bmstor)과 비밀번호 일괄 변경(`pwrotate/chSsh.js validate`)은 그대로 — 별건(제안 작업으로 남김)~~ → **정정(2026-12-24 고침)**: pwrotate SSH 통로는 그 로그인을 `login: 'pw-unasked'`(세션을 쓰지 않음 · 기존 값 · 검증됨으로 쓰지 않음)로,
  다른 호출부는 표지 `sshaccess/loginMark.js markPwUnproven`(판정 `pwUnprovenLogin`)으로 가른다 — 계정 탐침 · 일괄 문은 'skip' · 한 번 로그인 · 연결 시험은 kind `pw-unasked` · 수집 · 코어 읽기는 읽은 것은 그대로 · 정지를 풀지 않음.
  규칙 원문 · 남긴 것(GPU 물리 탐지 · 한 번만 모드 밖 호출부 · 엣지 결과 · bmusage 폴러 가드 시험)은 `docs/design/admin-password-rotation/README.md` '규칙 기록 — pwrotate SSH — 비밀번호 확인 없는 로그인' · 시험 `pwrotateNoPw` · `sshNoPwCallers` · `accountConfirm` 끝 둘.
  대조표: 표준 서버 24줄 중 바뀐 줄은 '비밀번호 undefined' 5줄뿐.
  ~~2단계 인증의 둘째 요소가 OTP 면 비밀번호를 답해 OTP 거부가 1 더해진다(14회차 전 판과 같은 동작 — 남김)~~ → 부분 성공 뒤는 17회차 R16-L2 · 첫 요소 k-i 는 19회차(아래 R16-L2 줄의 정정)에 고침.
  **19회차 정정(PN-M1)**: '비밀번호를 받기 전에 받아 준 로그인' 은 SSH 로그인 단계만이 아니다 — 세션 안의 `su` 도 묻지 않고 받아 준다(빈 비밀번호 + nullok · root 의 su — 이 컨테이너 실제 su 로 확인).
  `pwrotate/linux.js trySu` 가 su 가 값을 읽었는지 가른다('pw-unasked') — 원문은 위 설계 README 절의 '19회차'.
- **R14-L1**: 계정 확인에서 후보가 거부한 vCenter 에만 있으면 같은 vCenter 의 다음 후보를 한 번 더(확인 ≤ 2 안). **R14-L6**: 작업 계정 무리 VM 기록은 `acctKeyOf` 하나로(`DOM\job` · `job@dom` 같은 계정).
- 시험 `ossecDbg16Ra` 21 · 변이 49(잡힘 44 · 생존 5 — 동치 2 · 동치에 가까움 2 · 처리량만 1).

### R-b — 수동 로그온 길 · GPU/게스트 화면
- **R15-L1**: 게스트 테스트의 SSH 로그인은 그 VM 이 보고한 IP 에서 비밀번호를 보내 받아들여졌을 때만 그 VM 의 근거(`acctManual.sshLogonCounts`) — 고친 IP 의 로그인은 행에만(`notEvidence`) ·
  그 IP 의 거부는 장부의 거부로 세고(보수적) VM 기록에는 쓰지 않음(그 VM 의 확인 대상도 아님).
- **R15-L2 = R14-L5**: 손으로 넣은 계정의 대상 준비는 세 수동 길 공용 `typedCredsFor` — 그 VM 의 설정 계정과 같으면 설정 계정 규칙 · Linux 공용 계정과 같은 계정이면 Windows VM 에 쓰지 않음.
  반대 방향(Linux VM 에 Windows 공용 계정)은 막지 않는다(AD 계정은 Linux 에서도 통할 수 있다).
- **R14-L4**: 심층 검색 `auth.cut` 은 탐침 후보 vCenter 일 때만 id(밖이면 `{ kind }`). **R15-L3 · L4 · L6**: GPU 진단 정지 글(식힘 안 VM별 테스트도 건너뜀) · `ssh|` 를 푸는 길(방식 'SSH 직접' 테스트 성공 · 계정 · 비밀번호 변경 · Windows 는 둘째 길만) ·
  실행 로그 건너뜀 색(`testLogTone`) · 계정 추가 감사 줄에 건너뜀 수(메인). **W14-5 · W14-6**: '실패한 VM만' 에서 건너뜀 제외 · 진단 `resultsCap` · 엣지가 센 `resultsOmitted` 를 중앙 정제가 받음(메인).
- 메인 연결: 게스트 테스트 'SSH 직접' 길의 SSH 거부도 `confirmSshRejection`(그 함수가 장부를 셈 — 라우트는 succeed · reject 를 다시 부르지 않음).
- 시험 `ossecDbg16Rb` · 변이 39(잡힘 37 · 동치 2).

### W — OS 보안 화면
- **P6(결정 1)**: 기억한 표지가 보낸 지 24시간을 넘으면 받아들인 사건의 처음(`begin`)에 선택을 내린다(`aged` — '하루가 지나 선택을 내렸습니다 — 필요하면 다시 고르세요'). 시간이 지나 저절로 다시 싣는 길은 없다.
  화면은 `pickAt(w, now)` 로 그리고, 그린 때 ≠ 누른 때여도 보냄 사건이 누른 때의 값으로 정한다(재현 A1: `retryStopped:true` → 실리지 않음).
- **W14-2** 주기 설정 '모름' 뒤 견줌은 모름 응답 뒤에 보낸 읽기만(`schedSettle`) · **W14-3** 확인 글에도 held 사실 · **W14-4** 서비스 탭 마지막 회차 줄에 표지 · **W14-7** 시험 공백(M1 · M5).
- 동작 시험 88/88(새 넷은 수정 전 빌드에서 4/4 실패 — A/B) · 변이 21/21.
- 남김: 하루 뒤 닿은 내 회차 증거는 풂이 아니라 내림(사람이 다시 고르면 한 번 더 시도할 수 있음 — 13회차 판도 상한 뒤 증거로는 풀지 않음).

### 받아들인 한계(사용자 결정 3)
재시작 뒤 한 번도 통하지 않은 계정의 첫 거부 멈춤(모의 12.9%) · 재시작이면 장부 기억이 사라짐(디스크 기록이 있는 vCenter 는 막힘) · 정지 기록 파일을 못 읽는 창의 계정 단위 지우기 · #C SSH 문(메모리).

## 반증 16회차 반영 — 17회차(2026-12-23 · 기준 main v3.122.0 병합 b1f8ecfa9)

16회차 반증은 사용 한도로 사용자 결정에 따라 수정자와 같은 모델이 했다(지시문에 '수정 보고의 판단부터 의심' 을 적음): S 0 · 0 · 3 · I 0 · 1 · 5 · R 0 · 2 · 6 · W 0 · 1 · 4(R16-M1 = W16-2 같은 결함).
사용자 결정(12-22): ① R16-M1 '다음 폴에서 확인만 보냄' ② C-1 '통한 VM 은 멈춤에서 뺌' ③ P-1 'pwrotate 가 끊김만 봄' ④ R16-L5 '되풀이 포함 4 에서 멈춤'. 메인 결정: R16-M2 ① credsync 가 장부에 알림 + ② 확인 고리가 지금 저장 계정 키를 봄.
이번에는 묶음 사이 약속(이름 · 글 머리)을 지시문에 먼저 정했다 — 16회차 이음매 결함(R-a 가 ssh| 뜻을 바꿨는데 R-b 화면 글은 옛 뜻)의 재발 방지.

### S — 되보내기 기억(S16R-1 ~ 3)
- `rpc.js rememberNonce` 정리 차례를 **요청 시각의 최소 힙**으로(16회차의 '받은 차례 줄' 은 시계가 뒤로 돌면 지울 수 없는 표지가 머리를 막아 기억이 두 배 · 막힘이 풀리는 요청 하나에 수만 건을 몰아 지웠다).
  정리 뒤 기억 ≤ max(2만, 지금 지울 수 없는 표지 수)(예전 고리와 같은 상한) · 요청당 O(log n). 30분 역행: 기억 8만 → 4만 · 한 요청 지움 5만 7천 → 2. 무작위 21회 상한 넘침 0(16회차 판 16회).
- 지운 표지의 되보내기 거부는 **시계가 단조일 때만**(S16R-2 — 0.128초 역행으로도 방금 지운 표지를 받는다 · 예전 고리와 같음 · 쓸 길 없음: Linux 는 소켓 흐름을 볼 수 있으면 토큰도 읽음 · Windows 는 파이프를 먼저 차지당하면 서비스가 already-running) — 주석만 정정 · 동작은 그대로.
- 유한한 수가 아닌 시각 값은 힙에 싣지 않음(지우지 않음 — 예전 고리는 수로 바뀌는 값을 지웠다 · S16R-3 주석 정정 · 운영 경로에서 닿지 않음).
- 새 대가: 낮은 요청률에서 2만을 처음 넘는 요청이 1만 건을 지우는 시간 0.9 → 2.0 ~ 2.4ms(1만 요청에 한 번). 시험 `ossecDbg17S` · 변이 19 중 15(동치 3 · 시험 도우미 1).
- 교훈: '동치' 판정은 그 근거 문장('같은 서버 시계에서 생기지 않음')을 반례 장면으로 먼저 찔러 본다.

### I — 설치 · 하네스 · CI(I16-1 ~ 6)
- **I16-1**: `uninstall.sh --purge` 가 `<CONFIG_DIR>-collector`(로컬 수집 프로세스 — portal.env 에 봉인 키 · 중앙 공유 토큰)도 지운다 — 링크 아님 · 폴더 · 소유 root 또는 서비스 계정 · `LOCAL_COLLECTOR=1` 표지일 때만(아니면 지우지 않고 남은 비밀을 알림). 순서 설정 폴더 → 수집 폴더 → 계정. 설정 폴더도 링크면 남기고 알림.
- **I16-2** 잠금 안내 `sudo find /proc …`(위 L14-2 정정) · **I16-3** 신호 규칙 정정(위 L14-5) · **I16-4** 스윕 허용 목록(위 하네스 줄).
- **I16-5** CI root 단계에 `ossecDbg2R`(출력 폴더 선점 · 위조 경쟁 e2e — 예전에는 CI 어디서도 돌지 않음) · `ossecDbg17I`. **I16-6** 관문에 `min_pass`(맨 위 test( 수 합 · 17I 가 대조)와 '파일 이름 줄 없음' 검사.
- 정정 둘: 16회차 변이 P3b 는 동치(node 22 는 파일 뒤의 이름 거름을 적용하지 않음) · '# pass > 0' 은 모자람(시험이 다 걸러진 파일도 통과 1로 셈).
- 시험 `ossecDbg17I` · 변이 47/47. 실기: Rocky 9 의 bash 5.1 INT 우선 · findutils 4.8 · 운영 /proc hidepid.

### R-a — 장부 · GPU 수집 · SSH 실행
- **판정 대기(결정 ①)**: ssh| 사유 머리로 갈래 — 확인 통함 / 판정 대기(쓰기 `sshCollect markSshHeld` 하나 · 읽기 `sshHeldKindOf` · 머리 없는 옛 기록은 대기). 대기 VM 은 다음 폴에 SSH 없이 게스트 작업 확인 하나만(장부 자리가 있을 때 · 폴의 끝에 하나씩) — 받아들임 → 확인 통함 · 거부 → vm| · 못 함 → 대기.
  행 글 `SSH_PENDING_TEXT` · 진단 `sshPendingVms` · 행 `sshPending` · `acctUnread` · `method`.
- **#C 멈춤(결정 ②)**: 이 프로세스에서 SSH 로 통한 VM 은 멈춤에서 뺌(문은 지남) · 그 VM 이 거부하면 모두 멈춤. 받아들인 한계: 재시작 직후(기억 없음 — 30분 빈 구간 그대로) · 새로 막힌 VM 이 넷 이상이면 넷째가 '모두 멈춤' 을 냄. 무리 전체 sshd 변경은 폴마다 ≤ 3 · 멈춤 한 번 ≤ 6.
- **되풀이 포함 4(결정 ④)**: 어디서도 통한 적 없는 계정은 그 vCenter 의 거부 로그온 수(되풀이 포함)가 `VC_REPEAT_MAX`(4)에 닿아도 멈춤 — 누름 다섯 [2,2,2,2,2] 합 10 → [2,2,0,0,0] 합 4. 상한 표 갱신: vCenter 하나 '서로 다른 VM 3 · 되풀이 포함 4'.
- **R16-M2**: `forgetVm(옛 계정, vcId, vmId)`(credsync 가 부름 — P) · 확인 고리의 `credsOf`(지금 저장 계정 키가 다르면 후보에서 뺌 — GPU 폴 · 게스트 조사가 `gpuStoredCredsOf` 를 넘김 · 다른 도구는 선택 인자 — **정정(19회차 C): 넘기지 않는 다섯 곳이 남아 R18-M2 가 됐다 · 이제 장부에 붙는 여섯 실행 자리 모두**). credsync 흉내 재현 confirmed · OS 판별 0/3 → 끊김 없음 · 3/3.
- **`acctBlockOf(creds, { vcId })`**(결정 ③ — 장부 밖 도구가 로그인 전에 끊김 · 식힘을 봄 · 읽기 전용 · 메모리만 — 재시작하면 모름). **정정(19회차 C)**: 굳은 끊김이 시한 없이 남아 pwrotate 가 재시작 전까지 풀 길이 없었다(R18-M1) — pwrotate 는 이제 `acctOutsideTry` · `acctOutsideTold`(아래 19회차 절).
- **R16-L2** 부분 성공 뒤 k-i 는 프롬프트가 비밀번호를 물을 때만(OTP · code · token · PIN 이면 보내지 않고 `SSH_SECOND_FACTOR` 실패) · **R16-L3** `sshPwSent` 는 IP 마다 · **R16-L6** 같은 자리를 다른 키가 쓰면 `<자리>|#2 … #4`(쓴 차례 · 메모리 · 비밀번호 파생 값 없음) · **R16-L4** 변이 A3 · Q11 시험.
  **19회차 정정(R18-L4 · R18-L5 — 사용자 결정 ③ 2026-12-24)**: ① R18-L4 — 17회차 판 `isPasswordPrompt` 는 15개 표 가운데 7개가 어긋났다(거짓 양성: 'One-time password (OATH)' · 'One Time Password' · 'Enter your one-time password' · '2차 비밀번호' 에 비밀번호를 답함 ·
  거짓 음성: 'Password for svc_token@…' · 'Password for decoder' · '(barcode01) Password' 에 답하지 않음). 코드 낱말에 one-time · OATH · 2차 · 2단계 · MOTP 등을 더하고, '@' 가 든 토막은 빼고 · 영어 코드 낱말은 낱말 경계로 본다(어긋남 0).
  ② R18-L5 — '첫 요소 k-i 는 그대로' 를 고쳤다: 한 번만 모드에서 **한 대화에 프롬프트가 둘 이상이거나 둘째 대화부터**는 같은 판정(첫 대화의 프롬프트 하나는 예전처럼 답함 — 낯선 장비 · 한계).
  첫 대화에서 끝내면 보내지 않음(`SSH_SECOND_FACTOR` · onPasswordSent 없음) · 둘째 대화부터면 판정 모름(`SSH_SECOND_FACTOR_UNSURE` — 인증 실패 꼴이 아님 · GPU 게스트 수집은 다른 IP 로 넘어가지 않음). 시험 `pwrotateNoPw19`.
- 로컬 수집 프로세스: 장부 · 식힘 · 정지 기록 파일이 프로세스마다 — 같은 계정을 중앙 직접 vCenter 와 넘긴 vCenter 에 같이 쓰면 상한이 프로세스마다(계정 하나에 8). 남긴 것(엣지와 같은 성질).
- 시험 `ossecDbg17Ra` 20 · 변이 42 중 41(동치에 가까움 1). 시험 열쇠는 `test/_sshKeyFixtures.js`(ssh2 스스로 만든 ed25519 의 약 0.3% 를 ssh2.Server 가 못 읽음 — 파일째 드물게 실패하던 원인).

### R-b — 화면 · 수동 길 · 중앙 정제
- GPU 진단 · VM별 계정 · 게스트 테스트 글을 확인 통함 / 판정 대기로 나눔(방식에 맞게 — 'SSH 직접' 은 그 VM 을 수집하지 않음 · auto 는 SSH 폴백만) · 중앙 정제 `sshPendingVms` · 행 `acctUnread` · `method` · `sshPending` · `sshUnread`(메인).
- vCenter 멈춤 글 `acctManual.vcStopWhyText()` 하나(확인 호출 포함 · 되풀이 포함 `VC_REPEAT_MAX`) · 결과 표가 행 상한에 닿으면 '표에 실린 행에는 실패한 VM 이 없습니다' · 정지 기록 못 읽음 건너뜀을 따로 셈.
- 화면 연결 변이를 잡는 렌더 시험 `web/src/views/gpuGuestRender17.test.jsx`(16회차 7/7 생존 → 12/12 잡힘). 시험 `ossecDbg17Rb` · 변이 40 중 39(동치 1).
- 메인 연결: 게스트 테스트의 ssh| 쓰기를 `markSshHeld` 로(표지 없이 쓰면 확인 통함이 대기로 읽혔다 — R-b 가 찾은 약속 밖 이음매).

### W — OS 보안 화면(W16-1)
- 하루가 지나 선택을 내린 뒤 닿은 '선택을 실은 내 회차' 의 증거: 내린 글 `PICK_AGED_CARRIED_TEXT`(그 회차가 선택을 실음 · 다시 고르면 한 번 더 시도 · 계정을 고친 뒤에) · 확인 글 `CARRIED_SEEN_LINE`. 내림 · 체크 · 풂 규칙은 그대로. '이미 시도했습니다' 라고 쓰지 않음(정지 대상은 회차 맨 뒤 — 아직일 수 있음).
- 속성 시험 시드 1 ~ 6만 위반 0 · 동작 시험 89/89(A/B) · 변이 20 중 15(동치 5).

### P — pwrotate ↔ 게스트 계정 장부(결정 ③ · R16-M2 ①)
- 로그인 전에 장부를 본다(`pwrotate/acctHold.js` → `acctBlockOf`): 게스트 작업 · SSH 로그온 전에 그 계정 키의 끊김 · 식힘을 보고 막혔으면 보내지 않음(login `'held'` · 장부에 넘기지 않음). 막힌 서버는 '닿지 못함' · `acct-held`(다시 대기로) · 검증은 '검증 대기'.
  **정정(19회차 C — R18-M1)**: 굳은 끊김은 '기다려도 풀리지 않음' 이었다 — 이제 식힘 뒤 실행마다 한 번 · 보낸 뒤 확인은 막지 않음 · 그 두 경우의 결과는 장부에 넘긴다(아래 19회차 절).
  엣지 묶음은 그 엣지 프로세스의 장부(중앙 장부의 끊김은 엣지에 전해지지 않음 — 남긴 것) · WinRM · ESXi · iDRAC 은 보지 않음.
- 비밀번호를 바꾼 VM 은 옛 키의 확인 후보에서 뺌(`credsync.syncStored` · `exec.runBatch` → `forgetVm`) — ① 만으로 credsync 흉내 네 장면(갱신 켬 · 끔 · 엣지 · GPU 폴) 모두 닫힘(② 만이면 넷 중 하나).
- 규칙 원문은 `docs/design/admin-password-rotation/README.md` '규칙 기록 — OS 보안 디버깅 17회차의 게스트 계정 장부 연결'(`pwrotate/CLAUDE.md` 는 크기 상한이라 줄을 더하지 못함 — 타협). 시험 `ossecDbg17P` 13 · 변이 35 중 34(동치 1).

## 반증 18회차 반영 — 19회차 C(2026-12-24 · 기준 개발 브랜치 d3e473b2b — main v3.131.0 병합 판)

18회차 반증 R: 중간 2(R18-M1 · R18-M2) · 낮음 9. 이 절은 묶음 C(중간 둘). 메인 판단(R18-M1): pwrotate 는 사람이 시작하는 실행이므로 장부의 수동 실행 규칙('식힘 뒤 누를 때마다 한 번')을 따른다 ·
변경을 보낸 뒤 그 새 값의 확인은 장부가 막지 않는다 · 통하면 장부의 통함이 끊김을 푼다 · 메모 · 사유가 푸는 길을 말한다. 시험 `ossecDbg19M1` 12 · `ossecDbg19M2` 5(둘 다 수정 전 판에서 실패 — 18회차 재현 값이 그대로 나옴).

### C-1 — R18-M1 장부의 굳은 끊김이 pwrotate 쪽에서 풀리지 않던 것
- 장부 밖 시도(`acctGate.acctOutsideTry` → 보냈으면 `acctOutsideTold` · pwrotate 쪽 자리 `acctHold.holdGate` 하나 · 통로 `chSsh` · `chGuest` 의 열기 · 확인이 부름):
  - 굳은 끊김(acct-cut)이 아니면 예전 그대로(`acctBlockOf` 의 식힘 갈래 — 결과를 넘기지 않음).
  - 굳은 끊김이면: 끊긴 뒤 · 그 키의 마지막 '보냈는데 결과 모름' 뒤 식힘(30분) 안은 막음(until = 한 번을 넣을 수 있는 시각) · 이 실행(pass)이 한 번을 썼으면 막음(until 없음) ·
    다른 대상이 그 키로 날아가는 중이면 그 결과를 기다린 뒤 다시 봄(통하면 끊김이 풀려 모두 들어감 · 거부면 held) · 그 밖은 이 대상이 그 한 번(굳은 끊김 길에서도 그 vCenter 멈춤 · 메모리 식힘은 그대로 막음).
  - 결과: 거부(잠금 표지 포함) → 장부가 센다(거부 세대 · 계정 셈 +1) · 굳은 끊김이면 그 시각에 다시 끊김(식힘 다시) · 그 실행은 한 번을 씀 / 보냈는데 판정 못 함 → 세지 않되 그 실행은 씀 · 그 시각부터 식힘 /
    받아들여짐 → 끊김을 푼다(메모리 식힘도) / 보내지 않음(닿지 못함 · 호스트 키 · 비밀번호 방식 없음 · more-auth · 비밀번호 없이 받아 줌) → 날아가는 표지만 거둠(다음 대상이 다시 봄 · 받아 준 로그인은 끊김을 풀지 않음).
  - 날아가는 시도가 `OUT_FLY_MS`(5분) 안에 알리지 않으면 '결과 모름' 으로 접음 · 대상 시한 신호가 오면 기다리지 않고 막음 · 한 번을 쓴 실행 기억 `OUT_PASSES_MAX`(64 — 넘으면 오래된 것부터) · 도구의 깨끗한 통함이 끊김을 지우면 이 기억도 지움.
  - 통함이 풀어 주는 것은 끊김 · 메모리 식힘뿐 — 근거 없음 D · 계정 셈 · cap · 확인 후보 · anyOk 는 그대로(그것은 VM 들의 거부이고 물리 서버의 통함은 VM 의 근거가 아니다): 다음 도구 거부는 예전 셈으로 판정(어디서도 통하지 않음 → 거부 1 에서 다시 끊김).
    장부 결정이 걸려 있으면(확인 중 · 미룬 결정) 그 결정에 맡긴다(무른 끊김을 다시 연 수동 실행의 확인이 판정 못 함이면 수동 회복 그대로). 디스크 정지 기록은 건드리지 않는다(그 도구의 기록 — 주기 도구는 그 기록으로 계속 건너뜀).
- **보낸 뒤 확인(`afterSend: true`)**: 그 값이 pwrotate 가 바로 그 대상 · 그 계정에 변경으로 보낸 예정 값일 때(원장 선기록 sent · check) — 막지 않는다(식힘 · 그 vCenter 멈춤도) · 결과(통함 · 거부)는 위와 같이 넘긴다.
- 실행 경계(pass — 엔진이 통로 옵션으로 넘김 · 꼴 `/^[\w.:|-]{1,160}$/` · 비밀번호 파생 값 없음): 러너 실행 한 번(사전 점검 · 변경 단계 · 검증 · 재검증 · 주기 재검증 각각)이 하나. 표지가 없으면(옛 엔진) 시간 경계만 — 그 키에 식힘마다 한 번 · 한 번에 하나.

  | 단계 | 굳은 끊김 키(식힘 지남)의 로그인 | 표지가 이어진 판 | 표지 없는 판 |
  |---|---|---|---|
  | 사전 점검 실행 | 기존 값 찾기 후보 | 실행당 ≤ 1(거부면 그 실행의 남은 대상 held) | 식힘마다 ≤ 1 |
  | 변경 실행 — 기존 값 찾기 | 후보 | 실행당 ≤ 1 | 식힘마다 ≤ 1 |
  | 변경 실행 — 보낸 뒤 확인 · 첫 검증의 보낸 값 | 예정 값(afterSend) | 막지 않음 — ~~대상 · 계정마다 그 한 번 — pwrotate 예산~~(**20회차 R20-L6 정정**: 변경 뒤 확인은 대상 · 계정마다 한 번이지만, '검증 대기' 로 남은 계정의 첫 검증은 사람이 누를 때마다 다시 나가고 시도 예산 · 식힘이 보지 않는다 — 사용자 결정 '보낸 뒤 확인은 막지 않는다' 그대로 · 누름마다 ≤ 1) | 표지 없음 — 위 규칙 |
  | 주기 재검증(자동 — 20회차 R20-L5) | 원장 현재 값 · 통했던 값 | **보내지 않음**(held acct-cut-auto — 장부의 주기 규칙과 같다 · 사용자 결정 '자동은 보내지 않음') | 같음 |
  | 검증의 경유(보낸 값 아님) · 재검증 · 주기 재검증 | 원장 현재 값 · 통했던 값 | 실행당 ≤ 1 | 식힘마다 ≤ 1 |
  | 엣지 회차 | 엣지 프로세스의 장부 | 표지가 묶음 args 로 가면 실행당 ≤ 1 | 그 엣지에서 식힘마다 ≤ 1 |
  - 실행이 여럿 겹쳐도: 한 실행의 그 한 번이 거부면 다시 끊겨 다른 실행은 식힘 뒤 — 그 키에 pwrotate 가 더하는 실패 로그온은 식힘(30분)마다 ≤ 1(보낸 뒤 확인 제외). 상한 표의 '식힘 뒤 +1'(수동 누름) 줄과 같은 값.
- 메모(`acctHold.heldNote`): acct-cut 은 '…Z 뒤부터 실행마다 그 값으로 한 번 시도(통하면 풀림 · 거부면 그 실행의 남은 서버에는 보내지 않음)' · 시각 없음은 '이 실행은 한 번만 · 다음 실행이 식힘 뒤 한 번 더(저장 계정을 고쳤다면 옛 값)' ·
  acct-cool · vc-stop 은 '…Z 뒤 풀림 — 그 뒤 다시 대기로 돌리거나 검증을 다시'(vc-stop 은 '다른 vCenter 는 막지 않음'). 엣지 회신 정제는 acct-cut 의 시각도 싣는다(하루 넘게 앞선 시각만 버림). 사유 문구 `REASONS['acct-held']` 는 묶음 A(classify.js) — 바꿀 글을 메인에 넘김.
- 재현 고정(수정 전 → 후): §B18-3 물리 서버 SSH held · 접속 0 → ok · 접속 1 · 끊김 풂 / §B18-4 엔진 사전 점검 unreachable · acct-held → pending / §B18-5 보낸 뒤 확인 held · 접속 0(지금 · 7일 뒤) → ok · 끊김 풂 / 같은 실행 여섯 동시(거부) held 6 · 접속 0 → 접속 1 · held 5.

### C-2 — R18-M2 credsOf 를 넘기지 않던 다섯 곳 · 손으로 바꾼 저장 계정
- 확인 고리의 `credsOf: gpuStoredCredsOf` 를 OS 보안 실행기(`ossec/runner.js`) · OS 판별(`inventory/osScanner.js`) · 심층 검색(`search/deepSearch.js`) · 두 수동 길(`guest/acctManual.js` — 게스트 테스트 · 계정 추가)에도 넘긴다 —
  모두 GPU 게스트 설정(`resolveVmCreds`)으로 계정을 푼다(같은 함수 · 판정 하나). 장부에 붙는 실행 자리(`createAcctRun({`) 여섯 모두 넘기는지 시험이 소스를 훑는다.
- **GPU 게스트 설정 저장이 바뀐 저장 계정을 옛 키의 확인 후보에서 뺀다**(`gpu/settings.js saveGpuGuestSettings` · `applyPulledGpuGuestSettings` — 화면 PUT · 키볼트 · pwrotate 저장 계정 갱신 · 엣지의 중앙 배포 적용 어느 길이든 · 도구와 무관):
  바뀐 자리 판정은 순수 `changedGuestKeys`(VM 별 칸 추가 · 바꿈 · 지움 → 그 VM 은 `forgetVm` · 공용 계정 바뀜 → 그 vCenter 의 그 출처('vc' · 'vc-win') 후보를 `forgetShared` — VM 별 칸이 옛 공용 키와 같은 VM 은 남김 · 손으로 넣은 계정(input) 후보는 보지 않음).
- 재현 고정: §P2 OS 판별이 거부를 냄 — 수정 전 `{"cut":"confirmed","hard":true,"confirmTo":["Y"],"diskX":"account","osFound":0}` → 수정 뒤 `{"cut":null,"confirmTo":["X"],"diskX":null,"osFound":3}`(GPU 폴 대조는 전후 같음).
- 남는 한계(결함 아님 — 반증 그대로): 저장 계정은 그대로이고 VM 비밀번호만 바뀐 경우는 '저장 계정이 틀렸다' 와 구별할 근거가 없다.

### C-3 — 덧붙임: GPU 물리 서버의 인증 정지가 비밀번호 확인 없이 풀리던 두 길(병합 담당이 찾음 — 시험 `ossecDbg19Phys`)
- 수집(`gpu/physicalPoller.js pollPhysicalOnce` — 주기 · 지금 수집): 통하면 비밀번호를 보냈는지 보지 않고 phys| 정지를 풀었다 → 그 로그인의 `sshPwSent`(sshCollect — 그 IP 의 짝)가 거짓이면
  읽은 값은 싣되 정지를 풀지 않는다(판정 `sshaccess/loginMark.js pwUnprovenLogin` — pwrotate · sshaccess · GPU 게스트와 같은 코어).
- 접속 시험(`POST /admin/gpu-physical/test`): 저장 계정으로 읽기가 되면 '수집 OK' + 정지 풂이었다 → 로그인이 됐는데 비밀번호를 보내지 않았으면 `ok:false` · `code:'pw-unasked'` · `login:false` · `read:false` ·
  글 `sshaccess/loginOnce.js PW_UNASKED_REASON`(가져다 씀 — 복제 없음) · 표본 없음 · 시험 기록(trace)은 그대로 · 정지를 풀지 않음(입력 비밀번호 시험도 같은 답). 화면(`PhysicalGpuManager.jsx`)은 고치지 않았다 — 지금 화면이 `read` 거짓 + `error` 를 '❌ 글' 로 그린다.
- 재현(실제 ssh2 서버 — 이 기계의 루프백이 아닌 IPv4 · 키 `_sshKeyFixtures.js`): 수정 전 none · 질문 없는 k-i 수락에서 지금 수집이 정지를 풂 · 접속 시험 `{ok:true, read:true, authStopCleared:true}` → 수정 뒤 정지 그대로 · `pw-unasked`.
  대조(비밀번호로 통함 — 정지 풂 · 수집 OK · 비밀번호 거부 · 닿지 못함은 예전 그대로). 변이 9 중 9 잡힘.
- 남긴 것: 자동 등록 · 대역 일괄 등록(`detectPhysicalGpu` — 알림 없음)은 묻지 않고 받아 준 로그인에서도 넣은 비밀번호를 저장한다(설계 README 'pwrotate SSH — 비밀번호 확인 없는 로그인' 의 남긴 것 ② 그대로 — 이번 범위 밖).

### C-4 — 묶음 A 의 부탁: pwrotate `chSsh` 가 sshExec 의 2단계 오류 둘을 가른다(시험 `ossecDbg19M1` '2단계 오류 둘')
- 첫 대화가 비밀번호와 함께 코드를 물어 끝냄(`code:'SSH_SECOND_FACTOR'` · partialAuth 없음 · 보내지 않음): 'no-password'(틀린 사유) → 'more-auth'(그 계정의 다음 후보를 보내지 않음 · 장부 none).
- 둘째 대화부터 코드를 물어 끝냄(`code:'SSH_SECOND_FACTOR_UNSURE'` · `pwVerdictUnknown` · 보냄): 표지로 'error'(보낸 뒤 판정 모름 — 기존 값 찾기 멈춤 · 검증 대기 · 재검증 unproven · 장부 sent).
  'more-auth' 로 두지 않는다 — 러너(`settleReverifySent`)가 보낸 more-auth 를 '맞은 값' 으로 읽어 주기 재검증이 다시 보낸다(틀린 값이면 PAM 실패가 주기마다).
- 남긴 것: ② 의 사유 글이 '접속 실패' 다 — 새 로그인 갈래(분류 · 엔진 — 묶음 A 파일)가 있어야 바른 글을 낸다 · ① 의 more-auth 글('비밀번호는 맞지만')도 값 판정 없이 말하게 고칠 것(메인 · A 에 부탁).

### 병합(19회차 C 묶음 끝) — 개발 브랜치 머리 `cea044f9e`(main v3.131.2 병합)
- 충돌은 `docs/ARCHITECTURE.md`(생성 절) 하나 — 받는 쪽을 받고 다시 만듦. 자동 병합된 `ossec/runner.js` · `inventory/osScanner.js` · `search/deepSearch.js` 는 main 의 `clearAuthStop(id, { dev })` 와 이 묶음의 `credsOf` 가 함께 들어감.

### 결정 밖 판단(19회차 C)
1. 장부 밖 통함은 끊김 · 메모리 식힘만 푼다(D · 계정 셈 · 근거는 잇는다) — 깨끗한 통함처럼 다 지우면 물리 서버에서 통하는 값으로 VM 들이 다시 4 씩 거부할 수 있었다. 대가: 끊김이 풀린 뒤 도구의 첫 거부는 바로 다시 끊김(통하던 계정이면 확인 1 ~ 2 포함).
2. 같은 키의 다른 대상은 날아가는 한 번의 결과를 기다린다(바로 held 로 돌려주면 그 한 번이 통해도 같은 실행의 나머지가 '닿지 못함' 으로 남았다).
3. 보냈는데 판정 못 함(시한 · 끊김)은 세지 않되 그 실행의 한 번으로 · 식힘의 시작으로 본다(실패 로그온이었을 수 있다 — 잠금 쪽으로 보수적).
4. more-auth(값은 맞고 다른 인증을 더 요구) · 비밀번호 없이 받아 준 로그인은 실패도 통함도 아니다(한 번으로 세지 않음 · 끊김을 풀지 않음).
5. 결정 2(저장 함수 정리)는 라우트가 아니라 저장소에 뒀다 — 저장 계정을 바꾸는 다른 길(키볼트 · credsync · 엣지 배포 적용)도 같은 정리를 받는다.
6. 오류면 막지 않는다(`acctOutsideTry` 의 catch — 17회차 heldOf 와 같은 쪽).

### 남긴 것(19회차 C — 다음 점검의 첫 후보)
- ~~엔진(`pwrotate/engine.js` — 묶음 A) · 러너 · `exec.runBatch` · 엣지 일꾼이 `pass` · `afterSend` 를 넘기는 연결은 메인이 합칠 때 잇는다 — 잇기 전에는 표지 없는 판(시간 경계 · 보낸 뒤 확인도 일반 규칙)이다.~~ → **정정(메인 연결 — 아래 절)**: 이었다.
- ~~사유 문구 `REASONS['acct-held']`(묶음 A) — 메인에 넘긴 글로 바꿀 것.~~ → 메인이 합칠 때 바꿨다(푸는 길 · 숫자 · 백틱 없음).
- `server/src/ossec/CLAUDE.md` 의 '장부 밖은 `acctBlockOf`' 줄은 크기 상한(15,000B) 때문에 고치지 않았다(이 절이 정본).
- 변이 생존 2(동치에 가까움 · 방어 줄 — 아래 시험 줄).
- 실기 24(실제 pwrotate 회차에서 굳은 끊김이 후보 값에 걸리는 빈도와 운영 차례)는 그대로.
- 시험 `ossecDbg19M1` 12 · `ossecDbg19M2` 5 · `ossecDbg19Phys` 3 · 변이 42 중 잡힘 40(첫 판 37 → 시험 보강 3) + 덧붙임 9 중 9 · 2단계 분류 4 중 4 · 생존 2(C15 끊김 없을 때의 통함 처리 — 끊김 없이 메모리 식힘이 남는 길이 없음 · C29 SSH 열기의 남은 길 알림 — 도달하는 예외 길 없음).

### 메인 연결(19회차 — 두 묶음을 합친 판 · 시험 `pwrotatePass19`)
- **두 묶음 합치기**(묶음 A `merge130` + 묶음 C `fix19c` — 기준 `cea044f9e`): 충돌 3(GPU 물리 폴러 같은 줄 — 판정 코어를 쓰는 C 판 · 설계 README · 생성 문서) · **뜻 충돌 1** —
  첫 대화가 비밀번호와 함께 코드를 물어 보내지 않고 끝낸 로그인을 A 시험은 `no-password`, C 통로는 `more-auth` 로 봤다. `more-auth` 로 맞췄다(서버가 2단계를 요구 · 값 판정 없음 ·
  러너는 **보낸** more-auth 만 맞은 값으로 읽는다 — `settleReverifySent` · `unsent`). 사유 글 `more-auth` 가 '비밀번호는 맞지만' 이라 단정하던 것을 두 경우에 맞게 고쳤다(C-4 남긴 것의 ①).
- **`pass` · `afterSend` 연결**(C 약속 그대로): 러너 `background()` 가 실행 한 번마다 `run.pass = op.id:mode:시작 시각`(비밀 아님 · 비밀번호 파생 값 없음) →
  로컬 `runBatch({…}, { pass })` · 엣지 묶음 **args** `pass`(secret 이 아니다) → 엣지 일꾼 `runBatch(…, { pass: 글자면 160자까지 · 아니면 null })` → 실행기가 `runTarget` · `verifyTarget` hooks 로 →
  엔진이 통로 `open` · `validate` 옵션으로. `afterSend: true` 는 엔진 5단계(변경 뒤 확인 — 자신의 열기 · 다른 계정의 확인 · 관리자 경유)와 러너 `verifyInput` 의 첫 검증(`re` 없음 — 보낸 계정의 예정 값 ·
  경유 값이 보낸 예정 값일 때)에만. 재검증 · 주기 재검증 · 기존 값 찾기 · 원장 값 · 통했던 값의 경유에는 없다.
- 시험 `pwrotatePass19` 4: 러너 회차 넷(다 바뀜 · 결과 못 받음 · 로그인 계정의 결과 못 받음 · su 없는 세션)에서 단계마다 표지 하나 · 실행마다 다른 표지 · afterSend 자리 ·
  굳은 끊김 키(식힘 지남)를 가진 대상 둘의 사전 점검이 그 키로 한 번만 보내고 나머지 held · 그 실행의 표지는 한 번을 썼고 다른 표지는 열림 · 엣지 일꾼의 표지 정리 · 엣지 회차(가짜 엣지 펌프)에서
  중앙이 실은 표지 = 통로가 본 표지 · 엣지 첫 검증의 경유 afterSend. **변이 14 중 14 잡힘**(연결 자리 하나씩 되돌림 — 수정 전 판에서는 표지가 [null] · afterSend 가 없음).
- 남긴 것: 둘째 대화부터 코드를 물어 끝낸 로그인(C-4 ②)의 사유 글은 여전히 '접속 실패'(`error` → `network`)다 — 새 로그인 갈래가 필요하다(낮음 · 글만 틀림 · 장부 재설계 회차에 함께 본다).

## 반증 20회차 반영 — 21회차 수정(2026-12-25 · 기준 개발 브랜치 449b91bc2 — 19회차 합친 판)

20회차 반증(합친 판 전체): 높음 1 · 중간 3 · 낮음 7. 사용자 결정(12-25) 넷: H1 '이번엔 예전 꼴' · M1 '보내지 않은 것은 뒤로' · M3 '해시 대조로 확인' · L5 '자동은 보내지 않음'.
시험 `ossecDbg20` 8 · `pwrotatePass19`(주기 재검증 표지 · 메모 떼기) · `pwrotateNoPw19`(2단계 오류 꼴 · 프롬프트 표 41줄) · `sshNoPwCallers19`(호출부 셋) — 변이 19 중 18 잡힘(생존 1 = 동치: 2단계 오류는 level 과 문구 둘로 인증 실패를 싣는다 — 하나를 지워도 다른 하나가 판정).
- **H1**(재현 — 19회차 결정 ③ 의 구현이 만든 회귀): 비밀번호 뒤 둘째 대화에서 코드를 묻는 서버의 오류가 인증 실패 꼴이 아니어서 주기 수집기 넷(GPU 게스트 폴 · 스토리지 · 사용률 · GPU 물리)이 멈추지 않고
  같은 비밀번호를 주기마다 다시 보냈다(GPU 폴 VM 6대 — 수정 전 3 · 0 · 0 · 0 → 19회차 판 6 · 6 · 6 · 6). 이제 `proxy/sshExec.js` 의 둘째 대화 오류가 인증 실패 꼴(level · 문구 '인증 실패(authentication failed)' — **21회차 정정: 첫 판은 셋 모두에 문구를 넣어 결정 범위를 넘었다 — 아래 21회차 절** ·
  글로만 가르는 사용률 폴러 · 엣지 결과도 같은 답). '판정 모름' 은 표지 `pwVerdictUnknown` 으로만 — pwrotate `chSsh` 가 읽어 'error'(보낸 뒤 판정 모름). GPU 수집의 따로 길을 걷어냈다(자격증명 거부 길 — 다른 IP 로 가지 않음 · authFailed).
  대가(예전과 같음): 맞았을 수도 있는 비밀번호가 계정 장부에서 거부로 세어진다 — 그 서버만 멈추는 장치는 장부 재설계 회차.
- **M1**(재현 — 메인 병합이 만듦): 첫 대화가 비밀번호와 함께 코드를 물어 **보내지 않고** 끝낸 more-auth 가 실제 거부 · held 보다 앞서 '닿지 못함 · more-auth' 로 가렸다.
  통로가 `unsent` 를 달고 엔진이 그 more-auth 를 pw-unasked 와 같은 자리(거부 · held 뒤)에 둔다. 보낸 뒤 부분 성공의 more-auth 는 예전처럼 앞선다.
- **M2**(재현): 장부 밖 거부(`acctOutsideTold` 'reject')가 굳은 끊김을 다시 걸며 새 끊김 id 를 만들어, 붙어 있던 수동 실행이 본 적 없는 끊김이 되어 식힘마다 다시 열렸다 — 끊김 id 를 잇고 시각만 새로(~~기록 자리도 잇는다~~ — 21회차 R21-M2 정정).
- **M3**(재현): 로그인 계정은 sudo 가 되고 바꾼 계정의 su 만 묻지 않는 서버는 변경 뒤 영영 '검증 대기' 였다 — 변경 뒤 확인 · 검증에서 su 가 묻지 않으면 root 권한으로 shadow 해시 대조
  (nologin 계정과 같은 길 · 바꾼 값은 PAM 에 보내지 않음 — 승격이 sudo · su 면 승격 비밀번호는 그 승격에 나간다): 같으면 변경됨(사유 `su-unasked-hash` — 묻지 않음 메모는 달지 않는다) · ~~다르면 거부~~(21회차 R21-L2 — '다름' 은 근거로 쓰지 않음) · 그 밖은 예전처럼 검증 대기 · pw-unasked.
- **L5**: 주기 재검증(자동)은 굳은 끊김 키로 보내지 않는다 — 러너 `periodic`(opts.auto) → 로컬 runBatch · 엣지 묶음 args → 엣지 일꾼 → 실행기 → 엔진 → 통로 → `holdGate` → `acctOutsideTry`(held `acct-cut-auto` · 메모 '주기 재검증은 그 값으로 보내지 않습니다').
- **L1**: 장부 메모 글(`acctHold.heldNote`)에서 가운뎃점을 없앴다 — 대상 메모 조각을 ' · ' 로 잇고 떼기가 그 글자로 쪼개 조각이 남아 쌓였다(재검증 메모도).
- **L2**: 값에 NUL 이 있으면 su · 변경 명령에 넣지 않는다(`linux.js oneLine` — NUL 하나짜리 값이 묻지 않는 su 에서 '읽음' → ok). **L3**: 511자 서술 정정(실측 — 그 su 는 줄 전체를 읽는다).
- **L4**: `isPasswordPrompt` — 영어 코드 낱말 경계는 '글자 · 숫자 · 밑줄 · 하이픈이 아닌 것'(하이픈 든 계정 이름을 코드로 읽었다) · 비밀번호 낱말에 붙은 코드 낱말(OTPpassword · password_otp)은 코드 ·
  1회용 · 일회 용 · 보안카드 · SecurID · Challenge · 2factor 를 더함(표 41줄 어긋남 0 · 선형).
- **L6**: 위 C-1 표의 '보낸 뒤 확인은 그 한 번 · 예산이 셈' 정정(동작은 결정 그대로 — 문서만). **L7**(시험 공백): X23 메모 떼기 · 주기 표지는 위 시험이 덮는다. 남은 생존(X31 · X45/X48 · X47 · 웹 JSX 배선 3)은 장부 재설계 회차에서 다시 본다.
- 남긴 것: 둘째 대화부터 코드를 물어 끝낸 로그인의 pwrotate 사유 글은 '접속 실패'(error → network) · 그 서버만 멈추는 장치 · main v3.131.3 '표기 장부' 와의 병합(다음 절).

### 반증 21회차 반영 — 22회차 수정(2026-12-25 · 기준 6a0449534)
21회차 반증: 높음 0 · 중간 2 · 낮음 7(20회차 높음 1 · 중간 3 은 닫힘 — R20 하네스를 새 판으로 다시 돌려 수정 전 판과 같은 수 · 상한 표 열한 개 그대로).
- **R21-M1**(재현 — 20회차 첫 판이 결정 범위를 넘음): 오류 문구 셋 모두에 '인증 실패' 낱말을 넣어, 글로 가르는 호출부(`loginOnce` · `sshaccess/service.js` · `connTest` · 스냅샷 · 사용률 폴러)가
  **비밀번호를 보내지 않은** 첫 대화 오류와 **비밀번호가 맞은** 부분 성공 오류까지 '로그인 거부' 로 셌다(확인하러 간 서버가 첫 대화 2단계 서버면 받은 비밀번호 0 인데 공통 계정 전체가 멈춤).
  사용자 결정 H1 은 둘째 대화에 대한 것이었다 — 두 문구를 19회차 그대로 되돌렸다(결정 밖으로 넓힌 것을 거둔 것 · 새 결정 아님). 시험: 한 번 로그인이 첫 대화 · 부분 성공은 거부가 아니고 둘째 대화만 거부.
- **R21-M2**(재현): 끊김의 기록 자리까지 이은 탓에 관리자 해제 뒤의 장부 밖 거부가 '해제됨' 으로 읽혀 버려졌다(주기 실행 거부 0 → 4) — id 만 잇는다.
- **L1**: 사유 글 `REASONS['acct-held']`(통로 validate 가 'held' 를 글자로만 돌려주면 재검증 메모가 이 글로 떨어진다)에서도 가운뎃점을 없앴다.
- **L2**: 해시 대조의 '다름' 은 근거로 쓰지 않는다 — 승격 명령이 승격 비밀번호 줄을 읽지 않으면(sudo 의 명령별 NOPASSWD 등 — 추정) 그 줄이 값으로 읽혀 맞는 값이 '다름' 이 되고 되돌리기까지 불렀다. '같음' 만 변경됨.
- **L4**: 코드 낱말 더함(duo · rsa · sms · 2-factor · secondfactor · dynamic · 일회성 · 추가 인증 · 임시) · 경계에 점 · 역슬래시 · 빗금 · 따옴표(mfa.svc · CORP\otp · verify's 는 이름) — 표 57줄 어긋남 0.
- **L5**(시험 공백): 엣지 args · 엣지 일꾼의 periodic · 실제 통로 셋(SSH open · 게스트 open · validate)의 periodic · 해시 대조의 승격 비밀번호(변경 · 검증) · `bySu` 조건 · 기록 자리 — 시험을 더했다(변이 16 중 16 잡힘).
- **L6**: 2단계 서버의 오류 글을 고정 글로 지우지 않는다(GPU 수집 `cleanSshErr` · 한 번 로그인 · 연결 시험의 거부 글에 까닭을 붙인다).
- **L7**: 문서 정정 — 이 절 앞의 모델 이름을 뺐다 · 해시 대조의 'PAM 에 보내지 않음' 은 바꾼 값에만 · **옛 엣지 + 새 중앙**: 옛 엣지는 `args.periodic` 을 몰라 그 법인의 주기 재검증은 예전 규칙(굳은 끊김 키에 실행마다 한 번)으로 나간다 — 엣지 자동 업그레이드가 끝날 때까지.
- **L3**(남김): `su-unasked-hash` 는 계정 사유 칸에만 오른다(대상 사유 칸에는 nologin-hash 처럼 오르지 않음 — 같은 꼴) · 보내지 않은 more-auth 는 메모를 달지 않는다(사유 글이 말한다).

### 반증 22회차 반영 — 23회차 수정(2026-12-25 · 기준 8870f2e0f)
22회차 반증: 높음 0 · 중간 1 · 낮음 5(21회차 중간 2 닫힘 · R20-H1 닫힌 채 · 상한 표 그대로). 사용자 결정 필요 없음 — 21회차 M1 되돌림(결정 범위)도 맞다고 판정.
- **R22-M1**(재현 — 21회차 L4 수정이 만든 회귀): 이름을 가리려고 **경계 글자**에 빗금 · 점 · 역슬래시 · 따옴표를 더해 'Password/OTP' · 'OTP/Password' · 'Password (MFA/OTP)' · 'Password.OTP' · "Enter 'otp' password"
  를 비밀번호 프롬프트로 읽었다(여러 프롬프트 · 둘째 대화 · 부분 성공 뒤면 코드 자리로 비밀번호). 경계는 20회차 판으로 되돌리고, 이름은 **토막째** 뺀다(`NAME_PIECE_RE` — '@' · 글자 사이의 점 · 역슬래시 · 소유격 's ·
  비밀번호 낱말이 든 토막은 빼지 않음). 표 65줄 어긋남 0 · 선형.
- **L1**: 낱말 rsa · dynamic · 임시 를 뺐다('RSA key password' · 'Dynamic DNS password' · 임시 비밀번호는 보통 말 — 보내지 않는 쪽이었지만 맞는 로그인을 막았다).
- **L2**: 해시 '다름' 은 사유 `su-unasked-hash-differ` 로 남긴다('모름' 과 구별 · 되돌리기는 부르지 않음 · 검증 길은 pw-unasked 그대로 — 남김).
- **L3**(남김 · 19회차부터 · 결과는 수정 전과 같음): 첫 대화 오류(비밀번호를 보내지 않음)를 level 만으로 거부로 세는 곳 둘(`bmstor/collect.js` authFailed · `sshaccess/readServer.js`) —
  같은 단독 비밀번호 무리의 다른 서버가 첫 주기에 수집되지 않는다(비밀번호는 나가지 않음 · 계정은 멈추지 않음). 장부 재설계 회차에서 '보냄' 표지로 가른다.
- **L4**(시험 공백 Z10 · Z08 · Z15): 빗금 경계(표 행) · 연결 시험의 2단계 까닭 글 · acct-held 사유 글의 가운뎃점 — 시험을 더했다(변이 7 중 7 잡힘).
- 알릴 사실(반증): 부분 성공 서버(비밀번호는 맞음)의 사용률 수집은 멈추지 않아 주기마다 비밀번호가 한 번씩 나간다 — 수정 전 판과 같다(그 값은 맞아 잠금 셈에 들지 않는다 — 추정).

### 반증 23회차 반영 — 24회차 수정(2026-12-25 · 기준 68e8df4a0)
23회차 반증: 높음 0 · 중간 0 · 낮음 4(R22-M1 닫힘 · 선형 · 상한 표 그대로).
- **L1**(재현 — 22회차 판): 이름 토막을 자리와 상관없이 빼 'Password and otp.code' · 'Password + OTP(v2.0)' · 'Password and OTP\PIN' · "otp's password" 에 비밀번호로 답했다 —
  이름은 **이름이 올 자리**(맨 앞 토막 · 'for' 바로 뒤 · 괄호로 싸인 토막 · '@' 토막은 어디서든)의 토막만 뺀다 · 소유격은 밑말이 코드 낱말이 아닐 때만 이름("verify's password" 는 이제 답하지 않음 — 보내지 않는 쪽) · 표 78줄.
- **L2**(재현): 해시 '다름' 사유가 다음 검증 한 번에 지워졌다(검증 길이 pw-unasked 만 돌려줌) — 검증 길도 계정에 `hashDiffer` 표지를 싣고 러너 `waitReasonOf` 가 `su-unasked-hash-differ` 를 pw-unasked 보다 앞세운다 · 엣지 정제가 표지를 지킨다.
- **L3**(시험 공백 W7 · W9): 사유 표의 다름 글 · 소유격 앵커 · 괄호 자리 — 시험을 더했다(변이 9 중 9 잡힘).
- **L4**(받아들인 한계): 이름이 코드 낱말 그대로면 답하지 않음(Password for otp · duo · sms — 안전한 쪽) · 'RSA password' · '임시 비밀번호' 는 답함(22회차 L1 과 맞바꿈) · 새 엣지 + 옛 중앙이면 새 사유 둘이 '내부 오류' 로 보인다(옛 중앙의 사유 표에 없음 — 중앙을 먼저 올리면 생기지 않는다).

- 남긴 것: 둘째 대화부터 코드를 물어 끝낸 로그인의 pwrotate 사유 글은 '접속 실패'(error → network) · 그 서버만 멈추는 장치 · main v3.131.3 '표기 장부' 와의 병합(아래 '병합 — 회차 장치 × 표기 장부' 절).

## 같은 계정의 다른 표기(2026-12-24 — `acctGate.js` 머리말 '표기' · `guestScanScheduler.js` 작업 무리의 가드)
**무엇이 틀렸나**(재현 — 같은 vCenter · 맞는 표기 A · 틀린 도메인의 표기 B · 게스트 조사 두 작업 · 11분 간격): VM 12대에서 B 의 거부가 `12 0 0 12 0 0 12 …`(약 33 ~ 44분마다), 그때마다 A 도 두 주기를 쉬었다.
B 가 먼저 돌면 A 는 한 번도 조사하지 못했고(정지 기록이 무리 전부에 쓰였다), VM 2대면 주기마다 거부 2 가 끝없이 이어졌다. 원인 셋:
① 연속 거부 뒤의 확인이 A 로 통했던 VM 에 **A 의 표기로** 나가 늘 '계정은 맞다' 였다 ② A 의 통함이 B 의 작업 · VM 정지 기록까지 지웠다 ③ B 의 거부로 생긴 vCenter 멈춤 · 기록이 A 에도 걸렸다.

**구조** — 상태 기계는 그대로 두고 **겹친다**. 계정 장부(main)는 모든 표기의 사건으로 예전 규칙 · 상한 그대로 돌고, 표기가 둘 이상 나타나면 표기마다 같은 장부(`own`)가 하나씩 생겨 그 표기의 사건만 본다.
**두 장부가 모두 허락해야 시도한다.** 표기가 하나면 표기 장부가 없어 예전과 같은 길이다(무작위 3,000장면 비교에서 다른 것 0).
- 표기(`spellOf`): `도메인\이름` · `이름@도메인` 은 소문자로, 도메인이 없으면 적힌 그대로(리눅스 로컬 계정은 대소문자가 다르면 다른 계정).
- 자리는 모든 대상이 같은 차례로 쥔다(표기 줄 → 표기 자리 → 계정 줄 → 실행 문 → 계정 자리). 처음 보는 표기는 제 장부가 아직 통한 적 없으므로 한 대씩 들어간다.
- 굳은 끊김은 거부한 표기만 수동 회복까지 막는다(`cut.by`). 거부하지 않은 표기는 30분 쉰 뒤 한 번 본다. 어디서도 통한 적 없이 주기 실행의 거부 합이 `AUTO_MAX`(5 = 상한 4 + 한 번 다시)에 닿으면 모든 표기가 멈춘다(`cut.all`).
- 확인 후보: 거부가 새로 말해 주는 표기 먼저 · 그 안에서 마지막 통함 뒤 거부가 적은 표기부터(`rankOf`). 확인 횟수는 예전 그대로 둘까지.
- 기록의 표지 셋 — `OWN_MARK`(그 표기만의 거부 · 다른 표기가 통해도 남는다) · `OTHER_MARK`(거부하지 않은 표기의 무른 기록) · 계정 전체의 끊김(`isConfirmedStop` — 어느 표기든 통하면 풀린다).
- 게스트 조사의 가드: `clearAuthStop` 은 같은 표기의 작업만, 계정이 깨끗하게 통하면 `clearOthers` 가 다른 표기의 작업에서 그 표기만의 것이 아닌 기록을 지운다. VM 단위 정지도 같은 표기의 통함만 푼다.
- **두 표기가 다 맞는데 잠깐 거부된 것**(계정 잠금 · VM 몇 대)은 한쪽이 다시 통하면 다른 쪽도 수동 없이 돌아온다(4판 반증이 찾은 둘 — 앞 판에 없던 일이라 고쳤다):
  계정이 끊겨 함께 식힌 표기 장부는 '한 번 다시' 를 돌려받고(`cut.quiet` · `relax`), 표지 없는 '확인하지 못함' 기록은 계정의 일로 보고 풀며(`isSharedUnconfirmed`), VM 단위 정지는 그 표기가 그 vCenter 에서
  통한 적 있으면(`spellingPassed`) VM 마다 한 번만 다시 연다(`reopenedVms` — 그 표기로 다시 통해야 또 한 번). 그 VM 이 계속 거부하면 더해지는 거부는 하나다.
- **미룬 결정은 대상이 끝날 때마다 · 내릴 것이 없을 때까지 내린다**(`settleOwn` · 살아 있음). 표기 장부는 계정 장부의 판정을 기다렸다가 정하므로, 한 번만 훑거나 · 표기 장부가 있던 대상만 보거나 · 둘째 표기가 나타날 때(`fork`)
  계정 장부가 확인 중인 vCenter 를 베끼지 않으면 닫힌 줄을 풀 사람이 없어 기다리는 대상이 영영 멈추고 그 도구의 실행이 끝나지 않는다(반증 4차 — 무작위 1,000장면에 열 · 시한이 없어 다음 주기도 못 돈다).
- **확인 후보가 거부를 부른 표기의 것이 아니면**(다른 표기의 통했던 VM) 그 거부만으로 계정을 끊지 않는다 — 거부를 부른 표기의 후보가 남아 있으면 그것까지 묻고, 통하면 거부가 난 vCenter 만 정한다
  (반증 4차 — 다른 표기의 비밀번호만 조용히 바뀐 때에 맞는 표기가 모든 vCenter 에서 수동 회복까지 멈췄다).
  **끝내 답을 듣지 못했으면**(판정 못 함 · 세션 없음) '계정이 바뀜' 이 아니라 '확인하지 못함' 이다 — 30분 쉬고 한 번 다시(반증 5차 — 확인 한 번의 시간 초과 10% 만 섞어도 300장면 가운데 31에서 맞는 표기가 하루 뒤에도 0대 · 고친 뒤 0).
  이때만 확인 호출이 셋까지고 확인의 **거부는 그래도 둘까지**다. 거부가 난 vCenter 에서 다른 표기가 거부했으면 다음은 거부를 부른 표기의 다른 vCenter 후보에게 묻는다(같은 표기에 또 물으면 거부만 하나 더 쓰고 답은 같다).
- **확인의 거부는 그 표기에 대한 답이다**(반증 6차): 확인이 통하면 '통한 그 표기가 거부한 vCenter' 만 멈춤 후보로 남기고, 판정 못 함이면 거부를 부른 표기의 것만 남긴다 — 다른 표기가 거부했다고 그 vCenter 를 멈추면 맞는 표기가 30분 쉰다.
  확인의 거부 상한 둘은 **장부마다** 센다. 두 장부를 합쳐 세는 장치를 넣었다가 뺐다(되풀이 금지) — 앞 판정 · vCenter 확인 · 겹친 다른 판정의 거부가 몫을 다 써 맞는 표기에게 묻지 못하고 수동 회복까지 끊는 길이 고칠 때마다 새로 나왔다
  (반증 7 · 8차 — 셋). 대신 한 대상이 부른 확인의 거부가 드물게 셋이다(확인 답의 조합 전수 89,528가지에 26).
- **표기 장부의 확인은 최근에 통한 vCenter 부터 묻는다**(`candidates` — 거부가 없던 곳 가운데서). 통함이 그 표기의 거부 셈을 모두 지우므로, 방금 바뀐 vCenter 도 '거부가 없던 곳' 으로 보여 먼저 물으면 맞는 표기를 끊는다. 계정 장부의 차례는 예전 그대로(표기 하나는 달라지지 않는다).
- **끊긴 표기 장부에는 미룬 결정이 없다** — `trip` 이 비우고 `fork` 가 베끼지 않는다. 남아 있으면 굳은 끊김이 뒤에 무른 끊김으로 바뀌어 틀린 표기가 새 vCenter 를 다시 두드린다(반증 6차).
- 거부하지 않은 표기의 작업이 쉬는 동안 화면은 '이 작업의 계정 이름이 거부된 것은 아닙니다' 라고 한다(`jobStopped.other` · `authSkipText.js`) — 고칠 계정이 그 작업의 것이 아니다.
- 정지 기록 파일을 못 읽는 동안에는 '한 번 다시를 썼다' 는 기록이 보이지 않는다 — 표기 장부의 셈으로 멈춘다(`periodic`).

**남긴 것(정한 것)** — 거부하던 표기가 **둘**(맞는 A 도 몇 VM 에서 거부 · B 는 바뀜)일 때 B 의 확인 거부 하나로 계정 전체를 끊는다: A 도 수동 회복까지 멈춘다(앞 판과 같다). 표기마다 제 답을 듣게 하면 풀리지만,
비밀번호가 정말 바뀐 흔한 때의 거부가 평균 5.3 → 6.7 · 최대 8 → 10 으로 는다(무작위 299장면 실측) — 계정 잠금을 피하는 쪽을 골랐다.
또 하나 — **vCenter 두세 곳에서만 비밀번호가 한꺼번에 바뀌면** 다른 곳에서 맞는 표기까지 멈추는 일이 앞 판보다 잦다(무작위 400장면 — 통한 차례를 섞으면 30 → 49 · 바뀔 곳이 가장 최근이면 30 → 69). 계정 장부도 최근에 통한 곳부터 물으면
앞 판 수준(250장면에 12 → 11)으로 내려가지만, 비밀번호가 vCenter 마다 차례로 바뀌는 더 흔한 때의 거부가 평균 31.8 → 40.0(앞 판 35.4)으로 는다. 차례를 바꾸려면 `candidates` 의 `g.main` 조건 하나(`|| g.own.size`)다.

**교훈 — 세 판을 버렸고, 넷째 판에서도 반증이 열을 더 찾았다**(고친 것 여덟 · 남긴 것 둘). 실행기의 둘 — 두 표기가 다 맞을 때 안 풀림 · 코어의 여섯 — 끝나지 않음 · 맞는 표기까지 끊음 · 답을 못 들은 확인을 거부로 봄 ·
굳은 끊김이 무르게 바뀜 · 다른 표기의 거부로 맞는 vCenter 를 멈춤 · 확인 후보의 차례. 남긴 둘 — 위의 '거부하던 표기가 둘' · 확인의 거부가 드물게 셋. 모두 시험은 통과한 뒤였다. 굳은 끊김이 바뀌는 길은 **내가 '닿지 않는다' 고 판단해 막던 갈래를 지워서** 생겼다 —
닿지 않는 갈래로 보여도 지우기 전에 무작위 장면에서 정말 0 번 지나는지 세고, 그래도 원인(왜 닿을 수 있나)을 막은 뒤에 지운다. 그리고 **낮은 결함(거부 하나가 드물게 더 남)을 막으려던 장치가 더 큰 결함(맞는 계정이 멈춤 · 거부가 되풀이)을 세 번 만들었다** — 두 번째에 고치기를 멈추고 빼는 쪽을 먼저 볼 것.
1판(vCenter 상태 위에 표기별 칸을 덧댐) · 2판(장부의 단위를 (vCenter, 표기) 칸으로) · 3판(한 장부 안에서 표기의 몫을 가름) 모두 **계정의 일과 표기의 일이 한 상태에 섞여**, '계정 전체를 끊는다' 를 정할 때 어느 쪽 거부인지 가르지 못했다 —
맞는 계정의 수동 회복 멈춤 · 정말 바뀐 계정의 거부 증가 · 판정이 끝나지 않음이 자리를 바꿔 가며 다시 나왔다. **구별할 축이 하나 늘면 상태를 나누지 말고, 검증된 장치를 축마다 하나씩 두고 '모두 허락' 으로 묶는다** —
막는 쪽은 예전보다 느슨해질 수 없고(계정 장부가 그대로), 새로 생기는 것은 그 표기만의 멈춤뿐이다.
다만 장치가 둘이면 **서로 기다리는 자리**가 생긴다 — '언제나 끝난다' 는 겹친 뒤에 따로 증명할 것이지 장치 하나가 끝난다는 데서 따라오지 않는다(시험은 못 끝난 실행을 '교착' 으로 던지는 가상 시각 틀로).

**치르는 값**(정한 것)
- 틀린 표기의 작업은 계정 칸을 고친 뒤 **수동 실행**으로 푼다(다른 표기가 통해도 저절로 풀리지 않는다).
- 포탈을 막 켠 직후 틀린 표기가 먼저 돌면 맞는 표기의 작업이 약 66분 쉴 수 있다. 그때 맞는 표기의 첫 VM 도 거부하면 수동 회복까지 멈춘다(뒤의 것은 예전과 같다).
- 어디서도 통하지 않는 계정을 여러 표기로 적으면 거부 합이 표기 수에 따라 는다 — vCenter 하나 · 표기 셋의 최악 8 → 11(30분 안에는 4 이하 · 표기마다 4 이하).
- 비밀번호가 정말 바뀐 계정의 거부는 평균 4.6 → 5.3 · 최악 7 → 8 · 30분 안 최대 5 → 6(무작위 600장면 — 표기마다 제 장부가 확인한다).
- VM 마다 표기가 다른 로컬 계정(`서버이름\administrator`)은 vCenter 단위 제동이 없다 — 저마다 다른 로컬 계정이라 한 계정에 쌓이지 않고, 다음 주기는 VM 단위 기록이 막는다.

**확인**: 시험 `acctSpelling`(실제 게스트 조사) · `acctSpellingCore`(가상 시각 코어 · 무작위 장면 · 반증이 찾은 장면). 기존 시험 `ossecDbg2R ~ 14R` 은 기대를 바꾸지 않았다.

## 병합 — 회차 장치(16 · 17 · 19 · 20회차) × 표기 장부(main v3.131.3 — 2026-12-25 · 기준 개발 브랜치 6a0449534 + main c4a6845b7)
표기 장부는 계정 장부 위에 **같은 상태 기계**를 하나 더 겹친다 — 그래서 회차 장치도 같은 뜻으로 두 장부에 건다(`acctGate.js` 머리말 '병합'). 시험 `ossecMerge1314`(①~⑤ · 변이로 갈림).
- **확인 후보의 낡음**(17회차 credsOf): 견주는 것은 **계정 키**(`g.acct`) — 표기 장부의 `k` 는 '계정 키 + 표기' 라 그대로 견주면 그 표기 장부의 저장 계정 후보가 모두 낡은 것으로 빠졌다(합친 직후의 판 · 시험 ①).
  `forgetVm` · `forgetShared` 는 계정 장부와 표기 장부 모두에서 뺀다(②).
- **다른 통로의 확인**(16 · 17회차 channelRejected · checkPending): 자리(`roomForCheck`) · 멈춤(stopSeen)은 **두 장부 모두** · 확인 통함(`verifiedOk`)은 장부마다 · 기록은 그 표기의 장부가 통함으로 볼 때만 지운다(⑤).
  확인 통함은 계정 확인의 통함과 같이 다른 표기에 '한 번 다시' 를 돌려주지 않는다(`relax` · `clearOthers` 없음).
- **같은 vCenter 의 다음 후보 한 번 더**(16회차 sameVcAgain): 표기 고리(`while` · `open`)에 넣었다 — '다른 표기의 후보만 거부' 의 한 번 더(open)가 걸리지 않을 때만 · 확인 자리가 남았을 때만 · 다음 후보는 거부를 부른 표기의 것을 먼저. 확인 ≤ 2 그대로.
- **VC_REPEAT_MAX**(17회차): 장부마다(fork 가 hits 를 베낀다) · 계정 장부의 '표기가 여럿이면 30분 쉼'(tripRun)과 함께.
- **기록 자리 갈래**(17회차 slotWriteId): 계정 키마다 · 표지(OWN_MARK · OTHER_MARK)는 그 갈래에 그대로 · 지우기는 `clearOne`(통한 표기를 by 로 넘김 · 갈래를 놓음).
- **장부 밖 도구**(19 · 20회차 acctOutsideTry · acctOutsideTold · acctBlockOf): 계정 장부와 **그 표기의 장부**(`spellOf`)를 본다 — 어느 쪽이든 굳은 끊김이면 실행마다 한 번(주기 재검증 0 · `acct-cut-auto`) ·
  시도 하나를 굳은 끊김이 걸린 장부 모두에 건다 · 거부는 두 장부에 세고(표기 장부의 세대는 계정 장부의 것) 그 표기를 굳은 끊김의 by 에 넣는다(끊김 id 는 잇는다 — 20회차) · 통함은 두 장부의 끊김만 푼다(다른 표기의 장부는 그대로)(③ · ④).
- **게스트 조사 작업 VM 가드**(16회차 R14-L6 × 표기 '거부 기록은 거부한 표기의 것'): 다른 표기 작업의 VM 기록은 — 이 작업의 표기가 그 vCenter 에서 통했으면 보지 않는다 · 통한 근거가 없으면 **식힘(30분) 동안만** 본다.
  둘 다 반대쪽 시험이 갈랐다: 늘 보면(R14-L6 판) 표기 시험 15건이 깨지고(맞는 표기가 틀린 표기의 거부로 그 VM 들을 영영 못 봄 — 재시작 장면 0 · 0 · 0 …), 늘 안 보면(main 판) R14-L6 장면이 같은 VM 두 번 · 거부 합 4.
- 'OPS' · 'ops' 처럼 대소문자만 다른 이름은 다른 표기다(도메인 없는 이름 — 리눅스 로컬 계정). 그 표기의 장부가 문턱을 넘기면 판정 대기 확인이 나가지 않고 대기가 남는다(로그온 0 — 시험 ossecDbg17Ra '결정1 끝에서 끝' 의 조건을 고침).
- **결정 필요**(보수적인 쪽으로 정함 — 보고서 merge1314): ① 장부 밖 도구는 계정 장부의 굳은 끊김이 그 표기를 막지 않아도(cut.by 밖) 굳은 끊김으로 본다 ② 위 대기가 영영 남는다(그 표기가 통하거나 관리자가 풀 때까지)
  ③ 게스트 조사 VM 가드의 30분 · 이 표기의 통함 근거 ④ 장부 밖 통함은 `relax` 를 부르지 않는다.
- 옮긴 원문(`server/src/ossec/CLAUDE.md` 상한 — 병합으로 표기 줄이 더해져 줄였다):
  > 16회차: 다른 통로(SSH)의 거부는 `channelRejected` 하나(먼저 셈 · 자리 있을 때만 같은 VM 의 게스트 작업 확인 — 상한 그대로 · 판정 `gpu/sshCollect.js confirmSshRejection`).
  > 17회차: ssh| 쓰기는 `markSshHeld` 하나(통함 · 대기 — 대기는 다음 폴에 확인만) · `VC_REPEAT_MAX` · 장부 밖은 `acctBlockOf` · `forgetVm`.
  > **표기**(12-24 · main v3.131.3): 표기가 둘 이상이면 계정 장부 위에 **표기마다 같은 장부**(`own`) — 둘 다 허락해야 시도 · 칸으로 나누지 말 것 · 회차 장치도 두 장부에(병합 — ossec.md).

### 병합 main v3.131.5(9a00e4065 — 키볼트 '또 묻는 SSH 서버')와 결정 ③ 의 맞춤(2026-12-25)
- main v3.131.5 는 '또 물으면 답하지 않는다' 를 금한다 — 두 단계로 묻는 서버(PAM 을 겹친 LDAP · 'Press enter' · 빈 프롬프트)를 글로 가를 수 없어 끊는 판을 세 번 만들었고 세 번 다 맞는 비밀번호가 막혔다(설계 key-vault §12 · 회귀 `keyvaultImportAnswer` K1 ~ K3).
- 19회차 결정 ③ 의 구현은 둘째 대화 · 여러 프롬프트에서 **비밀번호 프롬프트가 아니면** 답하지 않았다 — 빈 프롬프트의 둘째 대화(K1)에서 맞는 비밀번호가 막혔다(합친 판 K1 실패 — 재현).
- 맞춤: 첫 요소 k-i 의 둘째 대화 · 여러 프롬프트는 **코드 낱말이 있는 프롬프트에만**(`isCodePrompt` — 결정 ③ 이 막으려던 것) 답하지 않고, 모르는 글은 답한다. 부분 성공 뒤는 17회차 그대로 비밀번호 프롬프트에만 답한다.
  `isPasswordPrompt` = 비밀번호 낱말 ∧ ¬`isCodePrompt`. 대가: PIN 처럼 코드 낱말이 없는 2단계 프롬프트에는 비밀번호가 나간다(결정 ③ 전과 같다). 이 맞춤은 사용자 결정 ③ 의 글자('isPasswordPrompt 로 판정')와 달라 확인을 받는다.

### 반증 24회차 반영 — 25회차 수정(2026-12-25 · 기준 818fa212e — main 병합 판)
24회차 반증(병합 판): 높음 0 · 중간 1 · 낮음 4. 병합 담당의 '결정 필요' 다섯은 결함 아님 판정(사용자 결정 2026-12-25: 다섯 모두 지금 판 유지).
- **R24-M1**(실제 ssh2 서버로 재현 · 사용자 결정 2026-12-25 '좁게'): 위 맞춤('코드 낱말에만 거부')은 K1 ~ K3 에 필요한 것보다 넓어 둘째 대화의 PIN · Response · Answer ·
  'Press enter when approved' 자리와 한 대화의 [Username, Password] 이름 칸에도 비밀번호가 나갔다([Password][PIN][PIN][PIN] 이면 한 로그인에 넷). 이제 첫 요소 k-i 의 둘째 대화 · 여러 프롬프트는
  **비밀번호 프롬프트이거나 빈 프롬프트**에만 답한다(K1 의 빈 프롬프트 · 비밀번호 낱말이 든 둘째 프롬프트는 통과). 대가: 둘째 대화에 낯선 안내 글을 묻는 장비는 막힌다('2단계 인증 서버' — 보내지 않는 쪽).
- **R24-L2**: 2단계 판정을 인증 처리기를 켠 조건과 같게(`singlePasswordAttempt || maySend`) — maySend 만 넘기는 호출부(SAN 스위치 연결 시험)가 부분 성공 뒤 코드 자리에 비밀번호를 보내지 않게.
- **R24-L1**(판정 다섯 — 결함 아님) · **R24-L3**(변이 생존 V2 · V10 동치 · V6 걸지 못함) · **R24-L4**('@' 토막은 어디서든 이름 — 'Password + OTP@6' 에 답함 · 19회차부터 · 안전한 쪽 이름들) — 기록만.
- 반증이 읽지 못한 병합 줄(확인 고리 병합 · checkOnce 두 장부 · clearNegative · fork 가 베끼는 칸)은 다음 회차의 첫 후보다.

### 반증 25회차 반영 — 26회차 수정(2026-12-25 · 기준 6123ae58b)
25회차 반증: 높음 0 · 중간 1 · 낮음 3(좁은 규칙 25가지 기대대로 · K1 ~ K3 · R20-H1 닫힌 채 · 상한 표 그대로).
- **R25-M1**(재현): 판정이 k-i 의 제목(name) · 안내(instructions)를 보지 않아, 코드를 묻는 말이 안내에 있고 프롬프트가 비거나 'Password:' 면 비밀번호로 답했다 — 판정한 대화는 제목 · 안내에 코드 낱말이 있으면 답하지 않는다.
- **R25-L1**: 빈 프롬프트 답은 한 접속에 한 번(판정한 대화) — [Password][''][''][''] 이면 비밀번호가 넷 나갔다(비밀번호 낱말이 든 되묻기는 main v3.131.5 가 알고 둔 그대로).
  폭 없는 공백 · 문장부호만인 프롬프트는 답하지 않는다(보내지 않는 쪽 — 기록).
- **R25-L2**(병합 줄 읽기 — 확인 고리 · checkOnce 두 장부 · clearNegative · fork): 결함 없음. 아직 읽지 않은 것: settleOwn · tripRun · clearOthers · 기록 쓰기 · 게스트 조사 reopen(장부 재설계의 첫 후보).
- **R25-L3**: 시험 공백(부분 성공 뒤 빈 프롬프트 · 공백만 · maySend 만 넘긴 판정)을 메웠다(변이 5 중 5). **정정(24회차 R24-L2)**: 'maySend 만 넘기는 호출부(SAN 스위치 연결 시험)' 는 닿는 호출부가 없었다 —
  maySend 를 넘기는 곳(`keyvault/adapters/network.js`)은 한 번만 모드를 함께 넘긴다. 그 수정은 지금 동작을 바꾸지 않는 안전장치다.

### 반증 26회차 반영 — 27회차 수정(2026-12-25 · 기준 38d2626f7)
26회차 반증: 높음 0 · 중간 0 · 낮음 3(K1 ~ K3 · R20-H1 · 대화 꼴 47가지 그대로 · 25회차 M1 · L1 닫힘 · 상한 표 그대로 · 남은 병합 줄 다섯 결함 없음).
- **L1 · L2**: 긴 글(안내 · 프롬프트)은 앞 200자와 뒤 200자를 함께 본다(`clip` — 400자로 묶여 선형) — 코드 요청이 긴 안내 뒤에 오거나 접힌 프롬프트(안내 + 줄바꿈 + 'Password:')의 묻는 말이 끝에 있었다
  (19회차의 200자 자르기부터 — 앞엣것은 보내는 쪽 · 뒤엣것은 막는 쪽).
- **L1 한계(실측)**: 프롬프트 없는 대화의 안내는 볼 수 없다 — ssh2 1.17 이 그런 대화에 스스로 빈 답을 보내고 이벤트를 내지 않는다(`node_modules/ssh2/lib/client.js` USERAUTH_INFO_REQUEST · nprompts 0).
  배너의 보통 말('penal code' · 'user token' · 'We verify all access')이 맞는 비밀번호를 막는 것은 받아들인 한계(보내지 않는 쪽).
- **L3**: 빈 프롬프트는 프롬프트 수로 센다 — 한 대화의 ['', '', ''] 도 한 번까지. 변이 4 중 3 잡힘(생존 1 동치 — 답한 대화의 빈 프롬프트는 늘 하나 이하).
- **L2 정정(반증)**: 25회차 R25-M1 의 근거('OpenSSH 는 PAM 안내를 instructions 에 싣는다')는 확인하지 못한 기억이었다 — OpenSSH 는 안내를 프롬프트 글 앞에 이어 붙일 수 있다(추정). 그 장면은 자기 SSH 서버를 쓰는 장비에서 생길 수 있고, 수정은 해가 없다.

### 반증 27회차 반영 — 28회차 수정(2026-12-25 · 기준 6c57bb8b5)
27회차 반증: 높음 0 · 중간 0 · 낮음 3(26회차 L1 · L2 · L3 닫힘 · K1 ~ K3 · R20-H1 · 상한 표 그대로 · 대화 꼴 74가지 — 바뀐 일곱 줄 모두 의도대로).
- **L1 · L2**(재현): 26회차 판은 코드 낱말도 앞뒤 200자만 봐 400자 넘는 글 가운데의 'verification code' 를 놓쳤고(보내는 쪽), 자른 자리가 'en|code' 를 쪼개 조각을 코드 낱말로 읽었다(막는 쪽).
  이제 코드 낱말은 **1,000자까지 통째로**(넘으면 앞 500 · 뒤 500 — 자른 끝에 걸친 토막은 버림 · 한 번 훑기) · 비밀번호 낱말만 앞뒤 200자 · 제목과 안내는 따로 판정.
  1,000자 넘는 글의 한가운데는 보지 않는다(묶음 — 한계 · 시험이 고정).
- **L3**: '판정한 대화마다 빈 셈 +1' 변이를 잡는 시험을 더했다([Password][Password][''] 는 셋 다 답함). 변이 4 중 3 잡힘(생존 1 = 제목 · 안내 따로 — 1,000자 통째로 보기 위에서는 합쳐도 같은 답 · 동치).

### 반증 28회차 반영 — 29회차 수정(2026-12-25 · 기준 923412d81 · 사용자 결정 '낮음 2 + 답 상한')
28회차 반증: 높음 0 · 중간 0 · 낮음 2 + 구조 의견. 반증의 판단: 가장자리가 계속 나온 까닭은 서버가 보낸 자유 글에서 '무엇을 묻는가' 를 맞히려 하기 때문 — 글에 기대는 양을 줄일 것.
- **답 상한(사용자 결정)**: 한 번만 모드 · maySend 의 한 접속에서 비밀번호로 답하는 수(password 방식 · k-i 프롬프트 하나하나)는 **둘까지**(`PW_ANSWER_MAX`).
  셋째부터는 답하지 않고 끝낸다(`SSH_ASK_CAP` — 비밀번호는 보냄 · 판정 모름 · 인증 실패 꼴 · pwrotate 는 'error'). 글 판정이 놓쳐도 새는 양이 정해진다.
  main v3.131.5 의 두 단계 서버(K1 ~ K3)는 둘이면 통과한다 · 셋 이상 묻는 장비는 막힌다(보내지 않는 쪽). 판정 거부가 상한보다 앞선다(그 까닭이 더 정확하다).
  main 의 '또 물으면 답한다 — 알고 둔다' 는 이 상한 안에서 그대로다.
- **낱말 표는 얼린다**(반증 권고): 코드 낱말 표 · 이름 토막 규칙은 더 넓히지 않는다. 남은 가장자리(1,000자 넘는 글의 가운데 · 표에 없는 2단계 글 · 배너의 보통 말)는 위 상한이 새는 양을 묶는다.
- **R28-L1**: 자르는 자리의 빈칸 판정을 `/\s/` 와 같게(NBSP · 전각 공백) · 자를 곳이 없으면 버리지 않고 500자에서 자른다. **R28-L2**: '제목 · 안내 따로' 는 동치가 아니었다(정정 — 안내 맨 앞의 이름 토막이 이어 붙이면 둘째 토막이 된다) — 시험으로 고정.
- 변이 8 중 6 → 시험을 더해 8 중 7(생존 1 = 통째 상한 1,000 → 600: 앞 500 · 뒤 500 이 1,000자 안을 모두 덮어 자른 끝 토막만 갈리는데 그 토막도 반대쪽 조각에 온전히 든다 — 동치).
- 남은 구조 대안(반증 의견 — 장부 재설계 회차의 후보): echo 표지(보이는 입력 칸에는 비밀번호로 답하지 않음) · 서버별 '묻는 꼴' 승인(호스트 키 신뢰와 같은 틀) · 둘 이상 답한 로그인의 실패는 값의 거부로 적지 않음.

### 반증 29회차 반영 — 30회차 수정(2026-12-25 · 기준 d24c32373 — 최종 판)
29회차 반증: 높음 0 · 중간 0 · 낮음 3(답 상한은 설계대로 · K1 ~ K3 · R20-H1 · 상한 표 그대로 · 대화 꼴 91가지 — 바뀐 일곱 줄 모두 '셋째 답부터 끊음').
- **L1**: 첫 대화가 비밀번호를 셋 이상 한꺼번에 물으면(보내기 전 상한) 오류 글이 '코드를 물어' 였다(까닭이 사실과 다름) → `SSH_ASK_CAP_FIRST_TEXT`(보내지 않음 · 'first' 꼴 · 인증 실패 낱말 없음).
  상한이 막는 꼴(세 단계 서버 · 안내 확인 + 두 단계 · 부분 성공 + 비밀번호 두 번)은 결정의 대가로 둔다(실제 장비 근거 없음 — 추정).
- **L2**: 부분 성공 뒤 상한 오류가 '비밀번호가 받아들여졌다' 를 잃었다 → 부분 성공 뒤면 상한이어도 'partial'(partialAuth — pwrotate more-auth · 후보 찾기를 이어 가지 않음은 부분 성공 오류와 같다).
- **L3**: 'maySend 만 넘긴 호출에도 상한' 시험 · 통째 상한(1,000) 시험 — 28회차의 '600 = 동치' 판정은 틀렸다(정정 — 앞 · 뒤 자르는 자리에 함께 걸친 긴 토막이 토막째 버려진다 · 반증 반례 글은 그 꼴이 아니었으나 이 꼴로 재현).
- 변이 4 중 4 잡힘 · 관련 2,404건 통과. 남은 위험 목록(R29 3절)은 장부 재설계 회차의 입력으로 둔다.

### 반증 30회차 반영 — 31회차 수정(2026-12-25 · 기준 74033a50f)
30회차 반증: 높음 0 · 중간 1 · 낮음 1(상한 표 · R20-H1 그대로 · 대화 꼴 104가지 앞 판과 같음). 반증 정정: 29회차 L3 의 '810자 · 390 자리' 반례는 틀렸다(자르는 길이는 그대로라 그 글은 전부 보인다 — 메인 분석이 맞음).
- **R30-M1(재현 — 29회차 수정이 만듦)**: 부분 성공 뒤 상한을 'partial' 꼴로 바꾸자 그 글('코드를 요구 — 보내지 않음')이 인증 실패로 읽히지 않아 사용률 수집이 주기마다 password 1 + k-i 1 을 다시 보냈다(R20-H1 과 같은 종류).
  → 따로 한 갈래 'partialcap': 글 `SSH_PARTIAL_CAP_TEXT`(인증 실패 꼴 · '비밀번호는 받아들여졌으나 거듭 물어') · 표지 partialAuth(pwrotate more-auth) · 판정 모름 표지 없음. L1(그 글이 사실과 다름)도 함께 닫힘.
- 교훈: 오류 갈래를 바꿀 때는 **글로 가르는 호출부(사용률 · 한 번 로그인)가 그 글을 무엇으로 읽는가** 를 같이 고정한다 — 표지만 맞추고 글을 놓쳤다. 시험이 글 판정(`isSshAuthError`)까지 대조한다.
- 변이 2 중 2 잡힘 · 관련 2,404건 통과.
- **이 영역 반증 끝**(반증 의견 동의 — 최근 여섯 회차의 새 발견은 모두 프롬프트 글 판정 한 함수의 가장자리이거나 그 수정이 만든 것). 장부 재설계로 넘기는 것: 22회차 L3(level 만으로 거부) · 28 · 29회차 남은 위험 목록 · 답 상한이 막는 꼴 ·
  pwrotate 후보 찾기 멈춤과 사유 글(capfirst 의 more-auth 글 포함) · **한 번만 모드가 아닌 SSH 호출부(판정 · 상한 없음 — 16개 파일, 가장 넓게 남은 자리)**. 다음 일의 첫 항목 후보: 운영 장비의 k-i 대화 꼴을 기록만 해서 모으기.

### 반증 31회차 — 끝(2026-12-26 · 기준 3e1cbd0f2)
31회차(R30-M1 수정만 좁게): 높음 0 · 중간 0 · 낮음 1 · 변이 4 중 4 잡힘 · 상한 표 · R20-H1 · 대화 꼴 104가지 그대로. R30-M1 닫힘(사용률 글 판정 참 · 스토리지 정지 · 한 번 로그인 auth-rejected · pwrotate more-auth).
- L1(글만): '세 번째부터 답하지 않았습니다' 는 한 대화에 [Password, Password] 를 물은 꼴에서 사실과 달랐다(둘째부터 막힘) → '한 로그인의 상한(비밀번호 두 번)을 넘는 물음에는 답하지 않고' 로 고침(판정 · 셈 변화 없음 — 문구만).
- **이 영역 반증 끝** — 반증 동의 범위: 한 번만 모드 · maySend 의 SSH 로그인 판정과 그 호출부 · 계정 장부 연결. 한 번만 모드가 아닌 SSH 호출부(16개 파일)와 실제 장비의 대화 꼴은 다음 일(장부 재설계)의 몫.

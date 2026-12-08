# OS 보안 점검(`server/src/ossec/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/os-security/README.md`(§5-14 · §8 결정 2~42). 재현 · 이유는 §5-14 '회차 멈춤' · '디버깅 회차'.
1차 범위(결정 35): 높음 18항목 · 이 포탈이 직접 수집하는 vCenter 의 VM(엣지 위임 · 베어메탈 · 메일 · 엑셀 · 침해 흔적은 다음 판).
회귀: `server/test/ossec{378,Service378,Runner378,Routes378,Supervisor378,Packaging378,Views378,Dbg1S,Dbg1I,Dbg1R,Dbg2S,Dbg2I,Dbg2R}.test.js` · `web/src/views/tools/osSecurity{Text,State,ToolSweep}.test.js`.

## 두 프로세스(결정 42 '나')
- 해석 · 판정 · 저장 · 집계는 보안 서비스(`service/`)만. 포탈은 원문을 `ingest` 로 넘길 뿐 · `ossec.db` 를 열지 않는다(client.js). 서비스는 계정 저장소를 import 하지 않는다(시험 ⑥).
- 통신(판 2): 서비스 폴더의 소켓 + 토큰 · 토큰을 선에 싣지 않고 본문을 방향별 키로 AES-256-GCM 봉인(`rpc.js sealBody`) · 요청 표지 되돌림 · 시각 ±5분 · 되보내기 거부 ·
  호출 다섯 가지뿐(지우기 호출 금지) · 요청 1MB 는 읽는 중에 · 연결 32 · 응답 뒤 2초에 닫음 · 끊김은 '응답 없음'(503).
  표지를 확인한 뒤의 검사 오류(시각 · 되보내기 · 모르는 호출 · args)는 그 표지로 답한다(`rpc.js badN` → `main.js replyNonceOf`).
- 소켓은 끝날 때 지우지 않는다(Node 의 server.close 가 지운다) · 남은 소켓은 시작 때 `clearStaleSocket` · 소켓 경로 stat 은 **bigint 만**(숫자형 stat 은 realpathSync 와 공유 statValues 를 써 뒤의 모듈 경로가 링크를 풀지 않았다).
- 진입 판정(`isMainModule`)은 실제 경로로(+ 확장자 없이 부른 진입) — 설치 폴더가 링크면 출력 없이 끝 코드 0 으로 끝났다.
- 길은 `mode.js ossecMode` 하나(사용자 결정 '격리 단위 하나'): 운영은 install.sh 가 깐 단위 하나(`OSSEC_SERVICE=systemd` + 절대 `OSSEC_DIR` — 두 단위 파일에 같은 값) ·
  자식은 데이터 원천이 지금 mock 일 때만(단위가 있어도 데모면 자식) · 그 밖(업그레이드만 받은 서버 · Windows · 반쪽 단위 · off)은 설치 필요 — client.js 가 연결하지 않고 503 `ossec-not-installed` ·
  주기 · 지금 점검 · 설정이 돌지 않음. `OSSEC_SERVICE=child` 류로 운영에 자식 길을 열지 말 것(시험 ②). 판정은 매 호출.
- 회차는 시작 순간의 길 · 데모 여부에 묶는다(`runner.js startRun` — await 전 · `expectMode`): 길 바뀜 · 응답 없음 · 설치 필요(`STOP_RUN`)면 멈추고 더 넣지 않음(`run.halt`) ·
  일꾼은 시작과 게스트 실행 직전에 `stillBound` · 던지지 않음(`guarded`) · 길이 바뀌면 범위 알림은 보내지 않고 끝 기록만 시작한 서비스로(`pinMode` — 본체 직후 바뀌어도 한 번 더) ·
  게스트 계정 거부 기록은 멈춘 회차에서도 남긴다 · 뜻밖의 오류는 그 대상 · vCenter 만 실패.
- 설치 안내(`installHint`): `canWriteOf` 판본에만 · `supervisorStatus` 에 싣지 않음 · install.sh 가 거부할 배치(앱 자리 · 설정 폴더 · 계정 · 포트 · 경로 `installPrefixOk` · 포탈 계정이 `SEC_USER`)면
  명령 없이 `why` 만 · 4000 이 아니면 `--port` · 경로는 `shellArg`.
- 서비스 폴더(`ossecDirFor`): 단위 `OSSEC_DIR`(StateDirectory `/var/lib/vmware-portal-sec`) · 자식 `CONFIG_DIR/ossec`(자식에 OSSEC_DIR 를 넘기지 않음).
- `supervisor.js`: 단위면 부르기만 · 자식 환경은 `childEnv` 의 고른 이름만(process.env 를 펼치지 말 것) · 끝 코드 3 이면 남의 것을 쓰고 1분마다 확인 · SIGTERM → 1.5초 → SIGKILL ·
  걸린 자식은 health 3번 연속 무응답에 SIGKILL 후 재기동 · `OSSEC_PARENT_PID` · 1분마다 `reconcile`(mock 이 아니면 끝내고 다시 띄우지 않음) · 끝남은 exit · close · (pid 없는) error 중 처음 하나만.
- 업그레이드: 서비스는 디스크의 `server/package.json` 판을 1분마다 보고 바뀌면 스스로 끝낸다(`watchAppVersion` — 못 읽음은 바뀜 아님). PartOf 전파에 기대지 않는다.

## 단위 · 설치(`packaging/offline/`)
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

## 대상에 보내는 것 · 받는 것
- 실행기: vCenter 끼리 병렬(VC_PARALLEL 4) · 순서 `orderVcenters`(수동 전체: 정지 기록 vCenter 뒤 → 상한 걸린 곳 앞) · 서비스가 안 받은 결과는 회차 기록.
- **계정 상태 기계**(`acctGate.js` 머리말 표 · 거부 상한): 계정 문은 세는 문(`acctKeyOf` · FIFO) · 거부면 바로 멈춤(정리도 안 함) ·
  연속 3 → 통한 VM 으로 `ValidateCredentialsInGuest` 확인(닫힌 세션은 다시 로그인 · 멈춘 회차 안 함) · 정지 · 확인은 안에 딴 대상 없을 때(`end`)·
  통한 적 없는 vCenter 는 3에서 그곳만 정지(6회차: 문턱 5 되돌림) — 그곳에서 통하면 지움 · 수동도 30분 식힘(R14) · 사유 `vc-nobasis` · 판정 못 함은 `acct-unconfirmed` · 어디서도 안 통하면 합 4(둘 이상) → 끊음 ·
  거부 뒤 '통함' 은 계정 기록 안 지움(`rejGen`) · 식힘 30분(디스크) · 수동 전체는 VM 정지 대상 맨 뒤 · 안은 섞음.
- 회차 도중 다시 읽기: 등록부는 vCenter 시작 때(없음 · 끔 · 위임 · 점검중이면 로그인 · 결과 없음 — `vcChanged`) · 게스트 계정 설정은 vCenter 시작 · 거부 · `GSET_REFRESH_MS` 마다(`credsNow`) ·
  못 읽으면 '계정 없음' 을 넣지 않음(`credsUnread`).
- 시작하지 못함(begin 전): `registry-unreadable` · `creds-unreadable`(데모 제외) · `no-targets`(회차를 만들지 않음 — 범위 알림은 보냄 · 주기는 슬롯마다 한 번 `presenceSlot`).
- 후보에서 뺌: 꺼진 VM · 뺀 대상 · 끈 vCenter · 고른 대상 밖 · 위임 · vCLS 시스템 VM(`isSystemVm` → `skipped.system`).
- 주기: 켠 시각 뒤의 슬롯만 · 놓친 슬롯은 3시간(CATCHUP_MS) 안 · 슬롯은 포탈 시각(`util/dayKey.js DAY_OFFSET_MIN`).
- id: vCenter id 는 등록부와 같은 규칙(`VC_ID_RE` — 1~128자 · 제어 문자만 거부) · 대상 id `vm|<idPart(vCenter id)>|<instanceUuid>`(안전 글자 밖 %XX · 짝 없는 대리 문자 %uXXXX).
- 게스트 출력(`gpu/guestops.js`): /tmp 에 직접 두지 않고 전용 폴더에 — 이름이 명령줄에 보이기 **전에** `MakeDirectoryInGuest` 로 만들고 실행 줄은 확인만(`linuxRunLine` — 진짜 폴더 · 링크 아님 · 우리 소유 · chmod 700) ·
  안 되면 '있으면 우리 것인지 확인 · 없으면 `mkdir -m 700`'(`outDirFallback`) · 113 이면 읽지 않음 — 실행기만 결과(`out-blocked`) · 다른 호출처는 던짐(`blockedAsResult`) · 우리 것이 확인된 폴더만 지움(정리는 로그아웃 전 — `holdLogout`).
  옛 `set -C` 는 FIFO 를 막지 못했다(위조 통과 재현). `MakeDirectoryInGuest` · Windows 줄(`/s /c "…"`)은 실기 미검증.
- 스크립트(`script.js`)는 고정 — 끼우는 값은 회차 표지 하나 · 읽기 전용 · 파일 본문 · 암호 해시 · 키를 내보내지 않음 · 줄마다 `timeout 20` · 잠금은 남이 먼저 못 만드는 곳에만(root /run · 자기 HOME) ·
  rpm 은 끝났을 때만 · 포트 칸은 '-' 로 늘 · POSIX sh · ASCII · os-release 를 source 하지 않음. /etc/shadow 빈 줄은 계정 아님 ·
  faillock: `\` 줄 이음 · `#` 뒤 버림 · sshd · login 의 include 사슬에 잠금(`nolock` · `chain_unread`) · 파일끼리 다르면 느슨한 쪽(deny 없으면 conf 값) · conf 는 수인 마지막 줄 · 수 뒤 글 · 다른 `conf=` 는 못 읽음 · rsyslog · syslog-ng 의 514 는 r-서비스 아님(`-ltnp`) · awk 정규식 안에 `[/]` 금지.
  Windows: .bat 이 `.ps1` 을 `-ExecutionPolicy Bypass` 로(그룹 정책이 막으면 '실행 정책' 못 읽음) · PowerShell 도우미 이름은 `Ossec` 접두(별칭이 함수보다 앞선다 — `RV` 가 `rv` 에 가려졌다).
- 해석(`parse.js`): 머리(`OSSEC1 H nonce=…`) 이후만 · nonce · OS 가 다르면 버림 · 상한(64000자 · 줄 700 · 600줄 · 값 300) · 같은 칸 두 번이면 첫 값 · 줄 머리 BOM 제거.
- 판정(`judge.js`): 못 읽음은 0 점이 아니다(정수 `/^-?\d{1,15}$/` · 해석 못 하는 값은 못 읽음 · 음수가 못 읽음인 것은 잠금 횟수(L-AC-03 · W-AC-03)뿐 — 다른 항목은 제 규칙대로(통과는 없음) · 판정 / 해당 < 2/3 또는 판정 0건이면 판정 부족 ·
  해당이 없거나 판정이 전부 예외면 `none`(현황 `noScore`) · 관리자 아닌 계정으로 읽었으면 점수 없음(noadmin) · 나이는 대상 시계로.
- **예외는 조회 때 얹는다**(`applyExceptions` — 코어 하나 · 저장은 원래 결과): 판정 비율은 예외를 판정으로 센다(`summarize`) · 지난 점수는 저장된 지난 점수가 있을 때만 다시 센다 ·
  '새로 실패' 는 지난 판정에서 통과였던 항목만 · 못 읽은 대상은 지난 판정의 실패를 보인다.
- **범위 밖**: 인벤토리에 없음(`gone_at`)에 더해 설정이 정한 범위 밖(끈 vCenter · 고른 대상 밖)도 조회 때 범위 밖(`config.js configScopeOf` — 대상 고르기와 같은 함수 · `goneReason`) ·
  집계에 넣지 않고 따로 셈 · 집계 · 기본 목록은 범위 안 행만 읽음(`idx_latest_gone`) · 범위 밖 목록(`state=gone`)은 범위 밖 행 전부(3만 행 약 0.4초) · 정리 `pruneGone` 은 `gone_at` 기준 · 이력과 같은 보관일 · 설정으로만 범위 밖인 행은 지우지 않음 ·
  정리는 적재 500건마다 또는 kv `prunedAt` 뒤 하루(뜬 지 10분) · 5000행씩.
- 점검 범위 알림(`reportPresence`): 온전한 vCenter 의 인벤토리만 · 수집 실패 · 오래된 스냅샷 · 등록부 읽기 오류 · 빈 목록이면 보내지 않음 · 대상 0대여도 보낸다.
- 조회 캐시: 세대 + 10초 · 키는 범위 + 인자 전체의 sha256(`memoKey` — 자르지 않음) · 바꾸는 호출에 `bump()` 를 빠뜨리지 말 것.
- 설정 검증: 기한은 수만 · 하루 뒤 ~ 365일(+1시간 `UNTIL_SLACK_MS`) · 사유는 보이지 않는 글자를 뺀 글자 · 숫자 2자 이상 · 대상 OS 와 다른 항목 예외는 400 · 기한 지난 같은 예외는 교체 ·
  `vcenters` 는 원형 없는 객체 · 수 칸 범위는 `CONFIG_RANGES` 하나 · 크기 상한은 라우트가 바이트로.
- 수명표(`lifecycle.js`) 내장 표는 기억 기반(`LIFECYCLE_SOURCE.verified='memory'`) — 화면 · 보고에 밝힌다. v3.79 꾸러미 표(op 'lifecycle' · 다시 검사)가 먼저 ·
  출처 `life` · **표가 바뀌면 다시 판정**(`scheduleRejudge` — 범위 밖 행 포함) · 표 날짜 못 읽음 → 못 읽음 — `secfeed/CLAUDE.md`.
- 패턴(`patterns.js`)은 선언형(자유 정규식 없음 · 오류 하나면 전체 거부) · 1차는 엔진만.

## 라우트(`routes/api/osSecurity.js`)
- 모든 조회에 범위(`scopedVcenterIds`) · 관리자 판본(`isAdminDetailUser`)이 아니면 대상 이름 · 읽은 값 · 계정 · pid · 끝 코드를 싣지 않음 · 범위 계정에는 전 법인 수 · 범위 밖 vCenter 이름도(`forViewer` · `vcNames` · `statusFor`).
- 설정 · 지금 점검은 관리자 + 전체 범위(`fullScopeOnlyWith`) + 관리자 판본(데모 계정 제외) · rev 409 · 빼기 · 예외의 이름 · vCenter 는 인벤토리 값.
- id 는 자르지 않고 규칙으로 검증(`TARGET_ID_RE` · `VC_ID_RE` — 밖이면 400) · 크기 문지기는 봉인 전 바이트(`REQUEST_PLAIN_MAX_BYTES` — 넘으면 400).
- 시작하지 못한 사유별 응답: 503 `creds-unreadable` · `registry-unreadable` · 409 `no-targets`(건너뜀 수를 글로) · 409 `busy` · 감사 로그 target 에 사유.
- 빼기는 기한이 지나도 저절로 다시 넣지 않는다(결정 24) · 예외는 기한이 지나면 원래 결과.
- 응답 없음은 503 `ossec-unavailable`(화면은 0 으로 채우지 않음) · 설치 필요는 503 `ossec-not-installed`(+ `reason` — 할 일은 사유마다) · 설치 방법은 '보안 서비스' 탭 한 곳.

- 서비스가 요청 표지로 **답한** 오류(`answered`)는 응답 없음이 아니다 — 장애로 기록하지 않고 회차를 멈추지 않음 · 요청 실수는 500 `ossec-request-error`(`client.js httpOf`).
- 설정 조회는 수 칸 범위 `limits`(`CONFIG_RANGES`)를 싣는다 — 화면에 숫자를 박지 않는다.

# OS 보안 점검(`server/src/ossec/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/os-security/README.md`(§5-14 · §8 결정 2~42). 재현 · 이유는 §5-14 '회차 멈춤' · '디버깅 회차'.
1차 범위(결정 35): 높음 18항목 · 이 포탈이 직접 수집하는 vCenter 의 VM(엣지 위임 · 베어메탈 · 메일 · 엑셀 · 침해 흔적은 다음 판).
상세 · 옮긴 원문 · 회차 반영(10회차~)은 `docs/rules/ossec.md`.
회귀: `server/test/ossec{378,Service378,Runner378,Routes378,Supervisor378,Packaging378,Views378,Dbg{1~13}{S,I,R},Dbg13M,Dbg14R,Dbg16{S,I,Ra,Rb},Dbg17{S,I,Ra,Rb,P},Dbg19{M1,M2,Phys},Dbg20,Merge1314}.test.js` · `acctSpelling{,Core}.test.js` · `web/src/views/tools/osSecurity{Text,State,ToolSweep}.test.js`.

## 두 프로세스(결정 42 '나')
- 해석 · 판정 · 저장 · 집계는 보안 서비스(`service/`)만. 포탈은 원문을 `ingest` 로 넘길 뿐 · `ossec.db` 를 열지 않는다(client.js). 서비스는 계정 저장소를 import 하지 않는다(시험 ⑥).
- 통신(판 2): 서비스 폴더의 소켓 + 토큰 · 토큰을 선에 싣지 않고 본문을 방향별 키로 AES-256-GCM 봉인(`rpc.js sealBody`) · 요청 표지 되돌림 · 시각 ±5분 · 되보내기 거부 ·
  호출 다섯 가지뿐(지우기 호출 금지) · 요청 1MB 는 읽는 중에 · 연결 상한 `MAX_CONN`(= `RUN_VC_PARALLEL` × 동시 수 상한 + 32 — 넘으면 기다림 · 넘치면 끊되 셈 · 10회차 S10-1) · 응답 뒤 2초에 닫음 · 끊김은 '응답 없음'(503).
  표지를 확인한 뒤의 검사 오류(시각 · 되보내기 · 모르는 호출 · args)는 그 표지로 답한다(`rpc.js badN` → `main.js replyNonceOf`).
  되보내기 표지 기억은 `rpc.js rememberNonce` 하나(요청 시각의 최소 힙 머리에서 정리 — 받은 차례 줄 · Map 처음부터 도는 정리로 되돌리지 말 것 · 17회차 S16R-1).
- 소켓은 끝날 때 지우지 않는다(Node 의 server.close 가 지운다) · 남은 소켓은 시작 때 `clearStaleSocket`(토큰 · 치우기 · 듣기는 시작 표지 `withStartLock` 을 잡은 쪽만) · 소켓 경로 stat 은 **bigint 만**(이유 ossec.md).
- 진입 판정은 `util/isMainModule.js` 하나(실경로 · 확장자 없음) — 설치 폴더가 링크면 출력 없이 끝 코드 0 으로 끝났다.
- 길은 `mode.js ossecMode` 하나(사용자 결정 '격리 단위 하나'): 운영은 install.sh 가 깐 단위 하나(`OSSEC_SERVICE=systemd` + 절대 `OSSEC_DIR` — 두 단위 파일에 같은 값) ·
  자식은 데이터 원천이 지금 mock 일 때만(단위가 있어도 데모면 자식) · 그 밖(업그레이드만 받은 서버 · Windows · 반쪽 단위 · off)은 설치 필요 — client.js 가 연결하지 않고 503 `ossec-not-installed` ·
  주기 · 지금 점검 · 설정이 돌지 않음. `OSSEC_SERVICE=child` 류로 운영에 자식 길을 열지 말 것(시험 ②). 판정은 매 호출.
- 회차는 시작 순간의 길 · 데모 여부에 묶는다(`runner.js startRun` — await 전 · `expectMode`): 길 바뀜 · 응답 없음 · 설치 필요(`STOP_RUN`)면 멈추고 더 넣지 않음(`run.halt`) ·
  일꾼은 시작과 게스트 실행 직전에 `stillBound` · 던지지 않음(`guarded`) · 길이 바뀌면 범위 알림은 보내지 않고 끝 기록만 시작한 서비스로(`pinMode` — 본체 직후 바뀌어도 한 번 더) ·
  게스트 계정 거부 기록은 멈춘 회차에서도 남긴다 · 뜻밖의 오류는 그 대상 · vCenter 만 실패.
- 설치 안내(`installHint`) · 서비스 폴더 · `supervisor.js` · 시작하지 못함 · 후보에서 뺌 · id 규칙의 원문은 `docs/rules/ossec.md` '옮긴 원문(11회차)'.
- 업그레이드: 서비스는 디스크의 `server/package.json` 판을 1분마다 보고 바뀌면 스스로 끝낸다(`watchAppVersion` — 못 읽음은 바뀜 아님). PartOf 전파에 기대지 않는다. 포탈 업그레이드 대기 목록에 OS 보안 회차.
- 멈춤 감시 `service/stallWatch.js`(60초 심박 없음 → SIGKILL · 감시 자신이 늦었으면 판단 안 함) · 진단 `createDiag`(`health.conn` · `health.errors` 는 관리자 판본만).

## 단위 · 설치(`packaging/offline/`) — 원문 · 상세는 `docs/rules/ossec.md`
- 보안 단위는 포탈과 다른 OS 계정 `vmportal-sec`(검사 `vp_sec_account_ok` · `vp_sec_can_run` · `uninstall.sh --purge` 는 이 설치가 만든 계정만) · StateDirectory 권한(0750 · 소켓 0660 · 토큰 0640 · DB 0600) ·
  격리 지시어(ProtectProc · ProtectSystem=strict · PrivateNetwork · AF_UNIX · 권한 0 · EnvironmentFile 없음 · `ConditionPathExists=`)를 빼지 말 것.
- **런타임 · 앱 교체: 확인을 더하지 말고 경로가 지나는 자리를 없앤다**(cwd 고정 · root 0700 작업 폴더 안 상대 경로 · `$PREFIX` 바로 아래 `mv -T` 만 · 단계별 되돌리기 · 두 단계 이상 경로 지우기 · 복사 금지 시험) ·
  `chown -R` 은 `vp_chown_retry`. 이름으로 들어가기는 `vp_enter_child`(장치:inode — `pwd -P` 글자 대조 아님).
- 위 길 판정 `vp_prefix_parent_ok` · 잠금 `vp_install_lock` 은 `release-verify-lib.sh` 하나(복제 금지) · 위 길이 root 전용이 아니면 바꾸기 전에 멈춤(`--allow-shared-parent` 만 계속) ·
  단위가 가리는 `--prefix` 는 install.sh · `installPrefixUnitVisible` 이 같은 규칙으로 거부 · 통째 실행 시험 `ossecDbg10I`(CI root 단계).
  잠금은 root 0700 폴더 `/run/vmware-portal-install/` 안 · 잡은 셸은 자식을 다시 실행해 기다리기만(자식은 fd 없음 · 12회차 결정 — 옛 자리 파일은 쓰지 않음) · 포탈 계정은 같은 이름 그룹 필수(`vp_portal_account_ok`) · 꾸러미 설치 파일은 맨 앞 `VP_PKG_FILES`.

## 대상에 보내는 것 · 받는 것
- 실행기: vCenter 끼리 병렬(`VC_PARALLEL` = `config.js RUN_VC_PARALLEL` 하나 — 서비스 연결 상한과 공유) · 노트 상한 `RUN_NOTE_MAX` 1600(실행기 최악이 그 안 — 시험) · 순서 `orderVcenters`(수동 전체: 정지 기록 vCenter 뒤 → 상한 걸린 곳 앞) · 안 받은 결과는 회차 기록.
- **계정 상태 기계**(`acctGate.js` 머리말 표 · 거부 상한): 계정 문은 세는 문(`acctKeyOf` · FIFO) · 거부면 바로 멈춤(정리도 안 함) ·
  연속 3 → 통한 VM 으로 `ValidateCredentialsInGuest` 확인(닫힌 세션은 다시 로그인 · 멈춘 회차 안 함) · 정지 · 확인은 안에 딴 대상 없을 때(`end`)·
  통한 적 없는 vCenter 는 3에서 그곳만 정지(6회차: 문턱 5 되돌림) — 그곳에서 통하면 지움 · 수동도 30분 식힘(R14) · 사유 `vc-nobasis` · 판정 못 함은 `acct-unconfirmed` · 어디서도 안 통하면 합 4(둘 이상) → 끊음 ·
  거부 뒤 '통함' 은 계정 기록 안 지움(rejGen) · 식힘 30분(디스크 · 노트) · 수동 전체는 VM 정지 대상을 건너뜀(`vm-stopped` — `retryStopped` 일 때만 맨 뒤 · 사용자 결정).
- **일곱 도구 한 판정 코어**(10 · 14회차): `acctGate.createAcctRun` 하나(복제 금지 · 같은 기록 뜻) · soft 기록(vc-only · unconfirmed)은 30분 뒤 첫 주기가 한 번 다시(추가 거부 ≤ 3) ·
  자동 재시도 예외는 그것과 세션 끊긴 vCenter 의 다시 로그인 한 번(D4)뿐 · 계정 전체 끊김은 돌 예정 vCenter 전부(D5) · 기록 id 에 비밀번호 파생 값 금지.
  12회차(결정): 계정 키마다 프로세스에 장부 하나(LEDGER — 모든 실행) · 실행은 손잡이(실행 문 · 세션 공급자 · close) · vCenter 멈춤은 서로 다른 VM 수 ·
  계정 판정은 거부 로그온마다 · 거부 상한 포탈 전체 4(+ 확인 ≤ 2 · 결정 '4 유지') · 대상 준비 공용(`isSystemVm` · `guestCredsOf` · `shuffleTargets` · `vmStopOf`) — 상세 `docs/rules/ossec.md`.
  13회차: 확인 후보는 통함 뒤 거부 없는 VM · 거부 뒤 장부 안 수 불변(cap) · 끊김 동안 장부 문 1 · 도구 일곱이 한 장부(14회차 · ossec.md).
  16 · 17회차: SSH 거부는 `channelRejected` 하나 · ssh| 쓰기는 `markSshHeld` 하나 · `VC_REPEAT_MAX` · 장부 밖은 `acctBlockOf` · `forgetVm`(원문 ossec.md '병합').
  **표기**(12-24): 표기가 둘 이상이면 **표기마다 같은 장부**(`own`) — 둘 다 허락해야 시도 · 칸으로 나누지 말 것 · 회차 장치도 두 장부에.
- 회차 도중 다시 읽기: 등록부는 vCenter 시작 때 + 도는 동안 60초마다(없음 · 끔 · 위임 · 점검중이면 로그인 · 결과 없음 — `vcChanged`) · 게스트 계정 설정은 vCenter 시작 · 거부 · `GSET_REFRESH_MS` 마다(`credsNow`) ·
  못 읽으면 '계정 없음' 을 넣지 않음(`credsUnread`).
- 주기: 켠 시각 뒤의 슬롯만 · 놓친 슬롯은 3시간(CATCHUP_MS) 안 · 슬롯은 포탈 시각(`util/dayKey.js DAY_OFFSET_MIN`) · 끊긴 회차(`runs.cut` — 재시작 · 업그레이드 · `halted`)는 같은 슬롯을 한 번 더(최대 두 번).
- 게스트 출력(`gpu/guestops.js`)은 전용 폴더(이름이 명령줄에 보이기 전에 `MakeDirectoryInGuest` · 우리 것이 확인된 폴더만 지움 · 113 이면 읽지 않음) ·
  스크립트(`script.js`)는 고정(끼우는 값은 회차 표지 하나 · 읽기 전용 · 해시 · 키 · 파일 본문을 내보내지 않음 · POSIX sh · ASCII) — 원문(faillock 사슬 · Windows 도우미 이름 등)은 `docs/rules/ossec.md`.
- **항목 줄은 한 번에 낸다**(10회차 D1 — 끊긴 출력의 'deny 줄 없음 = 기본 3회' 거짓 통과): Linux `o` 모으기 · `fl` printf 한 번 / Windows `OssecOut` 모으기 · `OssecFlush` 원시 출력 Write 한 번 ·
  출구에서 남은 줄을 내보내지 않는다. 사슬 걷기에 awk `system()` 금지(셸이 만든 보통 파일 목록만).
- 해석(`parse.js`): 머리(`OSSEC1 H nonce=…`) 이후만 · nonce · OS 가 다르면 버림 · 상한(64000자 · 줄 700 · 600줄 · 값 300) · 같은 칸 두 번이면 첫 값 · 줄 머리 BOM 제거.
- 시작 표지는 `service/startLock.js` 하나(쥔 pid · 죽은 쪽 표지는 바로 치움 · 시한은 끝 코드 1 · 3 은 살아 있는 서비스가 답할 때만) · 지난 판정은 `prevBasisOf` 하나(`prev_base` · `prev_run` — 상세 ossec.md 12회차) · 큰 조회는 생성기 코어 + 양보(스냅샷 · 같은 세대만 합류) ·
  판정 칸은 아는 값만(`regKnown` · `LOCK_MODULES` · `CLEARTEXT_PORTS` — 스크립트 대조) · 코드 → 글 표는 `textOf`(자기 칸만).
- 판정 칸 `NEED_FIELDS` 가 다 있을 때만 판정 · END 없으면 L-AC-03 · W-RD-01 판정 안 함 · 줄바꿈 없이 끝난 마지막 항목 줄은 버림(10회차 D1 — 글자 경계 전수 시험 · 칸 명세는 시험에 따로).
- 판정(`judge.js`): 못 읽음은 0 점이 아니다(정수 `/^-?\d{1,15}$/` · 해석 못 하는 값은 못 읽음 · 음수가 못 읽음인 것은 잠금 횟수(L-AC-03 · W-AC-03)뿐 — 다른 항목은 제 규칙대로(통과는 없음) · 판정 / 해당 < 2/3 또는 판정 0건이면 판정 부족 ·
  해당이 없거나 판정이 전부 예외면 `none`(현황 `noScore`) · 관리자 아닌 계정으로 읽었으면 점수 없음(noadmin) · 나이는 대상 시계로.
- **예외는 조회 때 얹는다**(`applyExceptions` — 코어 하나 · 저장은 원래 결과): 판정 비율은 예외를 판정으로 센다(`summarize`) · 지난 점수는 저장된 지난 점수가 있을 때만 다시 센다 ·
  '새로 실패' 는 지난 판정에서 통과였던 항목만 · 못 읽은 대상은 지난 판정의 실패를 보인다.
- **범위 밖**: 인벤토리에 없음(`gone_at`)에 더해 설정이 정한 범위 밖(끈 vCenter · 고른 대상 밖)도 조회 때 범위 밖(`config.js configScopeOf` — 대상 고르기와 같은 함수 · `goneReason`) ·
  집계에 넣지 않고 따로 셈 · 집계 · 기본 목록은 범위 안 행만 읽음(`idx_latest_gone`) · 범위 밖 목록(`state=gone`)은 범위 밖 행 전부(3만 행 약 0.4초) · 정리 `pruneGone` 은 `gone_at` 기준 · 이력과 같은 보관일 · 설정으로만 범위 밖인 행은 지우지 않음 ·
  정리는 적재 500건마다 또는 kv `prunedAt` 뒤 하루(뜬 지 10분) · 5000행씩.
- 점검 범위 알림(`reportPresence`): 온전한 vCenter 의 인벤토리만 · 수집 실패 · 오래된 스냅샷 · 등록부 읽기 오류 · 빈 목록이면 보내지 않음 · 대상 0대여도 보낸다 · 조각 `more` · `part`(앞 조각을 잃으면 그 vCenter 는 표시 안 함).
- 조회 캐시: 세대 + 10초 · 키는 범위 + 인자 전체의 sha256(`memoKey` — 자르지 않음) · 바꾸는 호출에 `bump()` 를 빠뜨리지 말 것.
- 설정 검증(기한 · 사유 · 예외 교체 · 30일 정리 · `CONFIG_RANGES` 하나) 원문은 `docs/rules/ossec.md` '옮긴 원문(16회차)'.
- 수명표(`lifecycle.js`)는 제조사 문서와 대조 · 꾸러미 표가 먼저 · 다시 판정은 `scheduleRejudge` 하나 — 원문 `docs/rules/ossec.md` '옮긴 원문(16회차)'.
- 패턴(`patterns.js`)은 선언형(자유 정규식 없음 · 오류 하나면 전체 거부) · 1차는 엔진만.

## 라우트(`routes/api/osSecurity.js`)
- **모든 경로의 첫 게이트는 `toolsPerm`**(`requirePerm('tools')` — 10회차 X-1).
- 모든 조회에 범위(`scopedVcenterIds`) · 관리자 판본(`isAdminDetailUser`)이 아니면 대상 이름 · 읽은 값 · 계정 · pid · 끝 코드를 싣지 않음 · 범위 계정에는 전 법인 수 · 범위 밖 vCenter 이름도(`forViewer` · `vcNames` · `statusFor`).
- 설정 · 지금 점검은 관리자 + 전체 범위(`fullScopeOnlyWith`) + 관리자 판본(데모 계정 제외) · rev 409 · 빼기 · 예외의 이름 · vCenter 는 인벤토리 값.
- id 는 자르지 않고 규칙으로 검증(`TARGET_ID_RE` · `VC_ID_RE` — 밖이면 400) · 크기 문지기는 봉인 전 바이트(`REQUEST_PLAIN_MAX_BYTES` — 넘으면 400).
- 시작하지 못한 사유별 응답: 503 `creds-unreadable` · `registry-unreadable` · 409 `no-targets`(건너뜀 수를 글로) · 409 `busy` · 감사 로그 target 에 사유.
- 빼기는 기한이 지나도 저절로 다시 넣지 않는다(결정 24) · 예외는 기한이 지나면 원래 결과.
- 응답 없음은 503 `ossec-unavailable`(화면은 0 으로 채우지 않음) · 설치 필요는 503 `ossec-not-installed`(+ `reason` — 할 일은 사유마다) · 설치 방법은 '보안 서비스' 탭 한 곳.

- 서비스가 요청 표지로 **답한** 오류(`answered`)는 응답 없음이 아니다 — 장애로 기록하지 않고 회차를 멈추지 않음 · 요청 실수는 500 `ossec-request-error`(`client.js httpOf`).
- 설정 조회는 수 칸 범위 `limits`(`CONFIG_RANGES`)를 싣는다 — 화면에 숫자를 박지 않는다.

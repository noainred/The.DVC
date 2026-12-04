# OS 보안 점검(`server/src/ossec/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/os-security/README.md`(§5-7 초기 항목 · §5-13 · §5-14 · §8 결정 2~42 — 2026-12-04 사용자 '권장대로 진행해줘').
1차 범위(결정 35): **높음 항목 18개 · 이 포탈이 직접 수집하는 vCenter 의 VM**. 엣지 위임 vCenter · 베어메탈 · 메일 · 엑셀 · 침해 흔적 수집은 다음 판.
회귀: `server/test/ossec{378,Service378,Runner378,Routes378,Supervisor378,Packaging378,Views378}.test.js` · `web/src/views/tools/osSecurityText.test.js`.

## 두 프로세스(결정 42 '나')
- **해석 · 판정 · 저장 · 집계는 보안 서비스(`service/`)만** 한다. 포탈은 출력 원문을 `ingest` 로 넘길 뿐 해석하지 않는다(1차는 실행 시점을 포탈 스케줄러가 정한다 — 목업 ㉔ 과 다른 점, README §5-14 '1차 구현에서 달라진 것').
- 보안 서비스는 **계정 저장소를 불러오지 않는다**(credentialStore · secretVault · gpu/settings · vcenter · store · auth … — 시험 ⑥ 이 import 를 본다). 포탈 코드는 `ossec.db` 를 열지 않는다(client.js 를 거친다).
- 통신(판 2): 보안 서비스 폴더의 소켓 + 토큰 · **토큰을 선 위로 보내지 않는다** — 요청 · 응답 본문을 토큰에서 뽑은 방향별 키로 **AES-256-GCM 봉인**(`rpc.js sealBody`) ·
  요청 표지(nonce) 되돌림 · 시각 ±5분 · 되보내기 거부(파이프 · 소켓을 가로챈 쪽이 토큰 · 점검 출력을 얻거나 응답을 위조하지 못하게 — 반증 2차: HMAC 만으로는 요청 본문이 평문이었다) ·
  **호출 다섯 가지뿐**(지우기 호출을 더하지 말 것) · 요청 1MB 상한은 읽는 중에 · 연결 32 · 응답 뒤 2초에 서비스 쪽을 닫는다(붙잡힌 연결이 자리를 차지하지 않게) ·
  끊김(ECONNRESET · EPIPE · 답 전 닫힘)은 '응답 없음'(503).
- **길은 `mode.js ossecMode` 하나**(2026-12-04 사용자 결정 '격리 단위 하나' — 두 길을 함께 두던 안은 폴더 · 계정 · 옮기기가 엇갈리는 결함이 회차마다 새로 나와 구조를 바꿨다):
  운영은 install.sh 가 깐 격리 단위 **하나뿐**(`OSSEC_SERVICE=systemd` + 절대 `OSSEC_DIR` — 두 단위 파일에 같은 값) · 포탈의 자식은 **데이터 원천이 지금 mock 일 때만**(개발 · 데모) —
  **단위가 있어도 데모면 자식**(CONFIG_DIR/ossec 의 데모 전용 DB — 단위 우선이던 처음 판은 데모 회차가 운영 보안 DB 에 합성 결과를 쓰고 진짜 대상을 '범위 밖' 으로 바꿨다 · 반증 3-1 재현) ·
  그 밖(자동 업그레이드만 받은 서버 · Windows(단위 줄이 있어도 'windows') · 반쪽 단위 · off)은 **설치 필요** — `client.js` 가 **아무 데도 연결하지 않고** `not-installed` 를 던지고(503 `ossec-not-installed`),
  주기 · 지금 점검 · 설정이 돌지 않으며 화면이 사유와 설치 명령을 보인다.
  환경변수 `OSSEC_SERVICE=child` 같은 것으로 운영에 자식 길을 열지 말 것(시험 ② 가 막는다). 판정은 **매 호출** — 데이터 원천은 실행 중에 바뀐다.
- **회차는 시작 순간의 길 · 데모 여부에 묶는다**(`runner.js startRun` — await 전에 같은 순간에 읽는다): 회차 안의 호출은 모두 `expectMode` 를 싣고,
  길이 달라지면 `client.js` 가 `mode-changed` 를 던져 회차를 멈춘다 — 남은 결과 · 범위 알림을 **새 길(다른 서비스)로 보내지 않고**, 끝 기록만 시작한 서비스로(`pinMode`)
  (데모 결과가 운영 DB 로 · 실제 출력이 데모 자식으로 가지 않게 · 반증 3-5 · 5축 N2). 응답 없음 · 설치 필요 · 길 바뀜은 대상 하나의 '받지 않음' 으로 세지 않고 회차를 멈춘다(`STOP_RUN`).
  **멈춤은 진짜로 멈춘다**(반증 3b-1 재현 — 처음 판은 첫 거부에서 회차를 끝낸 것으로 처리해 다른 일꾼이 게스트에 스크립트를 계속 넣고 새 회차가 겹쳤다):
  멈춘 회차는 어떤 결과도 더 넣지 않는다(`run.halt` — 길이 되돌아와도) · 일꾼은 시작마다와 **게스트 실행 바로 앞에서** 길을 본다(`stillBound`) ·
  일꾼은 던지지 않고 멈춤 표지만 세운다(`guarded` — 풀이 첫 거부로 끝나지 않고 돌던 일꾼이 다 빠진 뒤 회차가 끝난다 · 그래야 state.running 이 그 뒤에 풀린다) ·
  결과 저장이 멈춤으로 실패한 것을 게스트 오류 catch 가 'error' 로 삼키지 않는다 · 주기 확인(`ossecTick`)도 길에 묶고 `startRun({ expectMode })` 가 그 길과 '주기 켬' 을 다시 본다.
  **멈춘 회차에서도 게스트 계정 거부 기록(VM 정지 · 차단기 · 30분 식힘 · 계정 정지)은 남긴다** — 결과 저장만 건너뛴다(반증 3c-1: 멈춤 확인을 앞에 두어 빠졌다 — 계정 잠금 규칙 회귀) ·
  **뜻밖의 오류(멈춤 사유가 아님)는 그 대상 · vCenter 만 실패로 두고 회차는 계속**한다(3c-3 — 멈춤으로 삼으면 전 법인 회차가 멈추고 돌던 결과를 버렸다) · 회차마다 5건까지 스택을 로그에 ·
  끝 기록의 `pinMode` 도 **지금 길이 설치 필요 · 꺼짐이면 연결하지 않는다**(3c-2).
- 설치 안내(`mode.js installHint` · `supervisorInstallHint`): **설정을 바꿀 수 있는 관리자 판본(조회 · 쓰기 전체 범위 — `canWriteOf`)에만**(조회 범위만 보면 쓰기 일부 관리자에게도 갔다 · 반증 3-4) ·
  `supervisorStatus`(엣지 로그 · 상태 칸)에 싣지 않는다 · install.sh 가 받지 않을 배치(앱 자리 · 설정 폴더 · 계정 규칙 · 포트)면 명령을 만들지 않고 `why` 만 ·
  명령에 `--port`(4000 이 아니면 — 빠지면 install.sh 가 firewalld 에 4000/tcp 를 새로 열었다) · 경로는 `shellArg` 로 인용.
- 보안 서비스 폴더(소켓 · 토큰 · DB)도 길이 정한다(`mode.js ossecDirFor`): 단위는 `OSSEC_DIR`(systemd StateDirectory `/var/lib/vmware-portal-sec`), 자식은 `CONFIG_DIR/ossec`.
  자식에는 OSSEC_DIR 을 넘기지 않는다(`childEnv`) — 포탈과 자식이 같은 폴더를 본다.
- **누가 띄우나**(`supervisor.js`): 단위면 띄우지 않고 부르기만 한다. 데모면 자식 — 환경은 `childEnv` 의 고른 이름만(process.env 를 펼치지 말 것 — portal.env 의 AUTH_SECRET · 토큰) ·
  끝 코드 3(이미 돈다)이면 그것을 쓰고 1분마다 확인 · 포탈 종료 때 SIGTERM → 1.5초 → SIGKILL · **살아 있는데 걸린 자식**은 1분마다 health 3번 연속 무응답에 SIGKILL 후 다시 띄운다 ·
  자식은 `OSSEC_PARENT_PID` 로 부모가 살아 있는지 본다(고아 방지) · **1분마다 길을 다시 보고**(`reconcile` — 관리자가 데이터 원천을 바꾸면 `ossecReconcileNow` 로 바로)
  mock 이 아니게 되면 자식을 끝내고 다시 띄우지 않는다(대기 중인 다시 띄우기 · 남의 서비스 감시 타이머도 지금 판정을 본다) ·
  자식의 끝남은 'exit' · 'close' · (pid 없는) 'error' 중 처음 하나로 한 번만 처리한다(실행 자체가 실패하면 'exit' 가 오지 않는다 — 반증 3-6).
- 업그레이드: 보안 서비스는 디스크의 `server/package.json` 판을 1분마다 보고 바뀌면 스스로 끝낸다(`watchAppVersion` — 못 읽음은 바뀜 아님 · 시작 판을 못 읽었으면 감시 안 함). PartOf 가 자동 재시작에 퍼지는지에 기대지 않는다.
- 단위 격리(`packaging/offline/vmware-portal-sec.service`): **포탈과 다른 OS 계정 `vmportal-sec`**(install.sh 가 만든다 · 이미 있으면 시스템 계정 · 로그인 셸 없음 · 같은 이름의 빈 그룹 ·
  그 그룹을 기본으로 쓰는 다른 계정 없음일 때만 쓴다(`vp_sec_account_ok` — 남의 계정이면 그 사람이 토큰 · 소켓에 닿는다) · 그 계정이 런타임 · 코드에 닿아야 깐다
  (`vp_sec_can_run` — **root 소유 /usr/bin/test 만** 그 계정으로 돌린다: 서비스 계정이 바꿀 수 있는 `$PREFIX` 의 파일을 root 세션에서 실행하지 않는다 · audit2744va PKG-01 ·
  새로 만드는 `$PREFIX` · runtime 은 umask 022 로 — umask 027 서버에서 0750 이라 영영 안 깔렸다 · 반증 3-3) · `uninstall.sh --purge` 는 이 설치가 만든 계정(설명 · nologin)만 지운다 ·
  못 깔면 포탈 단위의 네 줄을 빼고 **지난 설치의 단위를 끄고 지운다**(화면 '설치 필요') — `test/ossecPackaging378` ③-2) ·
  보안 폴더는 systemd StateDirectory `/var/lib/vmware-portal-sec`(0750 · 소켓 0660 · 토큰 0640 · DB 0600 — `OSSEC_SHARE_GROUP=1`) · 포탈 단위는 `SupplementaryGroups=vmportal-sec` ·
  두 단위가 같은 `OSSEC_DIR` 을 단위 파일에 싣는다 · ProtectProc=invisible · ProcSubset=pid · 설정 폴더를 빈 읽기 전용 tmpfs 로 가림 · ProtectSystem=strict · PrivateNetwork · AF_UNIX · 권한 0 · EnvironmentFile 없음.
  2026-12-04 systemd 255 시험장에서 실측: 같은 계정이면 보안 서비스가 `/proc/<포탈 pid>/environ` 으로 AUTH_SECRET 을 읽었다(5축 2-1) → 다른 계정 + ProtectProc 로 포탈 프로세스가 보이지 않음 ·
  그룹 없는 계정은 토큰을 읽지 못함 · 포탈(보조 그룹)은 통함. **root 가 서비스 계정 소유 폴더 안에 보안 폴더를 만들지 말 것**(링크를 따라간다 — StateDirectory 가 만든다).

## 대상에 보내는 것 · 받는 것
- 실행기: vCenter 끼리 병렬(VC_PARALLEL 4) · 상한에 걸려 못 다 돈 vCenter 를 다음 회차 앞에 · **회로 차단기와 계정 문은 회차 하나에 하나** —
  같은 게스트 계정은 첫 성공 전까지 모든 vCenter 를 통틀어 한 번에 하나(회차 하나의 거부 ≤ 3 — vCenter 마다 만들면 3 × N 이었다 · 계정 잠금) ·
  보안 서비스가 받지 않은 결과는 '한 수' 가 아니라 따로 세어 회차 기록에(삼키지 말 것).
- 주기: 켠(요일 · 시각을 바꾼) 시각 **뒤의** 슬롯만 · 놓친 슬롯은 3시간(CATCHUP_MS) 안에서만 · 슬롯은 포탈 시각(`util/dayKey.js DAY_OFFSET_MIN`).
- id: vCenter id 는 등록부와 같은 규칙(`config.js VC_ID_RE` — 1~128자 · 제어 문자 없음 · 좁히면 그 vCenter 의 대상이 조용히 빠진다) ·
  대상 id 는 `vm|<idPart(vCenter id)>|<instanceUuid>`(안전 글자 밖만 %XX — `runner.js idPart`).
- 스크립트(`script.js`)는 **고정** — 끼우는 값은 회차 표지(nonce 16hex) 하나. 읽기 전용 · 바꾸지 않는다 · 파일 본문 · 암호 해시 · 키를 내보내지 않는다(이름 · 개수 · 설정 줄만). 줄마다 `timeout 20`(있으면) · 잠금(동시 점검 1) · 끝나면 잠금 해제(HUP INT TERM PIPE).
  잠금 표지는 **다른 계정이 먼저 만들 수 없는 곳에만**(root /run · 자기 HOME) — /tmp 의 미리 아는 이름은 남이 만들어 두면 매 회차 겹침이었다(쓸 곳이 없으면 잠금 없이) ·
  게스트 출력 파일은 0600 · O_EXCL(`gpu/guestops.js` umask 077 · set -C) · rpm 은 끝났을 때만(시한 · 실패면 timeout/fail — 부분 목록 금지) · 포트 칸은 '-' 로 늘 낸다.
  Linux 는 POSIX sh · ASCII · os-release 를 source 하지 않는다. Windows 는 .bat 이 `.ps1` 을 `-ExecutionPolicy Bypass`(그 프로세스에만)로 부른다 —
  그룹 정책(MachinePolicy · UserPolicy)이 정한 실행 정책은 이 플래그로 넘지 못하므로 그때는 '실행 정책' 못 읽음으로 센다(`classifyNoOutput`).
- 해석(`parse.js`): 머리(`OSSEC1 H nonce=…`) 이후만 · nonce · OS 가 다르면 버림 · 상한(64000자 · 줄 700 · 600줄 · 값 300) · 같은 칸 두 번이면 첫 값.
- 판정(`judge.js`): **못 읽음은 0 점이 아니다**(numOrNull · 정수는 `/^-?\d{1,15}$/`) · 판정 수 / 해당 수 < 2/3 이면 점수 없음('판정 부족') ·
  **관리자가 아닌 계정으로 읽었으면 점수 없음**(noadmin — 비 root 는 root 전용 항목을 못 읽고도 비율이 정확히 2/3 라 문턱을 넘어 점수가 더 높았다 · 반증) · 나이는 대상 시계로.
- **예외는 조회 때 얹는다**(`applyExceptions` — 코어 하나): 저장은 원래 결과 · 조회마다 지금 설정 · 지금 시각으로(결과를 넣을 때 한 번만 얹으면 만료된 예외가 실패를 무기한 가렸다 — 재현) ·
  '새로 실패' 는 지난 판정에서 **통과** 였던 항목만 · 뺀 대상 · 점검 범위 밖(gone_at)은 집계에 넣지 않고 따로 센다 · 못 읽은 대상은 지난 판정의 실패를 보인다.
- 점검 범위 알림(`runner.js reportPresence` → `run present`): 온전한 vCenter 의 인벤토리만 · 수집 실패 · 오래된 스냅샷 · **등록부 읽기 오류 · 빈 목록이면 보내지 않는다**(전부를 범위 밖으로 만들지 않게).
- 조회 캐시: 현황 · 항목별은 세대(결과 · 회차 · 설정 · 범위) + 10초 · 범위마다 따로 — 바꾸는 호출에 `bump()` 를 빠뜨리지 말 것.
- 설정 검증: 기한은 수(number)만 · 하루 뒤 ~ 365일 · 사유는 글자 · 보이는 글자 2자 이상 · 고른 대상 1만(통신 상한 안).
- 수명표(`lifecycle.js`)는 **기억 기반**(`LIFECYCLE_SOURCE.verified='memory'`) — 판매사 공지로 확인하기 전까지 화면 · 보고에 그 사실을 밝힌다.
- 패턴(`patterns.js` · `builtin-patterns.json`)은 선언형 자료(자유 정규식 없음 · 오류 하나면 문서 전체 거부). 1차는 엔진만 — 수집한 자료에 적용하는 것은 침해 흔적 수집(다음 판).

## 라우트(`routes/api/osSecurity.js`)
- 모든 조회에 범위(`scopedVcenterIds`) · 관리자 판본(`isAdminDetailUser`)이 아니면 대상 이름 · 읽은 값 · 회차를 돌린 계정 · pid · 끝 코드를 싣지 않는다.
  **범위 계정에는 전 법인 수**(회차 대상 수 · 점검한 대상 수 · DB 크기)와 **범위 밖 vCenter 이름**도 싣지 않는다(`forViewer` · `vcNames(req)` · `statusFor` — serviceStatus() 는 마지막 health 를 통째로 들고 있다).
- 설정 · 지금 점검은 관리자 + 전체 범위(`fullScopeOnlyWith`) + 관리자 판본(데모 계정 제외) · 설정은 rev 409 · 빼기 · 예외의 이름 · vCenter 는 **인벤토리 값**(화면이 보낸 값이 아님).
- 빼기는 기한이 지나도 **저절로 다시 넣지 않는다**(결정 24 — '날짜 지남 — 계속 뺌'). 예외는 기한이 지나면 원래 결과.
- 보안 서비스가 응답하지 않으면 503 `ossec-unavailable` — 화면은 값을 0 으로 채우지 않고 띄우는 방식에 맞는 안내(`supervisorHint`).
  설치 필요는 503 `ossec-not-installed`(+ `reason`) — '응답 없음' 과 다른 알림(굵은 줄 · 할 일은 사유마다 — 꺼짐 · Windows 를 '설치되지 않았습니다' 로 부르지 않는다) ·
  설치 안내(`supervisor.install`)는 `canWriteOf` 판본에만(`forViewer` — 범위 계정 · 쓰기 일부 · 비관리자는 길 · 사유만) · 설치 방법은 '보안 서비스' 탭 한 곳에만(알림은 그리로 보낸다).

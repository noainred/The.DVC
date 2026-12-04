# OS 보안 점검(`server/src/ossec/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/os-security/README.md`(§5-7 초기 항목 · §5-13 · §5-14 · §8 결정 2~42 — 2026-12-04 사용자 '권장대로 진행해줘').
1차 범위(결정 35): **높음 항목 18개 · 이 포탈이 직접 수집하는 vCenter 의 VM**. 엣지 위임 vCenter · 베어메탈 · 메일 · 엑셀 · 침해 흔적 수집은 다음 판.
회귀: `server/test/ossec{378,Service378,Runner378,Routes378,Supervisor378,Packaging378}.test.js` · `web/src/views/tools/osSecurityText.test.js`.

## 두 프로세스(결정 42 '나')
- **해석 · 판정 · 저장 · 집계는 보안 서비스(`service/`)만** 한다. 포탈은 출력 원문을 `ingest` 로 넘길 뿐 해석하지 않는다(1차는 실행 시점을 포탈 스케줄러가 정한다 — 목업 ㉔ 과 다른 점, README §5-14 '1차 구현에서 달라진 것').
- 보안 서비스는 **계정 저장소를 불러오지 않는다**(credentialStore · secretVault · gpu/settings · vcenter · store · auth … — 시험 ⑥ 이 import 를 본다). 포탈 코드는 `ossec.db` 를 열지 않는다(client.js 를 거친다).
- 통신: `CONFIG_DIR/ossec/`(0700) 의 소켓(0600) + 토큰(0600) · 판(PROTOCOL_V) · **호출 다섯 가지뿐**(지우기 호출을 더하지 말 것) · 요청 1MB 상한은 읽는 중에 · 연결 32.
- 보안 서비스의 것(소켓 · 토큰 · DB)은 **`ossecDirOf(configDir)` 한 폴더**. 환경변수로 바꾸지 않는다(단위 파일은 portal.env 를 읽지 않아 두 프로세스가 어긋난다).
- **누가 띄우나**(`supervisor.js`): `OSSEC_SERVICE=systemd`(install.sh 의 포탈 단위) 면 격리 단위 `vmware-portal-sec.service` 가 띄우고 포탈은 폴더만 만든다.
  그 밖(자동 업그레이드만 받은 서버 · Windows · 엣지 원격 배포 · 개발)은 **포탈의 자식** — 자체 업그레이드는 root 가 아니라 단위 파일을 깔 수 없다.
  자식 환경은 `childEnv` 의 고른 이름만(process.env 를 펼치지 말 것 — portal.env 의 AUTH_SECRET · 토큰) · 끝 코드 3(이미 돈다)이면 그것을 쓰고 1분마다 확인 · 포탈 종료 때 SIGTERM → 1.5초 → SIGKILL ·
  **살아 있는데 걸린 자식**은 1분마다 health 를 물어 3번 연속 응답이 없으면 SIGKILL 후 다시 띄운다(끝날 때만 다시 띄우면 걸린 자식이 영원히 남는다 — SIGSTOP 으로 재현).
- 업그레이드: 보안 서비스는 디스크의 `server/package.json` 판을 1분마다 보고 바뀌면 스스로 끝낸다(`watchAppVersion` — 못 읽음은 바뀜 아님 · 시작 판을 못 읽었으면 감시 안 함). PartOf 가 자동 재시작에 퍼지는지에 기대지 않는다.
- 단위 격리(`packaging/offline/vmware-portal-sec.service`): 설정 폴더를 빈 읽기 전용 tmpfs 로 가리고 `ossec/` 만 BindPaths · ProtectSystem=strict · PrivateNetwork · AF_UNIX · 권한 0 · EnvironmentFile 없음.
  2026-12-04 systemd 255 로 실제 확인(시험 머리에 기록). **보안 폴더를 root 로 만들지 말 것**(install.sh 는 `runuser -u 서비스계정` · 포탈 기동) — 설정 폴더가 서비스 계정 소유라 링크를 따라간다.

## 대상에 보내는 것 · 받는 것
- 스크립트(`script.js`)는 **고정** — 끼우는 값은 회차 표지(nonce 16hex) 하나. 읽기 전용 · 바꾸지 않는다 · 파일 본문 · 암호 해시 · 키를 내보내지 않는다(이름 · 개수 · 설정 줄만). 줄마다 `timeout 20`(있으면) · 잠금(동시 점검 1) · 끝나면 잠금 해제(HUP INT TERM PIPE).
  Linux 는 POSIX sh · ASCII · os-release 를 source 하지 않는다. Windows 는 .bat 이 `.ps1` 을 `-ExecutionPolicy Bypass`(그 프로세스에만)로 부른다 —
  그룹 정책(MachinePolicy · UserPolicy)이 정한 실행 정책은 이 플래그로 넘지 못하므로 그때는 '실행 정책' 못 읽음으로 센다(`classifyNoOutput`).
- 해석(`parse.js`): 머리(`OSSEC1 H nonce=…`) 이후만 · nonce · OS 가 다르면 버림 · 상한(64000자 · 줄 700 · 600줄 · 값 300) · 같은 칸 두 번이면 첫 값.
- 판정(`judge.js`): **못 읽음은 0 점이 아니다**(numOrNull · 정수는 `/^-?\d{1,15}$/`) · 판정 수 / 해당 수 < 2/3 이면 점수 없음('판정 부족') · 만료된 예외는 적용하지 않는다 · 나이는 대상 시계로.
- 수명표(`lifecycle.js`)는 **기억 기반**(`LIFECYCLE_SOURCE.verified='memory'`) — 판매사 공지로 확인하기 전까지 화면 · 보고에 그 사실을 밝힌다.
- 패턴(`patterns.js` · `builtin-patterns.json`)은 선언형 자료(자유 정규식 없음 · 오류 하나면 문서 전체 거부). 1차는 엔진만 — 수집한 자료에 적용하는 것은 침해 흔적 수집(다음 판).

## 라우트(`routes/api/osSecurity.js`)
- 모든 조회에 범위(`scopedVcenterIds`) · 관리자 판본(`isAdminDetailUser`)이 아니면 대상 이름 · 읽은 값 · 회차를 돌린 계정 · pid · 끝 코드를 싣지 않는다.
  **범위 계정에는 전 법인 수**(회차 대상 수 · 점검한 대상 수 · DB 크기)와 **범위 밖 vCenter 이름**도 싣지 않는다(`forViewer` · `vcNames(req)` · `statusFor` — serviceStatus() 는 마지막 health 를 통째로 들고 있다).
- 설정 · 지금 점검은 관리자 + 전체 범위(`fullScopeOnlyWith`) + 관리자 판본(데모 계정 제외) · 설정은 rev 409 · 빼기 · 예외의 이름 · vCenter 는 **인벤토리 값**(화면이 보낸 값이 아님).
- 빼기는 기한이 지나도 **저절로 다시 넣지 않는다**(결정 24 — '날짜 지남 — 계속 뺌'). 예외는 기한이 지나면 원래 결과.
- 보안 서비스가 응답하지 않으면 503 `ossec-unavailable` — 화면은 값을 0 으로 채우지 않고 띄우는 방식에 맞는 안내(`supervisorHint`).

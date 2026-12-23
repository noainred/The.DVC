# `server/src/focusmon/` — 집중 모니터링 불변조건

> v2.976 사용자 요청(2026-11-11 — 원문 `docs/rules/focusmon.md` '옮긴 원문(v3.122.1)') · 설계 `docs/design/focus-mon/README.md`(시안 컨펌 뒤 구현).
> 회귀 `focusMon2976` · `focusMonApi2976` · web `focusMonText.test` · 변이 10/10(목록 `docs/rules/focusmon.md` '옮긴 원문(v3.54.0)').

- **원격 명령은 상수**(`script.js SCRIPTS` — 주기 1·2·5·10초별로 미리 만든 bash 루프 하나). 사용자 · 원격 출력 값을 명령에 넣지 않는다.
  프로세스는 **comm 만**(/proc/<pid>/stat) — cmdline · environ 을 읽지 않는다(인자에 비밀번호가 흔하다 · `docs/rules/security-api.md` 8b 와 같은 규칙).
  comm 은 awk 가 안전한 글자로 바꾼다 · **pid 는 파일 경로에서**(`grep -H` — v2.981 정정 원문은 문서) · 파서(`parse.js`)는 표지 · 순서 · 줄 수 · 줄 길이 상한으로 자른다.
- **접속은 키만**(`util/sshKeyStore.js` 공장 · 파일 `focusmon_key` · env `FOCUSMON_SSH_KEY`). 개인키는 노드 밖으로 나가지 않는다 — 응답 · 엣지 push · 백업에 공개키 · 지문만.
  등록부(`focusmon-targets.json`)에 비밀 필드가 없다. 비밀번호 폴백 없음.
- **인증 거부는 자동 재시도 금지**(`collector.js focusAuthGuard` — `focusmon-auth-stops.json`). 사람이 ‘다시 연결’ 을 눌러야 한 번 시도한다(`RETRY_MIN_MS` 60초에 한 번).
  호스트키는 `withSsh` 의 장비 신뢰(peerTrust) 판정을 그대로 따른다 — 거부되면 자동 승인하지 않고 60초마다 다시 확인만 한다(화면 ‘호스트키 승인 필요’).
  리눅스가 아니면 수집하지 않는다(`unsupported-os`).
- **로그인 결함 4건(v3.122.1 · `focusMonLogin31221` · `focusmon.md`)**: `runner.retry` 의 too-soon 을 **버리지 않는다**(중앙 429 · 엣지 미룸 — **중앙이 확인한 접속처로만** `retryHold`) ·
  만료 안내 `pwExpiredText` · `pubKeyForLine`(`PUBKEY_RE` 그대로) · 설치 명령은 **그 계정 권한으로**(runuser · chown 안내 금지 · 끝 표지 `':'`+`:` · 시험이 실행).
- **대상 주소는 엄격한 IPv4 + 정적 SSRF 가드**(`registry.js` — `strictIpv4Num` 은 number|false|null 이라 `typeof === 'number'` 로 판정). `agent` 는 아는 엣지 이름만.
- **장비당 세션 하나 · 긴 스트림**(`proxy/sshExec.js execStream`) — 노드 상한은 env `FOCUSMON_MAX_STREAMS` 를 넣은 노드만 · 루프 수명 6시간 뒤 다시 연다 ·
  SSH 핸드셰이크 시한 `READY_TIMEOUT_MS` · 무출력 감시 `idleLimitMs`. 느린 서버 하나가 다른 서버를 막지 않는다(서버마다 독립 수집기).
- **수집 건수 · 대수 상한 없음(v3.118.0)** — 되살리지 말 것(원문 문서). 시한은 `store.js`(잠깐 보기 15분 · 연장 120분 — 화면은 `limits`).
  잠깐 보기는 보는 화면이 없으면(심박 60초 · 시작 90초 유예) 끝난다. 계속 수집은 보는 화면이 없으면 10초 주기로 낮춘다.
- **계산 코어는 `rates.js` 하나**(iostat -x -m 13열 · 본딩 속도: 802.3ad/balance = 올라온 구성원 합 · active-backup = 쓰는 구성원).
  끝난 요청 0건이면 await 류는 null('—' — iostat 은 0.00 으로 찍는다) · 걸린 요청만 있고 %util ≥ 99.5 면 `stuck`(‘응답 없음’). 못 읽은 값은 0 이 아니다.
- **엣지 수신은 정제한다**(`central/focusMonEdge.js`) — 아는 상태 이름만(`STATES` · 웹 `STATE_TEXT` 와 1:1 테스트) · 객체만 · 상한 · 엣지 시각은 수신 시각으로 자른다 ·
  그 엣지가 맡은 대상만 받는다. 동기화는 **개별 토큰만**(공유 토큰 403). 응답 `validUntil`(30초) 안에 다시 못 받으면 엣지가 수집기를 닫는다(보류에 시한).
- **DB(`focusmon.db`)는 1분 묶음**(`codec.js` — 열 단위 varint + deflateRaw) · 쓰기는 기록기 대기열을 트랜잭션으로 · 정리는 `minute` 인덱스 rowid 조각(`PRUNE_CHUNK`) ·
  용량 상한 · 디스크 여유 부족이면 기록만 멈춘다(수집 · 화면은 계속). 종료 때 남은 묶음을 쓴다. 상태 파일 · 등록부는 원자 쓰기 + 손상 보존.
- **차트 칸은 표본 간격의 1.5배 이상**(`query.js bucketize` — 간격은 60초 이하 간격의 **90번째 백분위** · 60초 넘는 틈은 비운다) · **여러 서버를 한 화면에 놓는 곳은 공통 칸 수**
  (`query.commonPoints` — 가장 성긴 서버 기준 · 응답 `points` = 값 배열 길이). 까닭 원문은 `docs/rules/focusmon.md` '옮긴 원문(v3.55.0)'.
- 메뉴 이름 **‘서버 집중 모니터링’**(도구 키 `focus-mon` 그대로 · aka 에 옛 이름) · 툴팁 좌표는 `focusMonChart.js`(순수).
- 조회는 **admin + 전체 범위**(전 법인 서버의 주소 · 프로세스) · 쓰기는 전체 쓰기 범위 · 프로세스 사용자 이름은 관리자 판본(`isAdminDetailUser`)만 원문.
- ⚠ RHEL 7.8 실서버에서는 아직 수집해 보지 않았다(픽스처는 컨테이너 리눅스 6.18 원문뿐) — 실서버 원문을 받으면 픽스처로 고정(확인 도구 `docs/focusmon-rhel-check.md`).
- **v2.976 반증 · v2.978 CSV · 일괄 시험 · 다시 연결**(원문 문서) — 늦은 표본은 분마다 한 번 · `safeKey` + 프로토타입 없는 객체 · 등록부 손상이면 동기화도 503 · **인증 정지를 지우지 않는다**.
- **표의 값 단추 · 구간 평균(v2.979)** — 원문 `docs/rules/focusmon.md`. 요지: 세 단추는 상태 하나(`fm.srv.at`) · 평균은 **시간 가중**(`query.sampleWeights` — 표본 평균으로 되돌리지 말 것).
- **서버는 수집 하나에만(v2.979) · 등록 수정(v2.980) · 저장된 계속 수집의 겹침 정리(v2.980)** — 원문은 `docs/rules/focusmon.md`(v3.11.0 에 상한 때문에 옮김). 요지: 판정은 `store.planJoin` 하나 ·
  계속 수집이 잠깐 보기의 서버를 넘겨받는다 · 수정은 같은 id · `EDIT_FIELDS` 는 웹과 대조 · 접속처가 바뀌면 틱 **뒤에** 상태를 지우고 **인증 정지는 지우지 않는다** · `loadSessions` 가 겹친 서버를 먼저 시작한 수집에만.
- **프로세스 세부 정보(v2.981)** — 원문은 `docs/rules/focusmon.md`(v2.982 에 상한 때문에 옮김). 요지: PROC 줄 14칸(옛 6칸도 읽는다) · `##UNIT`(30초 · 경로의 **첫** .service/.scope) ·
  `##IO`(그 계정 · root 만 · 못 읽으면 null) · io · cgroup 읽기는 `timeout -s KILL` · pid 는 `grep -H` 파일 경로에서 · 부트 줄은 `grep -c nodelayacct` 개수만 ·
  `query.procDetail` 은 pid + 시작 tick · 상위 30 밖 · 못 읽음은 null(0 아님) · 서버 전체 네트워크는 참고 · 라우트 admin + 전체 범위 · 사용자 이름은 관리자 판본만.
- **서버 그룹(v2.982)** — 원문 `docs/rules/focusmon.md`. 요지: 서버마다 하나 · `GROUP_RE`(웹과 대조) · 대소문자 무시 · 상한 50 · 쓰기는 수집 시작 문 + 503 + 감사 · **CSV 그룹 열이 없으면 그대로**.
- **수집 부하(v2.983)** — 원문 `docs/rules/focusmon.md`. 요지: 원격은 상수 12개 `SCRIPT_TABLE` · 코어 `load.js` · 못 읽음 null · 엣지 `cleanLoad` · 보는 화면 심박은 잠깐 보기 서버만.
- **카드 아래 줄 고르기(v2.992)** — 원문은 `docs/rules/focusmon.md`. 요지: `rates.summaryOf` 의 **이미 저장된 열에서**(새 열 없음 · 못 읽음 null) · 웹 `CARD_LINE_ITEMS`(최대 4 · `fm.ov.line`) ·
  회귀 `focusMonCard2992` · web `focusMonCard`.
- **더할 지표(v3.12.0 ⑬)** — 원문은 `docs/rules/focusmon.md`(v3.13.0 에 상한 때문에 줄임). 요지: 원격은 상수 · 새 구획은 기본 묶음 · df 는 `-l` + `timeout -s KILL` · 카운터 감소 null ·
  파일시스템 · D 는 마지막 값을 표본마다(age) · 묶음 메타 fs 는 `codec.mergeMeta` · 엣지 `cleanSample` 화이트리스트 · 가득 찰 때까지는 계속 수집만(추정). 회귀 `focusMonMetrics3120`.
- **긴 구간 · 사건 · 가장 변했나(v3.13.0 ⑭)** — 상세 `docs/rules/focusmon.md` · 회귀 `focusMonHistory3130` · web `focusMonHistory`. 요약 코어 `summary.js` 하나(못 읽음은 표본 수에 없음) ·
  `fm_sum60` 은 **끝난 시간만** · 백필 대상별(표지 금지) · 열린 분 제외 · 빈 칸 null · 데모 요약은 본 한 번. 사건: 안정 상태가 바뀐 순간만 · 재부팅은 가동 시간이 **줄었을 때만**(공백 판정 금지) ·
  데모 계정에 이름 · 직접 글 없음 · 가장 변했나는 두 구간 **같은 출처** · 링크는 해시 끝 ‘@’ 칸(물음표 금지).
- **앱 단위 묶음(v3.15.0 ⑮)** — 상세 `docs/rules/focusmon.md` · 회귀 `focusMonApps3140`. 원격 명령 추가 없음 · 코어 `rates.appGroups` · 열쇠 `appServiceKey`/`appNameOf` 하나(펼침도) ·
  서비스 지도가 없으면 서비스 기준 null · 지도 뒤 시작한 프로세스에 옛 서비스 금지 · 못 읽은 디스크 null · DB 는 분마다 마지막 표본만 · 엣지 `cleanApps` · 계정 이름은 관리자 판본만.
- **알림 · OOM · 자동 조절(v3.16.0 ⑯)** — 상세 `docs/rules/focusmon.md` · 회귀 `focusMonAlerts3160` · `…Fix3160`. 코어 `alerts.judge`(지속 내내 · 덮어야 · 못 읽으면 **보류** · 조용함은 보류 아님) ·
  중앙만 판정 · 계속 수집만 · 정비 창은 `maintMatch`(DataCenter → vCenter) · 목 모드 발송 금지 · 규칙 503 + 감사 · `dmesg -x` **원문 없이** · boot_id 열쇠 · 엣지 `cleanKm` 50초 · `tune.decide`(설정이 하한).
- **29 · 30회차 남긴 것(v3.58.0 · 표지 v3.57.0 · 회귀 `focusMonBundleB3570` · 상세 `focusmon.md`)**: 상태 사건은 대상 · **종류마다** 10분 창에 6건 + 줄임 안내 · 대기열 자르기는 `cutWriteQ` 하나 ·
  고아 수집 정의는 10분마다(등록부를 읽었을 때만) · **기계가 바뀜 = 주소 또는 담당 노드** → 메모리 묶음은 **버리지 않고** 경계 `resetAtOf`(묶음 기억과 따로 · 재시작 때 DB 사건으로 되살림) —
  지금 값 · OS · 재부팅 · 커널 메시지 · 알림 · **화면의 지금 값 · 표 · 프로세스 · 추정(`query.sinceReset`)** 은 그 뒤만(묶음을 버리면 열린 분이 사라지고 늦은 표본이 쓴 분을 덮는다) ·
  엣지 값은 기계 열쇠 `ep`(옛 엣지는 표본 호스트 이름 · 동기화 수 울타리 — 시간으로 풀지 말 것) · **메모리에 없던 분의 묶음은 DB 와 합쳐 쓴다**(`merge` — 덮지 말 것 · 트랜잭션 밖에서 양보).
- **묶음 C(v3.83.0 · 표지 3590 · 상세 `focusmon.md`)**: 제거 · 되돌리기는 설치 · 준비와 **같은 문** · 포탈이 놓은 그대로인 것 · 표지(GECOS) 계정만 ·
  제거 대상은 `uninstallTargetOf` 하나 · **그룹 쓰기 권한은 막기만 · 같은 기계 = 등록부 주소 + 노드**(`groupWriteIssue` · `aliasIndex` 문당 1회 ·
  `gate` · 줄이는 쓰기는 소유자 등급만) — VM · 호스트 이름(`machineFor`)은 권한에 쓰지 말 것(디스크 점검 전용).
- **디스크 점검(v3.11.0)** — **sudo 예외**(고정 설치 + sudoers 한 줄 · 둘째는 `bench/CLAUDE.md`) · 상세 `docs/rules/focusmon.md` · 설계 §20 · 회귀 `focusMonAudit3110`. **되돌리면 안 되는 것**:
  ① 받은 프로그램 `audit/rhel_disk_audit.py` 는 **한 바이트도 고치지 않는다**(sha256 = 판본) — 덧붙일 일은 감싸는 실행 파일 `WRAPPER_TEXT` 에.
  ② 원격 명령은 **검사를 지난 설치 디렉터리의 함수**(`readyCommandFor` 일반 계정 · `sudo -n -l` 허용 여부만 · `runCommandFor` sudoers 와 같은 인자 없는 한 줄) — 기본 경로는 예전 상수와 **바이트까지 같다**(시험 고정).
     root 로 돌 코드는 **자동 설치(v3.17.0) · 접속 준비(v3.18.0) 때 한 번씩만** — 그 기능을 직접 켠 키 · 포탈이 만든 파일(값은 파일 안) · 명령 값은 수집 계정 이름 · 난수 파일 이름뿐. 그 밖에 셸을 sudo 로 열지 않는다.
  ③ 실행 전 판정은 `parse.readyState` 하나 — 두 파일 sha256 · root 소유 · 그룹/남 쓰기 금지 · setuid 금지 · 경로 폴더 · sudo 규칙. 아니면 실행하지 않는다. 엣지 작업은 중앙이 아는 판본(`expect`)으로 맞춘다.
  ④ 결과는 **원문**으로 받아 중앙이 다시 해석(`service.analyzeRun` — 엣지 해석값을 믿지 않는다 · `cleanEdgeResult` 상한 · 그 엣지가 맡은 대상의 그 엣지 작업만 · 모르는 결과도 ack).
  ⑤ 인증 거부는 정지(자동 재시도 금지) · ⑥ 숫자는 **줄 수** · 끝까지 돌지 않은 회차는 합계에 넣지 않는다 · ⑦ 한도는 `service.LIMITS`(노드당 동시 1 · 10분 간격 · 'lost' · 보관) ·
  조회 admin + 전체 범위 · 실행 + 쓰기 전체 범위 · 데모 차단 · 감사 · ⑧ 표지는 실행마다 난수 · 보고서 모양 · 출력 예산 · 접속처가 바뀌면 지우고 `ep` 로 거름(원문 문서).
  ⑨ **자동 설치 · 설치 디렉터리(v3.17.0 · 회귀 `focusMonInstall3170`)**: 판정 `bundle.dirIssue` 하나 · 설치 계정은 **맡은 노드**의 SSH 공용 접속(직접 켠 키만) · 비밀번호 없는 sudo ·
     디렉터리 검사(위쪽 · 심링크 · 네트워크 FS · noexec) · **caps 'install' 을 실은 엣지에만** · 'ok' 는 중앙이 재판정 · 같은 서버 다른 계정은 거부 · 문 = 관리자 · 소유자 등급 · 데모 차단 · OTP.
  ⑩ **접속 자동 준비(v3.18.0 · 회귀 `focusMonPrep3180`)**: `focus-mon-prep` 을 직접 켠 키만 · `sshd -T` **읽기만** · 공개키는 **그 계정 권한으로**(runuser) · 있는 계정은 안 바꿈 · caps 'prep' + credPrep.
  ⑪ **v3.54.0 보강(회귀 `focusMonBundleA3540`)**: 엣지 root 작업은 맡은 서버 목록과 같은 접속처일 때만(`jobTargetKnown`) · 공통 계정은 **엣지가 아는 서버에만**(`installCredFor` 의 `local` — 엣지에서 빠지면 닫힘 'not-local') ·
     같은 서버 = `sameMachine.machineIndex`(주소 + **같은 노드의** 인벤토리 VM · 호스트 이름 — 새 근거를 노드 밖으로 넓히지 말 것) · 설치 · 준비 'lost' 는 lastInstall · lastPrep 에(lastError 아님) ·
     sudo 판정은 **sudo 에게 명령으로** 묻고 모르면 넣지 않음(acct-sudo-unknown — 글자 검사로 되돌리지 말 것) · root 파일은 `selfTimeoutLines`(원격 시한 + KILL < exec 시한 — 시험 고정 ·
     **$0 이 포탈이 올린 그 파일의 절대 경로일 때만** 다시 돈다 — `sh -s` 로 현재 폴더의 'sh' 를 root 로 돌린 반증 F1) · 인벤토리를 못 읽은 엣지는 'local-unknown'(단정 금지).
  ⑨ ~ ⑪ 상세 · 반증 기록 `docs/rules/focusmon.md`.

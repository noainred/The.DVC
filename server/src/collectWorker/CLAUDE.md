# 수집 작업자(`server/src/collectWorker/`) 불변조건

> 설계 `docs/design/multi-process/`(2026-12-16 — 원칙 컨펌 '작업자 = 이 포탈의 폴러를 프로세스 밖으로' · 공통 결정 6개 '그대로 진행해').
> 회귀 `server/test/collectWorker{Supervisor,Vcenter,Readonly,Tls}.test.js`(실제 작업자 프로세스를 띄워 본다). 되돌리지 말 것.

- **작업자는 수집만 한다**(접속 · 응답 해석). 적재(이력 · 판정 · 알림 · 캐시)는 결과를 받은 **포탈이 지금 폴러가 쓰는 것과 같은 함수로** 한다 —
  작업자를 '작은 엣지' 로 만들지 말 것(v3.91 로컬 수집 방식 — 받은 것이 다른 자리 · 다른 키에 쌓이고 엣지에서는 중계가 없다. 설계 §2-5 · §10).
- **작업자는 디스크에 쓰지 않고 포트를 열지 않는다.** 통로는 부모 · 자식 IPC 하나(`fork` · 직렬화 'advanced'). 설정 · 자격증명 · 인증 멈춤 목록은 일의 인자로 받는다.
- **작업자에 비밀을 물려주지 않는다**(`supervisor.js childEnv`): 환경에서 비밀 꼴 이름(`*_TOKEN` · `*_PASSWORD` · `AUTH_SECRET` · `SECRETS_KEY` · `*_KEY`)과 `NODE_OPTIONS` 를 뺀다 ·
  node 인자는 실험 기능 표지만 물려준다(`--inspect*` 금지 — 진단 포트가 열린다). 수집 설정(시한 · 동시 수 · TLS 신뢰)은 포탈과 같아야 결과가 같으므로 남긴다.
- **오류는 아는 칸만 통로를 탄다**(`protocol.js serializeError` — name · message · code · status · cause 사슬 5겹까지 …). 오류 객체에 붙은 요청 · 응답 · 자격증명 · 스택(경로)이 넘어가지 않게.
  받는 쪽이 같은 판정 함수(인증 실패 · 시한 · 중단)로 읽을 수 있게 name · code · status 는 살린다 — 새 판정이 다른 칸을 읽으면 `ERROR_FIELDS` 에 더한다.
- **작업자가 죽어도 포탈은 산다**: 맡긴 일은 `WorkerGoneError`(그 대상의 값은 '오래됨' 으로 남는다 — 부른 쪽이 0 이나 정상으로 바꾸지 말 것) · 작업자는 다시 뜬다(2초부터 두 배 · 최대 60초).
  **계속 죽으면 멈춘다**(10분 안에 5번 — `halted`): 일은 `WorkerUnavailableError` → 부른 쪽이 포탈 안 수집으로 되돌아간다(안전 복귀). `resume`(사람의 '다시 시도')으로만 풀린다 — `ensure` 로 풀지 말 것.
- **걸린 작업자를 끝낸다**: 10초마다 묻고 3번 연속 무응답에 SIGKILL. 끝날 때만 다시 띄우면 메인 스레드가 붙잡힌 작업자는 영원히 남는다.
- **'끝났다' 는 exit/close 로 확정한다**(포탈이 pid 를 쥔다) — `stop()` 은 끝난 것을 확인한 뒤에 풀린다. 같은 대상을 둘이 수집하지 않게 하는 근거이므로, 부른 쪽은 이 약속을 기다린 뒤에 직접 수집을 시작한다.
- 통로가 끊기면 작업자가 스스로 끝난다(`child.js` 'disconnect' — 고아 작업자가 수집을 계속하지 않는다). 포탈 단위 파일은 `KillMode=mixed` 라 포탈이 재시작하면 작업자도 함께 끝난다(옛 코드의 작업자가 남지 않는다).
- 감독의 타이머는 `unref` 다(포탈 종료를 붙잡지 않는다) — 시험은 그래서 스스로 루프를 살려 둔다.
- `testTasks.js` 는 시험 전용이다(`COLLECT_WORKER_TEST_TASKS=1` 일 때만 실린다 · 감독은 시험이 `testTasks: true` 를 줄 때만 그 표지를 넘긴다) — 운영 작업자에 죽음 · 걸림을 만드는 일이 실리지 않는다.
- **쓰기 금지는 두 겹이다**(회귀 `collectWorkerReadonly` — 실제 작업자에서 쓰기 13가지 · 변이 28건): ① 프로세스 수준 — Node 권한 모델(`supervisor.js permissionArgv`:
  읽기 전부 · 스레드 허용, **쓰기 · 자식 프로세스 허용 없음** → fs 쓰기는 `ERR_ACCESS_DENIED`). 있는 표지만 쓴다(모르는 표지를 주면 작업자가 뜨지 못한다).
  ② 쓰기 진입점 — `util/workerMode.js refuseWorkerWrite`(원자 쓰기 · 손상본 보존 · 임시 파일 청소 · `openSqlite` · 감사 로그 → `COLLECT_WORKER_READONLY`).
  권한 모델은 **`node:sqlite` 를 막지 않는다**(Node 22.23.5 실측)· 그래서 ②가 따로 있고, 작업자가 싣는 모듈에 `new DatabaseSync` · 진입점 밖 fs 쓰기가 없다는 것을 스윕이 고정한다
  (새 쓰기는 진입점을 거치게 하거나 스윕의 KNOWN 에 '작업자가 부르지 않는 까닭' 과 함께).
- **작업자 표지는 `child.js` 가 스스로 켠다**(`enterCollectWorker` — 수집 모듈을 싣기 전). 환경 변수 `COLLECT_WORKER=1` 로 판정하지 말 것 — 포탈의 환경에 잘못 들어가면 포탈이 쓰기를 거절해 전 기능이 멈춘다.
- **판정과 기록은 포탈 하나 — 작업자는 묻는다**(`protocol.js` ask · note · answer / 포탈 쪽 등록부 `notes.js`): 포탈의 상태가 있어야 하는 판정은 작업자가 **재료만 보내고 답을 기다린다**
  (`workerAsk`), 포탈이 남길 사실은 알린다(`workerNote`). 작업자가 포탈의 저장소를 **따로 읽어 스스로 판정하지 않는다** — 사본은 낡고(회수한 지문을 계속 받아들인다), 본 것이 화면 · 감사 로그에
  나타나지 않고, 낡은 사본이 파일을 덮는다. 답을 못 받으면(시한 10초 · 통로 끊김 · 포탈 거절 · 모양 틀린 답) **닫힌 쪽**이다(통과로 읽지 말 것).
  - 장비 인증서(`security/tlsTrust.js` '수집 작업자'): 작업자는 핸드셰이크 재료(`tlsFactsOf`)만 보내고 포탈이 `judgeTlsFacts`(포탈 안 수집과 **같은 함수** — 승인 지문 대조 · 관찰/승인 대기 기록 ·
    거부 집계 · 감사 로그)로 답한다. 답이 오기 전에는 소켓을 넘기지 않는다(요청 · 자격증명 미전송). `peerTrust.js` 는 작업자에서 열리지 않는다(읽기도 — 새 호출부가 타면 던진다).
    회귀 `collectWorkerTls`(HTTPS 가짜 vCenter — 승인하면 작업자를 다시 띄우지 않고 수집 · 회수하면 다음 연결부터 끊김 · 교체는 감사 로그 한 줄).
  - 2 · 3단계에서 SSH 로 붙는 수집을 옮길 때 **호스트키 판정도 같은 방식**으로(ssh2 `hostVerifier` 의 콜백 꼴 — `checkPeer('ssh', …)` 를 작업자에서 부르지 말 것).
  - 작업자 안의 감사 줄(`logAudit`)은 통로로 포탈에 가서 작업자 이름과 함께 남는다(직접 붙이면 두 프로세스가 같은 파일을 붙이고 줄여 줄이 섞인다).
  - 등록부는 정제한다(아는 kind 만 — `Object.hasOwn` · 아는 칸 · 글자 상한 · 지문 재정규화) · 물음 · 알림은 작업자마다 10초에 5,000건 상한(넘으면 버리고 센다 — 물음은 거절로 답한다).
- 오류의 cause 사슬은 5겹까지 통로를 탄다(`CAUSE_DEPTH`) — 받는 쪽 판정(`describeError` · `tlsPeerErrorOf`)이 사슬 안의 코드를 읽는다(fetch failed → … → TlsPeerError).
- 포탈 종료(`index.js gracefulExit`)는 `supervisor.shutdown()` 으로 작업자가 끝난 것을 확인하고 나간다.
- **v3.96.0 에서 열었다**(v3.93.1 ~ v3.95 는 잠겨 있었다 — 1단계 점검 4축의 확정분 약 45건을 고친 뒤). 비상용 끄기 `COLLECT_WORKERS_DISABLE=1`(켜기 409 `cannot-locked` · 띄우지 않음).
  **켜짐에는 판(`rev` — `settings.js ENABLE_REV`)이 있다**: 화면에서 켤 때만 적히고, 판이 낮은 켜짐(잠긴 판에서 손으로 적은 것)은 꺼진 것으로 읽는다 — 판을 올리는 순간 저절로 뜨지 않게.
- **1단계 점검에서 고친 것 — 되돌리지 말 것**(회귀 `collectWorkerStage1Fix` · `collectWorkerTls` · `collectWorkerRoute` · 웹 `collectWorkerText` · `CollectWorkers.test`):
  - 통로: 보내기는 **`sendTo`(콜백) 하나**(콜백 없는 `child.send` 가 실패하면 Node 는 'error' 이벤트를 내고 듣는 곳이 없으면 포탈이 죽는다 · 'error' 는 `on` 으로 계속 듣는다) ·
    결과는 **바이트(`packResult` · `unpackResult`)** 로 — 풀기 전에 크기를 본다(128MB · 넘긴 작업자는 끝낸다) · 복제할 수 없는 결과는 오류 결과로(작업자가 조용히 끝나지 않는다).
  - 일: 끝나면(성공 · 실패) 그 일의 신호를 끊는다(열어 둔 요청이 남아 포탈의 직접 수집과 겹쳤다) · **끝나는 중에는 결과를 보내지 않는다**('작업자 종료' 가 일의 오류로 가면 포탈이 곧바로 직접 수집한다) ·
    준비를 기다린 뒤 중단을 다시 본다.
  - 상태: **끄는 중은 '꺼짐' 이 아니다**(`whenReady` 가 '준비됨' 보다 먼저 본다 — not-ready) · 멈춤(halted)은 stop + ensure 로 풀리지 않는다(`haltedAt` — resume 만) · 요청한 끝남(`stopping`)은 죽음으로 세지 않는다 ·
    shutdown 은 상한 안에 풀린다(close 가 안 와도).
  - 작업자 장애 ≠ vCenter 장애: 배분이 오류에 유예 표지를 달고(`WORKER_FAULT_GRACE_MS` 5분 — 처음 난 때부터) store 는 그 안에서 **캐시를 건드리지 않는다**('연결 실패' 로 적지 않는다 — 알림 · 연결 불가 집계). 넘기면 실패로.
  - 적재(포탈): 결과 정제(`sanitizeWorkerData` — 객체만 · 이 vCenter 것만 · id 강제) · 파생 알람의 발생 시각은 포탈이 다시 찍는다(`restampWorkerAlarms`) · 한 번도 읽지 못한 vcinfo 종류가 포탈의 값을 지우지 않는다 ·
    한 vCenter 의 상태를 직접 읽는 화면은 `statusViewOf`(작업자 줄 포함) · 처음 넘긴 순간 포탈의 증분 세션을 닫는다.
  - 작업자 쪽: GPU 강제 표지는 **참조 수**(동시에 여러 vCenter) · 지킬 캐시 목록(known)은 점검중 · 비활성 vCenter 도(마지막 작업자) · 끝날 때 증분 세션 로그아웃(`onWorkerLeave` — 시한 안) ·
    SOAP 해석 스레드는 작업자마다 2(`SOAP_PARSE_WORKERS` 를 운영자가 정했으면 그 값) · 환경에서 `UPGRADE_EDGES`(값 안에 토큰)도 뺀다. **환경 가림은 위생이지 격리가 아니다**(같은 계정 — `/proc/<부모>/environ`).
  - 포탈 로그: 작업자의 stdout · stderr 는 **pipe** 로 받아 줄 그대로 `logbuffer.pushLog`(실시간 로그 · 로그 분석 · 엣지 로그) + 포탈 표준 출력에 그대로. Node 의 `--allow-worker` 경고 두 줄만 거른다. 줄 길이 · 창마다 줄 수 상한.
  - 물음 · 알림: `tls-judge` 는 **그 작업자가 맡은 접속처(host · port) · 하위 시스템('vcenter')** 만(`notes.js` — 범위 밖은 거절 = 닫힘 · 포트는 수 형만) · 감사 알림의 user 는 늘 system · 표지는 세부의 **앞** · 작업자마다 줄 예산 ·
    상한을 연달아(`TALK_KILL_WINDOWS`) 넘기면 그 작업자를 끝낸다 · 판정을 기다리는 동안 닫힌 소켓은 넘기지 않는다(`tlsTrust` settle).
  - 화면: '오래됨' 은 서버가 vCenter 별 주기로 줄마다 판정(`statusView LATE_FACTOR`) · 연결한 적 없는 vCenter 의 수는 null · 권한 모델이 빠진 작업자는 상태(`permission:false`)와 안내로 밝힌다 · 문구에 조사 병기 없음(서버 문구도 — 화면에 그대로 실린다).
- **남긴 것**(1단계 — 다음 점검의 첫 후보): 작업자가 다시 뜨면 구성 캐시가 비고 몇 주기에 걸쳐 다시 찬다(포탈 재시작과 같다) · 성능 카운터 카탈로그 캐시는 프로세스마다 · 일의 시한(`deadlineAt`)은 일을 받은 때부터 다시 잡는다(준비 대기만큼 늦다) ·
  작업자는 처리하지 않은 거부(unhandledRejection)에 끝난다(포탈은 계속 돈다 — 다시 뜨고 계속되면 멈춘다) · 걸린 작업자는 포탈이 SIGKILL 로 죽으면 통로 끊김을 못 봐 남는다(단위 파일 `KillMode=mixed` 가 함께 끝낸다 — systemd 밖에서는 남는다) ·
  통로가 받는 순간의 크기는 막지 못한다(결과는 바이트라 풀기 전에 버리지만, 물음 · 알림 본문은 상한 수와 '연달아 넘기면 끝냄' 뿐).

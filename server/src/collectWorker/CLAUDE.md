# 수집 작업자(`server/src/collectWorker/`) 불변조건

> 설계 `docs/design/multi-process/`(2026-12-16 — 원칙 컨펌 '작업자 = 이 포탈의 폴러를 프로세스 밖으로' · 공통 결정 6개 '그대로 진행해').
> 회귀 `server/test/collectWorker{Supervisor,Vcenter,Readonly,Tls}.test.js`(실제 작업자 프로세스를 띄워 본다). 되돌리지 말 것.

- **작업자는 수집만 한다**(접속 · 응답 해석). 적재(이력 · 판정 · 알림 · 캐시)는 결과를 받은 **포탈이 지금 폴러가 쓰는 것과 같은 함수로** 한다 —
  작업자를 '작은 엣지' 로 만들지 말 것(설계 §2-5 · §10).
- **작업자는 디스크에 쓰지 않고 포트를 열지 않는다.** 통로는 부모 · 자식 IPC 하나(`fork` · **JSON** — 'advanced' 로 되돌리지 말 것: 받는 쪽의 v8 역직렬화는 오염된 작업자의 바이트로 포탈을 죽인다 · `protocol.js` 머리말). 일의 인자는 `{ vc, known, gpuForce }` 뿐이다 — 주기 판정 · 인증 멈춤은 포탈이 한다.
- **작업자에 비밀을 물려주지 않는다**(`supervisor.js childEnv`): 환경에서 비밀 꼴 이름(`*_TOKEN` · `*_PASSWORD` · `AUTH_SECRET` · `SECRETS_KEY` · `*_KEY`)과 `NODE_OPTIONS` 를 뺀다 ·
  node 인자는 실험 기능 표지만 물려준다(`--inspect*` 금지 — 진단 포트가 열린다). 수집 설정(시한 · 동시 수 · TLS 신뢰)은 포탈과 같아야 결과가 같으므로 남긴다.
- **오류는 아는 칸만 통로를 탄다**(`protocol.js serializeError` — name · message · code · status · cause 사슬 5겹까지 …). 오류 객체에 붙은 요청 · 응답 · 자격증명 · 스택(경로)이 넘어가지 않게.
  받는 쪽이 같은 판정 함수(인증 실패 · 시한 · 중단)로 읽을 수 있게 name · code · status 는 살린다 — 새 판정이 다른 칸을 읽으면 `ERROR_FIELDS` 에 더한다.
- **작업자가 죽어도 포탈은 산다**: 맡긴 일은 `WorkerGoneError`(그 대상의 값은 '오래됨' 으로 남는다 — 부른 쪽이 0 이나 정상으로 바꾸지 말 것) · 작업자는 다시 뜬다(2초부터 두 배 · 최대 60초).
  **계속 죽으면 멈춘다**(10분 안에 5번 · **1시간 안에 6번**(긴 창) — `halted`): 일은 `WorkerUnavailableError` → 부른 쪽이 포탈 안 수집으로 되돌아간다(안전 복귀). `resume`(사람의 '다시 시도')으로만 풀린다 — `ensure` 로 풀지 말 것.
- **걸린 작업자를 끝낸다**: 10초마다 묻고 3번 연속 무응답에 SIGKILL. 끝날 때만 다시 띄우면 메인 스레드가 붙잡힌 작업자는 영원히 남는다.
- **'끝났다' 는 exit/close 로 확정한다**(포탈이 pid 를 쥔다) — `stop()` 은 끝난 것을 확인한 뒤에 풀린다(**exit 또는 close** — 출력이 밀려 멈춘 스트림은 close 가 안 온다 · 상한 `STOP_CONFIRM_MS` 를 넘기면 한 바퀴 뒤 판정해 그 프로세스를 떼어 내고 false). 같은 대상을 둘이 수집하지 않게 하는 근거이므로, 부른 쪽은 이 약속을 기다린 뒤에 직접 수집을 시작한다.
- 통로가 끊기면 작업자가 스스로 끝난다(`child.js` 'disconnect' — 고아 작업자가 수집을 계속하지 않는다).
- `testTasks.js` 는 시험 전용이다(`COLLECT_WORKER_TEST_TASKS=1` 일 때만 실린다 · 감독은 시험이 `testTasks: true` 를 줄 때만 그 표지를 넘긴다).
- **쓰기 금지는 두 겹이다**(회귀 `collectWorkerReadonly`): ① 프로세스 수준 — Node 권한 모델(`supervisor.js permissionArgv`:
  읽기 전부 · 스레드 허용, **쓰기 · 자식 프로세스 허용 없음** → fs 쓰기는 `ERR_ACCESS_DENIED`). 있는 표지만 쓴다(모르는 표지를 주면 작업자가 뜨지 못한다).
  ② 쓰기 진입점 — `util/workerMode.js refuseWorkerWrite`(원자 쓰기 · 손상본 보존 · 임시 파일 청소 · `openSqlite` · 감사 로그 → `COLLECT_WORKER_READONLY`).
  권한 모델은 **`node:sqlite` 를 막지 않는다**(Node 22.23.5 실측)· 그래서 ②가 따로 있고, 작업자가 싣는 모듈에 `new DatabaseSync` · 진입점 밖 fs 쓰기가 없다는 것을 스윕이 고정한다
  (새 쓰기는 진입점을 거치거나 스윕의 KNOWN 에 사유와 함께).
- **작업자 표지는 `child.js` 가 스스로 켠다**(`enterCollectWorker` — 수집 모듈을 싣기 전). 환경 변수 `COLLECT_WORKER=1` 로 판정하지 말 것 — 포탈의 환경에 잘못 들어가면 포탈이 쓰기를 거절한다.
- **판정과 기록은 포탈 하나 — 작업자는 묻는다**(`protocol.js` ask · note · answer / 포탈 쪽 등록부 `notes.js`): 포탈의 상태가 있어야 하는 판정은 작업자가 **재료만 보내고 답을 기다린다**
  (`workerAsk`), 포탈이 남길 사실은 알린다(`workerNote`). 작업자가 포탈의 저장소를 **따로 읽어 스스로 판정하지 않는다** — 사본은 낡는다(회수한 지문을 계속 받아들인다). 답을 못 받으면(시한 10초 · 통로 끊김 · 포탈 거절 · 모양 틀린 답) **닫힌 쪽**이다(통과로 읽지 말 것).
  - 장비 인증서(`security/tlsTrust.js` '수집 작업자'): 작업자는 핸드셰이크 재료(`tlsFactsOf`)만 보내고 포탈이 `judgeTlsFacts`(포탈 안 수집과 **같은 함수** — 승인 지문 대조 · 관찰/승인 대기 기록 ·
    거부 집계 · 감사 로그)로 답한다. 답이 오기 전에는 소켓을 넘기지 않는다(요청 · 자격증명 미전송). `peerTrust.js` 는 작업자에서 열리지 않는다(읽기도 — 새 호출부가 타면 던진다).
    회귀 `collectWorkerTls`.
  - 2 · 3단계에서 SSH 로 붙는 수집을 옮길 때 **호스트키 판정도 같은 방식**으로(ssh2 `hostVerifier` 의 콜백 꼴 — `checkPeer('ssh', …)` 를 작업자에서 부르지 말 것).
  - 작업자 안의 감사 줄(`logAudit`)은 통로로 포탈에 가서 작업자 이름과 함께 남는다.
  - 등록부는 정제한다(아는 kind 만 — `Object.hasOwn` · 아는 칸 · 글자 상한 · 지문 재정규화) · 물음 · 알림은 작업자마다 10초에 1,000건 상한(넘으면 버리고 센다 — 물음은 거절로 답한다).
- 오류의 cause 사슬은 5겹까지 통로를 탄다(`CAUSE_DEPTH`) — 받는 쪽 판정(`describeError` · `tlsPeerErrorOf`)이 사슬 안의 코드를 읽는다(fetch failed → … → TlsPeerError).
- 포탈 종료(`index.js gracefulExit`)는 `supervisor.shutdown()` 으로 작업자가 끝난 것을 확인하고 나간다.
- **v3.96.0 에서 열었다**. 비상용 끄기 `COLLECT_WORKERS_DISABLE=1`(켜기 409 `cannot-locked` · 띄우지 않음).
  **켜짐에는 판(`rev` — `settings.js ENABLE_REV`)이 있다**: 화면에서 켤 때만 적히고, 판이 낮은 켜짐(잠긴 판에서 손으로 적은 것)은 꺼진 것으로 읽는다 — 판을 올리는 순간 저절로 뜨지 않게.
- **1단계 점검에서 고친 것 — 되돌리지 말 것**(회귀 `collectWorkerStage1Fix` · `collectWorkerTls` · `collectWorkerRoute` · 웹 `collectWorkerText` · `CollectWorkers.test`):
  - 통로: 보내기는 **`sendTo`(콜백) 하나**('error' 는 `on` 으로 계속 듣는다 — 듣는 곳이 없으면 포탈이 죽는다) ·
    결과는 **JSON 값 그대로** — 작업자가 보내기 전에 `checkResult`(옮길 수 없는 값 Map · Date … · 크기 128MB 는 같은 순회에서 어림 — 두 번 문자열로 만들지 않는다) · 인자도 보내기 전에 본다(`WORKER_BAD_ARGS`).
  - 일: 끝나면(성공 · 실패) 그 일의 신호를 끊는다 · **끝나는 중에는 결과를 보내지 않는다** ·
    준비를 기다린 뒤 중단을 다시 본다.
  - 상태: **끄는 중은 '꺼짐' 이 아니다**(`whenReady` 가 '준비됨' 보다 먼저 본다 — not-ready) · 멈춤(halted)은 stop + ensure 로 풀리지 않는다(`haltedAt` — resume 만) · 요청한 끝남(`stopping`)은 죽음으로 세지 않는다 ·
    shutdown 은 상한 안에 풀린다(close 가 안 와도).
  - 작업자 장애 ≠ vCenter 장애: 배분이 오류에 유예 표지를 달고(`WORKER_FAULT_GRACE_MS` 5분 — 처음 난 때부터) store 는 그 안에서 직전 값을 **'오래됨'(`staleBy:'collect-worker'`)** 으로 둔다('연결 실패' 가 아니다). 넘기면 실패로.
  - 적재(포탈): 결과 정제(`sanitizeWorkerData` — 객체만 · 이 vCenter 것만 · id 강제) · 파생 알람의 발생 시각은 포탈이 다시 찍는다(`restampWorkerAlarms`) · 한 번도 읽지 못한 vcinfo 종류가 포탈의 값을 지우지 않는다 ·
    한 vCenter 의 상태를 직접 읽는 화면은 `statusViewOf`(작업자 줄 포함) · 넘긴(돌아온) 순간 포탈의 증분 세션을 닫는다.
  - 작업자 쪽: GPU 강제 표지는 **참조 수** · 지킬 캐시 목록(known)은 점검중 · 비활성 vCenter 도(마지막 작업자) · 끝날 때 증분 세션 로그아웃(`onWorkerLeave` — 시한 안) ·
    SOAP 해석 스레드는 작업자마다 2 · 환경에서 `UPGRADE_EDGES`(값 안에 토큰)도 뺀다. **환경 가림은 위생이지 격리가 아니다**(같은 계정 — `/proc/<부모>/environ`).
  - 포탈 로그: 작업자의 stdout · stderr 는 **pipe** 로 받아 `logbuffer.pushLog` + 포탈 표준 출력에(수준은 작업자의 틀 그대로 · Node 의 `--allow-worker` 경고 두 줄만 거른다 · 줄 길이 · 창마다 줄 수 상한).
  - 물음 · 알림: `tls-judge` 는 **그 작업자가 맡은 접속처(host · port) · 하위 시스템('vcenter')** 만(`notes.js` — 범위 밖은 거절 = 닫힘 · 포트는 수 형만) · 감사 알림의 user 는 늘 system · 표지는 세부의 **앞** · 작업자마다 줄 예산 ·
    상한을 연달아(`TALK_KILL_WINDOWS`) 넘기면 그 작업자를 끝낸다 · 판정을 기다리는 동안 닫힌 소켓은 넘기지 않는다(`tlsTrust` settle).
  - 화면: '오래됨' 판정은 서버가 vCenter 별 주기로 줄마다(`statusView LATE_FACTOR`) · 연결한 적 없는 vCenter 의 수는 null · 서버 문구에도 조사 병기 없음(화면에 그대로 실린다).
- **재점검(2026-12-17 · 6축)에서 고친 것 — 되돌리지 말 것**(회귀 `collectWorkerRecheck` · `collectWorkerStage1Store` · `collectWorkerTls`):
  - 판 섞임(업그레이드 적용 ~ 재시작 사이): 디스크의 앱 판이 뜬 때와 다르면 **띄우지 않고 멈춘다**(`codeDriftOf`) · 준비 신호의 규약 판이 다르면 죽음으로 세지 않고 멈춘다. 멈춘 종류 `haltKind:'version'` 은 '다시 시도' 가 듣지 않는다 —
    화면 단추 · 서비스 점검 · 알림 문구가 '포탈 재시작' 으로 안내하고 resume 은 409(`needs-restart`). 멈춤은 포탈 재시작으로 풀린다(메모리).
  - 포탈이 끝나는 중에는 어떤 길로도 '꺼짐 · 멈춤 · 없음' 으로 답하지 않는다(not-ready — `flushWaiters` 가 바꾼다).
  - 배분: 저장은 됐고 맞추기 전이면 `applying`(on · off — `seenEnabled`) · 줄의 `worker` 는 **지금의 배정**(수집 기록 perVc 가 덮지 않는다) + `pin`(설정의 고정) · 작업자가 늘면 필요한 만큼만 **한 번** 옮긴다(`assign.js level` — 멈춘 작업자가 있으면 미룬다 `levelPending`) ·
    손으로 정한 수는 코어의 절반까지(`maxVcWorkerCount`) · 포탈이 수집에 성공한 기록은 `faultSince:null`(옛 시각으로 유예를 넘긴 것이 되지 않게) · 화면 사유는 `describeError`(직접 수집과 같은 풀이).
  - 포탈이 인증서 물음에 **답하지 못한** 실패(시한 · 통로 — `workerMode askFail:'unanswered'` → `tlsTrust` 가 `workerFault` 칸)는 작업자 장애(유예)다. 거절로 답한 것은 판정이다(표지 없음).
  - 끄기는 저장에 실패해도 메모리에서 적용한다(`settings.js unsaved` — 응답 · 조회 · 감사가 말한다 · 재시작하면 다시 켜진다). 저장 실패는 코드만 로그에.
  - 진단: stderr 꼬리(실행마다 처음부터 · 끝난 실행의 것 `exitTail` · 멈춘 때 `haltTail` — 조회 본문에는 `redactLogLine` 을 거쳐서) · 힙 부족 안내는 **끝난 그 실행의 틀 없는 치명 오류 줄**에서만 ·
    **틀 없는 출력**(Node 치명 오류 · 스택)에만 `[collect-worker] <이름> 출력:` 머리(로그 버퍼 · 표준 출력 둘 다 — 콘솔 줄은 그대로: 포탈이 직접 찍는 줄과 같아야 로그 분석이 같이 맞는다) ·
    띄움 · 준비 · 끔 로그 · 작업자 이름은 **인자** `--collect-worker=<이름>`(`process.title` 로 덮지 말 것 — `ps` 에서 node 인자가 가려진다) · 서비스 점검 · 엣지 상태 `collect.workers`(`collectWorkersHealthStatus` — `edgelog/spec.js` + `health/services.js MODS`) · 멈춤 알림 `cworker:<이름>`(상태를 못 받은 평가는 접두 보류) · 자주 다시 뜨는 작업자(1시간 3번 — 멈춤 기준 미만)와 작업자 쪽 장애로 오래된 vCenter 수도 그 상태가 말한다.
  - 포탈 출력의 역압(echo)은 공용 `waitDrain` 으로 출력마다 대기 하나(`holdUntilDrain`) · 끝난 작업자의 스트림은 푼다(resume).
  - 정제 · 상한: 결과 원소의 id · vcenterId 는 **글자일 때만** · 지문 상한은 재개 꼴(`cached.fingerprint`)도 세고 `FP_MAX_DISTINCT ≥ peerTrust TRUSTED_MAX` · NODE_OPTIONS 는 값 없는 실험 표지 · 경고 끄기만 물려준다.
- **남긴 것**(다음 점검의 첫 후보): 작업자가 다시 뜨거나 vCenter 가 다른 작업자로 옮겨지면 그 구성 캐시가 비고 몇 주기에 걸쳐 다시 찬다 — 그동안 부가 조회가 실패하면 구성 값 · 태그가 빈다('씨앗 넘기기' 미구현) ·
  SIGKILL 된 작업자의 vCenter 세션은 유휴 만료까지 남는다 · 걸린 작업자는 끝낼 때까지(10초 × 3) 수집 주기 전체를 늦춘다 · 살아서 응답은 하는데 일이 끝나지 않는 작업자는 스스로 되가져오지 않는다(vCenter 시한 실패가 이어진다 — 사람이 끈다) ·
  작업자의 CPU 프로파일 · 자원 지표 화면 없음(설정 › 수집 작업자의 CPU · 메모리뿐) · 켤 때의 메모리 판정은 작업자 1개분 · 일의 시한은 일을 받은 때부터 다시 잡는다 · 성능 카운터 카탈로그 캐시는 프로세스마다 ·
  걸린 작업자는 포탈이 SIGKILL 로 죽으면 남는다(단위 파일 `KillMode=mixed` 가 함께 끝낸다) · **통로가 받는 순간의 크기는 막지 못한다** — JSON 전환으로 '풀기 전 크기 확인' 도 없다(오염된 작업자의 150MB 한 줄에 포탈 81초 멈춤 · RSS 3.2GB 실측. 정직한 작업자는 보내기 전에 본다. 2단계 전에 자체 길이 틀 검토) ·
  화면의 동작 시험이 없다(웹 시험 환경에 DOM 이 없다 — 정적 렌더와 순수 함수만).

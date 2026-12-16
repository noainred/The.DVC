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
- **이 판에서는 잠겨 있다**(2026-12-16 사용자 결정 '집중 모니터링 먼저' — `settings.js collectWorkersUnlocked` · 회귀 `collectWorkerRoute` 마지막 시험): 설정 파일을 켜 두어도 띄우지 않고 ·
  켜기 요청은 409 `cannot-locked` · 설정 메뉴는 숨김(`Settings.jsx show: () => false`). 개발 · 시험만 `COLLECT_WORKERS_PREVIEW=1`. **아래 '여는 조건' 을 닫기 전에 풀지 말 것.**
- **여는 조건(1단계 점검 4축에서 확정한 것 — 재현 스크립트는 점검 보고에 있었다 · 요지만)**:
  - 동등성(켜면 빠지는 것): ① `routes/admin/opsSettings.js` 가 `vmcfg/cache.js statusOf(vc.id)` 를 직접 읽어 작업자 수집 vCenter 의 실제 OS 수집 상태가 null ② 작업자 콘솔 줄이 포탈 `logbuffer` 에 안 들어온다(stdio inherit —
    실시간 로그 · 로그 분석 · 엣지 로그에서 사라짐) ③ GPU 강제 수집 표지가 작업자 프로세스 전역이라 빠른 vCenter 의 `finally` 가 끈다 ④ `known` 이 수집 대상만이라 점검중 · 비활성 vCenter 의 작업자 캐시가 버려진다
    ⑤ `putLocalFromWorker` 가 종류 단위로 덮어 작업자 재기동 뒤 조회 실패 한 번에 포탈의 정상 vcinfo 가 0 ⑥ 작업자 장애(WORKER_GONE · not-ready)가 'vCenter 수집 실패' 위험 알림 후보 · unreachable 로 셈
    ⑦ `VC_WAIT_UPDATES=true` 일 때 포탈 증분 세션이 남고 작업자 종료 때 로그아웃 없음 ⑧ 파생 알람 발생 시각(`_alarmFirstSeen`)이 넘기기 · 재기동마다 초기화.
  - 동시성: ① 죽은 작업자에 `child.send` → 'error' 이벤트가 uncaughtException 으로 샌다(Node 22 는 던지지 않는다 — `once('error')` 하나뿐 · try/catch 로 안 잡힘) ② 결과가 복제 불가면 `child.js send()` 가 삼키고 `leave(0)`
    ③ '확인 중 되받기' 때 작업자 안 요청이 아직 열려 있다(REST `Promise.all`) → 일 끝낼 때 abort ④ 진행 중 stop/shutdown 의 '작업자 종료' 가 일의 오류로 와 직접 수집이 겹친다 ⑤ 판정 답을 기다리는 동안 닫힌 소켓이 undici 로 넘어간다
    ⑥ `run()` 이 준비 대기 중의 중단을 놓친다 ⑦ halted 가 stop+ensure 로 resume 없이 풀린다 ⑧ 시험 타이밍(시한 400ms · after 가 kick 의 refresh 를 안 기다림 · try/finally 없음).
  - 보안: ① `tls-judge` 물음을 작업자 담당 범위(known 주소 · subsystem)에 묶기 · host 정제 ② `audit` 알림의 user 고정 · 표지를 잘리지 않는 자리에 · 줄 예산 ③ 결과 정제(own 필터 · vcenter.id 강제) ④ `UPGRADE_EDGES` 를 env 가림에
    ⑤ 통로 본문 크기 · 상한 초과 작업자는 끝내기 ⑥ 종료 대기에 시한 ⑦ mock 전환 때 작업자 내리기. (환경 가림은 위생이지 격리가 아니다 — 같은 계정이라 `/proc/<부모>/environ` 이 읽힌다.)
  - 화면: vCenter 별 수집 주기로 '오래됨' 판정(서버 한 곳) · 한 번도 연결 못 한 vCenter 의 VM 0 → null · 조회 실패 때 상대 시각 멈춤 · 처음 띄우는 작업자를 '다시 띄우는 중' 이라 말함 · 1280px 에서 마지막 열 가림(설정 본문 폭 691px) · 단정 문구 · 조사 병기.
  - 반증 · 장애/운영 점검은 중단돼 **돌리지 않았다** — 위를 고친 뒤 고친 코드로 돌린다(사용자 결정).

# 수집 작업자 — 1단계 점검에서 고친 것 (되돌리지 말 것)

> `server/src/collectWorker/CLAUDE.md` 에서 옮겼다(2026-12-19 — 디렉터리 CLAUDE.md 15,000바이트 상한 · `server/test/claudeMdSize.test.js`).
> 내용은 그대로다. 그 폴더를 고치기 전에 이 문서도 읽을 것.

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

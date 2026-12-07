# 인프라 자산 주간 메일(`assetmail/`) 불변조건

> 사용자 요청 2026-12-07 "법인별 모든 VM/가상화 호스트/베어메탈/물리서버/IP 스캔/IP 대장의 가장 상세한 리스트를 매주 1회 지정한 사용자들에게".
> 시안 · 결정 8가지 `docs/design/infra-asset-mail/README.md` · 회귀 `server/test/assetMail.test.js`(반증 재현 → 회귀) · 웹 `web/src/views/tools/assetMailText.test.js`.

- **법인 = DataCenter**(구현 중 사용자 결정 — `datacenter/store.js`). 법인 목록은 `rules.corpsOf` 하나: DataCenter 마다 'dc:<id>'(vCenter 여럿) ·
  DataCenter 지정 없는 vCenter 는 혼자 'vc:<id>'(빠뜨리지 않는다) · 등록부에 없는 DataCenter 지정도 버리지 않는다. 담당자는 `corpId` 로 법인을 가리킨다.
  vCenter 없는 법인(장비만)은 **그 법인 담당자가 있을 때만** 보낸다(전체 법인 담당자에게 빈 압축 파일을 보내지 않는다 — 웹 `planCount` 도 같은 규칙, 시험이 대조).
- **파일 단위**: 01 VM · 02 호스트 · 07 IP 대장은 vCenter 마다(`fileKey = '<key>@<vcId>'`, 둘 이상이면 이름 뒤 `_<vCenter>`) · 나머지는 법인 기준 한 번.
  장비(스토리지 · 네트워크 · 스캔 · 물리 서버)는 **DataCenter 로 고른다**(`serverInCorp` — 명시 DataCenter → vCenter 의 법인 순, insights/analysisScope 와 같은 판정).
  07 IP 대장은 `allowed = 그 vCenter` 로 만든다(범위 계정과 같은 규칙 — 귀속 없는 스캔 행 · 다른 법인 수동 IP 가 섞이지 않는다 · 반증 F2).
- **일반 판본은 포탈 비관리자 판본과 같은 가림**: iDRAC 하드웨어 열 · '물리 서버 전체' 시트를 빼고, 주소로 된 서버 이름은 `auth/addressMask.js maskedAddressName`
  (ESXi 호스트 이름은 그대로 — `routes/insights.js insightsMatcher` 규칙) · **장비 이름이 그 장비 주소 · 주소 리터럴이면** `maskedNameLabel`(`devNamer` — 반증 2회차 N4) ·
  **호스트 · VM NIC MAC**(`inventory/nicMacMask.js` · VM 칸은 `maskMacText` — N5). 실시간 보강 실패 사유 원문(vCenter 주소)은 메일 · README 에 싣지 않는다(서버 로그만).
  판본을 타는 빌더는 `BUILDERS[k].edition`(vm · host · phys · storage · network · power) — **새 빌더가 주소 · 하드웨어 · MAC · 장비 이름을 싣으면 edition 을 켜고
  일반 판본 시험을 더할 것**(반증 F1 — 12 전력이 판본과 무관하게 공유돼 주소가 샜다). KPI · 줄 수도 판본마다(F7).
- **장비 수집 오류 원문을 싣지 않는다**(관리 주소가 든다 — `failState` 는 '수집 실패(사유는 포탈 화면)' 만 · F3). 예외 문구는 `noteText` 로 서버 경로를 가린다(F14).
- **못 읽음 ≠ 0 · vCenter 상태는 판정 하나(`vcStateOf`)**: 공용 판정 둘을 잇는다 — 값 없음(`vmtrack/diff.inventoryUnreadReason` · 첫 수집 전) = '못 읽음'(KPI 는 읽은 vCenter 만 · `partial` → 메일 '≥') ·
  값은 있으나 지금 값이 아님(`metrics/unreadVcenters.unreadVcenterReasons` — 점검 중 · 수집 실패 이월 · 엣지 보고 끊김) = 파일 상태 **'오래된 값'** + 마지막 수신 시각(N7) · 비활성 = 법인에서 뺀다(부분 합 아님).
  비교 표식(`inventoryMarks`)은 못 읽음 · 오래된 값 vCenter 의 지난 표식을 **이어 받고**, `diffMarks` 는 그 vCenter · 새로 들어온 · 빠진 vCenter 를 비교하지 않는다(F5).
  표식 · 줄 수는 **전 법인 회차에서 한 통이라도 나간 법인만** 옮기고, 줄 수는 실제로 첨부에 든 파일만(`countsOf` — N11).
- **등록부 · 설정을 못 읽었으면 '없음' 이 아니다**: 장비 시트는 `needRegistry`(그 등록부의 `registryLoadError()`)를 먼저 — 못 읽으면 시트 '못 읽음'(N3) · 08 은 스캔 설정 · 판정 입력 오류면 '못 읽음' ·
  법인(DataCenter) 등록부를 못 읽으면 회차 건너뜀(code 'registry') · 조회 · 내려받기 503 `registryUnreadable`(N2) · 설정 파일은 공용 로더(`util/jsonFileLoad.js`)로 읽고 오류 중 조회 503 `settingsUnreadable` ·
  저장 409. **저장은 화면이 연 판의 표지(`settingsRev` — rev)가 지금 판과 같을 때만**(서비스 함수도 표지 없이는 거절 — N1: 잠깐 못 읽은 동안 연 화면이 기본값 위에 저장해 담당자를 지웠다).
- **README 는 압축 묶기 뒤에**(`packCorp` — 실제 README 크기로 뺄 파일을 정하고 README 를 다시 만들며 안정될 때까지 · N11) · 압축 안 파일 이름은 겹치면 꼬리(`uniqName` — N10) · 법인 하나의 실패는 그 법인만.
- **베어메탈의 법인은 판정 하나(`bmPlace`)** — 서버 분석 행에 법인 근거(명시 DataCenter · vCenter)가 있으면 `serverInCorp`, 없으면 함대 귀속(통합 서버 인벤토리 수동 지정 · 엣지 위임 — 3회차 D2) ·
  '지정 없음' 수도 같은 판정. 비활성 vCenter 는 VM · 호스트 · IP 대장 등 vCenter 자료에서만 빠지고 그 vCenter 에 귀속된 물리 서버 · 장비 전력은 넣는다(README 가 그렇게 밝힌다 · D6).
- **'오래된 값' 은 한 표시**: vCenter 인벤토리로 만든 법인 파일(`BUILDERS[k].inv` — gpu · storage · backup · checks)도 'stale'(D5 — '일부 못 읽음' 이 아니다) · 요약 메일은 `MADE_STATES` · `BAD_STATES` 로 센다.
- **받는 사람 수는 서버 판정**(`POST /tools/asset-mail/plan` — 저장 전 화면 값 · 수만 · D10). 화면 `planCount` 는 응답 전 추정(통합 관리자는 도메인만 안다).
- **회차 잠금은 await 전에**(`_run` · `_dl` — 틱 · 지금 보내기 · 내려받기가 겹치지 않는다 · 회차 중 내려받기 409 · F10). 예약 회차는 만들기 **전에** `lastSlot` 을 쓴다(재시작 중복 방지).
  **바쁜 동안 온 예약 회차의 근거는 틱이 본 것 하나**(반증 3~5회차 — '미룬 회차' 상태(4회차 제거)와 '바쁜 구간 시각 겹침'(5회차 제거)은 회차마다 새 결함을 냈다):
  바쁜 틱(`_run` · `_dl`)이 '보낼 차례(send)' 회차를 보면 **막힌 회차**(`blocked` — 회차 · 본 시각 · 본 프로세스 기동 시각)로 진행 표지 파일에 남기고 lastSlot 은 쓰지 않는다.
  끝난 뒤 판정은 `blockedDecision` 하나(순수): 같은 프로세스 · 12시간(`LATE_BUSY_MAX_MS`) 안 = 늦게 보냄(첫 수집 대기 · 보통 send 길) · 기동 시각이 다름 = 'busy-restart' ·
  12시간 넘음 · 다음 회차가 먼저 옴 = 'busy-late' · 판정이 그 회차를 더는 안 봄(끄기 · 요일 · 시각 바꿈 — since) = 'schedule-changed'(조용히 버리지 않는다) ·
  이미 처리한 회차면 표지만 지움 · 시계가 그 회차 앞으로 가면 둔다. 상태 파일 오류 중의 바쁜 틱은 아무것도 남기지 않는다(오류 판정이 먼저 — F1).
  since 가 그 회차 뒤면 다음 회차가 와도 'schedule-changed'(6회차 R2) · 바쁜 틱은 이전 프로세스 표지를 이 프로세스로 고쳐 쓴다(G1) · 첫 수집 대기(wait-initial)로
  기다리다 넘긴 회차는 'initial'(R3) · 기록 사유 뒤에 막은 일(내려받기 · 지금 보내기 · 다른 회차 — R1) · 화면은 상태 `blocked`(회차 · 막은 일 · 상한 · `outlook`)를
  전망대로만 안내한다 — **전망은 틱과 같은 판정**(`blockedOutlook` = `blockedDecision` 에 같은 입력 · 바쁘면 '지금 끝났다면' — send 면 wait)
  wait(끝나면 보냄) · send(곧 보냄) · initial(첫 수집 대기 — 9회차 K1) · miss(놓침 · code) · clock(시계가 회차 앞).
  틱이 판정 전에 멈추는 사유(엣지 · 설정 · 상태 파일 오류)는 `tickHold` 하나 — 틱과 전망이 같이 본다(그동안 전망 없음 — K2). 상태가 판정을 따로 흉내 낸 phase(7회차)는 실제 동작과 4번 어긋났다(8회차 J1~J4 — 재설계).
  `watchingStatus`(도는 중 · wait · send · initial · miss)일 때만 공용 `usePolling` 으로 다시 읽는다(G2 · 수제 setInterval 금지 — 스윕 WEB2613-09).
  도는 동안 진행 표지(`running` · 보낸 통 수)와 막힌 회차는 **작은 별도 파일**(`asset-mail-run-state.json` — 상태 파일 0.5MB 를 메일마다 다시 쓰지 않는다 · 3회차 D8)에 쓰고,
  다음 기동이 진행 표지를 '중단(재시작)' 기록으로 바꾼다(N12 — 같은 startedAt 은 한 번). 진행 표지만으로 그 뒤 회차를 'busy-restart' 로 적지 않는다(오래 꺼져 있었으면 'down' — F3).
  상태 · 진행 표지 파일을 못 읽으면 쓰지도 보내지도 않고, 지금 보내기는 시작 전에 거절한다(D7).
  첫 수집 전에는 보내지 않는다(`firstCollectionPending` — 틱은 기다림, 수동은 skipped 'initial').
- **메일 결과는 메일 모듈의 신호로만 가른다**(사유 글자로 짐작하지 않는다): `authStopped` → 회차 정지(F4 · 수동 발송은 정지 기록을 우회 — 메일마다 로그인해 계정이 잠긴다) ·
  건너뜀 `code`(mail/service.js · mail/kinds.js — 'off' · 'no-smtp' · 'kind-off' → 'mail-off' 정지 · 'rate-limit' → `sendWithSlot` 이 기다렸다 다시 보냄 · N8).
  자리는 `waitForMailSlot`(시도 + 줄 선 자동 발송 autoQueued < 한도 − 예비분 min(10, 한도/3) — 수동은 예비분 없음 · 시한 75분 · 멈춘 회차는 기다리지 않는다).
- **첨부 이름은 ASCII**(`zipNameOf` — util/smtp.js 첨부 화이트리스트) · 조각마다 00 README · 한 파일이 상한보다 크면 빼고 본문 · 기록에 밝힌다. 기록 · 상태에는 **주소를 싣지 않는다**(개수만).
- **설정 파일 로드**: 손상(형식 오류)만 손상본으로 옮기고 굳힌다 · 읽기 오류(EACCES · EIO)는 옮기지 않고 다음 조회에 다시 읽는다 — 그동안 저장 409 · 발송 skipped(F12).
- **담당자 CSV** 읽기는 `unguardCell` 로 수식 가드를 되돌린다(F8) · 내려받기는 감사 로그 · 데모 계정 차단(`auth/demoGuest.js READ_DENY`).
- **라우트**: 전부 관리자 + 전체 범위(`fullScopeOnly`) · 쓰기(PUT · send · stop)는 설정 소유자 · 내려받기 · 담당자 CSV 는 CSV 권한(`data.csv`) · 내려받기는 `acquireExport`(무거운 내보내기 동시 1건).
- **성능**: 스캔 목록은 회차에 한 번 · 양보판(`scanResultListAsync` + `createYielder`) · 대역 분류는 정렬 + 이분 탐색 · 나누기 · 행 조립도 양보(`scanSheetsOf` async — F6 · N13 · `Math.max(...배열)` 금지) ·
  표 엑셀은 워커(`tableXlsxWorker.js`)에 **줄 조각 메시지**로 보낸다(`specMessages` — postMessage 복제는 메인 스레드 동기 · N13) · 01 VM 은 이 회차의 스냅샷(`sel.snap`)을 보고, 멈추면 공유 보강을 기다리지 않는다.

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
  (ESXi 호스트 이름은 그대로 — `routes/insights.js insightsMatcher` 규칙). 판본을 타는 빌더는 `BUILDERS[k].edition`(host · phys · power) — **새 빌더가 주소 · 하드웨어를 싣으면
  edition 을 켜고 일반 판본 시험을 더할 것**(반증 F1 — 12 전력이 판본과 무관하게 공유돼 주소가 샜다). KPI · 줄 수도 판본마다(F7).
- **장비 수집 오류 원문을 싣지 않는다**(관리 주소가 든다 — `failState` 는 '수집 실패(사유는 포탈 화면)' 만 · F3). 예외 문구는 `noteText` 로 서버 경로를 가린다(F14).
- **못 읽음 ≠ 0**: 못 읽은 vCenter(`vmtrack/diff.inventoryUnreadReason` · 첫 수집 전 initial)의 파일은 '못 읽음', KPI 는 읽은 vCenter 만 세고 `partial`(메일 '≥').
  비교 표식(`inventoryMarks`)은 못 읽은 vCenter 의 지난 표식을 **이어 받고**, `diffMarks` 는 못 읽은 · 새로 들어온 · 빠진 vCenter 를 비교하지 않는다(F5 — 다음 주 '전부 새 VM').
  표식 · 줄 수는 **전 법인 회차에서 한 통이라도 나간 법인만** 옮긴다(한 법인 수동 발송 · 못 보낸 회차가 '지난 발송' 이 되지 않게).
- **회차 잠금은 await 전에**(`_run` · `_dl` — 틱 · 지금 보내기 · 내려받기가 겹치지 않는다 · 회차 중 내려받기 409 · F10). 예약 회차는 만들기 **전에** `lastSlot` 을 쓴다(재시작 중복 방지).
  첫 수집 전에는 보내지 않는다(`firstCollectionPending` — 틱은 기다림, 수동은 skipped 'initial').
- **SMTP 인증 거부면 회차를 멈춘다** — 판정은 메일 모듈이 돌려준 `authStopped` 하나(사유 글자로 짐작하지 않는다 · F4 · 수동 발송은 정지 기록을 우회하므로 메일마다 로그인해 계정이 잠긴다).
  시간당 한도는 `waitForMailSlot`(자동은 알림 예비분 min(10, 한도/3)을 남긴다 · 수동은 남기지 않는다 · 시한 75분 · 멈춘 회차는 기다리지 않는다).
- **첨부 이름은 ASCII**(`zipNameOf` — util/smtp.js 첨부 화이트리스트) · 조각마다 00 README · 한 파일이 상한보다 크면 빼고 본문 · 기록에 밝힌다. 기록 · 상태에는 **주소를 싣지 않는다**(개수만).
- **설정 파일 로드**: 손상(형식 오류)만 손상본으로 옮기고 굳힌다 · 읽기 오류(EACCES · EIO)는 옮기지 않고 다음 조회에 다시 읽는다 — 그동안 저장 409 · 발송 skipped(F12).
- **담당자 CSV** 읽기는 `unguardCell` 로 수식 가드를 되돌린다(F8) · 내려받기는 감사 로그 · 데모 계정 차단(`auth/demoGuest.js READ_DENY`).
- **라우트**: 전부 관리자 + 전체 범위(`fullScopeOnly`) · 쓰기(PUT · send · stop)는 설정 소유자 · 내려받기 · 담당자 CSV 는 CSV 권한(`data.csv`) · 내려받기는 `acquireExport`(무거운 내보내기 동시 1건).
- **성능**: 스캔 목록은 회차에 한 번 · 양보판(`scanResultListAsync` + `createYielder`) · 대역 분류는 정렬 + 이분 탐색(F6 — `Math.max(...배열)` 금지) · 표 엑셀은 워커(`tableXlsxWorker.js`).

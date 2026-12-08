# 설계: 특수 기능 › 리포트 · 점검 › 정기 점검 보고(`#/tools/periodic-report`) — 일일 · 주간 · 월간 · 분기 자동 점검 보고

작성 2026-11-07 (main v2.939.0 `7910e18` 병합 기준 · 브랜치 `claude/pensive-cori-6nqpf3`) · 상태 **구현 — v3.32(§8)** · 컨펌 2026-11-20 '진행해'(§5 기본값 + 구현 때 갱신 두 가지 — §8 1 · 2) · **백업 성공 · 실패 현황 시안 2026-11-27(§9 — 컨펌 대기)** ·
시안 캔버스: https://claude.ai/artifact/Q39QmkeATriGtawheikGha (아트보드 9장 — 2026-11-27 에 ⑧ ⑨ 를 더하고 ① ② ③ ④ ⑦ 을 고쳤다(§9). 이 폴더의 `*.dc.html` 이 같은 내용의 레퍼런스. HTML 프로토타입이지 복사 대상이 아니다.
**모든 수치 · 법인 코드(KR1 · PL1 · CN2 …) · 날짜 · 상단 버전 배지는 그림용 가상값**이고 기능 이름 · 메뉴 경로 · 도구 키 · 모듈 · 함수 이름만 실제 포탈 것이다.
색 · 글자는 `web/src/styles.css` `:root` 토큰 그대로. 축 3개의 범주 색은 feature-usage 시안에서 검증한 값(`#3b82f6 #d97706 #0891b2`)을 다시 썼고 dataviz 검증기를 어두운 패널(`#141b2d`) 위에서 통과했다(2026-11-07 실측).
판정 4종의 상태색(초록 · 주황 · 빨강 · 회색)은 포탈 토큰 그대로인데 검증기의 **범주 팔레트 검사로는 초록↔주황이 적색약 ΔE 5.7 로 실패**한다 — 그래서 시안의 모든 판정 칩은 색만으로 구분하지 않고 **기호(✓ ! × ?)와 글자를 항상 함께** 둔다(일일 헬스체크 · SAN 월간 점검 화면과 같은 규칙).
계정의 ‘Design System’ 아티팩트는 없어서 쓰지 않았다.)

규칙(2026-11-03 ‘기억해’): 설계는 Fable + Claude Design 시안 → **컨펌 뒤** Opus 구현. §2 는 이 세션(Fable)이 코드로 확인한 사실, §3~§6 은 시안 단계에서 채웠다. §7 은 구현에서 채운다.

## 1. 요구(사용자 2026-11-07 19:15 KST)

> "지금 동작하는 모든 기능을 검토해서 일일/주간/월간/분기 단위로 인프라/서비스/설비를 점검해서 정기적 보고를 자동으로 진행하고 보고하는 서비스를 만들고 싶어, 시안 만들어서 보여줘"

진행 중 고른 것: 없음 — 자율 세션(사용자가 중간 질문에 답할 수 없는 환경)이라 30분 규칙의 ‘방식 질문’ 을 생략하고 **표준**(카탈로그 + 기존 장치 조사 → 시안)으로 진행했다. 생략 사실을 보고에 적었다.

해석: ‘점검’ 은 새 수집이 아니라 **이미 포탈이 수집 · 판정해 둔 것을 주기마다 모아 결재 가능한 보고서로 만드는 것**이다. 28개 vCenter · RTT 800ms+ 환경에서 보고서 때문에 장비에 다시 붙으면 폴러 · 엣지와 경합한다(루트 CLAUDE.md 운영 환경). 그래서 설계의 제1 원칙은 ‘새 수집 0건 · 엣지에 새 작업 0건’ 이고, 못 읽은 것은 **확인 불가**로 따로 센다(‘못 읽은 값은 0 이 아니다’).

## 2. 지금 코드에서 확인한 것(설계의 근거)

조사는 v2.914 체크아웃에서 Explore 에이전트 2개로 했고(각 57 · 91회 도구 호출), main v2.939.0 을 병합한 뒤 아래 함수 · 파일의 존재와 줄을 다시 확인했다(줄 번호는 병합 뒤 값).

| 사실 | 위치 |
|---|---|
| **일일 보고의 원형이 이미 있다** — `computeHealthReport(snap, opts)` 가 8절(vcenters · hosts · datastores · snapshots · tools · orphaned · alarms · certs)을 `{status: ok\|warn\|crit\|unknown, count, items}` 로 내고 종합은 crit > warn > unknown > ok. 확인 못 한 축은 `summary.unknown` 으로 따로 센다 | `server/src/reports/healthReport.js:14` · `:168 buildDailyReportText` |
| 그 발송 스케줄러 — 60초 틱 · ‘설정 시각을 지났고 오늘 안 보냈으면’ · `lastRunTs` 영속 · 실패 backoff 15→30→60분 · 수동 발송은 예약을 대신하지 않음 → `sendText`(Slack · Teams · 웹훅 + 메일 ‘daily’) | `reports/dailyReport.js:36·149` · `alerts.js sendText` · `routes/admin/opsSettings.js /admin/report/daily` |
| 메일 종류 13 · 새 종류는 `KINDS` 에 추가 + `sendPortalMail({kind, subject, html, text, to, attachments})` · 종류별 수신자 `resolveRecipients` · 시간당 상한 · 첨부 상한 5개 · **5MB**(`ATTACH_MAX_BYTES`) | `mail/kinds.js:17` · `mail/service.js:79` · `util/smtp.js:157` |
| 일 · 주 · 월 정시 판정 코어 — `SCHEDULE_KINDS = once·daily·weekly·monthly`(**quarterly 없음** → 추가) · 유예 30분 · 그 달에 없는 날은 말일 · `nextOccurrence` | `xferspeed/schedule.js:22·66·115` |
| ‘회차’ 판정 — `planDigestTick → send/missed/rebase/none` · **놓친 회차는 몰아 보내지 않음** · `since` 는 서버가 정해 소급 발송 없음 · 받는 사람 = 통합 관리자(메일 기본 받는 사람) ∪ 추가 주소. 아이실론 종합 · 스토리지 사용량 · 게스트 파티션이 같은 코드 | `isidu/digestRules.js:179·202` · `storage/usageMailRules.js` |
| 주 · 월 보고 선례 — 스토리지 사용량 보고(일 · 주 · 월 · ISO 주 · 기준 요일 · 그 날 수집이 없으면 직전 6일 안 최신) + XLSX 첨부(exceljs 워커) | `storage/usageReport.js` · `usageXlsx.js` · `util/xlsxWorkerRun.js` |
| SAN 월간 점검은 **순수 판정만** 있고 스케줄러가 없다 — `checkDevice`/`summarizeAll`(ok · warn · bad · unknown · `uncheckedCount`) · 기록은 라우트를 부를 때만(`healthHistory.recordRun`, 장비당 24회) · 스냅샷 나이로는 판정하지 않음 | `sanswitch/healthCheck.js:183·694` · `routes/api/sanSwitch.js` |
| **PDF 는 서버에 없다** — 웹 `jspdf`+`html2canvas` 동적 import(`saveElementAsPdf` · `saveDocAsPdf`). 메일에 PDF 를 첨부하려면 서버 생성 엔진이 새로 필요하다(의존성 · 오프라인 패키지 · 한글 폰트) | `web/src/views/tools/reportExport.js:111·333` · `web/package.json:25` |
| 게시판 — 서버 내부에서 `createNotice(body, user)` · `createPost` 를 바로 부를 수 있다 · **첨부 없음** · 본문 5천/1만 자. 이슈 자동 등록 선례(시스템 계정 · origin 중복 방지 · 하루 상한) | `bulletin/store.js:581·666` · `issues/autoCreate.js` · `attach/store.js`(kind 는 wiki · issue 만) |
| 알림 채널 — `sendText(text, title, kind)` 가 Slack · Teams · 웹훅 + 메일(`email.enabled`) 을 한 번에 | `alerts.js` · 설정 `alerts.json` · `PUT /admin/alerts` 는 fleetOnly |
| vCenter 인벤토리는 **메모리 스냅샷**(+ 위임분 `central-inventory.json`) · 실패 시 마지막 정상값 6시간 유지 · site push 끊김 5분 → stale · pending · maintenance 구분 있음 | `store.js`(LASTGOOD_HOLD_MS · SITE_STALE_MS · `siteInventoryStale`) · `central/inventory.js` |
| **vCenter 이벤트 DB 에는 직접 수집 vCenter 만** 쌓인다(365일). 엣지 법인 이벤트는 엣지에 있고 중앙은 연합 조회로 WAN 을 왕복한다 → 변경 이력 · 생성/삭제 · 로그인 실패 · 미보호 VM 은 그 법인을 `notCollected` 로 분리한다 | `logs/db.js` · `logs/coverage.js` · `routes/api/checksLogs.js /vclogs/federate` |
| 저장된 이력(보관) — vmtrack 1095일(00 · 12시) · metrics `samples_hourly` 1830일 · capacity 72h/400일 · storage `capacity_daily` 5년 · bmstor 1825일 · SAN `pp_1h` 730일 · 전력 `power_hourly` 90일 · roomtemp 1830일 · part_event 730일 · bmusage `usage_daily` 5년 · pdu 400일 · cvp `port_daily`/`fault_event` 730일 · link 90일/5년 · xfer 180일/5년 · dns 365일 · horizon 400일 · curuser 180일 · isidu 400일 · dirusage 365일 · veeam `license_daily` 400일 | 각 모듈 `db.js` |
| 이력이 **없는** 것(회차 시점 값만 가능) — svcmon 결과(메모리 · CSV 회전 로그) · 경보 recent(메모리 100건) · 인증서 캐시(메모리) · relaycheck(메모리) · hostcfg/vmcfg/contention 캐시(메모리) · **백업 결과 일 롤업 없음**(veeam-latest.json · bareos-jobs.json) | `svcmon/poller.js` · `security/certMonitor.js` · `relaycheck/poller.js` · `veeam/store.js` |
| 도메인별 판정 코어(그대로 쓴다): `hostcfg/analyze` · `vmhygiene/analyze` · `clustercfg/analyze`+`n1` · `dscfg/analyze` · `contention/analyze` · `storage/growth growthMatrix`+`usageInsights`(80/90 · 8주) · `cvp/overview deviceHealth` · `linkcheck/phases judge` · `veeam/backupStatus backupVerdict`(RPO 1/3/7) · `bareos/health judgeCorp` · `vmclone/rpo` · `reports/unprotected` · `svcmon/status testState` · `health/services getServiceCheck` · `portalcheck/tokenScan rowStateOf` · `partfault/transition` · `idrac/roomTemp inletStatus`(ASHRAE) · `pdu/thresholds evaluateSnapshot` · `bmusage/alertRules` · `gpu/activity` · `isidu/digestRules statusOfRow` · `security/certMonitor certExpiryStatus`(30/90) · `license-expiry` · `security/loginFails` · `reports/compliance` · `reports/zombies` · `corelicense/analyze` | 각 모듈 |
| stale 구분 필드가 거의 전 도메인에 있다(`stale`·`staleMs`·`notReadVcenters`·`notCollected`·`unreadVcenters`·`vcenterLicensesUnread`·`veeamStale`·`directorState`) — 보고서는 이것을 ‘확인 불가’ 로 옮긴다 | 각 조회 라우트 응답 |
| 권한 · 범위 — `fullScopeOnlyWith`(= fleetOnly) · `requireSettingsOwner`(소유자 ∧ 전체 범위) · `scopedVcenterIds` · `scopeSlice`/`scopeKey`(memoJson `extraKey` 필수) · `isAdminDetailUser` · 법인↔vCenter 는 `datacenterOfVcenter` · 이름 `corpNameOf` | `routes/admin/shared.js:19·64` · `auth/scope.js:16` · `routes/api/shared.js:91` · `auth/demoGuest.js:130` · `datacenter/store.js:94` · `isidu/corpName.js` |
| 엣지 — 새 종류 push 선례(`agent/*Push.js` → `routes/central.js post('/<kind>', requireCentral())` → `central/*Edge.js` 정제 화이트리스트) · 중앙→엣지 작업 표(`bareos/ops.js` + `edgeOps` 큐)는 **이 서비스가 쓰지 않는다**(1단계는 중앙이 이미 받은 것만 읽는다) | `central/isiduEdge.js` · `central/partFaultEdge.js` · `bareos/service.js onDirector` |
| 성능 유틸 — `createYielder`(시간 기준 양보) · `acquireExport`(서버 전체 동시 1건 · 겹치면 409) · `dayKey`/`portalParts`(KST) · `longTimer`/`adaptiveTimer` | `util/timeSlice.js:16` · `util/exportBusy.js:30` · `util/dayKey.js` |
| 설정 묶음 9개 — ‘알림 · 연동’(`notify`) = alerts · mail · ai-search · tool-categories → 새 하위 `periodic-report` 를 `mail` 다음에. `docs/SETTINGS.md` 는 51(About)이 마지막 번호 → **52** | `web/src/views/Settings.jsx:145 GROUPS` · `docs/SETTINGS.md:503` |
| 도구 122개 · 카탈로그 PRESET ‘리포트 · 점검’ 에 `daily-health` · `insights` · `backup-*` 가 있다 → `periodic-report` 를 여기에 · `auth/toolAccess.js` 매핑 · 테스트가 PRESET 전부 덮는지 대조 | `web/src/views/specialToolsList.js` · `server/src/toolcats/catalog.js:33` |

## 3. 화면(IA) — 아트보드 7장

| # | 파일 | 내용 |
|---|---|---|
| ① | `Main.dc.html` | **보관함**(1440) — 특수 기능 › 리포트 · 점검 › 정기 점검 보고 · 탭 [보관함 97 \| 점검 항목 54 \| 일정 · 전달] · ‘새로 수집하지 않습니다’ 띠 → 다음 회차 카드 4(주기 · 다음 시각 · 마지막 결과) → KPI 6(최근 회차 종합 · 정상 · 주의 · 이상 · 확인 불가 · 법인 보고 27/28) → 필터(주기 세그먼트 · 법인 · 기간 · 판정 · 검색) → STable(생성 · 회차 ID · 주기 · 기간 · 종합 · 4종 수 · 법인 · 데이터 기준 · 전달 결과 · 열기/XLSX) · 전달 실패 행 · 아래 3칸(누가 보나 · 판정 4종 · 열기 · 내보내기) |
| ② | `Catalog.dc.html` | **점검 항목 · 주기 배치**(1440) — 54항목을 인프라 25 · 서비스 17 · 설비 12 로 묶은 표(항목 · 원천 도구 · 모듈 · 판정 기준(기존 함수 그대로) · 일/주/월/분기 · 원천 상태(중앙 직접 · 엣지 push · 꺼짐 opt-in · 직접 수집만) · 켜기) · 집계 칩(일일 22 · 주간 42 · 월간 47 · 분기 18) · 범례 |
| ③ | `Schedule.dc.html` | **일정 · 전달**(1440) — 왼쪽 주기 카드 4(켜기 · 시각 · 기준 요일/날짜 · 대상 기간 · 다음/마지막 실행 · 지금 만들기(미리보기) · 지금 만들어 보내기) + 회차 규칙 띠 / 오른쪽 메일(종류 · 받는 사람 · 법인 담당자 자기 분량 · 주기 · 첨부 XLSX/PDF) · 알림 채널 · 게시판 · 이슈 · 보관 4 · 지금 상태(스케줄러 · 진행 · 재시도 · 놓침) · 기존 일일 리포트와의 관계 경고 띠 · 저장(fleetOnly · 감사) |
| ④ | `Report.dc.html` | **보고서 열람 — 월간 예시**(1440) — 머리(제목 · 종합 칩 · 기간 · 생성 · 데이터 기준 · 법인 · 항목 · 직전 회차 · 버튼 6) · 목차 칩 → 1 종합(4종 + 정보 · 직전 회차 대비 · 축 카드 3) → 2 조치 필요 6(우선 · 판정 · 법인 · 축 · 항목 · 근거 · 9월 · 바로가기) → 3 법인별 현황(28행 · 축 칸은 그 축의 최악 판정 · 확인 불가 수 · 데이터 기준 · 수집 방식 · 미보고 법인 강조) → 4~6 축별 상세(항목 · 판정 · 근거 · 대상 · 법인 분포 · 직전 · 원천 바로가기) → 7 확인하지 못한 것(사유 · 확인하려면) → 8 부록(원천별 마지막 수집 · 방식 · 보관 · 생성 기록) |
| ⑤ | `Flow.dc.html` | **동작 흐름**(고정 1440×1240 다이어그램) — 중앙 레인: ① 스케줄러(1분 틱 · 회차 판정 · lastRun · 놓침 · 재진입 가드) → ② 조립기(항목 54 리더 · 청크 + 양보 · 동시 1건) → ③ 저장(periodic.db + XLSX · 한 트랜잭션) → ④ 전달(메일 · 채널 · 게시판 · 재시도) → ⑤ 열람(범위 절단 · PDF 는 화면). 조립기는 아래 원천 5(스냅샷 · SQLite 이력 · 상태 파일 · 기존 판정 함수 · 메모리 캐시)를 **읽기만** 한다. 엣지 레인: 기존 push → 중앙 수신 + 정제 → 적재(바뀌는 것 없음) · 2단계(점선) 엣지 정기 점검 요약 push · ‘엣지가 받는 새 작업: 없음’. 아래 규약 카드 3(성능 · 범위 · 저장) |
| ⑥ | `States.dc.html` | **상태 8종** — ⓐ 생성 중(그 주기만 잠금 · 법인/축 진행 · 중단 없음 · 실패 회차는 다시 만들지 않음) ⓑ 엣지 미보고 법인(확인 불가 · 이유 단정 안 함 · 회복 시 자동 반영) ⓒ 전달 실패(생성과 전달 분리 · backoff · 수동 즉시) ⓓ 범위 계정(내 법인 행만 · 귀속 없는 항목 미노출 · 일정 탭 403 ErrorBox) ⓔ 원천 오래됨(회차 기준 ‘오래됨’ · 기준은 API 값) ⓕ 첫 회차(대비 ‘—’ · 0 과 섞지 않음) ⓖ 원천 기능 꺼짐(보고서가 켜지 않음 · 켜는 곳 링크) ⓗ 수동 미리보기(회차 없음 · 보관 · 전달 안 함 · ‘이대로 보관하고 보내기’) |
| ⑦ | `Narrow.dc.html` | **400px** — 보관함(햄버거 · 탭 가로 스크롤 · 버튼 2열 44px · 다음 회차 2×2 · KPI 2열 · 세그먼트 전폭 · 표는 가로 넘김) + 보고서 요약(종합 칩 · 버튼 2열 · 4종 칩 · 축 카드 1열 · 조치 필요 표 가로 넘김) |

## 4. 설계 결정(시안에 그대로 그린 것)

### 4.1 단위와 판정
- 보고 단위는 **항목**(카탈로그 54개 중 그 주기에 실린 것)이고, 항목마다 **법인(= vCenter = Bareos) × 항목** 행을 가진다. 항목 판정은 법인 행들의 최악값, 축 판정은 항목들의 최악값, 종합은 축의 최악값 — 모두 **crit > warn > unknown > ok**(`computeHealthReport` 와 같은 순서). ‘판정 없음(정보)’ 항목(VM 수량 추이 · 소비 전력 · Horizon · 폴더 Top-N · 베어메탈 스토리지 · 인벤토리 변동 · 어레이 전력 · 코어 라이선스)은 수치 · 추이만 싣고 종합 수에 넣지 않는다.
- **확인 불가(unknown)는 따로 센다** — 수집 꺼짐(opt-in) · 엣지 미보고 · 원천 오래됨 · 못 읽음(`notRead*`·`unread*`·`notCollected`) · 인증 정지. 정상으로 흡수하지 않고 종합에서 빼지도 않는다. 일부 법인만 못 읽은 항목은 확인된 범위로 판정하고 ‘확인 불가 법인 N’ 을 같이 적는다.
- 임계값 · 판정 함수는 **각 기능의 것을 그대로 호출**한다(판정 코어 하나). 보고서가 새 임계값을 들이지 않는다 — 기준 숫자는 API 값으로 받아 적고 화면 · 문서에 박지 않는다.

### 4.2 주기와 기간(포탈 시각 KST · 기본값은 컨펌 항목 ①)
| 주기 | 기본 실행 | 대상 기간 | 항목 | 회차 ID |
|---|---|---|---|---|
| 일일 | 매일 08:00 | 어제 00:00~24:00 + 지금 상태 | 22 | `D-YYYY-MM-DD` |
| 주간 | 월요일 08:30 | 지난 ISO 주(월~일) — 스토리지 사용량 보고의 주 정의 | 42 | `W-YYYY-WW` |
| 월간 | 매월 1일 09:00(없는 날은 말일) | 지난 달 | 47 | `M-YYYY-MM` |
| 분기 | 1 · 4 · 7 · 10월 1일 09:30 | 지난 분기 | 18 | `Q-YYYY-N` |
- 회차 판정은 `planDigestTick` 의 규칙(놓친 회차는 몰아 보내지 않음 · 시각 변경 소급 없음) + `xferspeed/schedule.js` 에 `quarterly`(months 1·4·7·10 + monthDay) 를 더한다. 1분 틱 · `lastRun` 영속 · 재진입 가드 · 조립은 서버 전체 **동시 1건**(`acquireExport('periodic-report')`).
- 주간 · 월간 · 분기의 ‘기간 통계’ 는 **이력 표가 있는 원천만**(vmtrack · capacity_daily · cvp · link · xfer · power · part_event · bmusage · pdu · isidu · horizon). 이력이 없는 원천(svcmon · 인증서 · relaycheck · 백업 결과)은 **회차 시점 상태**로 싣고 그 사실을 항목에 적는다. 가동률(%) · 백업 성공률 같은 기간 비율은 2단계(§6) — 대안으로 일일 회차의 `items` 를 누적해 ‘한 달 중 주의였던 날 수’ 를 보고서 DB 자체에서 계산한다(새 수집기 없이).

### 4.3 항목 카탈로그 — 54(기본 배치 · 관리자가 주기 · 켜기 변경 가능)
축별 원천 키(도구 키)와 기본 주기(D 일일 · W 주간 · M 월간 · Q 분기):
- **인프라 25** — vCenter 도달성 DWMQ · 호스트 연결 DWMQ · DS 사용률 DWMQ · 오래된 스냅샷 DWM · vCenter 알람 D · VMware Tools WM · 고아/좀비 WM · 호스트 구성 WM · VM 구성 WM · 클러스터 HA·DRS WMQ · DS 경로/vSAN WM · 경합 DW · VM 수량 추이 WMQ(정보) · 어레이 사용률/장애 DWM · 증가량/소진 WMQ · SAN 포트 오류/광량 DWM · SAN 월간 점검 M · CVP DWM · 중복 IP WM · VM DNS WM · 용량 고갈 MQ · 버전/패치 MQ · 라이선스 만료 WMQ · 인증서 만료 DWMQ · 코어 라이선스 Q(정보)
- **서비스 17** — svcmon 상태 DWM · Veeam 판정 DWM · Bareos 요약/사전 점검 DWM · 미보호 VM WM(직접 수집만) · 백업 안 된 VM DW · VM 복제 RPO DW · 통신 점검 DWM(기본 꺼짐) · 엣지 보고 신선도 DWM · 전송 속도 WMQ · HAProxy 경로 DW · 포탈 점검 WM · 포탈 내부 서비스 DW · 포탈 DB MQ · 로그인 실패 WM(직접 수집만) · 자격증명/자가 점검 MQ · Horizon WM(정보) · 포탈 서버 적정성 MQ
- **설비 12** — 파트 장애 DWM(opt-in) · 흡기/전산실 온도 DWM · 소비 전력 WMQ(정보) · PDU DWM · 베어메탈 사용률 WM(opt-in) · 베어메탈 스토리지 M(정보) · GPU WMQ · 어레이 전력 M(정보) · 아이실론 디렉터리 WM · 게스트 파티션 WM · 폴더 Top-N M(정보) · 인벤토리 변동 MQ(정보)
- 카탈로그는 서버 모듈(`periodic/catalog.js`)이 진실의 원천이고 각 항목은 **리더**(`read(ctx) → {status, count, basis, byCorp[], asOf, source, unknownReason?}`)를 가진다. 리더는 저장된 것만 읽는다(vCenter 로그인 · SSH · Director 호출 금지 — 테스트가 소스 스윕으로 고정).

### 4.4 저장
- `periodic.db`(`<dbDir>/periodic.db`, `node:sqlite` + `util/sqliteOpen.js`): `runs(id, kind, period_from, period_to, as_of, generated_at, by, overall, ok, warn, crit, unknown, info, corps, corps_reported, duration_ms, status)` · `items(run_id, key, axis, vcenter_id, corp, status, count, basis, as_of, source_ts, detail_json)` · `deliveries(run_id, channel, target, status, at, reason, attempt)` · `ts` 단독 인덱스 · 적재는 **한 트랜잭션** · prune 은 주기별 보관 일수로 스로틀 + 청크.
- XLSX 파일(법인별 시트 · 전체 요약 · 조치 필요 · 확인 불가)은 `<dataDir>/periodic/<run-id>.xlsx` — exceljs 워커(`runXlsxWorker`) · 같은 보관 기간.
- 설정 `periodic-report.json`(원자적 쓰기 · 손상 보존): `{kinds:{daily:{enabled,hour,minute,skipWeekend}, weekly:{…,weekday}, monthly:{…,monthDay}, quarterly:{…}}, catalog:{overrides:{key:{periods,enabled}}}, delivery:{mail:{enabled,extraTo,corpOwners,kinds,attachXlsx}, chat:{enabled,kinds}, board:{enabled,kinds}, issues:{enabled}}, retainDays:{…}, lastRun:{…}}`.
- 보관 기본 — 일일 90일 · 주간 365일 · 월간 1095일 · 분기 1825일(컨펌 ②). 백업(`/api/admin/backup`)에는 설정 파일만 넣는다(보고서 · XLSX 는 재생산 가능하지 않지만 자격증명이 아니고 크다 — 컨펌 때 물을 것).
- 규모(추정 — 구현 때 실측): 회차당 행 ≈ 항목 47 × 법인 28 ≈ 1,300 · 일일 365회 + 주간 52 + 월간 12 + 분기 4 → 연 약 50만 행 · 보관 적용 시 약 15만 행 · XLSX 1~3MB/회차.

### 4.5 전달
| 경로 | 무엇을 | 규칙 |
|---|---|---|
| 메일 `kind: 'periodic'`(KINDS 추가) | HTML 본문(종합 · 축 요약 · 조치 필요 · 확인 불가 수 · 열기 링크) + XLSX 첨부 | 받는 사람 = 통합 관리자(기본 받는 사람) ∪ 추가 주소 · **법인 담당자**(vCenter 담당자 주소 — 게스트 파티션 메일의 목록 재사용)는 자기 법인 분량만(범위 절단과 같은 함수) · 첨부 5MB 초과 시 링크만 · 전달 실패는 backoff 재시도(생성과 분리) |
| 알림 채널 `sendText` | 종합 · 4종 수 · 조치 필요 상위 5 · 링크(텍스트) | 일일 헬스체크 리포트와 같은 경로 · 주기별 켜기 |
| 게시판 `createNotice` | 요약 + 링크(5천 자 상한 · 첨부 없음) | 시스템 계정 `periodic-report` · 주간/월간/분기 기본 |
| 이슈 자동 등록(선택) | ‘이상’ 조치 항목 → 이슈 | `issues/autoCreate` 방식(origin 중복 방지 · 하루 상한) · 기본 꺼짐 |
| PDF | **화면에서 저장**(웹 jspdf — 다른 보고서와 같은 방식) | 서버 PDF 첨부는 2단계(컨펌 ④) |

### 4.6 API 와 문지기
| 경로 | 누가 | 비고 |
|---|---|---|
| `GET /api/tools/periodic-report/runs?kind&from&to&corp` · `/runs/:id` · `/runs/:id/export.xlsx` | 로그인 사용자(`requirePerm('tools')`) | `scopedVcenterIds` 교집합으로 `items` 절단 · 귀속 없는 항목(vcenter_id null)은 범위 계정 미노출 · `memoJson` + `extraKey: scopeKey(...)` · 못 읽으면 503(빈 목록 금지) · 응답에 `asOf` · `partial` · `unknownReasons[]` |
| `GET /api/tools/periodic-report/catalog` | 로그인 사용자 | 읽기(항목 · 주기 · 원천 상태) |
| `PUT /api/admin/periodic-report/catalog` · `GET/PUT /api/admin/periodic-report/settings` | `fullScopeOnly`(전체 범위 관리자) | 400 으로 거부(조용히 고치지 않음 — usageMailRules 규칙) · 감사 로그 `detail` |
| `POST /api/admin/periodic-report/run {kind, preview}` | `fullScopeOnly` | preview=true 면 회차 없이 10분 캐시 · 아니면 수동 회차(by=user) · 동시 1건 409 |
| `POST /api/admin/periodic-report/runs/:id/deliver {channel}` | `fullScopeOnly` | 전달만 재시도(backoff 무시) |
| 엣지(2단계) `POST /api/central/periodic-check` | `requireCentral()` + agent 바인딩 | 정제 화이트리스트(`central/periodicEdge.js`) · 수신 시각으로 자름 |

### 4.7 성능 · 범위 · 엣지 규약(루트 CLAUDE.md 운영 환경에 대한 답)
- ‘이 값을 못 읽으면?’ → 확인 불가 + 사유 + 확인 경로. ‘범위 계정이면?’ → 내 법인 행만 · 전 법인 설정 403 · 귀속 없는 항목 미노출. ‘엣지 위임이면?’ → 중앙이 이미 받은 push 만 읽고, 미보고는 확인 불가 · 엣지에 새 작업 0.
- 조립은 법인 단위 조각 + `createYielder` 양보 · 동시 1건 · 조립 중 vCenter 로그인 0회(테스트가 리더 소스를 스윕) · DB 적재 한 트랜잭션 · prune 스로틀 · 큰 응답은 `BIG_JSON` 불필요(요약만) · XLSX 는 워커.
- 상시 폴링 없음 — 보관함은 마운트 1회 + 버튼, 생성 중일 때만 그 회차 상태를 5초 폴링(그 대상만 잠금).

### 4.8 화면 규약
- 표 전부 `STable`(제목 클릭 정렬 · `minWidth` · null·‘—’ 뒤로) · 문구는 `BoldText`(백틱 금지) · uppercase 금지 · 그리드 자식 `min-width:0` · 버튼 행 `flexWrap` · 403 은 `ErrorBox` · 주기 · 보관 · 임계 숫자는 API 값.
- 판정 칩은 기호 + 글자(색만 금지) · 0 과 ‘—’ 를 섞지 않음 · 직전 회차 없으면 대비 ‘—’ · 부분 · 오래됨 · 미리보기는 띠/배지.

## 5. 컨펌 항목

| # | 결정 | 시안의 기본값 | 다른 선택 |
|---|---|---|---|
| ① | 주기별 실행 시각 · 기준 | 일일 08:00 · 주간 월 08:30 · 월간 1일 09:00 · 분기 1/4/7/10월 1일 09:30 | 다른 시각 · 주말 건너뛰기 기본 켬 |
| ② | 보관 기간 | 일일 90일 · 주간 1년 · 월간 3년 · 분기 5년 | 전부 1년 · 더 길게 |
| ③ | 기존 ‘일일 리포트’(설정 › 알림)와의 관계 | **나란히**(그대로 두고 경고 띠 — 둘 다 켜면 두 번 받음) | 흡수(기존 설정 화면이 여기로 안내 · 기존 발송 끔) |
| ④ | PDF | **화면에서 저장**(의존성 추가 없음) | 서버 PDF 엔진 신설(메일 첨부 — 의존성 · 오프라인 패키지 · 한글 폰트 번들, 규모 +1단계) |
| ⑤ | 엣지 법인의 이벤트 기반 항목(미보호 VM · 로그인 실패 · 변경 이력) | **1단계 확인 불가**로 싣고 2단계에 엣지 요약 push | 이번에 함께(엣지 워커 + 중앙 정제 + 테스트, 규모 +1단계) |
| ⑥ | 법인 담당자 메일 | 넣는다 — vCenter 담당자 주소 재사용 · 자기 법인 분량만 | 통합 관리자만 |
| ⑦ | 게시판 공지 · 이슈 자동 등록 | 공지 켜짐(주간 이상) · 이슈 꺼짐 | 둘 다 끔 · 이슈도 켬 |
| ⑧ | 메뉴 위치 | 도구 `#/tools/periodic-report`(탭 3) + 설정 › 알림 · 연동 › 정기 점검 보고(같은 일정 · 전달 화면으로) | 설정 하위만 · 상단 메뉴 승격 |
| ⑨ | 항목 54 기본 배치 | 그대로 | 줄이기(예: 정보 항목 제외) |
| ⑩ | 보고서 · XLSX 를 포탈 백업에 포함 | 설정 파일만 | 보고서 DB 까지 |

## 6. 구현 계획(컨펌 뒤 Opus — L 등급)

- 서버: `server/src/periodic/{catalog.js, readers/*.js(축별), assemble.js, schedule.js(quarterly 포함), scheduler.js, db.js, store.js, settings.js, deliver.js, xlsx.js, html.js}` · `routes/api/periodicReport.js` · `routes/admin/periodicReport.js` · `mail/kinds.js` 에 `periodic` · `toolcats/catalog.js` PRESET · `auth/toolAccess.js` · `index.js` stagger 기동 · `insights/dbLocation.js`·`portalDb.js`·`dbGuideData.js` 등록 · `docs/SETTINGS.md` 52 · 생성 문서(api-doc · config-doc) · 릴리스 노트.
- 웹: `web/src/views/tools/PeriodicReport.jsx`(보관함 · 점검 항목 · 일정 · 전달) · `PeriodicReportView.jsx`(보고서) · `periodicReportText.js`(순수 문구 · 판정 라벨) · `periodicReport.css` · `specialToolsList.js` · `Settings.jsx SUB`(`notify` 묶음) · `reportExport.js` 재사용(PDF).
- 테스트: 회차 판정(일 · 주 · 월 · 분기 · 말일 · 놓침 · 소급 없음 · 재진입) · 종합 순서(crit>warn>unknown>ok · 정보 제외) · 확인 불가가 정상에 안 섞임 · 리더가 저장된 것만 읽음(소스 스윕: `soapClient`·`ssh`·Director 호출 0) · 범위 절단(귀속 없는 항목 미노출 · 메일 담당자 분량 = 같은 함수) · fullScopeOnly 403 · 전달 실패와 생성 분리 · backoff · 첨부 5MB 초과 시 링크 · 설정 400 · prune · 카탈로그 PRESET 대조 · `settingsMenu2905` 갱신 · 웹 문구 테스트.
- 검증(표준): 관련 테스트 + Chromium 1440/400 1회(관리자 · 범위 계정 A/B) + 전량 verify + 릴리스. 예상 규모(추정): 구현 세션 4~6시간(Opus) + 검증 · 릴리스 1시간 — 실측은 구현 보고에.

## 7. 정직 기록(시안 단계)

- 조사는 v2.914 체크아웃에서 했고 main v2.939.0(187 커밋 뒤)을 병합한 뒤 §2 의 함수 · 파일 · 줄을 다시 확인했다. 그 사이 `periodic-report` 류 기능은 추가되지 않았다(grep 0건).
- 진행 메시지의 시각 중 **19:52 · 20:02 는 측정하지 않은 추정값**이었다(규칙 위반 — 실제 측정은 19:15 · 19:41 뿐). 보고에 정정으로 적었다.
- 시안은 Chromium 으로 보지 않았다(규칙상 시안 단계는 캔버스 확인만 — 구현 때 1440/400 판독). 캔버스의 표 · 칩 배치는 브라우저에서 사용자가 보는 것이 최종이다.
- 구현 기록은 §8 이다.

## 8. 구현 기록(v3.32 — Opus · 2026-11-20)

컨펌: 2026-11-20 사용자 '진행해'. 직전 답변에서 '시안 갱신이 먼저 필요하다' 고 했는데 세션이 Opus 로 돌고 있었다 — 규칙(Opus 는 시안을 만들지 않는다)에 따라 **캔버스는 다시 그리지 않았고**, 갱신해야 할 결정 두 가지(§8 1 · 2)를 이 절에 적고 기본값으로 구현했다. 구현 시점 main v3.30.4 를 병합했고, 마무리 전에 v3.30.6 을 다시 병합했다. 머지 직전 다른 작업이 v3.31.0 을 먼저 게시해 main(v3.31.0)을 병합하고 이 작업을 **v3.32.0** 으로 다시 매겼다(테스트 파일 이름도 `periodicReport3320`).

| 영역 | 파일 |
|---|---|
| 서버 | `server/src/periodic/{rules,catalog,assemble,render,db,service,providers}.js` · `periodic/readers/{common,vsphere,devices,services,facility,index}.js` · `routes/api/periodicReport.js` · `routes/api.js`(등록) · `index.js`(1분 틱 기동 — 중앙만) |
| 기존 코드에서 뽑은 것(판정 코어 하나) | `tools/capacityForecastItems.js`(용량 고갈 예측 항목 — 라우트와 리더가 같이) · `routes/api/reports.js unprotectedData`(미보호 VM) · 공급자 등록 `veeam.js`(Backup Summary) · `reports.js`(미보호 VM) · `vmDns.js`(VM DNS) · `diskbad/jobs.js corpResolverNow`(메일과 같은 법인 판정) |
| 등록 | `mail/kinds.js`(periodic-report) · `auth/toolAccess.js`(세그먼트 = 키) · `toolcats/catalog.js`(리포트·점검) · `insights/{dbLocation,portalDb,dbGuideData}.js`(periodic.db) · `docs/SETTINGS.md` 42번(뒤 번호 +1) · 생성 문서 5종 |
| 웹 | `web/src/views/tools/PeriodicReport.jsx` · `periodicReport/{Archive,ReportView,CatalogTab,ScheduleTab,ScheduleStandalone,parts}.jsx` · `periodicReportText.js` · `periodicReport.css` · `specialToolsList.js` · `SpecialTools.jsx` · `Settings.jsx`(알림·메일 묶음) |
| 테스트 | `server/test/periodicReport3320.test.js`(14) · `web/.../periodicReportText.test.js`(7) · 옮긴 계산을 따라간 스윕 3건(`audit2599e` · `audit2606g` · `bugfixes20260810`) · 등록부 · 분류표 5건(`settingsMenu2905` KEYS_ADDED · `usage/keys.js` SETTINGS_KEYS · `readErrorSweep97` ALLOW · `restoreSweep114` + `backup/stagedRestore.js` · `staleSnapshotSweep126` TABLE) |

**시안 · 컨펌 기본값과 달라진 점(정직 기록)**
1. **PDF — 서버 PDF 엔진 대신 자급형 HTML 첨부**(§5 ④ 갱신): 시안 뒤 main 에 생긴 SAN 스토리지 성능 월간 · PowerScale 주간 보고서가 같은 방식(브라우저에서 인쇄 › PDF)이다. 의존성 · 한글 폰트 번들 없이 같은 결과를 낸다.
2. **새로 생긴 분야별 정기 보고 4종은 그대로 두고 판정 요약만 항목으로**(§5 ⑨ 갱신): SAN 스토리지 성능(san-storage-perf) · PowerScale 점검(ps-inspect) · 디스크 배드 섹터(disk-bad)를 항목으로 더했고, IP 관리 정기 보고는 기존 ‘IP 관리’ 항목이 같은 모델(`gatherReportModel`)을 읽는다.
3. **항목 53개**(시안 54): 위 3개를 더하고 아래를 뺐다 — 이유를 남긴다.
   · ‘백업 안 된 VM(찾기 조건)’ — Veeam 판정 항목의 RPO(7일 · 3일)와 같은 원천이고, 조건은 관리자가 메일 알림으로만 정한다(그 메일 ‘백업 안 된 VM’ 은 그대로 나간다).
   · ‘포탈 점검(토큰 · 아키텍처)’ — 조립이 라우트 안이고 엣지 프로브 결과(메모리)에 기대어 회차 시점에 비어 있기 쉽다.
   · ‘평문 자격증명 · 자가 점검’ — 비밀 스캔은 소스 트리 전체를 훑는 무거운 작업이고, 자가 점검은 사용자 목록을 읽을 때 기본 관리자를 만드는 부작용 경로가 있다.
   · ‘스토리지 어레이 전력’ — ‘소비 전력’ 항목이 iDRAC 서버 전력만 싣는다(어레이 전력은 전체 소비 전력 도구에서).
4. **XLSX 는 보관 파일이 아니라 내려받을 때 만든다**(data.csv 권한 · 동시 1건) — 회차 문서 하나에서 만들 수 있어 파일 보관 · 정리를 두지 않았다. 메일에는 HTML 보고서를 첨부한다.
5. **공지는 회차마다 새로 올리지 않고 하나를 갱신**(7일 뒤 내림) — 공지 상한(noticeMax)을 자동 보고가 채우지 않게. 공지 글에는 **판정 · 법인 이름을 싣지 않는다** — 공지는 범위와 무관하게 모든 계정에 보여 범위 계정에 다른 법인 상태가 새기 때문이다(‘가림은 응답 경로 전부에’).
6. **법인 담당자 받는 사람은 이 기능의 설정**(vCenter 별 — PowerScale · IP 관리 정기 보고와 같은 방식) — 게스트 파티션 메일 목록을 빌리지 않았다(기능 사이 결합).
7. **알림 채널 기본 꺼짐** — 기존 일일 리포트(같은 판정 함수 · 같은 채널)와 겹쳐 아침에 두 번 받지 않게(§5 ③ ‘나란히’ 의 결과).
8. **회차 ID 는 기간 기준** — 일일 `D-<그 날>`(만든 날이 아니라 보고한 날) · 주간 `W-<ISO 연도>-<주>` · 월간 `M-<연>-<월>` · 분기 `Q-<연>-<분기>` · 수동은 끝에 `-m<포탈 시각 HHMMSS>`.
9. **첫 설치는 놓침을 줄줄이 적지 않는다** — 기록 · since 가 없으면(기본값 켜짐) 기동 시각 - 30분을 바닥으로 본다(기동 직후 유예 안 회차는 만든다).
10. **대상이 없는 항목은 ‘정상’ 이 아니라 정보(해당 없음)** — 등록된 장비 · 잡 · 링크가 0이면 판정 수에 넣지 않는다.
11. **확인 불가로 남는 것(1단계 한계)**: 미보호 VM · 로그인 실패는 이벤트를 모으지 않는 vCenter(엣지 법인)를 확인 불가로 · 베어메탈 사용률은 이 포탈이 직접 수집한 서버만(엣지 값은 엣지 파일 — 중앙이 보고서를 위해 엣지를 부르지 않는다) · 서비스 모니터 · 전송 속도는 법인 귀속이 없어 전체 항목 · 이력 표가 없는 원천(서비스 모니터 · 인증서 · HAProxy 경로)은 회차 시점 상태.
12. **판정 기준 문구**를 실제 판정에 맞췄다 — 호스트 연결 끊김은 이상(일일 헬스체크 hosts 절), vCenter 알람은 위험(critical)만, 고아 VM 은 이상.
13. **리더 시한 20초** — 던지거나 넘기면 그 항목만 확인 불가(사유 적음) · 회차는 계속.
14. **범위 계정**: 목록 수는 회차 행렬로 다시 세고(문서를 읽지 않음), 보고서 · HTML · XLSX 는 자기 법인 행만, 법인 행이 없는 항목은 숨기고, 전달 기록은 주지 않는다 · 보이는 행이 하나도 없으면 404.
15. **복원 분류**: 설정 `periodic-report.json` 은 ‘그대로’(사람이 고치는 값), 상태 `periodic-report-state.json` 은 ‘지금 것 유지’(실행 회차 — 되돌리면 마지막 회차 · 공지 id 가 옛 값으로 돌아간다).

**검증 기록(2026-11-20)**
- 전량 서버 테스트 1회차(수정 도중 코드)에서 실패 10건 — 전부 이 작업이 원인이었다: 옮긴 계산을 따라가지 않은 스윕 3건(용량 예측 1 · 미보호 VM 2) · 생성 문서 2종 낡음(3건) · 등록부 · 분류표 미등재 4건(`usage/keys.js` · `readErrorSweep97` · `restoreSweep114` · `staleSnapshotSweep126`). 고친 뒤 해당 11개 파일 143건 통과.
- 스윕이 잡은 결함 2건(테스트 통과용 등재가 아니라 코드를 고쳤다):
  · `readers/common.js vcUnreadReason` 이 ‘못 읽은 vCenter’ 판정을 따로 하나 더 두고 있었다 — 공용 `metrics/unreadVcenters.js` 를 부르게 바꿨다(첫 수집 중만 보고서 쪽에서 덧붙인다 — 공용 판정은 합계를 막지 않으려고 일부러 뺀다).
  · ‘소비 전력’(정보) 항목이 `allMeasuredPower` 에 vcSkip 을 넘기지 않아, 점검중 · 수집 실패 · 보고가 오래된 vCenter 와 끊긴 호스트의 마지막 추정 전력이 합계에 들어갔다 — store.js 와 같은 `unreadVcenterReasons + usageReadable` 을 넘기고 뺀 대수를 근거에 적는다.
- Chromium(목 서버 · 1440 / 400 · 메인이 스크린샷 직접 판독) — 페이지 오류 0 · 페이지 가로 넘침 0(400 에서 표는 감싼 틀 안 가로 스크롤). 판독에서 고친 것: 조치 필요 표 상한 30 + ‘전부 보기’ · 타일 판정 칩 늘어짐 · 법인 기준 시각(asOf) · 확인 불가 항목 근거 앞 ‘—’ · 화면에 박힌 숫자 4곳(미리보기 ‘10분’ · 첨부 ‘5MB’ · 인증서 확인 주기 · 카탈로그 ‘기본 N’ — 주기 · 상한은 API 값이 아니면 쓰지 않는다) · 라이선스 도구 이름 · 일정 이력 ‘사유’ 열 1440 넘침 · DB 크기 1MB 미만 ‘0.0 MB’ → KB.
- 전량 verify(커밋 7f3ed71e · 재번호 전): 서버 node:test 11,379건 — 통과 11,378 · 실패 0 · 건너뜀 1. 웹 eslint 오류 0(경고 37 — 새 파일 0). 웹 vitest **실패 1** — `audit2613b` WEB2613-09(화면 도구에 손으로 만든 `setInterval` 폴러 금지)에 `PeriodicReport.jsx` 의 ‘만드는 중일 때 5초 폴링’ 이 걸렸다.
  고친 것: 응답이 올 때마다 ‘아직 만드는 중이면 5초 뒤 한 번 더’ 를 `setTimeout` 으로 예약한다(요청이 겹치지 않고 · 끝나면 멈추고 · 조회 오류면 멈춘다). 상시 주기 조회가 아니라 usePolling 대상이 아니라고 판단했다 — 규약 목록(FOLLOW_UP)에 예외로 올리지 않았다.
  수정 뒤 웹 eslint · vitest(643파일 7,368건) · vite build 통과. 서버 쪽은 바뀐 것이 없어 다시 돌리지 않았다(CI 가 전량을 다시 돈다).

## 9. 백업 성공 · 실패 현황 — 시안(2026-11-27 · Fable) · 컨펌(2026-11-28) · 구현(v3.59 — §9.5)

요청(2026-11-26): “정기 점검 보고 시안 … 만들어서 보여줘 / 백업 성공/실패 현황도 같이 보여줘”. 고른 것: 전체를 HTML 시안으로 · Veeam · Bareos · VM 백업 전부.
캔버스(같은 링크)에 ⑧ `Backup.dc.html`(일일 보고서 3절) · ⑨ `BackupTrend.dc.html`(주간 변형 · 하루 치 적재 · 데이터 출처 · 컨펌)을 더했고, ① 보관함 · ④ 월간 보고서는 다시 그렸으며(v3.32.0 구현 화면 + 백업),
③ 일정 · 전달 · ② 점검 항목 · ⑦ 400px 은 백업 부분만 고쳤다. ⑤ 동작 흐름 · ⑥ 상태 8종은 그대로다. 하늘색 테두리 · 글자가 이번에 더한 부분이다.

### 9.1 지금 코드에서 확인한 것(v3.53.0 `a821fd9e` — 설계의 근거)

| 백업 | 저장된 값 | 기간 집계 |
|---|---|---|
| Veeam | VM 별 마지막 결과 · 끝난 시각 · RPO. `veeam/backupSummaryAgg.js` 가 `r24`(최근 24시간에 끝난 VM 마지막 결과 — **두 솔루션 합**) · `v7` · `b7`(7일 성공 / 실패 — 솔루션별)을 이미 센다 | 지난 날의 결과는 남지 않는다(`veeam-history.db` 에는 라이선스 · 저장소 일별 표만 있다) |
| Bareos | 원장의 `lastRun` + `finishedRuns`(`bareos/registry.js FINISHED_KEEP = 10`). `bareos/digest.js digestData` 가 법인별 24시간 VM 단위 결과를 센다(일일 요약 메일) | VM 당 끝난 실행 10회까지 |
| VM 백업(복제) | 잡마다 `history`(`vmclone/store.js HISTORY_MAX = 30`) + 위임 법인 보고(`vmclone/dispatch.js listEdgeStates`) | 30회까지 |
| 정기 점검 보고 | 백업 항목 3개는 전부 ‘지금 상태’ 판정이다 — `veeam`(실패 → 이상 · RPO 7일 넘음 → 주의) · `bareos`(**사전 점검만** — 원래 시안 ②의 ‘24시간 성공 · 실패’ 는 구현에 빠졌다) · `vm-clone`(RPO 만) | 기간 중 성공 · 실패 건수는 어디에도 없다 |

### 9.2 설계 결정(시안에 그린 것)

- **위치**: 보고서 3절(조치 필요 다음). 보관함에는 최근 일일 회차의 백업 띠와 표의 ‘백업 실패’ 열.
- **세는 단위**: VM(그날 그 VM 의 마지막 결과). 경고는 성공률에 넣고 취소는 실패에 넣는다 — Backup 현황 Summary(`R24` · `BR24`)와 같은 규칙. ‘실행 없음’ 은 판정하지 않고(RPO 가 판정) ‘확인 불가’ 는 성공에도 실패에도 넣지 않는다.
- **새 판정을 만들지 않는다**: 절은 수 · 목록 · 추이이고, 판정 칸은 서비스 축의 백업 항목 것이다(판정 코어 하나).
- **하루 치 적재(신설)**: `periodic.db` 에 날짜 · 백업 · 법인마다 한 줄(끝남 · 성공 · 경고 · 실패 · 실행 없음 · 확인 불가). 하루 한 번 위 세 원천의 저장값만 읽어 한 트랜잭션으로 쌓는다(Veeam · Director · 법인 엣지를 부르지 않는다). 주간 · 월간 · 분기는 적재분의 합 · 날짜별 추이. 적재가 없는 날은 ‘적재 전’ — 소급해 채우지 않고 합계 옆에 ‘적재 18 / 31일’ 을 적는다.
- **일일은 적재 없이도 된다**: `r24` 가 두 솔루션 합이라 솔루션별 24시간 수는 같은 순회에서 따로 세도록 넓힌다(공급자 `veeam-summary` 재사용) · VM 백업은 `history` 를 기간으로 자른다.
- **실패 목록**: 화면 30건 + ‘전부 보기’ · 메일 본문은 법인별 수만 · XLSX ‘백업 실패’ 시트에 전부. 사유는 저장된 첫 오류 줄(없으면 ‘오류 줄 없음’).
- **범위 · 전달**: 범위 계정은 자기 법인 행만. 공지에는 백업 수치를 싣지 않는다(§8-5 와 같은 이유).

### 9.3 컨펌 항목

1. 위치 — 보고서 3절. 권장: 예.
2. 세는 단위 — VM(그날 마지막 결과) · 경고는 성공 쪽 · 취소는 실패 쪽. 권장: Summary 와 같게.
3. 하루 치 적재 신설 · 보관 400일. 권장: 예(없으면 주간 · 월간 · 분기는 ‘지금 실패 상태’ 와 7일 수만 실을 수 있다).
4. Bareos · VM 백업의 실패를 항목 판정에 넣기 — 지금은 Bareos 는 사전 점검, VM 백업은 RPO 만 판정한다.
5. 이상 기준 — 지금은 Veeam 실패 VM 이 하나라도 있으면 이상이라 28법인 환경은 거의 매일 이상이 된다(시안 ① 의 일일 회차가 전부 ‘이상’ 인 이유). 안: 연속 2회 이상 실패 또는 RPO 7일 넘음만 이상, 한 번 실패는 주의.
6. 실패 목록 상한 — 위 9.2 그대로.

### 9.4 정직 기록

- **수치 · 법인 · VM 이름 · 실패 사유는 전부 그림용 가상값**이다. 합계는 맞춰 놓았다(일일 4,833 = 4,759 + 62 + 12 · 주간 실패 60 = 날짜 합 = 법인 합 · 월간 실패 412 = 날짜 합 = 종류 합).
- 11-07 캔버스의 틀 높이가 내용보다 짧아 아래가 잘려 있었다(점검 항목 2,240 ↔ 실측 3,405 · 월간 보고서 2,760 ↔ 3,732). 이번에 아트보드를 일반 HTML 로 풀어 Chromium 으로 높이 · 가로 넘침을 재고(1440 · 400 — 페이지 가로 넘침 0) 틀을 실측에 맞췄다. 캔버스 자체(Design 런타임)에서 렌더한 것은 아니다.
- ② 점검 항목은 11-07 배치(54줄) 그대로에 백업 한 줄만 더했다 — 구현(53개 · §8-3)과 다른 줄이 남아 있다. ⑦ 400px 의 보관함 표도 11-07 표본 그대로다(회차 ID 가 구현 규칙과 다르다).
- 날짜 오류를 고쳤다: 11-07 표본의 주간 회차가 ‘11-03 (월)’ 로 돼 있었는데 2026-11-03 은 화요일이다 — 다시 그린 장은 11-02 (월) · W-2026-44(10-26 ~ 11-01)로 맞췄고, 일일 회차 ID 도 구현 규칙(보고한 날 — `D-2026-11-06`)으로 바꿨다.

### 9.5 구현 기록(v3.59 · Opus · 2026-11-28)

컨펌(2026-11-28 사용자 답): ① 3절 · ② VM 단위 · 경고는 성공 쪽 · 취소는 실패 쪽 · ③ 하루 치 적재 신설 · 보관 400일 · ④ **넣기**(Bareos · VM 백업 실패를 항목 판정에) ·
⑤ **연속 실패만 이상**(연속 2회 이상 실패 · 마지막 성공 7일 넘음 = 이상, 한 번 실패 · 3일 넘음 = 주의) · ⑥ 화면 30건 + 전부 보기 · 메일은 법인별 수만 · XLSX 전부. 검증 수준: 전체 검증.

| 부분 | 파일 | 한 일 |
|---|---|---|
| 순수 규칙 | `server/src/periodic/backupLedger.js` | 결과 글자 → 상태 · 관측(obs) · 관측 범위(seen) · 확정 판정 · 그날 마지막 결과 · 연속 실패 · 항목 판정(`backupJudge`) · 3절 조립 · 합계 · 범위 절단 · 비관리자 판본 · 회차 행렬 요약 |
| 적재 DB | `server/src/periodic/db.js`(표 5개 `pr_bk_obs` · `pr_bk_seen` · `pr_bk_cursor` · `pr_bk_day` · `pr_bk_vmday`) · `backupStore.js` | 관측 한 번 · 확정 한 묶음이 각각 한 트랜잭션 · 정리는 날 인덱스 + 청크 · 'VM 마다 그날 마지막' 은 행을 읽어 JS 로(GROUP BY + MAX 금지) |
| 연결 | `backupService.js` · `service.js` · `assemble.js` | 서비스 틱의 관측 주기마다 관측 → 확정 · 회차 조립 때 3절(앞 기간 같은 길이 · 연속 실패 · 7일 이하 줄무늬) · 항목 판정 자료는 회차마다 공급자 한 번(ctx.cache) |
| 공급자 | `routes/api/veeam.js backupObserveData` | Backup 현황 Detail 과 같은 VM 단위 결과(`vcBackup` → `backupVmRows`) · 로그 DB · vCenter 를 부르지 않는다(`snapEvents: false`) · 원문 사유와 공개 문구를 함께 |
| 항목 판정 | `readers/services.js` veeam · bareos · vmClone · `catalog.js` | ④ ⑤ 그대로 — Bareos 는 사전 점검과 백업 결과 중 나쁜 쪽 · VM 백업도 같은 3일 · 7일 기준(첫 구현은 'RPO 넘김 = 주의' 로 컨펌과 달랐다 — §9.6 F7) |
| 라우트 | `routes/api/periodicReport.js` | 보고서 3절 판본(`backupView` — 비관리자 공개 문구 · 범위로 자른 뒤 합계를 다시 낸다) · 보관함 '백업' 수(행렬에서 범위로 다시 센다) · XLSX '백업 법인별' · '백업 실패' · 범위 계정 상태에는 적재 수를 싣지 않는다 |
| HTML · 메일 · 채널 | `render.js` | 3절 · 뒤 절 번호 밀기 · 메일 본문 한 단락(법인별 실패 수) · 채널 한 줄(합계만) · 확정된 날이 없는 수는 '—' |
| 화면 | `web/src/views/tools/periodicReport/BackupSection.jsx` · `ReportView.jsx` · `Archive.jsx` · `ScheduleTab.jsx` | 3절(타일 · 백업별 카드 · 날짜별 실패 · 법인별 · 실패 목록 30 + 전부 보기 · 되풀이 줄무늬) · 보관함 띠와 '백업 실패' 열 · 일정 카드(주기 · 백업 · 적재 · 보관 · 적재 상태) |
| 시험 | `server/test/periodicBackup3590.test.js`(11) · `web/.../periodicReportText.test.js`(+3) | 규칙 · DB 끝에서 끝까지 · 판정 · 범위 · 가림 · HTML · 실제 API |

**시안과 다르게 한 것**(근거와 함께):

- **'일일은 적재 없이' 를 하지 않았다** — 시안 §9.2 는 일일을 Summary `r24` 로 세자고 했지만, 일일도 적재를 쓴다. `r24` 는 '최근 24시간' 이라 보고 기간(전날 00 ~ 24시)과 다르고 회차를 만드는 시각에 따라 수가 바뀐다. 적재로 세면 일일 · 주간 · 월간이 같은 수를 합한 것이 된다(일일 합 = 주간 합). 대신 적재를 켠 첫날은 일일도 '적재 전' 이다.
- **'확인 불가' 를 VM 수가 아니라 '법인 · 백업 · 날' 수로 센다** — 그 법인을 읽지 못한 날에는 대상 VM 수도 모른다(시안의 '확인 불가 31'(VM)은 쓸 수 없는 값이었다).
- **확정 조건(§9.6 에서 다시 설계)** — 관측 두 번 사이의 틈마다 '잃은 것이 있는 틈인가' 를 그 틈에 걸친 날에 매기고, 그날 걸친 틈이 하나라도 잃은 틈이면 그날 그 법인 · 백업은 확인 불가. Veeam 은 VM 마다 마지막 결과 하나뿐이라 틈 길이(서버 상수)로, Bareos · VM 백업은 원본의 보관 개수(Bareos 보기 5건 · 복제 30회)와 Bareos 대조 창(최근 2일)으로 가른다 — 첫 구현은 기록형을 '날 끝 뒤 한 번 읽으면 다 보인다' 로 봤다(틀림).
- 연속 실패는 '일' 이 아니라 '회'(실행 횟수)로 적는다 — 시안의 '15일째' 는 하루 한 번 도는 잡일 때만 맞다.

**타협한 것 · 남은 것**:

- 데모(목) 모드에는 적재 씨앗이 없다 — 데모 보고서의 3절은 '적재 전' 으로 보인다.
- 보고서 문서의 실패 목록은 (백업, VM) 1,000줄 · 되풀이 200줄이 상한이다(분기 회차에서 넘으면 화면 · XLSX 가 '상위 N(전체 M)' 으로 말한다 — 'XLSX 에 전부' 는 상한 안에서만 맞다).
- Veeam 은 관측 틈이 짧아도, VM 이 관측 주기보다 자주 돌면(예: 매시간 백업 + 그날 마지막 실행이 다음 실행에 덮인 뒤 관측) 그날 마지막 결과를 놓칠 수 있다 — 틈 한도는 '빠진 날을 확인 불가로' 만 막는다.
- 줄무늬(날마다 결과)는 7일 이하 기간만 · 월간 · 분기는 날짜별 실패 칸과 실패한 날 수로 본다.

### 9.6 다섯 축 점검 · 반증 · 다시 설계(v3.59 · 2026-11-28)

첫 구현(`8c77c96a`)을 보안 · 판정 · 엣지 · 화면 · 성능 다섯 에이전트가 따로 읽고 재현했다(읽기 전용 · 재현 스크립트는 세션 스크래치패드). 같은 뿌리에서 나온 결함이 많아
**부분 수정이 아니라 구조를 다시 설계**했다(루트 CLAUDE.md '회차마다 수정이 새 결함을 만들면 구조를 다시 설계').

| 뿌리 | 확정 결함(재현) | 다시 설계한 것 |
|---|---|---|
| 기록형 '다 봤다' 를 증명하지 않음 | 화면 H1 · 판정 F2 · 성능 축 밖 — 8일 끈 뒤 · Director 3일 단절 뒤 · 엣지 44시간 끊김 뒤 밀려난 실행이 '알았음 · 실행 없음'(실패가 사라지거나 성공으로 뒤집힘) | 관측 틈마다 lossy — 완결 시작점(보기가 가득 찼으면 가장 오래된 실행 · 기록 새로 시작한 시각) · Bareos 대조 창(`RECONCILE_RECENT_DAYS` − 12시간) · 잘린 조회는 신선하지 않음 · 잃은 날은 다시 채우지 않음 |
| 복제 출처가 Detail 과 다른 실행 위치 판정 | 엣지 E1 · 판정 F8(위임 잡 미보고 → 중앙 · 지금 신선 · 실행 없음 · 만든 시각부터 7일 넘음 = 이상) · E2(옛 담당 엣지 보고에 묶임) · E3(엣지 시계 앞섬 → 같은 실행 여러 줄) · E4(원장 읽기 오류 → 해당 없음) | `execTargets` · `edgeStateOf` 하나 — 지금 담당 엣지의 보고만 · 없으면 모름 · 엣지 원래 시각(미래면 아직 받지 않음) · `jobsLoadError` 면 확인 불가 |
| 같은 실행을 두 번 셈 | 판정 F1 · F9 — lastRun 이 기록에도 같은 실행으로 있어 한 번 실패가 연속 2회 → 이상(컨펌 ⑤ 위반) | 연속 실패는 끝난 시각이 같은 줄을 한 번만 · 공급자도 jobid 로 걸러 싣는다 · 복제는 기록만 센다 |
| 요약에 '알았음' 수가 없음 | 화면 M2 M3 M4 M5 M6 · 판정 F4 F5 F6 F12 · 보안 S-1 — 모르는 수가 0(앞 기간 · 날 막대 · 보관함 칸 · 지금 실패 · 범위 판본 확정 날) · 일부 날만 확정된 앞 기간과 견줌 · 기다리는 법인-날이 표지 없이 빠짐 · 범위 판본에 전 법인 적재 시작 날 | 날마다 알았음 줄 · 앞 기간 날 표지(다 확정됐을 때만 견줌) · 확정 대기 줄(확인 불가로 셈 · 7일 안 보이면 없어진 법인) · 법인별 실패 수 · 상한의 법인 몫(30) · 지금 결과를 못 읽은 법인은 '지금 실패' 에서 뺌 · 범위 판본은 확정 날을 다시 세고 적재 시작 날을 싣지 않음 |
| 성능 | 성능 P1~P8(분기 조립 0.5초 정지 · vmFacts 상한 없음 · 첫 관측 한 트랜잭션 · 대상 목록 매번 다시 씀 · 정리 청크 · 겹친 인덱스) | 이번 기간 실패 줄만 7일 조각 + 양보 · 키 사이 양보 · 관측 4,000줄 조각 트랜잭션 · 같은 대상 목록은 쓰지 않음 · 밀린 확정 한 번에 7일 · 정리 50ms 목표 청크 · 날로 시작하는 기본 키에 겹친 인덱스 제거 |

그 밖에 고친 것: 판정 F7(VM 백업 '주의' 를 컨펌 그대로 3일) · F10(HTML 단위 '법인 · 백업 · 날') · F11(일일 시각이 확정 시각보다 이르면 일정 카드가 경고 — 지연은 API 값) ·
화면 M1(문서에 없는 vCenter 이름이 '—') · L2~L6 · L9 · 보안 S-2(설정의 객체 주기가 500 → 400) · **기존 결함** 보안 E-1(범위 계정 항목 근거에 전 법인 분포 · 수 — 정기 점검 보고 전 항목 · v3.32 부터).
변이 검증: 첫 구현 32건 중 31(살아남은 1건은 출력이 같은 변이 — 단언 보강) · 다시 설계 뒤 32/32(살아남았던 3건은 시험이 그 경로를 돌지 않던 것 — 보강).

**반증 1인(재설계 뒤 · 실행으로 재현 9건)** — 고친 것: F1 Veeam 연속 실패를 공급자의 마지막 성공(`lb`) 뒤 실행만으로(관측이 빈 동안의 성공을 원본이 몰라 '연속 2회 → 이상' 이 되던 것) ·
F3 신선한 관측이 없던 날의 대상 목록은 앞뒤 이틀 목록의 교집합만(잡이 없던 날에 새 잡을 대상으로 지어내 '실행 없음' 을 만들던 것) · F5 복제 결과 출처(중앙 · 담당 엣지)가 바뀐 틈은 잃은 틈(죽은 옛 엣지가 끝낸 실패를 새 엣지 기록은 모른다) ·
F6 앞 기간은 두 기간 모두 확인 불가 줄이 없을 때만 견줌 · F7 '지금 실패' 의 모름은 (법인, 백업) 마다 — 실지 않은 백업의 모름이 다른 백업을 빼지 않게 · F8 범위 판본은 행이 전부 범위 안이어도 전 법인 근거 · 직전 판정을 싣지 않음(기존 결함 E-1 의 남은 경로).
시험이 돌지 않던 경로(실제 원장 보기 → 관측용 잡 `bareosJobView` · 복제 30회 가득 참 · 잘린 조회 · Bareos · 복제 3일 넘음)도 실제 저장소로 시험한다(⑬). 수정마다 변이 12/12.
남긴 것: F2 잘린 조회(poll 중단 — partial)가 6시간 넘게 이어지고 매시간 도는 Bareos 잡이 있는 법인은 그날이 확인 불가(잦은 잡의 최근 5건이 그 사이 밀려난다 — 정직한 결과 · 평상 폴링에서는 생기지 않음) ·
F4 관측에서 빠진 법인(마지막 잡 삭제 · 연동 해제)은 7일 동안 '확정 대기' 로 확인 불가에 들어간다(그 뒤 없어졌다고 본다) · F9 Veeam 은 B&R 조회 틈이 3시간을 넘으면 하루 한 번 도는 VM 뿐이어도 그날 확인 불가(설계 한계 — 그사이 다시 돈 VM 의 결과가 덮였는지 모른다).

**반증 2회차(위 수정분 · 재현 6건 + 질문 1)** — 1회차 6건은 원래 입력에서 모두 고쳐진 것을 확인. 새로 · 덜 고쳐진 것을 **구조로** 다시 고쳤다:
대상 목록은 **그날 신선한 관측의 것만** — 없으면 대상 · 실행 없음을 모름(NULL)으로 두고 합계는 '≥ n'(아는 날의 합)으로 적는다(R1: 앞뒤 교집합이 엣지가 죽은 날을 '대상 0 · 실행 없음 0' 으로 지어냈다 · R6 교집합 O(n²) 도 사라짐) ·
앞 기간은 **두 기간 모든 날을 안 (법인, 백업) 쌍끼리만** 견주고 몇 쌍인지 함께 적는다(R7: 한 법인의 확인 불가 하루가 모든 견주기를 막았다 — `prevMode` all · some · none) · XLSX 도 같은 판정(R2) ·
범위 판본의 정보 항목은 판정 분포 대신 '법인별 값은 법인 행에' · 수는 보이는 행만(R3: '정상 0곳' · 전 법인 수) · 앞 판 DB 에 새 칸을 더하는 이전(R5).
R4(Veeam 이 마지막 성공을 모르는 VM 의 연속 실패는 적재 원본으로 — 성공한 적이 없는 VM 이라 이상이 맞다고 본다)는 남겼다. 수정마다 변이 11/11(살아남은 1건은 시험의 칸 위치 잘못 — 고쳐 잡힘).

**반증 3회차(2회차 수정분)** — 핵심 주장은 실행 재현에서 모두 버텼다(평상 운영에서 대상 모름이 생기지 않음 · '≥' 합 · 쌍 문구의 수 · 범위 판본 · 정보 항목 소비처 · 이미 있는 칸).
낮음 5건을 고쳤다: 두 프로세스가 같은 순간 처음 열 때 칸 더하기 경합으로 periodic.db 전체가 닫히던 것(N1 — 'duplicate column' 은 이미 더해진 것) · 적재 보관 최소 92일이면 분기 회차가 앞 분기와 견줄 수 없던 것(N2 — 최소 190일) ·
대상을 모르는 날만 있으면 '≥ 0' 이던 것과 대상 하한이 끝난 수보다 작던 것(N3 — '—' · 하한에 끝난 수) · 견줄 쌍이 없을 때 원인(적재 전 · 보관 밖)을 말하지 않던 것(N4) · 앞 판 DB 의 옛 줄이 잃음 표지 0 을 받던 것(N5 — 더하는 순간 1).
시험 빈틈 3건(P2 tu · P3 HTML '≥' · P5 쌍 판정의 이번 기간 절반)도 단언으로 고정 · 수정마다 변이 8/8.

**반증 4회차(3회차 수정분 · 2026-12-04~07)** — 실행 재현으로 확정된 것을 고쳤다. 회귀 `server/test/periodicBackupDemo3850.test.js`(8개):
- **D(높음) 데모(목) 모드에서 쌓은 원장이 live 회차 3절에 섞였다** — 데모 → live 전환 뒤 첫 회차에 데모 법인 행 · 데모 실패 · 앞 기간 · 적재 시작 날 · 확정 대기가 실렸고, 데모 정리(`mock/demo/purge.js`)는 periodic.db 백업 표를 몰라 `removed 0`
  (재현: 데모 3,469줄 · 정리 0줄). ⚠ **아래 4회차 고침(묶음 표지)은 릴리스하지 않았고 반증 5회차에 구조를 다시 설계했다**(다음 단락). 4회차 고침: 사용자 결정 '표지로 분리' 로 **묶음(법인 · 백업 = 커서 하나)마다 데모 표지**(`pr_bk_cursor.demo`)를 단다 — 판정은 `backupStore.reconcileSeries` 하나:
  실제 관측이 데모 묶음을 만나면(예제 id 를 쓴 실제 vCenter · auto 모드 목 채움이 끝남) 그 묶음을 지우고 새로 시작하고, 데모 관측은 실제 묶음을 건드리지 않는다(건너뜀).
  읽기(기간 · 연속 실패 · 줄무늬 · 적재 시작 날 · 확정 대기 · 적재 상태)는 지금 모드의 묶음만(`seriesVisible`) · 데모 모드는 계속 쌓는다 · live 의 데모 정리 단계 `periodicBackup` 가 표지 1 인 묶음만 지운다.
  관측이 데모인지는 공급자가 읽은 스냅샷의 데이터 소스(`source` — 없으면 지금 모드) · auto 모드에서 목으로 채운 vCenter(`vc.mock`)는 **Veeam 만** 데모(목 인벤토리 ↔ 실제 결과의 가짜 짝 — Bareos 원장 · 복제 기록은 실제 자료).
  표지는 만들 때와 옛 묶음 가르기에서만 정한다(이어 쓰기 · 확정은 바꾸지 못함). 옛 묶음(표지 전 판 — NULL)은 사용자 결정 '확실한 것만': 올린 뒤 첫 관측이 데모 모드이면 그 관측에 실린 묶음만 데모 · 나머지 실제.
- **N1 칸 더하기의 ALTER 와 옛 줄 고치기가 따로 자동 커밋** — 고치기가 잠금 · 종료로 빠지면 다음 기동이 '칸 있음' 으로 건너뛰었고, 그 사이 다른 프로세스가 쓴 새 줄까지 옛 줄로 고쳤다 → 칸마다 `BEGIN IMMEDIATE` 하나(잠금 안에서 다시 보고 · 실패는 되돌림).
- **N2(정정) 적재 보관 최소 190일도 모자랐다** — 3회차에 '분기 회차가 앞 분기와 견주려면 190일' 로 적었으나, 분기 말에 손으로 돌리는 회차는 (오늘 − 앞 분기 첫날)이 최대 **275일**이다(`periodOf` 2026~2034 6시간 간격 전수 산수 — 시험 ⑧).
  최소 280일 · 앞 판이 저장한 190~279일은 읽을 때 280일로 올린다(`rules.js keepDaysOf` — 저장 검증은 범위 밖을 거부).
- **N3 대상 · 실행 없음의 하한** — XLSX 가 하한을 빈칸(모름)으로 냈고 HTML 안내가 '빼고 센 수' 라고 틀리게 말했다(대상은 끝난 수를 더한 하한) → 판정 `backupLedger.lowerBound` 하나를 HTML · XLSX · 웹이 쓴다 · 화면 정렬은 '—' 를 뒤로.
- **N4 '견줄 쌍 없음' 의 원인** — HTML 이 원인을 가르지 않았다 → `prevNoneCause` 하나(메일 · 채널 · HTML · 화면 같은 글 · 웹 사본은 시험이 서버와 대조).
- **N5 옛 줄 표시가 Veeam 날까지 확인 불가로** — Veeam 은 관측 틈(max_gap)이 같은 판정을 하므로 옛 줄 표시는 Veeam 을 뺀다.
변이 42건 중 41 잡힘(남은 1건 '확정이 표지를 지움' 은 이어 쓰기가 표지를 쓰지 않아 동치 — 처음 돌린 판에서 살아남은 3건 중 2건은 단언 보강 · 1건은 표지 덮어쓰기 절을 빼 구조로 없앴다).

> 릴리스 번호: 반증 5~27회차 고침은 **v3.87.0** 으로 나간다(작업 중에는 v3.85 로 적었다 — main 이 3.85 · 3.86 을 먼저 냈다). 시험 파일 이름의 표지 `3850` 은 그대로 둔다.

**반증 5회차(4회차 수정분 · 2026-12-07) — 묶음 표지는 구조가 틀렸다 · 출처 표지 + 데모 원장 파일 분리로 다시 설계** — 회귀 `server/test/periodicBackupDemo3850.test.js`(9개):
- 4회차는 '법인 · 백업 하나에 표지 하나' 와 '관측의 모드' 로 데모를 갈랐다. 그러나 **자료의 출처는 관측마다 다르고** 한 법인 · 백업에 데모와 실제가 같이 온다 —
  **F2(높음 · 자료 잃음)** 실제 복제 잡의 기록(데모 모드 전에 쌓인 실제 실행 — 잡 기록 최근 30건에 남아 있다)을 데모 모드 동안 데모 묶음으로 쌓았다가 live 로 돌아온 첫 관측이 '데모 묶음' 이라 지웠다(정정 — 이 줄은 처음에 '데모 모드에서도 실제로 도는 복제 잡' 이라고 적었으나 데모 모드에서는 복제 잡이 vCenter 에 붙지 않고 모의 실행한다 · 반증 6회차 R6-1) ·
  **F5** live 에서 데모 복제 잡(데모 시드)의 기록을 실제 묶음에 쌓았다 · **F1** 데모 모드에서 실제 묶음을 만나면 건너뛰어 그 사이 실제 기록이 빠졌다.
  부분 수정으로는 닫히지 않아(CLAUDE.md '회차마다 수정이 새 결함을 만들면 구조를 다시 설계') 사용자에게 구조를 물었다.
- 사용자 결정 '출처 표지 + 데모 파일 분리': **관측마다 출처(`demo`)를 그 자료를 만든 곳이 정한다** — Veeam 은 공급자(`routes/api/veeam.js backupObserveData`)가
  데모 Veeam 결과(`vcBackup` 의 데모 분기 — `demoVeeam`) · 목 인벤토리(스냅샷 `source === 'mock'`) · auto 모드가 목으로 채운 vCenter(`vc.mock`) 중 하나면 데모 ·
  Bareos 관측은 잡 표지(`j.demo` — `bareosJobView`), Bareos 범위(신선함 · 대상)는 데모 Director(`bareosIsDemoActive`) 표지이고 대상은 같은 출처 잡만 ·
  복제는 잡 표지(`isVmCloneDemoJob` — 모드와 무관)이고 법인 · 출처마다 범위 하나. **모드로 출처를 정하지 않는다**.
- **데모 출처는 데모 원장(`periodic-demo.db` — `db.js getDemoLedgerDb` · 같은 표)에 쌓고 데모 모드일 때만 남긴다**(live 에 온 데모 출처는 버리고 적재 상태에 `droppedDemo` 로 센다).
  live 는 실제 원장만 · 데모 모드는 데모 원장만 읽는다(기간 · 연속 실패 · 줄무늬 · 적재 시작 날 · 확정 대기 · 적재 상태 — `backupStore` 함수마다 `demo`).
  데모 정리(`periodicBackup` 단계)는 데모 원장을 비운다(실제 원장은 건드리지 않는다 · 비운 뒤 '같은 대상 목록' 기억도 지운다 — 안 지우면 그날 대상 목록을 잃는다).
  4회차의 묶음 표지 칸 · `reconcileSeries` · `seriesVisible` · 지우기 · 건너뛰기는 모두 없앴다(릴리스 전이라 칸을 남기지 않는다).
- **옛 기록(출처 표지 전 판이 실제 원장에 쌓은 것)** — 사용자 결정 '목 사이트 id + 등록부에 없음': 법인 id 가 목 데이터 사이트 id(`mock/generator.js isMockSiteId` — 이름 없이 ·
  규모 사본 `-c2`~`-c8` 포함)이고 vCenter 등록부(화면 등록부 + 수집 경로)에 그 id 가 없는 묶음만 데모 원장으로 **한 번** 옮긴다(`backupStore.splitLegacyDemo` · 모드 · 시각과 무관).
  끝나면 실제 원장 `pr_bk_meta` 에 적고(새로 만든 원장은 만들 때 적는다 — 옛 기록이 없다), 등록부를 못 읽으면(읽기 오류 · 손상) 미룬다(다음 관측에 다시).
  줄 묶음마다 데모 원장에 먼저 넣고(커밋) 실제 원장에서 지운다(커밋) — 사이에 멈추면 다음 번이 같은 줄을 다시 넣고(OR IGNORE) 지운다. 관측 · 첫 회차 · 정리가 같은 가르기를 기다린다
  (업그레이드 직후 첫 회차가 첫 관측보다 먼저 와도 옛 데모 기록을 싣지 않는다).
- **F6 '견줄 쌍 없음' 의 원인 글이 실제 원인과 달랐다** — 앞 기간이 날마다 적재됐으면 늘 '확인 불가인 날이 있음' 이라 했지만 원인은 이번 기간 확정 전 · 앞 기간에 쌍마다 빈 날일 수도 있다
  → 요약(`backupSummary`)이 견주지 못한 쌍의 원인별 수(`cmp.why` — `curGap` · `prevGap` · `unk`)를 내고 원인 글은 **있는 원인만** 붙인다(원인을 모르는 옛 요약은 붙이지 않는다). 웹 사본은 시험이 서버와 대조.

**반증 6회차(5회차 수정분 · 2026-12-07) — 확정 5건(R6-1~R6-5) · 같은 시험 파일(14개)**:
- **R6-1(높음 · 데모가 실제 보고에 섞임)** 데모 모드에서는 데모 표지가 없는 실제 복제 잡도 vCenter 에 붙지 않고 성공을 **모의 실행**한다(`vmclone/runner.js` mock 분기).
  5회차는 출처를 잡 표지(`isVmCloneDemoJob`)로만 정해 그 모의 성공을 실제 원장에 쌓았다 — live 로 돌아오면 실제 보고의 성공 · RPO 가 모의 실행으로 채워졌다.
  사용자 결정('관측마다 그 자료를 만든 곳에서 출처를 표시')에 이미 들어 있는 경우라 새 결정 없이 **실행마다** 가른다: 모의 실행기가 `lastRun` · 기록 줄에 `demo: true` 를 적고
  (`vmclone/store.js recordRun` · 정리 실패 재기록도 표지 승계), 엣지 정제(`vmclone/dispatch.js cleanRun` · `cleanHist`)가 표지를 지나가게 하고, 판정은 `mock/demo/vmclone.js isVmCloneSimRun`
  (표지, 또는 표지 전 기록은 결과 줄 머리 `VMCLONE_SIM_DETAIL` — 실패 줄은 머리가 없어 못 가른다 · 아래 '남긴 것'). `backupService.cloneSources` 는 데모 잡이면 통째로 데모 하나,
  아니면 실제 실행 · 모의 실행을 두 항목(실제 · 데모 출처)으로 나눈다(`lastRun` 도 출처가 같은 쪽에만).
- **R6-2(보통)** '지금 실패'(`backupFacts` — 일정 화면 · 전달 전 확인)가 출처를 보지 않았다 — live 에 데모 Veeam · 데모 Director · 데모 복제 잡의 실패가 실렸다.
  이제 `sameOrigin(demo, mock)` 하나로 모드와 같은 출처만 센다. live 의 데모 Veeam · 데모 Director 범위는 **모름**(`nowUnknown`)으로 센다(실제 결과를 모른다 — 정상으로 넣지 않는다).
  VM 단위 사실(`vmFacts`)도 모드의 원장만 읽는다.
- **R6-3(보통 · 무음 실패)** 데모 원장이 손상되면 열기 실패가 **영구 래치**(재시작 전까지 데모 관측이 조용히 버려지고 정리는 매번 오류)였다 →
  손상(SQLITE_CORRUPT · NOTADB)이면 파일과 -wal · -shm 을 `<file>.corrupt.<ts>` 로 옮기고 한 번 다시 연다(`db.js quarantineDemoLedger` · `isSqliteCorruptError`),
  손상이 아닌 실패는 10분(`DEMO_RETRY_MS`) 뒤 다시 시도한다. 옮기면 세대(`demoLedgerGen`)가 올라 '같은 대상 목록' 서명 · '이미 넣음' 기억을 버린다(안 버리면 새 파일에 그날 대상 목록이 빠진다).
  관측 · 확정 쓰기 중 손상(`onDemoWriteError`)과 정리(`wipeDemoLedger`)도 같은 길이다. 옛 기록 가르기 실패도 10분 간격으로만 다시 시도하고,
  가르기가 끝나지 않은 동안 만든 live 회차의 3절에는 `sec.legacy` '주의' 한 줄을 HTML · 메일 · XLSX · 화면에 싣는다(예전엔 적재 상태 화면에만 있었다).
- **R6-4(낮음 · 문구)** DB 안내(`insights/dbGuideData.js`) · 설정 문서(`scripts/config-doc.mjs`)가 사실과 달랐다(auto 모드 데모 관측은 버린다 · 모의 실행은 데모 · v3.87 전 줄은 다 가를 수 없다).
- **R6-5(낮음 · 문구)** F6 원인 글의 '확정 전인 날' 이 실제 셈과 어긋났다 — 확정 대기인 날은 확인 불가(`ud`)로 센다. 이번 기간 쪽 글은 **'이번 기간에 확정 줄이 없는 날이 있음'**,
  확인 불가 쪽은 **'확인 불가 · 확정 대기인 날이 있음'**(서버 · 웹 사본 같은 글 — 웹 시험이 대조).
- 반증 에이전트의 사본 변이에서 살아남은 14건 가운데 8건을 시험으로 막았다(L03 · S04 · S07 · S13 · S14 · S15 · B04 · B06). 남은 6건은 코드로 따져 본 판단이고 시험으로 확인하지 않았다 —
  S09 · S11(수집 경로 설정의 읽기 오류 · 레거시 앱 안 위치): 화면 등록부와 같은 파일의 읽기 오류는 앞 줄 `registryLoadError` 가 먼저 미루고, 남는 것은 레거시 위치(`server/config/vcenters.json`)뿐인데 시험이 그 파일을 안전하게 쓸 수 없다 ·
  S05(모드가 바뀌면 '이미 넣음' 기억 비우기): 모드 전환의 데모 정리가 지운 줄이 있으면 기억을 비운다(`purgeDemoLedger`) — 겹치는 방어 ·
  S06(기억 키의 출처): 실제 · 데모 관측이 제품 · VM · 끝난 시각(ms)까지 같은 경우가 사실상 없다 ·
  B07(가른 뒤 대상 목록 서명 지우기): 가르기는 첫 관측 전에 돌아 서명이 비어 있고, 미뤘다가 옮긴 줄은 INSERT OR IGNORE 라 그 사이 쌓인 새 줄을 덮지 않는다 — 방어용 ·
  B09(비우기의 파일 없음 검사): 부르는 쪽(`purgeDemoLedger`)이 같은 검사를 먼저 한다.

**반증 7회차(6회차 수정분 · 2026-12-07) — 확정 4건(모두 낮음) + 의심 1건 확인 · 전량 검증의 규칙 훑기 1건** — 회귀 같은 파일(15개) · `periodicBackup3590` ⑪(XLSX):
- **규칙 훑기(`leftover128` A0)**: 6회차의 재시도 간격 두 곳(데모 원장 열기 `_demoFailAt` · 옛 기록 가르기 `_splitFailAt`)이 벽시계 한쪽 비교였다 — 시계가 뒤로 가면 그 차만큼 재시도가 굳는다.
  공용 판정 `util/jsonFileRead.js inRetryWindow` 로(시계가 뒤로 가면 곧바로 다시).
- **R7-1(문구)** 3절 '주의' 에 사유 원문(`demo-db-unavailable` · 영문 SQLite 오류)이 실려 모든 수신자(메일 · 채널 · HTML · XLSX · 범위 판본)에게 갔다 → 고정 글 `backupService.legacyNoteText`
  (미룸이면 'vCenter 등록부를 읽지 못해' 만 앞에) · 사유 원문은 적재 상태 화면(`splitNote`)에만.
- **R7-2(누락)** 채널 글(`render.js backupChat`)에 '주의' 가 없었다 → 확정 결과가 없는 회차를 포함해 같은 글을 싣는다.
- **R7-3(잘못된 글)** live 에 온 데모 출처 Veeam(목 인벤토리 · auto 모드가 목으로 채운 vCenter)을 6회차가 3절에서는 '모름' 으로 셌지만 서비스 축 Veeam 항목은 그 법인을 조용히 뺐다
  (그 법인뿐이면 'Veeam 이 연동된 법인이 없습니다' — 사실이 아님) → `backupFacts` 가 빼지 않고 `demoOrigin` 모름 줄로 남기고 항목은 확인 불가 · '데모 자료' 글(Bareos 데모 Director 도 같다).
- **R7-4(잘못된 글)** 실제 잡의 기록 30줄이 데모 모드의 모의 실행으로 다 차면 live 의 실제 줄은 실행 0 · 마지막 성공 없음이 되고, '지금' 사실이 **만든 시각부터** 세어 '마지막 성공 7일 넘음(이상)' 을 지어냈다
  (6회차 R6-1 이 새로 만든 경로) → 기록이 보관 상한에서 잘렸고(`full`) 마지막 성공을 모르면 **남은 기록의 가장 오래된 시각이 하한** — 그 하한이 7일을 넘을 때만 '7일 넘음'(확정), 아니면 마지막 성공 모름 ·
  그 법인 복제는 확인 불가(`nowUnknown`). 완결 기록(잘리지 않음)에 성공이 없으면 예전대로 만든 시각부터.
  (정정 — 반증 8회차 R8-1: '지금 결과 모름' 을 하한 분기에 묶은 것이 틀렸다. 30번 연속 실제 실패한 잡도 같은 길로 가 법인의 지금 실패를 통째로 뺐다 — 아래 8회차.)
- **의심 → 확인(데모 모드의 엣지 위임 실제 잡)**: 데모 모드는 실행 위치를 모두 이 노드(`execTargetOf` mock → local)로 봐서 위임 잡의 이 노드 기록(위임 전의 낡은 실제 실행)을
  '아는' 실제 줄로 실제 원장에 쌓았다 — 그날이 '실행 없음' 으로 확정될 수 있다(재현은 하지 않았고 코드 경로로 확인). 사용자 원칙('그 자료를 만든 곳') 그대로 **실제 줄은 모드와 무관한 실제 실행 위치**
  (`execTargets(…, { mock: false })` — 위임이면 그 엣지의 보고 · 없으면 모름)에서, 데모 줄은 지금 모드의 실행 위치(모의 실행)에서 읽는다(`cloneSources` `realTargets` · `sourceOf`).
- 반증 에이전트의 사본 변이 51건 중 생존 16건 — 12건을 시험으로 막았다(XLSX 끝 줄 R04 · HTML 이스케이프 R02 · 데모 모드 회차 '주의' 없음 S17 · 못 엶 실패 시각 S13 ·
  실제 원장 손상은 데모를 옮기지 않음 B04 · 확정 중 손상 B06 · 비우기의 손상 아닌 오류는 던짐 B08 · -wal/-shm 이동 D05 · 데모 모드 연속 실패는 데모 원장 S10 · 줄의 lastRun S03 ·
  엣지 lastRun 표지 V10 · 시계 역행). 남은 4건은 등가(V05 — 모의 분기는 스냅샷 단계 전에 끝나 표지 승계 코드가 돌지 않는다 · V03 — 기록 줄은 늘 객체 · D10 — 옮긴 뒤 새 파일은 손상이 아님 ·
  B03 — `ledgerDb` 세대 확인이 같은 일)이고, S12(미룸도 재시도 간격으로 막기)는 미룸이 실패 시한이 지난 뒤에만 올 수 있어 등가다(코드로 따져 본 판단).

**반증 8회차(7회차 수정분 · 2026-12-07) — 확정 2건(보통 1 · 낮음 1) · 생존 변이 3건 시험 보강** — 회귀 같은 파일(16개):
- **R8-1(보통 · 7회차 R7-4 가 새로 만든 회귀)** 하한 분기가 '마지막 성공 모름' 과 함께 `nowUnknown`(그 법인 복제의 지금 결과 모름)을 넣었다 — 모의 실행이 실제 기록을 다 밀어낸 잡뿐 아니라
  **실제로 30번 연속 실패해 성공이 기록 밖으로 밀려난 잡**(매시간 잡이 30시간 넘게 실패 — 지금 실패 중임을 안다)도 같은 조건이라, 3절이 그 법인의 '지금 실패'(같은 법인 Veeam 실패 포함)를
  통째로 빼고 메일에 '(법인 1곳은 지금 결과를 못 읽어 뺌)' 이라 적었다(29번 실패면 '지금 실패 상태 2대' — 기록 한 줄 차이로 뒤집힘 · 반증 에이전트 재현 · 메인 재실행 확인).
  → '지금 결과 모름' 은 하한과 따로: **기록이 잘렸는데 이 출처의 실행이 하나도 남지 않은 줄**(`c.full && !runs.length`)만이다(하한이 7일을 넘는 잡도 — 실제 실행이 없으면 지금 결과를 모른다).
  실행이 남아 있으면 지금 결과는 그 실행이고 모르는 것은 마지막 성공뿐(`rpoUnknown` — Veeam · Bareos 와 같이 판정을 바꾸지 않는다).
- **R8-2(낮음 · 문구)** 확정 결과가 없는 회차의 메일 줄(`backupLine` 조기 반환)에 '주의' 가 없었다(채널 · HTML 에는 있음 — 그 줄의 '확인 불가 법인' 이 아직 가르지 못한 데모 법인일 수 있다) → 같은 글을 싣는다.
- 반증 에이전트의 사본 변이 25건 중 생존 4건 — 3건을 시험으로 막았다(엣지 위임 잡 자료 시각 C03 · lastRun 만 있는 모의 실행의 데모 줄 C06 · 데모 모드의 실제 출처 Veeam 은 모름 줄도 만들지 않음 F04).
  C07(live 에서도 실행 위치를 다시 계산)은 같은 값이라 등가. 이번 수정분 변이 9건(조건 · 표지 · 메일 줄)도 모두 잡힌다.
- 반증에서 깨지 못한 것(에이전트 보고 — 코드로 따져 본 판단): 데모 모드에서는 엣지 보고 라우트가 실행 위치를 모두 이 노드로 계산해 위임 잡 보고를 버린다 — 실제 줄은 '모름' 이고 '실행 없음' 을 지어내지 않는다 ·
  실제 줄(엣지) · 데모 줄(이 노드)은 출처 · vc 로 묶여 섞이지 않는다 · `inRetryWindow` 는 실패 시각 0 이면 곧바로 시도한다.

**반증 9회차(8회차 수정분 · 2026-12-07) — 확정 2건(모두 낮음 · 문구) · 생존 변이 1건 시험 보강** — 회귀 같은 파일(17개):
- **확정 1(같은 보고서 안의 모순)** 지금 결과를 모르는 잡(잘린 기록에 셀 실행이 없음)이 있어도 서비스 축 VM 복제 항목 글은 '지금 실패 0' 만 썼다 — 3절은 그 법인을 '—'(모름)로 두는데
  항목은 0 으로 읽혔다('못 읽은 값은 0 이 아니다'). 8회차가 하한 7일 초과 줄까지 지금 모름으로 넓혀 그 경우가 새로 생겼고, 하한 7일 이하 · 인증 정지 30줄은 7회차부터 같았다.
  → `backupFacts` 가 그 잡을 `noRunJobs` 로 세고 항목 글에 '지금 결과 모름 N(보관한 최근 기록이 건너뜀 · 모의 실행뿐)' 을 붙인다(Veeam 의 '결과 일부 모름' · 엣지 '결과 모름(담당 엣지 보고 없음)' 과 같은 자리).
- **확정 2(부분 합을 전체처럼)** 채널 글(`backupChat`)이 '지금 실패 상태 N대' 만 싣고 결과를 못 읽어 뺀 법인(`nowPartial`) · 모름(`failNow` null)을 말하지 않았다(메일 · HTML · 화면은 말한다 — 8회차 전부터 있던 것을 8회차가 닿는 경우를 넓힘)
  → 메일과 같은 글 `failNowText` 하나를 쓴다.
- **생존 변이 N02** 실행 판정을 기록 줄 수(`c.runs`)로 바꾸면 건너뜀 · 검증 줄도 실행으로 세어, 매시간 잡이 30시간 넘게 인증 정지로 건너뛴 경우 항목이 '정상' 이 됐다 — 그 시험(건너뜀만 30줄 → 확인 불가)을 더했다.
- 관찰 → 시험으로 고정: 정기 보고의 완결 판정 수(`CLONE_HISTORY_KEEP`)는 원장 `HISTORY_MAX` · 엣지 보고 정제의 `slice(-30)` 과 따로 적힌 상수였다 — 세 값이 같음을 시험이 고정한다.
- 반증 에이전트 변이 13건 중 12건이 잡혔고(N02 는 위), 이번 수정분 변이 5건도 모두 잡힌다.

**반증 10회차(9회차 수정분 · 2026-12-07) — 확정 1건(낮음 · 문구) · 생존 변이 5건 시험 보강** — 회귀 같은 파일(17개):
- **확정 1(잘못된 글)** 지금 실패가 0 이고 결과를 못 읽어 뺀 법인이 있으면 메일 줄의 `failNowText` 가 머리말 없이 괄호만 남겨 앞 항목에 붙었다 —
  '… 성공률 66.67%(법인 1곳은 지금 결과를 못 읽어 뺌)'(성공률에서 뺐다로 읽힘 · 메일은 11-28 부터 · 9회차가 채널도 같은 함수로 바꿔 채널에도 번졌다 — 9회차 수정이 만든 경로).
  흔한 경우는 담당 엣지가 보고하지 않은 위임 법인 하나 → 0 이어도 뺀 법인이 있으면 '지금 실패 상태 0대(법인 N곳은 …뺌)' 로 머리말과 함께(HTML · 화면과 같은 뜻).
- **생존 변이 5건 → 시험** 엣지 보고 없음 줄의 항목 글에 '지금 결과 모름' 을 붙이지 않음(P03 · P06) · 30번 연속 실패 잡의 항목 글에 '지금 결과 모름' 없음(P04) ·
  (0, 뺀 법인 1) 글(P07) · 정상 잡이 섞인 법인의 '지금 결과 모름' 수는 그 잡 수만(P11).
- 깨지 못한 것(에이전트 보고 — 코드 판단 포함): 검증 · 복구 줄만으로 30줄이 차 사유 글이 틀리는 경로는 사실상 없다(검증은 백업 뒤에 돈다) · 3절 '—' 와 항목 '지금 결과 모름 N' 은 맞다 ·
  공급자를 못 읽으면 채널도 '지금 실패 상태 모름' · `noRunJobs` 소비처는 항목 글 하나.

**반증 11회차(10회차 수정분 · 2026-12-07) — 확정 1건(낮음 · 아는 값이 없는데 '0대') · 변이 생존 0** — 회귀 같은 파일(18개) · 웹 `periodicReportText.test.js`:
- **확정 1** 보고서의 법인이 모두 '지금 결과 모름' 으로 빠지면(법인 하나뿐인 설치본 · 범위 판본의 그 법인이 담당 엣지 보고 없음) `backupSummary` 가 빈 합 0 을 `failNow` 로 내 —
  메일 · 채널 '지금 실패 상태 0대(…뺌)'(10회차가 머리말을 붙이면서 생긴 글) · HTML · 화면 '0'(11-28 부터) 이었다. 법인 표는 '—' 한 줄뿐인데 합이 0 — '못 읽은 값은 0 이 아니다' 위반.
  → 뿌리 한 곳(`backupSummary`): 모든 법인이 빠졌으면 `failNow` null(모름) · `nowPartial` 은 그대로 — 메일 · 채널 '지금 실패 상태 모름(법인 N곳 모두 지금 결과를 못 읽음)' ·
  HTML '지금 실패 상태 —(법인 N곳 모두 못 읽음)'(값이 없으면 단위 '대' 를 붙이지 않는다 — 공급자를 못 읽은 경우의 '—대' 도 함께 고침) · 화면 타일 글은 `periodicReportText.failNowSub` 하나로.
  법인이 하나도 없으면 예전대로 0 · 일부만 빠지면 아는 법인의 합.
- 이번 수정분 변이 7건(서버 6 · 웹 1) 모두 잡힘. 반증 에이전트 변이 9건도 모두 잡혔다(생존 0) — **정정(반증 12회차)**: 그중 Q03 은 사본에 `web/src` 가 없어 웹 파일을 읽는 시험(⑧ 카탈로그)이 늘 실패한 것을 '죽음' 으로 셌다. 실제로는 살아남는 동치 변이다(생존 0 → 동치 1).

**반증 12회차(11회차 수정분 · 2026-12-07) — 확정 2건(낮음) · 의심 1건 · 변이 생존 3(동치 2 · 고침 후보 1)** — 회귀 같은 파일(19개 — `R12`) · 웹 `periodicReportText.test.js`:
- **확정 1** 이번 기간 원장 줄이 없는 법인(기간 중 새로 등록한 vCenter · 적재를 켠 첫 기간)의 '지금 결과 모름'(`nowUnknown`)은 `buildBackupSection` 이 법인을 찾지 못해 버렸다 —
  지금 실패(`now`)는 `corpOf` 로 법인을 만들어 세면서 모름만 버리니, 그 법인을 못 읽었다는 사실이 어디에도 안 나오고 빈 합 0 을 '아는 0' 으로 썼다(법인 하나뿐이면 HTML · 화면 '지금 실패 상태 0대').
  → 모름도 `corpOf` 로(실은 백업의 것만 — 반증 F7 그대로). 그 법인 줄(확정 결과 없음 — 적재 전)이 3절 법인 표에 생긴다.
- **확정 2** 11회차 글 '법인 N곳 모두 (지금 결과를) 못 읽음' 은 틀린 말이었다 — 한 법인에서 한 백업(예: 복제)만 모르고 다른 백업(예: Veeam)은 읽었어도 그 법인을 뺀다.
  → '법인 N곳은 지금 결과를 다 읽지 못함'(모름) · '…다 읽지 못해 뺌'(일부 법인만 뺌) — 메일 · 채널(`failNowText`) · HTML 칸 · 화면(`failNowSub`)이 같은 글.
- **결정(사용자 — 2026-12-07)**: 반증 10 · 11 · 12회차에 걸쳐 '지금 실패 상태' 합을 고칠 때마다 다음 결함이 나와(10 → 11 → 12) '하한 방식 재설계'(아는 법인의 합을 '적어도 N대' 로 · 모르는 법인 수를 따로)를 권했으나,
  사용자는 **지금 구조 + 위 2건 부분 수정** 을 골랐다. 같은 계열의 결함이 다음 반증에서 또 나올 수 있다 — 아래 '남긴 것' 에 적는다.
- **의심 1 · 고치지 않음** 앞 기간 줄만 있는 법인(기간 중 지운 vCenter)은 지금 사실에 없어 '아는 0'(fn 0 · fnu 아님)으로 합에 들어간다 — 지운 vCenter 에는 지금 백업 대상이 없으니 '지금 실패 0' 은 사실이다(합도 바뀌지 않는다).
  아직 있는 법인이 이번 기간 줄만 없고 지금 결과를 모르면 확정 1 의 수정으로 모름이 된다.
  **정정(반증 13회차)**: 이 판단은 틀렸다 — ① '합도 바뀌지 않는다' 가 아니다: 지운 법인 D 가 '아는 0' 으로 있으면 '모두 모르면 모름' 이 깨져 새 법인 N 하나만 모를 때 '—' 가 '0대(…뺌)' 가 됐다 ·
  ② 지운 법인만이 아니다: 공급자는 비활성 vCenter 를 건너뛰므로(`routes/api/veeam.js` backupObserveData) 기간 중 끈 법인도 원장 줄이 있으면 '지금 실패 0' 이었다(모름을 0 으로). 13회차에 고쳤다(아래).
- 변이: 이번 수정분 6건(원장 줄 없는 법인 되돌림 · 실지 않은 백업도 법인 만듦 · 메일 · 채널 · HTML 옛 글 4건) 모두 잡힘. 반증 에이전트 변이 10건 중 S02(`===` → `>=`) · S09 는 동치로 살아남음 ·
  S10(원장 줄 없는 법인도 법인을 만듦)은 확정 1 의 고침이라 살아남았던 것 — 이제 그 반대(되돌림 L1)를 시험이 잡는다.

**반증 13회차(12회차 수정분 · 2026-12-08) — 12회차가 만든 결함 0 · 12회차 전부터 있던 확정 2건(낮음) · 의심 1 의 새 근거 2(고침) · 변이 생존 10(동치 4 · 의미 6 → 시험)** — 회귀 같은 파일(20개 — `R13`) · `periodicBackup3590` ⑪ XLSX · 웹 `periodicReportText.test.js`:
- **확정 F1** 여러 날 회차에서 확정 결과가 없는 법인(알았음 줄 0)의 '실패한 날' · '되풀이 VM' 을 HTML · XLSX 가 0 으로 썼다(화면은 '—' — 같은 `backupCorpRow` 값을 둘로 읽었다). 12회차로 원장 줄 없는 법인 줄이 생기면서 닿는 줄이 넓어졌다.
  → HTML `kn` · XLSX `kq`(다른 수 칸과 같은 판정 — 확정 결과가 없으면 '—' · 빈칸).
- **확정 F2** 모름 키 `${vc}|${product}` 를 첫 '|' 로 갈라, vCenter id 에 '|' 가 있으면(등록부는 제어 문자만 막는다) 모름을 버리고 일부만 읽은 법인의 실패를 아는 합에 넣었다 → 마지막 '|' 로 가른다.
- **근거 2 고침(사용자 결정 — 2026-12-08 '확정 2건 + 근거 2 고침')** 지금 관측(공급자 자료의 vCenter — `backupFacts` 의 `nowSeen`)에 없는 법인은 Veeam · Bareos 지금 결과를 읽지 않은 것 — 모름(`fnu`)으로 센다(비활성 · 지운 vCenter ·
  지운 vCenter 를 가리키는 남은 복제 잡의 법인 포함). '모르는 법인은 빼고 아는 법인의 합 · 모두 모르면 모름' 구조는 그대로다. 복제만 실은 절은 공급자를 보지 않으므로 해당 없음 · 공급자를 못 읽으면 합 전체가 모름(예전대로).
- **서비스 단 시험(S1)** 12회차 고침은 `buildBackupSection` 단위 시험뿐이었다 — 이제 `backupSectionFor` 로(원장 줄 없는 위임 법인 · 관측에 없는 법인 · 관측한 법인) 3절 법인 줄 · 요약 · 메일 글을 본다.
- 변이: 이번 수정분 13건(서버 12 · 웹 1) 중 12건 잡힘 · M12(공급자를 못 읽어도 관측 목록을 만듦)는 동치(그때 자료가 이미 null). 반증 에이전트의 의미 있는 생존 6건 중 S1 · L2 · R2 · W2 는 위 시험이 잡고,
  L1(공급자를 못 읽을 때 모름 키로 법인 줄을 만드는 비대칭 — 수는 모두 '—')과 L5(`sealedMask` — 보관함 행렬 전용 · 12회차와 무관)는 남긴다.
- **의심(12회차 새 경로) · 남김** 지운 vCenter 를 가리키는 복제 잡이 남으면 그 vCenter 가 3절 법인 줄 · 뺀 법인 수에 들어간다 — '잡이 있는데 결과를 모른다' 는 사실이라 결함으로 단정하지 않는다(위 근거 2 고침으로 지운 법인 D 도 같이 모름이 되어 셈이 한 가지가 됐다).
  같은 잡의 서비스 축 VM 복제 글은 '결과 모름 1(담당 엣지 보고 없음)' 인데 실제 까닭은 등록 정보 없음이다(`readers/services.js` — 12회차 밖 · 남김).

**반증 14회차(13회차 수정분 · 2026-12-08) — 13회차가 만든 결함 0 · 확정 1건(낮음 · 현실성 낮음) · 의심 1(판단 — 고치지 않음) · 관찰 2(구조의 결과 — 남김) · 변이 생존 의미 5 → 시험** — 회귀 같은 파일(21개 — `R14`):
- **확정 K1** 원장 법인 id 는 `observeOf` 의 다듬기(제어 문자 · DEL → 공백 · 앞뒤 공백 제거 · 128자)를 거치는데, 지금 실패 · 모름 키 · 관측 목록(`nowSeen`)은 `String(id)` 그대로였다 —
  id 에 DEL(등록부가 막지 않는다) · 끝 공백 · 129자 이상이 있으면 원장 법인이 관측 목록에 없어 늘 '모름' 이 되고, 관측한 지금 실패는 원장 수가 없는 다른 법인 줄로 갈렸다(같은 vCenter 두 줄).
  → 3절로 가는 세 가지(지금 실패 · 모름 키 · 관측 목록)를 `backupLedger.ledgerVcId`(observeOf 와 같은 `str`) 하나로. 2절 항목 줄의 키(`facts.vcs`)는 그대로다.
- **의심 Q1 · 판단(고치지 않음)** 공급자 목록에는 있지만 Veeam 연동을 해제했거나(`unlinked`) Director 매핑을 해제한(`mapped:false`) vCenter 는 '아는 0' 이다 —
  2절 Veeam · Bareos 항목의 관례('연동 없음 = 대상 아님')와 같다. 연동 해제는 포탈이 읽은 사실(대상이 없음)이지 못 읽은 것이 아니라 13회차 근거 2('읽지 않았으면 모름')와 부딪히지 않는다고 봤다.
- **관찰 O1 · 남김(사용자 결정 구조의 결과)** 비활성 vCenter 에 남은 복제 잡이 지금 실패 중이면 2절 VM 복제 항목은 '지금 실패 1' 인데 3절은 그 법인을 통째로 빼('0대(법인 1곳은 … 뺌)') 아는 실패가 3절 합에서만 빠진다 —
  '일부를 모르는 법인은 빼고 아는 법인의 합' 구조 그대로이고 글이 뺀 사실을 밝힌다. 하한 방식이면 '적어도 1대' 로 쓸 수 있다(12회차 결정 — 남긴 것).
- **관찰 O2 · 남김** 데모 모드에 live 때 만든 실제 복제 잡이 남으면 그 모의 실행(데모 출처)이 데모 보고에 실리고, 그 vCenter 는 목 스냅샷에 없어 데모 보고가 늘 '법인 1곳은 … 뺌' 이다(데모 모드 한정).
- 변이: 이번 수정분 · 에이전트 생존 9건(id 다듬기 6 · 앞 기간만 법인 N1 · Bareos 만 실은 절 N4 · 실패한 날 하한 N7) 모두 시험이 잡는다(복제 잡만 있는 관측 밖 법인 — N2 — 도 서비스 단 시험이 본다).
  동치: N5 · N6 · N11. 고침 후보 N12(Q1)는 위 판단으로 남긴다.

**반증 15회차(14회차 수정분 · 2026-12-08) — 14회차 고침이 새 결함 1건을 만들었다 → 구조를 다시 설계(사용자 결정 '경계 한 곳에서 id 되돌림')** — 회귀 같은 파일(22개 — `R15`):
- **확정 F1(낮음 · 현실성 낮음)** 14회차가 지금 실패 · 모름 · 관측 목록을 원장 id(다듬은 id)로 옮기자, 3절 법인 줄을 다른 곳과 잇는 소비처는 모두 원래 id 로 비교해 어긋났다 —
  범위 판본(`scopeCutBackup` — 원래 id 집합) · 법인판(`scopeCutDoc`) · 법인 이름(`corpNamer` · 웹 `corpName`) · 웹 3절 판정 칸(`backupCorpStatus` — 2절 행은 원래 id).
  범위 계정 보고서에서 아는 지금 실패가 '0대' 로 빠졌다(수정 전 1대). v3.59 부터 원장 수(확정 줄)도 같은 까닭으로 범위 판본 · 이름에서 빠져 있었다.
- **구조(다시 설계)**: id 공간을 둘로 나눠 경계를 하나로 — **3절 계산 안은 원장 id**(`ledgerVcId` 하나 — 관측 `observeOf` · 지금 사실 `backupFacts` 가 같은 함수),
  **문서는 원래 vCenter id**(`backupSectionFor` 끝의 `restoreVcIds` 한 곳이 법인 · 실패 · 되풀이 · 지금 실패 목록의 id 를 되돌린다 — 원래 id 는 지금 사실 · 화면 등록부 · 수집 경로 등록부에서 모은다).
  다듬으면 같아지는 원래 id 가 둘 이상이면 어느 것인지 몰라 되돌리지 않는다(관찰 O1 — 원장도 v3.59 부터 합쳐져 있다). 보통 id 는 바뀌지 않는다(같은 문서를 돌려준다).
  소비처마다 비교할 때 다듬는 방식(서버 3곳 · 웹 2곳)은 빠뜨리기 쉬워 고르지 않았다.
- 변이: 이번 수정분 · 에이전트 생존 17건(되돌림 없음 · 경계 호출 없음 · 겹침 검사 · 법인 · 실패 · 되풀이 · 지금 실패 목록 · 지금 사실 경로 6개(P1 · P2 · P3 · P5 · P7 · P9) · 원래 id 원천 둘 다) 모두 잡힌다.
  원래 id 원천 하나만 뺀 변이 2건(화면 등록부 · 수집 경로)은 같은 파일을 읽어 동치 · 128자 자르기(P15 · P16)는 관측 · 지금 사실이 같은 함수가 되어 동치.
- 관찰 O2(id 없는 공급자 줄)는 공급자가 늘 스냅샷 id 를 실어 생기지 않는다 — 남김.

**반증 16회차(15회차 수정분 · 2026-12-08) — 14~16회차 결함이 모두 '원장이 id 를 다듬어 원래 id 와 갈린 구조' 에서 나왔다 → 구조를 다시 설계(사용자 결정 '원장 id = 원래 id')** — 회귀 같은 파일(23개 — `R16`):
- **확정 G1(낮음 · 현실성 낮음 — 15회차 고침의 빈틈)** 되돌림 원천(`rawVcIds`)에 복제 잡 키가 섞였다 — 복제 저장(`vmclone/store.js normalizeJobDef`)이 vCenter id 를 trim 해서,
  끝 공백 id 의 vCenter 에 켜진 복제 잡이 있으면 원래 id('vc-seoul ')와 잡 키('vc-seoul')가 겹쳐 되돌림이 막혔다 → F1(범위 판본 · 이름 · 보관함 수에서 법인이 빠짐)이 그대로 남았다.
- **확정 G2(낮음 · 기존 v3.59)** VM id 도 원장이 다듬어 쌓는데(`observeOf`) 지금 사실은 원래 VM id 로 원장을 찾았다 — DEL id vCenter 의 2절 Veeam 연속 실패를 늘 1로 세어 '이상' 이
  '주의' 로 낮게 나왔고, 3절 실패 표는 공급자가 아는 마지막 성공을 합치지 못했다.
- 관찰 O-A(기존 — 보안 근거): 다듬으면 같아지는 두 vCenter('A' · 'A＋DEL' — DEL 은 등록부 API 가 받는다)가 원장에서 한 법인이 되어 'A' 범위 계정에 다른 법인의 실패 VM 이름 · 사유가 보였다.
  관찰 O-B(기존): vCenter id 가 약 119자를 넘으면 VM id 128자 자르기로 서로 다른 VM 이 한 VM 이 됐다.
- **구조(다시 설계)**: **원장 id = 원래 id** — `ledgerId`(= `ledgerVcId` = `ledgerVmId`) 하나가 다듬지 않는다. 바꾸는 것은 SQLite 가 그대로 돌려주지 못하는 것뿐
  (NUL — node:sqlite 는 NUL 에서 글자를 자른다(실측) · 짝 없는 서로게이트 → U+FFFD)과 상한 512자(등록부 API 는 128자)라 '쌓은 값 = 읽은 값' 이고, 등록부 API 가 만들 수 있는 id 는 모두 그대로다(**17회차 정정 — 틀렸다**: 등록부 API 는 짝 없는 서로게이트 id 를 받았고, U+FFFD 로 바꾸면 U+FFFD 를 보통 글자로 쓴 다른 id 와 합쳐졌다 — 아래 17회차).
  15회차의 경계 되돌림(`restoreVcIds` · `rawVcIds`)은 걷어냈다 — id 공간이 하나라 되돌릴 것이 없다. 관측 · 지금 사실(법인 · VM · 모름 키 · 관측 목록) · 3절 · 지금 실패 목록 출력이 같은 함수다.
  G1 · G2 · O-A · O-B 가 함께 사라진다(15회차까지의 판으로 같은 시험을 돌리면 원장 법인 id 단언에서 실패 — A/B 확인).
- 변이 17건: 15건 잡힘 · 2건 동치(복제 키 — 잡 id 는 `vc-<36진수>-<난수>` 로만 만든다(`vmclone/store.js:234`)). 처음 돌렸을 때 Bareos VM id 두 변이가 살아 NUL id 법인의 Bareos 실패 잡을 시험에 더했다.
- 대가 · 남긴 것: ① 업그레이드 전에 '다듬어진 id'(DEL · 앞뒤 공백 · 제어 문자 · 128자 넘음)로 쌓인 원장 줄은 보관 기간 동안 새 줄과 다른 법인으로 보인다(보통 id 는 같은 값이라 영향 없음 —
  등록부 API 로는 DEL 만 만들 수 있다) ② ~~NUL · 짝 없는 서로게이트 · 512자 넘는 id(손으로 고친 파일에서만)는 원장 id 가 원래 id 와 달라 범위 판본 · 이름과 잇지 못한다(합쳐지지는 않는다)~~(**17회차 정정**: 짝 없는 서로게이트는 등록부 API 로도 만들 수 있었고 U+FFFD 로 바꾸면 합쳐졌다 — 17회차에 해시 키로 고쳤다)
  ③ 복제 저장이 vCenter id 를 trim 하는 것(G1 의 조건)은 복제 모듈의 기존 결함으로 남는다 — 끝 공백 id(손으로 고친 파일)의 복제 잡은 그 vCenter 를 찾지 못해 '결과 모름' 이고 3절에서 따로 한 줄(관측 밖)이다.


**반증 17회차(16회차 수정분 · 2026-12-08) — 확정 1건(S1 · 기존 노출을 지금 실패 목록 · 수까지 넓힘) · 시험 빈틈 7건** — 회귀 같은 파일(23개 — `R16` 보강):
- **확정 S1(낮음~보통 · 현실성 매우 낮음)** 등록부 API(`vcenter/registry.js normalize`)는 짝 없는 서로게이트 id(JSON `"\ud800"`)를 받았다. 16회차 `ledgerId` 는 그 글자를 U+FFFD 로 바꿔
  'vc-q\uFFFD'(U+FFFD 를 보통 글자로 쓴 id)와 한 원장 법인이 되어, 한쪽 범위 계정에 다른 vCenter 의 실패 VM 이름(관리자 판본은 사유 원문)이 보였다. 실패 목록 노출은 v3.59 부터(SQLite 가
  UTF-8 로 쓰며 U+FFFD 로 바꿔 합쳐짐) · 16회차가 지금 실패 목록 · 수(fn)까지 넓혔다. 16회차 문서 · 주석의 '등록부 API id 는 모두 그대로' · '(합쳐지지는 않는다)' 는 틀렸다(위 정정).
- **구조 보강(같은 결정 안 — '원장 id = 원래 id')**: 원장 id 는 `server/src/util/ledgerId.js` 하나 — 그대로 쌓을 수 있는 id(512자 이하 · NUL 없음 · 짝 없는 서로게이트 없음 · 예약 머리말 `!id-sha256:` 로
  시작하지 않음)는 **그대로**, 그 밖은 **겹칠 수 없는 해시 키**(`!id-sha256:` + 원래 글자 단위(UTF-16) sha256 앞 32자). 두 갈래는 머리말로 갈려 겹치지 않고, 바꾸는 id 끼리도 해시로 갈린다
  (U+FFFD 로 합치던 16회차 꼴 · NUL 하나와 둘 · 512자 넘음 끝만 다름이 모두 다른 키). 등록부 API 는 짝 없는 서로게이트 · 예약 머리말 id 를 거부한다 — **등록부 API 로 만든 id 는 이제 정말 모두 그대로**다.
  해시 키는 멱등이 아니라 원래 id 에 한 번만 쓴다(3절 지금 실패 목록 출력이 원장 꼴 값에 다시 쓰던 곳을 뺐다).
- 시험 빈틈(에이전트 변이 25건 중 의미 있는 생존 7건)을 메웠다: 3절 실패 VM 줄의 첫 갈래(하루만 실패한 VM — M22) · NUL id 의 지금 결과 모름 네 경로(Veeam 오래됨 · Bareos 결과 모름 ·
  Bareos 매핑 모름 · Veeam 데모 출처 — M12~M15) · 끝 공백 id 의 모름 경로(M25) · NUL 둘(M1).
- 변이(이번 수정분) 22건 모두 잡힘 — 처음에 살아남은 3건(해시를 UTF-8 로 · 대체 정규식 반대 · 지금 목록 출력에 원장 id 다시)은 시험을 더해 잡았다.
- 관찰(에이전트): 업그레이드 뒤 옛 줄(다듬은 id)의 실제 모습 — 이름 없는 옛 id 법인 한 줄 · 업그레이드 날부터 확정 대기(최대 7일) · 실패한 날이 둘로 갈림(이중 집계 · 확정 오판 · 영구 대기는 없음 —
  재현 `r17_upgrade`) · id 가 `__proto__` 인 vCenter 는 보관함 행렬(`backupMatrixOf`)에서 빠진다(기존 · 이번 수정과 무관) · 성능 문제 없음(5,852 VM 관측 p50 4.57 → 6.13ms).

**반증 18회차(17회차 수정분 · 2026-12-08) — 확정 2건(F1 · 16회차가 만듦 / E1 · 기존 3.86) · 관찰 O1(정정) · 시험 빈틈 7건** — 회귀 같은 파일(26개 — `R18`) · `audit2599b`(E1):
- **확정 F1(낮음 · 현실성 매우 낮음 · 16회차가 만듦)** 업그레이드(3.86 → 3.87) 뒤 법인 id 는 그대로이고 VM 키만 바뀌는 법인(vCenter id 120~128자 → VM id 가 128자를 넘음 — 3.86 은 128자에서 잘랐고
  16회차부터 자르지 않는다)은 첫 관측이 Bareos 최근 실행을 새 키로 다시 넣어 이미 확정한 날을 다시 열었다(확정한 날에 관측이 들어오면 다시 확정 — `recordCapture` dirty).
  앞 4일 + 업그레이드 날의 Bareos 수가 두 배로 확정되고(에이전트 재현: 잡 하나 6일 — 바른 값 끝남 6 · 실패 6 → 10 · 10) 업그레이드 날 Veeam 이 옛 키 · 새 키 두 줄로 부풀었다. 확정 줄은 보관 기간 내내 남아 월 · 분기 회차에도 실린다.
  - 고침(사용자 결정 '다시 넣기 막기 + 그날 확인 불가'): 관측이 3.86 키(`util/ledgerId.js legacyLedgerKey` — 원래 id 에만 쓴다 · 새 원장 키로 쓰지 않는다)를 함께 싣고(관측 `old` · 대상 목록 `olds`), 원장(`backupStore.js`)이
    ① 같은 법인에 **옛 판이 쓴** 같은 끝난 시각의 옛 키 줄이 있으면 그 관측을 넣지 않고(다시 넣기 막기) ② 새 키 줄 · 새 대상 목록이 옛 흔적(옛 판이 쓴 옛 키 줄 · 옛 판이 쓴 대상 목록 안의 옛 키)이 있는 날에
    들어오면 그날을 **섞인 날** 로 표시한다 — 확정은 '확인 불가'(lossy) · 이미 확정했으면 다시 확정 · 모름 다시 채우기에서 빠진다.
  - '옛 판이 쓴' 은 새 표지 칸으로 가른다(`pr_bk_obs.kv` · `pr_bk_seen.tkv` — 새 판이 쓰면 1 · 옛 줄은 NULL). 처음 설계는 글자만 견줘, 옛 키가 다른 VM 의 새 키와 같으면 거짓 섞인 날이 생겼다
    (커밋 전 자가 발견 — 표지 칸으로 다시 설계). 칸 더하기는 없는 표를 건너뛴다(칸을 더하다 표를 만들지 않게). 막은 수 · 섞인 날 수는 `captureBackups` 요약의 `legacySkipped` · `legacyMixedDays`(API 만 — 화면 없음).
- **확정 E1(낮음~보통 · 현실성 낮음 — 악성 · 탈취 엣지가 있어야 함 · 기존 3.86)** 사이트 수집 엣지 인벤토리의 VM id 머리말을 보지 않았고 원장 VM 키에는 법인이 없어, vc-a 를 맡은 엣지가
  'vc-b:vm-7' 로 보내면 vc-b 의 실패 VM 이 vc-b 3절에서 사라지고 vc-a 범위 판본에 그 VM 의 실패한 날(vc-b 의 날 포함) · 마지막 성공(vc-b 의 시각)이 실렸다.
  - 고침(두 겹): 중앙 정제(`routes/central.js sanitizeInventoryList` `{ ownIds: true }`)가 hosts · vms · datastores · networks 에서 id 가 `${vcId}:` 로 시작하지 않는 원소를 버리고 `dropped.otherVcenter` 로 센다
    (알람 · id 없는 원소는 그대로 — '엣지가 보낸 것은 정제' 규약) · 공급자(`routes/api/veeam.js backupObserveData`)는 `backupLedger.ownVmsByVc` 로 자기 머리말 VM 만 법인에 묶는다(이미 받은 캐시 대비).
    실제 수집기(REST · SOAP)는 늘 `${vc.id}:<moref>`, 목 생성기는 `${site.id}:<이름>` 꼴이다(코드 확인).
- 관찰 O1(정정): 3.86 등록부 API 는 짝 없는 서로게이트 · 예약 머리말 id 를 받았다 — 17회차의 거부로 업그레이드 뒤 그런 vCenter 의 고치기(점검중 · 끄기 포함)가 거부되고, 가져오기 merge 는 그 줄을 건너뛰고 replace 는 지웠다.
  이제 **이미 저장된 id 는 그대로 받고**(`vcenter/registry.js normalize` — 같은 id 의 기존 항목 · 가져오기는 `knownId`) 새로 만드는 id 만 거부한다. 17회차까지 `ledgerId.js` 주석의 '손으로 고친 파일에서만' 도 틀렸다
  (3.86 이 받은 id 도 해시 키 법인이 된다 — 주석 고침).
- 시험 빈틈(에이전트 변이 15건 중 의미 있는 생존 7건)을 메웠다: 복제 갈래 해시 키 법인(관측 법인 N1 — 17회차 S1 노출을 그대로 되살렸다 · 모름 키 두 경로 N2 · N3 · 지금 실패 법인 N4) ·
  Veeam · Bareos 대상 목록의 원장 VM id(N7 · N8) · 범위 판본의 지금 실패 목록 거르기(N14 — 보안).
- 변이(이번 수정분) 37건: 36건 잡힘 · 1건 동치(F15 — `markMixed` 안의 다시 확정 표시: 넣기 경로는 같은 조건으로 바로 앞에서 이미 표시하고, 관측 범위 경로의 날은 '알았음' 으로 확정됐을 수 없다 —
  알았음 확정에는 커서가 그날 끝을 지나야 하고 새 데이터 시각은 커서보다 뒤다). 처음에 살아남은 F18(옛 기록 가르기가 `kv` 를 옮기지 않음)은 시험을 더해 잡았다(`tkv` 변이도 함께).
  (정정: 커밋 `2dc8ead4` 메시지의 '변이 38건: 37 잡힘' 은 틀렸다 — 바른 수는 37건 · 36 잡힘.)
- 관찰(에이전트): 해시 키 법인은 HTML · 메일 · XLSX 에 '!id-sha256:…' 그대로 보인다(깨지지 않음 · 설명 없음 — 남김) · 성능 문제 없음 · `backupService.js` 의 낡은 주석(다듬기 설명)을 고쳤다.


**반증 19회차(18회차 수정분 · 2026-12-08) — 확정 2건(P1 · 18회차가 만듦 / E1′ · 18회차 E1 의 덜 고침)** — 회귀 같은 파일(28개 — `R19`) · `audit2599b`(E1′ 수신 라우트):
- 에이전트가 3.86 실제 판(origin/main)으로 쌓은 원장에 새 판을 이어 쌓는 시나리오 6개(base · 두 잡 · 같은 시각 · 그날 실행 전 · 하루 중간 · 자정 넘김)를 돌렸다 — 규칙 ① · ② · 칸 더하기 · O1 에서 결함 없음
  (새 판은 3.86 이 확정한 날을 그대로 두고 이중 집계가 없다 · 18회차 대상 판은 Bareos 를 11 · 17건 이중 집계).
- **확정 P1(낮음~보통 · 현실성 매우 낮음 · 18회차가 만듦)** 업그레이드 뒤 첫 관측의 옛 흔적 판정이 VM 수의 제곱이었다 — F1 꼴 법인 VM 5,850대에서 약 15초 · 이벤트 루프 최대 5.6초 멈춤(18회차 대상 판 0.2초 · 에이전트 실측).
  원인 둘: ① 넣기 경로가 관측마다 옛 대상 목록 JSON 을 다시 파싱했다(에이전트 확인) ② 옛 키 줄 조회(`oldOnDay`)가 기본 키 대신 (백업, 법인, 날) 색인을 골라 관측마다 그날 줄 전체를 훑었다
  (시험을 쓰다 찾음 — 옛 흔적이 없는 법인에서 ① 을 고친 뒤에도 VM 3,000 에 711ms · 실행 계획 `USING INDEX pr_bk_obs_pvd` 실측).
  - 고침: 기록 한 번(`recordCapture`) 안에서 (백업, 법인, 날)마다 옛 대상 목록을 한 번만 읽어 Set 으로 둔다(`traceMemo` — 대상 목록은 그 기록의 넣기가 끝난 뒤에만 쓰여 넣기 동안 낡지 않는다) ·
    이미 섞인 날은 다시 보지 않는다 · `oldOnDay` 는 `+vc` · `+day` 로 기본 키 앞부분(product, vm)을 쓴다. 고친 판 VM 3,000: 보통 17~25ms · 섞임 19~29ms · 안 섞임 34~40ms(시험 상한 max(보통 × 8, 400ms)).
    (정정 — 20회차: 이 `+vc` · `+day` 가 P20-1 을 만들었다. 옛 키 하나를 VM 여럿이 나눠 쓰는 법인에서는 기본 키 앞부분이 그 키의 줄 전체다 — 아래 20회차 단락의 부분 색인으로 바꿨다.)
- **확정 E1′(낮음~보통 · 현실성 낮음 · 18회차 E1 의 덜 고침 — 만든 것 아님)** 18회차의 두 겹(중앙 정제 · 공급자 묶기)이 머리말(`${vcId}:`)만 봐, 'corp' 와 'corp:dr' 이 함께 등록된 곳에서
  'corp' 엣지가 보낸 'corp:dr:vm-7' 이 두 겹을 모두 통과했다(3절 출력이 고침 전과 같음 — 에이전트 재현).
  - 고침: 같은 저장소의 v2.767 게스트 디스크 수신이 이미 쓰던 **최장 프리픽스** 판정을 `util/vcNamespace.js` 하나로 옮기고(`vmOwnerByPrefix` · `namespaceShadows` · `inVcNamespace`)
    게스트 디스크 · 중앙 인벤토리 정제(등록부의 더 긴 id — `vcCollectModes` 5초 캐시) · 공급자 묶기(스냅샷 vCenter 목록 + VM 의 vcenterId)가 함께 쓴다 — 더 긴 등록 id 가 머리말을 가로채면 그쪽 것이다.
    등록부를 못 읽으면 중앙 정제는 머리말만 보고, 공급자 쪽(스냅샷 vCenter 목록)이 한 번 더 막는다.
- 시험 빈틈(에이전트 변이 22건 중 의미 있는 생존)을 메웠다: P3 규칙 ① 은 같은 법인의 옛 줄만(판 사이에 법인 키도 바뀐 법인의 실행은 넣는다) · P6 업그레이드가 그날 실행 전이면 Bareos 업그레이드 날은 '알았음'
  (옛 대상 목록만 있는 날을 넘치게 확인 불가로 두지 않는다). P22(복제 갈래 olds)는 닿지 않는 경로(복제 키는 다듬은 키와 늘 같다) · P8 · P17 은 동치(근거 — 에이전트 보고서).
- 관찰(정정 O-1): 짝 없는 서로게이트 id 는 고치기 · 지우기가 HTTP 로 닿지 않는다(웹 `encodeURIComponent` 가 URIError · Express 가 400 'Failed to decode param' — 3.86 도 같다).
  18회차 O1 의 '고치기' 효과는 예약 머리말 id 에만 닿고, 서로게이트 id 는 가져오기로만 고치거나 뺄 수 있다(18회차 단락의 '고치기 · 가져오기' 를 이렇게 좁혀 읽을 것).
  O-2 `legacySkipped` · `legacyMixedDays` 는 관측 한 번의 수다(관측마다 같은 날 · 실행을 다시 센다 — 합치면 부푼다). O-3 F15 동치 근거는 맞다(재시작 사이에 날 경계(`PORTAL_TZ_OFFSET_MIN`)가 바뀌지 않는다는 전제 — 이론상 단서).
- 변이(이번 수정분) 20건: 18건 잡힘 · 2건 동치 — P1a(섞인 날 짧은 회로 빼기 — 섞인 날 적기는 멱등이고 시간은 memo 가 막는다) · E2(더 긴 id 의 길이 조건 빼기 — `${vc}:` 로 시작하면 늘 더 길다).
  처음에 살아남은 P1f(memo 를 기록 사이에 공유 — 대상 목록이 새 키로 바뀐 뒤 낡은 옛 목록으로 거짓 섞인 날)와 E4(빈 vCenter id 가 ':' 로 시작하는 id 를 가짐)는 시험을 더해 잡았다.

**반증 20회차(19회차 수정분 · 2026-12-08) — 확정 1건(P20-1 · 19회차가 만듦)** — 회귀 같은 파일(29개 — `R20`):
- **확정 P20-1(보통 · 현실성 매우 낮음 · 19회차가 만듦)** 19회차가 `oldOnDay` 에 붙인 `+vc` · `+day` 는 기본 키 앞부분(product, vm=옛 키)으로 찾게 했는데, 3.86 이 VM id 를 128자에서 잘라
  VM 여럿이 옛 키 하나를 나눠 쓰는 법인(vCenter id 약 123자 이상 — 18 · 19회차 시험 · 재현이 쓴 바로 그 꼴)에서는 새 실행 하나마다 그 키의 줄 전체(3.86 이력 일수 × VM 수)를 훑었다.
  업그레이드 뒤 옛 줄이 정리될 때까지(최대 40일) 날마다 — 에이전트 실측 VM 5,850 · 이력 7일 69.6초(이벤트 루프 69.6초 멈춤) · 39일 390초(19회차 대상 판 3.0~3.4초).
  19회차 단락 · `docs/rules/perf-db.md` 의 '한 VM 의 줄은 보관 기간의 실행 수뿐' 이라는 전제가 옛 키에서 틀렸다.
  - 고침(구조 — 수정이 새 결함을 만든 것이 세 회차째라 부분 수정 대신 조회 구조를 바꿨다): 옛 줄 전용 **부분 색인** `pr_bk_obs_old(product, vc, day, vm) WHERE kv IS NULL`(`db.js` — 칸을 더한 뒤 만든다)과
    `INDEXED BY` 고정(`backupStore.js LEGACY_LOOKUP_SQL` — 색인이 없거나 쓸 수 없으면 문장 준비가 실패한다). 조회는 같음 넷이라 키 분포와 무관하고, 새 판 줄은 색인에 들지 않아 쓰기 비용이 없다.
    대가: 업그레이드 뒤 처음 열 때 옛 줄 전부로 색인을 한 번 만든다(디스크 원장 46.8만 줄 · 307MB 에 1.3초 실측 — 동기 · 한 번).
  - 고친 판 실측(에이전트 재현 스크립트에 실행 계획 인자만 맞춘 사본 · 기록 한 번 — 업그레이드 날 / 다음 날 새 실행 / 이어지는 관측, 괄호는 19회차 대상 판 c65c650a):
    VM 5,850 · id 124자 · 이력 7일 79 / 102 / 23ms(3,280 / 3,074 / 42) · 이력 39일 115 / 121 / 28ms(2,912 / 2,919 / 42) · id 121자(옛 키 585개) 143 / 150 / 24ms(3,708 / 4,028 / 780) ·
    VM 2,500 · 이력 7일 29 / 51 / 10ms. 실행 계획 `USING INDEX pr_bk_obs_old (product=? AND vc=? AND day=? AND vm=?)`. 19회차 판(8c8802fd)은 같은 꼴에 69.6초 · 390초였다(에이전트).
  - 업그레이드 6 시나리오(3.86.2 로 쌓은 원장에 이어 쌓기 — 19회차 재현 틀)의 3절 출력 · 막은 수 · 섞인 날 수가 19회차 대상 판과 6개 모두 같다(판정 결과는 바뀌지 않고 시간만).
  - 에이전트 시안(a)(기록마다 그날 옛 키 묶음을 `SELECT DISTINCT` 로 읽어 memo)은 쓰지 않았다 — 색인 없이 그날 줄을 기록마다 훑는 비용이 옛 줄이 사라진 뒤에도 남고, memo 키 결함(M6 · M8)이 한 곳 더 생긴다.
    (정정 — 21회차: 이 부분 색인이 P21-1 · P21-2 를 만들어 21회차에 시안(a) 구조로 바꿨다. 위 '비용이 남는다' 는 과장이었다 — 옛 키(`old`)는 다듬은 키가 원래 id 와 다른 VM 에만 붙으므로
    그런 법인(120자 넘는 id · 제어 문자 · 앞뒤 공백)만 그날 그 법인 줄을 기록마다 한 번 읽는다. 색인 생성의 대가도 '1.3초' 만 적었고 디스크 요구 · 실패 전파는 보지 못했다.)
- 시험 빈틈(에이전트 변이 19건 중 의미 있는 생존 3건)을 메웠다: M6 · M8 memo 키에서 날 · 법인을 빼면 섞인 날을 놓친다(한 기록에 법인 셋 · 날 둘) · M9 앞 트랜잭션 조각(4,000줄 넘는 첫 관측)에 memo 를 넘기지 않으면
  관측마다 옛 목록을 다시 파싱한다(N 4,500 · 보통 경로 대비 시간 비율). P20-1 도 시험(공유 옛 키 · 이력 5일 · VM 2,000 — 시간 비율)과 실행 계획 문자열(같음 넷) · 3.86 표 열기(칸 뒤 색인) 로 고정했다.
- 관찰(에이전트): O-1 id 121 · 122자(옛 키를 VM 10 · 100 대씩 나눔)에서는 19회차 판이 그 전 판보다 나았다(그 전 판도 업그레이드 뒤 날마다 VM 수의 제곱 — 3초대) · O-2(추정) 'corp:dr' 을 등록에서 지우면
  shadows 에서 빠져 'corp' 엣지가 보낸 'corp:dr:vm-7' 이 다시 통과한다(악성 · 탈취 엣지 전제 · 그 전 판도 같음) · O-3 `vcCollectModes` 5초 캐시 동안 등록 직후의 'corp' push 가 'corp:dr:*' 를 받는다(다음 push 가 덮음 · 공급자 묶기가 다시 막음).
- 변이(이번 수정분) 14건: 13건 잡힘 · 1건 동치(Q12 — 트랜잭션 조각마다 새 memo: 조각 하나에 옛 목록을 한 번 더 읽을 뿐).

**반증 21회차(20회차 수정분 · 2026-12-08) — 확정 2건(P21-1 · P21-2 · 둘 다 20회차가 만듦)** — 회귀 같은 파일(29개 — `R20 · R21`):
- 에이전트 확인(결함 없음): 무작위 80개 씨앗에서 규칙 ① · ② 판정이 20회차 판 · 19회차 판 · 그 전 판과 같다 · ANALYZE 뒤에도 실행 계획이 같다(저장소 안에 ANALYZE · `PRAGMA optimize` 없음) ·
  새 줄 쓰기 · 확정 · 정리 비용은 그 전 판과 같은 범위 · 두 프로세스 동시 첫 열기(46.8만 · 140만 줄) 성공.
- **확정 P21-1(높음 · 현실성 낮음)** 20회차가 periodic.db **열기 때** 옛 줄 전부로 부분 색인을 만들게 해, 업그레이드 순간 빈 자리가 '색인 × 2(본체 + WAL) + 정렬 임시' 만큼 들었다
  (3.86 원장 46.8만 줄 · 140MB 에 약 82MB + 임시 약 40MB). 빈 자리 11MB · 임시 폴더 5MB 에서 periodic.db 전체(정기 보고 회차 목록 · 새 회차 저장 · 3절)가 열리지 않고 재기동마다 같았으며,
  실패한 시도의 WAL 이 남은 자리를 다 먹어 같은 디스크의 다른 쓰기까지 실패했다. 빈 자리 60MB 는 열리지만 디스크가 0 이 됐다. 정상 디스크에서도 WAL 42MB(큰 원장 215MB)가 재기동 뒤까지 남았다.
- **확정 P21-2(보통 · 현실성 매우 낮음)** pr_bk_obs 잎 쪽 하나가 손상된 원장 — 그 전 판은 열리고 회차 · 쓰기가 됐는데 20회차 판은 색인 생성이 그 쪽을 읽다 실패해 periodic.db 전체가 닫혔다.
  - 고침(구조 — 수정이 새 결함을 만든 것이 네 회차째라 스키마를 건드리지 않는 구조로 바꿨다 · 20 · 21회차 에이전트가 함께 권한 안): 열기 경로의 색인 만들기를 없애고(`db.js` — 열기 경로에 옛 줄 전부를
    읽거나 쓰는 일을 두지 않는다는 주석) 기록 한 번 안에서 (백업, 법인, 날)마다 그날 그 법인의 옛 키 줄 VM 묶음을 3.86 부터 있는 색인으로 한 번 읽어 기억한다
    (`LEGACY_LOOKUP_SQL.oldKeysOnDay` — `SELECT DISTINCT vm … AND kv IS NULL` · `INDEXED BY pr_bk_obs_pvd` · `oldTraceOf` memo 는 옛 키 묶음과 옛 대상 목록을 함께 · 넣기와 관측 범위 두 경로가 같은 memo).
    (22회차: 이 `INDEXED BY` 가 P22-1 이었다 — 강제를 빼고 `DISTINCT +vm` 으로 바꿨다. 23회차: 그 판이 P23-1 이라 옛 키마다 기본 키 자동 색인 범위 찾기로 바꿨다. 아래 22 · 23회차.)
    VM 키마다 묻는 조회는 없앴다(19 · 20회차 P20-1 의 뿌리). 옛 키는 다듬은 키가 원래 id 와 다른 VM 에만 붙으므로 보통 법인은 이 조회를 하지 않는다.
  - 고친 판 실측(기록 한 번 — 업그레이드 날 / 다음 날 새 실행 / 이어지는 관측): VM 5,850 · id 124자(옛 키 하나) · 이력 7일 95 / 89 / 23ms · 이력 39일 75 / 80 / 39ms · id 121자(옛 키 585개) 141 / 157 / 43ms ·
    id 30자(옛 키 없음) 68 / 69 / 19ms. 실행 계획 `USING INDEX pr_bk_obs_pvd (product=? AND vc=? AND day=?) / USE TEMP B-TREE FOR DISTINCT`.
    업그레이드 6 시나리오 3절 출력 · 막은 수 · 섞인 날 수는 19회차 대상 판과 6개 모두 같다.
    에이전트의 디스크 · 손상 재현을 고친 판으로 다시 돌렸다(3.86.2 로 만든 원장 46.8만 줄 · 140MB): 빈 자리 12MB · 61MB 디스크에서 첫 열기 2~4ms · 회차 20개 읽힘 · 관측 쓰기 됨 · 빈 자리 그대로(WAL 20~54KB) ·
    재기동해도 같다 · 잎 쪽 하나를 망가뜨린 원장도 열리고 회차 · 쓰기가 된다(20회차 판은 셋 다 실패).
- 시험: 3.86 원장(옛 줄 2만)의 첫 열기가 색인을 만들지 않고 WAL 이 작으며(256KB 미만) 표 쪽 하나가 손상돼도 열린다 · 실제 · 데모 원장 색인 목록이 3.86 과 같다 · 옛 키 줄 memo 키(법인 · 날) · 관측 범위 경로의 옛 키 줄 판정.
  에이전트 생존 변이 K4(색인 실패를 삼킴) · K3(데모 원장 색인 순서)은 색인이 없어져 대상이 사라졌다.
- 변이(이번 수정분) 14건: 13건 잡힘 · 1건 동치(U9 — 관측 범위 경로에 새 memo: 기록 안에서 옛 키 묶음은 바뀌지 않아 한 번 더 읽을 뿐).
- 관찰(에이전트 · 이번 수정 밖): index.js 종료 경로가 periodic.db 를 닫지 않고 `journal_size_limit` 이 없어 큰 쓰기 뒤의 WAL 이 재기동 뒤까지 남을 수 있다(그 전 판도 같음 — 이번 판은 열기에서 큰 쓰기를 하지 않는다).

**반증 22회차(21회차 수정분 · 2026-12-08) — 확정 1건(P22-1 · 21회차 판에 남은 색인 강제)** — 회귀 같은 파일(30개 — `R22`):
- 에이전트 확인(결함 없음): 무작위 312 씨앗(백업 3종 · 옛 키 분포 8가지 · 하루 여러 실행 · 데모 원장 · 조각을 넘는 4,300 VM · 법인 하나에 백업 여럿)에서 판정이 20 · 19회차 판과 같다 ·
  memo 순서(관측 범위 경로는 넣기 경로 뒤에만 돈다 · 칸의 '아직 안 읽음' 과 '옛 목록 없음' 구분) 맞음 · 법인 28곳 중 보통 법인 26곳은 옛 키 조회 0회 · 기록 한 번 최대 멈춤 312ms(옛 키 없는 넣기 기준선 399ms 안).
- **확정 P22-1(보통 · 현실성 매우 낮음)** 그날 옛 키 묶음 조회가 `INDEXED BY pr_bk_obs_pvd` 로 색인을 강제해, 포탈이 도는 중 그 색인을 손으로 지운 원장에서 'no such index' 로 멈췄다 —
  문장 준비 전이면 `recordCapture`(보통 법인만이어도 · 문장 준비가 try 밖이라 `{ok:false}` 가 아니라 거부) · `sealDue` · `ledgerFor` · `vmFacts` · `backupLedgerInfo` 가 모두 던졌고,
  준비 뒤면 옛 키 법인이 낀 기록 전체(같은 기록의 보통 법인 줄 포함)가 재기동 전까지 매번 실패했다. 19회차 대상 판(8c8802fd)은 둘 다 돈다(느릴 뿐). 재기동하면 열기의 `CREATE INDEX IF NOT EXISTS` 가 되살린다.
  - 고침: 강제를 뺐다. 빼고 보니 **`DISTINCT vm` 의 순서를 얻으려고 계획기가 기본 키(product=?)를 골라 그 백업의 줄 전부를 훑었다**(시험 원장 EXPLAIN — 기존 R20 · R21 ① 시험이 곧바로 잡았다 ·
    강제가 이 함정을 가리고 있었다). DISTINCT 를 빼고 JS Set 으로 겹침을 없애는 안을 먼저 넣었다가 기록 한 번 전체로 재 보니 하루 여러 번 도는 잡에서 멈춤이 커져(VM 5,850 · 하루 24번 ·
    지난날 3곳에 늦게 온 실행: 649ms 대 21회차 판 181ms) 버렸다. **(정정 — 진행 보고에서 이 안의 비용을 조회 하나만 잰 값(150~220ms)으로 먼저 말했다.)**
    지금은 `SELECT DISTINCT +vm AS vm … AND kv IS NULL` — 단항 + 는 열이 아닌 식이라 색인 순서가 겹침 없애기에 쓰이지 않아 계획기가 (백업, 법인, 날) 색인을 고르고 겹침은 DB 가 없앤다
    (통계 없음 · ANALYZE 뒤 모두 `USING INDEX pr_bk_obs_pvd (product=? AND vc=? AND day=?) / USE TEMP B-TREE FOR DISTINCT` — 시험). 색인이 없으면 다른 색인으로 느려질 뿐 돈다.
    **(정정 — 23회차 P23-1: 'ANALYZE 뒤 모두' 는 원장 모양 그대로의 통계에서만 참이었다. 원장이 (백업, 법인, 날) 하나뿐일 때 만든 낡은 통계에서는 표 전체 SCAN 이었다 — 시험은 맞는 ANALYZE 하나만 봤다.)**
    `recordCapture` 의 문장 준비를 try 안으로 옮겨 준비 실패(스키마)도 '적재하지 못함' 으로 돌려준다.
  - 고친 판 실측(기록 한 번 · 에이전트 측정 스크립트 · VM 5,850 · 괄호는 21회차 판): 하루 1번 · 이력 7일 — 새 실행 전부 88ms(94) · 지난날 3곳 40(53) / 하루 24번 — 새 실행 전부 305(292) ·
    지난날 3곳 200(197) · 이력 없음 334(306) · VM 하나만 옛 키 442(417). 측정 오차 안에서 같다.
- 시험 빈틈 보강(에이전트 생존 변이 V3 · V10 · V6 · V7 · V14): memo 키의 백업(한 법인 · 한 날에 Veeam 옛 줄 있음 · Bareos 없음 — 순서를 바꾼 두 법인) ·
  관측 범위 경로는 대상의 옛 키 하나라도(옛 키 둘 중 둘째만 옛 줄) · 관측 범위 경로는 넣기 경로가 같은 칸에 읽어 둔 옛 대상 목록을 보지 않음 ·
  (백업, 법인, 날)마다 한 번 읽음(새 판 대상 목록이 있는 날의 '옛 목록 없음' 도 기억 · 관측 범위 경로가 다시 읽지 않음 · 옛 키 없는 법인은 0회 — 새 연결에서 문장 준비를 가로채 센다 ·
  운영 코드에 시험용 칸을 두지 않았다) · 색인이 없을 때(문장 준비 전 · 뒤) 기록 · 확정 · 3절 조회 · 적재 상태가 돈다 · 문장 준비 실패는 적재 실패로 돌아오고 고치면 다음 기록이 쌓인다.
- 변이(이번 수정분) 17건: 모두 잡힘(색인 강제 되살림 · 열 그대로 DISTINCT · GROUP BY · DISTINCT 없음 · 날 색인 강제 · 문장 준비를 try 밖으로 · memo 키 백업 · 날 · 법인 · memo 안 씀 ·
  관측 범위 경로 every · 옛 목록 없음 기억 안 함 · 관측 범위 경로 새 memo · 묶음 첫 줄만 · 새 판 줄도 묶음에 · 대상 목록 판정 빼기 · 대상 목록 다시 읽기).
- 판정 대조(고친 판 · 21회차 판 · 19회차 대상 판 — 에이전트 대조 스크립트 그대로): 씨앗 140개(80 + 법인 하나에 백업 여럿 60)와 조각을 넘는 4,300 VM 씨앗 8개 — 셋 다 같음(옛 키 판정이 실제로 일어난 씨앗 139).
- 관련 서버 시험 303개 파일 3,390건 통과.


**반증 23회차(22회차 수정분 · 2026-12-08) — 확정 1건(P23-1 · 22회차가 만듦)** — 회귀 같은 파일(30개 — `R20 · R21` · `R22` 갱신):
- 에이전트 확인(결함 없음): 통계가 없을 때(운영 상태) 22회차 판 문장의 EXPLAIN 바이트코드가 21회차 판과 줄마다 같다(업그레이드 직후 첫 관측 실측도 같음) · `+vm AS vm` 의 값 · 이름 · 형이 `vm` 과 같다 ·
  문장 준비를 try 안으로 옮겨 나빠진 입력 없음(데모 원장의 준비 중 손상도 격리 — 데모 원장 정책과 맞음) · SQLite 5판(3.39 ~ 3.54 · 운영 번들 포함)이 같은 계획.
- **확정 P23-1(보통 · 현실성 극히 낮음)** 원장이 (백업, 법인, 날) 하나뿐일 때 만든 통계(`sqlite_stat1` — 사람이 돌린 ANALYZE · PRAGMA optimize · 저장소에는 없다)가 남으면 22회차 판의
  `SELECT DISTINCT +vm` 이 (product, vc, day) 색인 대신 표 전체를 훑었다(ANALYZE 때 모양 123가지 중 6가지 — '첫날 · 한 법인 · 한 백업' 꼴). 실행 중 다른 연결이 ANALYZE 해도 다음 실행부터 바뀌고
  다음 ANALYZE 전까지 남는다. 기록 한 번(197만 줄 · 28법인 중 옛 키 법인 2): 새 실행 없는 관측 628ms 대 21회차 판 13ms · 옛 키 법인 28: 4.4~5.2초 대 41~58ms. 판정(3절 결과)은 같다.
  21회차 판(색인 강제)은 이 조건에서 괜찮았지만 P22-1 이었다 — 둘 다 '사람이 DB 를 만진' 조건이다.
  **(정정 — 22회차 기록 · 코드 주석 · perf-db 의 '통계가 있어도 없어도 그 색인' 은 원장 모양 그대로의 통계에서만 참이었다. 시험은 맞는 ANALYZE 하나만 봤다.)**
  - 고침(구조 — 18회차부터 다섯 회차 연속으로 수정이 새 결함을 만들어 '계획기 선택 · 지울 수 있는 색인' 에 기대는 구조를 버렸다 · 에이전트 안 ㉮ 강제 + 되돌림 · ㉯ 정정만 · ㉰ 열기 때 통계 지움 대신 — 내 판단, 사용자에게 묻지 않음):
    옛 키마다 **기본 키 자동 색인**(`sqlite_autoindex_pr_bk_obs_1` — 기본 키에 딸려 SQLite 가 지우기를 거부한다 'cannot be dropped')을 `INDEXED BY` 로 지정해 (product, 옛 키, 끝난 시각 범위)로 찾고
    날 · 법인 · 표지를 거른다(`LIMIT 1` · `LEGACY_LOOKUP_SQL.oldRowOfKey`). 지울 수 없는 색인이라 P22-1 꼴이 없고, 지정이라 통계가 계획을 바꾸지 못한다(시험: 낡은 통계 · 맞는 통계 · 다른 색인을 지운 원장
    셋 다 같은 계획 · 자동 색인 지우기는 거부됨).
    범위는 `dayRowSpan(day)` = [day × 하루 − 14시간, (day + 1) × 하루 + 14시간)(52시간) — 날 칸은 끝난 시각과 그때의 오프셋(±14시간 상한 `DAY_OFFSET_MAX_MIN` · 원장 첫 릴리스 v3.59 부터 같은 코어 — 24회차 정정: 처음에 'v3.58' 로 적었다)으로 정해지므로
    그 밖의 줄은 그 날일 수 없다. 처음 넣은 '지금 설정의 앞뒤 하루' 는 설정 차이가 24시간을 넘으면(+14 ↔ −11 등) 빠뜨려 바꿨다(시험: +14 · −14 로 센 양 끝 줄 · recordCapture 수준).
    옛 줄이 없던 옛 키는 **연결(원장)마다 기록을 넘어** 기억한다 — 이 판은 옛 줄을 쓰지 않고 정리 · 가르기는 지우기만 하므로 없던 것은 계속 없다. 예외인 옛 기록 가르기(데모 원장에 옛 줄을 옮겨 넣음)는
    조각마다 데모 원장의 기억을 지운다. 찾은 키는 기억하지 않는다(그 기록이 되돌려지면 섞인 날 표시도 되돌려지므로). 기억은 연결마다 5만 키 상한(넘으면 비우고 다시 찾음 — 24회차에 3만 키 · 복사본으로 바꿨다, 아래).
    처음 판(기록 한 번 안에서만 기억)은 VM 마다 옛 키가 다른 5,850대 법인에서 새 실행 없는 관측이 23~55ms 로 22회차 판(8~33ms)보다 느려 이렇게 바꿨다(내 실측).
    덤: 옛 줄이 범위에서 빠진 날(업그레이드 이틀 뒤부터)은 찾기가 색인 한 번이고 그날 다시 묻지 않는다 — 22회차 O6(옛 줄이 다 지워진 뒤에도 기록마다 그날 그 법인 줄을 읽음) · O7(겹침 없애기 임시 B-트리)은
    구조상 없어졌고, O3(정리와의 경합)은 '없던 키' 만 기억하므로 지운 줄을 기억으로 찾는 일이 없다(분석).
  - 실측(기록 한 번 · 에이전트 측정 스크립트에 공유 옛 키 꼴을 더함 · ms(이벤트 루프 최대 멈춤) · 괄호는 22회차 판 / 21회차 판 · 같은 조건 되풀이 오차 ±40ms 안팎):
    VM 5,850 · 하루 24번 · 이력 7일 · VM 마다 옛 키 — 새 실행 없는 관측 11~12(30~33 / 29~33) · 지난날 3곳 늦은 실행 16(228 / 158) · 새 실행 전부 319(291 / 255) ·
    같은 조건 낡은 통계 — 관측 11~13(141~161 / 43~48) · 지난날 12(619 / 244) · 28법인 × VM 209 · 낡은 통계 — 관측 9~10(3,467~3,611 / 32~36) ·
    하루 1번 — 관측 11~14(8~17 / 9~11) · 새 실행 전부 123(181 / 119) · 옛 키 하나 공유 · 하루 24번 — 관측 11~15(46~54 / 43~50) · 지난날 80(52 / 76) ·
    옛 키 없는 법인(기준선) — 관측 5~10(7~10 / 4~9) · 새 실행 전부 410(391 / 414). 새 실행 없는 관측이 어느 꼴이든 기준선 수준이 됐고 나머지는 오차 안이다.
- 시험 보강: 계획(낡은 통계 · 맞는 통계 · 다른 색인 없음) · 찾는 범위 값(dayRowSpan · 넘기는 값) · 옛 판이 다른 시간대로 센 줄(양 끝 · 두 방향) · 기록을 넘는 기억(같은 날 다음 관측 0회 · 새 옛 키만 · 다음 날은 다시) ·
  찾은 기록이 되돌려지면 다음 기록이 다시 찾음 · 기억 상한 · 가르기가 데모 원장에 옛 줄을 넣으면 기억을 지움.
- 변이(이번 수정분) 29건: 27건 잡힘 · 2건 동치(위 끝 포함 `<=` — 그 시각의 줄은 날 칸이 그날일 수 없어 날 거르기가 거른다 · 관측 범위 경로에 넣기 memo — 그 경로는 memo 를 보지 않는다).
  중간 판에서 살아남은 범위 변이(지금 설정의 그날만 · 앞뒤 하루 · 아래 끝 없음) · '찾은 키 기억' · '기억 상한 무력' 은 시험을 보태 잡았다.
- 무작위 판정 대조(22회차 스크립트 — 이번 판 · 22회차 판 · 21회차 판): 씨앗 140개(옛 키 판정이 실제로 일어난 씨앗 131)와 조각을 넘는 4,300 VM 씨앗 8개 — 셋 다 같음 · 관련 서버 시험 340개 파일 3,732건 통과(설계 문서 생성물을 다시 만든 뒤 — 처음 실행은 그 생성물 낡음 1건).
- 관찰(이번 수정 밖 · 19회차부터 같음): 데모 원장 기록이 트랜잭션 조각 사이에서 양보하는 동안 옛 기록 가르기가 끝나면 그 기록은 그날 옛 대상 목록 memo(기록 한 번)를 낡은 값으로 쓸 수 있다
  (4,000줄 넘는 첫 관측 · 업그레이드 직후 한 번 · 분석).

**반증 24회차(23회차 수정분 · 2026-12-08) — 확정 0건** — 회귀 같은 파일(30개 — `R22` 갱신):
- 에이전트 확인(결함 없음): 새 무작위 판정 대조 150 씨앗(옛 줄 날 칸을 ±14시간 양 끝 · −300 · 0 · 소수 오프셋으로 센 원장 + 기록 사이 옛 기록 가르기 + 여러 날 · 여러 기록 —
  가르기로 옮긴 씨앗 128 · 옛 키 판정이 일어난 씨앗 148)에서 이번 판 · 22회차 판 · 21회차 판의 결과와 두 원장 표가 전부 같다. 가르기와 기록이 겹치는 경합(조각 사이 양보)에서는 이번 판이
  섞인 날을 적고 22회차 판은 놓쳤다(기록 한 번 memo 가 첫 조각에서 굳음 — 이번 판이 더 낫다).
- **시험 빈틈 4건**(에이전트 변이 16건 중 생존 5 — 의미 있는 4) → 시험을 보탰다:
  T1 관측 범위 경로가 '없던 키' 를 기억하지 않아도 통과했다(23회차 수정의 이유인 '새 실행 없는 관측' 경로 그 자체 — 앞 단계는 넣기 경로가 먼저 기억해 둔 키였다) → 관측 범위 경로만 도는 법인의 두 번째 관측 찾기 0 ·
  T2 상한에서 비울 때 수를 0 으로 되돌리지 않아도 통과(그 뒤로 키마다 비워 재기동 전까지 기억이 꺼짐) → 비운 뒤에도 다음 관측 0 ·
  T3 가르기의 기억 지우기를 조각마다가 아니라 끝에서 한 번만 해도 통과(시험이 가르기와 기록을 차례로만 돌렸다) → 가르기가 조각 사이에서 양보하는 동안 데모 기록을 끼워 넣어 섞인 날 1 ·
  T4 상한 5천(법인 하나 VM 5,850 보다 작아 기록마다 비움)도 통과 → 상한 아래 끝 1.5만 고정.
- **관찰 O2(이번 수정이 만든 성질 — 메모리) → 고침**: V8 의 잘라 낸 글자(`slice`)는 원래 글자를 쥔다 — 23회차 판의 기억이 옛 키(원래 VM id 를 128자로 자른 글자)를 기록을 넘어 쥐면서 원래 id 전체가 남았다
  (에이전트 실측 · 5만 키: 원래 id 512자 28.7MB · 4,096자 199.6MB · 지금 VM id 모양(150자 안팎)이면 약 10MB — 추정 · 512자 넘는 원래 id 의 상류 길이 상한은 확인하지 못함).
  고침: 기억하는 키는 평평한 복사본(`ownCopy` — utf16le 왕복이라 외톨이 대리 글자도 그대로다. utf8 왕복은 U+FFFD 로 바꿔 기억이 그 키에 맞지 않는다 — 변이 Y29 로 확인) · 상한 5만 → 3만
  (필요량: 옛 키가 있는 VM 약 5,850 ~ 확장 7천 × 그날과 늦은 실행 날 1~2일 ≈ 0.7~1.4만 — 추정 · **25회차 정정**: 백업 종류(3)를 곱하지 않았다 — 하루치 1.76만~2.1만). 고친 판 실측(에이전트 스크립트 · 3만 키 · 128자 · GC 뒤 힙 차):
  영문 4.8MB · 한글 섞임 8.5MB · 원래 id 512자 · 4,096자에서 자른 키 모두 4.8MB(키 하나 168바이트).
  시험: 1MB 원본에서 자른 키 80개를 기억한 뒤 힙 증가 20MB 미만 · 외톨이 대리 글자 키도 두 번째 관측 찾기 0.
- 관찰 O1(성능 · 결함 아님 — 남김): 기억이 빈 기록(재기동 뒤 1번 · 날마다 첫 기록 1번)은 옛 키 수만큼 기본 키 찾기를 해 22회차 판의 같은 기록보다 비싸다(28법인 × 백업 2: 재기동 뒤 137 대 77ms ·
  날 바뀜 81 대 18ms). 평상시 기록(하루 140번 남짓)은 3~4배 싸다(중간값 23 대 85ms). 최대 멈춤은 세 판 모두 '새 실행 전부' 기록(300ms 안팎)이 정한다.
- **정정 O4(23회차 실측 방법)**: 위 23회차 실측은 원장을 VM 순서로 쌓았다 — 실제(끝난 시각 순)보다 기본 키 범위 찾기에 불리하다. 에이전트가 끝난 시각 순으로 다시 잰 평상시 기록은 중간값
  7~23ms 대 22 · 21회차 판 30~89ms 로, 결론은 같고 이번 판 쪽이 더 낫다. 다음 실측은 끝난 시각 순으로 쌓는다.
- 정정 O5(문구): perf-db 의 '읽는 양은 옛 키 하나의 52시간 줄뿐이라 키 분포 · 통계와 무관' 은 '통계와 무관' 만 맞다 — 공유 옛 키는 그 키를 나눠 쓰는 VM 수만큼 52시간 줄이 늘고, 기본 키 색인에
  날 · 법인 · 표지가 없어 줄마다 표 줄을 읽는다(수치는 문제 되지 않음). perf-db 를 고쳤다. 코드 주석 · 이 문서의 '첫 판 v3.58' 도 '원장 첫 릴리스 v3.59' 로 고쳤다(8c77c96a 가 3.58.0 위에 들어가 v3.59.0 으로 나감).
- 변이(23 · 24회차 수정분 35건): 33건 잡힘 · 2건 동치(23회차와 같은 위 끝 `<=` · 관측 범위 경로 memo). 24회차 빈틈 변이(관측 범위 경로 기억 안 함 · 비울 때 수 안 되돌림 · 가르기 끝에서 한 번만 지움 ·
  상한 5천 · 원본 글자 그대로 기억)는 모두 잡힌다. utf8 왕복 복사 변이(Y29)는 처음 살아남아 외톨이 대리 글자 키 시험을 보태 잡았다. 처음 실행에서 패턴이 안 맞던 '기억이 수를 안 셈'(Y23)은 패턴을 고쳐 잡힘.

**반증 25회차(24회차 수정분 · 2026-12-08) — 확정 0건 · 고침(구조 — 기억 상한 처리)** — 회귀 같은 파일(30개 — `R22` 갱신):
- 에이전트 확인(결함 없음): 복사본 무작위 입력 200,010개(외톨이 대리 · NUL · FFFE/FFFF · 이모지 · Latin-1 · 한글 · 빈 글자 · 100만 자)에서 글자 바뀜 · 기억 맞춤 어긋남 0 ·
  복사본은 원본을 쥐지 않는다(1MB 원본에서 자른 키 200개 — 복사본 1MB · 그대로 199MB) · 판정 대조 300 씨앗(+ 상한을 7로 낮춘 사본 150 씨앗)이 22회차 판과 같음 ·
  R22 단독 40회 · CPU 부하 아래 20회 · 파일 전체 6회 깜빡임 없음 · `--expose_gc` 는 새로 만든 맥락에만 gc 를 붙인다(바탕 맥락에 gc 없음 실측 · server/src 에 gc 쓰는 코드 없음).
- **관찰 O25-2(24회차 판이 만든 성질) → 고침(구조)**: 상한에 닿으면 통째로 비우던 기억은 날이 바뀔 때(어제 + 오늘이 3만을 넘음) 오늘 것까지 비워 무거운 기록이 두 번이었고
  (하루 1.76만 키: 42 + 54ms · 23회차 판 30ms 한 번), 하루치가 상한을 넘으면(3.06만 키) 기록마다 비워 3.06만 번 찾았다(중간값 82ms · 23회차 판 12ms).
  고침: 상한에 닿으면 **넣는 날보다 오래된 날부터 날째 버리고**, 버릴 날이 없으면 **더 기억하지 않는다**(넘친 키만 다시 찾는다). 늦은 실행(지난날 넣기)은 그보다 새 날을 버리지 않는다
  (평상시 관측은 오늘이다). 기억은 날 → (백업|법인) → 옛 키(칸 이름도 복사본 — O25-6 분석 · 영향은 없었다). 이 구조는 내 판단이다(사용자에게 묻지 않음).
- **정정 O25-3(내 산수)**: 24회차 기록 · 코드 주석 · 시험 주석의 필요량 '0.7~1.4만' 은 백업 종류(3)를 곱하지 않았다 — 하루치는 1.76만(지금)~2.1만(확장). 이 값은 모든 VM 이 서로 다른 옛 키인
  최악 가정이다(실제 VM id 는 'vCenter id:moref' 꼴이라 옛 키가 VM 마다 갈리는 법인은 드물다 — 추정). 3만은 하루치가 들어가는 값이라 유지했다.
- 관찰 O25-4(메모리 · 에이전트 실측 · 3만 키): 칸 하나 영문 4.8 · 한글 8.5MB · 백업 3 × 법인 30 × 날로 나뉘면 5.4 · 9.0MB · 키마다 칸 하나인 최악 배치 12.9 · 16.4MB
  (24회차 주석의 '10MB 안팎' 을 넘는다 — 주석을 실측대로 고쳤다). 상한이 메모리를 묶는 것은 확인했다(하루 1.76만 키 12일 — 2.9MB 그대로).
- 관찰 O25-1(받아들임 — 타협): 복사는 기억이 빈 기록(재기동 뒤 · 날 바뀜)에서만 일어나 2.1만 키에 +14ms(복사 없는 판 36 → 50ms · 평상시 기록은 둘 다 9ms).
  `(' ' + s).slice(1)` 은 +5~8ms 지만 V8 이 이은 글자를 평평하게 만드는 동작에 기대므로 바꾸지 않았다(내 판단).
- **시험 빈틈 G1~G4 → 시험 보탬**: G1 복사가 앞 100자만 남기거나 소문자로 바꿔도 통과했다(짧은 영문 키) → `seenTwice` 키를 실제 꼴(자른 글자 · 대문자 · 한글 · 128자)로 · 힙 시험 키로 두 번째 관측 찾기 0 ·
  G2 상한에서 그 칸만 비우는 변이(메모리가 날마다 자람)가 통과 → 기억 크기 단언(시험용 `_legacyMissForTest` — 수 = 칸 크기 합 ≤ 상한 · 날별 수) · G3 상한 1.5만 · 1.8만도 통과 → 아래 끝 2.1만 ·
  G4 가르기가 조각 앞에서 한 번 · 첫 조각에서만 지워도 통과 → 법인 둘(각 1,001줄)을 옮기는 가르기에서 첫 법인의 꽉 찬 조각 뒤 양보에 둘째 법인 기록(옛 줄 없음을 기억) → 둘째 법인의 조각 뒤
  기록이 섞인 날을 적는지. 덜 찬 조각 뒤 양보를 빼는 정상 변경에 24회차 T3 이 거짓 실패하던 것(O25-5)도 이 꼴로 없앴다.
  새 구조 시험: 오늘이 상한을 채우면 오래된 날을 날째 버림 · 채운 날 다음 관측 0 · 지난날(늦은 실행 꼴)은 새 날을 버리지 않음 · 하루치가 넘치면 넘친 키만 다시 찾음 ·
  새 날이 오면 지난날을 버리고 다시 기억 · 버리는 차례는 오래된 날부터.
- 시험 보탬(변이로 찾은 빈틈): 기억 칸(백업|법인)과 옛 대상 목록 memo 키를 나눈 뒤 각각을 지키는 시험이 없어 memo 키의 백업 빼기(Y9) · 기억 칸의 법인 빼기(Y16m)가 처음에 살아남았다 →
  ①′ 한 법인 · 한 날에 Veeam 은 옛 판 대상 목록 · Bareos 는 없음(순서를 바꾼 두 법인) · ①″ 두 법인이 같은 옛 키 글자를 쓰는 날(앞 법인은 옛 줄 없음 · 뒤 법인은 있음).
- 변이(23~25회차 수정분 52건): 47건 잡힘 · 살아남은 5건 — 동치 4건(위 끝 `<=` · 관측 범위 경로 memo · 부르는 쪽 칸 갱신 안 함 — 같은 옛 키가 목록에 두 번일 때만 다시 찾음 ·
  칸 이름 복사 안 함 — 메모리만, vc 글자는 짧다) · 정상 변경 1건(덜 찬 조각 뒤 양보 생략 — 시험이 깨지지 않아야 맞다 · O25-5 해소 확인).

**반증 26회차(25회차 수정분 · 2026-12-08) — 확정 1건(T26-1 · 시험 결함 · 25회차가 만듦) · 제품 결함 0건** — 회귀 같은 파일(30개 — `R22` 갱신):
- 에이전트 확인(제품 결함 없음): 날째 버리기 — 쥔 칸은 그 호출의 날 것이고 `dropOlderDays` 는 더 오래된 날만 지워 쥔 칸이 지워지지 않는다 · 칸은 양보를 넘어 쥐지 않는다 · 날 값은 정수(끝난 시각 검사를 지난 뒤 내림).
  판정 대조(새 스크립트 — 여러 날 · 늦은 실행 · 자정 직전 다음 날 실행 · 백업 여럿 · 법인끼리 같은 옛 키 · 어제에 머무는 데이터 시각 · 트랜잭션 실패 기록 · 가르기): 상한 1 · 2 · 3 · 5 · 8 · 20 사본 2,400 실행 +
  이번 판 200 실행이 22회차 판과 표 전부 같음 · 기록마다 불변식(수 = 칸 합 · 날별 수 = 칸 크기 · 수 ≤ 상한)과 건전성(기억한 키마다 그 옛 줄이 정말 없음) 위반 0 · 상한 1 에서 버린 날 89 · 거절 3,188.
  성능: 24회차 판보다 나쁜 곳 없음(날 바뀜 무거운 기록 1번 대 2번 · 3.06만 넘침 평상시 600번 찾기 13ms 대 30,600번 76ms · 자정 뒤 3시간 지연 2번 대 3번 · 늦은 실행 많음 1번 대 3번 —
  22회차 판보다 나쁜 곳은 받아들인 ⑭ · ⑯ · ⑰ 안: 넘침 평상시 13 대 10ms) · 넘친 키마다 날 목록 정렬 비용은 기록마다 0.4ms 안팎 · 시험 반복(단독 30 · 부하 15 · 파일 전체 5) 깜빡임 없음 ·
  정상 변경 6건(가르기 조각 순서 · 법인 순서 · 조각 300 / 5,000줄 · 지우기 위치 · 버리기 다른 꼴)에 새 시험이 거짓 실패하지 않음.
- **확정 T26-1(시험 · 낮음 · 내 25회차 수정이 만듦)**: 25회차에 힙 시험에 더한 '128자 키 두 번째 관측 찾기 0' 은 첫 관측과 같은 시각으로 보내 관측 범위 경로가 앞으로 가지 않으므로(옛 키를 묻지 않음)
  기억을 꺼도 0 이었다 — 실패할 수 없는 단언이었다(에이전트 재현: 기억 끈 사본 같은 시각 0 · 더 늦은 시각 80). **정정: 25회차 기록의 'G1 → 힙 시험 키로 두 번째 관측 찾기 0' 은 이 수정 전까지 아무것도 지키지 않았다**
  (128자 키 맞춤은 `seenTwice` 의 실제 꼴 키가 지켰다 — 변이 Z14 · Z15). 고침: 둘째 관측을 더 늦은 시각으로 보내고 첫 관측 찾기 80 도 단언.
- 시험 빈틈 G26-1(버리는 차례 시험이 '새 것부터' 만 가르고 '넣은 차례' · '작은 날부터' 는 못 가름) → 큰 날을 먼저 · 작은 날 다음 · 가장 오래된 날을 마지막에 만든 뒤 가장 새 날에 넣어 가장 오래된 날만 버리는지 ·
  G26-2(가르기의 지우기가 수를 되돌리지 않아도 통과 — 기억 크기 단언이 실제 원장 연결만 봄) → 가르기 뒤 데모 원장 기억이 비고 수 0 · O26-2(상한 블록이 앞 단계가 기억한 날에 기댐) → 그 전제를 단언으로.
- 관찰 O26-1: 주석의 메모리 최악값(12.9 · 16.4MB)은 24회차 구조에서 잰 값 — 새 구조의 최악은 키마다 날이 다른 배치 영문 16.6MB(날 3만 개 — 현실에 없음) · 현실 배치(60일) 5.6MB 로 주석을 고쳤다.
- 변이(23~26회차 수정분 55건): 50건 잡힘 · 살아남은 5건은 25회차와 같은 동치 4건(위 끝 `<=` · 관측 범위 경로 memo · 부르는 쪽 칸 갱신 · 칸 이름 복사) · 정상 변경 1건(덜 찬 조각 뒤 양보 생략). 새 시험이 잡는 것: 넣은 차례로 버림 · 작은 날부터 버림 · 가르기 지우기가 수를 남김.

**반증 27회차(26회차 수정분 · 2026-12-08) — 확정 0건 · 제품 결함 0건 · 실패할 수 없는 단언 0건** — 회귀 같은 파일(30개 — `R22` 갱신):
- 에이전트 확인: 단언이 실패해도 줄을 적고 계속 도는 사본으로 변이 70건(앞 55 + 새 15)마다 **어느 단언이 잡는지** 기록 — 26회차에 더한 넷(힙 시험 둘째 관측 · 버리는 차례 · 가르기 뒤 데모 기억 · 상한 블록 전제)
  모두 실패할 수 있고, 넣은 차례 · 작은 날부터 · 가르기 지우기가 수를 남김은 새 단언만 잡는다(25회차 판 시험에서는 셋 다 살아남음 — A/B). R22 전체에서 같은 시각 다시 보내기 0건(계측 — 25회차 판은 1건을 잡음) ·
  같은 실행 다시 넣기로 옛 키 판정을 건너뛴 곳 0건 · 어느 변이에도 안 걸린 단언 19개는 전제 · SQLite 사실 · P22-1 경로 단언. 깜빡임 없음(단독 20 · 부하 10 · 파일 전체 5 · 프로세스 시간대 4종).
- 시험 빈틈 G27(낮음 · 25회차부터 · 26회차가 좁힘): 가르기 때 데모 기억이 키 1 · 날 1 · 칸 1 뿐이라 '수를 잘못 되돌리는' 지우기(날 수만큼 · 칸 수만큼 · 하나만 빼기)도 0 이 되어 못 가렸다 →
  첫 가르기 전에 데모 기억을 키 넷 · 날 둘 · 칸 셋으로 만들고 가르기 뒤 비었는지 단언(에이전트 시안 · 내 변이 5건 — 수 안 되돌림 · 날 수만큼 · 칸 수만큼 · 하나만 · 날은 남기고 수만 0 — 모두 새 단언이 잡음).
- 관찰 O27-1(문서 수치 · 새것 아님): 주석의 최악 메모리 '영문 16.6MB' 는 짧은 vCenter id 기준 — 날 · 칸마다 '백업|법인' 이름 사본을 따로 두어 id 128자면 20.1MB · 512자 31.1MB(같은 배치 24회차 판 18.5 · 29.5MB) ·
  현실 배치(60일) 6.1 · 8.1MB. 주석에 덧붙였다(이름 사본을 연결마다 나눠 쓰는 안은 날 3만 개 배치에서만 의미가 있어 하지 않았다 — 남긴 것).

**남긴 것 · 타협**:
- (반증 18회차 F1 — 대가) F1 꼴 법인(VM 키만 바뀌는 법인)은 업그레이드를 사이에 두고 VM 줄이 옛 키 · 새 키 둘로 갈린다(마지막 성공을 합치지 않는다) · 업그레이드 날과 옛 · 새 키가 섞인 날은
  일부러 '확인 불가' 다(보수적 — 그날 실제 수는 알 수 없으므로 · 업그레이드 날을 넘치게 표시할 수 있다). 막은 수 · 섞인 날 수는 화면에 나오지 않는다(API 요약만).
- (반증 18회차 E1) 중앙 인벤토리 캐시(`store.js own()`)는 원소 머리말을 보지 않는다 — 업그레이드 전에 받은 캐시는 다음 push 가 바꾸고, 그사이는 공급자 `ownVmsByVc` 가 막는다.
- (반증 18회차 O4) 해시 키 법인 id 는 보고서에 설명 없이 '!id-sha256:…' 로 보인다(전체 범위 계정만 — 그런 id 는 이제 새로 만들 수 없다).
- (반증 19회차 O-1) 3.86 이 받은 짝 없는 서로게이트 id 의 vCenter 는 화면 · API 로 고치거나 지울 수 없다(주소 해석 400 — 기존) — 가져오기로만 고치거나 뺀다.
- (반증 20회차 O-2 · 추정) 'corp' · 'corp:dr' 짝에서 'corp:dr' 을 등록에서 지우면 그 VM id 를 'corp' 엣지가 보내도 막지 못한다(지운 vCenter 의 원장 줄과 VM 사실이 섞일 수 있음 — 악성 · 탈취 엣지 전제).
- (반증 19회차 O-2) 업그레이드 요약의 `legacySkipped` · `legacyMixedDays` 는 관측 한 번의 수라 여러 관측을 더하면 같은 날 · 실행을 여러 번 센다(API 만 — 화면 없음).
- ~~(반증 22회차 O3 · 관찰) 첫 관측이 트랜잭션 조각을 넘을 때 조각 사이 양보 중 보관 정리(prune)가 옛 줄을 지우면, memo 에 남은 묶음으로 보관 밖 날을 섞인 날로 적을 수 있다~~ —
  23회차 구조(memo 는 옛 줄이 **없던** 키만 기억 · 찾기는 부를 때마다 원장)에서는 지운 줄을 기억으로 찾는 일이 없다(분석 — 재현하지 않음). 정리 전에 찾은 날은 그때 섞인 날로 적는다(그때 원장이 그랬다).
- ~~(반증 22회차 O7 · 운영 규모 밖) 한 (백업, 법인, 날)에 옛 키가 약 1.4만 개를 넘으면 겹침 없애기 임시 B-트리가 임시 폴더로 넘친다~~ — 23회차에 DISTINCT 를 없애 해당 없음.
- ~~(반증 22회차 O6) 옛 키 법인은 옛 줄이 다 지워진 뒤에도 기록마다 그날 그 법인 줄을 한 번 읽는다~~ — 23회차 판은 옛 키마다 52시간 범위만 찾아, 옛 줄이 그 범위에서 빠진 날(업그레이드 이틀 뒤부터)은 색인 찾기 한 번이다.
- (반증 23회차 · 이번 수정 전부터) 확정의 그날 줄 읽기(`obsOfDay` — v3.59 부터 계획기에 맡김)도 원장이 작을 때 만든 낡은 통계(사람이 ANALYZE 를 돌렸을 때만 — 저장소에는 없다)에서 표 전체를 훑는다(내 EXPLAIN 실측).
  확정은 (백업, 법인, 날)마다 하루 한 번이라 23회차 판의 관측마다 도는 조회보다 덜 잦다 — 이번 범위 밖이라 남겼다.
- (반증 24회차 O1 · 타협) 기억이 빈 기록(재기동 뒤 · 날마다 첫 기록)은 22회차 판보다 비싸다(위 수치) — 평상시 기록이 3~4배 싸서 받아들였다. 기억을 디스크에 두거나 미리 채우지 않았다.
- (반증 25회차 O25-1 · 타협) 그 기록의 복사 비용(2.1만 키 +14ms) — 더 싼 복사(`(' ' + s).slice(1)`)는 V8 내부 동작에 기대므로 쓰지 않았다.
- (반증 25회차 · 설계 한계) 하루치 옛 키가 3만을 넘는 설치(백업 3종이면 서로 다른 옛 키의 VM 1만 남짓)는 넘친 키를 관측마다 다시 찾는다(기억이 꺼지지는 않는다).
- (반증 26 · 27회차 O26-1 · O27-1 · 타협) 기억 메모리 최악값은 키마다 날이 다른 배치(날 3만 개 — 현실에 없음)에서 짧은 id 16.4~16.6MB · id 128자 20.1MB · 512자 31.1MB — 날 · 칸마다 '백업|법인' 이름 사본을 따로 둔다.
  연결마다 이름 사본 하나를 나눠 쓰면 줄겠지만(효과 미측정 — 추정) 현실 배치(60일)는 6.1 · 8.1MB 라 하지 않았다.
- (반증 24회차 O3 · 이번 수정 전부터 · 데모 원장만) 옛 기록 가르기 자체는 섞인 날을 적지 않는다 — 가르기 전에 데모 원장에 쌓인 새 줄의 날에 옛 줄이 옮겨 오면 그날은 '알았음' 으로 남는다
  (오늘이면 다음 관측이 찾아 적지만 지난날은 다시 보지 않는다 · 가르기가 미뤄진 설치에서 데모 3절의 업그레이드 날이 이중 집계될 수 있다 — 추정 · 데모 자료). 고칠 안(가르기가 옮긴 날에 데모 원장의 새 줄이 있으면 그날을 섞인 날로)은 이번 범위 밖이라 남겼다.
- (반증 19회차부터 · 관찰) 데모 원장 기록이 조각 사이에서 양보하는 동안 가르기가 끝나면 그 기록의 그날 옛 대상 목록 memo 가 낡을 수 있다(위 23회차 관찰 — 분석).
- (반증 12회차 · 사용자 결정 — 타협) '지금 실패 상태' 합은 지금 구조(모르는 법인을 빼고 아는 법인의 합 · 모두 모르면 모름)를 유지했다 — 10 · 11 · 12회차에 같은 합에서 결함이 이어졌으므로 다음 반증에서 같은 계열이 또 나올 수 있다(권장했던 재설계 안: 하한 '적어도 N대' + 모르는 법인 수).
- (반증 12회차) 확정된 결과가 없는 회차(알았음 줄 0)의 메일 · 채널 줄은 '지금 실패 상태' 를 싣지 않는다(예전부터 — HTML · 화면 타일은 싣는다). 이번 결정 범위 밖이라 남겼다.
- (반증 13회차) 여러 날 회차의 화면에는 '지금 실패 상태' 타일이 없고 합계 줄에 수만 있어 메일 · HTML 이 말하는 '(법인 N곳 …뺌)' 까닭이 화면에 나오지 않는다(12회차 전부터).
- (반증 13회차) 지운 vCenter 를 가리키는 복제 잡의 서비스 축 글이 까닭을 '담당 엣지 보고 없음' 으로 쓴다(실제는 등록 정보 없음).
- (반증 14회차 O1 · O2) 비활성 vCenter 의 실패 중인 복제 잡은 3절 합에서 빠진다(법인째 뺌 — 글이 밝힌다) · 데모 모드에 남은 실제 복제 잡의 vCenter 는 데모 보고에서 늘 '뺌' 이다.
- (반증 5회차 · 사용자 결정의 남는 틈) 실제 vCenter 를 **예제 id 로 등록했다가 등록부에서 지운** 설치본은 그 옛 기록이 데모로 옮겨진다(지운 vCenter 라 live 회차에서는 이미 '없어졌다' 로 빠지는 줄이다).
- ~~(반증 5회차) 데모 모드에서 사람이 만든 복제 잡은 실행을 시뮬레이션하지만 출처는 실제다(사용자 결정 — 잡 표지)~~ — **정정(반증 6회차 R6-1)**: 사용자 결정은 '관측마다 그 자료를 만든 곳에서 출처를 표시' 였지 '잡 표지' 가 아니었다(잘못 옮겨 적었다). 모의 실행의 기록을 만든 곳은 모의 실행기라 데모 출처다 — 이제 실행마다 가른다(아래 반증 6회차).
- (반증 6회차) v3.87 전 판이 실제 원장에 쌓은 **모의 복제 실행의 옛 줄**(실제 잡 · 실제 vCenter)은 가를 수 없어 남는다 — 성공 줄은 사유 글이 없어 모의 실행인지 원장만으로 알 수 없다. 데모 모드에서 실제 잡을 돌린 설치본에만 있다.
- (반증 6회차) 데모 원장의 손상본(`periodic-demo.db.corrupt.<ts>`)은 지우지 않고 남긴다(데모 자료라 지워도 되지만, 원인을 볼 수 있게 — 쌓이면 사람이 지운다).
- (반증 6회차) 실제 원장(`periodic.db`)이 질의 중에 손상되는 경우는 이번에 다루지 않았다(데모 원장만 격리 · 다시 열기 — 실제 원장을 자동으로 옮기면 실제 기록을 잃을 수 있다).
- (반증 7회차) 데모 원장을 손상으로 옮길 때 연결을 닫는다 — 그 연결로 진행 중이던 데모 모드 회차의 3절 읽기는 '읽지 못했습니다' 로 끝난다(손상된 파일이라 그 읽기도 실패할 자리 · 지어내지 않는다).
- (반증 7회차) '주의' 글이 가리키는 적재 상태(정기 점검 보고 › 일정 · 전달)는 범위 계정에게는 보이지 않는다(범위 계정 상태에는 전 법인 적재를 싣지 않는다 — 보안 규칙).
- (반증 7회차) XLSX 의 '주의' 는 '백업 법인별' 시트 끝 줄이다(문서 상한 안내와 같은 관례) — 엑셀에서 정렬 · 거르기를 하면 법인 줄과 섞일 수 있다.
- (반증 7회차) Veeam · Bareos 의 '마지막 성공 모름'(`rpoUnknown`)은 판정을 바꾸지 않는다(예전 관례 — 다른 실패 · RPO 가 없으면 정상). 복제의 잘린 기록 하한만 확인 불가로 올렸다.
- (반증 5회차) 등록부를 못 읽는 동안에는 옛 기록 가르기를 미룬다 — 그동안의 live 회차에는 옛 데모 기록이 실릴 수 있다(못 읽은 등록부로 실제 vCenter 를 데모로 옮기는 쪽보다 낫다고 봤다). 반증 6회차 R6-3 부터 그 회차의 3절에 '주의' 한 줄로 밝힌다(메일 · HTML · XLSX · 화면 — 예전엔 적재 상태 화면에만 있어 보고서 독자는 몰랐다).
- (반증 5회차) 데모 모드의 3절은 데모 원장만 읽는다 — 데모 모드 동안 쌓인 실제 출처 기록(실제 복제 잡 등)은 데모 모드 회차에 보이지 않고 live 회차에 보인다(사용자 결정).
- Bareos 원장은 대조 틱(기본 10분)에서만 스케줄 실행을 받는데, `dir.at` 은 대조가 아닌 틱에도 앞으로 간다(엣지 L1) — 기본 폴링(60초)에서는 확정 지연(3시간) 안에 대조가 돌아 문제가 없고, 늦게 들어온 실행은 다시 확정한다. 폴링을 18분 넘게 늘린 현장에서는 마지막 실행이 확정 뒤에 들어올 수 있다(다시 확정으로 고쳐진다).
- 중앙 직접 Director 의 카탈로그 시각은 중앙 현지 시각으로 읽는다(기존 한계 · `bareos/CLAUDE.md`) — 시간대가 다른 Director 는 날 묶음이 몇 시간 어긋난다.
- 자동 재시도(Veeam 재시도 · Bareos Reschedule)가 새 실행으로 남으면 예약 한 번의 실패가 '연속 2회' 로 셀 수 있다(실환경 확인 필요 — 추정).
- 월간 · 분기 '앞 기간' 은 같은 길이의 바로 앞 날들이다(앞 달 회차의 합계와 다를 수 있다 — 의도).
- (4회차의 '이미 live 로 돌던 설치본의 옛 데모 줄은 실제로 남는다' 는 5회차 옛 기록 가르기로 없어졌다 — 목 사이트 id 이고 등록부에 없으면 모드와 무관하게 옮긴다.)
- 적재 상태의 줄 수(관측 · 확정)는 그 모드가 읽는 원장의 수다(데모 모드는 데모 원장 — 화면이 '데모 원장' 이라고 밝힌다).


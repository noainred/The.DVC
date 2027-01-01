# 규칙 — iDRAC·베어메탈 사용률·파트 장애·서버 온도·전력·Overview 서버 수량

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: server/src/{idrac,bmusage,partfault,corpusage,power}/ · Overview

## 목차

- (원래 188행) 물리 파트(부품) 장애 — v2.548 재설계. '확인 불가' 를 정상으로도 장애로도 세지 않고, 전이만 기록한다
- (원래 302행) 베어메탈 사용률 — 대상은 `classifyFleet().bareMetal` 하나이고, 한 경로로는 다섯 지표를 다
- (원래 390행) iDRAC 텔레메트리는 `SystemUsage` 하나가 아니다 — 리포트 목록을 열거해 있는 것만 읽는다
- (원래 422행) 사용률 추이 차트의 y축은 0~100 고정이다
- (원래 437행) 사용률 임계 알림은 '지속 + 억제 + 히스테리시스 + 영속' 네 개가 같이 있어야 한다
- (원래 498행) 표본 시각은 '주기 시작 시각' 이 아니라 '그 서버가 실제로 읽힌 시각' 이다
- (원래 506행) 두 번 시도하는 수집 경로는 세션 예산을 스스로 봐야 한다
- (원래 513행) `status`·`last` 같은 '상태 객체' 에 집계를 담아 내보내지 말 것
- (원래 517행) '전체 조회' 분기에서 파티션 키를 빠뜨리지 말 것
- (원래 520행) 식별 키 충돌을 조용히 두지 말 것
- (원래 526행) 인메모리 상태 맵은 대상 목록을 기준으로 정리한다
- (v2.919) 리눅스 베어메탈 통합 성능 모니터링 1단계 — 같은 SSH 1회에 구획 추가 · USE 판정 코어 하나 · 하드웨어 축은 이미 가진 데이터만
- (v2.922) 리눅스 성능 3a — 시간 단위 파일(5분·1시간·1일·장치) · 예전 표 마이그레이션(대조 뒤 삭제) · 피크 A 안 · 추이 API · CVP 포트 대조
- (v2.923) 리눅스 성능 4단계 — 튜닝 탭(항목 26 · 근거 등급 · 출처 · 자동 적용 없음) · 용도 프로파일(rocky9-base · airflow · gpdb) · 장애 기록(partfault 재사용) · 진단 스냅샷(원격 명령 — 규약은 security-api.md v2.923)
- (v2.929) 리눅스 성능 5단계 — 집중 모니터링(별도 타이머 · 법인 상한 · 전역 슬롯 · 인증 즉시 중단) · 알림 규칙(엣지 판정 · 상태 파일 · 하루 상한) · 베이스라인 띠 · 점검 소모품 8칸 · 변경 이벤트(전이 · 해시만) · 구간 비교
- (6단계) 리눅스 성능 6단계 — 서버 비교(같은 법인 기본 · 법인 간은 전체 범위만) · 수집 건강(폴러 계측 · 노드 한 칸 규칙) · 운영 주석 · 진단 플레이북(읽기 전용 · 실행 없음) · 목표선(결측 분모 제외)
- (7a단계) 리눅스 성능 7a단계 로그 분석 — 같은 SSH 세션의 별도 exec · 증분(커서 · boot_id+초 · offset+inode) · 규칙 카탈로그(포탈 엔진 재사용) · 원문 미보관 · 못 읽음은 상태
- (원래 746행) iDRAC 텔레메트리는 Datacenter 전용이다 — Enterprise 서버는 '대체 경로' 로 읽고, 그 부하에
- (원래 844행) 서버 온도 — 히트맵 보드(시안 B). '못 읽은 값' 을 정상으로도 이상으로도 세지 않는다
- (원래 1030행) v2.728 — 엣지 축약 인벤토리는 부품 이름·health·state 를 싣고, 중앙 `INV_SHAPE` 와 한 쌍으로 넓힌다
- (원래 2537행) Overview 에는 지도가 없다 — 그 자리는 '서버·게스트 수량' 이다
- (원래 2818행) 전력 latest 인메모리 캐시
- (원래 2903행) (구 '미해결 후속' 2건 — 적용 완료) 전력 대시보드 시간당 롤업 테이블은 `power_hourly`
- (원래 4471행) 서버 온도 › 센서 상세(v2.659) — iDRAC 전 센서. 판정은 장비 Health → 장비 임계값 순이고, 포탈은 임계를 지어내지 않는다
- (원래 4491행) iDRAC 통합 추이(v2.660) — 새 수집이 아니라 샘플러 적재 3계열 + 기간 조회. 데이터센터는 스캔 대역 이름이다
- (원래 4514행) iDRAC 통합 추이 보강(v2.661) — CPU 사용률은 대체 출처로 채우되 출처를 밝히고, 엣지 서버 전력은 `rmt:` 키로 찾는다
- (원래 4607행) Overview 카드 8장 · 전체 소비 전력(v2.664) — 합산은 `server/src/power/total.js buildPowerTotal` 하나
- (원래 4700행) HPE iLO 는 iDRAC 스캔 모듈이 함께 찾는다 — 새 수집기를 만들지 않았다
- (원래 5022행) 법인별 서버 사용량(v2.625) — 퍼센트를 더하지 않는다. 사용률 × 용량으로 사용량을 만들어 더한다
- (원래 5129행) v2.634 — 폴러의 표본 시각은 '그 서버를 실제로 읽은 시각' 이고, 신선도 경계는 폴 주기 소요에 맞춰 넓힌다

- (7b단계 추가) 리눅스 성능 7b단계 서버 등록 — 새 등록부 없음(iDRAC · OS · 분류 태그로 나눔) · 저장 규칙 재사용 · 한 번 쓰기 · 직전 스냅샷 · 직렬 큐 · 누락 점검은 보드 커버리지 값
- (8a단계 추가) 리눅스 성능 8a단계 정비 창 · 용량 소진 예측 — 판정 코어 하나(maint/judge.js) · 억제에는 시한 · 못 읽은 창은 억제가 아니다 · 예측은 참고(못 읽음 ≠ 0일 · 안전)
- (8b단계 추가) 리눅스 성능 8b단계 프로세스 Top-N · 저활용 · 전력/온도 — ##TOP 은 comm 만 · 줄마다 접두 · 파일 읽기는 셸 · 변화 있을 때만 저장 · 점수는 후보 표시(분모 환산 · 제외 집계) · 전력은 대시보드와 한 소스(미측정 제외)
- (다음 점검 ②③ 추가) 전력 알림 규칙 4종(랙 여유 · 흡기 지속 · 피크 급증 · PowerCap 걸림 — 같은 엔진 · 기본 꺼짐) · 엣지 서버별 PowerCap 봉투 — 보류는 잇지도 끊지도 않음 · 같은 표본은 한 번 · 판정은 원천이 있는 노드
- (2026-11-09 추가) 사용자 결정 기록 — 7b 공통 계정 묶기 · 8a 운영자 정비 창 12h · 법인 미지정 OS 등록 공유 · 전력 알림 랙 창/판정 노드 — 네 가지 모두 현행 유지(다시 묻지 않는다)
- (v2.967 추가) 서버 하드웨어 정보 내보내기 — 값 카탈로그 하나(insights/hwExport/catalog.js) · 대상은 통합 서버 인벤토리 판정 그대로 · 못 읽은 값은 빈 칸 · 관리자 전용 값 · 사양서 파일 나눔
- (v3.3.0 추가) 물리서버 폴더 하드웨어(iDRAC) 요약 · OS 이름 수집 · iDRAC 주소 접속 — 요약 코어 하나(idrac/hwSummary.js) · Dell ServerOS 속성 $select · 엣지 fleet 요약은 중앙 정제 · 주소는 관리자 판본만
- (점검 반복 1회차 추가) 베어메탈 사용률 대상 해석 · 누적 차분 · 사유 — 꺼진 등록 · 엣지(agent) OS 등록은 경로가 아니다 · 직전 누적 표본은 같은 장비 · 같은 부팅만 · df 도 시한 안 · exec 오류 · iDRAC 403 등은 각자 사유
- (점검 반복 2회차 추가) 베어메탈 사용률 화면 쓰기 버튼은 서버 표지(bmWriteGate — 라우트와 같은 판정)로만 · PowerCap 꺼짐 = 해당 없음(판정 하나 invCapState) · 사용률 색 = 설정값 · 피크 창 ‘줄임’ 은 설정 상한과
- (점검 반복 3회차 추가) 정비 창 · 알림 — 재확인은 재확인 라우트 하나(고치기는 confirmedAt 그대로 · 버튼 = 같은 판정) · 끝남 · 지움 · 만료 창은 엣지에 history 로(지난 구간 전용 · 시한 없음 · 억제 안 함) · 창 끝 뒤 억제 점검은 창마다 · 모르는 규칙은 unknown
- (v3.8.0 추가) 디스크 배드 섹터 이력(범위 A) — 엣지가 중앙 작업을 가져가 법인 안에서 Lifecycle 로그를 읽는다 · 분류는 ID · 근거 문서가 있는 ID 만 · 판정 코어 하나(verdict.js — 시리얼 = 확정 · 로그 연속성 = 추정 · 그 밖 판단 안 함) · 가져간 작업의 보고만 저장
- (점검 반복 6회차 X 추가) 공용 게이트(fullScopeOnlyWith · requireSettingsOwner)는 쓰기 메서드에 쓰기 범위도 전체를 본다(조회 GET 은 그대로 — 소유자 GET 은 2026-11-19 결정으로 함께 막음) · 공통 계정 저장은 그 계정을 쓰는 서버를 끊지 않는다(OTP 앞 판정) · bm-storage 폼은 쓸 수 있는 키만
- (점검 반복 6회차 Y 추가) 정비 창 합 규칙은 후보 수명 안의 시간대 전환 둘레까지 본다(dstAnchors — 빠른 길 · 정확 경로 같은 함수 · 독립 격자 대조) · PowerCap ‘2시간’ 은 판정 하나(hwFacts capStateAt — 이 노드 · 엣지 사본 · 봉투 같은 상태)
- (점검 반복 4회차 추가) 7b 등록 · 키 — 키 폴더 밖은 쓰기 전에 거절(온보딩 분석 · bm-storage 저장 · 회전 — 판정 하나 onboard/placement.js keyPlacementIssue) · 허용 기능 제한은 경고 · 대상 해석이 고른 OS 등록은 누락 점검에서 ‘함대에 있음’ · 로그 공통 원인 후보는 (법인, 키) 쌍
- (점검 반복 5회차 추가) 성능 · 폴러 — 정비 창 자동 인출은 사람 인출과 같은 상한 · 알림은 대기열(받은 결과로 · 실패 재시도) · 판정기 발생 한 번 · 요청 경로 양보 · 작업 로그 간격 묶음 쓰기
- (점검 반복 7회차 추가) 정비 창 ‘창 끝 뒤 억제’ 점검 기록은 점검 묶음별로 비운다(bmusage 주기 · 파트 장애 보류 — 저장 결과도 묶음별 합) · 알림 규칙 읽기 전용 표지는 쓰기 게이트와 같은 판정
- (점검 반복 8회차 추가) 로그 보안 상위 목록은 종류마다 · 서버 상세 실행(스냅샷 · 집중 시작)은 서버 표지(데모 · 역할) · 로그 패턴 CSV 는 공용 가드
- (점검 반복 9회차 추가) 진단 스냅샷의 프로세스 사용자 이름은 관리자 판본만 원문(Top-N 과 같은 토큰) · (데모 KPI 겹침은 10회차에서 되돌림)
- (점검 반복 10회차 추가) 프로세스 행 가림 하나(bmProcScrub — 스냅샷 · 집중 표본 · 기간 비교 · 이름 칸 name) · 스냅샷 실행 표지에 OS 경로 판정
- (결정 반영 2026-11-19 추가) 소유자 GET 도 조회 ∧ 쓰기 전체 · 정비 창 지난 구간은 만든 시각부터(묘비와 대칭) · 보존 줄이기는 설정 소유자 등급(늘리기 · 같음은 그대로 · 못 읽음은 거부 쪽) · 재확인: 엣지 배포 켜기/끄기 · 중앙 켜기 · 배포 파일 확정도 소유자 등급(N1) · 소유자 경고 = 게이트 판정(N2)
- (다음 작업(2026-11-19) — 데모 표시 경로 · 엣지 봉투 정제 · 스냅샷 표지) 데모 표시 표지 하나(demoDisplayTargets — paths 는 그대로) · 봉투 대상 · 행은 아는 필드 표(publicFields.js — export ⟺ 표 시험) · 행 시각 자름 · 수신 상한 초과 too-large · 표지 auth-unresolved · demo-target · 엣지 근거 시각
- (v3.100.0 추가) 물리서버 관리(#/tools/physical-servers) — 판정은 기존 코어 재사용(idrac/physicalBoard.js) · 범위 절단은 scopeIdracServers · 못 읽음은 따로 · 보증·랙·LED 는 1차 제외
## 본문

- ⚠⚠ **물리 파트(부품) 장애 — v2.548 재설계. '확인 불가' 를 정상으로도 장애로도 세지 않고, 전이만 기록한다**
  (`partfault/` + 웹 `views/tools/PartFaults.jsx`·`partFaultText.js`. v2.547 사용자 요청 "서버 스토리지 등의
  모든 장비에 있는 물리 파트 장애가 발생하면 노티를 발생하고 체계적으로 파트 장애를 기록하는 DB 와 화면" ·
  **"엣지에서 수집해서 로컬에서 처리하고 장애만 중앙으로"** → v2.548 사용자 지시 **"이게 가능한지 검토, 다시
  설계해줘"**. 6축 조사 + 적대적 반증(7건 중 4건 확정)으로 v2.547 의 결함 9건을 찾아 재설계했다.
  사용자 선택: **전체 재설계 · 전부 엣지 판정 · 장애 + 판정한 전체 요약**):
  - ⚠⚠ **정직 기록 — v2.547 은 제(Claude)가 만든 결함 4건이 '최악의 거짓' 그 자체였다**(전부 코드 실행으로 재현):
    **F1** `redfish.js fetchInventory` 는 어떤 경우에도 던지지 않아(모든 블록이 `catch{}`, try 밖 `await` 0개)
    연결 거부에도 29ms 만에 신선한 빈 인벤토리가 오는데, 그것을 '부품 0개' 로 읽어 화면이 **초록으로 '모든 부품이
    정상'** 이라 했다. **F2** 파트 키에 법인 축이 없고 `idrac/registry.js:248·272` 가 id 를 **IP 문자열**로
    발급해(등록부에 agent 개념 0건) 두 법인의 다른 서버가 중앙 DB 에서 같은 행이 되고 한쪽 장애가 **거짓 '복구'**
    됐다. **F3** 문서는 opt-in 인데 엣지 push 가 `PARTFAULT_ENABLED` 를 안 봤다. **F4** `extract/storage.js` 의
    fru 리더가 **존재한 적 없는 자료구조**(평면 맵)를 읽어, 실제 `svcDiag.parseSpinfo` 집계 객체가 오면 없는 부품
    8개를 지어냈다. 또 v2.547 문서가 "중앙이 remoteInventory 를 판정하면 두 번 열린다" 라고 적은 것은 **이유가
    틀렸다** — 진짜 이유는 `collector/agent.js:47-57 compactInv`(지금은 `collector/compactInv.js`) 가 그때는 부품 health·serial·locator 를 **전부 빼서**
    중앙에는 판정할 데이터 자체가 없다는 것이다. 결론이 맞아도 근거가 틀리면 다음 사람이 잘못 판단한다.
  - **상태는 다섯이다** — `ok`/`warn`/`fault`/**`unknown`(못 읽음)**/**`absent`(빈 슬롯)**. 뒤 둘을 정상에도
    장애에도 넣지 않는다(v2.526 Unity SPA DIMM 24칸 중 `REMOVED` 12칸 실측 — 고장으로 세면 정상 장비에 장애 12건).
    `redfishPartState` 판정 순서: `State==='Absent'` 가 `Health` 보다 **먼저**, Health 를 못 읽으면 `unknown`,
    예측 실패는 ok→warn 만. ⚠ **`inv.health` 롤업을 쓰지 말 것**(빈 값을 OK 로 접는다) — 원소 배열에서 판정.
  - ⚠⚠ **수집 실패 ≠ 부품 0개(F1)**: `fetchInventory` 가 `inv.collections[<컬렉션>]='ok'|'failed'` 와
    `inv.reachable` 을 싣는다(**'failed' 를 사전 초기화**하고 성공 지점에서만 'ok' — `if (sysId)` 블록은 Systems
    GET 실패 시 catch 조차 안 타므로 `{}` 로 시작하면 '읽었는지' 를 말할 수 없다. 변이 검증으로 확인).
    `extract/idrac.js` 는 실패한 컬렉션의 종류를 **파트를 만들지 않고 `failedKinds`** 로 올리고, 전이는 그 종류의
    열린 장애를 **`collection-failed` 로 보류**한다(규칙 ⑥). `reachable=false` 면 `deviceOk=false`. 메타 없는
    구버전 캐시는 **전부 비어 있을 때만** 불통으로 본다(추측 최소화 — ≤30분이면 메타가 생긴다).
    팬은 Thermal 경로라 `idrac/poller.js` 가 옮겨 넣을 때 `collections.fans` 를 찍는다.
  - ⚠⚠ **키 체계(F2)**: `partKey = scope:deviceKey:kind:partId` — 장비 축은 **`deviceKey`**(iDRAC: 서비스태그 →
    UUID → 로컬 id, `DEVICE_KEY_KIND` 로 등급을 밝힌다. `remoteInventory.js:56` 이 이미 내린 판단) 이고, **법인 축은
    DB 기본키 `(agent, part_key)`** 가 담당한다. partKey 에 agent 를 넣지 않는 이유: `AGENT_NAME` 기본값이
    `os.hostname()` 이라(config.js:236) 호스트명 변경만으로 전 장애가 닫혔다 열린다. `scan.deviceOk`·`kindFailed`
    의 키도 **`agent|deviceId`**(`scan.js devKeyOf`) — deviceId 만 쓰면 한 법인의 성공이 다른 법인의 실패를 덮는다.
    스키마 v1 파일은 open 시 **DROP 후 재생성**하고 `meta.reset` 마커(at·from·to·rows)를 남겨 화면이 배지로
    밝힌다(v2.534 `capacityBasisMigration` 과 같은 판단 — 기준이 바뀐 이력은 이어 붙이지 않는다).
  - **판정 지점은 전 장비군 엣지**(사용자 선택). ⚠ 조사는 스토리지·SAN 을 **중앙 판정**으로 권했다 — 엣지 스냅샷이
    `storage/push.js:29-31 → storageEdge.js:29-31` 로 **축약 없이 중앙에 그대로 도착**하고 BIG_JSON 도 등록돼 있어
    중앙이 바로 판정할 수 있었다(실제로 돌려 정상 파트 3건 확인). 사용자가 '전부 엣지' 를 골랐으므로 중앙은
    `devicesForThisNode()`(agent 없는 장비)만 판정한다. **중앙이 위임 장비를 다시 판정하게 만들지 말 것** — 같은
    부품이 두 번 열린다. 그 대가로 **판정 규칙을 고치면 전 엣지 업그레이드**가 필요하고 구버전 엣지 법인은
    화면이 빈다 → 화면이 **버전 단위로** 밝힌다(`routes/api/partFaults.js classifyEdges`: fresh/stale/legacy/
    old-version/silent/unknown-version, `MIN_EDGE_VERSION`). 엣지 버전은 `selfRegister.js:41` 이 이미 보고한다.
  - **전송은 프로토콜 2 '장애 + 판정한 전체 요약'**(`push.js buildPayload`): 장비마다 `open[]`(상세) +
    `states{ok,unknown,absent: 키꼬리[]}` + `ok/reason/failedKinds/deviceKey`. v2.547 의 '장애만' 은 실측
    18.3KB/push 라 회선 근거가 없었고 `unknownKeys`·`unknownOmitted`·`unknownTruncated` 3단 우회를 낳았다 —
    전량이면 통째로 사라진다. ⚠ **장애 0건이어도 보낸다**(v2.517 `sendStatusOnly` 규약 — `storage/push.js:30`
    의 '0대면 POST 안 함' 결함은 v2.581 BUG-D 에 고쳤다 — v2.586 정정). 프로토콜 1 보고는 받되 **`deviceOk=false`**(닫지 않는 쪽).
  - **중앙 수신(`central/partFaultEdge.js`)은 인메모리다** — 디스크에 쓰지 않는다(전량 요약이면 12.5MB·74ms/push,
    svcmon 이 실측으로 거부한 방식). 진실의 원천은 `part-faults.db`. 재기동 직후 보고가 없으면 전이가
    `device-failed` 로 보류한다. **agent 는 인증된 값으로 덮어쓴다**(엣지가 법인 귀속을 정하지 못하게, F5).
    스토리지·SAN 은 `devicesForAgent(agent)` 에 없는 장비를 **버리고 개수를 밝힌다**(`rejected`). iDRAC 은 중앙
    등록부에 없어 검사 불가 — DB 기본키의 agent 축이 격리한다. 오래된 보고(기본 3시간)는 `deviceOk` 전부 false.
  - **v2.880 이슈 자동 등록**(`issues/autoCreate.js` · 설정 `issue-autocreate.json` · 화면 이슈 › 설정 › 자동 등록): 중앙 폴러(`poller.js runOnce`)가 `applyTransition` 직후 · 알림 전에
    `applyPartFaultIssues(tr)` 를 한 번 부른다(던지지 않음). 판정은 전이 결과 그대로 — **unknown · absent 는 등록하지 않는다** · 칸은 추출기가 실제로 보고하는
    부품만(`AUTO_SUPPORTED` — idrac/storage/sanswitch, ESXi · NIC · SFP 없음 · 테스트가 추출기 파일과 대조). 같은 `agent|partKey` 를 덮는 열린 이슈가 있으면 댓글 ·
    장비 폭주는 1건 · 하루 상한 · 키 변경(key-migrated)은 출처의 키만 바꾼다 · 해소되면 댓글 + 설정에 따라 '검토'(완료는 사람이) · 보류는 사유가 바뀔 때 댓글.
    법인은 ① iDRAC 서비스 태그 → 호스트의 vCenter(`hostVcByTag`) ② 수집 서버의 vCenter 가 하나 ③ 공용. 'replaceNotify' 를 켜면 이슈가 맡은 파트는 파트 장애
    알림에서 뺀다(기본 끔 — 사용자가 고른 '파트당 1건 즉시' 를 바꾸지 않는다). 이슈의 `origin` 은 서버 내부 경로만 붙인다(라우트 본문으로 받지 않음 — 위조 금지).
    회귀 `server/test/issuesAutoCreate2880.test.js`(변이 11/11).
  - **스위치는 `partfault/settings.js partFaultEnabled()` 하나다**(F3): env `PARTFAULT_ENABLED` > 중앙 설정
    (`partfault-settings.json`, 엣지별 off 가능) > 기본 꺼짐. 엣지는 `agent/partFaultConfigPull.js` 로 받는다.
    **엣지에서는 poller(전이·DB·알림)가 돌지 않는다** — 엣지가 스위치를 켜면 알림이 두 번 나가던 것(v2.547).
  - **탐지 지연(F7)**: `idrac/poller.js` 가 인벤토리를 갱신하면 `partfault/hooks.js onSnapshotRefreshed()` 가
    디바운스(15초) 후 엣지는 push · 중앙은 판정을 **즉시** 한다. 남는 지연은 인벤토리 주기(30분)뿐이고 그것은
    iDRAC 부하 때문에 줄이지 않는다 — 화면이 '탐지 지연 상한 = 인벤토리 주기' 를 적는다.
  - **SAN 추출기(F9, `extract/sanswitch.js`)**: 포트는 `slotPort` 키(slot 등급), **링크 없는 포트는 판정하지
    않는다**(v2.521 — 상대가 빛을 안 보내므로 낮은 Rx 는 정상, `notJudged` 로 개수 밝힘). 광량 임계·`isLinked` 는
    `healthCheck.js` 의 export 를 import 한다(숫자 복제 금지 — 테스트가 소스를 검사). **팬/PSU 는 개수만 온다**
    (`parseFruShow` → `{ok,total}`) → `partId:'all'`·`keyKind:'none'` 그룹 파트 하나. ⚠ 팬을 빼 둔 정상 장비가
    fault 로 기록될 수 있다(정직 기록 — 어느 팬인지 알 수 없다). **PDU 는 범위 밖**(F8 — 스냅샷에 상태 필드 없음,
    `SCOPES_OUT_OF_RANGE`). fru 리더(F4)는 `svcDiag` 집계 객체의 `items[]` 만 읽고 **평면 맵 호환은 만들지 않는다**.
  - **전이만 적재**(`part_state` upsert + `part_event`; 파트 3.5만~6.4만 × 48회/일 = 전량 적재 시 연 10억 행).
    **닫는 판정 6규칙**(테스트가 하나씩 고정): ① 장비 수집 실패면 닫지 않음 ② `unknown` 은 열지도 닫지도 않음
    ③ `absent` 는 `removed`/`ok` 사유 구분 ④ 목록에서 사라진 것은 `missing` 보류 ⑤ 장비 단위 ⑥ 컬렉션 단위.
    **`part_state` 를 인메모리로 바꾸지 말 것**(재기동마다 전 파트가 새 장애 = 알림 폭주).
  - **알림은 파트당 1건 즉시**(사용자 선택 — 폭주 위험을 알린 뒤 고른 방식. 임의로 묶지 말 것). 본문에서 `**`
    제거(Slack·메일엔 BoldText 없음), 순차 발송, 상한·`email:skip` 누락을 화면이 밝힌다.
  - **스캔은 장비에 접속하지 않는다**(스냅샷만). '지금 점검' 은 연타해도 장비 부하 0 이지만 폴러와 재진입 가드 공유.
    DB 는 `config.dbDir` 을 따르고 `insights/dbLocation.js MIGRATABLE` 에 등재(둘 중 하나만 하면 이력이 사라진다).
  - ⚠ **정직 기록 — 실장비에서 확인하지 못한 것**: SSH/REST 수집 경로에 따라 SAN `slotPort` 표기(`12` vs `0/12`)가
    달라 같은 장비의 파트 키가 바뀔 수 있다(추정) · `fetchInventory` 의 멤버 단위 GET 실패(루트는 성공)는 'ok' 로
    남아 규칙 ④(missing)가 받는다 · 이 현장 iDRAC 의 IP 중복 실재 여부(목 데이터라 확인 불가).
  - ⚠⚠ **적대적 리뷰(정확성·보안·정직성 3렌즈 + 반증, v2.548 같은 릴리스) 확정 13건 — 되돌리지 말 것**:
    · **S1** `putEdgeReport` 는 `owned[scope]` 를 `Object.hasOwn + instanceof Set` 으로만 읽고 devices/open/states
      의 null·문자열 원소를 건너뛴다. scope `constructor` 하나로 TypeError 가 났고 **express 4 는 async 핸들러의
      throw 를 잡지 않아 요청이 응답 없이 매달렸다**(리뷰 실측 hang). 라우트도 try/catch → 400. 새 central 수신은 같은 규칙.
    · **S2** 수신 상한은 장비 수만이 아니라 **파트 수**다 — `DEVICE_PART_MAX`(2,000)·`REPORT_PART_MAX`(50,000)·
      `SCANNED_MAX_BYTES`(32KB). 장비 1개에 키 꼬리 120만 개(16MB, BIG_JSON 이내)가 파트 객체로 펼쳐져 agent 당
      ~450MB 상주(리뷰 실측 RSS 556MB). 잘린 장비는 `ok:false`(`parts-capped`)로 **닫지 않는 쪽**, 개수는 `partsOmitted`.
    · **C1** 같은 `(agent|partKey)` 가 한 주기에 두 번 관측되면 **가장 나쁜 상태 하나**(fault>warn>unknown>ok)만 쓴다.
      등록부에 같은 서버가 IP 와 서비스태그 두 id 로 있으면 실제로 생기고, 예전엔 ok 관측이 closed·fault 관측이 updated
      를 만들어 DB 에서 닫힘이 이겨 **매 주기 열림/닫힘 + 알림 반복**이었다. `stats.duplicateObserved` 로 밝힌다.
    · **C2/H3** 오래된(3시간) 엣지 보고의 파트는 `observed` 에 넣지 않는다 — 넣으면 lastSeenAt 이 '지금' 으로 갱신
      (거짓 신선)되고 그 보고의 ok 꼬리가 그동안 열린 장애를 **닫는다**. 전이도 `deviceOk===false` 장비의 ok 관측은
      닫지 않고 보류한다(방어선 2중).
    · **C3** Systems GET 만 실패하고 Chassis 는 응답한 주기에 장비 키가 서비스태그→IP 로 **떨어지면 파트를 내지 않는다**
      (`inv.collections.system`·`keyUnstable` → `system-failed` 보류). 그대로 두면 같은 PSU 가 IP 키로 두 번째 행을
      열고 복구 뒤 그 행이 `missing` 으로 영원히 남는다. 등록부에 서비스태그가 있으면 흔들리지 않으므로 진행한다.
    · **C4** 같은 이름 부품이 둘이면 **첫 항목도** `#1`·index 등급이다 — 첫 항목만 name 으로 두면 그 키도 배열 순서에
      묶여 있는데 화면은 경고하지 않고, Members 순서가 뒤집히면 고장 부품이 ok 로 닫히고 #2 가 새로 열린다(재현).
    · **C5/H7** 보류 사유를 나눴다 — `unassigned`(그 agent 가 보고했는데 이 장비가 없음: 재배정·등록 삭제) ·
      `no-report`(보고 자체 없음) · `edge-stale` · `edge-legacy`. `transition` 은 `scan.agentsReported`·
      `scan.deviceReason` 으로 구분한다(없으면 예전대로 `device-failed`). 재배정·삭제된 장비의 장애는 **자동으로 닫지
      않는다**(보고 부재 ≠ 고침) — 관리자가 `POST /tools/part-faults/close`(adminOnly·사유·감사·이벤트 `close/manual`)
      로 닫는다. 화면 문구는 "고쳐졌다는 뜻이 아니다" 를 적는다.
    · **H1/H2/H4** 빈 상태 판정은 **엣지 행을 함께** 본다(전부 위임된 현장에서 '장비가 없다' 오판 → `edges-not-fresh`),
      KPI 의 unknown/absent 는 신선한 엣지 요약을 **합산**하고 요약 없는 엣지는 개수로 밝힌다(`edgeScanTotals`),
      자동 점검이 꺼져 있거나 마지막 점검이 주기 2배를 넘기면 초록 '정상' 대신 `stale-off`/`stale-check`(주기는 서버 값).
    · **H5** `collector/puller.js` 의 실패 경로는 **직전 상태 위에 덮는다** — 통째로 바꾸면 version 이 사라져 엣지 분류가
      '구버전' 대신 '버전 미상' 이 된다. **H6** 엣지 push 는 중앙 응답의 `centralEnabled`·`rejected` 를 읽어 '중앙이
      꺼져 있어 기록·알림되지 않는다' 를 화면이 말한다.
    · ⚠ 리뷰가 확인하지 못한 것(정직 기록): 개별 토큰의 agent 이름이 수집 서버 등록부 name 과 항상 같은지(다르면
      fresh 엣지가 '등록부에 없음' + 등록부 항목이 'silent' 로 이중 표시) · iDRAC scope 로 남의 스토리지 id 를 실으면
      수신이 받는다(자기 agent 행에 한정 — 문서화된 한계) · `openFaults` LIMIT 20,000 초과분은 전이 입력에 없다.
    · 400px 표: 긴 식별 안내는 표 아래 **각주 1회**(`tableFootnotes`)이고 행에는 `keyKindMark`/`deviceKeyMark` 짧은
      표지만 — 행마다 반복하면 셀이 세로로 길어지고(400px 실측) 1440px 에선 같은 문단이 화면을 덮는다(v2.509).
    · ⚠ **테스트 시각 결함을 이 릴리스에서 두 번 밟았다**: `mergeEdgeReports` 는 보고 시각을 `Date.now()` 로 찍는데
      테스트가 `NOW`(정시 −30분, 최대 90분 전) + 4h 를 '오래됨' 으로 썼다 — 실제 나이는 2.5~3.5h 라 **시각에 따라**
      3h 경계를 넘거나 못 넘겼다(v2.517 규약의 변형). 기준은 **모듈이 찍은 `edgeReport(agent).at`** 이어야 한다.
  - **v2.734 장애별·종류별 탭** — 묶기·집계는 `partfault/incidents.js` 하나(`GET /tools/part-faults/incidents?days=&kind=`, 웹 문구 `partFaultText.js`).
    진행 중은 `part_state` 가 진실 · 시작을 못 찾으면 '모름' · 해소 없는 끝은 '종료 기록 없음' · 키 변경은 한 건 · 종류별은 필터 전 전체 기준 · 기록 없는 종류를 0건으로 싣지 않는다.
    이벤트는 최신부터 조각 + 양보 + 상한(넘으면 coveredSince). 회귀 `server/test/partFaultIncidents2734.test.js` + 웹 `partFaultIncidents2734.test.js`.
- ⚠⚠ **베어메탈 사용률 — 대상은 `classifyFleet().bareMetal` 하나이고, 한 경로로는 다섯 지표를 다
  못 얻는다**(`bmusage/` + 웹 `views/tools/BmUsage.jsx`·`bmUsageText.js`, v2.550 — 사용자 요청
  "여기에 분류된 서버들만 CPU memory disk Network HBA 사용율을 수집하고 싶어" + 서버 분석 ›
  구분 › **Baremetal(미가상화 물리)** 스크린샷. 선택: **iDRAC + OS SSH 둘 다(되는 것부터)** ·
  **법인 단위로 켠다** · **5분 · 원시 90일 + 일롤업 5년** · **Linux + Windows 둘 다**):
  - **대상 판정을 복제하지 말 것** — `insights/fleetInventory.js classifyFleet().bareMetal` 을 그대로
    쓴다. 20줄을 복사하면 화면이 '이 서버는 베어메탈' 이라 하고 수집은 빼먹는 일이 생긴다.
  - ⚠⚠ **경로마다 줄 수 있는 것이 다르다.** iDRAC 텔레메트리(`redfish.js fetchUsage` →
    `/redfish/v1/TelemetryService/MetricReports/SystemUsage`)는 **CPU·메모리·I/O(집계)까지**이고
    **디스크·네트워크·HBA 개별 사용률은 없다** — 그것은 OS 경로만 준다. 이 한계를 화면이 말한다.
    텔레메트리는 **iDRAC Datacenter 라이선스**가 필요할 수 있어 404/빈 리포트를 `no-telemetry`·
    `empty-report` 로 나눈다(v2.493 '원인을 단정하지 말 것').
    ⚠ **메트릭 id 를 하나로 굳히지 말 것**(v2.545 후보 체인 규약) — 이 저장소에서 확인된 것은
    `SystemBoardCPUUsage`/`CPUUsage` 뿐이고 MEM·IO id 는 **Dell 문서 기반 추정**이다. 그래서
    `usedIds`(실제로 쓴 id)·`seenIds`(응답에 있던 전체)를 화면이 밝힌다 — 실장비 응답을 받으면 좁힐 것.
  - **OS 계정 저장소를 새로 만들지 않는다** — `bmstor/registry.js`(베어메탈 스토리지 등록부)를
    재사용하고 그 `mounts` 가 곧 디스크 공간 측정 대상이다. 두 벌을 만들면 `secretCarry`·SSRF 가드를
    두 곳에서 지켜야 한다(CLAUDE.md '코어는 하나다').
    ⚠⚠ **iDRAC 등록부의 `host` 에는 스킴이 붙어 있다**(`https://10.0.0.1`) — `bmstor` 는 주소만
    저장하므로 그대로 비교하면 **OS 경로가 영원히 붙지 않는다**(v2.550 실화면 검증에서 발견).
    `targets.js hostKey()` 가 스킴·포트·끝 슬래시·IPv6 대괄호를 떼고 비교한다.
  - **누적 카운터는 `rates.js` 하나가 환산한다.** Linux 의 `/proc/stat`·`/proc/diskstats`·
    `/proc/net/dev`·`/sys/class/fc_host` 는 전부 부팅 이후 누적이라 **두 주기의 차이**가 필요하다.
    ⚠ **첫 표본·카운터 리셋(음수 델타)·간격 비정상은 `null`** 이다 — 0 으로 채우면 화면이
    **'부하 없음' 이라는 거짓**을 말한다(`sanswitch/rates.js` 와 같은 규약).
    ⚠ CPU 의 idle 은 **`idle + iowait`** 다 — iowait 를 busy 로 세면 디스크 대기 중인 서버가 100% 로 보인다.
    ⚠ **속도를 모르는 회선·FC 포트의 사용률(%)을 지어내지 않는다**(`linkPct` 가 `null`) — 처리량만 낸다.
  - **Linux 는 명령 1회**로 `/proc`·`/sys` 를 전부 받아 구획 표지(`##STAT`·`##MEM`·`##DISK`·`##NET`·
    `##NETINFO`·`##FC`·`##DF`)로 쪼갠다 — 200대 × 항목 7개를 따로 물으면 왕복만 1,400회다.
    **Windows 는 PowerShell `-EncodedCommand`(UTF-16LE base64)** 다 — 셸에 넘기는 문자가 base64 뿐이라
    인용부호 이스케이프 사고가 **구조적으로 없다**. `Win32_PerfFormattedData_*` 는 순간값이라
    **첫 주기부터 값이 나온다** — Linux 와 다른 점이고 화면이 그 차이를 말한다.
    ⚠ Windows WMI 클래스는 **이 현장 출력을 본 적이 없다**(정직 기록) — 항목마다 try/catch 라 없는
    클래스는 그 항목만 빠지고, `read`/`missing` 을 화면이 그대로 보여준다.
  - ⚠⚠ **'없는 것(absent)' 과 '못 읽은 것(missing)' 을 같은 칸에 넣지 말 것**: FC HBA 가 아예 없는
    서버를 `missing` 으로 세면 화면이 '확인 불가' 라 말해 사용자가 멀쩡한 서버의 드라이버를 의심한다.
    구획 표지는 항상 출력되므로 '구획은 왔는데 0줄' 은 **구조적으로 없다**는 양성 증거다. 그래도
    '카드가 없다' 고 단정하지 않는다(드라이버 미로드일 수도 있다) — 문구가 두 가지를 함께 말한다.
  - **DB 는 '지표를 열로' 둔다**(`db.js`). 실제 계산 — 200대 · 5분 주기(288회/일):
    지표마다 한 행이면 **51.8만 행/일**(원시 90일 4,670만 행), **지표를 열로 두면 5.76만 행/일**
    (원시 90일 **518만 행**)로 **9배** 차이다. 지표 종류가 고정이라 열이 맞다(`metrics/db.js` 의
    `(metric,k,h)` 는 **지표가 동적**이라 그쪽이 맞는 것이고 여기는 다르다).
    2단 보존(원시 90일 + 일롤업 5년)은 v2.531 스토리지 증가량과 같은 판단이고, **일 롤업은 평균과
    최대를 같이** 둔다(평균만 두면 피크가 사라지고 최대만 두면 평소 부하를 모른다).
    ⚠ **`null` 지표는 평균의 분모(n)에 넣지 않는다** — 넣으면 '못 읽은 주기' 가 평균을 0 쪽으로 끌어내린다.
    하루 경계는 **한국 시각(UTC+9)** 이다(v2.531 `DAY_OFFSET_MIN` 과 같은 값·같은 이유).
  - ⚠⚠ **DB open 은 진행 중인 시도를 공유한다**(v2.550 실화면 검증에서 잡은 결함): `_tried = true` 를
    `await import('node:sqlite')` **앞에** 세우면 부팅 중 동시 호출이 `available:false` 를 받고 화면이
    "이 서버의 Node 가 **SQLite 를 지원하지 않습니다**" 라는 **틀린 원인**을 말한다. `_opening`
    프라미스를 공유하고 `_tried` 는 성패가 확정된 뒤에 세운다 — **새 DB 모듈도 같은 패턴**으로.
  - **법인 단위 opt-in, 기본 전부 꺼짐**(사용자 선택). 이 현장은 등록 서버 1,135대 · 법인 16곳이라
    전량을 한 번에 켜면 주기마다 SSH·Redfish 세션이 수백 개 열린다. 하한(주기 60초)은 서버가 강제하고
    **켠 법인만** 설정에 남긴다(false 를 쌓지 않는다). **법인 귀속이 없는 베어메탈은 기본 제외**다
    (어느 법인 부하인지 알 수 없다) — 포함하려면 명시 옵트인.
  - ⚠ **엣지 위임 서버는 중앙이 접속하지 않는다**(`remoteAgent`). 중앙은 `remoteAgent` 없는 것만,
    엣지는 자기 agent 것만 가져간다 — 이 경계를 지우면 같은 서버에 iDRAC 세션이 두 배로 열린다.
    `serverId` 가 `host:<vc>:<name>` 인 항목은 **수동 태그로 베어메탈이 된 ESXi 호스트**라
    (`fleetInventory.js:170`) iDRAC 등록이 없다 → `no-idrac` 으로 밝힌다.
    ⚠⚠ **정정(v2.961 — 사용자 보고 재현)**: '중앙은 `remoteAgent` 없는 것만' 은 **원격 수집 서버(엣지)가 iDRAC 을 맡은 서버**를 빠뜨렸다.
    엣지가 iDRAC 스캔으로 **자기 등록부**에 넣고 전력을 폴링하는 서버는 중앙에 원격 전력(수집 서버 pull — `collector/state.js setRemoteHost`)으로
    올라오는데, 그 항목에는 엣지 이름이 없고 `collectorId` 만 있으며(`idrac/service.js` 원격 항목 source `remote`), 같은 서버의 엣지 fleet 보고
    (`remoteAgent` 있음)는 `getFleetInventory` 가 이미 잡힌 원격 항목과 태그 · 호스트가 겹쳐 버린다 → 중앙이 자기 iDRAC 등록부에서 찾다가 없으니
    **'iDRAC 등록 없음'**(사용자 화면 1,157대 · 엣지 수집 1대). 고친 판정(`bmusage/targets.js resolveTargets` 한 곳): **중앙 · 출처 `remote` ·
    `collectorId` 있음 · 이 노드에 그 서버 등록이 하나도 없음**(iDRAC 등록 id · 서비스태그 · OS 계정 · 법인이 맞지 않거나 모호한 OS 등록까지 — 등록이 있으면
    ⚠ 점검 반복 1회차 D3: ‘사용 안 함’ 으로 끈 등록은 ‘이 노드가 수집할 수 있는 등록’ 이 아니다 — 꺼진 등록만 있는 원격 출처 서버는 이 위임 갈래를 탄다(주 iDRAC 폴러도 그 등록을 읽지 않는다).
    이 노드 설정의 문제라 예전 사유 그대로)이면 `edge-delegated` + `agent` = **수집 서버 등록부의 name**(`/tools/bm-usage/edges` 표의 agent 와 같은 값 ·
    엣지가 보낸 문자열이 아니다) + `vcenterId`(범위 계정은 범위 안 행만) + `delegatedBy:'collector'`. 수집 서버를 등록부에서 못 찾거나(삭제 · 이름 없음)
    등록부를 못 읽으면 **이름을 추측하지 않고** `remote-collector-unknown`(`collectorIssue` unread · not-found · no-name(등록부에 있는데 이름이 빔 — 반증 의심 2) —
    엣지 수집에도 no-idrac 에도 넣지 않는다 · 누락 점검은 '모름' · 공통 태그 판정기는 complete 거짓 · 화면은 갈래별 대수). **사유 순서**: 엣지 보고 위임 → **원격 위임** → 귀속 없음 → 법인 꺼짐 → 경로 —
    원격 위임을 법인 꺼짐 · 귀속 없음보다 먼저 둔 근거: 중앙에 등록이 없으면 중앙 설정(법인 켜기 · 귀속)을 바꿔도 중앙은 수집할 수 없고, 수집 여부는
    그 엣지 설정이 정한다(엣지 보관분 표 '엣지에서 꺼짐' → '중앙에서 켜기'). **불변식: 기준판에서 중앙이 수집하던 대상은 하나도 잃지 않는다**
    (대상에는 이 노드 등록이 필요하므로 대상 목록이 그대로다 — `server/test/bmRemoteDelegate2961.test.js` ② 가 고정(아래 반증 2차에서 768조합으로 넓힘) ·
    기준판 동치는 0ca493bc `targets.js` 와 collectorId 를 지운 입력을 24조합 대조해 차이 0). `remoteAgent` 의 뜻(엣지 fleet 보고)은 바꾸지 않았다
    (개요 · 전력 귀속 · 유령 키 · 법인 귀속이 그 뜻으로 읽는다) — bareMetal 행에 `collectorId` 를 **덧붙이고**(`/insights/fleet` 응답에서는 뺀다),
    이름 색인은 `getFleetInventory` 가 유령 키 판정과 **같은 한 번의 등록부 읽기**로 만든 열거 안 되는 속성(`remoteCollectors`)이라 대상 해석이 등록부를 다시 읽지 않는다.
    화면: '대상이 아닌 서버 — 사유별' 아래 **엣지별 대수 · 그 엣지의 보관분 상태**(엣지 표와 같은 판정) · '엣지 보관분 표로 이동'. 계정을 중앙으로 가져오지 않는다.
    **반증(2차) 반영**: **F1** — 이 노드의 iDRAC · OS 등록부를 **못 읽은 동안은** 원격 위임 갈래를 타지 않는다(`resolveTargets registryUnread` — poller 가 sourceErrors
    'idrac-registry' · 'os-registry' 와 같은 판정으로 넘긴다). 1차 판은 빈 목록을 '등록 없음' 으로 읽어 중앙이 iDRAC · OS 계정으로 수집하던 서버까지 '엣지 수집' 으로 단정했다
    (재현: idrac.json 손상 → RMT010 · 대소문자 · 공백 · 계정 없음 · 공통 태그 서버, bm-storage.json 손상 → OS 계정 · os-foreign · os-ambiguous 서버). 못 읽는 동안은 예전 사유
    그대로이고 경고문이 '엣지 수집으로 가르지 않는다' 를 말한다(가상화 호스트는 iDRAC 등록부만 본다 — OS 경로가 없다 · 재확인 R2: OS 등록부만 못 읽을 때의 경고문은 '베어메탈' 로 한정). bmstor 등록부는 프로세스 첫 읽기를 캐시하므로 OS 손상
    시험은 별도 파일(`bmRemoteDelegate2961os`). **F2** — 위임 행의 엣지 이름은 **수집 서버 등록부 name 하나로**(`targets.js canonicalAgentRef` — **전 항목에서 id 일치 먼저**, 없을 때만 name 일치(목록 앞 항목) ·
    대소문자 무시): fleet 보고 경로는 엣지 인증 이름(등록 id 가 원칙)이라 id≠name 등록에서 같은 엣지가 칩 두 개로 갈라지고 한쪽은 엣지 표에 없다고 나왔다.
    등록부에 없는 이름 · 못 읽음 · id 로 찾은 항목의 name 이 빈 경우는 받은 이름 그대로. ⚠ 정정(재확인 R1 — 재현): 첫 판은 '항목마다 id → name, 목록 순서' 라 앞 항목의
    name 이 뒤 항목의 id(그 엣지의 인증 이름)와 같으면(등록 순서 {id:x1, name:gm1} → {id:gm1, name:Warsaw}) 엣지 gm1 의 fleet 서버를 x1 칸('gm1')으로 묶었다 → id 먼저로 고쳤다.
    **별칭이 겹치지 않을 때** 정규화한 이름 = `/edges` 표 agent = 중앙에서 켜기 · 당기기 · 누락 점검의 엣지 봉투 이름이다. 겹칠 때(어떤 항목의 name 이 목록 앞의 다른 항목의
    id · name 과 같다): 그 경로들은 이름을 `findCollectorByName` 으로 풀어 **다른 수집 서버로 갈 수 있다**(⚠ 정정(결정 56~75 — 66 ①): 그 함수는 이제 **전 항목 id 정확 일치 먼저 · 이름은 유일할 때만**(둘 이상이면 null + 사유 `resolveCollectorByName`)이고
    `agentNameClash` 도 같은 순서다 — id 일치 항목 · 유일 이름 항목이 그 수집 서버가 아니거나 이름이 겹쳐 정해지지 않으면 참). 그런 위임 행에는 `agentClash: true` 를 싣고(⚠ 정정(2차 재확인): 단 그 항목과 이 수집 서버의
    정규화 URL(`collector/registry.js normalizeCollectorUrl` — 저장 normalize 와 같은 단계)이 같으면 **같은 엣지**라 겹침이 아니다 — 같은 엣지의 옛 수동 등록 + 자기등록처럼 같은 name 이
    둘이어도 당기기는 같은 엣지로 간다. 첫 판(e4248dd4)은 이 경우에도 표지를 켜 그 엣지 서버의 칩 상태 · 누락 점검 커버리지를 '모름' 으로 바꿨다(회귀 — 0b15e446 은 맞는 값).
    URL 이 빈 항목은 같은 엣지라고 단정하지 않는다(겹침 유지)), 화면 칩은 엣지 표 줄의 상태를 붙이지 않고
    '이름이 다른 수집 서버와 겹침 — 엣지 표에서 직접 확인' 을, 누락 점검은 이름으로 찾은 보관분을 쓰지 않고 '모름'(edge-name-clash)을 보인다. 조치는 수집 서버 이름을 서로 다르게.
    **F3** — 판정기 complete 가 거짓인 중앙(엣지에 맡긴 서버 · 엣지 보관분이 있음)에서 예전 용도 태그(법인 구분 없는 열쇠)는 지우지 않는다(보이지 않는 다른 법인 서버의 값일 수 있다 —
    정리 경로를 새로 만들지 않았다). 안내문을 사실대로 고쳤다(`legacyWhy` scope · incomplete — 예전 '엣지 · 단일 노드에서 정리' 는 중앙 저장소라 사실과 달랐다).
    **F4** — 가상화 호스트(ESXi, 가상화 포함 켬)도 같은 규칙: 받침 iDRAC 이 엣지 원격 전력뿐(classifyFleet 가상화 행의 `idracCollectorId` — `/insights/fleet` 응답에서는 뺀다)이고
    이 노드 iDRAC 등록이 없으면 엣지 수집(1차 판까지는 virt no-idrac). **의심 1(재현 — 고침)** — 서비스태그 없는 원격 서버는 중앙 키(`remote:<c>:<id>`)와 엣지 키(엣지 등록 id 소문자)가
    달라 누락 점검이 늘 '엣지 기록 없음' 이었다 → 위임 행에 `edgeKey`(원격 항목 serverId 가 엣지 등록 id 라는 근거 — collector/agent.js buildExport)를 싣고 그 키로 찾는다
    (주소일 수 있어 `BM_ID_FIELDS` 로 비관리자에게 가린다 · 꼴이 다르면 싣지 않아 '모름'). 불변식 시험은 베어메탈 · 가상화 호스트 · 등록부 4상태(정상 · iDRAC/OS/둘 다 못 읽음) ×
    설정 48 × 색인 4 = 768조합으로 넓혔다.
    **남은 것(고치지 않음)**: ① 법인별 서버 사용량 · 서비스 인벤토리(`corpusage/build.js ownedRowOf` — `remoteAgent` 로만 엣지 행을 고른다)는 이 서버들을
    여전히 중앙 행으로만 찾아 '못 읽음' 으로 본다(이번 변경 전과 같다 — 엣지 보관분 행을 collectorId 이름으로 고르는 것은 별건) ·
    ② 엣지 fleet 보고로만 위임된 서버(`remoteAgent` 경로) 행에는 예전처럼 `vcenterId` 가 없어 범위 계정의 사유 목록 · 엣지별 대수에 보이지 않는다(전체 범위만 —
    공통 태그 판정기의 법인 집계가 그 빈 법인을 한 법인으로 세는 기존 동작과 얽혀 있어 함께 손대지 않았다) ·
    ③ 등록부에서 지운 수집 서버의 원격 항목은 puller 의 잔류 정리(`clearStaleRemote`, 주기마다)가 지우므로 'not-found' 는 그 사이에만 보인다 ·
    ④ 식별 키 겹침 목록(bareMetalDupes)의 원격 출처 행에는 collectorId 를 싣지 않았다(겹침 판정은 예전 그대로) ·
    ⑤ 중앙 등록이 서비스태그 · id · 이름이 아니라 **주소로만** 같은 서버(예: 태그 없이 원격 항목과 같은 iDRAC 주소로 등록)는 같은 서버로 묶지 못해 원격 행은 '엣지 수집',
    중앙 행은 따로 중앙 대상이다(기준판도 그 원격 행은 대상이 아니었다 — 대상 집합 불변 · 반증 1차 normal 시나리오 RMT016).
  - **인증 실패(401/403)는 주기 수집을 멈춘다**(`util/authGuard.js` 재사용 — v2.535 규약). SSH 계정이
    틀리면 5분마다 로그인 실패가 쌓여 **계정이 잠긴다**. 멈추는 것은 자격증명 거부뿐이고(타임아웃·연결
    실패로 멈추면 일시 장애가 수집을 영구 정지시킨다), 자격증명이 바뀌면 자동 재개하며 **수동 실행은
    막지 않는다**. 정지 id 는 `<agent>|os|<key>` 다 — 키만 쓰면 한 법인의 정지가 다른 법인의 같은
    태그 서버를 멈춘다(v2.548 `(agent, part_key)` 와 같은 판단).
  - **폴러 규약 전부**: 재진입 가드(수동 실행과 **공유**) · 동시성 제한(`BMUSAGE_CONCURRENCY` 기본 32 — v2.918 사용자 결정, 이전 4: 1,000대 법인에서 동시 4 면 한 주기 약 21분) ·
    **서버당 시한이 세션을 실제로 끊는다**(`withDeadline` + `signal` — v2.417) · `startAdaptiveTimer`
    (`(getMs, fn, opts)` 순서) · prune 스로틀 `(++tick % N) === 0`(v2.453) · `ts` 단독 인덱스.
  - **대표값은 최대다**(`usage.js`) — 디스크 6개·NIC 4개인 서버의 '사용률' 은 하나가 아니고, 평균을
    쓰면 한 디스크가 100% 인 서버가 17% 로 보인다. ⚠ 최대를 뽑을 때 `null` 은 건너뛰고 **전부 null 이면
    null** 이다. 화면 각주가 '가장 높은 장치·회선 기준' 이라고 적는다.
  - **CPU·메모리는 OS 우선, 없으면 iDRAC** 이고 **어느 쪽을 썼는지 밝힌다**(`srcOf`). 조용히 고르면
    사용자가 두 화면의 숫자가 다른 이유를 모른다.
  - ⚠ **`Number('') === 0` 함정**(v2.550 초판의 실제 결함, 자체 테스트가 잡았다): 파서의 `num('')` 이
    `null` 대신 0 을 돌려줘 `DISK=D:|3|2000398934016|`(여유 공간 미상)이 **`usedPct: 100`(디스크 가득)**
    으로 계산됐다 — **오류 없이 틀린 값**이라 화면은 정상처럼 보인다. `v == null` 과 **빈 문자열을 먼저**
    본다(v2.525 `Number(null)===0` 규약의 변형).
  - ⚠ 표 머리글에 **영문 소문자를 쓰지 말 것** — `th` 가 `text-transform: uppercase` 라 '디스크 busy' 가
    **`디스크 BUSY`** 로 샜다(v2.508 규약의 재발. 스크린샷을 읽어야 보인다). `디스크 I/O`·`디스크 공간` 으로 고쳤다.
  - **전부 `—` 인 행은 '왜' 를 행이 말한다**(`missingMark` 짧은 표지) + 조치는 표 아래 **각주 1회**
    (`missingFootnotes`, v2.509 규약). 행마다 긴 문장을 넣으면 셀이 세로로 길어진다.
    ⚠ 표는 **가로 스크롤 컨테이너로 감쌀 것** — 지표 열이 8개라 감싸지 않으면 400px 에서 페이지를 밀어낸다.
  - 권한은 `tools` + **vCenter scope** 다 — 베어메탈은 법인 축이 **있으므로** 스토리지·Horizon 처럼
    403 으로 거절하지 않고 그 법인 것만 준다. ⚠ **법인 귀속이 없는 서버는 범위 계정에 노출하지 않는다.**
    DB 파일 경로는 admin 에게만(operator 는 `tools` 기본 보유 — '거부 기본값').
  - ⚠ **정직 기록 — 실장비로 확인하지 못한 것**: ① iDRAC 텔레메트리 `SystemUsage` 의 MEM·IO 메트릭 id
    ② Windows WMI 클래스 전부(특히 HBA — `MSFC_FibrePortHBAAttributes` 는 드라이버 의존) ③ 실제 서버의
    `/sys/class/fc_host` 표기. 목 데이터로 대상 해석·환산·화면·실패 경로는 확인했다. 첫 실수집에서
    `usedIds`·`read`/`missing` 을 보고 좁힐 것.

- ⚠⚠ **iDRAC 텔레메트리는 `SystemUsage` 하나가 아니다 — 리포트 목록을 열거해 있는 것만 읽는다**
  (`bmusage/parse/idracTelemetry.js` + `idrac/redfish.js fetchUsage(entry,{full})`, v2.551 —
  사용자 요청 "방금 만든 기능 개선해줘" 의 선택 ①):
  - ⚠⚠ **정정 — v2.550 이 CLAUDE.md 에 "iDRAC 텔레메트리에 디스크·NIC·HBA 개별 사용률이 없다" 고
    단정해 적은 것은 `SystemUsage` 리포트 **하나만** 본 결론이었다.** iDRAC9 텔레메트리에는
    `NICStatistics`·`FCPortStatistics`·`StorageDiskSMARTData` 같은 리포트가 따로 있다. 그 단정
    때문에 OS 계정이 없는 서버(이 현장은 그쪽이 다수다)는 네트워크·HBA 가 영원히 `—` 였다.
    **리포트 하나를 보고 '그 경로에는 없다' 고 쓰지 말 것.**
  - **id 를 굳히지 않는다**: 리포트는 **이름 패턴**(`REPORT_KINDS`)으로 찾고 메트릭은 **후보 집합**
    으로 읽는다(v2.545 규약). 장치 축은 `Oem.Dell.FQDD` → `ContextID` → `MetricProperty` URL →
    `Label` 순으로 뽑는다 — 어느 것이 오는지 확인하지 못했다.
  - **장비가 가진 전체 목록(`seenReports`)과 실제로 읽은 것(`usedReports`)을 둘 다 보고한다**
    (사용자 선택: "장비별로 무엇을 읽었는지 밝힌다"). 화면이 `telemetryNote` 로 말한다 —
    첫 실수집에서 이 현장 리포트 구성을 바로 알 수 있고, 그때 패턴을 좁히면 된다.
  - ⚠ **'이 경로에 원래 없는 것' 과 '못 읽은 것' 을 구분한다**: 그 종류의 리포트를 장비가 갖고
    있지 않으면 `absent` 다. 특히 **디스크 busy%(iostat 의 %util)는 이 경로에 사실상 없다** —
    스토리지 리포트가 있어도 SMART·상태·용량 계열이다. 그래서 `diskbusy` 를 따로 `absent` 에 넣어
    화면이 "그 값은 OS 경로만 줍니다" 라고 말한다.
  - ⚠⚠ **왕복 예산을 먼저 계산할 것**(v2.528 Unity 와 같은 함정. 실제 산수):
    장비당 `목록 1회 + 리포트 6개(동시 3) = 3배치 × 2초 ≈ 6초` 이고 200대 · 동시 4면 **300초**로
    **주기(300초)와 같아진다**. 그래서 ① **리포트 목록 6시간 캐시**(목록은 라이선스·펌웨어가
    바뀔 때만 변한다 → 정상 상태 200초) ② **주기당 목록 조회 예산**(`BMUSAGE_LIST_BUDGET` 기본 20)
    을 둔다. 목록이 없는 장비는 그 주기에 `SystemUsage` 만 읽으므로 **v2.550 과 같은 비용**이고
    값도 나온다 — 점진적으로 채워진다. 이 둘을 지우면 첫 주기가 주기를 넘겨 재진입 가드가
    다음 틱을 계속 건너뛴다.
  - **전수 모드가 실패하면 `SystemUsage` 단독 경로로 떨어진다** — 개선이 퇴행이 되지 않게.
    ⚠ 단 **401/403 은 폴백하지 않는다**(같은 결과이고 계정을 잠근다 — v2.535 규약).
  - **iDRAC 의 NIC·FC 값은 누적 바이트다** — OS 경로와 똑같이 `rates.js` 로 환산하고(코어는 하나다)
    **첫 주기는 `null`** 이다. ⚠ `next` 에 **iDRAC 카운터도 담아야 한다** — 안 담으면 매 주기가
    '첫 표본' 이 되어 네트워크·HBA 가 영원히 `null` 이다. `next` 를 OS 조건에 묶지 말 것
    (Windows 는 OS 누적값이 필요 없지만 iDRAC 카운터는 OS 종류와 무관하게 필요하다).
  - **OS 값이 있으면 iDRAC 이 덮지 않는다** — 빈 칸만 채우고 `srcOf` 로 어느 쪽인지 밝힌다.
- ⚠ **사용률 추이 차트의 y축은 0~100 고정이다**(`views/tools/bmUsageChart.js`, v2.551):
  데이터 범위에 맞추면 3~5% 구간의 잔물결이 **'거의 100%' 처럼** 보인다 — 사용률 차트에서 가장
  위험한 착시다. 처리량(B/s)만 상한이 없으니 데이터 최대에 맞추고 축에 단위를 적는다.
  · **수집이 없던 구간은 선을 잇지 않는다**(끊어진 subpath — `roomTempView.sparkPath` 와 같은 규약).
    끊는 간격은 **서버가 주는 `intervalMs` 의 배수**다(주기를 숫자로 박지 말 것).
  · **점이 1개면 선을 그리지 않는다** — 한 점을 선으로 만들면 추세가 있는 것처럼 보인다.
  · ⚠ **`seriesPoints` 는 값이 `null` 인 점을 버린다**(v2.551 자체 검증에서 잡은 결함): 남겨 두면
    빈 상태 판정이 `points.length` 만 보므로 **값이 전부 결측인데 '비어 있다' 고 말하지 못한다**
    — 차트는 비고 안내도 없는 최악의 조합이 된다.
  · **원시와 일 롤업을 같은 선으로 그리지 않는다** — 뜻이 다르다(순간값 vs 하루 평균/최대).
    기간을 바꾸면 `source` 가 바뀌고 화면이 그 사실을 말한다(`sourceNote`). 롤업에 평균이 없는
    지표(디스크·네트워크·HBA)는 평균을 **지어내지 않는다**.
  · ⚠ 지표명과 통계를 **한 줄에 두지 말 것** — 좁은 열에서 `네트워크 처리량` 이 두 줄로 깨져
    차트마다 높이가 달라진다(v2.551 스크린샷 판독에서 발견. 수치로는 안 잡혔다). 차트 그리드의
    최소폭도 **440px** 이어야 한다 — 300px 이면 1440px 에서 4열이 되어 y축 라벨이 그래프를 먹는다.
- ⚠⚠ **사용률 임계 알림은 '지속 + 억제 + 히스테리시스 + 영속' 네 개가 같이 있어야 한다**
  (`bmusage/alertRules.js`·`notify.js`, v2.551 — 사용자 선택. **기본 꺼짐**):
  200대 × 5분이면 하루 5.76만 판정이라 폭주 위험이 실재한다.
  · **지속 조건**(`alertSustainMin` 기본 15분) — 한 주기 스파이크(백업·부팅)로 알리지 않는다.
  · **재알림 억제**(`alertRepeatHours` 기본 6시간) — 같은 서버·같은 지표.
  · **히스테리시스**(`HYSTERESIS_PCT` 3) — 경계에서 떨리는 것을 해제로 보지 않는다(오르내림이
    알림을 두 배로 만든다). 해제는 **알린 적이 있을 때만** 1회.
  · **상태를 파일에 남긴다**(`bmusage-alert-state.json`) — 인메모리면 **재시작마다 전 서버가
    새 초과**가 되어 알림이 폭주한다(v2.548 `part_state` 규약과 같은 이유).
  · ⚠⚠ **`null` 은 초과도 정상도 아니다** — 판정 보류(상태를 그대로 유지)다. 정상으로 세면 지속
    카운터가 끊겨 진짜 초과를 놓치고, 초과로 세면 없는 장애를 만든다. 다만 오래 값이 없으면
    진행 중이던 초과를 끊고 **해제 알림은 내지 않는다**(복구가 아니라 **모르는 것**이다).
  · **임계가 비어 있으면 판정하지 않는다** — 0 으로 떨어지면 전 서버가 초과가 된다.
  · 감시는 **퍼센트 지표 6개**뿐이다 — 처리량(B/s)은 장비마다 정상 범위가 달라 임계를 정하지 않는다.
  · 알림 본문에 `**` 를 쓰지 않는다(Slack·메일엔 BoldText 가 없다) · 순차 발송 · 상한과 **잘린
    개수**를 밝힌다 · 위험한 것(초과)을 먼저 보낸다(상한에 걸려 해제가 초과를 밀어내지 않게).
- ⚠⚠ **표본 시각은 '주기 시작 시각' 이 아니라 '그 서버가 실제로 읽힌 시각' 이다**(v2.550.3
  `bmusage/poller.js`): 누적 카운터를 쓰는 수집기에서 주기 시작 시각 하나를 전 서버에 쓰면
  `perSecond`·`busyPct` 의 **분모(span)가 실제 경과와 달라진다**. 동시성 4로 200대를 돌면 마지막
  서버는 주기 시작보다 수 분 뒤에 읽히고, 그 offset 은 **주기마다 흔들린다**(한 대가 시한에 걸리면
  뒤 서버들이 통째로 밀린다). 재현 계산 — offset `10초→200초` 면 실제 490초를 300초로 나눠
  **63% 과다**, `200초→10초` 면 **63% 과소**, `5초→250초` 면 **82% 과다**다. **오류 없이 틀린 값**이라
  화면은 정상처럼 보인다. `Promise.all` 직후 `Date.now()` 를 찍어 `prev.at`·`row.ts`·`buildUsage(now)`
  **세 곳이 같은 기준**을 쓰게 한다 — 하나만 바꾸면 그만큼 어긋난다.
- ⚠ **두 번 시도하는 수집 경로는 세션 예산을 스스로 봐야 한다**(v2.550.3 — v2.528 Unity 와 **같은
  유형의 재발**): `bmusage/collectors/osSsh.js` 는 Linux 형식으로 읽고 실패하면 Windows 로 다시
  읽는다. 최악은 `READY(15s) + 30s + 30s = 75s` 인데 폴러의 장비 시한은 **60초**라, 그 순간
  `withDeadline` 이 먼저 던져 **두 번째 시도 결과가 통째로 버려진다**(화면에는 '시한 초과' 만 남는다).
  `SESSION_BUDGET_MS`(50초, **반드시 장비 시한보다 작게**)를 두고 각 시도를 `min(CMD_TIMEOUT, 남은
  예산)` 으로 실행하며, 남은 시간이 `MIN_SLICE_MS`(5초) 아래면 **시작하지 않고 사유를 남긴다**
  (조용한 생략 금지). 테스트가 두 숫자의 관계를 산수로 고정한다.
- ⚠ **`status`·`last` 같은 '상태 객체' 에 집계를 담아 내보내지 말 것**(v2.550.3): v2.550.1 이
  응답의 `skippedCounts`·`counts` 를 scope 로 걸렀는데 **`status.last.counts.byReason` 경로로
  같은 정보가 무스코프로 그대로 나갔다**(범위 계정이 다른 법인의 대수·사유 분포를 알 수 있다).
  scope 를 고칠 때는 **그 데이터가 응답에 실리는 경로를 전부** 찾을 것 — 한 곳만 고치면 우회로가 남는다.
- ⚠ **'전체 조회' 분기에서 파티션 키를 빠뜨리지 말 것**(v2.550.3 `usageDaily`): `key` 가 없으면
  agent 조건이 사라져 중앙이 자기 행과 엣지 행을 섞어 돌려줬다. 두 노드의 같은 서비스태그 서버가
  한 계열로 합쳐지는 종류의 거짓이다(v2.548 `(agent, part_key)` 와 같은 판단).
- ⚠ **식별 키 충돌을 조용히 두지 말 것**(v2.550.3 `bmusage/targets.js keyConflicts`): DB 기본키가
  `(agent, key, ts)` 라 두 서버가 같은 키를 쓰면 **한쪽이 다른쪽을 덮어쓴다** — 그 서버의 사용률이
  다른 서버 값으로 보이고 오류도 나지 않는다(v2.548 F2 와 같은 유형. 서비스태그가 비어 fleetId·
  serverId 로 떨어진 서버끼리 성립한다). **대상에서 빼지는 않는다**(어느 쪽을 버릴지 판단할 근거가
  없고, 빼면 멀쩡한 서버가 조용히 사라진다) — 개수·목록을 올려 화면이 말하고, 조치(서비스태그를
  채우면 해결)와 **'빼지 않았다' 는 사실**을 함께 적는다.
- ⚠ **인메모리 상태 맵은 대상 목록을 기준으로 정리한다**(v2.550.3): 서버마다 누적 카운터 배열을
  들고 있으면 등록부에서 서버가 빠져도 프로세스 수명 내내 남는다(누수). 더 나쁜 것 — 서버가
  **되돌아오면** 몇 시간 전 카운터와 비교해 `MAX_SPAN_MS` 상한에 걸려 그 주기가 통째로 `null` 이
  되고 '첫 수집' 이라고 말하지도 않는다. 매 주기 `live` 집합으로 걸러낼 것.
- ⚠⚠ **리눅스 베어메탈 통합 성능 모니터링 1단계(v2.919 예정 — 서버만) — 같은 SSH 1회에 구획을 더하고, 판정은 엣지 한 곳·USE 칸마다 code 로**
  (`bmusage/{collectors/osSsh.js,parse/linuxProc.js,rates.js,usage.js,perfCols.js,useJudge.js,hwFacts.js,perfView.js,db.js,edgePull.js}` ·
  `central/{bmUsageEdgePull.js,bmPerfSanitize.js}` · `routes/api/bmUsage.js`. 설계 `docs/design/linux-bm-perf/README.md` §3.2·§4 · 사용자 결정 2026-11-07 '8단계 전부 순차 구현'.
  회귀 `server/test/bmPerf2919.test.js`(30건 · 줄 변이 24건 중 23건 검출 — 1건(PSI 전부 absent → none)은 지금 칸 구성에서 도달하지 않는 등가 변이 · 기준판 f794b98 파일 되돌림 10/10 검출):
  - **구획**: `##STAT` 은 `/proc/stat` 전체(cpu 합계·cpuN·ctxt·intr·procs_*; cpuN 줄 수 = 코어 수) · `##LOAD` · `##PSI`(`/proc/pressure/*` — 없으면 **0줄 = absent**) ·
    `##VMSTAT`(pswpin·pswpout·pgmajfault·oom_kill) · `##SNMP`(Tcp 두 줄) · `##BLKQ` · `##SYSCTL`(화이트리스트 경로 `parse/linuxProc.js SYSCTL_PATHS`) · `##IRQ`(awk 요약 + irqbalance) ·
    `##DFI`(`df -P -i` 등록 마운트) · `##END`. 기존 `##DISK`·`##NET` 명령은 그대로이고 파서가 14열·16열을 다 쓴다. 왕복 1회·세션 예산 산수는 바뀌지 않았다.
    새 구획은 기존 구획 **뒤**에 두고 명령 전체를 `head -c OUTPUT_MAX_BYTES`(1MiB)로 감싼다 — `##END` 가 오지 않으면 `truncated`(그 뒤 구획은 missing). sshExec 4MB 상한에서 결과가 통째로 버려지기 전에 우리가 먼저 자른다.
  - ⚠⚠ **sysctl 파일을 셸 `read` 로 읽지 말 것**(이 컨테이너 dash 실측): dash 는 1바이트씩 읽고 sysctl 정수 파일은 오프셋 0 이 아니면 EOF 라 `swappiness 60` 이 `6` 으로 읽혔다(오류 없이 틀린 값). `grep -H ''` 한 번으로 읽는다.
  - ⚠ **원시 idle 은 `idleRaw`** — `idle` 이름은 기존 규약(idle+iowait)이 쓴다. 분해 필드로 덮으면 cpu_pct 와 분해가 서로 다른 idle 을 쓴다(자체 실측에서 잡았다).
  - **absent vs missing**: 구획 표지 미도착 = missing · 표지는 왔는데 빈 줄만 = absent · 줄은 있는데 파싱 실패 = missing(`readSection`). 판정 칸 code 는 `ok|warn|bad|none(absent)|missing|nopath(경로 없음)` 이고
    none·missing·nopath 는 병목·포화·오류 판정에 넣지 않고 **따로 센다**.
  - **열**: 새 지표 열 28개는 `perfCols.js PERF_COLS` 하나가 계약이다(자원·USE 칸·judged). 이력·최신값은 열 그대로, 일 롤업은 `<열>_max` 만(포화·오류는 피크가 뜻이다).
    최신값 전용: `os_at`·`idrac_at`(그 경로의 **마지막 성공** — 이번에 못 읽었으면 COALESCE 로 지킨다) · `detail_json`(장치별 — 디스크·NIC 각 32 상한) · `tuning_json`(sysctl·THP·governor·hugepages·blkq·irq).
    JSON 열은 64KB 를 넘으면 잘린 JSON 대신 `{truncated:true}`. 열 추가는 `migratePerfColumns`(ALTER ADD COLUMN · 멱등) — 기존 DB 와 새 DB 가 같은 경로다.
  - **rates**: 첫 표본·리셋(음수)·간격 비정상은 null(기존 규약). I/O 0건 간격의 await·보낸 세그먼트 0 의 재전송률은 null(지어내지 않는다). 대표값은 장치 중 최대(maxOrNull) ·
    드롭·오류는 **물리 NIC 만**(veth·bridge 드롭은 회선 드롭이 아니다). 오류·드롭·OOM 은 ‘연속 증가 주기 수’(streak)를 `_prev` 에 들고 간다(null 은 판정 보류 — 끊지 않는다).
  - **판정 코어는 `useJudge.js` 하나**(웹이 복제하지 않는다): 기준값은 `settings.perf`(이 노드 설정 · `PERF_DEFAULTS` — ‘추정’ 값은 주석에 그렇게 적었다)이고 API 가 내려준다.
    ‘병목’ = 한 자원의 세 칸 중 둘 이상 bad · ‘포화’ = S bad · ‘오류’ = E bad · 증가분 > 0 → warn, `errRepeatBad` 주기 연속 → bad. 판정 한 줄(`line`)도 이 노드가 만들고 중앙은 그대로 전한다.
    ⚠ `perf` 는 중앙 배포 키(`DISTRIBUTED_KEYS`)에 넣지 않았다 — 넣으면 배포 서명이 바뀌어 구버전 엣지가 영원히 ‘적용 대기’ 다(전 엣지가 이 판 이상일 때 넣는다).
  - ⚠⚠ **하드웨어 축·교차 판정은 이미 가진 데이터만**(`hwFacts.js` — Redfish 호출 0): 전력 W(idrac/db latest) · cap(인벤토리 powerCap) · 흡기·CPU(sensorStore) · DIMM·SMART 예측·SEL(인벤토리) ·
    부품 장애(partfault openFaults — DB 가 없는 노드에 파일을 만들지 않는다). **받지 않는 값**(스로틀 · ECC 정정 수 · SMART 재할당 · NIC CRC)은 null → missing 이고 교차 ④ 는 단정하지 않는다.
    교차 판정은 커버리지 `both` 일 때만, ‘후보’ 로만 말한다. 커버리지는 두 경로 마지막 성공이 신선도 한계(주기 × 3, 최소 15분) 안인가로 정한다.
  - **엣지 봉투·정제**: 봉투에 `perf`(판정 항목 — 근거·장치별·튜닝·하드웨어 사실 포함) · `perfThresholds` · `perfCols` 를 싣고 행에서 JSON 문자열 열을 뗀다. 중앙은 `central/bmPerfSanitize.js`
    화이트리스트(아는 필드만 · enum 밖 code 는 missing · 장치 32 · 문자열 상한)로 담고 새 수치 열은 수로 좁힌다(기존 9개 열은 예전 계약 그대로 원시값).
  - **API**: `GET /tools/bm-usage` 에 `perf`(code 표)·`perfThresholds`·`perfDefaults`·`perfCols` 추가(기존 필드 불변 — 행의 JSON 열만 뗐다). 서버 1대 상세는
    ⚠ **`GET /tools/bm-usage/perf/:key`**(설계 지시는 `/tools/bm-perf/:key` 였다 — 새 첫 세그먼트는 `auth/toolAccess.js` 도구 매핑 밖이라 ‘베어메탈 사용률’ 을 거부당한 사용자도 읽게 된다. 같은 도구의 하위 경로로 두었다).
    scope 교집합 · 범위 밖·귀속 없음·없는 키 404 · 엣지 위임 서버는 보관분(엣지 판정) 그대로 · `memoJson` + 범위 서명 + 역할 + 마지막 수집 시각. `memoJson` 은 계산 결과의 `__status`(≠200)를 그 상태로 보낸다(캐시 경로 404).
  - ⚠⚠ **반증(review-s1) 반영 — 되돌리지 말 것**(회귀 `server/test/bmPerf2919Review.test.js`):
    · **D1** 출력이 잘리면(##END 미도착) **마지막 구획을 통째로 버린다**(cutSections — 숫자 중간에서 잘린 io_ticks 를 카운터로 쓰면 다음 주기 가짜 100% 가 원시·일 롤업에 남는다) ·
      기존 구획(MEM·DISK·NET·NETINFO·FC·DF)에도 `head -n (상한+1)`(DISK 10,000줄) — 넘으면 linesCapped · 전체 `head -c` 는 `EXEC_MAX_OUTPUT − 256KB` 이고
      구획 상한 × 줄 최대 바이트(가정)의 합(`SECTION_BYTES_SUM`)보다 크다(테스트 고정). 1단계 초판의 1MiB 상한은 예전 다섯 지표를 퇴행시켰다.
    · **D2** 엣지 봉투는 `ENVELOPE_MAX_BYTES`(기본 8MB · 중앙 16MB 의 절반) 안으로 — 넘치면 성능 상세 → code 표 → 전부 제거 순으로 빼고 `perfTruncated` 로 밝힌다. 다섯 지표 행·대상은 언제나 남는다.
    · **D3** 중앙 정제가 엣지 시각(ts·osAt·idracAt·detail.at·tuning.at·hw 시각)을 수신 시각으로 자르고 원본은 `edgeTsRaw`(`util/clampEdgeTs.js` — corpUsage 와 같은 함수).
    · **D4** 행이 신선도 한계(API `freshMs`)를 넘으면 cpu·mem·disk·net 칸은 `stale`(판정에 넣지 않고 따로 센다 · 판정 ‘오래됨’). 인벤토리 캐시는 `inventoryFreshMsFor`(주 폴러 인벤토리 주기 30분 × 4 와 freshMs 중 큰 값) 안일 때만 iDRAC ‘읽음’.
    · **D5** 경로가 있는 칸 중 판정한 칸이 `minJudgedPct`(기본 50 — 추정) 미만이면 ‘정상’ 대신 ‘대부분 못 읽음’(partial). 판정 한 줄은 ‘읽은 칸 j/a’ 를 늘 붙인다.
    · **D6** `migratePerfColumns` 는 실패를 콘솔 오류로 남기고 `migrateError` 를 insertUsage 결과·dbStatus·폴러 `_last.dbMigrateError` 로 올린다. 적재는 **실제로 있는 열만** 쓴다 —
      기존 db 모듈은 열기 실패를 ‘DB 없이 동작’ 으로 두는 관행인데, 열 하나 때문에 DB 전체를 끄면 다섯 지표까지 멈추므로 그 열만 빼고 계속한다.
    · **D8** 명령 앞 `export LC_ALL=C;`(한국어 로캘의 번역된 df 머리글).
    · 미룬 것(D7·D9~D15)은 설계 README §6 의 11번.
- ⚠⚠ **리눅스 성능 3a(v2.922 예정 — 서버만) — 저장은 시간 단위 파일 · 보존은 파일 삭제 · 예전 표는 ‘옮기기 → 행 수 대조 → 삭제’ · 피크는 같은 세션 1초 창**
  (`bmusage/{monthStore,monthMigrate,peakWindow,samplerSpec,deviceRows,trendWindow,trendQuery,portCompare,portMap}.js` · `db.js`(메인 = 최신값·장치 목록·bm_meta) ·
  `routes/api/bmUsage.js`(`/tools/bm-usage/perf/:key/history|devices|ports` · `PUT /tools/bm-usage/port-map`) · `routes/collector.js`(`/bm-usage/trend|devices|nics`) ·
  `central/bmUsageEdgePull.js pullBmTrend`. 설계 README §4.4 · PROFILES §6·§8~§12. 회귀 `server/test/bmPerf2921{,Migrate,Cvp,Size}.test.js`):
  - **파일**: 5분 원시 `bm-usage-YYYY-MM.db`(30일 — 실효는 min(store.rawDays, rawRetentionDays)) · 1시간 `bm-usage-1h-YYYY-MM.db`(365일) · 1일 `bm-usage-1d-YYYY.db`(**연 파일** — 5년 창이 6개) ·
    장치 5분 `bm-usage-dev-YYYY-MM.db`(14일) · 장치 1시간 `bm-usage-dev1h-YYYY-MM.db`(90일). 달·해 경계는 포탈 시각(util/dayKey). **보존이 같은 것끼리 파일을 나눈다** —
    한 파일에 단계를 섞으면 5년 뒤에야 지울 수 있고 그 사이 수천만 행을 DELETE 해야 한다(설계 문장과 다른 결정 — 이유는 monthStore 머리말).
    보존: 기간 끝 ≤ 기준이면 **파일 삭제**(-wal/-shm 포함 · 쓰는 중 pin 이면 다음으로) · 경계 기간만 청크 DELETE. ⚠ 디스크는 최대 한 기간 더 남는다(정직 기록).
  - **조회**: ATTACH 대신 파일별 핸들(진행 중인 open 공유 `opening` Map · LRU `BMUSAGE_MONTH_MAX_OPEN` 24 · pin) · **조회당 파일 10개 상한**(ATTACH 상한과 같은 값 — 넘으면 최근 10 + `filesCapped`) ·
    없는/못 연 기간은 `missingPeriods`(그 기간 없음)로 밝히고 나머지로 계속. 조회는 파일을 만들지 않는다.
  - **적재**: 원시 INSERT OR IGNORE + 새로 들어간 행만 1시간·1일 upsert(합·개수·최대 · null 은 개수 제외 · 피크는 더 클 때만 값과 시각을 같이) · 파일마다 트랜잭션 1회(안에 await 없음).
    1일 표는 예전 모양 + 모든 지표의 합·개수 + 피크. **1초 샘플은 DB 에 없다**(1초 해상도 표가 없다 — 창 표본은 집계 뒤 버린다).
  - ⚠⚠ **마이그레이션(위험한 수정 — 순서를 테스트가 고정)**: 메인 파일을 여는 순간 상태(bm_meta `migrate.v2922`)를 정한다(예전 표에 행이 있으면 copy-raw) —
    copy-raw(rowid 순 청크 → 월 파일 IGNORE + 1시간 롤업은 **파일별 `_mig` 커서를 같은 트랜잭션에서** 올려 재개해도 한 번만) → copy-daily(사본 표 usage_daily_mig — IGNORE) →
    verify(달·해마다 예전 행 수 ≤ 사본 행 수 — 지우기 전) → delete(시작 시 최대 rowid 이하만 청크) → done. 청크마다 시간 기준 양보 · 폴러 틱이 기다리지 않고 잇는다.
    실패면 failed(1시간 뒤 재시도 · 최대 3회 · 대조 실패면 커서 0 부터). **그동안 읽기는 예전 표가 그 구간의 원본**(readRule) — historyRollup 의 ‘원본 폴백 금지’ 는 롤업 대신 원시를
    읽는 것이라 이것과 다르다. 1시간 롤업이 아직 없는 구간은 원시로 메우지 않고 결측 사유 `migrating`. 옮기는 동안 원시·롤업 파일 보존은 멈춘다(대조 전에 사본을 지우지 않게).
    ⚠ 메인 파일 크기는 VACUUM 전에는 줄지 않는다(지운 자리는 메인 파일 안 빈 페이지 — 운영 VACUUM 은 docs/SETTINGS.md 부록 A-2).
  - **장치별**: 물리 디스크·dm/md·물리 NIC·bond(가상 NIC·loop·ram·zram·sr 제외) · 파티션 I/O 는 `store.partitionIo` 옵트인(part 표시 · 대표값에서 뺀다) · 상한 `store.deviceMax`(32 — 물리 → md → dm → 파티션 순,
    한 종류가 상한을 다 차지하지 않게) · 넘은 수는 최신값 `dev_over` + 노트. 장치 목록(usage_devices)은 처음 본 순서 `ord` 가 색 순서(바뀌지 않는다). 마운트는 일 롤업만.
  - **피크 A 안**: 본 명령 뒤 **같은 세션**에서 `/proc/stat`·`/proc/diskstats`·`/proc/net/dev` 를 1초 간격 N+1 번(`store.peakWindowS` 10 · 0 이면 끔) — 세션 예산(50초)에서 남은 시간으로
    줄이고(2초 미만이면 0) 행에 `peak_window_s` · 노트. 시각은 원격 /proc/uptime 간격 + 이 노드 시계. `peak_src`: window10 | sampler | psi | none.
    ⚠⚠ **주기 예산 자동 맞춤(v2.922 메인 지시 — `bmusage/peakPlan.js`)**: 창은 서버마다 수집 시간을 늘려 1,000대 · 동시 32 에서 한 번 도는 데 주기보다 오래 걸렸다.
      ⚠ 정정(반증 D2): 타이머는 **실행이 끝난 뒤 재무장**한다(util/adaptiveTimer) — 틱을 건너뛰는 것이 아니라 **실제 간격 = 실행 소요 + 주기**로 늘어난다
      (예: 실행 6.9분 + 5분 ≈ 12분). 추이(trendWindow.gapsOf)는 기대 간격 × 2(5분 주기면 10분)를 넘는 빈틈을 결측으로 끊으므로 **다섯 지표의 5분 추이까지 전부 결측**이 된다.
      매 주기 예상 실행 소요 = max(1, 대상 ÷ 동시성) × (서버당 기본 소요 + OS 비율 × 창) 가 주기 × `store.peakCycleRatio`(0.7) 를 넘으면 창을 10 → 5 → 3 → 0초로 줄인다
      — 그러면 예상 간격(실행 + 주기, `expectedPeriodMs`) ≤ 주기 × 1.7 < 결측 경계(주기 × 2). 비율 상한은 0.95(1 이상이면 이 보장이 깨진다) —
      `peakWindowS` 는 상한(줄이기만) · 기본 소요는 직전 주기 실측(서버별 소요 − 실제 창, 평균), 없으면 보수적 8초(추정) · 결정은 `_last.peakPlan`·`bmUsageStatus().peakPlan`(수집 건강 ⑫) · 행 노트와 `peak_window_s` 에 실제 값.
      **이 맞춤을 지우거나 상한 대신 결정값을 그대로 쓰지 말 것**(회귀 `server/test/bmPerf2921Plan.test.js` — 변이 11/11).
    B 샘플러: `store.peakSampler` 옵트인일 때만 `##SAMPLER`(고정 경로 · 없으면 absent) · 형식 v1 · 기대 sha256(`store.peakSamplerSha256`)이 없거나 다르면 unverified(값을 쓰지 않는다) — **배포 기능 없음(7단계)**.
  - **D7**: `##BLKQ` = `grep -H ''` 한 번(+ 가상 장치 거르는 grep) · 물리 → md → dm 순 · 상한 `store.blkqMax`(64) · 자르기 전 수는 tuning `blkqTotal`.
  - **D13**: `latestUsage()` 기본은 JSON 열 없는 판본 · 판정 소비처(주 조회·상세·엣지 봉투)만 `{ json:true }`.
  - **추이 API**: 해상도 auto(2일 5분 · 60일 1시간 · 그 위 1일 · 보존 밖이면 한 단계 위 · 장치는 1일 없음 · 마운트는 1일만) · 평균/최대/피크/피크 시각 · 결측 구간(기대 간격 2배) · 기준선(settings.perf) ·
    점 상한 6,000(넘으면 truncated) · 지표·종류·장치 이름은 화이트리스트. 엣지 위임 서버는 엣지 대행(보관 안 함 · 정제 · 최소 엣지 2.922.0). scope 교집합 404 · memoJson + scopeKey + 역할 + 마지막 수집 시각.
  - **CVP 대조(서버 쪽)**: 후보는 `cvp/hostMatch.js matchUplinks` **하나**(v2.920 업링크 매칭 — 별칭·리눅스 NIC 이름을 받게 넓혔다 · 구분자 있는 이름 매칭 결함 수정) · 수동 매핑 `bmusage-portmap.json`
    (admin · 원자 쓰기 · 손상 보존 후 저장 거부 · 감사 로그 · 범위 계정은 자기 법인 CVP 로만 — 안 보이면 404, 보이는데 다른 법인이면 403) · 상태 no-cvp · no-mapping · candidate · no-counters · stale · mapped ·
    대조 ⑤ 는 창(끝 시각·길이)이 20% 안일 때만, 기준 `store.portTolPct` 5%. LLDP·MAC 은 만들지 않았다.
  - **행 크기 실측**(설계 §4.4 정정): 원시 655B · 1시간 1,110B · 1일 1,147B · 장치 5분 213B · 장치 1시간 296B → 1,000대 약 25GB(보존 정확) · 최악 42.7GB(표 — 설계 README §4.4 · 선택지별 크기).
  - ⚠⚠ **반증(review-s3a) 반영 — 되돌리지 말 것**(회귀 `server/test/bmPerf2921Review.test.js` · `bmPerf2921CvpRecv.test.js`):
    · **D1** port-map 쓰기는 `inUserWriteScope` 를 **조건 없이**(조회 밖 404 → 쓰기 밖 403) · 법인 CVP 검사는 `!isFullReadWriteScope` 일 때 · PUT/DELETE 한 함수(`portMapWrite`) · 실제 라우터 테스트(조회 무제한 + writeVcenters).
    · **D3** 중앙 CVP 정제는 12칸 표본을 12칸으로(구 엣지 10칸은 10칸) · 10칸 표본은 port_latest 드롭을 덮지 않는다 — 실제 수신 라우트로 시험.
    · **D4·D5** 원시와 롤업은 다른 파일이라 원시 트랜잭션에 ‘보정 대기’(`_pend` — agent·key·시간 버킷)를 남기고 롤업이 모두 성공하면 지운다 · 남은 대기는 매 틱
      `repairRollups` 가 **원시에서 그 버킷을 다시 집계해 교체**(1일은 legacyMaxTs 뒤 행만 — 예전 일은 사본 표) · 마이그레이션은 보존 안 행의 버킷을 전부 대기로(라이브 선행 이중 계수 없음 m3)
      · 보존 밖 행은 **agent 별 커서**(m1) · 경계(rawCopyFrom·hourlyFrom)는 정시로 맞춰 고정 · 대조에 1시간 표본 수(예전 행만 있는 시간 = 같음 · 경계 시간 ≥).
    · **D6** 마이그레이션 시도 횟수는 재시작하면 0 부터 · 다 쓴 뒤 6시간이면 다시 · 옮기는 중·실패 대기 중에는 예전 표 정리와 원시·롤업 파일 보존을 멈춘다 · 상태(다음 재시도)는 `_last.migration`.
    · **D2** 타이머는 실행 뒤 재무장 — 간격 = 실행 + 주기(`peakPlan.expectedPeriodMs`) · 자동 맞춤이면 간격 ≤ 주기 × 1.7 < 결측 경계.
    · **D7** hostMatch 경계 보강(cvp.md v2.922) · **D8** 1일 추이도 missingPeriods·filesCapped · **D9** 롤업 peak_src = 피크를 낸 행의 출처(섞이면 mixed) ·
      **D11** 5분 추이는 필요한 열만 · 파일 행 수 상태는 10분 캐시(낡으면 지난 값 + stale, 뒤에서 다시 센다) · 마이그레이션 청크 500 · **D12** 피크 노트는 원인을 단정하지 않는다 ·
      **D13** 샘플러 머리 줄 sha256 은 자기 신고 값(설정값과 같아도 위조 방지 아님 · 미래 시각은 형식 오류) · **D14** iDRAC 통합 추이가 원시 보존 밖 구간을 `cpuHistoryNote` 로 밝힌다 ·
      **D15** 포트 대조는 CVP 도구 접근이 있어야 포트 값을 준다(없으면 ‘권한 없음’) · 비관리자에게 포트 설명 주소 가림 · **D10** 은 기록만(README §6-14).
  - ⚠ **정직 기록**: 표본은 커널 문서 형식 + 이 개발 컨테이너(커널 6.18 · dash) 실행 출력이다 — 이 현장 Rocky 9 / RHEL 8 베어메탈 출력은 보지 못했다. `/proc/interrupts` 의 NIC 큐 이름 패턴 ·
    PSI 유무 · `/etc/tuned/active_profile` 존재는 첫 실수집에서 `detail.sections`·`tuning.sections` 를 보고 좁힌다. 화면(2단계)·월 파일/3단 보존/장치별 이력(3단계)·진단 스냅샷(4단계)은 아직이다.
- ⚠⚠ **리눅스 성능 4단계(v2.923 예정 — 서버 + 화면) — 튜닝 · 용도는 ‘사실은 엣지 · 판정은 응답 노드’, 장애 기록은 새 수집 없이 partfault 재사용, 스냅샷은 상수 명령 1회**
  (`bmusage/{parse/linuxFacts.js,tuning/{sources,catalog,judge,overrides}.js,profiles/{rocky9-base,airflow,gpdb,index,match}.js,opsView.js,snapshot/{command,run}.js}` ·
  `routes/api/bmUsage.js`(`/perf/:key/tuning|profile|faults|snapshot|snapshots[/:id]` · `/profiles` · `/faults` · `PUT /purpose` · `PUT /tuning/overrides`) · `routes/collector.js`(`/bm-usage/snapshot(s)`) ·
  `central/bmUsageEdgePull.js runEdgeSnapshot · pullEdgeSnapshots` · `insights/fleetTags.js purposes`. 설계 README §4.1·§4.3 · TUNING-SOURCES · PROFILES §1~§5·§7.
  회귀 `server/test/bmPerf2923{Tuning,Profiles,Facts,Snapshot,Ops}.test.js` · 웹 `bmOpsText.test.jsx`):
  - **수집 구획(같은 SSH 1회 · 읽기 전용 · 상수 조각 `linuxFacts.js FACT_SHELL`)**: `##OSREL`(os-release ID · VERSION_ID · PRETTY_NAME + PAGE_SIZE + getenforce + logind RemoveIPC **명시 설정만**) ·
    `##UNITS`(running 서비스 + 실패 수 — `systemctl` 이 없으면 아무것도 내지 않는다(absent). ⚠⚠ **정정(반증 R7)**: 초판 문서는 ‘wc -l 이 0 을 지어내던 것을 막았다(이 컨테이너 실측)’ 고 적었지만
    그것은 systemctl 이 **없는** 경우만 막았다 — 이 컨테이너는 systemctl 이 **있고 실패**(rc=1 · ‘Failed to connect to bus’)해 여전히 `failed=0` · 빈 목록을 지어냈다(반증 재현 · 거짓 정상 · 거짓 적합 · 거짓 권고로 샜다).
    이제 두 호출의 **종료 코드**를 보고 성공했을 때만 `running=ok` · `failed=<grep -c>` 를 내고, 실패면 `running=rc<n>` · `failed=rc<n>` → 파서가 그 칸을 null(확인 불가). 가짜 systemctl(실패 · 성공 · 3초 시한)로 실제 셸에서 고정(Facts 테스트)) ·
    `##PORTS`(ss -ltn 로컬 포트 — `-p` 없음) · `##PROCS`(**comm 만** · 커널 스레드(‘/’ 든 이름) 제외 — 인자 · 환경 금지) · `##ACCT`(고정 이름 `DETECT_ACCOUNTS` 의 존재만) ·
    `##KARGS`(/proc/cmdline 화이트리스트 키만 — root= · rd.* 는 싣지 않는다) · `##SOFTNET`(앞 세 열만 — 원문 13열이면 1,024코어에서 D1 바이트 산수를 넘겼다) · `##NETQ`(물리 NIC 의 tx_queue_len · 큐 수 —
    셸 글롭으로 세어 프로세스를 띄우지 않는다) · `##XFS` · SYSCTL 14키(G1 요구값 · netdev_budget) · BLKQ `read_ahead_kb`. 바이트 산수(SECTION_BYTES_SUM < OUTPUT_MAX_BYTES < EXEC_MAX_OUTPUT)는 그대로 테스트가 고정.
  - **튜닝 열 상한**: 감지 목록이 커서 64KB 를 넘으면 예전 규약은 `{truncated}` 로 **sysctl 까지 잃었다** — `usage.js tuningCol` 이 목록(procs → units → ports …)부터 null + `trimmed` 로 빼고 다시 잰다.
  - **엣지 봉투는 감지 목록을 관찰 대상만**(`profiles/index.js ENVELOPE_WATCH · compactTuningForEnvelope`): 1,000대 × 프로세스 512 · 유닛 256 원목록이면 봉투 8MB 상한을 넘겨 **전 서버의 USE 근거까지 빠진다**(fitEnvelope).
    ⚠ 프로파일이 새 이름 · 포트를 보게 되면 ENVELOPE_WATCH 에도 더할 것 — 테스트가 ‘원목록 감지 = 줄인 목록 감지’(튜닝 26 · 프로파일 점검 · 요구값까지)를 대조한다. 중앙 정제 `tuningFactsOf` 화이트리스트에도 새 필드를 넣는다.
  - **튜닝 판정(`tuning/judge.js`)**: 상태 `advise · ok · info · unknown` + 사유 code(웹 문구 1:1). ⚠⚠ **확인 불가 ≠ 불일치** — 값이 없으면(구획 missing → notRead · 구획은 왔는데 값 없음 → notPresent) 권고로 세지 않는다.
    장치 · NIC 항목은 장치마다 판정하고 가장 나쁜 것(권고 > 확인 불가 > 적합 > 참고). **역할 권장값의 근거는 DB 열뿐** — 다른 역할에 DB 전제 값(TuneD · governor · swappiness 10 · THP madvise · HugeTLB)을 두지 않았다(권장 없음 · 참고).
    우선순위 **기능 프로파일 > 역할(관리자 덮어쓰기 법인 > 전체 > 기본) > OS** — 화면이 누가 정했나(by)를 적는다. 덮어쓰기는 `overridable`(같다/다르다 판정) 항목만 · 파일 `bmusage-tuning.json`(원자 쓰기 · 손상 보존 ·
    util/settingsLoadError 등록 — 손상 · 보존본만 남음이면 판정도 저장도 503 settingsUnreadable: 덮어쓰기를 무시한 판정을 정상처럼 보이지 않게).
  - ⚠ **판정 위치**: 튜닝 · 용도는 엣지가 판정해 보내지 않는다(현재값 사실만) — 응답 노드가 그 노드의 덮어쓰기 · 용도 태그로 판정한다. v2.548 ‘중앙이 엣지 판정을 다시 하지 않는다’ 와 충돌하지 않는다(다시 하는 판정이 아니다).
    그 대가로 엣지 자신의 화면에는 중앙의 용도 태그 · 덮어쓰기가 없다(정직 기록).
  - **용도 프로파일**: 파일 1개 = 프로파일 1개(rocky9-base · airflow · gpdb) + 등록부 · 카탈로그 테스트(출처 id · 등급 · 출처 없으면 ○ · catalogId). Ubuntu · Windows · Hadoop 은 **만들지 않았다**(감지 규칙도 없음 — 매트릭스 ‘프로파일 없음’).
    감지: Airflow 는 유닛 `airflow*` · comm `airflow` 가 강한 단서(계정 · 8080/8974/8793 포트만으로는 아님) · GPDB 는 gpadmin + (postgres 또는 5432/6000대). **수동 태그가 덮는다**(fleet-tags.json `purposes` — 기존 tags 를 보존 · 비면 예전 모양).
    점검 결과 `ok · warn · bad · unknown · notCollected · info` — CLI · HTTP · SQL · airflow.cfg 가 필요한 점검은 **미수집**(정상으로 세지 않는다 — 이 단계는 앱 명령을 실행하지 않는다). gpdb 의 NIC/RAID 점검은 USE code 그대로.
  - **장애 기록(새 수집 없음)**: 라우트 `computeIncidents`(partFaults.js — 같은 30초 메모) → `opsView.incidentsForServer`(scope idrac · agent 축(hwFacts 와 같은 규칙) · 서비스 태그 또는 등록부 id) → 요약 5칸은 code 를 세기만.
    part-faults 도구 접근이 없으면 내용 없이 ‘권한 없음’(v2.922 D15 와 같은 판단) · 비관리자는 `maskIncident` · SEL/LC 는 이 노드 인벤토리가 있는 서버만(엣지 위임 서버는 중앙에 목록이 없다).
  - **진단 스냅샷** — 규약 · 테스트는 `security-api.md` v2.923. 보관은 메인 bm-usage.db `bm_snapshots`(7일 · 실행 때 정리 · 보존 DELETE 허용 목록에 유계 사유) · 설정 `snapshot.{dailyCorpMax 20 · topN 10 · dmesgLines 50}`(추정 시작값 · 배포 키 아님).
  - ⚠⚠ **표지 위조(반증 R1 — 4단계가 연 새 경로)**: `##PROCS` 는 프로세스 이름(comm — 아무 사용자나 정한다)을 줄 머리에 내보낸다. 비특권 사용자가 ‘##MEM’ · ‘MemTotal: 9 kB’ 이름의 프로세스를 띄우면
    예전 `splitSections`(trim 뒤 아무 표지 · 이미 본 구획 재개방)가 MEM 구획을 그 이름들로 덮어 **가짜 메모리 100%** 를 만들고 PROCS 를 비웠으며, ‘##END’ 이름이면 잘림 보호(1단계 D1)까지 꺼졌다(이 컨테이너 재현).
    이제 ① `splitSections(text, { order: LINUX_SECTIONS })` — 줄 머리 그대로 정확 일치 · 명령의 표지 순서에서 **지금보다 뒤의 표지만** · 이미 본 표지는 다시 열지 않는다(스냅샷 파서도 같은 규칙 — R6)
    ② 비특권 입력이 줄 머리에 오는 구획에 고정 접두(`PROCS` `p:` · `UNITS` `u:` · 스냅샷 `DMESG` `d:`) — 파서가 벗기고 접두 없는 줄은 버린다. 전수 점검 결과는 `linuxFacts.js FACT_PREFIX` 주석
    (PORTS · ACCT · KARGS · SOFTNET · OSREL · NETQ · XFS · 기존 NETINFO · FC · DF · HOST 는 줄 머리를 root · 커널 · 고정 형식이 정한다). ⚠ 새 구획을 더하면 `LINUX_SECTIONS` 순서에 넣고, 줄 머리를 누가 정하는지 먼저 본다.
    회귀: 실제 셸 + 실제 shapeLinux 에 ‘##MEM’ · ‘##END’ 이름 프로세스를 띄워 MEM 실제값 · PROCS · 잘림 판정을 대조(Facts 테스트).
  - **주기 명령의 시한(반증 R8 · 추정 근거)**: 주기 수집 명령 전체가 exec 시한 하나라 한 칸이 멈추면 **전 구획(USE 포함)** 을 잃는다 — `systemctl` 3곳은 `timeout 3`(D-Bus 기본 25초) · `getent` 는 `-s files`(SSSD/LDAP 왕복 없음 —
    디렉터리 계정의 gpadmin 은 ‘없음’ 으로 보인다: 정직 기록). SSSD · 바쁜 systemd 실측은 없다(추정).
  - **묶음 값(반증 R9)**: ‘a / b’ 한 칸 사실(`catalog.js pairText` — gpdb SYS2 · mem.dirty · net.rmemMax)은 한쪽이라도 못 읽으면 표시만 ‘—’ 이고 판정은 확인 불가(`hasMissingPart`). 업그레이드 기간(엣지 v2.922 는 새 sysctl 14키를 보내지 않는다)에 GPDB 서버가 늘 권고로 보이던 것을 막는다.
  - **장애 기록 탭의 범위(반증 P1 — 판단 기록)**: 파트 장애 도구 자체는 `fullScopeOnly`(‘부품 장애에는 법인 축이 없다’)지만, 이 탭은 **bm-usage 대상의 법인 귀속**(서버 → vCenter)을 축으로 범위 계정에도 **자기 법인 서버 것만** 보인다
    (2단계 하드웨어 탭 · hwFacts 와 같은 판단 · part-faults 도구 접근은 따로 재검사). 함대 ‘장애 기록’ 보기도 같은 축으로 자른다. 모순이 아니라 축이 다르다 — 회귀 Ops 테스트 ①.
  - ⚠ **정직 기록**: 수집 구획 · 스냅샷 명령은 이 개발 컨테이너(dash · 커널 6.18 · systemd 없음 · ss 없음)에서만 실행해 봤다 — Rocky 9 실장비 출력 미확인(getenforce · logind.conf.d · softnet 열 수 · NIC 큐 디렉터리).
    Airflow 프로세스 comm 이 ‘airflow’ 인지 ‘python3’ 인지는 설치 방식에 따라 다를 수 있다(미확인). GPDB coordinator/segment 는 기본 포트로 **추정**한다. 설계 README §6-11 D12(selCritical 시간 창 · IRQ virtio)는 이번에도 미처리.
- ⚠⚠ **리눅스 성능 5단계(v2.929 예정 — 서버 + 화면) — 집중 모니터링은 ‘별도 타이머 · 같은 수집 함수 · 같은 인증 가드 · 같은 슬롯’, 판정 · 발송은 수집 노드, 설정 파일 내용 · dmesg 원문은 저장하지 않는다**
  (`bmusage/{parse/linuxHealth.js,health.js,changes.js,cycleOps.js,opsDb.js,perfRules.js,perfAlerts.js,baseline.js,compare.js,slots.js,perfOpsView.js,focus/{run,summary}.js,snapshot/reason.js}` ·
  `routes/api/bmPerfOps.js` · `routes/collector.js`(`/bm-usage/focus[/stop] · /changes · /baseline · /compare`) · `central/bmPerfOpsPull.js` · `issues/alertIssues.js applyBmPerfFires`(출처 `bmperf`).
  설계 PROFILES §13 · §14 · README §8. 회귀 `server/test/bmPerf2929{Health,Changes,Focus,Alerts,Baseline}.test.js` · 웹 `bmPerfOpsText.test.jsx`):
  - **수집 구획(같은 SSH 1회 · 1단계 R1 규약 그대로)**: `##CHRONY`(`chronyc -c tracking` 한 줄 · `c:`) · `##DMESG`(awk 가 err · warn · 최근 24시간 **개수만** · `k:` — 원문은 awk 밖으로 나오지 않는다) ·
    `##CHANGES`(`x:` — uptime · boot_id · 커널 · needs-restarting -r · dnf history 최근 6줄(**명령줄 열은 셸에서 버린다**) · `sysctl -a` 휘발성 키를 뺀 **CRC 하나** · /etc/sysctl.d · cron.d · crontab · /var/spool/cron 은
    **cksum(CRC)만**(내용 · 크기는 셸 밖으로 나오지 않는다 — 비밀 혼입) · tuned-adm active · systemctl --failed 개수 · file-nr · conntrack). 멈출 수 있는 명령은 `timeout`(chronyc · dmesg · systemctl 3 · needs-restarting · dnf 8) ·
    rc ≠ 0 이면 그 칸 null(missing) · 명령이 없으면 absent. 줄 머리를 사용자가 정할 수 있는 칸(파일 이름 · dnf 행)은 고정 접두 + 이름 화이트리스트(`../` · 공백 이름은 버린다).
    `LINUX_SECTIONS` 순서(사실 구획 뒤 · 샘플러 앞) · 바이트 산수(SECTION_BYTES_SUM < OUTPUT_MAX_BYTES < EXEC_MAX_OUTPUT)는 Health 테스트가 **실제 dash · bash** 로 고정(가짜 chronyc · dmesg · dnf).
    이 컨테이너 실측: 주 명령 전체 158ms(dash) · 239ms(bash) — 새 구획 포함(chronyc · needs-restarting · dnf 는 이 컨테이너에 없어 absent 경로만 실행됐다).
  - **점검 소모품 8칸(`health.js judgeHealth` — 판정은 수집 노드 · 중앙은 code 를 그대로)**: chrony 오프셋(기본 100ms) · 실패 유닛(4단계 UNITS 사실 — R7 실패=missing) · OOM(vmstat oom_kill 증가) ·
    커널 오류(24시간 err 개수 기준 0) · 가동 시간 · 재부팅 필요 · FD · conntrack(80%) · 인증서(**svcmon cert 점검 재사용** — 서버 주소 · 이름 정확 일치 · 가장 짧은 남은 일수 · 30일) · TuneD · SELinux · firewalld(참고).
    code `ok · warn · bad · missing · absent · perm · na · info` — **주의(attention)는 warn + bad 만**(못 읽음 · 없음 · 해당 없음은 주의에도 정상에도 넣지 않는다). 칸은 `cycleOps.prepareCycleOps` 가 적재 **전에** 행 detail_json 에 싣는다
    (`since` = 그 code 가 된 시각 — change_latest 전이 기록 · 화면 ‘며칠째’).
  - **변경 이벤트(`changes.js diffChangeFacts` — 전이만)**: 첫 관찰은 기준만(이벤트 0) · 이전과 다를 때만 `change_event` · **null(못 읽음)은 비교하지 않고 직전 값을 들고 간다** · 펌웨어(이미 가진 iDRAC 인벤토리 — BIOS 중복 제거) ·
    CVP 매핑(수동 매핑) · 소모품 칸 code 전이. sysctl 전체 CRC 가 **연속 3주기** 바뀌면 휘발성(noisy)으로 보고 그 이벤트를 멈춘다(실장비 휘발성 키 미확인 대비) · 한 주기 24건 상한(넘으면 ‘그 밖 n건’ 한 줄).
    최신 사실은 `change_latest`(서버별 — 재시작 뒤 같은 변화를 다시 적지 않는다) · 쓰기는 한 트랜잭션(`changeWriteBatch`) · 보관 30일(설정 `changes.keepDays` — 설계의 ‘1년’ 은 쓰지 않았다: 메인 DB 행 수) ·
    대상에서 사라진 서버의 최신값은 **마지막 성공 주기의 키**(`_lastLiveKeys`)로 정리한다 — 정리 틱에서 대상 해석(`currentTargets`)을 다시 부르면 bmstor 등록부 캐시를 오염시켰다(bmPerf2923Snapshot 404 — 이번 회차에 잡음).
  - **집중 모니터링(`focus/run.js`)**: 별도 타이머 · 별도 표(`focus_session` · `focus_sample` — 메인 bm-usage.db · 30일 · 폴러 정리 틱이 청크로) · 기본 10분 × 1분(간격 하한 30초 · 길이 상한 60분) ·
    1분 = **주기 수집과 같은 함수**(`collectOsUsage` + `extraCommands` 로 같은 SSH 세션에서 경량 스냅샷 `FOCUS_SNAPSHOT_COMMAND` — 상수 · ps 상위 5 · /proc/pid/io 2초 차이 · ss -s) + Redfish 1회(`idracTelemetryJob` 재사용) →
    `buildUsage` · `buildPerfEntry`(판정 코어 하나). 세션 시한 `withDeadline` 50초 > 예산 49초(시한이 세션을 끊는다 · 예산 − 연결 15초 ≥ 주 명령 시한 34초 — 점검 반복 1회차 D2 에서 45초 → 49초).
    ⚠⚠ **법인당 동시 상한(기본 5)은 실행 중 + 시작 중(예약)을 동기적으로 세고 예약**한다(검사와 예약 사이 await 없음 — 4단계 스냅샷 R2 와 같은 판단) · 넘치면 법인별 대기열(순번) · 서버당 1세션.
    ⚠⚠ **인증 거부는 그 분에서 즉시 중단**(다음 분을 예약하지 않는다) — OS · iDRAC 결과를 **주기 수집과 같은 가드 · 같은 식별자**에 기록(실패는 주기 수집도 멈추고 성공은 푼다 — Focus 테스트 ③가 실제 poller 가드로 확인).
    자동 · 수동 모두 정지 계정이면 시작하지 않는다(반증 F11 — 아래). 결측 분은 **비우고** OS · iDRAC 를 따로 센다(경로가 없는 쪽은 요약 null — 화면 ‘경로 없음’).
    ⚠ **전역 슬롯(`slots.js`)**: 주기 수집 풀과 집중이 같은 용량(단일 원천 = poller `CONCURRENCY` → `configureSlots`)을 나눠 쓰고 집중은 **앞자리 대기** · 대기 상한(간격 × 0.75 · 5~45초)을 넘기면 그 분 결측 `pool-busy`.
    피크 창 주기 예산(peakPlan)에는 **활성 집중 수를 뺀 동시성**을 준다. 재시작이면 남은 진행 중 · 대기 세션은 `interrupted` 로 닫는다(타이머가 없다).
    ⚠ **순환 금지(arch2579 SCC 상한 4)**: focus/run 은 poller 를 import 하지 않는다 — 폴러가 로드될 때 `registerFocusPollerHooks` 로 넘긴다(미등록이면 인증 정지 조회는 ‘정지’ 로 답한다 — 계정 잠금 쪽으로 틀리지 않게).
    요약은 `focus/summary.js`(데모 시드가 import) · 사유 정제는 `snapshot/reason.js`(focus 가 snapshot/run 을 import 하면 snapshot/run → poller → focus 순환).
    원인 후보는 **상관**(스냅샷이 있는 분 중 I/O · CPU 1위 횟수 — 문제 자원이 디스크 · 네트워크면 I/O 먼저) · 조치는 code(웹이 문장).
  - **알림 규칙(`perfRules.js` 파일 `bm-perf-rules.json` · `perfAlerts.js`)**: 규칙 6종(USE 판정 변화 · 교차 판정 · 집중 결론 · 베이스라인 이탈 · 점검 소모품 · 용도 점검 실패) — **조건은 수집 노드가 판정한 code 의 변화만**(null 은 보류) ·
    지속 n주기 · 한 사건에 한 번 · 재발 억제(분) · **켠 규칙만 저장** · 하루 상한(법인당 알림 50 · 이슈 20 · 자동 집중 10). 채널은 **기존 알림 채널 설정의 사본**(메일 · 웹훅 · Slack · Teams — 새 채널 설정 없음) ·
    이슈는 **기존 문지기**(`alertIssues` — 출처 `bmperf` · 같은 발송 건 두 번 안 만듦 · 열린 이슈면 댓글). 엣지의 발송 기록은 봉투(`perfAlertSent` 24시간)로 올라가고 이슈는 **중앙이 끌어올 때** 만든다.
    상태 파일 `bm-perf-alert-state.json`(원자 쓰기 · 재시작 뒤 재발송 없음) — **손상이면 보존본을 남기고 warmup**(그 주기는 기준만 · 보내지 않음). 규칙 파일 손상은 기본값(전부 꺼짐)으로 돌되
    주기 상태에 `skipped: 'settings-unreadable'` 로 남기고 규칙 화면 · 서비스 점검(audit2633 20개)이 밝힌다. 유지보수 창 억제는 **원천이 없다**(`maintenanceFor` 는 늘 suppressed:false · source 'none' — 베어메탈 서버의 백업 창을 읽는 스케줄이 없다).
  - **베이스라인(`baseline.js`)**: 지난 4주 같은 요일 · 같은 시각(정확히 7일 배수)의 1시간 롤업 평균 ±40% · 표본 4주 미만 · 결측 25% 초과면 띠 없음(reason) · ML 없음.
    주기 판정용 슬롯 평균은 시간당 한 번(`slotBands` — h IN 질의 1회) · 화면용 띠 계열은 시간 기준 양보(`createYielder`) · 10분 메모 · 최대 14일 · 지표 화이트리스트 5개.
  - **구간 비교(`compare.js`)**: 같은 길이(짧은 쪽) · 같은(거친) 해상도 · **결측은 양쪽에서 뺀다** · 차이 %(A=0 이면 null) · ±20% 표시 · 프로세스 상위 차이는 스냅샷이 있는 구간만 · 튜닝 값 차이는 그 사이 변경 이벤트.
  - ⚠ **정직 기록**: 1분 간격 SSH 의 실장비 부하는 측정하지 못했다 — 이 컨테이너(sshd 없음)에서 명령 실행분만 쟀다: 주 명령 158~239ms + 경량 스냅샷 2.03초(/proc/pid/io 2초 간격) + 피크 창(설정 상한 10초 — 같은 세션) ≈ 분당 약 12초 +
    SSH 연결 · Redfish 1회(미측정 — 800ms RTT 법인은 연결만 수 초 추정). chronyc -c · needs-restarting -r · dnf history 의 Rocky 9 실출력 형식은 미확인(파서는 형식 밖 줄을 버린다 — 칸이 비면 ‘확인 불가’).
    데모 백필(30분 간격 · 14일)에는 디스크 지표 · 4주 이력이 없어 화면 판독의 띠는 서버 `bandOf` 결과를 응답에 끼워 확인했다.
  - ⚠⚠ **반증(review-s5) 반영 — 되돌리지 말 것**(회귀 `bmPerf2929{Alerts,Focus,Changes,Health,Poller,Gates}` · `bmPerfMinEdgeVersion2929` · 웹 `bmPerfOpsText.test.jsx` · 변이 검증):
    · **F1 알림 상태는 한 직렬 큐**(`perfAlerts.withState` — 읽기-수정-쓰기 한 단위 · 같은 _state 를 고친다): 주기 판정과 집중 결론이 각자 `load → await → save` 하면 늦게 끝난 쪽이 덮어 같은 사건을 다시 보내거나 발송 기록을 잃었다.
    · **F6 발송은 주기 밖**: 주기는 판정 · 큐잉만(`alerts.enqueueNotify` — 채널별 레인 · 상한) · 주기당 상한 = 기존 `MAX_SEND`(bmusage/notify.js — 넘친 건은 상태를 되돌려 다음 주기 · deferred) ·
      결과는 `deliveryOutcome` 으로(전 채널 실패 = `failed` — ‘보냄’ 아님) · 실패면 기존 `retryDelayMs`(5분 · 15분 두 번)로 규칙 상태에 retryAt — 사건이 이어지는 동안 그때 다시 보낸다.
    · **F5 못 읽음은 보류**: 규칙 상태에 ‘참이던 칸(on)’ 을 두고 그 칸을 이번에 못 읽으면 조건 null(사건 유지 — 해소 · 재발송 없음) · `healthSince` 는 missing · perm 을 통과(직전 읽은 code = hold · since 유지) ·
      변경 이벤트는 읽은 code 끼리만(missing 전이 없음).
    · **F4 법인 상한 경쟁**: finish 가 `_active` 해제와 **같은 동기 구간에서** 대기열(전 법인 공통 들어온 순서 · 법인 상한 · 노드 상한)을 꺼내 예약 · 그 법인 대기열이 비어 있지 않으면 새 시작도 대기열 뒤로(앞지르기 금지) ·
      끝 구독자(결론 알림)는 기다리지 않는다(L4 — 엣지 대행 중지가 메일 시한만큼 늦게 답하던 것).
    · **F11** 수동도 인증 정지 계정이면 거부 + 법인당 하루 수동 상한(`daily.manualFocus` 20) · **L11** 노드 전체 동시 상한(`focus.nodeMax` 10) · **L8** 길이 상한은 벽시계로도(`summary.wallCapped`).
    · **F13** 기동 때 `initFocus()`(폴러 시작) + 봉투 요약도 초기화 먼저 — 재시작 직후 죽은 세션을 ‘진행 중’ 으로 싣지 않는다. **F14** OS 경로가 없는 세션의 표본 missOs 는 null(‘경로 없음’ 은 결측이 아니다).
    · **L1 needs-restarting**: 종료 코드 대신 출력 표지(LC_ALL=C ‘Reboot is required’ / ‘should not be necessary’ · 못 가르면 `nr=x` = 확인 불가) · 방금 부팅 · rpmdb 최근 변경 · 하루 네 번 10분 창(03 · 09 · 15 · 21시)에만 실행 ·
      그 밖은 `nr=skip` → cycleOps 가 직전 읽은 값을 이어 쓴다(없으면 확인 불가). ⚠ 주기가 10분보다 길면 창을 놓칠 수 있다 — 그때는 부팅 · 패키지 변화 때만 읽는다(정직 기록).
    · **L5** 대상이 일부만 해석된 주기(sourceErrors)의 목록으로는 change_latest 를 지우지 않는다 · **L6** 인벤토리에서 빠진 펌웨어 부품은 못 읽음(직전 버전 유지 — ‘없음’ 이벤트 없음) · **L3** 띠 밖 판정은 서버(`baseline.outsideOf` → 응답 `outside`).
    · 기록만(고치지 않음): **L2** 베이스라인 ‘같은 요일 · 시각’ 은 UTC 7일 배수 — 서머타임 법인(폴란드 · 미국 동부)은 전환 뒤 4주 동안 업무 시각이 1시간 어긋난 띠와 비교된다(법인 시간대 원천 없음) · 띠에 절대 하한이 없어 평균 2% 서버는 3% 에서도 ‘이탈’ ·
      **L7** FD 칸은 시스템 전체 file-nr 대비 — fs.file-max 가 매우 큰 배포판에서는 늘 0%(실제 한계는 프로세스 nofile · 실장비 미확인) · **L9** 엣지 위임 서버의 집중 탭 머리 ‘10분 × 1분(설정)’ 은 중앙 규칙으로 보인다(실제 세션은 그 엣지 규칙 — 세션 칸의 간격 · 횟수가 진실) ·
      **L10** 구간 비교 5분 해상도에서 수집 주기가 1분이면 한 칸에 5표본이 떨어져 마지막 1개만 남는다(Map.set).
- ⚠⚠ **리눅스 성능 6단계(서버 + 화면 — 버전 미정) — 비교 · 수집 건강 · 주석 · 공유 · 플레이북 · 목표선. 새 수집 · 새 SSH 구획 없음(이미 가진 값의 묶음 · 대조), 판정은 서버 코어 하나 · 결측은 개수로**
  (`bmusage/{multiCompare,compareSets,collectHealth,missReason,annotations,playbooks,slo}.js` · `slots.js`(슬롯 최대) · `poller.js`(주기 계측 · `collect_cycle` 표) · `perfRules.js`(규칙 `collect`) ·
  `routes/api/{bmCompare,bmCollectHealth,bmAnnotations,bmPlaybookSlo}.js` · `routes/collector.js`(`/bm-usage/compare-series`) · `central/{bmComparePull,bmCollectHealthSanitize,featureMinEdgeVersion}.js`.
  설계 PROFILES §16 · README §8. 회귀 `server/test/bmPerfStage6{Compare,Health,Annot,PlaybookSlo,MinEdgeVersion}.test.js` · 웹 `bmStage6Text.test.jsx`):
  - **서버 비교(`multiCompare.js` · `GET /tools/bm-usage/compare`)**: 2~5대(설정 `compare.maxServers` 2~8 — 화면은 API 값) · 지표 묶음 4(6대 사용률 · USE · 큐 · 하드웨어) · 창 1시간/24시간/7일(상한 14일).
    **기본은 같은 법인만** — 첫 서버의 법인이 기준이고 다른 법인 서버는 `other-corp` 열(값을 당기지 않는다) · ‘법인 간 허용’(`cross=1`)은 **전체 범위 계정만**(범위 계정이 보내면 404 — 기능 은닉).
    범위 밖 · 없는 서버는 둘 다 `none`(존재 은닉 — 어느 쪽인지 말하지 않는다). 열마다 읽은 시각(`readAt` · 엣지는 보관 시각 `snapAt`)과 상태(ok · stale · old-version · no-sample)를 따로 밝힌다.
    통계(`seriesStats`)는 평균 · 피크 · 마지막 · **n · expected · missing**(결측을 0 으로 채우지 않는다) · 스파크(칸 = min(96, 기대 칸, 점 수)) — 칸이 점보다 많으면 점이 흩어진다(r1 판독 결함 · 고침).
    편차 표(`buildCompareTable`)는 묶음 평균 대비 ×2 이상을 `devHigh`, 3대 이상에서 한 대만 ×2 넘게 벗어나면 `skew` · 축 상한은 `niceCeil`(지표별 scaleMax 를 넘는 값은 `clipped`).
    판정(USE 칸 · 교차)은 **상세와 같은 코어**(`buildPerfEntry` · 데모면 `demoPerfRows` 겹침 공용 — 비교와 상세가 갈리지 않게).
  - **5대 동시 집중(`POST /compare/focus`)**: 키를 **전부 먼저 해석**(하나라도 없거나 범위 밖이면 404 — 아무것도 시작하지 않는다) → 쓰기 범위 하나라도 밖이면 403(전부 거부) → 그 뒤 서버마다 5단계 `focusStartResolved`
    (같은 법인 상한 · 서버당 1세션 · 사유 필수 · 감사 `bm-perf.focus` origin `compare` · 자동 주석). 결과는 서버별(상한 · 중복은 그 서버만 실패).
  - **저장된 세트(`compareSets.js` 파일 `bm-perf-compare-sets.json`)**: 사용자별 20개 · 이름 · 키 목록 · 법인 간 여부 — 원자 쓰기 · 손상 보존 · 손상이면 503(빈 목록으로 덮지 않는다) · 쓰기는 **동기 RMW**(await 없음 — 동시 10건 테스트) · 쓰기 운영자 이상.
  - **수집 건강(`collectHealth.js` · 폴러 계측)**: 매 주기 노드 값(주기 소요 / 예산 · 성공률 · 실패 사유 9종(`missReason.js` — 집중과 같은 코어 · 인증 정지는 `auth-stopped`) · 동시성 최대(`slots.js` `_peak`) ·
    SSH 소요 p50/p95(SSH 를 연 서버만) · 집중 진행/대기 · DB 크기 **파일 실측**(`dbFilesNow` — 폴더를 못 읽으면 null · 크기를 못 읽은 파일이 있으면 합을 내지 않고 `unread` 를 센다)).
    ‘리포트 없음(라이선스) · 첫 주기 · PSI 없음’ 은 **실패가 아니다**(info 로 따로) · 대상 0대 주기는 성공률 null(0% · 100% 아님) · ‘며칠째’ 는 이어지는 동안 유지(프로세스 재시작이면 다시 센다).
    주기 기록은 메인 DB `collect_cycle`(노드 · 시각 PK · 30일 · 정리 틱 청크) — 분류 실패 · 대상 0 · 예외 주기도 기록(무음 실패 금지). 기준 대조 `collectCells` 하나(값 없으면 `unread` 보류)를 보드와 알림 규칙이 같이 쓴다.
  - **알림 규칙 ‘수집 건강’(`collect` — 기본 꺼짐 · 자동 집중 없음)**: 서버가 아니라 **노드 한 칸**(`key:'__node__'` · 이름 ‘수집 노드 <agent>’ · 법인 없음) — 조건 any · cycle · success · db · auth.
  - **운영 주석(`annotations.js` 파일 `bm-perf-annotations.json`)**: 종류 5(작업 · 변경 · 외부 · 장애 · 메모) · 본문 500자 · 연결(ISS-n · 위키 · 집중 id · 백업) · 시각(지난 400일 ~ 앞 7일 · 구간 31일) · 전체 5,000(넘치면 지운 것부터 재사용 · 없으면 409).
    중앙 한 곳 저장(엣지 서버도 중앙에 — 법인 귀속은 대상 해석의 vcenterId) · 원자 쓰기 · 손상 503 · 동기 RMW(동시 20건 테스트) · 고침 이력 20 · **삭제는 흔적**(본문 · 연결을 비우고 누가 · 언제를 남긴다).
    집중 세션 시작은 자동 주석(`by:'system'` · auto `focus` — 사람이 고치거나 지울 수 없다). 엣지 자동 집중(알림 규칙)은 자동 주석을 만들지 않는다(중앙이 시작을 모른다).
  - **진단 플레이북(`playbooks.js` 한 파일)**: 12편 · 판정 id 46개 전부가 적어도 한 편에 걸린다(테스트가 `allJudgmentIds()` 와 대조) · 단계 종류 5(포탈 · 명령 · 설정 · 하드웨어 · 조치) · 방법론 출처 태그(NF · USE · SRE · DELL).
    ⚠⚠ **명령은 복사용 글자이고 포탈은 실행하지 않는다**(`executes:false` · 실행 경로 없음) — 그래도 **검토된 읽기 전용 목록(`READONLY_COMMANDS` · 정확 일치)** 에 있는 줄만 싣는다(반증 F6 정정:
    예전의 ‘도구 화이트리스트 + 금지 인자’ 판정은 `dnf history undo` · `ss -K` · `sort -o` · `awk system()` · 이스케이프 따옴표 주석 우회 등 16+1건을 통과시켰다).
    목록에 더하는 줄은 `lintCommand`(도구별 **허용 인자** · 원문 전체에 셸 금지 문자 · 백슬래시 금지 · 따옴표를 아는 주석 자르기)를 통과해야 한다 — 검토 보조. 카탈로그는 런타임에도 거른다. 자리표시 채우기(`fillOf` — 장치 · 인터페이스 · 마운트)는 **서버가 값 화이트리스트로 거른 것만**(셸 의미 문자 · `..` 금지).
  - **목표선(`slo.js` 파일 `bm-perf-slo.json`)**: 지표 12 · 기준 3(5분 평균 · 5분 피크 · 기간 p95) · 연산 4 · 우선순위 **개별 서버 > 용도(airflow · gpdb — 4단계 감지) > 역할(기본)** · 범위당 12 · 서버 500.
    달성률 = 목표 안 주기 ÷ **값이 있는 주기**(결측 주기는 분모에서 빼고 `missing` 으로 센다 · 값이 하나도 없으면 `no-data` — 0% 아님 · 위반 수 · 위반 시간도 null) · 연속 위반은 결측 칸에서 끊는다 · 최장 위반 · 일별 · 위반 띠.
    해상도는 창 20일 이하 5분 · 그 위 1시간 · 이번 달 = 법인 하루 경계(`DAY_OFFSET_MIN`) 기준. 계열은 3a 추이(이 노드 `trendFor` · 엣지 `pullBmTrend` — 지표마다 1회 · 동시 2).
    정비 창은 원천이 없어 분모에서 빼지 못한다(`maintenance:{source:'none', excluded:0}` · 화면이 말한다 — 8단계). 저장은 관리자 + 설정 소유자 + 감사 `bm-perf.slo` · 손상이면 보존하고 기본 목표로 계산(그 사실을 응답이 말한다).
  - ⚠⚠ **반증 review-s6 반영 — 되돌리지 말 것**(회귀 `bmPerfStage6{Health,PlaybookSlo,Compare,Annot}` · `bmEdgeRoundTrip` · 웹 `bmStage6Text` · 변이 검증):
    · **F1 주기 실패는 ‘정상 · 대상 0’ 이 아니다**: 분류 실패 · 주기 예외 · 계산 실패(`CYCLE_ERRORS`)면 노드 대상 · 성공 수는 null · 상태 `cycle-failed` · 법인 행 대상 null(모름 — KPI 모름 개수) ·
      기준 칸 `error`(‘수집 건강’ 규칙 조건 ‘주기 실패’) · 실패 · 0대 경로에서도 ‘수집 건강’ 규칙만 돈다(`runNodeCollectAlert` — 다른 규칙의 서버 상태는 CARRY_MS 동안 그대로). ‘대상 없음’ 은 사실 0.
    · **F4 · F5 결측**: 법인 행 성공률은 성공 수를 모르면 null(0% 아님) · DB 폴더를 못 읽으면 가족별 값도 null(화면 ‘—’), 일부 파일을 못 읽으면 `partial`(화면 ‘부분’).
    · **F7 피크는 피크 표본만**: 목표선 ‘피크’ 기준과 비교의 피크 칸 · 스파크 피크 · 마지막 피크는 `p.peak` 만(없는 주기를 평균 · 칸 최대로 메우지 않는다 — 목표는 결측 + `peakMissing`) ·
      피크 열이 없는 지표(`SLO_PEAK_METRICS` 밖)에 피크 기준 저장은 400 · 비교 ‘평균+피크’ 는 값 있는 서버가 **모두** 피크를 가질 때만 피크로, 아니면 모두 평균으로 대 본다(`row.basis` — 다른 양을 섞지 않는다).
    · **F8 범위 계정의 노드 상태**: 노드 값을 숨기면(nodeHidden) 노드 상태도 노드 값으로 정하지 않는다(`hidden` — 노드 값과 무관한 사실 off · 주기 없음 · 버전 · 오래됨 · 주기 실패만 그대로) ·
      법인 행 상태 · 칸은 **그 법인 값으로** 같은 판정 코어(`collectCells`)에 대 본다(성공률 · 인증 사유 · 주기 실패 — 주기 소요 · DB 는 노드 전체 값이라 대지 않음).
    · **F12 주기 길이**: 위반 시간 · 기대 주기 수 · 비교 결측은 추이 칸(≥5분)이 아니라 수집 간격으로 센다(이 노드 = 설정 간격 · 엣지 위임 = 점 간격 중앙값 · 롤업 = 칸).
    · **F13 · F9 요청 경로**: 운영 주석 저장소는 mtime · 크기 캐시(읽기는 공유 배열 — 사본 없음 · 쓰기 도중 실패면 캐시를 버린다 · 이력 이전 내용 120자 · 파일 32MB 상한 409) ·
      목표 설정 조회는 대상 · 엣지 보관분을 요청당 한 번 읽어 O(N) 으로 대 본다(서버 목표 500건에 대상 해석 500번 → 1번).
  - ⚠ **정직 기록**: 샘플러(옵션 B)의 서버 부담은 계측하지 않는다 · 수집 건강 ‘며칠째’ 는 프로세스 시작 뒤부터 · 비교 · 목표선 계열은 3a 파일 그대로라 데모 백필(30분 간격)에서는 5분 칸 대부분이 결측으로 보인다(그대로 센다) ·
    월간 목표 리포트(메일)는 만들지 않았다.
- ⚠⚠ **리눅스 성능 7a단계(서버 + 화면 — 버전 미정) — 로그 분석(성능 · 보안 · 이슈 · 장애). 엣지가 읽고 분류 · 집계 · 가림까지 하고, 원문 전체는 저장 · 전송하지 않는다. 못 읽음 · 권한 없음 · 잘림은 0 이 아니라 출처 상태다**
  (`bmusage/logs/{rules,command,parse,classify,store,run,view}.js` · `poller.js`(주기 배선) · `perfRules.js`(설정 `logs` · 규칙 `logs`) · `perfAlerts.js`(조건) · `edgelog/redact.js`(`redactSystemLogLine`) ·
  `mock/demo/bmLogs.js`. 설계 PROFILES §17 · README §8. 회귀 `server/test/bmLogs7a{Command,Parse,Rules,Store,Route,RoundTrip}.test.js` · 웹 `bmLogsText.test.jsx`):
  - **읽기 = 같은 SSH 세션(로그인 1회)의 별도 exec**(`osSsh extraCommands` 이름 `logs` — 주 명령 · 피크 창 뒤 남은 예산 안에서만 · 모자라면 `skipped`). 주 명령에 섞지 않은 이유: 주 명령의 전체 바이트 상한과
    ‘##END 미도착 = 마지막 구획 버림’(1단계 D1)이 로그 수천 줄 때문에 다섯 지표 구획을 밀어내면 안 된다(설계와 다른 결정 — 이름은 그대로 `##JOURNAL · ##DMESG · ##SECURE` + `##JSEC · ##AUDIT · ##APPLOG`).
  - **증분**: journald 는 `-o json`(한 줄 = 한 항목) · `-p warning` · `_TRANSPORT=journal|syslog|stdout`(커널 메시지는 dmesg 가 읽는다 — 두 번 세지 않게) · **항목마다 커서**(awk 가 본 마지막 항목의 `__CURSOR` —
    상한 · 바이트 상한 · `timeout 6`(8b 반증 후속 — 예전 15 · 이 exec 안 timeout 합 산수 · rc 124 = ‘부분’)에서도 본 데까지 넘어가 같은 줄을 다시 세지 않는다 · 7a 반증 F5) · 커서가 없으면 최근 60분. **`-q` 를 쓰지 않는다**(systemd v239 · v252
    `journal_access_check_and_warn` 원문 — `-q` 면 ‘Hint: … not seeing messages from other users and the system’ 이 꺼진다 · 반증 F2): 힌트 = `perm/own`(자기 저널만 — 세지 않고 위치만) ·
    ‘No journal files were opened due to insufficient permissions’ = `perm/none` · ‘No journal files were found’ = `absent/nofiles` · 수집 계정 uid · 소속(systemd-journal · adm · wheel)을 메타로(화면 권한 안내).
    dmesg `-x` 는 **boot_id + 마지막 [초]**(`--time-format` 에 기대지 않는다 · 재부팅이면 링 버퍼 처음부터) · **첫 읽기는 가동 마지막 60분만**(그 앞은 `older` 로 세기만 — 옛 부팅 줄을 ‘지금’ 사건으로 세지 않는다 · 반증 F6 ·
    uptime 을 모르면 위치만). 파일(secure · audit · 용도 로그)은 **offset + inode**(첫 읽기 = 끝 256KB 안의 마지막 200줄 — 큰 파일을 처음부터 두 번 읽지 않는다: 1GB 실측 1,712 → 60ms ·
    inode 가 바뀌면 같은 폴더에서 옛 inode 의 꼬리부터 — 못 찾으면 `lost` · 크기가 줄면 copytruncate 로 처음부터 · 증분이 64MB 를 넘으면 앞을 건너뛰고 `skippedBytes` · **끝 줄이 미완성(개행 없음)이면
    그 조각은 다음 주기로**(`partial` 바이트 — 반증 F14)). 출처마다 주기당 줄 상한(`logs.lineCap` 기본 5,000 · **100~9,000** — 앱 둘이 한 구획이라 2 × 상한 + 메타 < 구획 줄 상한 20,000)과
    **출처 바이트 상한**(`SRC_BYTES` = (전체 상한 − 메타 여유) / 출처 수 — 한 출처가 다른 구획을 밀어내 영구히 ‘못 받음’ 이 되던 결함 · 반증 F4 · 산수를 테스트가 고정) — 넘친 줄은 ‘잘림’ 으로 세고 **위치는 본 데까지 넘긴다**.
    시각은 지어내지 않는다(`parse.js dateOf`): 30일보다 오래됨 · 시각 없음 = `ts null`(분류 · 시간 칸 · 알림에서 빼고 `#undated:<출처>` 로만) · 하루 안쪽 미래(서버 시계가 빠름) = 받은 시각 + `skew`.
  - **권한 없음의 범위**(반증 F3): 파일이 ‘없어 보이는데’ 상위 폴더가 있고 들어갈 수 없으면 `perm/dir`(0700 `/var/log/audit` — 예전엔 ‘없음’) · 파일만 못 읽으면 `perm/file` · 용도 로그는 후보 경로에서
    **앱 뿌리(anchor)까지만** 올라가 본다(`/root` · `/home` 같은 공용 상위가 막힌 것은 그 앱의 권한 문제가 아니라 ‘없음’). 포탈은 권한을 바꾸지 않는다 — 화면이 필요한 권한을 안내한다.
  - **보안 출처 하나**(반증 F1): sshd 성공 · 실패는 journald 우선순위 info 라 주 읽기(warning)에 안 들어온다 → 별도 구획 `##JSEC`(`-p info SYSLOG_IDENTIFIER=sshd|sshd-session|sudo|su|login|계정 도구` · 자기 커서 ·
    자기 상한 · 원문 보관 없음). 한 주기에 보안 줄은 **한 출처만** 센다(`pickAuthSource`): `/var/log/secure`(읽음 · rsyslog 가 돌거나 모름 — 설계 §17 이 이름을 댄 출처 · authpriv 전체) → JSEC(읽음 —
    자기 저널만은 읽음이 아님) → auditd(인증 실패 · 계정 변경). 고르지 않은 JSEC 줄은 `dup` 으로 세고 빼며, auditd 의 같은 사건은 패턴만 남기고 보안 상위에 넣지 않는다 · 주 저널의 같은 식별자 줄은 `authSkipped`.
    보안 합계는 **그 종류를 담는 출처를 그 기간에 읽었을 때만 0**(`view.js SEC_CARRIERS` — 실패 · 계정 변경 = secure|jsec|audit · 성공 · root · sudo = secure|jsec · AVC = audit) — 아니면 null + 이유(`totalsWhy`).
  - **분류별 담는 출처**(7a 반증 뒤 추가 수정 — ‘못 읽은 값은 0 이 아니다’): `rules.js CLASS_CARRIERS` 는 규칙 카탈로그에서 **기계적으로** 뽑는다(태그 규칙 = 태그 · 태그 없는 규칙 = `srcs` —
    매칭에는 쓰지 않는다 · 테스트가 합집합을 대조). 판정 코어 `classCover(분류, 읽은 출처, 마지막 상태)` 하나: 담는 출처를 하나도 못 읽음 = `none`(값 null · 이유 = 못 읽은 출처) ·
    일부 = `partial`(값은 내고 ‘일부 출처만’) · 전부 = `all`. 서버에 없는 출처(absent · nofile)는 못 읽음이 아니고, secure 와 journald 보안은 서로 대신한다.
    쓰는 곳 전부: 상세 KPI 4 · 시간 칸(그 시간 읽은 출처로 분류마다 null) · 함대 요약 · 봉투 · 함대 표 칸 · 함대 KPI(`kpi.unknown` · `kpi.partial` 서버 수) · 알림 입력(`cover` — none 이면 보류, 해소로 보지 않는다).
  - **구획 위조 방지**: 모든 내용 줄에 고정 접두(`J| Q| K| S| A| G| F|`) · 메타 `X#k=v` · journalctl 자기 줄은 글자 없이 표지(`J#err`) — 로그 줄 ‘##END’ · ‘J#cur=…’ 가 구획 · 커서를 바꾸지 못한다(실제 셸 테스트).
    **명령 조립 값**(커서 · boot_id · 초 · inode · offset)은 화이트리스트 정규식(`CURSOR_RE` 등)을 지난 것만 — 아니면 첫 읽기 꼴. 용도 로그 경로는 **상수 카탈로그만**(`APP_LOGS` — `_paths` 는 테스트 전용, 소스 스윕).
  - **분류**: 규칙 = 파일 하나(`rules.js` — 정규식 · 분류 4 · 심각도(엔진 SEVERITY_RANK) · 출처 태그 · 표본 1줄 · 근거 번호 · 등급 · 연계 표지). 엔진은 `loganalysis` 의 `normalizeRules` · `indexRules`(태그 규칙 → 태그 없는 규칙,
    처음 맞는 하나) · `templateOf` · `safeKey` 재사용. **모든 규칙은 표본으로 자기 시험**(엔진에 넣어 그 규칙이 잡는지). SEC-LOGIN-FAIL 은 `logs/loginFailPattern.js MSG_RE` **같은 객체**.
    SSH 실패 집중(`SEC-SSH-FAIL-BURST` high)은 파생 규칙 — 같은 IP 가 창(분) 안 임계 이상이면 그 줄을 옮긴다(두 번 세지 않음) · 주기 경계는 IP 별 최근 실패 시각 carry(IP 64 · IP 당 임계 개수).
    분류 못 한 줄은 **세기만**(출처 · 시간별 `#none:<출처>` — 템플릿 · 원문 없음). 서명 = 출처 · 규칙 · (보안 꼴 치환 → 같은 줄 계정 · 주소 값 치환 → **표본과 같은 가림** `redactSystemLogLine` → 경로 → `templateOf`)의
    SHA-1 16자(반증 F7 — 서명이 가림을 건너뛰어 계정 · 메일 · 토큰이 나갔다 · 보관된 서명도 읽을 때 `maskStoredTmpl` 로 다시).
    OpenSSH 실제 꼴(반증 F8 — 고정 표본 테스트): 연결 식별 꼴 ‘(invalid|authenticating) user 계정 주소 port N’ 에서 계정 · 주소를 뽑고 주소 꼴이 아니면 버린다(예전 ‘invalid’ 가 IP) ·
    같은 시도의 뒤 줄(`SEC-SSH-PREAUTH` 연결 종료 · `SEC-SSH-MAXAUTH` 최대 시도 · PAM 요약 · `SEC-PAM-DUP` sshd/su/sudo 의 pam_unix · `SEC-AUDIT-LOGIN-FAIL`)은 실패로 다시 세지 않는다 ·
    GPDB 로그인 실패(28P01 · pg_hba 거부 · 없는 role)는 `APP-GP-AUTH-FAIL`(보안 — 반증 F11).
  - **보관(메인 `bm-usage.db`)**: `log_cursor`(읽기 위치 + carry + 마지막 상태 — **rev 비교 후 쓰기**: 같은 rev 를 읽은 늦은 주기는 그 서버를 통째로 건너뛴다 · 손상 상태는 `bad_json` 에 보존하고 처음 읽기) ·
    `log_pattern`(서명별 누적 · 가린 표본 최대 5 · 서버당 500 — 넘으면 분류별 `#over:<분류>` 한 행 · **심각도 높은 것부터 쓰고 high · critical 은 여유 100 까지 접지 않는다** · 묶음 행 심각도는 묶인 것 중 최고 — 반증 F8) · `log_hour`(시간 × 서명 — `#read:` · `#trunc:` · `#none:` 포함) · `log_sec`(시간 × 종류 × 항목 — 상위 20 + ‘(기타)’).
    ~~한 주기 서버 전부를 한 트랜잭션~~ → **v2.954(점검 C-1 — 실측 1,000대 × 50서명 × 4칸 정지 약 1.4초)**: **서버 하나가 원자 단위**(커서 비교 후 쓰기 · 패턴 · 시간 · 보안이 한 서버 안에서 한 트랜잭션)이고, 묶음이 15ms 를 넘으면 서버 경계에서 COMMIT → `createYielder` 양보 → 다음 묶음(양보 중 트랜잭션을 열어 두지 않는다 · 같은 측정 약 40ms) · **한 직렬 큐**는 그대로 · 실패하면 그 묶음만 되돌리고 앞 묶음의 `writtenKeys` 는 보고한다 ·
    정리는 `pruneTick` 같은 틱 `chunkedDelete`(v2.954 C-2 — 양보 · 10만 행 476 → 27ms · 보관 `logs.keepDays` 기본 30 · 대상에서 사라진 서버의 위치도) · 쓰기가 실패하면 그 서버의 위치가 넘어가지 않는다(회귀 `bmLogsBatch2954`).
  - **요약**: 주기 끝에 서버별 24시간 요약을 **메모리**에(`refreshLogSummary` — 봉투 · 함대 표가 요청마다 SQL 을 돌리지 않는다). 질의는 **서버 키마다 PK 앞부분 (agent, key, hour ≥ 창)** 범위만 읽고
    합 · 마지막 시각은 JS 에서 · 서버 · 행 사이 시간 기준 양보(예전 한 문장 `GROUP BY` 는 보관 전체를 훑었다 — 실측 최장 정지 200대 30일 426 → 21ms · 1,000대 7일 756 → 25ms, 총 소요는 1,000대 약 0.7초로 비슷). 공통 원인 후보(`commonCauseCandidates`)는 같은 규칙(medium 이상)이
    여러 서버에서 마지막 발생이 서로 1시간(`COMMON_WINDOW_MS`) 안 — ‘후보’ 일 뿐(화면이 말한다).
  - **알림 규칙 ‘로그 — 장애/보안 high’(`logs` — 기본 꺼짐)**: 입력은 **이번 주기에 로그를 읽고 쓴 서버만**(못 읽음 = 보류 null · 비교 후 쓰기에서 진 서버는 뺀다) · **최근 60분 안의 줄만**(첫 읽기의 지난 줄 · 시각 모름은 기록만) · 조건 fault-sec · fault · sec(장애 분류 줄 · 보안 high 이상 줄 — 집중 포함) · 자동 집중 허용.
    포탈은 차단 · 계정 잠금을 하지 않는다. 설정 `logs.on`(기본 켬 — 끄면 exec 를 붙이지 않는다) · 노드 전용 파일(`bm-perf-rules.json` — 배포 서명과 무관).
  - **데모**: 데모 대상은 SSH 를 열지 않고 명령 출력 꼴의 합성 텍스트(`demoLogStdout`)를 **같은 파서 · 분류 · 쓰기**에 넣는다(첫 주기 24시간 · 그 뒤 직전 읽기부터 · 값 · IP 는 가상 — RFC 5737 대역).
- ⚠⚠ **iDRAC 텔레메트리는 Datacenter 전용이다 — Enterprise 서버는 '대체 경로' 로 읽고, 그 부하에
  관리자가 동의해야 켜진다**(`bmusage/license.js`·`collectors/idracEnterprise.js`·`parse/racadm.js`
  + `idrac/redfish.js fetchUsageSensors`, v2.554 — 사용자 신고 "idarc 텔레메트리는 data center
  라이선스가 필요한데, 내가 가진건 enterprise 라이선스라서, 엔터프라이즈 라이선스 대상 서버도
  수집하는 기능 추가로 만들어줘". 선택: **idrac api/ssh 를 쓰되 부하를 고지하고 동의를 받는다** ·
  **엣지에서 종합하고 중앙은 조회할 때만 가져온다** · **전력·온도는 수집하지 않는다** ·
  **법인 귀속 없음 원인까지 조사**):
  - ⚠⚠ **'왜 비었나' 를 추측으로 말하지 말 것 — 근거가 이미 우리 손에 있었다.** v2.550~2.551 은
    텔레메트리가 비면 `Datacenter 라이선스가 필요할 수 있습니다` 라고 **추측**했다. 그런데
    `redfish.js:653` 이 `inv.licenses` 를 채워 `idrac/invCache.js` 에 보관하고 있다 —
    **장비 왕복 0회로** 등급을 단정할 수 있었다. 이제 `licenseFromInventory()` 가 캐시를 읽고
    화면이 "이 iDRAC 의 라이선스는 **Enterprise** 입니다" 라고 말한다. v2.493 의 '단정하지 말 것' 은
    **근거가 없을 때**의 규칙이고, 근거가 있으면 **말해야 한다**(등급을 못 읽으면 그대로 '미상').
  - ⚠⚠ **Dell 의 `LicenseType` 은 등급이 아니다** — 그 필드는 `Production`/`Evaluation` 이고
    (`redfish.js:664` 가 `LicenseType || LicensePrimaryStatus` 를 `type` 으로 담는다) 등급은
    `Name`·`LicenseDescription` 쪽에 있다. `type` 만 보면 **전 서버가 '등급 미상'** 이 된다.
    등급은 **가장 높은 것 하나**다(`datacenter > enterprise > express > basic` — 한 iDRAC 에
    Express 와 Enterprise 가 함께 설치될 수 있고 기능은 높은 쪽을 따른다). 만료 항목은 후보에서
    빼고 개수를 밝히되 **'라이선스가 없다' 고 단정하지 않는다**.
  - ⚠⚠ **정상인 장비에 부하를 더하지 않는다**(`enterpriseEligible`): 대체 경로는 **텔레메트리
    결과를 본 뒤** 판정한다. 등급만 보고 걸면 ⓐ 등급 미상 서버가 영영 제외되고 ⓑ 텔레메트리가
    잘 되는 Datacenter 장비에도 SSH·추가 GET 이 붙어 **부하가 두 배**가 된다. 관리자가 동의한
    것은 '텔레메트리로 못 읽는 서버' 에 대한 부하다. **401/403 이면 시도하지 않는다** —
    같은 계정이라 결과가 같고 **iDRAC 계정을 잠근다**(v2.535 규약. 잠기면 전력·온도 수집까지 죽는다).
  - ⚠⚠ **동의 없이는 켜지지 않는다**(`settings.js` `enterpriseEnabled && enterpriseAck` 논리곱 +
    `enterpriseActive()`): 사용자 지시가 "**사용할것이냐고 물어보고 사용하겠다고 하면**" 이었다.
    화면이 부하를 **축소하지 않고** 먼저 말하고(센서 GET 4회 + 필요하면 SSH 세션 1개 · BMC 는
    약한 프로세서다) 관리자가 체크해야 저장된다. 동의는 **누가·언제**를 기록한다.
    이 논리곱을 지우면 지시의 집행부가 사라진다. `idracTelemetry` 를 끄면 함께 돌지 않는다
    (그 설정이 'iDRAC 로 수집할지' 를 정하는 축이다).
  - ⚠⚠ **전력(W)·온도(℃)를 사용률의 대체값으로 수집하지 않는다**(사용자 선택 "수집하지 않는다").
    숫자는 있는데 뜻이 다른 최악의 거짓이 된다 — `idracEnterprise.js` 에서 `fetchPower`·
    `fetchSensors` 를 부르지 말 것(테스트가 소스를 검사해 고정한다).
  - **경로는 둘이고 확인한 것을 먼저 쓴다**: ① 표준 Redfish `Chassis/<id>/Sensors`(텔레메트리가
    **아니다**) ② iDRAC SSH `racadm systemperfstatistics`. `auto` 는 ①로 못 읽은 것만 ②로 채운다.
    ⚠ **정직 기록 — 둘 다 실장비 응답·출력을 본 적이 없다.** 그래서 ① id 를 굳히지 않고 컬렉션을
    **열거해 이름 패턴**으로 찾으며 못 찾으면 `absent` 를 **캐시**하고(6시간) ② 파서는 관용적이고
    못 읽으면 `parsed:false` 이며 **원문(`entRaw`)을 화면이 보여준다**(v2.542 `cliRaw` 규약).
    첫 실수집에서 `usedPaths`·`seenSensors`·원문을 보고 좁힐 것.
  - ⚠ **`racadm` 출력에서 `Last`(현재값)를 `Average`·`Peak` 보다 먼저 쓴다** — 5분 주기 추이에
    하루 평균이나 부팅 이후 최고치를 섞으면 차트가 거짓이 된다. 어느 열을 읽었는지 `usedStat`
    으로 밝히고, 최고치·평균을 읽었으면 화면이 "지금 부하가 아닙니다" 라고 적는다.
    **0~100 밖의 수는 퍼센트가 아니다**(시각·표본 수가 같은 줄에 섞여 온다 — 범위를 벗어난 수를
    사용률로 쓰면 **오류 없이 틀린 값**이다).
  - ⚠⚠ **예산 산수**(v2.528 규약): 세션 예산(45초)은 **폴러의 장비 시한(60초)보다 작아야 한다** —
    같거나 크면 `withDeadline` 이 먼저 던져 모은 결과가 통째로 버려진다. SSH 는 남은 예산이
    `MIN_SSH_SLICE_MS` 아래면 **시작하지 않고 사유를 남긴다**(핸드셰이크만 하고 잘리면 결과가 0).
    **주기당 대수 예산**(`BMUSAGE_ENT_PER_RUN` 기본 40)·**탐색 예산**(기본 10)도 둔다 — 200대에
    무제한으로 붙이면 주기를 넘겨 재진입 가드가 다음 틱을 계속 건너뛴다. 미룬 대수는 화면이 말한다.
  - **인증 정지는 경로마다 다른 이름공간**이다 — OS 는 `<agent>|os|<key>`, iDRAC 은
    `<agent>|idrac|<key>`. 한쪽 정지가 다른쪽을 멈추면 멀쩡한 경로가 죽고, 사용자는 엉뚱한
    비밀번호를 고친다. 정지 목록도 `path` 로 구분해 보고한다.
  - **값은 빈 칸만 채운다** — OS·텔레메트리 값을 덮지 않고 `srcOf`(`idrac-ent`)로 어느 쪽인지
    밝힌다. 측정 방식이 달라 같은 서버에서 값이 다를 수 있다(v2.550 규약의 확장).
  - ⚠⚠ **엣지에서 종합하고 중앙은 조회할 때만 가져온다**(사용자 지시. `bmusage/edgePull.js` +
    `routes/collector.js GET /api/collector/bm-usage` + `central/bmUsageEdgePull.js`):
    v2.549 엣지 로그와 **같은 url·같은 토큰**(`X-Collector-Token`)이라 **새 네트워크 허용이
    필요 없다** — 이 사실이 pull 을 고른 근거이므로 새 포트·새 인증을 도입하지 말 것.
    **상시 push 0**(대부분 볼 일이 없는 화면이다). 중앙 보관분은 **인메모리**이고 진실의 원천은
    각 엣지의 DB 다. ⚠ 실패가 **직전 값을 지우지 않는다**(통째로 덮으면 한 번 실패한 뒤 화면이
    '보관분 없음' 이 되어 방금까지 보던 값이 사라진다 — v2.550.3 H5 규약). ⚠ 수집이 꺼져 있어도
    **200 + `enabled:false`** 로 답한다(중앙이 '안 켰다' 와 '못 읽었다' 를 구분해야 한다).
    ⚠ **저장 키는 중앙이 아는 이름**(등록부 `name`)이고 본문의 `node.agent` 는 믿지 않는다 —
    둘이 다르면 그 사실 자체가 진단이므로 화면이 나란히 보여 준다(v2.548 F5 · v2.549 규약).
    ⚠ 엣지 인출은 **전체 범위 계정만**(엣지는 법인 축으로 나눌 수 없다 — v2.525 규약).
  - **'법인 귀속 없음' 의 원인을 말한다**(`bmusage/attribution.js`, 사용자 지시 "네 — 원인까지
    조사"): 이 현장은 이 사유로 **500대**가 제외돼 표가 통째로 비어 있었다. 원인은
    `insights/fleetInventory.js:60 resolveVc` 가 등록부 `vcenterId` 와 `fleet-assign.json` 을
    **둘 다 비어 있는 채로** 만난 것이고 **버그가 아니라 데이터**다. 사유를 넷으로 나눈다 —
    `registry-no-vc`(등록에 법인이 비었다) / `assign-ghost`(**삭제된 vCenter** 를 가리킨다 —
    그 id 를 보여주는 것이 곧 진단) / `edge-no-vc`(그 법인 포탈에서 지정해야 한다) /
    `no-registry-match`(등록이 없거나 **서비스태그가 비어 키가 안 맞는다** — 둘을 구분할 수 없으므로
    **단정하지 않는다**). ⚠ **자동 귀속을 제안하지 않는다** — 어느 서버가 어느 법인인지 포탈은
    알지 못하고, 틀리게 귀속하면 그 법인의 부하 통계가 거짓이 된다.
    ⚠ 이 목록은 **범위 제한 계정에 주지 않는다**('귀속 없는 데이터 미노출' 불변조건).
- ⚠⚠ **서버 온도 — 히트맵 보드(시안 B). '못 읽은 값' 을 정상으로도 이상으로도 세지 않는다**
  (`web/src/views/tools/serverTemp/`{board.js·parts.jsx·ServerTempBoard.jsx·useTempSparklines.js} +
  `server/src/routes/api/toolsCapacity.js POST /tools/esxi-temp/spark`, v2.556 —
  핸드오프 `docs/design/server-temp/README.md`(사용자 제공 시안. `*.dc.html` 은 **대조용
  프로토타입이고 복사 대상이 아니다**). 선택: **셸까지 한 번에** · 전체 검증 · 완료 후 릴리스):
  - **계산은 `board.js` 하나가 소유한다**(순수·vitest 30건). 버킷·타일 격자·막대 폭·스파크
    path·집계를 컴포넌트에 흩어 두면 **KPI 의 32℃↑ 개수와 히스토그램 임계선이 다른 기준**을
    쓰게 된다. 임계값도 여기(`TEMP_WARN_C`·`TEMP_HOT_C`)가 소유하고 `shared.jsx` 가 재수출한다
    (반대 방향으로 두면 이 모듈의 테스트가 React·api.js 를 끌고 와 node 환경에서 깨진다).
  - ⚠⚠ **`Number(null) === 0` 을 또 밟았다 — 자체 테스트가 내 결함 2건을 잡았다**(v2.525·
    v2.540·v2.550·v2.552 에 이어 다섯 번째. **v2.561 에 여섯 번째** — 그때는 실제로 틀린 값을 만들고 있었고 판정을 `util/numOrNull.js` 하나로 통합했다): ① `sparkPath` 가 `.map(Number).filter(isFinite)`
    라 **결측 점이 0℃ 로 살아남아** 스파크라인이 바닥으로 떨어졌다 ② `tempBuckets`·`tempCounts`
    가 빈 문자열을 0℃(14℃ 칸)로 읽어 그 서버를 **'정상' 으로 셌다**. `Number([]) === 0` 까지
    걸려 파서를 **타입부터 좁혔다**(`tempNum` — 숫자이거나 숫자 문자열일 때만). 둘 다 오류 없이
    틀린 값이라 화면은 정상처럼 보인다.
  - ⚠⚠ **개수가 0 인 히스토그램 칸을 온도색으로 칠하지 말 것**(스크린샷 판독에서 발견. 수치로는
    안 잡혔다): 시안의 `height: max(2%, …)` 를 그대로 쓰면 빈 칸도 2px 막대가 남는데 40℃ 이상
    구간에서는 그것이 **빨간 선**이 되어, KPI 가 `40℃↑ 0` 이라고 말하는 동시에 분포는 '고온
    서버가 있다' 고 말한다. 0 인 칸은 온도가 아니라 **축 눈금**이므로 중립색 1px 이다.
  - ⚠ **범례를 색으로 설명하지 말 것**(같은 판독에서 발견한 **시안의 내부 불일치**): 시안 §3 은
    법인 비교 범례를 '물리=#fbbf24 / 가상화=#4ade80' 로 적었지만 막대 채움은 `tempColor(평균)`
    이라 30℃ 물리 막대도 초록이다 — 범례가 **거짓**이 된다. 막대 색은 '온도' 를 말하므로 범례는
    **자리(위/아래)** 로 설명한다.
  - ⚠⚠ **`minWidth: 0` 을 지우지 말 것**(400px 실측 628px → 400px): flex/grid 자식의 기본
    `min-width: auto` 때문에 안쪽 표(열 11개·975px)가 카드를 **밀어 늘려** 페이지가 가로로
    넘친다. 자식의 `overflow: auto` 만으로는 부족하다(v2.520 규약을 여기서 다시 밟았다).
  - **표는 `DataTable` 을 쓰고 선택 인자를 더했다**(`rowStyle`·`className`·`bare`·`maxHeight`·
    `limit`+`footer`·`onVisible`). 전부 기본값이 예전 동작이라 기존 181개 표는 회귀 0.
    · ⚠ **`limit` 은 정렬 뒤 자른다** — 호출부에서 먼저 자르면 '전체를 정렬한 상위 N' 이 아니라
      '앞 N 을 정렬한 것' 이 되어 표가 거짓이 된다. 그래서 상한을 컴포넌트가 받는다.
    · ⚠ **`onVisible` 로 보이는 행을 받는다** — 정렬을 DataTable 이 소유하므로 그것 없이는
      '보이는 행' 을 알 수 없다. 밖에서 따로 정렬하면 **정렬을 두 곳이 구현**하게 되고, 열을
      바꿔 정렬한 순간 엉뚱한 행의 24시간 차트를 불러온다.
  - **스파크라인은 계열 이름을 정직하게 붙인다**(`sparkMetricFor` + 응답 `metricByKey`):
    iDRAC 장기 이력은 기본 설정에서 **서버당 1계열(`idractemp_max`)** 만 적재되고 흡기 계열은
    `IDRAC_TEMP_SERIES_DETAIL=true` 일 때만 있다(v2.504). 그런데 표의 '현재온도' 는 **흡기**다 —
    표와 차트가 **다른 계열일 수 있다**는 사실을 툴팁이 말한다. 한 문구로 덮지 말 것.
    모르는 출처는 **null**(엉뚱한 계열을 추측해 주지 않는다).
  - **`/tools/esxi-temp/spark` 규약**: 범위 강제는 **존재 은닉**(범위 밖 키는 조회하지 않고
    `series[key]=null`·200) · 상한(`maxItems`)을 **응답에 실어** 화면이 배치 크기를 맞춘다
    (숫자 하드코딩 금지 — `sparkBatch.js`) · 상한을 넘기면 `capped` 로 **밝힌다** · DB 실패는
    **그 키만 null**(응답 전체를 500 으로 만들지 않는다) · 점 2개 미만은 null(한 점을 선으로
    만들면 추세가 있는 것처럼 보인다) · mock 은 `synthesized`. 출처는 **우리 시계열 DB** 라
    vCenter 왕복이 0 이다(순차 배치의 이유는 SOAP 이 아니라 응답 크기·DB 조회 횟수).
  - **법인 그룹 키는 서버 조립 규칙과 글자 그대로 같아야 한다**(`dcKeyOf` =
    `datacenterId || vcenterId || '(미분류)'`). 다르면 비교 목록의 임계 개수와 히트맵 그룹이
    **서로 다른 집합**을 세면서도 오류가 나지 않는다.
  - **히트맵 타일에 애니메이션을 걸지 말 것** — 맥동은 범례 사각 하나만(`hotglow`). 타일 수백
    개에 걸면 GPU 낭비다. 타일은 그룹당 `<svg>` 하나 + `<rect>` 마다 `<title>`(1,157개 실측 문제없음).
  - `EsxiTemp` **래퍼 이름을 바꾸지 말 것** — 도구 키 `esxitemp` 는 `permissions.json`(사용자별
    허용/거부)의 값이자 `auth/toolAccess.js` 의 집행 매핑이다(v2.508 규약).
- ⚠⚠ **v2.728 — 엣지 축약 인벤토리는 부품 이름·health·state 를 싣고, 중앙 `INV_SHAPE` 와 한 쌍으로 넓힌다**(사용자 신고 iDRAC 상세 하드웨어 탭 PSU·디스크 '—' ·
  NIC 1-1~1-4 중복·전부 ⛔. `collector/compactInv.js`(의존 없는 모듈 — `agent.js` 는 재수출) + `collector/remoteInventory.js INV_SHAPE` + `idrac/nicPorts.js`·`invView.js`.
  회귀 `server/test/idracInv2728.test.js`·`compactInv.test.js` + 웹 `views/idrac/hwStatusText.test.js` — 변이 16/16):
  · 엣지만 고치면 중앙 정제가 버린다 — **새 필드는 두 곳에 함께 넣을 것**(v2.611 CEN2611-01 와 같은 유형). 구버전 엣지 판정은 값이 아니라 **키 유무**
    (`invView.statusFieldsMissing`) — 새 엣지는 빈 health('') 를 보낸다. 일련번호·부품번호·펌웨어는 여전히 싣지 않는다(500대 export 원본 4.1MB → 5.4MB 실측).
  · **NIC 포트는 Id 로 중복을 걸러낸다**(`nicPorts.dedupNicPorts` — fetchInventory 는 NetworkPorts·Ports 두 경로를 모으고 URL 로만 걸러 iDRAC 7.x 에서 2배가 됐다 —
    가짜 Redfish 재현, 실장비 응답은 미확인 추정). 링크 판정은 `nicLinkState` 하나 — `Status.State 'Enabled'`·빈 값은 unknown(회색 '?')이다. ⛔ 로 칠하지 말 것.
  · **서버 부품 요약(`idrac/serverParts.js`)은 표시 전용**이다 — 판정은 `partfault/extract/idrac.js` 를 그대로 쓰고 **partfault DB·전이·알림에 쓰지 않는다**(중앙이 위임 장비를
    판정하면 같은 부품이 두 번 열린다 — v2.548). 목록 `GET /admin/idrac` 은 `?parts=1` 일 때만 싣는다(V4·관제 콘솔 60초 폴링에는 없다) · 범위로 자른 뒤에만 · 15ms 양보.
    상세의 '파트 장애' 칸은 DB 파일이 없으면 열지도 만들지도 않는다(`partFaultDbExists`). 인벤토리 없음·불통·Systems 실패·구버전 엣지는 판정 불가(0건이라 말하지 않는다).
- **Overview 에는 지도가 없다 — 그 자리는 '서버·게스트 수량' 이다**(`web/src/views/Overview.jsx` +
  `server/src/idrac/serverByCorp.js`, v2.526 — 사용자 요청 "overview 에서 지도 없애줘" ·
  "전체 물리 서버 수량(idrac 에서 찾은 수량), 가상화 호스트 수량, 법인별 서버 수량과 guestos 수량"):
  - ⚠ **`components/WorldMap.jsx` 자체는 지우지 말 것** — 관제 콘솔(`console/pages/ConsoleOverview.jsx`)
    이 같은 컴포넌트를 쓴다. 서버의 `ui-settings` 지도 값(mapHeight/mapView/mapSpread)도 그 화면이
    계속 쓰므로 건드리지 않았다.
  - 지도가 하던 '사이트를 눌러 그 법인 호스트로 이동'(`onSelectSite`)은 **법인 이름 링크로 남겼다** —
    화면을 빼면서 진입 경로까지 없애지 않는다.
  - **물리 서버 귀속 순서는 전력 귀속과 같다**(명시 `vcenterId` → 호스트 이름 → 서비스태그).
    다르게 두면 같은 서버가 전력 화면과 다른 법인에 잡힌다. 집계는 **동기 순수 모듈**이다 —
    전력 귀속(`idrac/service.js allMeasuredPower`)은 전력 DB·OME 캐시·원격 수집기까지 읽는 **비동기**
    경로라 15초 폴링인 `/overview` 에 태울 수 없다.
  - **귀속되지 않은 서버를 아무 법인에나 넣지 않는다**(`unassigned` 로 따로 세고 화면이 밝힌다).
    **귀속 0 인 법인은 `0` 이 아니라 `—`** 다 — '서버가 없다' 가 아니라 '연결되지 않았다' 이다.
    `type === 'ome'` 는 관리 콘솔 등록이라 물리 서버로 세지 않는다(`physicalCapacity` 와 같은 기준).
  - ⚠ **`cols-4` 라는 CSS 클래스는 없다**(`styles.css` 에는 `cols-2`·`cols-3` 만). 쓰면 `.grid` 만
    걸려 1열이 되고 **카드 4장이 세로로 쌓인다** — v2.526 초판이 실제로 그랬고 **가로 넘침 0px 이라
    수치로는 안 잡혔다**(스크린샷을 읽어야 보인다). KPI 줄은 `.kpis`(auto-fit minmax 180px)를 쓸 것.
  - ★ **'서버 합계' 는 같은 장비를 두 번 세지 않는다**(v2.527 — 사용자 요청 "서버의 합/물리서버/
    가상화 호스트 이렇게 구분해서 전체 서버의 수량을 볼 수 있게", 선택 "중복 제거한 실제 대수"):
    이 현장은 **iDRAC 등록 물리 서버 대부분이 곧 ESXi 호스트**다(사용자 화면 실측 SN 27/27 ·
    HB 32/32 · AS 20/20 · GM2 30/30 · HM 38/38). `물리 서버 + 가상화 호스트` 를 그냥 더하면
    실제 대수의 거의 두 배가 된다. 그래서:
    · 표·KPI 의 열은 **`서버 합계` / `물리 전용` / `가상화 호스트`** 다. '물리 전용' 은
      **가상화 호스트로 확인되지 않은** 서버이므로 세 수가 겹치지 않고
      **`합계 = 물리 전용 + 가상화 호스트`** 항등식이 항상 성립한다(테스트가 고정).
    · ⚠ **중복 판정은 귀속(`vcenterId`)과 독립으로 해야 한다.** v2.526 은 명시 지정된 서버를
      만나면 이름·태그 조회를 **건너뛰었다** — 이 현장은 명시 지정이 흔해 그대로 두면
      **중복이 0 으로 나오고 합계가 두 배**가 된다. 되돌리지 말 것.
    · ⚠ **정직성 한계**: 중복은 **이름·서비스태그 일치**로만 찾는다. iDRAC 이름이 ESXi
      호스트명과 다르고 태그도 비어 있으면 못 걸러 합계가 실제보다 커진다. 그래서
      `matchedCount`(확인된 중복)를 **0 이어도** 화면에 적고, 0 일 때는 "중복으로 확인된 장비
      없음(이름·서비스태그가 맞지 않으면 못 찾을 수 있습니다)" 라고 말한다 —
      **'중복이 없다' 고 단정하지 말 것**.
    · 범위 제한 계정용 절단(`routes/api/overviewNsx.js physicalByCorp`)은 **법인별 맵 5개를
      전부** 같은 기준으로 잘라야 한다(`byVcenter`·`…PhysicalOnly`·`…Matched`·`…Hosts`·`…Union`).
      하나라도 빠뜨리면 범위 밖 법인의 대수가 그대로 남는다. 합계 필드도 잘린 맵에서 다시 센다.
  - **v2.666 — 법인별 표의 둘째 열은 '물리 서버(iDRAC)'(= `byVcenter`, ESXi 겸용 포함)이고 '서버·게스트 수량' 카드 5장은 지웠다**(사용자 요청).
    예전 '물리 전용' 열은 iDRAC 서버가 전부 ESXi 인 법인에서 0 이라 '물리 서버 수가 안 나온다' 로 읽혔다. 서버 합계는 여전히 중복 제거 합이라
    합계 ≠ 물리 + 가상화이고 표 머리 문구가 두 정의를 함께 말한다(물리 전용 대수는 칸 title).
  - ⚠⚠ **v2.670 — Overview '경영 보기'(`views/ExecOverview.jsx`·`execOverviewText.js` + 서버 `overview/trend.js`·`GET /overview/trend`)**
    (사용자 제공 시안 `design_handoff_exec_overview`, 선택: 전환 방식 · 추이 전부 · 전체 검증):
    · 엔지니어 보기(`Overview.jsx`)는 그대로 두고 **전환**한다. 모드는 V4 `mode.js` 규칙(저장값 → 역할 기본값, 키 `vmportal.viewMode` 공유)이고
      해시는 시안의 `?view=` 가 아니라 **`#/overview/exec|eng`**(첫 세그먼트가 탭이라 질의를 붙이면 탭 판정이 깨진다) — 그 탭에만, 저장 안 함.
    · 추이는 새 수집이 아니다 — VM(vmtrack 00·12시) · 스토리지(capacityHistoryAll — 카드와 같은 장비 집합) · **서버 전력만**(power_hourly).
      물리 서버 수는 시계열이 없어 그리지 않는다(`no-series`). **부분 합 칸은 null**(빠진 vCenter·장비, 보고 서버 수가 직전 2칸 최대의 90% 미만).
      ⚠ 전력의 기준을 '창 전체 최대' 로 두지 말 것 — 증설한 현장에서 증설 이전 칸이 전부 지워진다(목 데이터로 재현).
    · ⚠ **전력 추이는 칸마다 대표 2시간(`POWER_SAMPLES_PER_BUCKET`)만 인덱스로 읽는다** — 창 전체를 서버별로 묶는 첫 구현은 서버 1천 × 90일에서
      **3.7초 동기 정지**였다(실측). 지금 164ms · 결과 5분 캐시(범위 키). 칸 값은 '칸 전체 평균' 이 아니라 대표 시간 평균이고 각주가 말한다.
    · 범위 계정: 스토리지·전력 추이 null + 사유(카드와 같은 규칙). 주의 항목의 capacity-forecast·license-expiry 는 **마운트 1회**(폴링 금지)이고
      도구 권한을 먼저 본다 — 403 은 '읽기 실패' 가 아니라 '권한 없음' 으로 말한다. ⚠ 인증을 끈 목 서버는 권한 배열이 없어 `can()` 이 참이다(실측 403 2건).
    · 리전 차트 묶음(유럽/북미/아시아(중국 포함)/대한민국)은 `execOverviewText.chartGroup` 하나 — 두 보기가 같이 쓴다. **데이터 리전 값은 바꾸지 않는다**.
    · 스파크라인은 변화가 값의 5% 미만이면 축을 넓힌다(잔물결을 급경사로 과장하지 않는다) · 증감이 표시 단위로 0 이면 '±0'('−0.0 kW' 금지).
  - **v2.677 — 경영 보기 머리 문구('전 세계 …'·vCenter 줄)는 지웠고 KPI 넷째 칸은 '네트워크 스위치'(CVP 등록 수, `cardMeta('network')`)다**(사용자 요청). 연결 불가·첫 수집 중 상태는 헤더·상태바·주의 항목이 말한다 — 머리 문구를 되살리지 말 것. 서버 `/overview/trend` 의 전력 계열은 남아 있지만 이 화면은 더 그리지 않는다.
  - **v2.678 — 경영 보기 KPI 5번째 칸 'GPU 카드' 는 iDRAC 인벤토리 기준이다**(`execOverviewText.gpuKpi`, 사용자 선택 — ESXi 호스트 GPU 는 세지 않는다. 더하면 같은 카드를 두 번 셀 수 있다). 인벤토리를 한 대도 못 읽었으면 '—', 일부만 읽었으면 '최소값' 이라 말한다. 아래 인벤토리 줄의 GPU(장)도 같은 함수를 쓴다.
  - ⚠⚠ **v2.683 — GPU 카드 수량은 `server/src/idrac/gpuCount.js idracGpuCounts` 하나다**(사용자 신고 Overview 455 vs 서버 분석 › GPU 찾기 463 · 결정 "iDRAC 에 등록된 카드만"): 합계 = 활성·비-OME 서버의 iDRAC 인벤토리 GPU 전부(오래된 인벤토리·모델 미상 포함, `gpusStale`·`gpusUnnamed` 로 따로 밝힘). **SSH 등록 GPU 물리 서버(`gpu/physicalRegistry`)의 카드는 합계·모델 집계에 넣지 않는다** — 같은 박스가 iDRAC 에도 있으면 두 번 센다(OS IP ≠ BMC IP 라 가릴 수 없다). GPU 찾기 머리말은 `gpuFinderText.gpuFinderNote` 가 말한다. 두 화면 중 하나에 집계를 다시 인라인으로 두지 말 것(`gpuCount2683.test.js` ②).
  - **v2.671 — Platform(vCenter 목록) 검색창이 전체 vCenter VM 이름도 찾는다**(`views/VCenters.jsx VmNameSearch` + `vcVmSearchText.js` +
    `GET /vms?nameOnly=1`): 두 글자 이상 · 입력 멈춘 뒤 300ms 1회(폴링 금지) · 앞 50대 + 전체 개수 · inv.vms 권한을 먼저 본다 · 범위는 서버
    applyFilters 가 강제. `nameOnly` 가 없으면 /vms 는 예전처럼 이름·게스트 OS·IP·호스트를 본다(다른 화면 영향 없음).
  - ⚠⚠ **v2.672 — 운영 장애: 여러 키를 도는 장기 조회는 `historyRollup` 만 쓴다(원본 폴백 금지)**(`metrics/db.js historyRollup` ·
    `tools/dsGrowth.js` · `util/timeSlice.js` · `insights/forecast.js`, 회귀 `server/test/capForecast2672.test.js` — 변이 4종 전부 검출):
    · 증상(2026-10-01 운영 v2.671): ERR_CONNECTION_TIMED_OUT · stallwatch '약 64~70초 멈춤' 반복 · 스택 `metrics/db.js implHistory`(원본 폴백 줄) ←
      `/tools/capacity-forecast` · 힙 16~18%(nmon: Commit_AS 4GB / RAM 48GB · 파일 캐시 43.8GB) — **메모리가 아니라 동기 SQL 이었다**.
    · 원인 셋: ① `history()` 는 롤업 도입 이전 원본이 있으면 원본으로 폴백하는데(v2.600 DB2600-02) **원본 보존 기본은 5년**
      (`TEMP_RAW_RETENTION_DAYS` 기본 0 = 롤업 기간을 따른다)이고 `ds_usedgb` 는 dead-band 대상이 아니라 분마다 저장된다 —
      키 하나 120일 = 원본 약 17만 행 ② '100개마다 setImmediate' 라 한 건이 느리면 100개 사이가 64~70초 ③ memo 키가 스냅샷 시각이라
      30초마다 새 계산이 **겹쳐** 시작됐다. v2.670 경영 보기가 마운트마다 부르면서 가끔이던 일이 늘 일어났다.
    · 규칙: **여러 키를 도는 루프는 `historyRollup`**(원본으로 절대 떨어지지 않는다 · 버킷은 1시간 정배수로 맞춘다) · 무거운 파생값은
      **스냅샷과 무관한 캐시 + 동시 계산 1건**(stale-while-revalidate — 캐시가 없거나 새 키가 많을 때만 기다린다) · 양보는 **시간 기준**
      (`createYielder` — 개수 기준 금지). 구버전 db 객체(historyRollup 없음)면 `history()` 로 되돌리지 말고 오류로 밝힌다.
    · 대가(정직): 롤업 도입 이전 구간은 예측에 쓰지 않는다 — 항목 `growthPoints`·`growthSince`, 응답 `growth`(출처·기준 시각)로 밝힌다.
    · ✅ (v2.672 가 남긴 위험 — **v2.675 에 고쳤다**, 아래 v2.675 항목) 한 키 차트의 원본 폴백은 롤업 백필(`metrics/rollupBackfill.js`)로 ·
      이상 탐지의 원본 한 문장 집계는 `historyAllSliced`(1시간 조각 + 양보)로 · 첫 수집 중 0 표시는 첫 병합 전 골격(`initial`)으로.
      ⚠ 백필이 끝나기 전(기동 5분 뒤 시작)에는 한 키 차트가 여전히 원본을 읽을 수 있다.
  - ⚠⚠ **v2.673 — 같은 날 두 번째 멈춤 지점: 로그인 실패 분석(`security/loginFails.js`)은 좁은 조건 1회 · 1시간 조각 · 주기 감시는 증분**
    (`logs/loginFailPattern.js` 판정 단일 소스 + `logs/db.js loginFailCandidates`, 회귀 `server/test/loginFails2673.test.js` — 변이 4종 전부 검출):
    · 증상: v2.672 를 적용하기 전 운영 stallwatch 가 `analyzeLoginFails` 에서 14초 넘게 멈춘 것을 잡았다. 로그인 실패 모니터는 **기본 켜짐 · 15분 주기**.
    · 원인: vCenter 이벤트 7일치를 'login'·'auth'·'fail'·'로그인' 으로 **네 번** LIKE 검색(검색어마다 5,000행) — 드문 단어는 매번 7일 전체를 쉬지 않고 훑었다
      (재현: 이벤트 100만 행에 849ms). ⚠ 같은 상한 때문에 흔한 정상 로그인 이벤트가 5,000행을 채워 **실제 실패를 덜 셌다**(재현: 1,000건 중 30건).
    · 규칙: 판정은 정규식(`TYPE_RE`·`MSG_RE`) 하나이고 SQL 은 **같은 뜻의 상위집합**(`LOGIN_FAIL_SQL`)으로 후보만 좁힌다 — 정규식에 갈래를 더하면 SQL 에도
      더할 것(테스트가 갈래마다 실제 SQLite 로 '놓친 실패 0' 을 고정). 훑기는 **최근 1시간 조각부터 거슬러** 시간 기준 양보 · 첫 조각은 위가 열려 있다
      (vCenter 시계가 앞선 실패) · 상한은 실패에만(2만, 넘으면 `scan.truncated`). **주기 감시만 증분**(직전 2시간 재훑기 · 6시간마다 전 범위) — 화면 수동 분석은 언제나 전 범위.
    · ⚠ 비용은 메시지 LIKE 12개가 대부분이다(재현 100만 행: 행 읽기 0.25초 · 조건 전체 1.46초). 조건을 줄여 빠르게 하려면 놓치는 실패가 생긴다 — 그래서 증분을 택했다.
    · 정직 기록: 2시간보다 늦게 수집된 옛 이벤트는 다음 6시간 전 범위 훑기까지 자동 감시 집계에서 빠질 수 있다.
      ✅ 화면의 `scan` 표시(훑은 기간·후보·조각·잘림·분석 시각)는 v2.675 에 넣었다(`views/loginFailsText.js scanNote`·`analyzedAtText`).
  - ⚠⚠ **v2.674 — 포탈 DB 용량 예측은 '파일에 남긴 일 표본의 기울기' 다. 메모리 표본만으로 예측하지 말 것**
    (`insights/portalDb.js` + `portal-db-size-history.json`(상태 파일) + 웹 `views/tools/portalDbText.js`, 사용자 신고 "1개월·6개월·1년 후가 안 나와" ·
    요청 "1주일 후 · 1일 증가량 추가". 회귀 `server/test/portalDbForecast2674.test.js` — 변이 5종(영속·일 기울기·짧은 관측·급감 처리·감소 고정) 전부 검출):
    · 원인: 표본이 메모리에만 있어 재시작마다 지워졌고 관측 1시간 미만이면 예측이 비었다(업그레이드가 잦아 거의 늘 비었다). 30분 표본을 48배 늘린 '일 증가량' 도 냈다.
    · 규칙: 최근 표본(10분, 300개) + 일 표본(한국 시각 하루 마지막, 400일)을 파일에 남긴다 · 일 표본이 2일 이상이면 최근 30일 최소제곱 기울기,
      아니면 최근 표본 처음·끝(1시간 미만이면 일 증가량 null — 숫자를 지어내지 않는다) · 출발점은 **지금 실제 파일 크기**.
    · ⚠⚠ **크게 줄어든 지점(직전의 80% 미만 — 정리·VACUUM·이전) 앞의 일 표본은 쓰지 않는다.** 섞으면 기울기가 큰 음수가 되어 '1년 후 0 B' 가 된다
      (v2.674 Chromium 검증에서 발견 — 보존일 축소 + VACUUM 을 권한 바로 그 상황이다). 감소 추세면 예측은 지금 크기다(`shrinking:true`, 0 으로 내리지 않는다).
    · ⚠⚠ **합계 = 파일별 예측의 합**(줄어드는 파일은 증가 0 — 그 파일의 예측과 같은 규칙. 음수를 더하면 정리 중인 파일이 다른 파일의 증가를 지운다) ·
      **합계 신뢰도는 '증가량이 어디서 나왔는가'** 로 정한다(1일 미만 관측에서 나온 증가가 10% 이상이면 낮음, 7일 미만이 10% 이상이면 보통 — `shortShare`).
      `spanMax`(가장 오래 본 파일)로 정하면 막 생긴 파일 셋의 1시간 관측(증가량의 99%)을 '신뢰도 높음' 으로 말했다(v2.674 Chromium 검증에서 발견).
      표의 '증가/일' 칸도 짧은 관측이면 '관측 짧음' 을 붙인다 — 30일 기울기와 1시간을 늘린 값을 같은 모양으로 보이지 말 것.
  - **v2.674 — 포탈 DB '📖 자세히' 팝업 설명은 `insights/dbGuideData.js` 하나다**(`dbGuide.js guideFor` + `GET /admin/portal-db/guide?file=` adminOnly·fleetOnly,
    폴링 응답에 싣지 않고 팝업을 열 때 한 파일만). 파일마다 코드를 읽고 쓴 설명(근거 `sources`)이고 확인 못 한 것은 '(추정)'. ⚠ **PURPOSES 에 파일을 더하면
    설명도 더할 것** — `test/portalDbGuide2674.test.js` 가 PURPOSES ∪ 이전 대상 DB 전부의 설명·필수 필드·백틱/별표 0 을 고정한다. 주기·보존 기본값·화면 이름이 바뀌면
    설명도 틀려진다 — 그 설정을 바꾸는 릴리스에서 이 파일을 함께 볼 것.
    · 함께 고친 것: 로그인 실패 기록이 깨진 줄 하나로 전체를 버리고 덮어쓰던 것(줄 단위 · `loginStoreSkippedLines`) · `ipam-scan-agents.json` 상태 파일 등록 ·
      공용 `Modal`(resizable)의 min-width 가 max-width 를 이겨 400px 에서 잘리던 것(`min(값, 95vw)`) · 한 줄 설명 8건 + 상세 2건.
    · 설명을 쓰려고 코드를 확인하다 찾은 **v2.643 super_admin 누락 3곳**: 긴급중단 승인자 판정(`emergencyStop.approverRoleIssue` — noainred 를
      '관리자가 아닙니다' 로 거부했다) · 보안 자가진단 OTP 범위 · OTP 콘솔 도구 `--list`. 셋 다 저장 역할을 `'admin'` 문자열로 비교했다 —
      **`getUser`·`listUsers` 의 역할을 비교할 때는 `isAdminTier`**(server/CLAUDE.md v2.643 절). OTP 콘솔 도구는 완료 뒤 '재시작' 을 안내한다
      (포탈은 users.json 을 기동 때 한 번 읽어 메모리에 두고 다시 읽지 않는다 — 재시작 전 저장이 도구의 변경을 덮어쓴다).
      다음 단계 안내(`--confirm`)도 래퍼가 넘긴 호출 형태(`OTP_ENROLL_CMD` — 예 `sudo vmware-portal-otp`)를 쓴다. 예전에는 언제나
      `node server/src/tools/otp-enroll.js` 를 안내해 그대로 따라 하면 CONFIG_DIR 이 달라졌다(회귀 `test/otpToolHint2674.test.js`).
    · ⚠ `registerStateFile('x.json')` 을 `path.join(config.configDir, …)` **안에** 넣지 말 것 — `scripts/config-doc.mjs` 가 그 리터럴 모양으로 파일을 찾아 문서에서 빠진다(이번에 185 → 184 로 줄었다).
  - ⚠⚠ **v2.675 — 운영 멈춤 후보 정리: '행 수에 비례하는 동기 SQL' 을 기동·화면 경로에서 뺐다. 숫자는 합성 대용량 DB 실측이다**
    (사용자 요청 "코드개선 해줘" · 선택: **운영 멈춤 후보 우선** · 전체 검증. 회귀 `server/test/stall2675.test.js`(9건) + 웹 `views/stall2675.test.js`(25건) —
    **변이 37종 중 36종 검출**(남은 1종은 결과가 같은 동등 변이 — 백필 하한 시간의 원본이 비어 있는 경우)):
    · **잰 방법**: 운영 규모 합성 DB — 지표 `ds_usedgb` 1,100키 × 분 단위 × 20일 = 3,168만 행·4.5GB(앞 12일은 롤업 도입 이전 원본) ·
      iDRAC 전력 1,000대 × 15일 = 2,160만 행·1.9GB. `node --import` 느린 SQL 훅(prepare 가로채기)과 stallwatch 로 고치기 전·후를 **같은 코드 경로**로 쟀다.
      ⚠ 운영 DB 로는 재지 못했다 — 운영 수치는 행 수에 비례해 달라진다(추정).
    · ⚠⚠ **'키별 최신값' 을 `GROUP BY k` + `MAX(ts)` 로 만들지 말 것 — 인덱스를 건너뛰며 키를 찾는다(재귀 CTE, loose index scan)**:
      지표 최신값 시드 14,722.9ms → 8.9ms · iDRAC 전력 최신값 시드 1,606ms → 44.8ms · 지표 키 목록(`keysOf`) 1,708.8ms → 11.1ms. 셋 다 기동 직후
      첫 `getDb()`·첫 화면에서 돌았다. 결과는 예전과 같다(테스트 대조). 이 형태는 `(metric, k, ts)`·`(server_id, ts)` 인덱스가 있어야 빠르다 —
      그 인덱스를 지우거나 GROUP BY 로 되돌리면 다시 행 수에 비례한다. v2.550.3 `usage_latest` · v2.292 `withLatestCache` 와 같은 교훈의 세 번째다.
    · ⚠⚠ **`meta()`(MIN·MAX·COUNT 한 문장)를 화면 경로에서 부르지 말 것** — v2.550.3 '집계 둘 이상이면 풀스캔' 의 재발이었다(GPU 추이 메타 2,348.7ms).
      `metaRange`(MIN·MAX **단독 문장** 2개 — 0.1ms) + 개수가 꼭 필요하면 `countAsync`(6시간 조각·양보 — 총 약 1.1초, 최장 멈춤 16.6ms). GPU series-meta 는 5분 기억.
      비었는지 확인은 `EXISTS`(iDRAC 롤업 마이그레이션 판정이 기동마다 `COUNT(*)` 를 했다).
    · ⚠⚠ **이상 탐지는 `historyAllSliced` — 원본 한 문장 집계(`historyAll`)를 요청 경로에서 쓰지 말 것**: 1시간 조각(버킷 정배수) · 맨 위 조각은 위가 열려 있다
      (시계가 앞선 표본) · 최신 조각부터 키당 상한 · **마지막 조립도 키마다 양보**(조각만 나누면 조립에서 약 250ms 가 남았다 — 자체 측정으로 잡았다).
      응답 16,297ms → 1,248ms · 최장 멈춤 1,934.9ms → 71.8ms. 결과는 `historyAll` 과 같다(6가지 조건 대조).
    · **롤업 백필**(`metrics/rollupBackfill.js` — v2.672 가 '근본 해법' 이라 적은 것): 롤업 도입(v2.252) 이전 원본을 `samples_hourly` 로 **한 번** 옮긴다.
      기동 5분 뒤(`METRICS_ROLLUP_BACKFILL_DELAY_MS`) · 키마다 최신 구간부터 · `INSERT OR IGNORE`(이미 있는 시간은 건드리지 않는다) · 재개 지점은 MIN(h) ·
      끝나면 `samples_meta` 표지(다시 하지 않는다) · 40ms 일하고 80ms 쉰다 · 디스크 여유 가드(`METRICS_ROLLUP_BACKFILL_MIN_FREE_GB` 기본 5 — 미만이면
      `disk-low` 로 멈추고 사유를 남긴다) · 진행이 없는 키는 건너뛰고 센다(`stuckKeys` — 무한 루프 방지) · `METRICS_ROLLUP_BACKFILL=0` 으로 끈다.
      ⚠ **원본은 지우지 않는다**(보존 정책은 그대로). 실측 1,897만 행 → 시간당 31만 6,800행 · 153초 · 이전 중 멈춤 경고 0건 · 이전 뒤 한 키 365일 차트
      56.4ms → 1.6ms. 상태는 `/admin/metrics/settings` 의 `status.rollupBackfill` → 웹 `rollupBackfillText.js`(범위 관리자에게는 state·시각만 — 키·행 수는
      전 함대 집계). ⚠ 지연 env 는 `numOrNull` 로 읽는다(`KEY=` 빈 값은 미지정 — v2.618 BUG-1 규약). 백필 로그의 소요 시간은 **실제 시계**(주입한 now 아님).
    · ⚠⚠ **첫 병합 전에는 '골격' 을 먼저 게시한다**(`store.publishSkeleton` — 등록부만으로 vCenter 별 상태: 대기·비활성·점검·site→대기·인증 정지→불가,
      인벤토리 0, `initial:true`. 원장 동기화·전력 오버레이는 부르지 않는다). `/overview`·`/health` 가 `initial` 을 싣고, 화면은 그 동안 **0 이 아니라**
      '첫 수집 중' 을 말한다 — 개요(엔지니어·경영·V6)는 `overviewCardsText.firstCollectNotice`, V6 서버 3구분은 null, 하단 상태바(개발 포탈·V6)는
      `views/statusBarText.statusCounts`(한 벌 — 두 상태바가 같이 쓴다). `/metrics` 는 첫 수집 중 vCenter 를 0(다운)으로 내보내지 않는다.
      ⚠ 응답의 개수 필드(hosts·vms…)는 구버전 화면 호환으로 0 그대로다 — **화면이 `initial` 을 먼저 볼 것**. 읽은 호스트가 없으면 `/health` 의
      `cpuUsagePct` 는 null(예전 `|| 0` 은 '0%' 라는 거짓). 병합이 한 번 일어나면 다시 골격을 내지 않는다(`_merged`).
    · 로그인 실패 분석: 반복 공격 판정을 대상마다 전체 실패를 다시 훑던 것(대상 × 실패)에서 **한 번 훑기**로(예전 구현과 대조 테스트) · 최근 창 기준은
      분석 시각(`now`) · 응답 `scan` 에 `rowsMax`·`days` · 라우트는 같은 조건 60초 기억 + 동시 요청 합류(`snapMemo('loginFails')`), '지금 분석' 이 비운다 ·
      화면은 분석 5분마다·상태 30초마다 부르고 훑은 범위·잘림·분석 시각을 말한다.
    · 헤더 'N/M vCenter' 의 분모는 **비활성을 뺀 수**다 — v2.617 이 '헤더도 분모에서 뺐다' 고 적었지만 개발 포탈 헤더는 빠져 있었다(V6 와 숫자가 달랐다).
    · ⚠ 작업 방식: ① `pkill -f '<패턴>'` 은 그 패턴을 담은 **자기 셸까지 죽인다**(exit 144) — PID 를 `/proc/<pid>/environ` 의 PORT 로 찾아 kill 할 것
      ② 골격 화면은 첫 연결 시한(15초 × 재시도) 동안만 유지된다 — Chromium 확인은 서버 재시작 직후 곧바로 찍고, 그 순간의 `/health` 를 함께 기록한다
      ③ 변이 검증의 드레인 루프는 횟수를 묶을 것(진행 없음 가드를 되돌리는 변이가 테스트를 무한 루프로 만든다 — 실제로 겪었다).
  - ⚠ **표 안의 클릭 가능한 텍스트에 `<a>` 기본 링크 색을 쓰지 말 것**(v2.527 사용자 신고
    "법인 글자가 파란색이라서 안보여"): 이 어두운 표에서 링크 파랑은 읽기 어렵다. **표의 다른
    글자와 같은 색**(`color:'inherit'`)을 쓰고 클릭 가능함은 **점선 밑줄**로 알린다
    (`App.jsx:409` 의 `openList` 관례 — `cursor:'pointer'` + `textDecoration:'underline dotted'`
    + `textUnderlineOffset:3`). 키보드 접근을 위해 `role="button"`·`tabIndex`·Enter/Space 처리도 함께.
- **전력 latest 인메모리 캐시**(`idrac/db.js withLatestCache`): latestAll(GROUP BY MAX)은 테이블 풀스캔이라(90일 수렴 시 수억 행) 매 30초 3회 호출이 초 단위 블로킹이었음. 기동 시 1회 시드 후 쓰기 경로에서 O(1) 갱신 — **getDb() 래퍼를 우회한 직접 쓰기 금지**(캐시가 낡음). 전력 대시보드 24h 집계는 `power_hourly` 롤업이 담당한다(`idrac/db.js`) — v2.503 정정: 여기 적혀 있던 `idrac/service.js aggCache` 60초 캐시는 **v2.292 에 삭제됐다**(코드 주석이 직접 그렇게 밝히고 있는데 이 문서만 낡아 있었다).
- (구 '미해결 후속' 2건 — 적용 완료) 전력 대시보드 시간당 롤업 테이블은 `power_hourly`
  (idrac/db.js, 적재 트랜잭션 내 증분 upsert)로, 위임 잡 인출 2단계 확인응답(claim→ack)은
  v2.290(central/captureJobs.js — claim 기한 + 재수확 reap + 재시도 상한, idracScanJobs 패턴
  이식)으로 해결됨. **새 위임 잡 큐를 추가할 때 같은 claim→ack 패턴을 따를 것.**
- ⚠⚠ **서버 온도 › 센서 상세(v2.659) — iDRAC 전 센서. 판정은 장비 Health → 장비 임계값 순이고, 포탈은 임계를 지어내지 않는다**
  (`idrac/sensorDetail.js`(순수 판정) · `sensorDetailCache.js` · `redfish.js fetchSensorCollection` · `tools/serverSensors.js` ·
  `routes/api/serverSensors.js` + 웹 `views/tools/serverTemp/SensorDetailView.jsx`·`sensorDetailText.js`, 사용자 요청 "서버 온도를 세부적으로 ·
  iDRAC 모든 센서 · inlet 으로 전산실 온도 · CPU 를 온도와 CPU performance 로 · GPU 를 GPU 온도로". 선택: Sensors 컬렉션 전부 · CPU 사용률은
  베어메탈 사용률 재사용 · 전체 검증. 회귀 `server/test/serverSensors2659.test.js` + 웹 `sensorDetailText.test.js`):
  - **Thermal 임계값은 원래 받던 응답에 있었다** — `fetchSensors` 가 버리던 것을 `thermalDetail` 로 살렸다(왕복 0). 시계열(sensorStore)에는 싣지 않는다.
  - **Sensors 컬렉션은 인벤토리 주기(30분)에만** — `$expand=*($levels=1)` 1회가 기본, 거부하면 확장 없이 다시, 멤버를 하나씩 읽는 경우는
    `IDRAC_SENSOR_MEMBER_MAX`(250)·`IDRAC_SENSOR_BUDGET_MS`(45초) 안에서 동시 4. 못 읽은 멤버는 `notRead`, 404 섀시는 `absent`(실패 아님),
    인증 거부는 던진다. ⚠ 이 현장 iDRAC 의 $expand 응답은 확인하지 못했다(가짜 Redfish 로만 검증 — 정직 기록).
  - 상태 다섯(ok/warn/crit/**unknown**/**absent**) — 순서 빈 슬롯 → Health → 임계. 임계도 Health 도 없으면 unknown(정상 아님).
  - 역할은 **이름·PhysicalContext 추정**이고 순서가 계약이다: 전원공급장치 → 흡기·배기 → GPU → CPU → DIMM. PSU 를 흡기보다 먼저 보지 않으면
    HPE '32-P/S 1 Inlet' 이 전산실 온도가 된다(v2.621 DATA-04 와 같은 규칙).
  - CPU 사용률 출처 순서: bmusage 최신값(서비스태그·id·fleetId 대소문자 무시) → iDRAC 텔레메트리(sensorStore latest.cpu) → Sensors 퍼센트 CPU 센서.
    **출처를 칸에 적고**, 오래된 값은 stale, 전부 없고 bmusage 가 꺼져 있으면 'off'. GPU 온도는 **사용률이 아니다**(v2.650 규약) — 문구가 말한다.
  - 신선도: Thermal 이 있으면 `sampleMaxAgeMs`(폴 주기 반영), 컬렉션만 있으면 75분. 낡은 상세·상세 없음은 요약(전산실 온도·경고 수)에서 빼고 따로 센다.
  - 엣지: export 에 `sensorDetail`(콤팩트, 서버당 150) — 중앙 `sanitizeRemoteSensorDetail` 가 `expandCompact` 로 되돌리며 **상태를 다시 판정**한다
    (엣지 state 를 믿지 않는다). **새 필드를 엣지 export 에 더하면 이 정제에도 더할 것**(v2.611 CEN2611-01).
  - 캐시 `idrac-sensor-cache.json` 은 상태 파일(백업 감시 제외)이고 손상이면 새로 시작한다(arch2582 CACHE_OK). 파일명은 리터럴로 둔다(config-doc 생성기).
  - 화면: 폴링하지 않는다(마운트 1회 + 새로고침). 비-admin 은 IP 로 등록된 id·name 을 가린다(상세 조회는 토큰을 되찾는다). 표 `.sd-table` 최소폭 1000px.
    ⚠ 탭 5개가 되며 서버 온도 `Segment` 가 400px 에서 페이지를 51px 밀어냈다 — `flexWrap:'wrap'` 로 고쳤다(같은 탭 묶음을 쓰는 '서버별' 탭도 같이 넘쳤다 · 수정 후 두 탭 모두 0 · 변경 전 코드와의 A/B 는 하지 않았다).
- ⚠⚠ **iDRAC 통합 추이(v2.660) — 새 수집이 아니라 샘플러 적재 3계열 + 기간 조회. 데이터센터는 스캔 대역 이름이다**
  (`idrac/serverTrendSeries.js` · `idrac/scanSite.js` · `routes/admin/idracTrend.js` + metrics `historyRange` · 전력 `bucketRange` + 웹
  `views/tools/IdracTrendTool.jsx`·`idracTrendText.js`, 사용자 제공 핸드오프 `design_handoff_idrac_trend`. 선택: 데이터센터 = **스캔 대역 이름** ·
  전체 검증. 같은 릴리스에 사용자 요청 "미 가상화 물리서버도 idrac scan 할때 사용한 agent 가 속한 데이터 센터로 분류". 회귀
  `server/test/idracTrend2660.test.js`(실제 metrics·전력 DB + 실제 admin 라우터) + 웹 `idracTrendText.test.js`):
  - **계열**: `idracusage_cpu`(dead-band 없음 — 사용률 규약) · `idractemp_cpu`·`idractemp_gpu`(온도 dead-band 0.5℃ — `deadband.js policyKeyFor`).
    `idractemp_max`·inlet·exhaust 는 **예전 그대로 전량 저장**이다(기존 화면이 분 단위 원본을 step 없이 읽는다 — 바꾸면 공백이 생긴다).
    `idractemp_cpu` 가 dead-band 가 됐으므로 `/idrac/:id/temp-history` 는 `historyStep` 으로 읽는다. 상세 모드(`IDRAC_TEMP_SERIES_DETAIL`)면
    serverTempSeries 가 idractemp_cpu 를 적재하므로 여기서는 건너뛴다(두 번 적재 금지). GPU 판정은 `sensorDetail.roleOf`(센서 상세와 같은 판정).
  - **기간 조회는 끝이 있다**(`historyRange`·`bucketRange`) — `history()` 는 '지금까지' 만 받아 과거 기간을 보려면 지금까지 전부 읽어야 했다.
    1시간 정배수 버킷은 롤업, 짧은 버킷의 dead-band 계열(온도·전력)은 step 채움(창 직전 행 이월, 최대 간격 + 5분까지만). ⚠ step 은
    실제 중단 직전 약 35분을 이어 그린다(dead-band 에서 '안 변함' 과 '멈춤' 을 원본만으로 구분할 수 없다 — 기존 historyStep 과 같은 한계).
  - **데이터센터 = 그 서버 IP 를 포함하는 iDRAC 스캔 대역 이름**(`scanSite.js` — 대역을 펼치지 않고 [lo,hi] 구간 비교, 겹치면 가장 좁은 대역,
    **다른 법인 대역이 겹치면 정하지 않음**). 같은 색인이 서버 분석의 **법인 보강**(`analysisServers.withScanDatacenter`)을 한다 — 법인이 비고
    vCenter→법인 할당도 없는 서버만, 에이전트가 속한 데이터센터(모르면 대역의 법인)로. `dcSource` 로 근거를 밝힌다. 판정을 복제하지 말 것.
  - 보관: 조회 가능 기간 `IDRAC_TREND_RETENTION_DAYS`(기본 365, metrics 롤업 보존보다 길 수 없다). 전력은 전력 DB 보관(기본 90일)이라 응답
    `retention.powerDays` 를 화면이 말한다. 첫 적재(`firstTs`) 이전은 무응답이 아니라 '수집 전' 이다(회색 무응답 칸을 칠하지 않는다).
  - 엣지: export 센서 요약에 `cpu`(0~100)를 싣고 중앙 `sanitizeRemoteSensors` 가 받는다 — 위임 서버 CPU 사용률은 엣지 2.660 이 필요하다.
  - CSV: `data.csv` + adminOnly + 동시 1건(`exportBusy`) · 데이터센터 전체 300대 상한(`X-Omitted-Servers`) · BOM · 빈 칸 결측 ·
    `filename=` ASCII 대체 이름에도 기간·시각을 싣는다(웹 `downloadFile` 이 그것을 먼저 읽는다).
  - 화면: 폴링은 `usePolling`(1시간 범위만 30초) · KPI 는 720px 이하 2×2(`.idrac-trend-kpis` — 4칸이면 400px 에서 라벨이 말줄임으로 사라졌다,
    스크린샷 판독) · 도구 키 `idrac-trend`(adminOnly — 주 API 가 /api/admin). V4·V5·V6 트리 · toolcats · toolAccess 선언에 등록했다.
  - ⚠ 정직 기록: 실장비 iDRAC 으로는 보지 못했다 — 목 서버에 합성 적재(3일)를 심어 Chromium 1440/400 으로 확인했다.
- ⚠⚠ **iDRAC 통합 추이 보강(v2.661) — CPU 사용률은 대체 출처로 채우되 출처를 밝히고, 엣지 서버 전력은 `rmt:` 키로 찾는다**
  (`idrac/serverTrendSeries.js CPU_FALLBACK_METRICS`·`bmCpuOf`·`hostCpuFrom` · `bmusage/cpuLatest.js`(센서 상세와 공용) ·
  `bmusage/db.js usageCpuRange` · `routes/admin/idracTrend.js mergeCpuSeries`·`powerKeyOf`·`export.xlsx` · `util/xlsxChart.js` +
  웹 `IdracTrendTool.jsx`·`idracTrendText.js`, 사용자 신고 "CPU 온도·GPU 온도는 나오는데 CPU 사용률과 소비 전력은 안 나와" + 요청
  "엑셀로 차트를 그려 내보내기" · "가상화 서버는 2개(ESXi·iDRAC 상세)" · "흡기/배기 카드 + 위치 변경" · "GPU 온도가 있는 서버만". 회귀
  `server/test/idracTrend2661.test.js` + 웹 `idracTrendText.test.js`):
  - **CPU 사용률이 빈 원인은 라이선스다** — Dell 텔레메트리 SystemUsage 는 Datacenter 전용(v2.554)이고 이 현장은 Enterprise 다. 샘플러가 한 서버·한 주기에
    **한 계열만** 적재한다: `idracusage_cpu`(텔레메트리) > `idracusage_cpu_os`(bmusage 최신값 — 센서 상세와 같은 행·같은 신선도) >
    `idracusage_cpu_vc`(ESXi 호스트 CPU — 서비스태그 일치 · 연결된 호스트 · 샘플러의 freshHosts 만). 출처가 다른 값을 한 계열에 섞지 않으므로 조회가 버킷마다
    출처를 고르고 `cpuSources` 로 밝힌다. **빈 버킷만** 중앙 bmusage 원시 이력(`usageCpuRange` — 대소문자 변형 키로 PK 선탐색, COLLATE NOCASE 금지)으로 채운다.
    ⚠ 엣지 수집 서버의 bmusage 이력은 엣지 DB 에만 있어 과거 구간을 채울 수 없다(정직 기록 — 앞으로는 샘플러가 엣지 보관분 최신값으로 쌓는다).
  - **엣지 서버의 전력 키는 서버 id 가 아니다** — puller 는 `rmt:<호스트>`(충돌 시 `rmt:<수집서버>:<호스트>`)로 적재한다. `powerKeyOf` 가 지금 보고 중인
    항목(수집 서버 + 엣지 서버 id)의 dbKey 를 쓰고, 없으면(중앙 재시작 직후) 법인 축 키만 본다. **법인 축 없는 `rmt:<이름>` 을 추측으로 쓰지 말 것**(v2.605).
  - **흡기·배기는 전용 계열 `idractrend_inlet`·`idractrend_exhaust`(온도 dead-band)** — 상세 모드의 `idractemp_inlet`·`exhaust` 는 전량 저장이고 기존 화면이
    원본을 step 없이 읽으므로 그 이름에 dead-band 를 걸지 말 것. 롤업 행은 서버당 연 8,760 × 2 가 늘어난다(`IDRAC_TREND_AIRFLOW=false` 로 끈다).
  - **엑셀 차트는 DrawingML 을 직접 넣는다**(exceljs 4.4 는 차트를 못 만든다 — 이미지로 넣으면 값을 고칠 수 없다). jszip 은 exceljs 의 의존성을 그 위치에서
    불러온다(새 의존성 없음). `dispBlanksAs gap`(결측을 잇지 않는다) · 전력은 보조 축 · 시트의 `<drawing>` 은 `legacyDrawing`·`tableParts`·`extLst` 앞.
    ⚠ 정직 기록: 이 컨테이너의 LibreOffice 에는 Calc 가 없어 **엑셀/Calc 로 열어 그려지는 것은 보지 못했다** — openpyxl 이 차트·계열 참조를 읽고 재저장하는 것과
    exceljs 재로드까지 확인했다. 첫 실사용에서 엑셀로 열어 확인할 것.
  - 카드 순서는 **브라우저 저장**(`idracTrend.cardOrder`, try/catch)이다 — 서버 설정으로 두면 한 사람이 바꾼 순서가 모두에게 바뀐다. 모르는 키는 버리고 새 카드는 뒤에 붙인다.
  - 'GPU 서버만' = 최신 센서의 GPU 역할 온도(roleOf) 또는 추이 DB 에 `idractemp_gpu` 계열이 있음(`metrics db.keysOf` — 한 번에 읽는다. 서버마다 metaKey 를 부르지 말 것 —
    NDJSON 폴백은 키마다 전량을 훑는다). 데이터센터 전체 내보내기도 `gpuOnly=1` 로 같은 필터.
  - 가상화 서버는 ESXi 호스트 상세 + iDRAC 상세 **둘 다** 버튼을 둔다(사용자 요청). CSV 권한이 없으면 버튼을 숨기되 그 사실을 한 줄로 말한다.
  - **선 모양(v2.662)**: 흡기·배기는 기본 점선(`SERIES[].dash`). 계열별 모양·굵기·점은 `idracTrendText.js` 의 `normalizeStyles`·`loadStyles`·`saveStyles`
    (브라우저 `idracTrend.lineStyle` — 기본과 다른 계열만 저장)가 소유하고 카드 견본·차트·엑셀이 같은 값을 쓴다. 엑셀은 `?styles=k:모양:굵기:점` 을
    서버 `parseExportStyles` 가 허용 목록으로 거르고 `xlsxChart.js PRST_DASH` 로 `<a:prstDash>` 를 싣는다 — 모양 키를 늘리면 **두 목록을 함께** 고칠 것.
  - **서버 표 · 조건 검색(v2.663)**: `GET /admin/idrac/trend/table?hours=&corp=*&site=*` 가 지표마다 전 서버 요약을 **쿼리 1회**로 준다(metrics
    `statsSinceAll`·전력 `statsSince` — 시간당 롤업, 창이 앞쪽으로 최대 1시간 넓다). 조건 판정은 화면 `idracTrendText.filterTable`(이상=기간 최대,
    이하=기간 최소, 값 없음은 판정 불가로 따로 센다 — 0 으로 보지 않는다). ⚠ 서비스태그는 `serverTrendSeries.serviceTagOf`(최상위 → 인벤토리)
    하나로 읽는다 — 적재기가 최상위만 봐서 엣지 서버의 vCenter CPU 대체가 쌓이지 않았다(화면 머리 판정과 출처가 달랐다). 지금 CPU 를 못 읽는
    사유는 `cpuFallbackDiag` → 응답 `cpuDiag` → 웹 `cpuDiagText`.
  - ⚠⚠ **v2.665 — CPU 사용률은 iDRAC 출처만이다. v2.661 의 bmusage(OS)·vCenter 대체는 철회했다**(사용자 지시 "vcenter 에서 가져오지 말고
    idrac 에서 가져오는걸로"). 순서: `idracusage_cpu`(텔레메트리) > `idracusage_cpu_rs`(Sensors 컬렉션 CPU 센서 — `summarizeSensors().sensorCpuUsagePct`,
    컬렉션 시각 기준 `SENSOR_CPU_FRESH_MS` 75분) > `idracusage_cpu_bm`(bmusage 최신 행 중 `bmSrcIsIdrac(src)` — 'os' 토큰이 있거나 src 가 비면 제외).
    이력 채우기도 `usageCpuRange(…, {idracOnly:true})`(`IDRAC_ONLY_SQL`). 옛 계열 `_os`·`_vc`(`CPU_RETIRED_METRICS`)는 **쓰지도 읽지도 않는다** —
    `_os` 는 OS 값과 iDRAC 값이 섞여 있어 가를 수 없다. **여기에 vCenter·OS 대체를 되살리지 말 것.** Enterprise 라이선스 서버는 빈칸일 수 있고
    `cpuDiag` 코드(ok·sensor-stale·bm-os-only·bm-stale·no-idrac-cpu)로 이유를 말한다. 센서 상세 화면(`tools/serverSensors.cpuOf`)은 그대로다(다른 화면).
  - **수집 멈춤 배너(v2.665)**: `/idrac/:id/trend` 응답 `idracState`(`idracStateOf` — 표본 시각·나이·경계, 엣지 서버는 중앙 pull 상태 `lastOkAt`·`ok`·`fails`
    와 `exportAt`)를 웹 `idracStateBanner` 가 판정한다 — pull 정상 + 표본 멈춤 = 엣지의 iDRAC 수집, pull 실패 = 통신. 오류 원문은 `idracScopeOf(req)` 가
    null(전체 범위)일 때만 싣는다. ⚠ 2026-09-30 02:32 멈춤 신고의 원인은 확정하지 못했다(운영 증거 필요 — 배너가 가른다).
  - ⚠⚠ **v2.666 — ESXi CPU(vCenter) 는 '다른 선' 이다. v2.665 규칙을 어기지 않는다**(사용자 요청 "가상화 서버의 경우 hostname 이나
    service tag 로 매칭되는 장비가 있으면 cpu 사용량을 불러와서 같이"): `cpuPct`(iDRAC) 에는 여전히 iDRAC 값만이고, 매칭된 호스트의 vCenter 값은
    **별도 계열 `hostCpuPct`**(샘플러 `host_cpu_pct` — 연결된 호스트·신선한 vCenter 만, `HOST_CPU_SERIES=0` 으로 끔)이다. 웹은 iDRAC 6계열 `SERIES`
    (서버 표·조건 검색·무응답 구간 판정)와 차트용 `CHART_SERIES`(+ESXi CPU)를 나눈다 — **ESXi CPU 를 SERIES 에 넣지 말 것**(무응답 구간을 가린다).
    매칭은 `idrac/hostMatch.js` 의 서비스태그 → 짧은 호스트네임(소문자·첫 '.' 앞·끝 점 제거) 순이고 **IP 는 이름이 아니다**(v2.628 C2628-01) ·
    같은 짧은 이름이 두 호스트면 정하지 않는다(`hostAmbiguous`) · 이름 후보(iDRAC 이름·hostName·인벤토리 hostName)가 서로 다른 호스트면 정하지 않는다.
    CPU 75/90 기준선 토글은 브라우저 저장(`idracTrend.cpuRef`). 과거 스크롤은 같은 길이 창을 칸 단위로(`scrollWindow` — 기준 끝은 스크롤 시작 때 한 번
    잡는다. 매번 Date.now() 면 폴링 사이에 칸이 밀린다) · 과거 구간은 폴링하지 않는다 · 슬라이더는 놓을 때만 조회. 기간 지정(custom)에는 스크롤이 없다.
  - **v2.668 — 매칭된 ESXi 호스트의 GPU 사용률·GPU 메모리 점유도 '다른 선' 이다**(사용자 요청 "이 화면에서 수집한 GPU 사용량 붙여서
    호스트 별로 사용량을 같이"): 계열 `hostGpuPct`·`hostGpuMemPct` 는 GPU 모니터링이 호스트 id 로 이미 적재하는 `gpu_util`·`gpu_mem`
    (`routes/admin/idracTrend.js HOST_GPU_METRICS`)을 **읽기만** 한다 — 새 수집 없음. v2.666 ESXi CPU 와 같이 웹 `CHART_SERIES` 에만 넣고
    iDRAC `SERIES` 에는 넣지 않는다(`gpu:true` 표지). 응답 `hostGpu.hasGpu`(`hostHasGpu` — 스냅샷 host.gpus, 모르면 null)가 **false 일 때만**
    카드·선·내보내기 열을 숨긴다(모르면 보인다 — 'GPU 없음' 을 단정하지 않는다). GPU 온도는 iDRAC gpuTemp 가 있어 싣지 않는다.
    샘플러의 gpu_util 은 ESXi 보고값 → 게스트 nvidia-smi 순이라 출처가 섞여 있다(각주가 둘 다 말한다).
  - **v2.712 — GPU 온도 기준선**(사용자 요청 "45도 이상 100도 미만 · 색상과 굵기를 사용자가 지정"): `idracTrendText.js gpuRefValueOf·normalizeGpuRef·setGpuRef·loadGpuRef·saveGpuRef·showGpuRef`
    (키 `idracTrend.gpuRef` — 브라우저 저장, 기본값과 같으면 지운다). 값은 **정수 [45, 100)** 만 — 범위 밖·빈 칸은 저장하지 않고 직전 값(`Number('')===0` 함정).
    색은 `#rrggbb` 만(style 에 들어간다), 굵기는 `WIDTHS`. GPU 온도 계열이 보일 때만 그린다. 포탈이 정한 위험 수치가 아니다(v2.650 — 임계를 정하지 않는다). 엑셀 내보내기에는 없다.
  - ⚠⚠ **v2.676 — 호스트 상세 '통합 성능 모니터링'(ESXi 호스트 → iDRAC 서버)은 규칙 넷을 각각 판정한다**(`idrac/serverForHost.js`(순수) +
    `GET /admin/idrac/trend/resolve-host` + 웹 `components/IdracTrendLinkButton.jsx` · 회귀 `server/test/idracLink2676.test.js`(변이 5/5) + 웹
    `views/tools/idracLink2676.test.js`. 사용자 요청 "hostname, TAG 넘버, IP 등으로 복합 조회해서 확실하게 연결"):
    · 규칙: 서비스태그 · 짧은 호스트네임(`hostMatch.hostShortName` — IP 는 이름이 아니다) · IP(ESXi `mgmtIp`·IP 형 host.name ↔ iDRAC 쪽 **OS IP** = 등록 이름·
      hostName·hostNames 중 정규형 IPv4) · MAC(ESXi `nics[].mac` ↔ 인벤토리 `nics[].ports[].mac`). ⚠⚠ **iDRAC 자체 주소(`s.host`·인벤토리 network)는 IP 비교에
      넣지 말 것** — BMC 주소와 ESXi 관리 IP 는 다른 주소다(변이 M3 가 잡는다). ⚠ `strictIpv4Num` 은 비정규 표기에 `false` 를 준다 — `!= null` 로 IP 판정하지 말 것(이번에 밟았다).
    · 한 규칙이 서버 둘 이상을 가리키면 근거가 아니다(그 호스트 vCenter 귀속 서버가 하나면 좁힌다) · 규칙끼리 다른 서버면 태그가 있을 때만 태그를 따르고
      `conflicts` 로 밝힌다, 없으면 **연결하지 않고 후보를 보여 준다** · 거꾸로 찾은 호스트(`kindOf`)가 다르면 `reverse.same:false` 를 화면이 말한다.
    · 인계는 `hooks/searchHandoff.js`(메모리 · URL 에 싣지 않음, target `idrac-trend`)이고 통합 추이가 열려 있어도 구독으로 받는다. 버튼은 관리자 + 도구 허용일 때만.
    · 서버 머리 GPU 표지 = 응답 `gpuCards{esxi, idrac}`(모델별 장수 — `gpuCardsOf`, 모르면 null · [] 는 0장). ESXi 먼저, 두 출처 장수가 다르면 ⚠ + 툴팁(단정하지 않는다).
    · '데이터센터' 표기는 이 화면에서 **'서비스'** 다(사용자 요청 — 값은 그대로 스캔 대역 이름 `service`). 법인 귀속 문구처럼 진짜 DataCenter 를 뜻하는 곳은 바꾸지 않는다.
    · 정직 기록: 목 호스트에는 서비스태그·mgmtIp·NIC MAC 이 없어 브라우저 검증은 호스트네임 규칙으로만 연결됐다.
  - ⚠⚠ **v2.687 — 서버 표 '평균 대비 변화' 조건 · ESXi 계열 · '언제 · 얼마나' 시간 목록**(사용자 요청 "모든 차트의 값의 변화를 조회 · 7일 동안 CPU 사용률이
    평균에서 10% 이상 변화(단일·복합)" + "어느 날 어느 시간에 얼마 만큼의 변화가 있었는지 리스트로". 선택: 절대·비율 둘 다 · 기간 중 한 번이라도 · 전체 검증.
    `idracTrendText.js deviationOf·changeEpisodes` + 웹 `IdracTrendChanges.jsx` + 서버 `GET /admin/idrac/:id/trend/hourly`·`mergeHourly`·`TABLE_HOST_KEYS` + 전력 `hourlyStats`.
    회귀 `server/test/idracTrend2687.test.js` + 웹 `idracTrendChange2687.test.js`(변이 4/4):
    · 변화 = max(기간 최대 − 평균, 평균 − 기간 최소) — devAbs(단위 그대로, %지표는 %p) · devPct(÷ 평균 × 100, **평균 ≤ 0 이면 판정 불가**). 음수 기준은 버린다.
    · 표 지표는 `TABLE_SERIES`(iDRAC 6 + ESXi 3)다 — ESXi 계열은 **매칭 호스트 id**(`row.hostId`)로 요약한다. `SERIES`(무응답 구간 판정용 iDRAC 6계열)에 넣지 말 것.
    · 시간 목록은 **표와 같은 창**(표 응답 `since` 를 넘긴다)·같은 시간당 롤업이고 판정 규칙도 표와 한 벌이다(이상=그 시간 최대 · 이하=최소 · 변화=기간 평균 기준).
      그래서 표에서 걸린 서버는 목록에서 적어도 한 시간이 걸린다(테스트 고정). 1시간 단위라 분 단위 시각은 모른다 — 화면이 말한다. 구간 상한 300(`omitted`).
    · **서버 종류 선택**(같은 릴리스 사용자 요청 "CPU 만 있는 서버, GPU 도 있는 서버, 가상화 서버, 베어메탈 서버 선택"): 구성(GPU 있음·CPU 만) × 형태(가상화·베어메탈) 두 축,
      서버 `gpuStateOf`·`typeFilterOf`(쿼리 `gpu`·`kind`, 구버전 `gpuOnly=1` 호환) + 웹 `IdracTypeBar.jsx`·`typeCounts`(칩 개수는 다른 축 선택만 반영).
      'CPU 만' 은 **GPU 0 장으로 읽었을 때만** — 근거가 없으면 unknown 이고 어느 칩에도 넣지 않는다. ⚠ `gpuCardsOf` 는 배열이 아니라 `{cards,total}` 을 돌려준다 —
      초판이 배열로 읽어 전 서버가 unknown 이었고, **배열로 만든 단위 테스트는 통과했다**(목 서버 화면에서 발견). 테스트 입력은 실제 함수의 출력으로 만들 것.
  - ⚠⚠ **v2.729 — 7일 보기가 원본을 읽어 포탈 전체를 멈췄다. 1시간보다 잔 버킷은 원본을 읽는다는 사실을 버킷 표에 반영할 것**
    (사용자 캡처: 7일 조회 24초째 · 같은 시각 `/api/health` 14초 대기 — 이 화면은 iDRAC 에 접속하지 않고 로컬 DB 만 읽는다.
    `routes/admin/idracTrend.js BUCKETS`·`seriesForMemo` + `metrics/db.js historyRangeAsync`·`metaKey`, 회귀 `server/test/idracTrendPerf2729.test.js` — 변이 7/7):
    · **30분 버킷을 되살리지 말 것** — 1시간 미만 버킷은 `samples_hourly` 를 못 써 분 단위 원본을 읽는다. 원본 인덱스 `(metric,k,ts)` 에는 v 가 없어
      행마다 표 본체를 읽고, 원본은 1분마다 전 장비 값이 섞여 쌓여 한 계열의 행이 파일 곳곳에 흩어진다(캐시에 없으면 행마다 디스크 임의 읽기).
      7일 × 30분 = 계열당 약 1만 행. 지금 BUCKETS 는 [1분, 5분, 1시간, 2시간, 6시간, 1일] — 원본은 약 33시간 이하 창만 읽는다.
    · **키 단위 MIN·MAX 도 한 문장이면 그 키 전체 이력을 훑는다**(v2.550.3 의 '파티션으로 좁히면 2.7ms' 는 짧은 키 이야기였다 — 오래 쌓인 GPU·호스트
      계열은 수십만 항목). `metaKey` 는 단독 MIN/MAX 문장 4개다. 테스트가 `k=?` 로 좁힌 준비문에 MIN(ts|h)·MAX(ts|h) 동시 사용 0 을 스윕한다.
    · 원본을 읽는 경로는 `historyRangeAsync` — 6시간 조각(버킷 정배수, 첫 경계는 시작 이후 첫 버킷 경계)마다 양보하고 결과는 `historyRange` 와 같다
      (테스트가 dead-band·일반 계열 × 1분·5분 × 경계 아닌 시작 × 조각 크기로 대조). 라우트는 같은 서버·기간 결과를 30초 기억하고 진행 중 조회에 합류한다.
    · 실측(합성 813만 행, 1분마다 807계열): 7일 처음 1,328ms → 74ms · 다시 217ms → 13ms · 최장 멈춤 1,288ms → 27ms. ⚠ 이 컨테이너는 임의 읽기 0.05ms 라
      운영 시간은 더 길다(운영 DB 로는 재지 못했다). **남은 것**: 24시간(5분)은 여전히 원본 1,440행/계열을 읽는다(조각·양보로 멈춤만 줄였다).
- ⚠⚠ **Overview 카드 8장 · 전체 소비 전력(v2.664) — 합산은 `server/src/power/total.js buildPowerTotal` 하나**(Overview 카드와 특수 기능
  `power-total` 이 같은 함수. `GET /overview/cards`·`GET /tools/power-total`, `routes/api/overviewCards.js` · 웹 `overviewCardsText.js`·`tools/PowerTotal.jsx`):
  · 서버 = `allMeasuredPower` 중 **vCenter 추정(source 'vcenter') 제외** · 네트워크 = CVP PSU `power.inW` 합(없으면 outW, `outputOnly` 로 밝힘 — 필드명 추정) ·
    스토리지 = 스냅샷 `extra.power.watts`(지금은 Unity SSH 뿐 — 그 밖은 `unsupported`). 못 읽음·6시간 넘은 값은 더하지 않고 센다(0 W 금지).
  · Unity 전원은 `SPECS` 맨 뒤 **lowPriority** 항목(`svc_diag -s spinfo`, 25초) — 예산 산수 테스트가 lowPriority 를 1.25배 합에서 빼되 '맨 뒤 · required 아님' 을
    고정한다. 합계는 **DPE 만**(확장 DAE 없음). v2.542 '이 경로에서 spinfo 를 부르지 않는다' 는 이 항목 하나만 예외(테스트 고정).
  · 카드 수치는 등록부·스냅샷 조합(장비 왕복 0). 범위 계정에는 vCenter 축이 없는 값(Agent·스토리지·CVP·전력)을 null + 사유. 가상 서버 수는 롤업과 같은 기준(템플릿 포함).
  · 예전 한 줄 KPI 자동 숨김(kpisRef)은 지웠다 — 8장을 다 보여야 한다(`.ov-cards8` 4열 → 900px 이하 2열).
- ⚠⚠ **HPE iLO 는 iDRAC 스캔 모듈이 함께 찾는다 — 새 수집기를 만들지 않았다**(v2.610, 사용자 요청 "idarc 찾는 모듈에다가
  id/pw 부분만 추가해서 ip 대역을 스캔할때 dell 서버와 hpe 서버를 한번에" + "스캔하면 HPE 서버가 몇 대라는 것을 리스트에"):
  - 대역 엔트리에 `ilo: {username, password}`(선택). `password` 라는 필드 이름이라 secretVault 가 중첩 객체까지 봉인한다 —
    **필드 이름을 바꾸지 말 것**(바꾸면 암호화 모드에서 평문이 된다). 저장 규칙은 iDRAC 비밀번호와 같다(빈 입력 유지 · 대역·엣지·
    iLO 계정이 바뀌면 승계 안 함 — `droppedSecrets` 에 `iloPassword`).
  - ⚠⚠ **벤더를 먼저 가르고 그 벤더 계정으로만 로그인한다**(`probeIdrac(…, {credsFor})`): 서비스 루트는 무인증이라 로그인 전에
    벤더를 안다. HPE 에 Dell 계정을 보내면 매 스캔 iLO 에 실패 로그인이 쌓여 **계정이 잠긴다**. 계정이 없는 벤더는 로그인하지 않고
    `noCreds`(인증 실패로 세지 않는다). iLO 계정이 없으면 예전 동작 그대로다(HPE = 미지원 서버).
  - 실행 엔트리는 `scanRanges.scanEntryRuntime` 하나가 만든다 — 예전엔 세 곳(enabledScanRanges·수동 단건·법인 전체)이 각자 조립했다.
    iLO 계정만 있는 대역도 스캔 대상이다(`scanEntryReady`).
  - 등록: HPE 는 **iLO 계정 + `vendor:'hpe'`**(`registerScanned(…, {ilo})`). 계정 없는 벤더 항목은 등록하지 않고 `skippedNoCreds`.
    전력·센서·인벤토리는 표준 Redfish(`/Chassis/*/Power`·`Thermal`·`Systems`)라 그대로 돌고, Dell 전용 racadm 대체 경로는
    `bmusage/targets.js` 가 HPE 에 걸지 않는다.
  - 'HPE N대' 는 `hpeDetected`(서비스 루트 판별 — 로그인 무관)다. 구버전 엣지 회신은 미지원 목록 `vendor=hpe` 개수라 하한이고
    `hpeDetectedApprox` 로 '대 이상' 을 붙인다(`central/idracScanJobs.hpeCountsOf`).
  - ⚠ 정직 기록: 실제 iLO 장비로 확인하지 못했다(가짜 Redfish 서버). `scanForIdracs` 는 IP 리터럴 + 루프백 차단이라 단위 테스트가
    probe·등록·저장·잡 단위로만 고정한다. 수동 임시 스캔 창·스캔 대역 CSV 는 iLO 계정을 아직 다루지 않는다.
- ⚠⚠ **법인별 서버 사용량(v2.625) — 퍼센트를 더하지 않는다. 사용률 × 용량으로 사용량을 만들어 더한다**
  (`server/src/corpusage/build.js`(순수) + `routes/api/corpUsage.js GET /tools/corp-usage` + 웹 `views/tools/CorpUsage.jsx`·
  `corpUsageText.js` + `bmusage/targets.js` 가상화 블록. 사용자 요청 "iDRAC 사용량을 ESXi 호스트까지 넓혀서 · 법인별 전체/다빈치/IRS ·
  서버 전체/물리/가상화 CPU·메모리 사용량을 1페이지에". 선택: 별도 스위치 + 법인 선택 · 못 읽은 ESXi 는 vCenter 값 + 출처 ·
  사용량 합 + 가중 사용률 · 전체 검증. 회귀 `server/test/corpUsage2625.test.js`(변이 11/11) + 웹 `corpUsageText.test.js`):
  - **대상 판정을 복제하지 않는다** — 물리 = `classifyFleet().bareMetal`, 가상화 = `.virtualizationHosts`(합성 행 제외). ESXi 호스트와
    iDRAC 등록의 연결은 `fleetInventory` 가 싣는 `idracServerId`(받침 iDRAC 의 등록 id — 엣지 보고분은 빈 값)다.
  - ⚠⚠ **지표마다 분모가 다르다** — CPU 만 읽은 서버는 메모리 분모에 넣지 않는다(분자·분모가 같은 서버 집합이어야 사용률이 참).
    못 읽음·오래됨(`freshMs` = 수집 주기×3, 최소 30분)·용량 모름은 합계에서 빼고 **따로 센다**(한 서버는 한 사유). 분모 0 이면 null.
  - **vCenter 대체는 가상화 호스트만, 연결된 호스트만**(`store.usageReadable` 과 같은 기준). 물리 서버에는 vCenter 값이 없다 —
    대체하면 다른 뜻의 숫자를 섞는다. 출처(`src`: idrac·os·vcenter)는 개수로 화면에 남긴다.
  - **ESXi iDRAC 수집은 `bmusage` 설정 `includeVirtualization`(기본 꺼짐)** — 켜도 법인 선택·`idracTelemetry` 를 그대로 따른다.
    경로는 iDRAC 하나(ESXi 에 OS SSH 금지). site vCenter 의 호스트는 그 엣지(`collectedBy`)가 읽는다 — 중앙이 읽으면 iDRAC 세션이 두 배.
    베어메탈로도 잡힌 같은 박스(같은 key)는 한 번만. 꺼져 있으면 제외 목록에도 싣지 않는다(수백 행이 베어메탈 사유 목록을 덮는다).
    엣지 봉투·중앙 정제(`bmUsageEdgePull.sanitizeBmUsageSnap`)에 새 설정 필드를 함께 넣었다 — **새 필드를 만들면 정제 화이트리스트도**.
  - 엣지 수집 법인의 값은 **중앙이 가져온 엣지 보관분(인메모리)** 에서만 읽는다(상시 push 없음) — 없거나 오래되면 합계에서 빠지고 안내가 말한다.
  - 응답은 **법인 합계만**(서버 이름·주소 0 — 테스트가 호스트 이름 누출 0 을 고정) · 범위 계정은 허용 법인만 + 귀속 없음 null ·
    memoJson 12초(scopeKey) · 폴링 금지. 법인 구분은 이름의 IRS(V6 `siteGroupOf` 와 같은 규칙).
  - ⚠ 정직 기록: 목 데이터에 베어메탈·iDRAC 텔레메트리·IRS 법인이 없어 Chromium 검증은 vCenter 경로 + 응답 합성(물리·IRS 행)으로 했다.
  - ⚠⚠ **v2.626 — 물리 서버의 법인 귀속은 `idrac/corpAttribution.js` 하나다**(사용자 신고 "물리서버 사용량 안됨" — 전 법인
    '물리 서버 — 서버 없음'): `fleetInventory.resolveVc` 는 등록부 vcenterId·수동 지정만 보고, 개요(v2.583 `serversByCorp`)는 호스트명·
    서비스태그·DataCenter 단일 vCenter 까지 본다 — 이 현장 물리 전용 서버는 마지막 규칙으로만 귀속돼 사용률 쪽에서 전부 '귀속 없음'
    (수집 제외·합계 제외)이었다. `attributeBareMetalFromSnap` 이 **빈 법인만** 채운다(`vcSource:'corp-rule'` · 기존 귀속 불변 ·
    같은 태그가 두 법인이면 채우지 않는다). 수집 대상(`bmusage/poller.js`)·법인별 사용량·개요가 같은 모듈을 쓴다 — **사본을 만들지 말 것**.
    ⚠⚠ **엣지는 로컬 등록 물리 서버를 가져간다**(`targets.js` `mine = !owner || owner === me`) — 예전 `owner && owner === me` 는
    remoteAgent 가 없는 엣지 로컬 서버를 전부 '위임됨' 으로 빼서 **v2.550 부터 엣지가 물리 서버를 한 대도 수집하지 못했다**
    (옛 테스트가 그 동작을 고정하고 있었다 — 중앙 관점 픽스처로 엣지를 시험한 탓). ✅ 엣지 bm-usage 설정의 중앙 배포는 v2.627 에 만들었다(아래).
  - ⚠⚠ **v2.627 — 베어메탈 사용률 설정은 중앙이 엣지에 배포한다(한 번에 켜기)**(사용자 요청 "한번에 켜는 기능" · 선택: **중앙 설정이
    엣지를 따른다** · **Enterprise 는 배포하지 않음** · 전체 검증. `bmusage/settings.js` 배포 절 + `agent/bmUsageConfigPull.js` +
    `GET /api/central/bmusage-config` + `PUT /tools/bm-usage/distribute` + 웹 `bmUsageDistText.js`. 회귀 `test/bmUsageDistribute2627.test.js`
    — 실제 centralRouter 를 띄워 엣지 인출을 부른다, 변이 4/4 검출):
    · 배포 원본은 **중앙의 로컬 설정 그 자체**다(두 벌을 두지 않는다). 중앙 `bmusage-distribute.json`(켬 + 엣지별 제외 — 설정) ·
      엣지 `bmusage-central.json`(받은 사본 — **상태**, 백업 감시 제외). 엣지 유효 설정 = 로컬 위에 `DISTRIBUTED_KEYS` 만 겹친 것.
    · ⚠⚠ **`DISTRIBUTED_KEYS` 에 `enterprise*` 를 넣지 말 것** — v2.554 의 '장비 부하 동의' 는 그 엣지 관리자의 것이다(테스트가 고정).
    · 엣지가 배포 중이면 저장은 배포 키를 **저장하지 않고** `ignoredCentralManaged` 로 밝힌다(로컬 파일에 써 두면 배포를 끈 뒤 엉뚱한
      값이 살아난다). 화면은 배포 키 입력을 잠그고 배너로 말한다 — Enterprise 칸만 열려 있다.
    · 중앙이 `distribute:false`(끔·그 엣지 제외 — 이름은 대소문자 무시)를 **명시**할 때만 사본을 지운다. 오류·회선 장애·404 는 사본
      유지(한 번의 장애가 28곳을 로컬로 되돌리지 않게). 적용이 바뀌면 `notifyChange` 로 폴러를 재무장한다.
    · 엣지는 `?applied=<sig>` 로 적용 판을 알리고 중앙은 **인메모리**로 기록한다 — 화면 상태 적용됨/대기/인출 기록 없음/제외/꺼짐.
      '인출 기록 없음' 을 실패라 말하지 않는다(재시작 직후·2.627 미만 엣지). 배포 현황은 **전체 범위 admin + 중앙** 에만 싣는다.
    · 저장 즉시 바뀐 척하지 않는다 — 엣지는 다음 인출(`AGENT_BMUSAGE_CONFIG_PULL_MS` 기본 10분, 첫 인출 기동 45초 뒤)에 받는다.
    · ⚠ 정직 기록: 목 스택 2대(중앙+엣지 `Edge-Seoul`)로 꺼짐 → 켬(적용·폴러 주기 600초로 재무장) → 제외(로컬 복귀)를 실제로 돌렸다.
      실엣지 28곳 규모·구버전 엣지 혼재·인증 켠 상태의 viewer 화면은 보지 못했다(배포 절은 서버가 admin 이 아니면 null 로 준다).
    viewer 는 기본 권한에 `tools` 가 없어 막히는 것이 정상이고, tools 를 준 범위 viewer 로 허용 법인 1곳만 보이는 것을 확인했다.
  - ⚠⚠ **v2.927 — '중앙에서 켜기'(한 엣지만)**(사용자 요청 "중앙에서 엣지를 켜는 기능 추가" · 선택: 엣지별 버튼 · 전체 검증 · 반증 1회 반영.
    `bmusage/settings.js` perEdge 절 + `bmusage/edgeCorps.js` + `targets.js siteOwnerByVcenter/edgeCorpIndex` + `PUT /tools/bm-usage/distribute/edge` +
    `central/bmUsageEdgePull.js edgeRoleOf` + 웹 `bmUsageDistText.js edgeOnView·edgeOnConfirmLines`. 회귀 `server/test/bmUsageEdgeOn2927.test.js`(실제 토큰 인증 경로) ·
    `web/.../bmUsageEdgeOn2927.test.js`):
    · **엣지 코드는 바꾸지 않았다** — 2.627 이상 엣지가 그대로 받는다. 그래서 중앙은 그 엣지에 **배포 키 전부**(중앙 로컬 값)를 보내되 켜기 = true · 법인 = 저장한 그 엣지 법인.
      ⚠ 일부 키만 보내지 말 것: 엣지 `applyCentralBmUsage` 가 `normalizeSettings` 로 빠진 키를 **기본값**으로 채워 주기·보존을 조용히 바꾼다(테스트가 키 집합을 고정).
      부작용(주기·보존·OS SSH·iDRAC·알림이 중앙 값으로 바뀜 · 해제하면 엣지 로컬로 복귀 · **보존이 짧아지면 넘친 이력은 정리되고 해제해도 돌아오지 않음**)은
      확인 상자가 **값과 함께**(서버 `perEdgeBase`) 말한다.
    · ⚠⚠ **법인은 저장 때 확정한다**(반증 F2·F3): 관리자가 확인 상자에서 본 목록을 `perEdge[agent].corps` 로 저장하고(화면이 그 목록을 PUT 에 싣는다 — 지금 매핑과 다르면
      409 `corps-changed`), 엣지 인출은 **저장 목록을 그대로** 보낸다. 예전(인출마다 매핑 재계산)에는 점검중·비활성 site vCenter · 인벤토리 push 전 · fleet TTL 만료 ·
      중앙 재기동 같은 순간 상태에서 법인이 빠지고, 0 이면 `no-corps` 로 엣지가 사본을 지워 **수집이 꺼졌다**(반증 실측). 지금 매핑이 저장 목록과 다르면 행·배포 패널이
      '법인 매핑이 바뀜 — 다시 확인 필요' 를 보이고, '다시 확인'(같은 PUT)이 갱신한다. 저장 때 매핑 0 이면 400 `no-corps` — 이미 켜진 엣지에 0 을 보내 끄는 경로는 없다.
      그래서 v1 의 첫 병합 전 503 `mappingNotReady` 보류도 없앴다(인출이 매핑을 보지 않는다). 법인 없는 항목(손으로 고친 파일)은 버리고 `perEdgeOmitted` 로 센다.
    · 저장 시점 매핑(`edgeCorpIndex`): 담당 엣지 = **등록부 `remoteAgent` → 위임 인벤토리 소유(`listInventory().agent`) → 스냅샷 관측 collectedBy**(선례 vmclone/dispatch.js
      execTargetOf · ipam/scanDatacenter.js — 디스크 원천이 먼저라 점검중·골격에도 흔들리지 않는다) + 엣지 보고 베어메탈 vcenterId(중앙이 아는 id 만 · 다른 엣지 담당 사이트
      vCenter 제외). 관측 규칙은 resolveTargets 와 같은 `siteAgentByVcenter`(소스 스윕이 한 곳을 고정).
      ⚠ 정직 기록(반증 F3 정정): fleet 수신은 **모르는 이름**의 공유 토큰 push 귀속만 비운다 — 아는 이름(토큰·인벤토리 등)을 댄 공유 토큰 push 는 그 엣지의 베어메탈 귀속을
      바꿀 수 있고(직접 수집 vCenter 는 TOFU), 그래서 **저장 시점 매핑은 공유 토큰 push 영향을 받을 수 있다** — 확인 상자가 법인 이름을 보여 주고 관리자가 확인한 목록만 저장한다.
    · 우선순위: ① 전체 배포 켬 + 제외 아님 → 전체 배포(v2.627 그대로 — 기존 구성 동작 불변) ② 중앙 켜기 ③ 제외·꺼짐. 조용한 우선순위 금지:
      이미 전체 배포를 받는 엣지에 새 켜기 저장 = 409 `all` · 제외 ↔ 중앙 켜기는 **양방향 409**(반대 지시 — 하나를 먼저 푼다) · 전체 배포를 켜서 가려진
      중앙 켜기는 응답 `perEdgeSuperseded` · 행 · 요약 문구가 밝힌다(가려진 행의 해제 문구는 '전체 배포가 계속 적용됩니다' — 반증 F4). 손으로 둘 다 만든 파일은
      **제외가 이긴다**(장비 부하를 더하지 않는 쪽 · 행 `conflict`).
    · 중앙 켜기 판은 **개별 토큰으로 검증된 인출에만** 준다(공유 토큰 `?agent=` 는 남의 이름을 댈 수 있다 → `per-edge-unverified` · 엣지는 사본을 지운다 · 화면 '받지 못함(공유 토큰)').
      저장 화면은 개별 토큰이 발급되지 않은 엣지를 미리 경고한다(`tokenIssued`).
    · **엣지 노드에만**(반증 F7): 보관분 `node.role`(엣지 export — CENTRAL_URL 이 있으면 'edge')을 `edgeRoleOf` 하나로 판정해 `/edges` 행 `nodeRole` 로 싣는다. 'edge' 가
      아니면 버튼 대신 '이 노드는 엣지가 아닙니다 — 그 포탈의 베어메탈 사용률 설정에서 직접 켜세요'(모르면 '역할을 확인할 수 없어 중앙 켜기를 제공하지 않습니다') · PUT 도 409 `not-edge`.
      중앙·단독 노드는 배포 인출 워커가 없어 저장해도 영원히 '켜기 지시됨' 이었다.
    · 배포 현황은 **행마다 그 엣지에 보낼 판(저장 법인)의 서명**과 비교한다(전역 서명 하나와 비교하면 중앙 켜기 행은 영원히 '대기' — 매핑이 바뀌어도 서명은 그대로).
      해제·배포 끔 직후 아직 사본을 쥔 엣지는 `releasing`(해제 대기).
    · 라우트 게이트는 전체 배포와 같다(adminOnly + fleetOnly) · 켜기 이름은 등록부(`knownAgentNames`)에 있는 것만(404) · **해제는 저장된 지시가 있으면 등록부와 무관하게**
      (반증 F1 — 토큰 폐기로 등록부에서 빠진 엣지의 지시가 지워지지 않고 재발급하면 바로 켜졌다) · 엣지 노드 409 `edge-node` · 상한 넘는 저장 400 `too-many`(엣지 256 · 엣지당 법인 64 —
      조용히 버리지 않는다) · 감사 `bm-usage.distribute.edge`(target = 엣지 · 법인 수).
    · 화면: '엣지에서 꺼짐' 행에만 '중앙에서 켜기'(배포 현황을 받은 전체 범위 관리자 · 중앙 · 엣지 노드) → 표 아래 확인 상자 → 저장 뒤 지시 상태 '켜기 지시됨 — 다음 인출 대기'
      → 전달됨 → 적용됨을 **보관분 상태와 함께**(대체하지 않는다 — 반증 F8, 보관분 오래됨·실패가 보이게). 전체 배포가 끈 엣지는 '중앙의 전체 배포 설정이 끄고 있습니다'(반증 F5).
      예전 문구 '중앙에서는 켤 수 없습니다' 는 v2.627 부터 사실이 아니었다 — 정정했다.
    · 손상된 배포 파일의 '기본값으로 확정'(설정 파일 점검)은 전체 배포 · 제외 · 중앙 켜기를 **모두 비운다** — 라벨이 그 사실을 말한다.
    · ⚠ 정직 기록: 중앙+엣지 목 스택 2대(개별 토큰 · 엣지 `AGENT_BMUSAGE_CONFIG_PULL_MS=60000`)로 꺼짐 → 켜기(적용 · 엣지 유효 설정 켜짐 · 그 법인 · 주기 10분) → 해제(로컬 복귀)를
      실제로 돌렸다. 실엣지 28곳 · 구버전(2.627~2.924) 엣지 실물 · 엣지 보고 베어메탈만으로 매핑되는 법인(vCenter 직접 수집 + iDRAC 위임)은 실물로 보지 못했다(순수·라우터 테스트만).
      사용자 화면의 'OC2' 가 엣지인지 중앙·단독 노드인지는 확인하지 못했다 — 이제 화면이 보관분의 노드 역할로 판정해 버튼을 주거나 막는다.
- ⚠⚠ **v2.634 — 폴러의 표본 시각은 '그 서버를 실제로 읽은 시각' 이고, 신선도 경계는 폴 주기 소요에 맞춰 넓힌다**
  (`idrac/poller.js` sensorAt·powerAt · `idrac/sensorStore.js sensorPollCycle` · `idrac/roomTemp.js effectiveMaxAgeMs`·
  `sampleMaxAgeMs` · 엣지 `compactSensors` 의 `cycleMs`·`intervalMs` · 웹 `roomTempView.staleCardMeta`·`staleBannerText` ·
  서비스 점검 `idrac-cycle` 행. 사용자 신고 "예전에는 온도가 나왔는데 … 수집을 못하고 있어" — 법인 전산실 온도
  '측정 0/980 · 미갱신 975'. 회귀 `server/test/roomTempCycle2634.test.js`(변이 7/7) + 웹 `roomTempStale2634.test.js`):
  - **원인 두 겹**: ① 표본 시각이 주기 시작 시각 하나였다(v2.550.3 bmusage 규약의 iDRAC 누락) ② 경계 15분이 주기 소요를
    몰랐다 — 한 주기가 15분을 넘으면 정상 서버가 전부 빠진다. ⚠ ①만 고쳐도 ②는 남는다(같은 서버의 두 표본 간격이 주기 소요다).
  - 경계 = `max(15분, min(상한 2시간, 2×주기 소요 + 간격))`. 주기 정보가 없으면 **넓히지 않는다**(추측 금지). 원격 표본은
    **엣지가 보낸 자기 주기만** 쓴다 — 중앙 폴러 주기를 엣지 서버에 적용하지 말 것. 구버전 엣지는 15분 그대로.
  - 법인 전산실 온도 · 서버 온도 화면 · 서버 온도 시계열이 같은 `sampleMaxAgeMs` 를 쓴다 — 새 신선도 판정도 이것을 쓸 것.
  - 응답 `staleMsMax`(실제로 쓴 최대 경계)를 화면이 말한다 — '15분' 이라 적고 41분을 쓰면 거짓이다.
  - ⚠ 정직 기록: 운영 포탈의 실제 주기 소요는 보지 못했다(추정). 서비스 점검 'iDRAC 폴 주기' 행이 그 값을 보여준다 —
    주기가 짧은데도 계속 비면 다른 원인이다. `lastRun.at` 은 호환을 위해 여전히 주기 **시작** 시각이다(`finishedAt` 별도).

  · v2.770(점검 R5-E4): replace 스캔의 부분 판정(`scanPartialReasons`)에 **인증서 미신뢰(tlsUntrusted)** 를 넣는다 — 실재가 확인된 장비라 authFailed 와 같은 근거로 merge 강등(일반 무응답은 강등하지 않는다 — 폐기 서버를 지울 수 있어야 한다).
    교체로 지운 등록은 `removedIds` 로 결과·감사 로그(`idrac.scan.replace.removed`)·중앙 정제까지 남긴다. 등록부 accessMoved 는 **정규화한 host** 로 비교(스킴 없는 같은 주소를 이동으로 보지 않는다), CSV 에 없는 열은 키를 만들지 않는다.

- ⚠⚠ **리눅스 성능 7b단계 서버 등록(온보딩) · 누락 점검 — 새 등록부를 만들지 않고, 판정을 복제하지 않는다**
  (`bmusage/onboard/{importParse,importAnalyze,onboardRun,missing}.js` · `bmstor/registry.js applyBmServerBatch` · `idrac/registry.js idracInputIssue` · `insights/fleetTags.js setFleetTagsBatch`):
  - 템플릿 17열(설계 §18 의 ‘14열’ 표기와 다르다 — 열 목록이 16개 + `os_key` 라 목록을 따랐다): name* · corp* · idrac_host · idrac_cred · service_tag · os_host · os_port · os_cred · os_key ·
    collect_via · class · purposes · role · mounts · switch_port · enabled · note. 머리글 별칭(한/영) · 비밀 칸 이름은 값을 읽지 않는다.
  - 검증은 **저장 함수 그대로**: OS = `bmServerInputIssue`(SSRF · 셸 글자 · `sanitizeMounts`) · iDRAC = `idracInputIssue`(= normalize — SSRF 포함) · 용도/역할 = `APP_IDS` · `ROLES`.
  - **못 읽은 칸은 빈 값이 아니다**: .xlsx 수식에 저장된 결과가 없으면 · 오류 값 · 병합 셀이 걸친 행 · 글자 상한 초과 → 그 행 거부(병합 머리글은 파일 거부).
    병합 셀을 ‘첫 칸 값’ 으로 받지 않은 이유: exceljs 는 병합 범위의 모든 칸에 첫 칸 값을 돌려줘 이름 · 주소가 옆 행으로 복제된다(어느 행 값인지 모호).
  - 적용 = 파일마다 **한 번** 원자적 쓰기(OS 일괄 · iDRAC merge 가져오기 · 분류 태그 일괄 · 엣지 배포 목록) · 직전 스냅샷 `CONFIG_DIR/onboard-prev/`(0700/0600 · 원본 바이트) ·
    직렬 큐(`serialOnboard`) · 등록부 못 읽음 · 정책 잠금이면 **아무것도 쓰지 않는다** · 파일 사이 원자성은 없고 중간 실패면 `partial` + 단계 + 스냅샷을 돌려준다.
  - 새 iDRAC 행은 `idrac_cred`(iDRAC 공통 계정)가 필요하다(iDRAC 등록부는 계정명이 필수) · 공통 계정의 계정 · 비밀번호는 **적용 때 그 항목에 복사**된다(참조 칸이 없다 —
    공통 계정 비밀번호를 바꾸면 다시 적용해야 한다: 정직 기록). OS 항목은 `keyRef` · `credRef` 참조라 회전이 그대로 따라간다.
  - mounts 가 비면 ‘/’ 하나(설계 ‘비면 전체 마운트’ 와 다르다 — 등록부가 마운트 1개 이상을 요구한다) · switch_port 는 형식만 확인(매핑은 수집 뒤 상세에서) ·
    class · purposes · role 은 service_tag 가 있을 때만 적용(fleet-tags 키).
  - **누락 점검**의 칸은 보드 커버리지 값(`perfForRows → buildPerfEntry → useJudge.coverageOf`의 entry.coverage — 엣지 서버는 그 엣지 봉투 perf 의 coverage)을 그대로 쓴다.
    수집 기록이 없으면 none 이 아니라 **unknown** · 수집 DB 를 못 읽으면 503 · ‘제안’ 은 CSV 줄을 채워 줄 뿐 등록하지 않는다(FQDN 이름만 OS 주소로 제안 — DNS 조회 없음).
  - 수집 대상 집합은 여전히 `classifyFleet().bareMetal` 이다 — OS 만 등록한 서버(iDRAC · vCenter 에 없는)는 등록부에는 들어가도 대상이 되지 않는다(정직 기록 · 다음 단계 후보).
  - (r2 · 반증 F2 · F3 · F4 · F12 · F15 · F16 · 감사 M-1 · M-4 · M-5 · L-4 · L-6) bmstor 인증 정지 판정은 해석 뒤 자격(`refs.authCredOf` — bmusage authDev 와 같은 하나) ·
    os_key 만 바꾼 행도 실제로 반영(keepCred 는 os_cred · os_key 둘 다 빌 때만) · OS 만 행이 함대에 없으면 경고(`os-only-untracked`) + 누락 점검 'OS 만 — 성능 수집 안 됨'(대상 집합은 그대로) ·
    파일 해석을 먼저 하고 문맥 → 분석 → 적용은 await 없이 · 서명에 등록부 세대(mtime · 크기) · iDRAC 사본을 공통 계정 사용처로(`copies`) · 새 iDRAC id 가 기존 id 와 겹치면 기존 항목으로 대조(적용은 `onb_` 새 id) ·
    xlsx 는 로드 전에 병합 개수 · 넓이 상한(`svcmon/formats.js assertXlsxMergesOk` — 두 파서 공통) · 암호화 키 파싱 캐시(실측 bcrypt 16라운드 175ms/회 → 키당 1회) ·
    스냅샷 원자적 쓰기 + SECRET_FILES(`onboard-prev/bm-storage.json` · `idrac.json`) · iDRAC 제거는 한 번 쓰기(`removeServersBatch`).

- ⚠⚠ **리눅스 성능 8a단계 정비 창(⑲) · 용량 소진 예측(⑱) — 판정 코어 하나 · 억제에는 시한 · 못 읽은 창은 억제가 아니다 · 예측은 참고**
  (`bmusage/maint/{schedule,judge,store,runtime,alertHold,partfaultHold,deploy}.js` · `bmusage/capacity.js` · 라우트 `routes/api/{bmMaint,bmCapacity}.js` · 설계 PROFILES §20 ⑱ ⑲ · 아트보드 Maint · Capacity ·
  회귀 `server/test/{bmMaint8aSchedule,bmMaint8aWiring,bmMaint8aRoute,bmMaint8aEdge,bmCapacity8a,bmCapacity8aRoute}.test.js` · 웹 `bmMaint8a.test.jsx`):
  - **판정 코어 하나** `judge.maintStateFor(windows, target, now, {tagsOf})` — 중앙(수동 용도 태그 role:/app:) · 엣지(중앙이 그 엣지 대상 키로 펼친 태그 창 + 같은 `normalizeWindow`) · 화면(API 결과)이 같은 결과(테스트가 같은 입력으로 대조).
    겹치는 창은 범위별 합집합(범위마다 가장 늦은 끝). 구간이 필요한 곳(⑤ 제외 · 추이 음영 · 변경 이벤트 묶음)은 같은 모듈의 `coverIntervals`.
  - **일정은 두 꼴만**(RRULE 아님): 일회(벽시계 시작 · 끝) · 매주 요일 · 매월 n째(5=마지막) 요일 + 시각 + 길이. 시간대는 **창마다 IANA 이름**(포탈에 법인 시간대 원천이 없다 — 기본 Asia/Seoul).
    DST: 없는 벽시계는 간격만큼 뒤로(Warsaw 02:30 → 03:30) · 두 번 있는 벽시계는 앞의 것 · 길이는 실제 경과 분. 오프셋은 `issues/sla.js tzOffsetMin`(Intl) 하나. 미리보기(다음 5회 · DST 표지)는 서버 API.
  - ⚠⚠ **억제에는 시한**: 판정은 그 발생의 끝까지 · 길이 상한(일회 24h · 반복 12h)은 저장 검사뿐 아니라 **계산에서도 다시 자른다**(손으로 고친 파일 · 배포본) ·
    반복 창은 확인(confirmedAt) 뒤 `RECUR_CONFIRM_DAYS`(92) 지나면 **억제하지 않는다**(설계 ‘분기마다 재확인 알림’ 을 시한으로 강화 — 재확인 버튼) · ‘지금 끝내기’ 는 진행 중 발생만 끊는다 ·
    엣지 배포본은 받은 지 `DEPLOY_TTL_MS`(24h) 지나면 판정에 넣지 않는다 · 형식 밖 일정 · 시간대 = 억제 없음(알림이 나가는 쪽).
  - **못 읽음은 억제가 아니다**: 창 파일 손상이면 보존 + 읽기 503 · 쓰기 거부 + 이 노드 창으로 억제하지 않음(표지 localUnreadable — 수집 건강) · 배포본 손상도 같다.
  - **억제 5종 배선**(켠 것만 저장): ① `perfAlerts.dispatch`(성능 알림 규칙) + `notify.js`/`maint/alertHold.js`(v2.551 임계 알림) — 창 안 발화는 기록만(sent 'maintenance' · 창마다 한 번) · 이슈 · 자동 집중도 하지 않음 ·
    상태를 ‘보내지 않음’ 으로 되돌리고 `maint` 표지 → **창 뒤 첫 주기에도 참이면 그때 1회**(제목 ‘정비 창 안부터 초과’) · 창 안에 풀리면 창 뒤 발송 없음.
    ② `partfault/transition.js scan.maintHold`(HOLD_REASON `maintenance`) — 그 장비의 열린 장애는 닫지도 바꾸지도 않고(관측 상태는 `maintObserved`) 새 장애는 열지 않고 센다(`maintDeferred`) · 창 끝 뒤 첫 점검에 평소 규칙.
    장비 ↔ 서버는 서비스 태그(deviceKey) · 중앙 로컬은 iDRAC 등록 id(4단계 hwFacts 와 같은 키) · **중앙 창만**(파트 장애 판정이 중앙 — 엣지 로컬 창은 모른다).
    ③ `focus/run.js startFocusLocal`(trigger auto · choke point) — code 'maintenance' · 수동 허용 · 인증 정지가 먼저.
    ④ `poller.js pollBmUsageOnce` — 접속하지 않음(‘정비 중’ · 수동 실행도) · 상세에 maintSkip 표지(지난 기록 유지).
    ⑤ `slo.evaluateGoal(exclude)` · `baseline.bandOf/bandSeries/slotBands(exclOf · exclSig)` · `capacity`(창 걸친 날) — 분모에서 빼고 뺀 수를 적는다.
  - **인증 거부는 창과 무관**: authGuard 경로는 손대지 않았다 · 창 안 실패 표시(`markInMaint`)는 인증 실패(문구 · authStopped · iDRAC auth)에 달지 않는다.
  - **수집 건강**: ④ 건너뜀 · 창 안 실패는 성공률 분모 · 실패 사유에서 빼고 `node.maint` · `byCorp.maintSkipped/maintFail` 로 따로 센다(분모 0 = 성공률 null).
    **‘창 끝 뒤 억제 0’ 점검**(`runtime.auditCycle` · 8a 반증 F8 로 다시 짰다): 적용한 억제마다 근거(창 id · 발생 시작 since · 끝 until)를 남기고 **판정과 독립된 단순 기준**만 본다 —
    적용 시각이 끝 뒤 · 발생 길이가 꼴 상한 초과 · **캐시 없이 다시 읽은 파일**(`store.windowFactsNoCache`)에서 적용 전에 지움 · 끝냄 · 재확인 만료 · 배포본 24h 넘음. 대상을 다시 판정하지 않는다
    (예전: 대상을 키만으로 다시 판정해 엣지 서버의 법인 창 보류를 leak 로 셌다). ⚠ 잡는 것은 창 변경 · 시한이고 **판정 규칙 자체의 결함은 못 잡는다**(시험이 고정). 빈 주기는 지난 결과를 덮지 않는다 ·
    계수 · 점검은 **파트 장애 폴러 주기에서도 저장**(중앙 — 로컬 bmusage 대상 0대여도: `flushMaintStats` 호출처 0 이던 의심 항목).
  - ⚠ 순환 금지(arch2579 ②-b): 파트 장애 · 대행 라우트 · 용량 계산이 `bmusage/poller.js` 를 import 하면 bmusage ↔ idrac ↔ partfault SCC 가 생긴다 — 폴러가 `runtime.setLocalTargetsProvider` 로 대상 공급자를 등록하고 그쪽은 `localTargets()` 를 쓴다.
  - **용량 예측**: 입력은 마운트 일 롤업 `usage_mount_daily`(설계 ‘마운트별 1시간 90일’ 과 다르다 — 3a 부터 마운트는 일 롤업만) · `usage_daily.mem_max`(참고 등급) · `##DFI`(1단계부터 있음 — 새 구획 없음).
    14일 최소제곱 · R² < 0.5 · 14/30일 기울기 ±30% → 불안정 · 하루 −10%p = 리셋(그 뒤부터) · **30일 안 리셋 2회 이상 = 주기 정리형 불안정**(‘데이터 부족’ 으로 숨기지 않는다) · 평탄 · 감소 = no-growth(안전이 아니다) ·
    xfs(튜닝 사실 xfs 마운트) · inode 값 없음 = ‘상한 없음’. **계산 위치 결정**: 수집 노드가 하루 1회(포탈 날 01:10 뒤 첫 틱 · 진행 중 공유 · 서버마다 점 조회 + createYielder) `bm-capacity.json` →
    봉투 `capacity`(대상 키만 · 넘치면 예측 행만) → 중앙 함대 표. 서버 상세(계열 · 맞춤선)는 볼 때 그 서버만(엣지 서버는 `/api/collector/bm-usage/capacity` 대행).
    알림 규칙 `capacity`(소진 ≤ N일 · 기본 꺼짐 · 자동 집중 없음 · 데이터 부족 · 불안정은 보류). 데모(mock)는 마운트 일 롤업 꼴 5종을 백필한다(같은 쓰기 경로).
  - 정직 기록: 실장비 · 실엣지 · 실 DST 시간대 운영으로 보지 못했다(테스트 · 목 서버) · 승인은 ‘소유자 등급만 저장’ 이다(설계 그림의 ‘hong 등록 · park 승인’ 2인 흐름 아님) ·
    반복 서버 창(12h 이하)은 운영자가 바로 만들 수 있다(아트보드 ‘4h 이하 operator’ 와 다르다 — 지시문 기준 12h) · 엣지 로컬 창은 중앙 화면 · 파트 장애 보류에 보이지 않는다.
  - ⚠⚠ **8a 반증(F1~F11) 뒤 규칙**(회귀 `bmMaint8aFix` · `bmMaint8aFixRoute` · `bmMaint8aFixEdge` · `bmCapacity8aFix` — 변이 31건):
    · **서버 대상은 (법인, 키) 쌍**(F1 — IP 로 등록한 iDRAC 은 키 = IP 라 사설 대역을 겹쳐 쓰는 법인끼리 키가 같다): `judge.matchTarget` 은 모든 대상 종류가 법인부터 보고 ·
      배포는 그 법인을 맡은 엣지에만(키 겹침으로 보내지 않는다) · 대상 식별은 `judge.targetIdOf` 하나(함대 용량 요약 · 음영) · 쓰기는 법인을 고르면 그 법인 안에서 키를 찾고 모호하면 400.
    · **해제는 억제하지 않는다**(F9 — 창 밖에서 보낸 초과의 짝 · 창 안에서 막은 초과는 notifiedAt 을 되돌려 해제 발화가 생기지 않는다 · 억제 계수에도 넣지 않는다).
    · **엣지 배포 태그 창은 펼친 keys 만**(F10 — origin 'central' 은 tagsOf 폴백 금지: 엣지 판정 = 중앙 판정).
    · **지운 창은 묘비**: 지금 판정에서 빠지고 지난 구간(⑤ 분모 제외 · 음영 · 변경 묶음 · 용량 날 제외)에는 지운 시각까지 남는다(소급 소거 금지 — 그때 정비였던 사실은 지운 뒤에도 그때의 일) · 보관 90일.
      ⚠ 정정(점검 반복 3회차 D2): 이 문장은 예전에 **중앙에서만 참**이었다 — 엣지 배포본에는 진행 중 · 예정 창만 실려 끝난 · 지운 · 만료 창이 다음 인출에서 빠졌고, 엣지 서버의 ⑤ 제외가 소급해 사라졌다.
      이제 그 창들을 배포 `history` 로 함께 보내 엣지에서도 같다(지금 판정에는 쓰지 않는다 · 24시간 시한 밖 — 아래 3회차 절 · `docs/rules/edge.md` 8a).
    · **용량**: 지금 ≥ 목표면 ‘도달’ 이 관문(부족 · 불안정 · 증가 없음)보다 먼저(F2) · 날 제외는 창 **합집합**의 날별 덮임 — 기간 절반 넘게 덮이면 날마다 같은 몫(중앙값)은 일상, 그보다 1시간 넘게 더 덮인 날만 뺀다
      (F3 — 창을 나눠도 같은 결과 · `dailyWin` = 일상 몫 분) · 행 상한은 서버마다 공정 몫(급한 마운트부터 · `cap` 내역 — F4) · 도달일은 **마지막 관측일**부터(F11 · 2일 넘게 오래되면 `stale`) ·
      xfs 판별은 최신값 표의 key · tuning_json 두 열만 조각(200행) + 양보(SELECT * 동기 읽기 금지).
- ⚠⚠ **리눅스 성능 8b단계 프로세스 Top-N(⑳) · 저활용(㉑) · 전력/온도(㉒) — comm 만 · 접두 · 못 읽음 ≠ 0 · 점수는 후보 표시 · 전력은 한 소스**
  (`bmusage/parse/linuxTop.js` · `bmusage/topStore.js` · `bmusage/idle.js` · `bmusage/powerAgg.js` · 라우트 `routes/api/{bmTop,bmIdle,bmPower}.js` · 설계 PROFILES §20 ⑳ ㉑ ㉒ · 아트보드 TopProc · Idle · Power ·
  회귀 `server/test/{bmTop8b,bmTop8bStore,bmTop8bRoute,bmIdle8b,bmPower8b}.test.js` · 웹 `bmPerf8b.test.jsx`):
  - **Top-N exec**(⚠ 반증 F1: 처음 판의 주 명령 구획 `##TOP` 을 **같은 세션의 별도 exec** 로 옮겼다 — `parse/linuxTop.js topCommand` · 주 명령 · 피크 · 7a 로그 뒤 남은 예산 안 · 실패 · 시한이어도 본 표본 유지 · 수집기 기본값 끔(폴러가 설정 top.on 을 넘긴다 · 집중 경로는 top:false 명시 — F10)):
    `top -b -n 2 -d 1 -w 512 -o %CPU` **둘째 프레임**(첫 프레임 = 부팅 이후 평균 — 버린다) · 머리글이 없거나 top 이 없으면 대안 `/proc/[0-9]*/stat` 1초 간격 2회 차이.
    ⚠ top 의 COMMAND 열은 **셸 밖으로 내지 않는다**(awk 가 머리글로 PID · S · %CPU 열만 고른다 · `HOME`/`XDG_CONFIG_HOME` 을 없는 곳으로 — 개인 toprc 의 명령줄 모드가 인자를 싣지 않게) — 이름은 `/proc/<pid>/stat` comm 만.
    I/O = `/proc/<pid>/io` 를 CPU 측정 앞(전 프로세스 · grep 1회 · 내보내지 않음) · 뒤(CPU 상위 후보 20 만) 두 번 읽은 차이 · 못 읽으면 `p`(권한) → 값 null(‘—’ · 0 아님).
    메모리 상위 5 = `ps … --sort=-rss`(RSS — 공유 페이지 중복 · PSS 아님). 출력 = 줄마다 `tS:`/`tC:`/`tM:` 접두 · `cut -c1-200 | head -n 40`(≤ 8KB — 시험이 산수 고정) · `timeout 3 top`.
    ⚠ 반증 S1: 전 프로세스 · 후보 /proc 읽기(grep -H)와 ps 는 전부 `timeout`(/proc/<pid>/io 는 대상의 exec 잠금을 기다릴 수 있다 — D 상태 대기는 timeout 으로도 못 끊어 그때는 이 exec 만 시한) · 후보 stat · status 는 파일마다 프로세스를 띄우지 않고 grep 한 번씩.
    ⚠ 반증 S3: top 머리글에서 공백이 들어갈 수 있는 열(COMMAND · ENVIRON · CGROUPS · SUPGRPS · CGNAME · LXC)이 PID · S · %CPU **앞**이면 받지 않는다(시스템 /etc/topdefaultrc 가 열을 옮긴 procps-ng 4 — 공백 든 comm 이 %CPU 자리를 민다) → /proc 대안.
  - ⚠⚠ **awk 의 getline 으로 /proc 파일을 읽지 말 것**: mawk 는 `/proc/<pid>/io` 의 읽기 오류(EACCES — 열기는 되고 읽을 때 거부)를 **프로그램 전체 중단**으로 다룬다(이 컨테이너 재현 — 첫 후보 뒤 전부 사라졌다).
    파일 읽기는 셸(grep · tr — 오류를 넘긴다)이 하고 awk 는 입력 줄만 받는다. awk 에서 `A[p]=(p in A)?…` 는 좌변이 먼저 원소를 만든다(mawk) — `if (p in A)` 로 나눌 것.
  - ⚠ **comm 위조**: comm 은 아무 사용자나 정한다(`/proc/self/comm` 쓰기 · 개행 포함 가능). 줄 머리는 늘 고정 접두라 ‘##END’ · ‘##MEM’ 이 표지가 되지 못한다(재개방 금지 규약과 함께) ·
    대안 경로의 stat 읽기는 `grep -H ''`(파일 이름이 줄마다 붙는다)로 개행 섞인 comm 을 **파일 이름으로 다시 잇는다** — 예전 판 `cat` 은 그 프로세스를 통째로 놓쳐 목록에서 숨을 수 있었다(실제 프로세스 시험).
  - **저장**(monthStore 가족 `top` = **날 파일**(보존 기본 7일 — 파일 삭제) · `toph` = 월 파일(90일)): 머리(top_sample)는 매 주기 · 종류 × 순위 행(top_proc)은 ‘바뀐 표본’ 만 —
    기준 = 직전 전체 표본과 상위 5 (PID, 시작) 집합이 같고 CPU ±5%p · RSS · I/O ±5%(I/O 둘 다 1MB/s 미만이면 같음) · 기준이 60분 넘거나 날이 바뀌거나 재시작 뒤 첫 표본이면 전체.
    ##TOP 이 missing · 꺼짐이면 머리도 적지 않는다(‘표본 없음’ 과 ‘변화 없음’ 을 가른다). 같음 판정의 시작 시각은 ±2초(`sameProcStart` — 메모리 상위는 uptime − etimes 라 흔들린다 · 반증 F2) ·
    ‘같음’ 머리의 기준 머리 · 행을 못 읽으면 조회는 `reason: 'base-missing'`(화면 ‘못 읽음’ · 띠는 빼고 `baseMissing` 으로 센다 — ‘상위 행 없음’ 으로 말하지 않는다 · 반증 F3). comm 별 시간 집계 = 직전에도 후보였던 같은 (PID, 시작)의 누적 CPU 초 차이(**하한** — 1초 % × 주기로 늘려 추정하지 않는다).
  - **저활용 점수**는 판정이 아니라 후보 표시(‘저활용 ≠ 불필요’): 수집 노드가 하루 1회(01:20 뒤 첫 틱 · `bm-idle.json`) · 지표가 없으면 **분모에서 빼고 100 으로 환산**(뺀 지표를 행에) ·
    데이터 부족(<21일) · 지금 정비 창 안은 제외(수를 센다) · 주기 사용(높은 날 2 ~ 주 수+1 · 나머지 낮음)은 후보에서 뺀다 · ‘대기 · DR’ 은 용도 태그가 없어 **검토 상태**(중앙 주석 auto `idle:dr`)로 라우트가 뺀다 ·
    전력 ‘유휴’ = 그 서버 창 안 최소 시간 평균 기준(상대값) · 0 W 시간은 미측정 · 활동 흔적은 SSH 신호를 모르면 칸 전체 ‘—’(집중 · 스냅샷만으로 ‘흔적 없음’ 이라 하지 않는다) · 후보 진입/이탈 = 변경 이벤트 kind `idle`.
    ⚠ 반증 F5: SSH 활동은 **포탈 수집 계정(+ 대상이 본 출발 주소 — 주 명령 CHANGES `sc`)의 로그인을 뺀 것**(`idle.humanLogins` · `selfLoginOf` — 폴러가 주기마다 `noteSelfLogin`) · 계정을 모르면 · 접힌 항목만 남으면 모름(null — 분모 제외).
  - **전력 · 온도**: 지금 W 는 `idrac/service.js allMeasuredPower`(전력 대시보드와 **같은 함수** · vCenter 추정 제외) — 교차 검증 시험이 같은 입력의 법인 합을 `computePowerBreakdown` 과 대조(W 합 — kW 반올림이 아니라).
    **미측정(iDRAC 없음 · 읽기 실패 · 0 W)은 합계에서 빼고 사유별로 센다** · 법인 · 랙 24h 피크 = 측정 서버가 다 모인 시간의 합(부분 시간 제외) · kWh = 시간 평균 W × 1h · 월 누적은 끝난 날 Wh 캐시(값 있는 날만 · 6시간 TTL — S2).
    ⚠ 반증 F6: **랙 상한 여유도 다 측정된 랙만** — 미측정이 1대라도 있으면 `marginPct`/`low` = null · `marginPartial`(화면 ‘일부만 측정(n/m)’) · 여유 최소 카드는 다 측정된 랙만 + `partialRacks` 따로.
    온도는 **지금 값만**(흡기 시계열은 `IDRAC_TEMP_SERIES_DETAIL` 옵트인일 때만 metrics DB 에 있다) · 랙은 설정 랙 배치가 유일한 원천(등록 CSV 에 ‘랙/위치’ 열 없음 · iDRAC 위치는 Redfish 왕복을 늘리므로 읽지 않음) ·
    ~~엣지 위임 서버의 PowerCap 은 엣지 인벤토리 축약에 없어 ‘—’(중앙 필드를 늘리지 않았다).~~ → **정정(다음 점검 ③)**: 엣지 봉투 `powerCaps`(서버별) 로 싣는다 — 아래 다음 점검 ②③ 항목.
- ⚠⚠ **다음 점검 ①(2026-11-08 · 8b 반증 F9 의 남은 것) — 베어메탈 서버 = (법인, 키) 쌍: 조회 · 쓰기 · 화면 · 저장 단계 전부**
  (`routes/api/bmUsage.js resolvePerfTarget · perfTargetFail · perfVcOf · perfPairsOf` · `bmusage/targets.js` 키 충돌 · 웹 `views/tools/bmPerfUrl.js` · 회귀 `server/test/bmPerfKeyPair.test.js` · 웹 `bmPerfKeyPair.test.jsx`):
  - **왜**: 키 = 서비스 태그 || fleetId || serverId(`targets.js idOf`) — IP 로 등록한 iDRAC 은 키가 IP 라 사설 대역을 겹쳐 쓰는 법인끼리 같다. 조회가 키만 보던 판은 같은 키의 **첫 대상**을 골랐다
    (기준판 재현 — 관리자는 늘 이 노드 서버 · 범위 계정은 자기 서버 404 · 엣지끼리 겹치면 첫 엣지에서 멈춤 · 보드(`bmPerfText.boardItems`)도 키로 합쳐 엣지 쪽 서버가 빠졌다).
  - **해석 규칙(하나)**: 후보 = 이 노드 + 엣지 보관분 전부 → 법인(요청) → **범위 · 귀속 먼저** → 같은 쌍 하나 → 0 = 404 · 1 = 그 서버 · 2+ = 400 `ambiguous-key`(범위 안 후보 법인만). 새 라우트는
    `resolvePerfTarget(req, D, { …, vcenterId: perfVcOf(req) })` 뒤 `perfTargetFail(found)` 로 답한다(시험 ⑤ 소스 스윕이 `routes/api/bm*.js` 의 모든 호출과 사본 금지를 고정).
  - **화면**: 서버를 여는 곳(보드 행 · 병목 Top · 함대 보기 6종 · 비교 칩 · 공유 링크)은 행이 가진 `vcenterId` 를 함께 보낸다 · 서버 하나 경로는 `perfPath(키, 법인, 접미, 질의)` 하나(웹 시험 ⑥ 스윕) ·
    비교에 담는 목록 · 비교 링크 = ‘법인|키’ 쌍 글자(`refOf` — 서버 `targetIdOf` · 비교 열 `cid` 와 같은 꼴 · 예전 판 목록(키만)은 법인 모름으로 읽는다) · 법인 없이 열었고 모호하면 상세가 **법인 고르기**
    (후보 버튼 — 고르기 전에는 어느 서버의 머리도 그리지 않는다: Chromium 판독에서 목록 첫 항목의 머리가 답처럼 뜬 것을 잡았다) · 상세 공유 링크는 `vc` 를 싣는다.
  - **저장 단계** — ⚠ **정정(2차 반증 F1)**: 첫 판은 ‘섞임은 사실(시험 ④ 실제 DB) → 같은 노드 같은 키 서버는 둘 다 수집하지 않고 key-conflict 로 밝힌다’ 고 적었다.
    실제 파이프라인은 같은 키 둘째 서버를 **세 곳에서 조용히 버려** key-conflict 에 닿지 않는다 — ① `insights/fleetInventory.js classifyFleet`(같은 dk = 서비스태그 소문자 || serverId ·
    강제 베어메탈 호스트의 hk) ② 같은 파일 `buildServerUniverse`(전력 미보고 등록부 서버가 이미 잡힌 다른 서버와 서비스태그 · 호스트명이 같음 — 공통 태그 ‘To Be Filled By O.E.M.’ 가 대표)
    ③ `bmusage/targets.js` 가상화 호스트 루프(같은 키 대상이 있으면 건너뜀). 시험 ④ 의 첫 판은 분류가 만들 수 없는 입력을 직접 넣었고, DB 섞임은 기본키가 **허용하는 상태**였지 파이프라인 사실이 아니었다.
    key-conflict(둘 다 빼고 밝힘 · 서버마다 한 줄)는 **방어 코드**로 남는다.
  - **식별 키가 겹치는 서버(2차 · 사용자 결정 2026-11-08 "겹치는 노드의 IP · hostname · service tag 등을 수집해서 사용자가 추가할지 여부를 결정")**:
    ①②는 `bareMetalDupes`(분류 결과의 내부 필드 — 서버 분석 /fleet 응답에서는 뺀다 · bareMetal · 전력 합은 그대로) · ③은 `keyOverlaps` 로 모은다 → `currentTargets` 가 못 읽은 vCenter 거르기 ·
    귀속 채우기를 거쳐 `resolveTargets({ dupes, decisions })` 에 넘긴다 → 이 노드가 맡는 · 켠 법인의 서버만 `keyOverlaps`(법인 · 이름 · 원문 서비스태그 · serverId/fleetId · 출처 · iDRAC/OS 주소 ·
    겹친 상대 · 결정 · 별도 키). 주소는 **serverId 로 찾은 등록만**(서비스태그로 찾지 않는다 — 공통 태그면 남의 iDRAC · 계정을 집는다 · ‘추가’ 뒤 수집 경로도 같은 규칙) ·
    전력 보고분과 같은 등록 id 는 같은 장비라 겹침이 아니다. 결정(`bmusage/keyDecisions.js` · `bm-key-decisions.json`): ‘수집에 추가’ = 별도 키 `<법인>:<serverId>`
    (가상화 호스트 `<법인>:host:<이름>` · keyKind 'decided' — 그 서버가 더는 겹치지 않아도 키를 지킨다) · ‘제외 유지’ = 수집하지 않음(확인 기록) · 되돌리기 = 결정 지움(이미 쌓인 값은 그대로).
    **저장 이전이 필요 없는 이유(코드로 확인)**: 결정 대상은 분류 · 대상 해석에서 빠져 그 키로 수집된 적이 없고(①②③ 모두 대상 목록 앞에서 버린다), 별도 키는 법인 id 와 ‘:’ 로 시작하는
    새 이름이라 주석 · 정비 창 · 포트 매핑 · 용도 태그 · DB 행이 가리킬 수 없다(지금 대상 키와 겹치면 409). ⚠ 추정(확인 못 함): 분류 입력 순서가 바뀌면 예전에 이 서버가 ‘먼저 잡힌 쪽’ 이었던
    때가 있었을 수 있다 — 그 값은 옛 키(남은 서버의 키)에 섞여 있고 옮기지 않는다. 못 읽은 결정 파일은 결정을 하나도 적용하지 않는다(별도 키 수집도 멈춤 · sourceErrors).
    엣지가 맡는 법인 서버는 그 엣지의 같은 화면에서 정한다(결정 파일은 노드마다) — 중앙에서 정해 엣지에 배포(v2.933 배포 경로)하는 것은 **다음 점검 후보**(엣지 봉투에 겹침 목록 추가 ·
    중앙 정제 화이트리스트 · 개별 토큰 인출 · 받는 쪽 시한이 필요해 이번 범위를 넘었다).
  - **용도 태그 키(2차 반증 F2 · 2차 재확인 G1 · G2)**: `bmusage/purposeKey.js` 하나 — 읽기는 늘 `<법인>|<키>` 쌍 → 기본 열쇠 · 쓰기는 쌍 키(서비스태그는 `bmusage/commonTag.js` 판정기가
    전역 열쇠로 써도 된다고 할 때만 — 공통 기본값 · 둘 이상 법인 · 겹침 목록 · 중앙이 엣지에 맡김(모름)이면 쌍). 예전(키 단독) 행은 범위 계정이 지우지 않고(엣지 보관분은 조회할 때만 당기는 메모리라
    ‘보이는 대상’ 으로는 다른 법인 서버를 다 세지 못한다) · 전체 범위는 판정기가 complete(엣지 · 단일 노드)일 때만 대상 · 대상이 아닌 서버마다 나눠 옮긴다(security-api.md).
    폴러 알림 프로파일 · 정비 태그 창 · 비교 그룹 · 플레이북 · 튜닝 · 용도 판정 · 7b 일괄 등록이 같은 함수를 쓴다.
  - **OS 계정 등록 고르기(2차 재확인 G3)**: `targets.js pickOsEntry` — 다른 법인 지정 등록은 쓰지 않음(`os-foreign`) · ‘수집에 추가’ 한 서버는 법인이 맞는 등록만(미지정 · 여럿이면 `os-ambiguous`) ·
    일반 대상도 같은 이름 · 다른 주소면 `os-ambiguous`(예전: 첫 등록 — 다른 장비로 접속할 수 있었다). 법인 미지정 · 주소 하나 등록은 예전과 같다(A/B 시험). 사유는 `missing` · 대상이 아닌 서버 · 겹침 행에.
    iDRAC 도 없어 대상이 아닌 서버면 사유 자체가 OS 쪽(`os-foreign` · `os-ambiguous` + `idracIssue`) — 보드 ‘대상이 아닌 서버’ · 누락 점검 · 각주가 같은 사유를 보인다(3차 재확인 H2).
  - **남은 것(고치지 않음)**: 서버별 목표(`bm-perf-slo.json` `servers`)는 키 단독(쓰기는 설정 소유자 등급만 — 범위 위반 없음 · 읽기 범위만 ‘법인 집합 중 하나라도’ 로 고쳤다) ·
    운영 주석의 여러 법인 · 여러 서버 주석은 키 ↔ 법인 짝을 저장하지 않아 읽기가 근사(키 ∧ 법인 ∈ 집합) · 예전 판 비교 세트(법인 없이 저장 — 새로 저장하면 `vcenterIds` 를 함께 둔다) ·
    법인별 서버 사용량(corpUsage)은 결정 키를 모른다(겹침에서 추가한 서버는 그 화면에 없다 — 분류 bareMetal 밖이다) · 엣지 결정 배포(위).
- ⚠⚠ **다음 점검 ②③(2026-11-08 · 8b 남은 것 · 반증 n2 반영) — 전력 알림 규칙 4종 · 엣지 서버 PowerCap: 보류(null)는 시한 안에서만 잇는다 · 같은 표본은 한 번 · 판정 노드 함수 하나 · 랙은 배치 서버 전부로**
  (`bmusage/powerAlerts.js`(조건 · 관측 표지 · 문구 · 항목) · `bmusage/powerSources.js`(원천 묶음 하나 — 라우트에서 옮김) · `bmusage/perfAlerts.js`(ruleApplies · stateKeyOf · groupMaintState) ·
  `bmusage/powerAgg.js`(capState · edgeCap · 앞 7일 피크 · 배치 서버 수) · `bmusage/powerJudge.js`(판정 노드) · `bmusage/edgePull.js envelopePowerCaps` · `central/bmPowerCapSanitize.js` ·
  회귀 `server/test/{bmPowerAlerts,bmPowerAlertsN2}.test.js` · 웹 `bmPowerAlerts.test.jsx`):
  - **엔진은 5단계 그대로**(직렬 큐 · 지속 · 한 사건 한 번 · 재발 억제 · 법인 하루 상한 · 채널 · 이슈(중앙 생성 · 엣지 pending-central) · 8a 정비 창 · 해제는 억제하지 않음). 전력 규칙 항목은 `power` 칸을 가진
    **별도 항목**이고 규칙 ↔ 항목 종류가 맞을 때만 대 본다(`ruleApplies` — 같은 서버가 성능 항목 · 전력 항목 둘로 들어와 서로의 상태를 덮지 않게). 상태 열쇠 · 알림 열쇠 · 이슈 열쇠는 (법인, 키) 쌍
    (`stateKeyOf` · `perfAlertOf` · `planBmPerfIssues` — 예전 규칙은 예전 열쇠 그대로: 바꾸면 진행 중 사건 · 열린 이슈와 열쇠가 어긋나 같은 사건이 새로 나간다). 기준값은 전력 보기와 같은 `power` 절(흡기 · 걸림 % · 랙 여유 % · 새 `surgePct` 20).
  - **조건**: 랙 = aggregatePower 의 `low`(상한을 정한 · 매핑된 랙만 항목 · **미측정이 있으면 null** — F6 · ⚠ 정정(반증 n2 F1): 랙 서버 수는 **배치에 있는 서버 수** —
    서버 목록에 없는 배치 서버(엣지 위임 · 키 충돌 제외 · 법인 끔 · 등록 삭제)도 미측정 `not-target` 으로 센다. 첫 판은 목록에 있는 서버만 세어 부분 합을 ‘다 측정’ 으로 판정해
    초과 중인 랙의 사건을 해소했고 화면(−10%)과 알림(20% 정상)이 갈렸다 · 목록 밖 서버는 수만(`notTarget` — 키 · 이름을 응답에 싣지 않는다)) · 흡기 = `inletC ≥ inletWarnC`(화면과 같은 ≥ · 낡은 · 없는 센서는 null) ·
    PowerCap = `capHit`(미측정 · 상한 없음 · 낡음은 null) · 피크 급증 = **서버** 24시간 피크 ≥ **그 앞 7일 피크** × (1 + %)(앞 7일 시간 < 96 이면 null). 평균 대비가 아닌 이유(낮 · 밤 차이로 매일 걸림) ·
    전날 대비가 아닌 이유(월요일마다 걸림) · 법인 합이 아닌 이유(합의 피크는 ‘다 모인 시간만’ 이어야 해 대수가 많으면 7일 창에 남는 시간이 거의 없다 — 서버 시간 행은 부분 합이 없다)는 powerAlerts.js 머리말.
    앞 7일 창 끝 E = floor((now−24h)/1h)·1h — `hourlyStats` 가 hb ∈ [floor(from), ceil(to)) 라 24시간 요약과 **겹치지도 비지도 않는다**(시험이 E 행으로 고정). 같은 E 안에서는 다시 읽지 않는다(값 있는 계열만 담음).
  - ⚠⚠ **관측 표지(obs)**: 흡기 = 센서 표본 시각 · PowerCap = 전력 표본 시각 · 랙 = 서버 표본 시각 합 + 대수 · 피크 = 마지막 시간 · 피크 · 기준. 아직 사건이 아닌데 표지가 직전과 같으면 그 주기는 **보류** —
    iDRAC 폴러가 멈춰 2시간 신선도 안의 같은 값이 되풀이되면 ‘지속’ 이 아니다(지속 = 서로 다른 표본 수). 낡은 센서(roomTemp 신선도 밖)도 보류 — 사용자 결정 ‘지속을 이어 가지도 끊지도 않음’
    (근거: 낡음은 ‘초과 아님’ 의 증거가 아니라 끊으면 결측 한 번이 사건을 해소해 다음 표본에 같은 사건을 새로 보낸다(5단계 반증 F5 와 같은 결함) · 이어 세면 읽지 못한 시간을 초과로 센다).
    ⚠ 정정(반증 n2 F5 · 재확인 N1 · 2차 M1 — 메인 결정): 보류에도 **시한**이 있고, 시한은 **주기 소요 시간에 따라 늘거나 줄지 않는다** — 두 가지를 따로 잰다(`holdCutOf`):
    ① 진짜 보류(조건 null — 낡음 · 미측정 · 못 읽음 · 그 주기에 항목이 없음(전력 입력 실패 · 실패 주기))는 **연속 보류 주기 수**(상태 `holdN`) — 지속 주기 수를 넘긴 뒤 온 새 표본은 1부터
    (`holdMaxCycles` — 지속 3 이면 보류 3주기까지 잇는다). ② 주기가 아예 없던 틈(재시작 · 건너뜀 · 판정 없는 실패 주기)은 **폴러가 돌지 않은 시간** = 이번 주기 시작(폴러 `t0` → `cycleStartAt`) −
    직전 판정 주기 끝 − 설정 주기 > 지속 × 설정 주기(`gapMaxMs`)면 1부터 — 틈 뒤 첫 주기가 보류 · 항목 없음이어도 그 주기에 끊는다(틈을 잊지 않게). 직전 끝 = 폴러가 알린 **틱의 실제 끝**
    (`notePerfCycleEnd` — 판정 뒤 롤업 보정 · 정리 꼬리 포함 · 그 틱이 시작된 뒤 판정이 있었을 때만 · **늦은 쪽 유지**(3차 의심: 자동 틱 꼬리 도중 수동 수집이 먼저 끝을 알려도
    자동 틱의 실제 끝이 남는다) · 메모리)과 상태 파일 `cycle.at`(판정 시각) · `cycle.endAt`(꼬리가 60초(`TAIL_PERSIST_MS`)를 넘는 틱의 실제 끝 — 같은 직렬 큐 · 짧은 꼬리는 쓰지 않아
    주기마다 상태 파일 전체를 다시 쓰지 않는다 · 3차 P1: 둘째 판은 재시작 뒤 메모리 끝이 사라져 꼬리 14분이 틈이 되어 지속을 다시 셌다) 중 늦은 것 · 설정 주기 = 직전 · 이번 중 큰 것
    (주기를 줄이면 adaptiveTimer 가 ‘마지막 종료 기준 남은 시간’ 으로 재무장해 바로 돈다 — 거짓 틈이 아니다) · 폴러 밖 호출(시작을 모름)은 판정 시각을 시작으로 본다(틈을 놓치지 않는 쪽).
    실패 주기(분류 실패 · 대상 없음 · 주기 예외)도 **판정 주기**다 — 수집 건강 규칙이 꺼져도 빈 항목으로 판정해 전력 상태는 보류 1주기 · 끝 시각을 남긴다(3차 P2: 둘째 판은 판정이 없어
    그 주기 소요 전체가 틈이 되어 지속을 다시 셌다 — 같은 주기가 판정되면 보류 1주기라 잇는데 결과가 달랐다 · `poller.js runNodeCollectAlert`).
    상태 파일 손상 뒤 ‘첫 주기는 기준만’(warmup)은 **종류별**이다(수집 노드 칸 `__node__` · 서버 · 랙 항목 — `_warmKinds`): 둘 다 기준만으로 시작하고, 한 주기에서 그 종류의 항목이
    처음 판정되면 그 종류의 보호만 풀며(넘김 항목 `release` 는 기준을 잡지 않으므로 풀지 않는다 — 5차 S5: 손상 직후 첫 주기가 넘김뿐이면 보호가 풀려 판정 노드 복귀 때
    진행 중 걸림을 새 사건으로 보냈다 · 시험 bmPowerAlertsN2d ⑥), 발송은 주기 시작 때 보호가 이미 풀려 있던 종류의 발화만(나머지는 기준만 · 응답 `warmup` · `warmupHeld` 는 걸러진 발화가 있을 때만).
    4차 Q1: 빈 판정 · 노드 칸만 있는 판정이 보호를 통째로 써 버려 다음 정상 주기에 진행 중이던 걸림을 새 사건으로 보냈다(정상 주기 먼저 0 · 빈 판정 먼저 1) →
    ⚠ 정정(R1 — 메인 확인): 첫 고침(e50dac58)은 보호 하나를 서버 · 랙 항목이 와야만 풀어, 손상 뒤 분류 실패가 이어지면 수집 건강 알림이 정상 주기까지 나가지 않았다
    (재현: 실패 3주기 · 수집 건강 지속 2 → 2225415f 수집 건강 1 · PowerCap 1 / e50dac58 0 · 0 / 종류별 1 · 0 — 시험 bmPowerAlertsN2d ④ ⑤).
    ‘처음 성립’ 도 다시 센 첫 표본부터. 같은 표본 보류(표지가 직전과 같음)는 조건이 살아 있는 관측이라 보류 주기로 세지 않는다. 진행 중 사건 · 묘비는 끊지 않는다.
    이력: 첫 판(F5 · bdc88e73)은 같은 표본 보류에도 보류 시각을 달아 표본 간격이 지속 × 주기를 넘으면(피크 급증 지속 2~11 · 수집 1분 + 센서 5분) **영영 발화하지 않았고**(N1 — 시험 bmPowerAlertsN2b ①),
    둘째 판(5139423c)은 조건을 읽은 마지막 주기부터의 벽시계 간격을 (지속 + 1) × 주기 와 대 봐 **주기 소요가 지속 × 주기를 넘는 노드**(주기 1분 · 소요 3.5분 / 주기 5분 · 소요 16분 —
    poller.js 머리말의 ‘실제 주기 20분 이상’ 사례)에서 매 주기 1로 돌아가 다시 영영 발화하지 않았다(2차 M1 — 재현 holdReset 78 · 시험 bmPowerAlertsN2c ①~③ · ⑥ 폴러 배선) ·
    셋째 판(f4f86837)은 재시작 직후 긴 꼬리 · 수집 건강이 꺼진 노드의 실패 주기 · 수동 끼움에서 한 번씩 1부터 다시 셌다(3차 P1 · P2 · 의심 — 한 주기 지연 · 시험 bmPowerAlertsN2d).
    예전 규칙(5단계)은 같은 stepRule 이지만 바꾸지 않았다(범위 밖).
  - **판정 주체 = 판정 노드 함수 하나**(`powerJudge.judgeOf` — 알림 판정 입력과 중앙 전력 보기가 같은 함수 · 서버 하나에 최대 1개 · ⚠ 정정(반증 n2 F4): 첫 판은 ‘localOnly 원천’ 거르기라
    판정 노드 없는 경우를 한 방향만 적었고 화면에 표시가 없었다). 판정 노드 = 대상 노드(via local → 이 노드 · edge → 그 엣지)이고 원천이 같은 노드일 때 — 원천이 다르면 없음
    (`source-edge` 이 노드 대상 · 엣지 사본 원천 / `source-central` 엣지 대상 · 중앙 OME 등 원천). 중앙은 **법인을 엣지가 맡으면**(`edgeCorps.corpOwnerSource` — 사이트 vCenter 담당 ·
    위임 인벤토리 · 스냅샷 · 엣지 보고 베어메탈) 자기 대상이어도 판정하지 않는다(그 엣지 봉투에 같은 쌍이 있으면 판정 노드 = 그 엣지 · 없으면 `corp-edge-owned`) — 반증 의심 S1
    (같은 물리 서버가 중앙 · 엣지 iDRAC 등록부 둘 다 → 중앙 분류가 로컬 등록을 먼저 잡아 중앙 대상 · 엣지도 자기 대상 → 두 번 알림)을 이 규칙으로 막았다(시험 ⑤ 재현 2 → 1). 법인 담당 매핑은
    순간 상태라 비는 동안은 중앙도 판정할 수 있다(정직 기록 — 아래 남은 것 N3). 이 노드가 판정 노드가 아닌 서버 · 랙은 판정 항목이 아니라 **넘김 항목**(`release`)이고 엔진이 그 전력 규칙 상태를
    **비운다**(해소 알림 없이) — ⚠ 정정(재확인 N2): 첫 판은 값을 지운 항목(보류 null)으로 넣어 묵은 진행 중 상태가
    무기한 남았고, 판정 노드가 돌아왔을 때(엣지 보고 만료) 새 사건을 ‘진행 중’ 으로 삼켰다(발화 0). 비울 때 **재발 억제 묘비**(`tombOf` — `{ firedAt, tomb }` 만 · 재발 억제 기간까지 ·
    넘김이 이어지거나 항목이 빠져도 그 기간 뒤 지운다 · 발송 실패로 재시도를 기다리던 사건은 남기지 않는다)를 남겨, 다시 판정 노드가 되면 첫 발화에 같은 재발 억제가 걸린다 — ⚠ 정정(2차 M2):
    둘째 판은 firedAt 까지 버려 판정 노드가 깜빡일 때마다(fleet 보고 30분 만료 ↔ 복귀 · 원천 뒤바뀜) 같은 진행 중 사건을 다시 보냈다(재현 깜빡임 3번 → 6건 · PowerCap 재발 억제 720분 우회 →
    고친 판 0 · day0 → day3 새 사건 발화는 그대로). 넘어감은 **발송 기록(sent)에 쓰지 않는다** — 개수 · 사유만 콘솔 한 줄(주기당 · 이름 없음) · 폴러 `_last.perfAlerts.released`(규칙 화면 지난 주기 줄) —
    ⚠ 정정(2차 M3): 둘째 판은 서버 × 규칙마다 result `judge-moved` 한 줄을 최근 200 발송 기록에 써 법인 하나가 넘어가면 실제 발송 기록을 밀어냈다(120대 × 2규칙 → judge-moved 200 · sent 0) —
    그 결과값 · 화면 문구 · 중앙 정제 열거는 뺐다(릴리스 전이라 남은 기록 없음). 목록에 없는 배치 서버가 있는 랙(member-unknown)은 넘김이 아니라 보류다(못 읽음 — F1).
    랙 판정은 값을 지운 서버(미측정 `not-judge`)로 부분 합이 된다. 중앙 보기에서 법인을 맡은 엣지의 **봉투가 없으면** `judge-unknown`(판정 여부 모름 — `noJudge.unknown` · ‘없음’ 합계에서 뺀다 · 재확인 N4) ·
    엣지 봉투에 이 판 표지(powerCapVer)가 없으면 그 엣지 서버는 `edge-old`(엣지 판에 전력 알림 규칙이 없다 — 판정 없음 · 재확인 N5). 랙 판정 노드 = 배치 서버 전부가 같은 판정 노드일 때
    (`rackJudgeOf` — `member-unknown` · `member-no-judge` · `members-split`). 화면: 서버 · 랙 칸 아래 ‘알림 판정 없음’(이유는 마우스 설명) · 요약 줄(`fleet.noJudge` — 보이는 것만).
    OS 수집 성패와 무관(전력 · 온도는 iDRAC 원천). 시험 실행(dry-run)도 같은 `powerAlertItems` · 원천 실패(`powerError`) · 판정 보류 수(`counts.unknown`) · 전력 항목 수를 화면이 0건과 갈라 그린다
    (`DryRunResult` · 반증 n2 F3) · 폴러 `_last.perfAlerts` 에 `held` · `powerError` · `powerItems` · `released`(규칙 화면 `LastCycleLine`).
  - **랙 항목**: 키 `rack:<법인>|<랙>`(법인 id 에 ‘|’ 없음 — 첫 ‘|’ 로 가른다) · ⚠ 정정(반증 n2 F2 · F7 — 메인 결정): 정비 창은 **배치 서버 전부가 같은 시각에 창 안일 때만** 억제하고
    억제 구간은 창들의 교집합(since = 서버별 시작 중 가장 늦은 것 · until = 가장 이른 끝 — `groupMaintState`) · 일부만 창 안이면 억제하지 않고 보내며 본문에 정비 중 서버(이름 · 창 끝)를 적는다 ·
    창을 읽을 수 없는 배치 서버(대상 목록 밖)가 있으면 억제하지 않는다 · 해제는 억제하지 않는다. 첫 판은 ‘하나라도 창 안이면 랙 전체 억제’ 라 서버 한 대의 창이 랙 상한 초과(critical)를 창 끝까지 숨겼고
    서로 다른 창의 시작 · 끝을 섞어 ‘창 끝 뒤 억제’ 점검에 거짓 over-cap 을 남겼다(랙 여유는 같은 랙 다른 서버까지 포함한 물리 안전 알림 — 창 대상 종류에 랙이 없다). 중앙 이력 · 이슈: 엣지 랙 기록은 대상 목록과 대지 않고 랙 이름 형식만 받고 **법인은 중앙이 정해 키를 다시 만든다**(`centralizeEdgeSent`).
  - 자동 집중은 전력 4종 모두 꺼짐(`perfRules.AUTOFOCUS_OFF` — 화면 ‘해당 없음’ 도 이 목록 · 응답 `autoFocusOff`). ⚠ 정정: 화면은 capacity 에도 ‘켜기’ 칸을 보였다(서버는 false 로 저장).
  - ⚠ **정정 2건(같이 고침)**: ① 중앙 발송 기록 정제의 규칙 열거(`bmPerfOpsPull RULES`)가 손 목록이라 8a `capacity` 가 빠져 엣지 용량 예측 알림이 중앙 이력 · 이슈에서 ‘USE 판정 변화’ 로 보였다 →
    `perfRules.RULE_IDS` 하나에서 · 이슈 라벨(`BMPERF_RULE_LABEL`)에도 capacity · 전력 4종. ② 랙 여유를 0.01 kW 로 반올림한 합으로 계산해 작은 랙에서 1%p 흔들렸다(0.5 kW · 445 W → 10% · 실제 11%) → 반올림 전 W 합.
  - **엣지 PowerCap(③)**: 엣지 봉투 `powerCapVer: 1` + `powerCaps: [{ key, limitWatts, enabled, at }]`(대상 목록 안 · iDRAC 폴러 인벤토리 캐시 — **장비 왕복 0** · PowerLimit 미보고 · 인벤토리 없음은 싣지 않음).
    중앙 정제(`sanitizePowerCaps`): 아는 필드 · 대상 목록 안 키 · 중복은 첫 것 · 수치(문자열 → 수 · 1~100,000 W 밖은 null) · enabled 불리언만(값 없는 true 는 null) · at 은 수신 시각으로 자르고 원본 atRaw.
    중앙 전력 보기 · 걸림은 그 값을 쓴다(`edgeCapIndex` → 대상 edgeCap → `capState`: set · unset · unread · stale(엣지가 읽은 지 2시간 넘음 — 로컬과 같은 기준) · old-version).
    **‘엣지 버전 낮음’ 은 old-version(봉투에 표지 없음)일 때만**(응답 `capOldEdge` · `capMinEdgeVersion` = 릴리스 노트 표지 `베어메탈 사용률 — 전력 알림 규칙 · 엣지 PowerCap` 첫 번호 — 게이트 아님) ·
    새 당기기 경로는 없다(기존 `/api/collector/bm-usage` 봉투 — 시험이 실제 collector 라우터 · 실제 pullBmUsage 로 왕복).
  - **남은 것(고치지 않음)**: 정비 창 ⑤(분모 제외) 구간을 피크 급증의 앞 7일 · 24시간 창에서 빼지 않는다(설계 ‘연계: 정비 창 구간 제외’ — 알림 억제 창 ① 은 적용) ·
    판정 노드가 없는 서버(엣지 iDRAC 원천 + 중앙 대상 · 중앙 OME 원천 + 엣지 대상 · 법인을 엣지가 맡았는데 그 엣지 대상이 아닌 서버 · 구버전 엣지 서버)는 어느 쪽도 판정하지 않는다(두 번 알리지 않는 쪽 —
    전력 보기가 ‘알림 판정 없음 + 사유’ 로 밝힌다) · 규칙 설정은 노드 전용(엣지 배포는 5단계와 같이 다음 판) ·
    **이중 판정 창(재확인 N3 — 고치지 않음)**: 엣지 담당을 엣지 보고 베어메탈(fleet push)로만 아는 법인(vCenter 는 중앙 직접 · iDRAC 만 엣지)은 그 보고가 만료(30분 무보고)되면 중앙도 판정한다 —
    엣지가 꺼졌으면 대체 판정이라 이롭고, 엣지는 살아 있는데 push 만 끊긴 동안만 같은 서버를 두 노드가 판정한다(등록부 사이트 vCenter 로 아는 법인은 디스크 원천이라 이 창이 없다 · powerJudge.js 머리말) ·
    **다음 점검 후보**(반증 n2 의심 — 재현 안 함): S2 서버 교체 때 등록 id 를 그대로 두면 앞 7일 기준이 옛 장비 피크라 한 번 거짓 급증(또는 가림) · S3 주기 상한(MAX_SEND)으로 이월된 전력 발화는
    같은 표본이면 새 표본까지 다시 판정되지 않는다(피크 급증 최대 약 1시간 지연 — 누락은 아님) · 5단계 성능 규칙의 S1 이중 경로(같은 서버가 두 등록부)는 이번 판정 노드 함수 밖(전력 규칙만 막음).

- **사용자 결정 기록(2026-11-09 — 결정 대기 목록을 닫음 · 다시 묻지 않는다)**: 아래 넷은 모두 **현행 유지**로 정했다(코드 변경 없음). 바꾸려면 사용자 결정이 다시 필요하다.
  - **7b 공통 계정 · 키를 서버 주소에 묶는 쓰기**(CSV 일괄 등록 · 서버 폼 · iDRAC 계정 복사 · 엣지 배포)는 **설정 소유자 등급 + 본인 OTP 만**(`bmusage/onboard/bindRule.js` — 규칙은 `server/CLAUDE.md` · `docs/rules/security-api.md` ⑪).
    법인 관리자에게 열지 않는다 — 열면 서버 주소를 자기 장비로 바꿔 그 법인 공통 비밀번호를 받아내는 경로가 생긴다. 법인 관리자는 개별 계정으로 등록한다.
  - **8a 정비 창**: 같은 서버를 덮는 창의 합이 하루 12시간 이하면 운영자가 소유자 승인 없이 만든다(아트보드의 ‘4h 이하 operator’ 가 아니라 12h) · **2인 승인 대기열은 두지 않는다**(소유자 등급이 직접 저장).
    근거: 모든 억제에 시한(일회 24h · 반복 12h)과 감사가 있고, 긴 야간 작업 창을 운영자가 바로 만들 수 있어야 한다(위 8a 정직 기록 줄은 이 결정으로 확정).
  - **법인 미지정 OS 계정 등록 공유**(`targets.js pickOsEntry`): 같은 법인 지정 등록이 우선이고, 없으면 법인 미지정 등록이 주소 하나로 맞을 때만 쓴다(여럿이면 `os-ambiguous` · 다른 법인 지정은 `os-foreign`).
    이 공유를 유지한다 — 법인 칸이 생기기 전에 만든 기존 등록이 계속 동작한다(반증 n1 도 같은 의견).
  - **전력 알림(v2.949)**: 랙 알림은 **배치 서버 전부가 같은 시각에 정비 창 안일 때만** 억제(일부만 창 안이면 보내고 본문에 정비 중 서버) · 엣지가 맡은 법인의 서버는 **그 엣지만** 판정(`powerJudge.judgeOf`).
    대가(사용자 확인): 정비 중 랙 알림이 조금 더 나가고, 엣지 법인인데 iDRAC 이 중앙에만 등록된 서버는 판정 노드가 없다(전력 보기 ‘알림 판정 없음’ 으로 표시).

- **v2.967 서버 하드웨어 정보 내보내기**(통합 서버 인벤토리 › ‘하드웨어 정보 내보내기’ · 설계 `docs/design/baremetal-hw-xlsx/README.md` · 사용자 기본안 7가지 2026-11-11):
  - **값은 카탈로그 하나**(`server/src/insights/hwExport/catalog.js` — 묶음 13 · 값 key `<묶음>.sum|det.<값>` 고정). 웹 창은 서버 `/insights/fleet/hardware-meta` 가 준 카탈로그로만 칩을 그린다(이름을 화면에서 지어내지 않는다).
    새 iDRAC 수집 필드를 내보내려면 카탈로그에 넣는다 — 라우트 · 엑셀 · CSV · 사양서가 같은 정의를 쓴다.
  - **대상 = `getFleetInventory` 의 bareMetal · virtualizationHosts 그대로**(물리/가상화 판정 복제 금지). 캐시는 GET /fleet 과 같은 `snapMemo('fleet', ...)` 키.
    가상화 호스트는 `idracBacked` 일 때만 iDRAC 인벤토리를 붙인다(받침이 없으면 vCenter 의 코어 · 메모리만 — 태그로 다시 찾지 않는다).
  - **행 → 인벤토리**는 `rows.js makeInvOf` 하나(로컬 id → `remote:<수집>:<id>` → 등록부 태그 → 원격 태그 · OME 등록 항목 제외 — `corpUsage.js makeCapOf` 와 같은 순서).
  - **못 읽은 값은 null(빈 칸)** — 인벤토리가 없는 서버도 한 줄로 남기고(대수가 화면과 같게) 비고에 사유. 속도 0 · 용량 null 은 빈 칸. 합계 · 띠 소계는 읽은 것만.
    빈 배열(읽었고 없음)과 키 없음(못 읽음)을 가른다 — 사양서는 `inv.collections` 의 'failed' 를 ‘읽지 못함’, 0개를 ‘없음’ 으로.
  - **넣지 않는 것**: 시리얼 · iDRAC 사용자 계정 · 이벤트 로그 · 접속 계정(카탈로그에 key 자체가 없다 — 테스트가 소스를 본다). **관리자 전용**(`adminOnly`): iDRAC 관리 네트워크 · MAC · UUID —
    판정은 `isAdminReq`(= `isAdminDetailUser`). 비관리자는 주소로 등록된 서버 이름 · Hostname 을 `insightsMatcher` 로 가린다(GET /fleet 과 같은 matcher).
  - **게이트**: 세 라우트 모두 `requirePerm('data.csv')` + 전체 범위 전용(GET /fleet 과 같은 근거) · 저장(PUT prefs)은 역할 게이트가 먼저 · 내려받기는 `acquireExport('fleet.hardware.export')` 동시 1건.
  - **엑셀은 워커**(`render.js` → `hwExportWorker.js` · 끄는 길 `HW_EXPORT_XLSX_WORKER=0`). 사양서는 파일 하나에 `HW_EXPORT_SPEC_MAX`(기본 300)장까지 — 넘으면 **법인마다(넘치는 법인은 쪼개서) 파일을 나눠 ZIP**.
    잘라 버리지 않는다. ⚠ 운영 규모(호스트 약 658 + 베어메탈)에서 사양서 파일 크기 · 생성 시간은 아직 측정하지 않았다(다음 점검 후보).
  - 띠 판본은 서버 요약에 자동 필터를 걸지 않는다(띠 줄이 필터 · 정렬을 깬다) — 필터용은 ‘법인 열만’. CSV 에는 띠 · 사양서가 없다.
  - 엣지 서버는 축약 인벤토리(`collector/compactInv.js` · 중앙 `INV_SHAPE`)라 제조사 · 어댑터/PSU/PCIe 펌웨어 · BIOS 설정 · iDRAC 관리 · 라이선스가 빈다(사용자 기본안 3 — 이번에는 넓히지 않음).
    채우려면 두 곳을 **함께** 넓힌다(v2.728 규칙).
  - **반증 1인(2026-11-11) 확정 → 수정**: F1 시트 이름은 **자른 뒤에도** 앞뒤 `'` 를 지우고 `History` 를 대소문자 무시로 피한다(exceljs 가 던져 파일 전체 500) ·
    F2 ZIP 항목 이름은 `render.js uniqueNames`(`~2` — util/zip.js 는 중복이면 던진다) · F3 개수 · 합은 `collections.<키>==='failed'` 면 null(redfish.js 는 배열을 먼저 [] 로 만든다 —
    NIC 은 표식이 없어 빈 배열도 null) · F4 맨 위 칸 이름에서 '합계 제외' 를 뺐다(받침 없는 가상화 호스트는 vCenter 값으로 더해진다) · F5 서버 안의 합은 부품 하나라도 못 읽으면 null,
    서버 사이의 합(띠 · 맨 위 칸)은 '(값 있는 M/N대)' · F6 모델 · CSV 조립에 시간 기준 양보 · F7 게이트를 실제 호출로 고정(operator · viewer · 범위 계정 · 데모 403 · 409).
  - **v2.968 — 법인 = 법인(DataCenter)**(사용자 신고 2026-11-11: 서버 분석 › 상태 보드는 베어메탈 503대가 법인으로 나뉘는데 내보내기 창의 법인 칩은 전부 0대):
    v2.967 은 법인을 통합 서버 인벤토리 행의 **vCenter id** 로 나눴다 — 물리 전용 서버는 vCenter 가 없고(법인에 vCenter 가 둘이면 '법인의 vCenter 가 하나뿐' 규칙도 닿지 않는다)
    법인(DataCenter)으로만 귀속돼 있어 전부 '미지정' 이 됐다. 이제 `insights/hwExport/corp.js` 가 **서버 분석과 같은 목록**(`analysisServersWithRemote`)에서
    `datacenterId || assign[vCenter]` 색인을 만들어 행 → 법인을 정한다(판정 복제 금지). 가상화 호스트는 자기 vCenter 의 법인, 법인 할당이 없는 vCenter 는 `vc:<id>` 묶음, 없으면 미지정.
    법인 칩 · 파일 순서는 설정의 법인 순서. vCenter 는 따로 고르는 값(`id.sum.vcenter`). (v2.969 에 통합 서버 인벤토리 화면도 법인(DataCenter) 기준이 됐다 — 아래.)
    새 '법인별' 화면 · 내보내기를 만들 때 **법인 축이 vCenter 인지 DataCenter 인지 먼저 정할 것** — 물리 서버가 끼면 DataCenter 다. 회귀 `server/test/hwExportCorp2968.test.js`.
  - **v2.969 — 통합 서버 인벤토리 화면도 법인(DataCenter) 기준 · 수집한 Agent 의 법인으로 자동 판정만**(사용자 요청 2026-11-11 + 결정 '서버 분석처럼 수집한 Agent 이름에 따라 분류 — Agent 자동 판정만'):
    GET /insights/fleet 이 행마다 `corpId · corpName · corpSource`(scan = 수집한 Agent · 스캔 등록 법인 | vcenter | agent = 보고한 엣지 | vcgroup) · 미지정이면 `corpWhy` 를,
    응답에 `corps`(필터 목록 — 서버가 있는 법인만) · `summary.bareMetalNoCorp` 를 싣는다(`enrichFleetCorp` — 판정은 내보내기와 같은 `hwCorpContext`). 캐시 키는 `generatedAt|fleetRev|dc:<법인 설정 서명>|t:<1분 칸>`
    (스캔 대역 · 수집 서버 → 법인 · 원격 목록은 fleetRev 를 올리지 않는다 — 1분 칸이 없으면 ETag 304 가 옛 법인을 붙잡는다).
    **수동 법인 지정은 두지 않는다** — 첫 판(PUT /fleet/dc-assign · fleetDcAssign.js)은 반증에서 이름 키 가로채기(재현) · 서버 분석과 판정이 갈림(F2)이 나와 사용자 결정으로 걷어냈다.
    법인을 바꾸려면 원천을 고친다: 수집 서버의 법인 이름(collector.datacenter)을 DataCenter id/이름과 맞추거나(`collector/datacenterMatch.js` — 정확 일치 · 대소문자 무시), 스캔 대역의 Agent · 법인, vCenter → 법인 할당.
    (정정 v2.972: 이름을 맞추지 않아도 **설정 › 수집 서버의 '법인 매칭' 칸에서 수집 서버 ↔ 법인을 직접 고를 수 있다** — 아래 항목.)
    미지정 이유(`corpWhy`)는 그 원천 중 무엇이 비었는지 말한다(수집 서버 이름 불일치 · 대역 겹침 · 대역 밖 · OME · 수동 물리 분류).
    **서버 분석 › 상태 보드 · 법인별 서버 정보(/admin/idrac)** 도 Agent 스캔 대역 법인(withScanDatacenter — v2.660)을 싣는다: 예전에는 온도 · 추이 · 검색 · 내보내기만 이 단계를 거쳐 탭마다 법인이 달랐다.
    ⚠ 등록부 값 `datacenterId` 는 덮지 않고 `scanDatacenterId` 로 따로 싣는다(datacenterId 는 '교체' 스캔이 지울 범위 — registry.js replaceScanned). 웹 `dcOfServer` 가 datacenterId → vCenter 할당 → scanDatacenterId 순으로 읽는다.
    범위 절단(scopeIdracServers)은 vCenter 기준이라 영향 없다. 회귀 `server/test/fleetCorp2969.test.js` · `web/src/views/tools/{fleetCorpText,baremetalBoardText}.test.js`.
  - **v2.972 — 수집 서버(Agent) ↔ 법인(DataCenter) 사용자 매칭**(사용자 요청 2026-11-11 '수집 서버 agent 와 datacenter id 를 사용자가 매칭하는 기능' · 위치 결정 '설정 › 수집 서버 표'):
    저장은 `collector.datacenterId`(엣지 자기등록이 보내는 자유 글자 라벨 `datacenter` 와 **따로**). 바꾸는 길은 `PUT /api/admin/collectors/:id/datacenter`(adminOnly · **fullReadWriteScopeOnlyWith**(조회 ∧ 쓰기 전체 범위 — 반증 F4) ·
    감사 '수집 서버 법인 매칭') → `registry.setCollectorDatacenterId` **하나** — 이 필드만 바꾸고 **managed(수동 고정)를 세우지 않는다**(세우면 엣지 자기등록의 URL · 토큰 갱신이 멈춘다) · normalize 를 다시 돌리지 않는다 ·
    등록부를 못 읽으면 503 · 없는 법인 400(목록이 비면 503) · 본문 datacenterId 가 문자열이 아니면 400('' 만 해제 — 반증 F5).
    ⚠ **normalize 는 본문의 datacenterId 를 보지 않고 늘 기존 값을 이어받는다**(반증 F1 — 재현: 관리자 편집 폼 · 토큰 강제 재설정 · 배포가 목록 행을 통째로 다시 보내
    다른 탭에서 바꾼 매칭을 되돌리고 없는 법인 검사 · 감사를 건너뛰었다). 대소문자 중복 병합(dedupeByIdCase)도 datacenterId 를 잇는다(반증 F3).
    IP 관리의 스캔 에이전트 → 법인(`ipam/scanDatacenter.js`)도 이 매칭을 라벨보다 먼저 쓴다(반증 F2 — IP 관리 자체 수동 설정 agents[].datacenterId 는 그대로 이긴다).
    판정 순서(`analysisServers.collectorDcMaps` 하나 — 화면 `collectorDcMatch` 가 같은 순서, 테스트가 대조): **사용자 매칭(지금 목록에 있는 법인일 때만) → 이름 맞춤**. 법인을 지우면 이름 맞춤으로 돌아가고 화면이 stale 로 알린다.
    ⚠ 원격 서버(remoteServersResolved)와 전력 분석은 **사용자 매칭 > 엣지가 붙인 법인 태그 > 이름 맞춤** — 법인 · vCenter · 수집 서버 1:1:1 이라 그 수집 서버가 보고한 서버는 모두 그 법인이다
    (엣지 태그는 엣지 자기 목록의 id 라 중앙 목록에 없을 수 있다). 매칭이 없으면 예전 순서 그대로.
    캐시: /insights/fleet · 전력 분석 키에 `collectorDcSig()`(수집 서버 id · 라벨 · 매칭 서명)를 넣었다 — 매칭을 바꾸면 1분 칸을 기다리지 않는다.
    통합 서버 인벤토리의 미지정 이유가 수집 서버 때문이면 `corpWhyCode: 'collector'` 를 싣고 화면이 '수집 서버 법인 매칭 →' 링크(#/settings/collectors)를 띄운다.
    회귀 `server/test/collectorDc2972.test.js` · `web/src/views/collectors/collectorDcText.test.js`.
  - **v2.985 — 법인 매칭 후속 P1~P7**(사용자 요청 2026-11-11 'P1~P7 진행' — v2.972 반증 추정 E1~E4 · Chromium 발견):
    P2(재현): 통합 인벤토리 · 하드웨어 내보내기(`hwExport/corp.js makeCorpOf`)의 원격 수집 행(serverId 'remote:<수집 서버>:…')도 수집 서버의 법인을 본다(예전: 서버 분석 색인에 없으면 '미지정').
    에이전트는 remoteAgent → 행 collectorId → serverId 접두의 **등록된 수집 서버 id 최장 일치**(`agentOfRow` — 반증 D4: id 에 ':' 가 올 수 있다). 순서는 예전대로 **색인 > vCenter 할당 > 에이전트 법인**.
    ⚠ 정정(반증 D3): 처음 판은 P3 로 '사용자 매칭 > vCenter' 를 넣었다가 전력 분석(vCenter 할당 우선)과 새로 갈려 되돌렸다 — 매칭과 vCenter 할당의 순서는 아래 P4 결정으로 남긴다.
    P4(조사만 — 코드 그대로): 전력 분석(`powerBreakdown.resolveDc`)은 ESXi 호스트로 매핑된 측정값을 **vCenter 할당 법인**으로 센다(가상화 호스트 — 통합 인벤토리 vh 와 같다).
    같은 서버의 iDRAC 을 서버 분석은 수집 서버 매칭 법인으로 보므로, **vCenter 할당 법인 ≠ 수집 서버 매칭 법인**이면 두 화면이 갈린다(1:1:1 에서는 설정 불일치일 때만).
    바꿀지(매칭 우선 · 불일치 경고만)는 사용자 결정 대기.
    P5: 손으로 고친 datacenters.json 의 대문자 id 도 매칭 — 고르는 규칙은 `collector/datacenterMatch.js resolvePickedDc` 하나(정확 일치 → 대소문자 무시, 반증 D2: 서버 분석 · 설정 화면 · IP 관리 · 등록부가 같은 규칙)이고
    등록부는 **실제 id 그대로** 저장한다(예전 소문자 저장은 대소문자만 다른 두 법인 중 하나를 고를 수 없었다). id 에 [a-z0-9._-] 밖 글자가 있으면 여전히 400.
    P6(재현 — 목 데이터 'Seoul 법인' · 'Seoul' 중복): `ensureCollectorDatacenter` 는 수집 서버의 법인이 이미 정해졌으면(사용자 매칭 · **라벨**이 기존 법인 id 또는 **이름**과 맞음 —
    라벨이 없을 때만 수집 서버 id · 이름. 반증 D1: id · 이름이 우연히 다른 법인과 같아 라벨이 밝힌 새 법인을 막지 않게)
    법인을 새로 만들지 않는다(운영도 라벨이 기존 법인 id 와 다르고 이름만 같으면 중복이 생겼다). 목 데이터는 엣지 라벨 = 도시면 법인 id 를 라벨 id 로(`mock/demo/pdu.js demoCorpId`).
    P1: 설정 › 수집 서버 표 — ID · 이름 한 칸, 엣지 라벨은 법인 매칭 칸 안, 동기화는 버전 아래, 수집 켜짐은 상태 칸, 작업 버튼 세로(1440px scrollWidth 1600 → 894 = clientWidth).
    법인 목록을 받은 뒤 수집 서버 목록을 한 번 다시 읽는다(목록 조회의 법인 백필 뒤 매칭이 15초간 '맞는 법인 없음' 이던 것). P7: verify 문서 — worktree 는 /home/user 아래.
    회귀 `server/test/collectorDcFollow2985.test.js`.
  - **v2.986 — 수집 서버 법인 ↔ vCenter 할당 법인 불일치는 사용자가 고른다**(사용자 결정 2026-11-12 '불일치가 생기면 사용자가 매칭을 선택' · 방식 '버튼으로 한쪽에 맞추기' — v2.985 P4):
    판정 규칙은 그대로다(서버 분석 = 수집 서버 법인 먼저 · 전력 분석 / 통합 인벤토리 = vCenter 할당 먼저). 불일치는 **서버 한 대 단위**(`collectorsDc.js dcConflictsOf`):
    A = 서버 분석이 그 서버에 쓰는 법인(remoteServersResolved — 사용자 매칭 > 엣지 태그 > 이름 맞춤) · B = 그 서버 vCenter(수집 서버 vcenterId → 서버 vcenterId → 태그로 찾은
    ESXi 의 vCenter, hostVcByTag)의 할당 법인. A · B 가 있고 다르면 (vCenter, A, B) 로 묶어 대수와 함께 `GET /admin/collectors` 의 `dcMatch[id].conflicts` 로(8묶음 상한).
    ⚠ 정정(반증 D1 — 재현): 첫 판은 수집 서버 수준 매칭과 비교해 엣지 태그로 이미 같은 법인인 서버에 거짓 경보를 냈고, 그 'vCenter 할당' 버튼이 오히려 화면을 갈랐다.
    화면 '법인 매칭' 칸이 경고 + 두 버튼: '수집 서버를 B 로 매칭'(사용자 매칭이 엣지 태그 · 이름 맞춤보다 먼저라 모든 서버가 B) · 'vCenter 를 A 에 할당'(기존 PUT /datacenters/assign ·
    확인 창에 vCenter 이름(id) 과 B → A — 반증 D6). 저장 응답이 ok 여도 바뀐 것이 없으면(없는 법인 · 형식 · 이미 같음) 실패로 말한다(반증 D3 — `assignFailText`).
    `setVcenterDatacenterMany` 는 법인 id 를 실제 id 로(resolvePickedDc — 대문자 id 법인에 할당 못 하던 것). ⚠ 반증 D4: `PUT /datacenters/assign` 게이트를
    fleetOnly → **fullReadWriteScopeOnlyWith**(쓰기 범위만 줄인 관리자가 쓰기 범위 밖 vCenter 의 법인을 바꿀 수 있었다 — 수집 서버 매칭 PUT 과 같은 게이트).
    회귀 `server/test/collectorDcConflict2986.test.js` · `web/src/views/collectors/collectorDcText.test.js`.
  - 회귀 `server/test/hwExport2967.test.js` · `web/src/views/tools/fleetHwExportText.test.js`.
  - **v2.973 — 엣지 서버의 빈 칸 채우기**(사용자 요청 2026-11-11 — WA 법인 R640 엑셀에서 제조사 · 전원 · 스레드 · 펌웨어 · BIOS · iDRAC 칸이 비었다 · 결정 'A1~A14 · B1 · C1 · C2 모두'):
    원인은 엣지 축약 인벤토리(`collector/compactInv.js`)가 iDRAC 이 수집한 값 일부를 중앙으로 보내지 않은 것이다(중앙 직접 수집 서버는 채워졌다).
    추가(값이 있을 때만 키 — 구버전 엣지 모양과 같게): system 제조사 · 전원 상태 · 자산 태그 · UUID, cpu.threads, cpus[] 스레드 · 최대 클럭 · 제조사, DIMM 랭크, 디스크 RPM,
    컨트롤러 속도, PSU · PCIe · NIC 어댑터 펌웨어, 전력 상한, BIOS 설정(`idrac/biosKeys.js` 목록만 — 수집기 · 엣지 · 중앙이 같은 목록), iDRAC 모델 · 라이선스(이름 · 종류 · 만료 —
    주문 식별자 entitlement 는 싣지 않는다), iDRAC 관리 NIC(이름 · MAC · 호스트 이름 · FQDN · IPv4). ⚠ 자산 태그 · UUID · iDRAC 주소는 예전에 '자산 정보는 싣지 않는다' 로 뺐던 값이다 —
    사용자 결정으로 넣었다. 시리얼 · 부품번호(PSU) · SKU 는 여전히 싣지 않는다. 중앙 `remoteInventory.js INV_SHAPE` 에 **같은 키**(짝 — 테스트가 엣지 출력 = 중앙 정제 결과로 대조).
    엣지가 업그레이드되고 인벤토리를 다시 보내야 채워진다(그 전 수집분은 비어 있다 — 비고 '엣지 축약 인벤토리').
    B1: 수집기는 `health.fan` 을 채우지 않는다(팬 목록은 poller 가 붙인다) — 내보내기의 팬 · PSU · 스토리지 상태는 화면(inventoryView)처럼 **부품 원소 판정**(partHealthRollup)으로 다시 만든다.
    부품 배열이 있으면(컬렉션 failed 포함) 원소 판정만 쓴다 — 못 읽음 · 빈 슬롯만이면 빈 칸(반증 F2: 옛 롤업 'OK' 로 돌아가지 않게). 저장 롤업 글자는 배열이 없을 때만. C1: 사양서 '기본 식별' 의 vCenter 고정 줄 삭제(v2.968 카탈로그 값과 중복). C2: 열 너비 = max(머리글 기준, 값 길이 — 한글 2칸 · 상한 60 · 앞 3000행) ·
    합계 칸 줄바꿈 + 행 높이를 필요한 줄 수로(반증 F3). 수집기의 licenses · network 는 늘 빈 배열이라 비었으면 키를 만들지 않는다(반증 R1) · 중앙은 라이선스 12 · 관리 NIC 4 개까지만(R4) · GPU 제조사(R2).
    ⚠ 반증 F4: `GET /admin/idrac/:id/inventory` 는 adminOnly 지만 데모 계정(관리자 판본 아님)도 지나간다 — `maskInventoryForViewer`(routes/admin/idracScan.js)가
    관리 NIC 주소 · 이름 · 시스템 UUID · iDRAC 계정을 가린다(로컬 · 원격 모두 — 원격도 이제 이 값을 갖는다).
    (정정 v2.974: 남겼던 R3 — 시리얼 조회의 UUID 행 — 도 관리자 판본만 보이게 했다. `routes/api/serialLookup.js serialRowsForViewer` 가 화면 · CSV · 개수에서 뺀다 · 응답 `uuidHidden` → 화면 한 줄. 회귀 `server/test/serialUuidAdmin2974.test.js`.)
    회귀 `server/test/hwExportFill2973.test.js`.

- **v3.3.0 물리서버 폴더 하드웨어(iDRAC)**(사용자 요청 '여기 기능에 iDRAC 에서 수집한 데이터 보여줘 cpu/memory/disk/nic/hba/OS 종류/idrac IP · idrac ip 클릭하면 ssh/web 선택해서 접속' ·
  고른 방식: 표 요약 열 + 옆 패널 상세 · iDRAC 에서 OS 이름도 수집 · 포탈 웹 SSH + 내 PC SSH · 전체 검증).
  - **요약 · 상세는 `idrac/hwSummary.js` 하나**(순수): 코어 · 소켓 · 메모리 = `capacityOfInventory` · NIC 포트 중복 = `dedupNics` · 컬렉션 읽음 = `readInvArr`(내보내기 catalog.js 도 이 함수 — 복제 금지).
    못 읽은 컬렉션은 null(0 이 아니다) · 디스크 용량 하나라도 못 읽으면 합은 null(개수는 그대로) · NIC 은 빈 배열도 못 읽음(표식 없는 컬렉션).
  - **FC HBA**(`isFcHba` — 모델 · 이름 글자): Fibre Channel · QLE2xxx · LPe · 'NNG FC'. Ethernet CNA(QLogic 57xxx · QLE8262 · Emulex OneConnect) · 10GbE(QLE3242 · QLE3442) · SAS HBA(HBA330 · HBA355i — 스토리지 컨트롤러)는 아니다(반증 F6).
    FC 어댑터는 NetworkAdapters 에도 나오므로 **NIC 포트 수에서 뺀다**. HBA 목록은 PCIe(카드 하나 = 한 줄 · 이름 우선)와 NetworkAdapters 의 FC 중 **더 많이 본 쪽**(PCIe 는 앞 16개만 읽는다 — F7).
    합성 '(EthernetInterfaces)' 는 실어댑터 포트에 속도가 없을 때의 **속도 폴백**일 뿐 — 포트 수는 실어댑터에서만(실어댑터가 없으면 합성이 곧 포트 · 요약과 상세가 같은 규칙 — F4).
    빈 슬롯(Status.State 'Absent')은 CPU · DIMM · 디스크로 세지 않는다(F5).
  - **OS 이름**: Dell `/redfish/v1/Managers/System.Embedded.1/Attributes` 의 `ServerOS.1.OSName · OSVersion` — **iSM 이 있어야 채워진다**(없으면 빈 값 → 화면 '—' + 이유).
    `$select` 로 두 값만(속성 전체는 수십 KB) · 4xx(401 · 404 제외) · 501(Redfish 규격의 미지원 질의 — F2)이면 한 번만 전체로 · 404 는 다시 묻지 않는다 · Dell 이라고 알 때만(비 Dell BMC 에 요청을 늘리지 않게) · 실패해도 인벤토리 판정 불변.
    HPE 는 System 응답 `Oem.Hpe.HostOS`(추가 요청 없음). 엣지 `compactInv` 와 중앙 `INV_SHAPE.system` 에 **짝**으로 `osName · osVersion`.
  - **엣지가 올린 서버(edge:)** 는 중앙에 인벤토리가 없다 — 엣지 `agent/fleetPush.js` 가 요약(`hw`) · iDRAC 주소(`mgmtHost`)를 싣고 중앙 `central/fleet.js` 가
    `sanitizeHwSummary`(아는 키만 · 문자열 수치 거부 · 글자 상한 · 시각은 수신 시각으로 자름 — F8) · `mgmtHostOf`(호스트 · IPv4 · [IPv6] 세 꼴만 · 선행 '-' 금지 — F9)로 정제하고,
    **검증된 이름(개별 토큰)의 보고만** 받는다(F10 — 주소는 중앙 관리자가 누르는 링크 · SSH 대상). **분류 서명(hashList)에 넣지 않는다**(인벤토리 시각마다 fleet 캐시 무효화 금지).
    부품별 목록은 그 엣지 포탈에서. 구버전 엣지는 요약 없음(화면 '엣지 미전송').
  - **가림**: 관리 주소(addr — 수집 서버 · 엣지가 보낸 주소 포함) · OS 호스트명은 관리자 판본만(`isAdminDetailUser`), 범위 판본은 `stripTag` · iDRAC 관리 NIC IPv4 는 **전체 범위 관리자만** ·
    `GET /tools/bm-folders/hw` 는 목록과 같은 노출 규칙(범위 밖 · 없는 키 404). 비관리자도 하드웨어 요약 수치는 본다(장비 단서가 아니다).
  - **접속**: 웹 = `https://<주소>/` 새 탭(noopener) · SSH = 기존 원격 접속(`VmRemoteButton` — 중계 프록시 · remote.access · 대상 범위는 서버 판정) + `ssh://계정@주소` · 명령 복사.
    ⚠ `VmRemoteButton` 은 **그려지는 순간 도달성 점검(POST /remote/probe)** 을 보낸다 — 표의 행마다 그리지 말고 고른 뒤 한 대만(`startOpen · hideButton · onClose`). 주소 · 계정은 글자 검사(`idracLinks`).
  - 화면 폭: 하드웨어 열을 더하자 1440px 에서 표가 영역보다 97px 넓어 '전력' 이 가로 스크롤 뒤로 숨었다(실측) — 주소를 하드웨어 열로 옮기고 · 'FC 없음' 은 표 칸에서 생략 ·
    ' · ' 에서만 접힘 · 긴 머리글 keep-all 접힘 · 열 최소 96px 로 822/822 에 맞췄다. ⚠ 정정(v3.136): 적어 둔 대로 폴더 경로 3단 · 엣지 받는 길에서 **다시 넘쳤다**(1440 실측 1061/807) —
    열 줄이기를 그만두고 칸을 띄어쓰기에서 접는 구조로 바꿨다(아래 v3.136 항목 · `docs/rules/web.md` '표 칸은 띄어쓰기에서만').
  - 회귀 `server/test/bmHw330.test.js`(14 — 엣지 pushFleetNow 실제 호출 · 가짜 Redfish 서버 · 변이 35/35) · 웹 `hwText.test.js`. 반증 1인(F1~F14 반영 · F15 'Attributes 401 시 세션' 은 실장비 응답 미확인으로 남김).
    남은 것: '주소로 찾기' 는 새로 보이는 수집 서버 · 엣지 주소로는 찾지 못한다(등록부 주소만 — F13).

- **v3.8.0 디스크 배드 섹터 이력**(사용자 요청 2026-11-14 'Idrac 에서 과거에 이 서버에서 하드디스크가 배드 섹터 발생한적 있는지 찾는 기능' → 시안 13장 · 결정 기록은
  `docs/design/idrac-disk-badsector/README.md` §10~§19. 구현 범위 A · 실장비 확인 전 '보수적으로' · 표준 + 반증 1회).
  - **읽기는 법인 안에서**: 중앙이 작업을 엣지(agent) 단위 조각으로 나누고 엣지가 `GET /api/central/disk-bad-job` 으로 **가져간다**(claim). 엣지는 25대씩
    `POST /api/central/disk-bad`(BIG_JSON · gzip) — 중앙은 **그 엣지가 가져간 조각의 보고만** 저장한다(`diskbad/jobs.js acceptPush`). 6시간 자동 점검도 같은 길이다(엣지에 시계가 따로 없다).
    중앙 직결 서버(엣지 없는 법인)는 중앙이 직접 읽는다. 공유 토큰은 아는 · 등록된 엣지 이름만(`edgeNameKnown`/`edgeNameRegistered`).
  - **로그 읽기**(`diskbad/lclog.js`): `$filter` 를 쓰지 않는다(지원 미확인) · `$skip` 쪽 넘김 · 정렬 방향을 첫 쪽으로 가늠하고 **방향을 모르면 cursor 로 멈추지 않는다**
    (거짓 '이어 읽음' 금지) · 지난번 읽은 가장 새 항목(cursor — `diskbad-cursors.json`, 상태 파일)에서 멈춘다 · 지난번이 일부만 읽은 것이면 처음부터 · 쪽 사이 예산 + `withDeadline` 이중 시한.
    본문은 `redfishGetCapped`(8MB 상한). 401 은 `diskbad-auth-stops.json` 으로 주기 점검 정지(자동 재시도 없음) · iDRAC 폴러가 정지한 서버는 로그인하지 않는다 · 403 은 권한 사유(정지 아님).
  - **분류는 중앙**(`diskbad/classify.js` — MessageId 끝 토큰). `ID_TABLE` 의 모든 ID 는 출처 URL · 확인 수준을 갖는다(테스트) · 문서 없는 ID(PDR56 · 삽입 ID)는 넣지 않고 원문만 보관.
    세는 것 = PDR46 · 47 · 63 · 64 · 54 · 59 · 57(사용자 결정) · PDR16 은 따로 · PDR5 는 교체 판정 참고에만(이것만으로 '교체됨' 이라 하지 않는다).
  - **판정 코어 하나**(`diskbad/verdict.js judgeSlot`): 시리얼 이력(`dbr_serial`)으로 기록 시각에 같은 시리얼 = 사용 중 확정 · 다른 시리얼 = 교체됨 확정 ·
    기록 뒤로 빠짐 기록 없음 + `continuous_since` ≤ 마지막 기록 = 사용 중 추정 · 그 밖은 판단 불가. **'끊김 없이 본 구간' 계산은 `db.js nextContinuousSince` 한 곳**.
    판정은 근거 목록 · 틀릴 수 있는 경우와 함께 나간다(화면이 근거를 지어내지 않는다).
  - **정제**(`diskbad/ingest.js`): 아는 필드만 · 상한(서버 2,000 · 기록 5,000 · 디스크 64) · 문자열 수치 → 수 · 미래 시각은 수신 시각 + 5분으로 · 모르는 사유 코드는 'error'. 자격증명 필드는 남지 않는다(테스트).
  - **범위**: 조회 = tools 권한 + `idracScopeOf`(귀속 vCenter) · 서버 단건 범위 밖 404 · 점검 '전체' = `isFullReadWriteScope` · 법인 · 서버 = `inUserWriteScope`(조회 밖 404 → 쓰기 밖 403) ·
    설정 = admin + **조회 · 쓰기 모두** 전체 범위(`fullReadWriteScopeOnlyWith`) · 응답 캐시 키 = 허용 vCenter 집합 + 법인 필터 + DB 세대(캐시를 DB 읽기보다 먼저 본다).
    작업 조각의 보기 · 조작은 **조각이 맡은 서버 집합**으로(`unitAccess` 하나 — 엣지 이름으로 보면 중앙 직결 조각 '' 을 모든 법인이 함께 쓴다) · 서버는 (엣지, id)로 찾는다.
  - **메일**(kind `disk-bad`): 법인별 한 통 · 서버의 첫 점검(기준선) 기록은 보내지 않음(`baseline`) · 데모 모드 안 보냄. 자동 점검은 **기본 꺼짐**(업그레이드만으로 전 법인 BMC 에 전량 읽기가 나가지 않게).
  - **반증 1회(18건 — 높음 1 · 중간 11 · 낮음 6) 반영** — 되돌리면 회귀(`server/test/diskBadReview380.test.js` · 주요 9곳 변이 9/9):
    ① **이어 읽기 커서는 저장됐다는 답을 받은 서버만 앞으로**(`scan.js scanServers` — `onChunk` 가 false · 던짐이면 그 묶음 커서 그대로 · 다음 묶음은 계속).
    보고가 버려졌는데 커서만 가면 그 구간 기록이 영영 안 읽히고 중앙은 '끊김 없이 봄' 으로 남긴다(거짓 '기록 없음'). 닫힌 · 모르는 작업(중앙 재시작)의 보고는
    `stored:false` + `stop:true` · 엣지 포탈에서는 점검 · 작업 조작 · 설정 409(커서 파일을 중앙 작업과 함께 쓴다).
    ② 엣지 진행 보고 2분(`edge.js HEARTBEAT_MS`) < 무응답 45분 — 묶음이 25대마다라 첫 전량 점검이 '응답 없음' 으로 버려지지 않게(산수 테스트).
    ③ 인증 이름(AGENT_NAME) → 수집 서버 등록부 id(`diskbad/agentKey.js` — id 먼저 · 이름이 하나만 맞을 때) — 다르면 그 엣지가 영영 '시작 못 함'.
    ④ 판정: 교체됨 · 확정은 기록 시각에 **그 시리얼을 실제로 보고 있었을 때만**(처음 ~ 마지막 관찰 사이 — 새 디스크 첫 관찰 전 기록은 판단 불가) ·
    기록 뒤 다른 시리얼을 봤으면 교체됨 · 추정 · 사용 중 확정은 '마지막으로 본 때까지'(그 뒤 빠짐 기록이면 판단 불가) · 지금 시리얼을 못 읽으면 '바뀌었다' 고 하지 않는다.
    ⑤ 로그 읽기: `$skip` 을 무시하는 장비(다른 쪽인데 첫 행이 같다)는 `stopped:'skip'` 일부만 읽음 · 지난번 자리는 **같은 항목(Id · 시각)** 일 때만 찾음(시계가 거꾸로 간 새 항목을 건너뛰지 않는다).
    ⑥ 적재: 기록 상한(5,000)에 잘리면 가장 새 것을 남기고 그 아래는 본 구간이 아니다(complete 0 · `read_stop='capped'`) · 중복 거르기 키는 **장비가 준 원래 시각**
    (자른 시각을 키에 넣으면 시계가 빠른 iDRAC 가 매번 새 행 · 메일) · 새 기록 = 기준선이 아니고 **지난 점검의 가장 새 항목보다 새 것**(채워 넣기는 메일 아님) ·
    서버 단위 트랜잭션 + 시간 양보 · 서버당 기록 2만 건 상한 · `loadAll` 세대 캐시. 메일 법인 표는 한 번에 한 번 만든다. 자동 점검 마지막 시각은 DB(meta) — 기동 뒤 5분은 판정 안 함.
    남긴 것(기존 신뢰 모델 상속 — 반증 #18): 공유 토큰은 등록된 다른 엣지 이름으로 조각을 가져갈 수 있다(edge-log-result 와 같은 수준 · 막으려면 `CENTRAL_REQUIRE_AGENT_TOKEN=true`) ·
    엣지가 보낸 원격 서버의 vcenterId 를 소유 확인 없이 귀속에 쓰므로(`collector/remoteInventory.js`) 엣지가 자기 서버를 다른 법인으로 귀속시키면 '새 기록' 메일이 그 법인 담당자에게 간다.
  - **v3.8.2 — 첫 실사용에서 드러난 것**(2026-11-14 사용자 '배드 섹터 발생한 디스크를 사용하고 있는데 검출이 안 돼 · 서버의 처음부터 지금까지의 모든 로그를 불러와서 분석하고 있어?'):
    ⚠⚠ **iDRAC 가 Redfish `LogServices/Lclog/Entries` 로 주는 것은 활성 로그뿐이다.** 사용자 화면 — 서버 한 대 3,853건이 전부 하루치 · 읽은 42대 모두
    이번 달부터. Dell 사용자 안내서(검색 요약 — `www.dell.com` 이 세션에서 막혀 원문 미확인)는 Lifecycle 로그가 800KB 에 닿으면 압축 · 보관되고 그 뒤로는
    활성 항목만 조회되며(보관분은 '전체 내보내기' 로만), iDRAC9 6.00 부터 로그인 기록이 로그를 넘치게 할 수 있어 묶기 설정(기본 꺼짐 · USR0036)을 뒀다고 한다.
    포탈은 iDRAC 를 60초마다 Basic 인증으로 조회한다(`config.idrac.pollIntervalMs`) — 그 로그인 기록이 활성 로그를 채웠을 가능성이 크다(구성은 이 판의 읽기 진단으로 확인한다 · 추정).
    → **이 기능은 '과거에 난 배드 섹터' 를 아직 못 찾는다**(활성 로그가 며칠치면 그 이전은 없다). 3.8.2 는 이것을 고치지 않고 **밝힌다**:
    ① 읽기 진단(`dbr_server.read_diag` — 처음부터 읽은 점검의 건수 · 쪽 수 · 걸린 시간 · 상위 기록 ID · 로그인 계열 비율. 이어 읽기는 덮지 않는다 · 판정에 쓰지 않는다)
    ② 전 법인 요약 경고(`summary.js` `shortLog` — 로그가 30일 미만만 남은 서버 수 · 가운데값 · `loginHeavy`) · 서버 탭 '로그 남은 기간' 열 · 판정 띠 문구('활성 로그 · 보관 로그를 읽지 않는다')
    ③ **장비 진단**(`diskbad/probe.js` — 서버 한 대를 직접 점검할 때만 · 전부 GET · 단계별 격리): 펌웨어 판 · 첫 쪽(쪽 크기 · 건수 · 다음 쪽 링크 · 순서 · 기록 ID 꼴) ·
    `$filter=MessageId eq` 가 **맞는 답**을 주는가(Dell 공식 스크립트의 꼴 — 0건 · 틀린 답은 지원으로 치지 않는다) · `DellLCService` 의 내보내기 동작 이름과 받는 ShareType(부르지 않는다) ·
    로그인 묶기 속성(이름을 꼴로 찾는다 — 속성 전체는 엣지 밖으로 내보내지 않는다) · 디스크 한 개의 누적 값 · SMART 링크. 중앙은 다시 자르고(`cleanProbe`) 관리자 판본에만 보인다.
    다음 수정(보관 로그 내보내기 · 걸러 읽기 · 디스크 누적 값 · 포탈 조회를 세션 토큰으로)은 **이 진단의 답을 보고** 정한다 — 추측으로 만들지 않는다.
    같이 고친 읽기 결함(`lclog.js` · 회귀 `server/test/diskBadField382.test.js` 변이 9/9): 건수(`Members@odata.count`)는 **첫 쪽보다 클 때만** 전체 건수(다음 쪽 링크가 있는데
    첫 쪽 길이 이하이면 '이 쪽의 건수' — 빈 쪽까지 읽는다) · 건수 안쪽의 빈 쪽은 끝이 아니라 `short` · 첫 쪽이 비면 `empty`(빈 로그를 '기록 없음' 으로 말하지 않는다) ·
    가장 새 항목 = 시각이 가장 큰 것 · 표준 경로 404 면 옛 경로(`Logs/Lclog` — 12G/13G) 한 번.
    정정 기록: 이 점검 중 '장비가 건수를 50 으로 줘 첫 쪽만 읽었다' 고 먼저 추정했는데 사용자 화면(3,853건)으로 반증됐다 — 그 경우의 방어는 남겼지만 이번 미검출의 원인은 아니다.
    **iDRAC 가 지금 알리는 디스크 상태**(사용자 'OS 는 빼고 iDRAC 정보만 가지고 판단하는 로직에 집중'): `verdict.js driveAlert` — 인벤토리의 Health · State · 고장 예측을
    **파트 장애 코어**(`partfault/classify.js redfishPartState`)로 판정해 주의 · 이상인 디스크를 `alerting` 으로 싣는다(낱말도 `PART_STATE_LABEL`). Lifecycle 로그의 과거 기록과
    **별개의 근거**다 — 활성 로그가 며칠치뿐이어도 보인다 · '배드 섹터가 났다' 고 하지 않는다(화면 문구) · 못 읽은 값 · 빈 슬롯 · 모르는 값은 경고가 아니다 ·
    디스크 목록을 못 읽은 서버는 0 이 아니라 따로 센다(`drivesUnknownServers`). 엣지가 보내는 디스크에 `state` 를 더했다(정제 화이트리스트에도).
    **반증 1회(3.8.2 변경분 — 중간 6 · 낮음 6 · 참고 1) 반영**(변이 14곳: 12 잡힘 · 1 시한으로 잡힘 · 1 동치):
    ① 활성 로그 길이는 `summary.js logSpanOf` 하나 — 로그 전체를 읽은 마지막 점검의 범위(없으면 첫 정상 점검 때의 범위). `coveredFrom`(지금까지 본 가장 오래된 시각)으로 재면
    한번 내려간 값이 되돌아가지 않아 **30일 뒤 경고가 스스로 꺼진다**. 화면의 '구간' 과 월별 '그 달을 본 서버 비율' 은 `continuousSince`(끊김 없이 본 구간) · 기준 일수는 서버 값 하나(30일).
    ② 읽기 진단은 **지난 자리를 찾아 멈춘 점검만** 덮지 않는다(`!foundCursor` — 못 찾고 끝까지 읽은 점검은 전체 읽기다).
    ③ 걸러 받기 판단은 셋을 함께: 온 행이 전부 맞는가 · 건수가 줄었는가 · **없는 ID 로 물으면 0건인가**(음성 대조 — 식을 무시하는 장비가 '지원' 으로 보이지 않게) · 시험 ID 는 첫 쪽에서 가장 드문 것 · PDR54 는 맞는 행만 센다.
    ④ 장비가 준 경로는 정해진 꼴만(`lclog.js safeMgrPath` · `probe.js safePath` — `..` · `//` · 쿼리 · 길이) · 끝 슬래시를 정규식으로 떼지 않는다(O(n²) — 8만 자에 2초 재현) · SMART 링크는 그 디스크 아래만 · 값은 수 · 불리언만.
    ⑤ 장비 진단은 401 을 만나면 남은 단계를 묻지 않는다(단계마다 다시 로그인 — 계정 잠금) · 실패는 상태 코드만(문구 없음).
    ⑥ 읽기: 건수는 **멈추는 근거가 아니다**(읽는 동안 로그가 늘면 끝이 밀린다 — 다음 쪽 링크가 없고 건수가 찼을 때만 더 묻지 않는다) · 끝 다음 쪽의 오류(400 · 500)는 끝(Dell 스크립트와 같게),
    더 있다고 한 쪽의 오류는 `short`(읽은 것을 버리지 않는다 · 401 · 403 은 던진다) · 받은 쪽이 전부 앞 쪽의 줄이면 끝(끝을 쫓아 무한히 묻지 않는다) · `$skip` 무시는 첫 쪽과 절반 이상 겹침으로 ·
    못 읽은 건수는 0 이 아니다(`numOrNull` · 첫 쪽보다 작으면 버림 · 상한) · 방향은 이웃한 항목끼리(시계가 뒤로 간 새 항목 몇 건에 오판하지 않게).
    ⑦ 답한 단계가 없는 장비 진단은 지난 정상 진단을 덮지 않는다(`db.js probeAnswered`) · `cleanProbe` 는 **의도한 예외**(모양을 정하지 않은 절단 — 판정 · 집계에 쓰지 않는다) · 상한은 UTF-8 바이트.
    남긴 것: Id 없는 항목이 지난 자리와 같은 초에 있으면 그 초의 항목을 건너뛸 수 있다(iDRAC 항목은 Id 가 있다 — 가짜 입력으로만 재현) · 읽기 · 진단이 Basic 요청마다 로그인 기록을 남긴다면
    전량 읽기 한 번이 활성 로그의 몇 % 를 밀어낸다(추정 — 걸러 읽기 · 세션 토큰은 장비 진단의 답을 보고).
  - **v3.8.3 — 3.8.2 실사용 화면에서 드러난 것**(서버 한 대: 1,894건 · 37일 · USR0030 884 · LOG007 883 · SWC0403 126 · LOG203 1 · 장비 진단 상자 없음):
    ① **시작하지 못한 점검은 그렇다고 답한다** — 그 노드가 다른 점검 중이면 조각이 'busy' 로 건너뛰어지는데 화면은 '점검을 보냈습니다' 였다(서버 한 대 점검 = 장비 진단을 받는 유일한 길).
    조각이 전부 바쁜 노드면 작업을 만들지 않고 409 `{ ok:false, busy:true, reason }`(`routes/api/diskBad.js busyBody` · `jobs.js isAgentBusy`). ⚠ `api.js postJson` 은 **409 를 던지지 않는다** —
    화면은 답의 `ok` 를 본다(`diskBadText.js scanSent` — 엣지 포탈 409 · 같은 id 409 도 예전에는 '보냈습니다' 였다). 장비 진단이 없으면 관리자에게 받는 방법을 안내한다(`canProbe`).
    ② 로그인 비율은 **반복 표시(LOG007)를 로그인 계열 건수까지만** 로그인 쪽으로 센다(`classify.js loginShareOf` — 위 구성은 47% 가 아니라 93%. 넘치는 LOG007 은 세지 않는다).
    ③ 읽기 진단에 **가장 오래된 항목의 기록 ID**(`oldestCode`)를 싣는다 — 활성 로그의 맨 끝이 LOG203 한 건이었다(로그를 보관으로 넘긴 표시로 **보인다** — 문서 대조 전. 장비 진단이 그 문장을 받아 온다).
    ④ 장비 진단: 로그인이 온 경로(`loginVia` — 문장 끝의 낱말만 · 계정 · 주소 없음) · 가장 오래된 항목 한 건(`lclogOldest` — 건수를 믿을 수 있을 때 요청 1번 · 문장은 LOG 계열일 때만).
    회귀 `server/test/diskBadField383.test.js` · 웹 `diskBadText.test.js`. 이 서버의 활성 로그는 37일치였다(다른 서버는 하루치) — 서버마다 다르다.
  - **v3.10.1 — 과거 기록 읽기 1단계**(2026-11-14 사용자 '시안 보여줘' → '구현해' · '모두 권고 값으로 진행' — 범위 1단계 · 장비에 요청형 동작 없음 · 세션 재사용은 따로 · 표준 + 반증 1회. 설계 README §22):
    ① **디스크 값**(`diskbad/diskvals.js`) — 재할당 · 보류 · 복구 불가 누적 값. 텔레메트리 보고서 `StorageDiskSMARTData` GET 한 번(Datacenter 라이선스 · 보고서 켜짐 — Dell 백서 요약 기준)과,
    인벤토리가 **같은 응답에서 받아 둔** DriveMetrics 링크(`idrac/redfish.js` 디스크의 `metricsPath` — 추가 HTTP 0회)가 있는 디스크만. 메트릭 이름은 **정해 둔 것만**(`METRIC_FIELD` — 비슷한 이름을 넓게 잡지 않는다)
    이고 장비가 준 이름은 `seen` 으로 싣는다. 링크는 꼴 검사(`metricsPathOf` — `/redfish/v1/…/Metrics` · 그 디스크 Id 포함 · `..` · `//` 없음)를 통과해야 묻는다.
    ② **SEL**(`diskbad/sel.js`) — 디스크 항목만(센서 종류 Drive/Disk 또는 drive/disk + bay/backplane/slot 문장). 위치는 'Drive N … bay B' 를 읽고 **같은 자리라는 것은 추정**이라 근거 문장에 밝힌다.
    판정에는 **빠짐(removed)만** PDR5 와 같은 교체 판정 근거로 넣는다(장착 항목이 전원을 켤 때마다 쌓이는지 확인하지 못했다 — 넣으면 판정을 흔든다). 세지 않는다.
    ③ 판정(`verdict.js buildDiskVals · traceOf`): 로그 기록 있음 · 복구 불가 흔적 · **흔적 있음 · 날짜 모름** · 흔적 없음(읽은 값이 모두 0) · **값 모름**(0 이 아니다). 서버 상태(status)는 바꾸지 않고
    화면 띠가 흔적을 말한다(`diskBadText.js serverBand`). 저장(`db.js mergeVals · mergeSel`): 이번에 못 읽으면 **지난 값을 지우지 않고** 상태 · 시도 시각만 바꾼다 · 값이 늘어난 것을 본 때(`changedAt`)만 날짜가 있다 ·
    SEL 디스크 항목은 합집합(가장 새 200건) — iDRAC 가 SEL 을 지워도 남는다. 옛 판 엣지(필드 없음)는 '아직 읽지 않음'(never)으로 따로 센다.
    ④ 점검(`scan.js readPast`): 로그 읽기와 **따로** 시한(90초 + 90초 — 합이 서버 시한보다 짧다 · 테스트 고정) · 실패를 격리 · 401 은 인증 정지(다시 로그인하지 않는다) · 로그 읽기가 403 · 오류여도 읽는다(시한 · 연결 실패면 묻지 않는다).
    엣지 정제(`ingest.js cleanVals · cleanSel`) — 아는 필드 · 상태 화이트리스트 · 위치 키는 번호와 맞을 때만 · 디스크 64 · 항목 100 상한. 회귀 `server/test/diskBadPast3101.test.js` · 웹 `diskBadText.test.js`.
    ⑤ **반증 1회에서 고친 것**(16건 — 모두 재현 확인): **Dell Drive Id 는 자리 이름이다**(F1 — 같은 자리에 새 디스크가 들어오면 옛 디스크의 값 · 이력이 붙어
    새 디스크가 '복구 불가 흔적' 이 됐다) → 값에 그 점검의 **시리얼**을 함께 적고(`db.js mergeVals serialOf`), 시리얼이 다르면 이력을 잇지 않으며 판정에 쓰지 않는다(`verdict.js valsFor`).
    지난 값(readAt < 마지막 시도)은 `stale` — 누적 값의 흔적은 그대로 참이라 쓰되 화면이 날짜를 밝히고, 시리얼을 모르는 지난 값은 쓰지 않는다 ·
    JSON 을 **글자 수로 자르지 않는다**(F2 — 잘린 JSON 은 못 읽어 보관분이 통째로 사라졌다. `fitJson` 이 오래된 항목부터 빼고, 그래도 넘으면 지난 값을 둔다 · 제어 문자는 정제에서 빈칸) ·
    SEL 중복 키는 **장비가 준 원래 시각**(F3 — LC 반증 #10 과 같은 함정. 시계가 빠른 장비의 빠짐은 판정에 쓰지 않는다) · 로그를 못 읽은 서버의 디스크 값도 전 법인 집계에(F4) ·
    로그 읽기가 403 · 404 일 때만 덧붙여 읽고 429 · 5xx · 시한이면 더 묻지 않는다(F5) · 인증 거부 뒤 장비 진단으로 다시 로그인하지 않는다(F6) · 시한은 'timeout'(F7) ·
    DriveMetrics 링크는 `…/Drives/<그 디스크 Id>/Metrics` 꼴만 · '%' 금지(F8 — '%2e%2e' 가 정규화 뒤 다른 자원) · 보고서에 빠진 디스크의 지난 값 유지(F9) ·
    '값을 읽음' 은 재할당 · 보류 · 복구 불가 가운데 하나라도(F10 — 가동 시간만은 아니다) · DriveMetrics 복구 불가는 부분 합 금지(F11) · 지난 값 표시는 서버가 정한다(F12) ·
    흔적 표는 전부 정렬한 뒤 상한(F13) · 값을 하나도 못 읽으면 흔적 수 null(F14) · 장비가 준 값 이름은 관리자 판본만(F15) · 서버 한 대 최악 = 로그 + 90초 + 90초(+ 수동 120초) ≤ 15분(F16 — 테스트 고정).
  - **v3.30.5 — 개선 · 버그 수정 반복 1회차**(2026-11-15 사용자 '지금 세션에서 개발한 것들에서 계속 개선 및 버그 수정 진행해, 최소 5번 · 최대 10번' — 회차마다 반증 1인 · 회차마다 릴리스):
    반증 19건(결함 15 · 개선 4) 가운데 사용자 결정이 필요한 1건(아래)을 빼고 반영. 위치를 못 읽은 기록은 **건수로만**(`counts.unplaced` — 자리 단위 '판단 불가' 에 섞였다 · R1) ·
    판정 기준 시각은 **배드 섹터 기록**(고장 예측 PDR16 은 그것뿐일 때만 — 교체 뒤 새 디스크의 PDR16 이 옛 기록을 '사용 중' 으로 뒤집었다 · R2) ·
    **앞에서부터 읽다 멈춘 점검**(방향 모름 · 오래된 것 먼저인데 건수 모름)은 끊김 없이 본 구간 · 본 가장 새 항목 · 첫 기준선을 주장하지 않는다(`db.js forwardPartial` · R3) ·
    시한으로 닫은 조각도 `finishUnit`(새 기록 메일 · R4) · 엣지의 마지막 묶음은 저장 실패여도 닫고 실패 묶음 수를 'failed' 로(R5) · 띠의 구간 끝은 마지막으로 읽은 때 + 마지막 점검 실패를 밝힘(R6) ·
    출처 표의 본 기간은 끊김 없이 본 구간 ~ 마지막으로 읽은 때(R7) · '교체됨' 자리의 새 디스크 흔적은 흔적으로(R8) · 기록 시각에 다른 시리얼을 보고 있었으면 지금 시리얼로 확정하지 않음(R9) ·
    로그 못 읽은 서버의 이상 디스크도 전 법인에(R10) · 못 읽은 법인 · 서버의 수치는 '—'(R11) · DB 를 못 열면 자동 점검을 내지 않음(R12 — 반증 #13 재발) · 다시 보내기는 작업 시각을 바꾸지 않음(조각별 `queuedAt` · R13) ·
    중단 · 다시 보내기 응답도 범위를 거침(R14) · 잘린 표에 '전부 보기' · 300대 상한 알림(R15) · **엣지가 다시 작업을 가지러 오면 그 엣지의 '읽는 중' 조각을 닫음**(엣지는 쉴 때만 묻는다 — 재시작 뒤 45분 busy 로 법인 점검이 409 되던 것 · I1) ·
    '다른 점검 진행 중' 조각에도 다시 보내기(I2) · 마지막 점검 실패로 지난 결과로 집계 중인 서버 수(I3). 화면의 중단 · 다시 보내기가 409 본문을 작업으로 바꿔 넣던 것도 고침.
    ⚠ 사용자 결정 대기: 이 기능의 '법인' 은 vCenter(서비스) 하나다(`corpTable` · 법인 점검 · 담당자 메일 키) — 2026-11-13 규칙(법인 1 : 서비스 N)이면 한 법인이 표 · 메일에서 서비스 수만큼 나뉜다.
    회귀 `server/test/diskBadLoop3305.test.js` · 웹 `diskBadText.test.js`.
  - **v3.31.2 — 개선 · 버그 수정 반복 2회차**(반증 1인 — 결함 7 · 개선 6, 모두 반영):
    데모 기록 · SEL 시각을 고정 기준(`mock.js MOCK_ANCHOR`)으로 — 점검 시각에서 거꾸로 세어 중복 거르기 열쇠가 점검마다 갈려 **점검할 때마다 기록이 두 배 · 가짜 새 기록**(R2-1) ·
    새 기록 메일이 메일 종류의 참조(cc)를 뺐다(R2-2 — 받는 사람을 명시하면 공용 경로가 cc 를 비운다) · **그 서버를 맡은 노드가 바뀌면 이력이 끊겼다**(R2-3 — (노드, id) 행이 새로 생김.
    이 노드에 정상으로 읽은 행이 없고 같은 id · 같은 서비스 태그의 **정상으로 읽은** 행이 다른 노드에 정확히 하나면 세 표를 이 노드로 옮긴다 — 태그가 다르면 옮기지 않는다.
    ⚠ 3회차 D1(반증 — 재현): 처음 판은 실패 보고 한 줄로도 남의 이력을 가져갔고, 두 노드가 함께 가진 동안 점검마다 이력이 오갔다 — 이제 **정상 보고(s.ok)** 이고
    호출자가 허락할 때만(`ingestServers({ canMoveFrom })` — `jobs.acceptPush` 는 **중앙 직결 → 엣지** 이고 중앙 등록부에 그 서버가 더는 없을 때만 · 엣지끼리는 옮기지 않음)) ·
    건수를 알면 **건수로** 끝을 판정(R2-4 — 마지막 쪽에도 다음 쪽 링크를 다는 장비가 범위 밖 오류를 주면 'short' 로 남아 매번 전량을 읽었다) · 429 · 5xx 로 멈춘 것은 `stopped:'error'` ·
    **2000년 전 시각은 못 읽은 시각**(R2-5 — `classify.js MIN_VALID_TIME` 하나를 엣지 파싱 · 중앙 정제가 같이 쓴다. 시각 못 읽은 저장 계열 기록 수 `undatedStorage` 를 읽기 진단에 싣고 화면에 밝힌다) ·
    엣지 묶음은 503 이면 다시 보내지 않고 저장 못 한 수는 서버 id 로(R2-6) · 가져오기는 다시 묻지 않고 **보고가 한 번도 없는 조각은 다시 내준다**(R2-7 — 응답만 늦은 재시도가 조각을 닫았다 · `reported`) ·
    마지막 메일 결과를 점검 탭에(I-1) · 메일 시각 KST + UTC(I-2) · DB 읽기 16행마다 양보(I-3) · SEL 'Failure predicted' 를 고장 예측으로(I-4) · 오래된 것 먼저인 장비에서 진단의 '가장 오래된 항목' 을 말하지 않음(I-5) ·
    413 이면 묶음을 반으로 나눠 다시 보냄(I-6). 회귀 `server/test/diskBadLoopR2.test.js` · `diskBadField382` #6 기대값('short' → 'error') · 웹 `diskBadText.test.js`.
    실장비에서 같은 중복이 날 수 있는 조건(추정 — 장비 확인 전): 서머타임 · 시간대 변경 뒤 지난 항목의 `Created` 를 다른 오프셋으로 다시 보여 주는 펌웨어 · 오프셋 없는 `Created` 를 읽는 노드의 시간대가 바뀐 경우.
  - **v3.31.3 — 개선 · 버그 수정 반복 3회차**(반증 1인 — 결함 9 · 개선 4 중 결함 9 · 개선 2 반영, 개선 2건은 참고):
    D1 노드 이동 조건(2회차 R2-3 의 결함 — 위 v3.31.2 항목에 함께 적음) · 법인을 바꾸면 직전 수치를 비우고, 데이터가 있을 때 다시 읽기 실패는 띠 + '다시 읽기'(D2 · D8 — web.md 두 규칙) ·
    법인 담당자 저장은 '담당자 저장' 만 글상자를 보내고(체크박스가 편집 중인 글까지 저장했다), 서버가 남긴 값으로 글상자를 다시 채우며 못 읽은 줄 · 버린 주소 · 모르는 법인 키를 알린다
    (`routes/api/diskBad.js corpToReport` · `diskBadText.js corpSaveText` — 'vc=홍길동 <메일>' · ':' 줄 · 법인 이름 키가 소리 없이 빠졌다 · D3) ·
    이상 디스크 상한은 정렬 뒤(이상 먼저 · `alertingTotal` · D4) · **근거 날짜와 월은 포탈 시각**(util/dayKey.js — UTC 라 KST 11-01 03:00 기록이 10-31 · 10월이 됐다 · D5) ·
    엣지 포탈은 '결과는 중앙에서' 띠 + 점검 · 설정 숨김(D6) · 읽은 서버가 0대면 KPI 는 '—'(D7) · 서버 창 응답은 판정에 쓰는 분류 전부 + 그 밖 가장 새 300건(`trimRecordsForView` —
    기록 2만 건 서버가 6.8MB · 143ms 였다) · '점검 중' 은 **이 서버를 읽는** 조각이 있을 때만(`nodeBusy` 따로 — 같은 노드의 다른 작업에도 10초 폴링이 돌았다 · D9) ·
    법인 점검 버튼은 쓰기 범위 밖이면 잠금(`corps[].writable`) · 설정 칸은 `settingsEditable`(I1) · 디스크 목록 200곳 상한 알림(I2).
    화면 확인: 표는 법인 **이름**을 보이는데 담당자 키는 id 라 이름을 적으면 메일이 가지 않았다 — 이름이 법인 하나와 정확히 맞으면 id 로 바꿔 저장하고 알린다(`mapCorpKeys` · 둘 이상과 맞으면 추측하지 않는다).
    참고로 남긴 것: 전 법인 응답의 `inUse` 가 `slots` 일부를 한 번 더 싣는다(현실 분포 0.18MB) · 같은 AGENT_NAME 의 엣지 두 개는 서로의 조각을 닫을 수 있다(공유 토큰과 같은 신뢰 수준 — 문서만).
    4회차 반증이 찾은 이 회차의 회귀 3건은 내기 전에 고쳤다: D3 가 바꾼 저장 호출을 옛 정규식이 막았다(`settingsUnreadSweep112` C 를 새 꼴로 — 판정 뒤에만 칸을 바꾸는 뜻은 그대로) ·
    엣지 띠가 `edge.at` 을 읽었다(값은 `diskBadEdgeStatus().last` 아래 — 늘 '—' · `diskBadText.js edgeLastText`) · **월별 추이의 창도 포탈 시각의 달**(키만 KST 이고 창이 UTC 달이라 매달 KST 1일 00~09시에 이번 달 기록이 추이에서 빠졌다 — `portalParts` · `portalMs`).
    회귀 `server/test/diskBadLoopR3.test.js` · 웹 `diskBadText.test.js`.
  - **v3.32.1 — 개선 · 버그 수정 반복 4회차**(반증 1인 — 결함 8(그 가운데 3회차 회귀 F1 · F2 · F3 은 3회차에서 고침) · 개선 7 · 변이 6 — 모두 반영):
    노드가 바뀐 서버는 이 노드에 이미 정상 행이 있어도 옮길 수 있게 되면 **합친다**(F4 — 중앙 등록부에서 지우기 전에 엣지가 한 번 읽으면 옛 기록 · 시리얼이 영영 화면 밖에 남았다 ·
    겹친 기록은 같은 항목 · 시리얼 처음/마지막 본 때는 MIN/MAX · 처음 본 때 · 본 가장 오래된 때만 당기고 끊김 없이 본 구간은 이 노드 것 · 옛 행 삭제) · 옮기기 판정은 `jobs.js makeCanMoveFrom` 하나(M1 · M2) ·
    중단한 조각은 보고가 없어도 다시 내주지 않음(I1) · 저장 못 한 수는 서버 단위(`storedIds` — scan.js `onChunk` 가 `{stored:false, storedIds}` 를 받는다 · I5) ·
    서버 창 기록은 **분류마다** 가장 새 것(`CLASS_RECORDS_VIEW_MAX` · 드문 분류가 흔한 분류에 밀리지 않음 · I2 · M3) · '점검 중' · 응답 다듬기는 순수 함수(`serverRunState` · `shapeServerView` — 라우트 글자만 보던 시험이 변이 M5 · M6 을 놓쳤다) ·
    담당자 저장 보고는 정규화와 같은 판정(`settings.js corpEmailsOf` — 형식 · 중복 · 주소 상한 · 법인 상한을 따로, 상한 값은 응답에 · F8) · 배열 원소도 쉼표로 나눔(이름 키 합치기의 'a,b') ·
    엣지 포탈: 설정 칸 잠금(`settingsEditable` 에 `!isEdge()`) · 점검 탭은 안내만 · 서버 창은 점검 버튼 대신 '결과는 중앙에서'(`node` · `serverBandFor` · F6) ·
    설정 저장 결과는 설정 칸 안에(F7) · 서버 탭 배지는 서버 창 띠와 같은 기준(흔적 주황 · 복구 불가 흔적 빨강 — `traceUnrec` · `serverRowBadge` · F9) · 읽은 서버 0대면 요약 카드도 '—'(F10) ·
    분류에 없는 기록만 있는 서버도 '분류에 없는 기록도 보기' 가 보임(F5) · 법인 범위 읽기 실패면 '다시 읽기' · '전체로'(I3) · 서버를 바꾸면 앞 서버 오류를 지움(I4).
    5회차 반증이 찾은 이 회차(F4)의 결함은 내기 전에 고쳤다: **합칠 때 옛 행의 SEL 보관 항목 · 디스크 값 이력(처음 본 때 · 늘어난 때 · 늘기 전 값)도 합친다**(`db.js mergeKeptSel` ·
    `mergeKeptVals` — 옛 행을 지우며 함께 사라졌다 · 시리얼이 다르면 잇지 않음 · R5-1) · **중앙 등록부를 못 읽으면 옮기지 않는다**(`registryLoadError` — 빈 목록이라 중앙이 아직 맡은 서버의
    '' 행까지 합쳐 지웠다 · R5-2) · 옮길 수 있는 후보만 골라 하나일 때(I-a).
    6회차 반증 R6-1: 합치기의 디스크 값은 **양쪽 시리얼이 모두 있고 같을 때만** 같은 디스크로 보고, 이 노드가 값을 **못 읽은** 디스크(권한 · 보고서 없음 · 보고서에 빠짐)는
    지금 인벤토리에 같은 Id · 같은 시리얼이 있으면 옛 값 · 이력을 남긴다(평소 적재 F9 와 같다 — `mine.drives` 로만 만들어 지금도 꽂힌 디스크의 복구 불가 이력을 지웠다).
    7회차 반증 R7-1: 같은 디스크는 **누적 값을 가진 쪽 가운데 더 늦게 읽은 쪽**을 기준으로 합친다(이 노드가 가동 시간만 읽은 디스크의 누적 값이 사라졌고, 옛 노드가 더 늦게 본 큰 값이
    사라져 '값 = 늘기 전 값' 모순이 났다) — 처음 읽은 때 MIN · 가동 시간은 이 노드 것 · 늘어남은 기준 쪽 것이 없을 때만 다른 쪽. 이 노드가 값을 못 읽었고 옛 값을 남기면 `at` · `reportAt` 도 옛 것.
    회귀 `server/test/diskBadLoopR4.test.js`(변이 20개 — 반증 6 + 새 수정 5 + 5회차 반증 6 + 6회차 반증 3 — 모두 잡음 · R7-1 순수 시험 · acceptPush 를 등록부 세 상태로 실제 호출) · 웹 `diskBadText.test.js`.
  - **v3.32.2 — 개선 · 버그 수정 반복 5회차**(반증 1인 — 결함 5 · 개선 3 · 변이 13 중 9 생존. 4회차의 결함 R5-1 · R5-2 · I-a 는 4회차에서 고침 — 나머지 모두 반영):
    엣지 서버 창은 '다시 점검을 눌러' 장비 진단 안내를 보이지 않음(R5-3) · 읽은 서버 0대면 디스크 목록 탭도 '—'(R5-4) · 설정 저장 문구 상태는 부모가 든다(점검 칸 key 가 바뀌어도 남음 · R5-5) ·
    저장 실패 답에 저장된 서버(`storedIds`)를 실어 엣지도 서버 단위로 셈(I-b) · 보고한 조각을 중단한 뒤 엣지가 재시작하면 '중단됨'(I-c) · 셈은 `jobs.js noteUnsaved` 하나(N3).
    웹 JSX 는 화면 렌더 시험 도구가 없어 엣지 조기 반환 · 점검 버튼 · 문구 자리를 소스 계약으로 고정(N11 ~ N13). 회귀 `server/test/diskBadLoopR5.test.js`(변이 4개 확인).
  - **v3.32.3 — 개선 · 버그 수정 반복 6회차**(반증 1인 — 결함 2 · 개선 1 · 변이 9 중 2 생존. 4회차 코드의 결함 R6-1 과 빠진 시험 P3 · P4 는 4회차에서 고침 — 나머지 반영):
    설정 파일 읽기 오류 동안은 체크박스도 잠금(잠긴 저장 문구가 부모 상태라 풀린 뒤에도 남았다 · R6-2) · 413 으로 나눈 뒤 뒤쪽 반이 실패하면 저장된 앞쪽 반을 오류의 `storedIds` 에 싣는다
    (`edge.js postSplitWith` — 엣지가 앞쪽 반까지 '저장 못 함' 으로 셌다 · 커서는 그대로 보내지 않음 · R6-3). 회귀 `server/test/diskBadLoopR5.test.js` R6-2 · R6-3.
  - 남은 것(설계 §16 · §18 범위 B · C · §22): 보관 로그 내보내기(§22 2단계 — 장비에 보내는 요청형 동작) · 세션 재사용(3단계) · 지금 쓰이는 곳(OS · vCenter) · 교체 우선순위 · 조치 추적 · vSAN 상태 · 설정 점검. 디스크 값은 v3.10.1 에 텔레메트리 · DriveMetrics 로 읽는다(실장비 대조 전). 실장비 대조는 3.8.2 의 장비 진단으로 받는다(§14.1 명령 대신) — 그 답으로 분류표 · 읽는 방법을 고친다.
  - 회귀 `server/test/diskBad380.test.js` · `server/test/diskBadReview380.test.js` · `server/test/diskBadField382.test.js` · `server/test/diskBadField383.test.js` · `server/test/diskBadPast3101.test.js` · 웹 `diskBadText.test.js`.

- ⚠⚠ **베어메탈 사용률 점검 반복 6회차 X(기준판 04fad6d1) — 공용 게이트는 쓰기에 쓰기 범위도 본다 · 계정 저장이 쓰는 서버를 끊지 않는다 · 폼은 쓸 수 있는 키만**
  (`routes/admin/shared.js` · `routes/api/{bmOnboard,bmstor,cvp}.js` · `bmusage/onboard/{placement,refs,keyStore,importAnalyze}.js` · 웹 `BmStorageTool.jsx` · `bmOnboardText.js authChoicesView`.
  회귀 `server/test/bmUsageLoop6x.test.js` · 웹 `bmOnboardText.test.jsx`(6회차 B4) · 정정 `bmUsageLoop4` D1 ③(계정 법인 대조) · `bareosRestoreBulkRoutes2861` ⑤(사유 문구)). 6회차 Y 는 별도 소절.
  - **A1 (보안) 공용 게이트**: 상세 `docs/rules/security-api.md` 6회차 A1. 이 영역에서 보이는 것 — 쓰기 범위가 일부 법인인 관리자 · 소유자는 수집 설정 · 알림 규칙 · 함대 귀속 · bm-storage 설정 등
    전 법인 공용 쓰기에서 403(쓰기 범위 사유)을 받는다. 법인마다 쓰기 범위를 따로 보는 라우트 안의 **승인 등급**(`isOwnerTier` — 8a 정비 창 · 7b 온보딩 묶음 행)은
    등급만 본다(`settingsOwnerGradeDenial` — 쓰기 vcA 소유자의 vcA 법인 창은 그대로 200).
  - **A2 공통 계정 저장**: 법인 · 기본 키를 함께 바꾸면(B-4 통과) 그 계정을 credRef 로 쓰는 옛 법인 서버가 key-folder 로 끊겼고(재현: 200 → 두 서버 key-folder),
    비밀번호만 쓰는 계정을 다른 법인으로 옮기면 옛 법인 서버가 다른 법인 계정 비밀번호로 접속했다. B-4 거절은 reauth 뒤라 OTP 를 소모했다.
    고침: 라우트가 **본인 OTP 앞에서** `saveAccount(…, { dryRun: true })`(같은 검사 코드 — 쓰지 않음)와 `refs.accountUseIssue(전, 후)`를 부르고 저장 직전에 한 번 더 —
    그 계정을 쓰는 서버마다 ① 효력 키 폴더(서버 키 · 비밀번호 고정이면 계정 키를 쓰지 않음 · `placement.keyWriteIssue`) ② 계정 법인 ↔ 서버 법인(`placement.accountCorpOk` —
    온보딩 분석 cred-other-corp 와 같은 함수로 뺐다) ③ 종류(OS → iDRAC)를 보고 **새로 어긋나는** 서버만 센다(이미 어긋나 있던 서버는 이 쓰기가 만든 문제가 아니다).
    409 문구는 대수만(서버 · 키 이름 · 폴더 값 없음) · 등록부를 못 읽으면 503(저장하지 않음). 계정 저장 경로는 이 라우트 하나뿐이다(saveAccount 호출처 전수 — SSH 공용 접속 화면은 키 · 폴더만 · 엣지 배포는 계정을 만들지 않는다 ·
    키 저장소 복원 · 다시 읽기는 계정 '저장' 이 아니다). 같은 법인 대조를 bm-storage 서버 저장(`bmPlacementIssue` — 계정 · 법인이 그대로면 판정 안 함)에도 걸었다.
  - **B4 bm-storage 폼 인증 목록**: 폼은 활성 키 전부를 보였고 법인(vcenterId)을 보낼 칸이 없어 새 서버에 법인 폴더 키를 고르면 늘 409 · OTP 칸이 비었다.
    `GET /tools/bm-storage/auth-choices`(admin · 전체 범위 · 설정 소유자) — 폼과 같은 입력(id · name · host)으로 고른 것마다 **저장과 같은 `bmPlacementIssue`** 를 돌려 selectable · issue · current 를 준다
    (웹은 그대로 쓴다 — 사본 없음). 화면은 고를 수 있는 것 + 지금 설정만 보이고 뺀 수 · 법인 귀속 없음 안내('서버 등록(CSV)에서 법인을 정한 뒤')를 한 줄로. 이름 · 주소가 바뀌면 300ms 뒤 다시 묻고 늦은 응답은 버린다.
  - **남은 것(고치지 않음 — 근거와 함께)**: ① 접속 때 판정(`resolveOsAuth`)에는 계정 법인 ↔ 서버 법인 대조를 넣지 않았다 — 이미 그렇게 쓰는 서버의 수집이 멈춘다(쓰기만 막는다 · 메인 결정).
    그런 서버는 쓰기 판정의 '이미 어긋남' 예외로 남는다. ② 판정 미들웨어와 저장 사이(본인 OTP 확인 동안)의 등록부 변경은 저장 직전 재판정으로 줄였을 뿐 직렬화는 없다(serialOnboard 같은 큐 없음 — 낮음).
    ③ 400px 에서 bm-storage 서버 폼의 오른쪽 열(그룹 · SSH 포트 · 비밀번호)이 모달 밖으로 잘린다 — 기존부터(이번 안내 줄을 빼도 격자 252px + 220px 그대로 · 실측) · 이번 범위 밖.
    ④ 회전(`rotateKey`)의 계정 기본 키 교체는 placementConflicts 가 계정 법인과 새 키 폴더만 본다 — 그 계정을 쓰는 서버 법인은 ②의 계정 법인 대조가 지키지만, 이미 어긋나 있던 서버는 그대로다.

- ⚠⚠ **베어메탈 사용률 점검 반복 4회차(기준판 47afbb1c) — 키 폴더 밖은 쓰기 전에 거절 · 허용 기능 제한은 경고 · 고른 OS 등록은 함대에 있음 · 공통 원인 후보는 (법인, 키) 쌍**
  (`bmusage/onboard/{placement(새 · 순수),refs,importAnalyze,onboardRun,missing}.js` · `bmusage/{targets,logs/view,maint/judge}.js` · `routes/api/{bmstor,bmOnboard,bmUsage}.js` ·
  웹 `bmOnboardText.js rotateResultText` · `BmOnboardPanel.jsx`. 회귀 `server/test/bmUsageLoop4.test.js` · 웹 `bmOnboardText.test.jsx`(4회차 D1) · `bmPerfKeyPair` ⑤ 스윕 정정). 3회차 절은 이 파일 끝.
  - **D1 키 배치 판정을 쓰기 경로에도(다른 세션 v3.9.0 과의 상호작용)**: 판정 `keyPlacementIssue`(키 폴더 법인 · 서버 · 허용 기능)는 접속 때(`resolveOsAuth`)만 돌았다 — 온보딩 분석(키 이름만) ·
    bm-storage 저장 `bmBindCheck`(존재 · 퇴역만) · 회전(`placementConflicts` — 폴더만)은 성공하고 연결 시험(conn-test — 허용 기능을 보지 않는다)도 통과하는데 수집은 매 주기 key-folder · key-feature 로 접속하지 않았다.
    판정은 순수 모듈 `onboard/placement.js` 로 옮겼고 refs 가 그대로 다시 내보낸다(같은 함수 — 시험이 `REFS.keyPlacementIssue === PL.keyPlacementIssue` 를 본다).
    쓰기 점검 `keyWriteIssue(효력 키, 쓰기 뒤 서버(법인 · 이름), 쓰기 전)` — 효력 키 = 서버 키 → 공통 계정 기본 키(비밀번호 고정이면 없음 · `effectiveKeyOf`), 참조는 적용 본문 그대로 `bindOfWrite` 의 cred · key(등록부가 저장할 값).
    메인 결정: **폴더 밖은 거부**(분석 행 `key-folder` · `bmBindCheck` 409 — OTP 게이트 전 · 회전은 예전 B-4 그대로) · **허용 기능에 없는 수집(bm-usage · bm-storage)은 경고**(분석 행 `key-feature` · 회전 결과 `warnings` —
    기능 제한은 의도일 수 있어 적용 · 회전은 막지 않는다 · 회전 경고는 바뀐 서버 · 계정이 있을 때만). 키 · 법인 · 이름이 쓰기 전과 같으면 판정하지 않는다(이미 폴더 밖인 항목의 마운트만 고치는 저장을 막지 않는다).
    엣지 배포 행은 중앙이 키를 모른다 — 엣지 적용(`applyEdgeDeployment`)이 같은 분석으로 자기 키를 보고 거부를 code 로 중앙에 보고한다. bm-storage 화면은 법인(vcenterId)을 보내지 않으므로 그 화면의 새 항목에
    법인 폴더 키는 거부된다(귀속 없는 서버 — 접속 때도 key-folder · 같은 판정 · 재확인 I1: 그 경우 거부 문구는 '이 법인 폴더 키를 고르세요' 가 아니라 갈 길 — 전역 키 또는 서버 등록(CSV)에서 법인 지정 — 을 말한다 · 키 이름 · 폴더는 싣지 않는다). bm-storage 저장에는 허용 기능 경고를 넣지 않았다(그 화면은 스토리지 전용 키를 일부러 고를 수 있다).
    수집 건강 사유는 `cred-config` 로 묶지만 서버 상세 `osError` 는 AUTH_ERROR 문구 그대로라 key-folder · key-feature 가 화면에서 구분된다(확인 — 바꾸지 않음).
  - **D2 (1회차 D3 · D4 가 만든 회귀)**: 경로로 쓰지 않는 OS 등록(꺼짐 · 엣지 지정)이 누락 점검 usedIds(대상의 osHost.id 만)에서 빠져, 등록 이름이 함대와 다르면(pickOsEntry ① iDRAC 주소 = OS 주소 · ③ 함대 이름 = OS 주소)
    ‘등록부에만 있음(함대에 없음 · 디스크 용량만)’ 으로 한 번 더 나왔다. 대상 해석이 **고른 등록 id** 를 그 갈래(꺼짐 · OS 등록 위임 · 수집 서버 위임 · 법인 꺼짐 · 귀속 없음 · 경로 없음 · iDRAC 만 대상)에도
    `osRegId` 로 싣고 누락 점검이 함께 센다(pickOsEntry 결과 그대로 — 새 대조 없음). 응답 · 엣지 봉투에는 싣지 않는다(`publicTarget` · `publicSkipped`). 기준판 55d8e121 과 같은 1행(켬 · 끔 · agent · iDRAC + 끔/agent).
    법인 꺼짐 · 귀속 없음 제외도 1행이 됐다(그 꼴은 55d8e121 에서도 2행이었다 — 같은 원리라 함께 고침).
  - **D3**: 로그 공통 원인 후보의 ‘서버당 한 번’ 열쇠가 키 하나였다 — 입력이 이 노드 + 엣지 보관분이라 사설 대역을 겹쳐 쓰는 법인의 같은 IP 키가 한 대로 접혀 후보가 사라졌다(셋이면 하나 적고 한 대가 빠짐).
    열쇠는 `maint/judge.js nodePairIdOf`(법인 있으면 targetIdOf · 귀속 없음은 `|키@노드`) — `resolvePerfTarget` 의 인라인 사본도 이 함수로(bmPerfKeyPair ⑤ 스윕이 정의를 대조). 담당 이동 중 두 노드에 함께 보이는 같은 서버는 같은 쌍이라 한 번.
  - **남은 것(의심 · 고치지 않음 — 근거와 함께)**: ① 7b 엣지 배포 행의 저장 열쇠(`edgeOfFactory` — knownAgentNames 중 법인 매핑이 처음 맞는 이름)와 GET /bm-onboard 의 개별 토큰 이름이 갈릴 수 있다는 의심 —
    vCenter 등록부 remoteAgent 가 수집 서버 id(별칭)로 저장되는 경로를 확인하지 못해 재현하지 않았다. ② 엣지 사용률 봉투의 `targets[].vcenterId` 는 엣지가 말한 값 그대로 범위 판정(resolvePerfTarget · bmLogsFleet · applyScope)에 쓰인다 —
    알림 이슈는 중앙이 법인을 정한다(`edge.md` 반증 F9)와 다르다. 엣지는 자기 법인 서버만 수집한다는 설계 결정 범위라 결함으로 세지 않았다(바꾸려면 봉투 대상의 법인을 그 엣지 담당 vCenter 로 자르는 것이 후보 — edge.md 에 차이 기록).
    ③ 이미 폴더 밖인 기존 항목은 쓰기 점검이 건드리지 않는다(키 · 법인 · 이름 그대로) — 그 서버는 수집 건강 · 서버 상세가 key-folder 로 말한다.
    ④ (**6회차 X A2 에서 고침** — 위 6회차 X 절: 계정 저장 앞에서 그 계정을 쓰는 서버의 키 폴더 · 계정 법인 · 종류를 본다) 공통 계정의 법인 · 기본 키를 함께 바꾸는 저장(`keyStore.saveAccount` — 키 폴더 = 새 계정 법인이면 통과)은 그 계정을 쓰는 기존 서버(옛 법인)를 다시 보지 않는다 —
    재현: vcA 계정(vcA 폴더 키)을 쓰는 vcA 서버 → 계정을 vcB · vcB 폴더 키로 저장 ok → 그 서버 수집 자격 key-folder. 같은 꼴(쓰기 경로 판정 누락)이라 다음 점검의 첫 후보(placementConflicts 의 서버 쪽 효력 키 대조로 막을 수 있다 — 추정).
  - **재확인(반증 · 표준)**: D1 ①~④ · D2 · D3 닫힘 · 회귀 0 — 판정 동치(생성 입력 20만 건 차이 0) · '같으면 판정 안 함' 예외 우회 9가지 시도(키만 · 법인만 · 이름 · 계정 · 주소 이동 · 비밀번호 고정 해제 → 409, 이름 대소문자 · 고정 유지는 접속 판정과 같게 저장) ·
    bmBindCheck 409 뒤 같은 OTP 로 정상 저장 200(OTP 소모 없음) · osRegId 응답 경로 0건 · 누락 점검 차이는 '함대가 고른 등록' 의 untracked 행이 빠진 것뿐. ④ 는 사실로 확인(6회차 후보).

- ⚠⚠ **베어메탈 사용률 점검 반복 1회차(기준판 55d8e121) — 꺼진 등록 · 엣지 OS 등록은 경로가 아니다 · 직전 누적 표본은 같은 장비만 · df 도 시한 안 · 사유는 원인대로**
  (`bmusage/{targets,usage,missReason,collectHealth,poller}.js` · `collectors/osSsh.js` · `parse/linuxProc.js`(btime) · `focus/run.js` · `bmfolders/usageWhy.js` · `central/bmPerfOpsPull.js` ·
  웹 `bm{Usage,Onboard,Collect,PerfOps}Text.js` · `bmFolders/whyText.js`. 회귀 `server/test/bmUsageLoop1.test.js` · `bmTop8bBudget` ①③ · `bmPerfStage6Health` ②):
  - **D3 꺼진 등록**: 고르는 순서(iDRAC id → 서비스태그 · OS ①주소 ②이름 ③이름=주소 + 법인)는 그대로 두고 **고른 등록이 `enabled:false` 면 쓰지 않는다** — `idrac-disabled` · `os-disabled`
    (주 iDRAC 폴러 · bmstor 폴러와 같은 기준). iDRAC 은 다른 등록으로 갈아타지 않는다(같은 태그의 다른 등록은 공통 태그면 남의 iDRAC) — 그래서 대상을 늘리지 않는다.
    같은 주소 OS 중복 등록은 쓸 수 있는 것(`pickOsEntry prefer`)을 먼저 — 같은 장비라 안전. 집중 모니터링 분마다 다시 해석(`refreshFocusOsHost`)도 같은 함수(`osEntryIssue`).
  - **D4 엣지(agent) OS 등록**: bmstor 는 agent 있는 등록을 그 엣지로 보낸다 — 중앙은 그 등록으로 SSH 하지 않는다. 쓸 수 있는 중앙 iDRAC 경로가 없으면 `edge-delegated`
    (`delegatedBy:'os-registry'` · 이름은 `canonicalAgentRef`) · 있으면 iDRAC 만 + missing `os-edge`. 엣지 노드는 빈 값 · 자기 이름 등록만. iDRAC 등록부를 못 읽은 동안은 위임을 단정하지 않는다.
    불변식(시험 ③ — 생성 입력 2,000 · 작업 때 기준판 targets.js 4,000 입력 대조): 켜진 · agent 없는 등록으로 수집하던 대상은 그대로 · 새 대상은 상대가 빠져 풀린 키 충돌뿐.
    **OS 주소 제안의 엣지 칸(메인 결정 — 고침)**: 그 칸은 bmstor 잡의 엣지 인출 이름(엣지 `config.agent.name` — `agent/bmstorWorker.js` · 수집 서버 등록 id 가 원칙 — `collector/registry.js` 정체 대조)이다.
    예전에는 원격 수집 서버 출처 서버(collectorId · remoteAgent 없음)를 agent '' = 중앙 직접으로 등록했다. 이제 `osSuggest.suggestAgentOf`: fleet 경로 → remoteAgent · 원격 출처 + 등록부를 읽었고 그 id 항목이 있음 →
    **그 항목의 id(원형)**(v2.961 색인의 name 이 아니다 — name ≠ id 인 엣지는 잡을 가져가지 못한다) · 그 밖(못 읽음 · 항목 없음) → '' + `agentUnknown` 표지(화면 상태 칸 한 줄 ‘어느 엣지가 수집하는지 모름’).
    제안 등록에 계정을 넣고 켜면 대상 해석은 edge-delegated(정규화 이름)로 남는다(시험 bmUsageLoop1 D4 ③ — 실제 라우트 · 등록부 · currentTargets).
  - **D1 누적 차분의 장비 동일성**: `_prev` 는 키 하나로 들고 다닌다 — 같은 키의 OS 등록 주소가 다른 장비로 바뀌면 이전 장비 누적과 차분해 가짜 값(재현 disk_busy 100 · 8.7 GB/s)이 원시 · 롤업에 남았다.
    직전 표본에 `osDev{ep(host:port) · boot(/proc/stat btime) · hn(uname)}` · `idracDev{reg · host}` 를 싣고 다르면 첫 표본(null + 노트). 새 SSH 호출 없음(##STAT · ##HOST 에 이미 있다).
    btime 이 30초 넘게 바뀌면 ‘부팅 시각 변화’(code boot-time — **재부팅 또는 시계 단계 보정** · 재확인 N3: 노트가 재부팅이라 단정하지 않는다 · 그 한 주기만 null). 식별 없는 직전 표본(업그레이드 직후)은 예전처럼 차분한다(모름 ≠ 다른 장비).
  - **D2 df 시한**: ##DF · ##DFI 의 df 도 `timeout 2`(멈춘 마운트 하나가 주 명령 전체를 exec 시한에 걸리게 했다 — 전 구획 유실 · 사유 not-linux). 8b 산수가 30초에 꽉 차 있어
    주 명령 시한 30 → 34초 · 집중 예산 45 → 49초(시한 50초 — 메인 결정: 그대로 둔다). **동작 차이(정직 기록)**: 세션 예산은 그대로(50초 − 연결 15초 = exec 35초)라 주 명령이 최악(34초)까지 가면
    뒤에 남는 시간이 약 1초다 — 피크 창(planWindow) · 덧붙인 exec(7a 로그 · 집중 스냅샷) · Top-N exec · Windows 재시도는 MIN_SLICE(5초) 미만이라 그 주기 건너뛴다(사유 'budget' 등 — 조용히 생략하지 않는다).
    예전(30초)에도 최악이면 남는 시간이 5초에서 왕복만큼 모자라 대부분 같은 경계였다(추정 — 실측 아님). 주 명령이 최악까지 가지 않는 보통 주기는 예전과 같다. 장비 시한(60초) · 집중 시한(50초)은 그대로이고
    모든 exec 는 같은 세션 예산(slice)에 묶여 합이 예산을 넘지 않는다. D 상태(깰 수 없는 대기)면 timeout 도 df 를 못 끝낸다.
  - **D5 사유**: (a) 주 명령 exec 거부(시한 · 채널 · 출력 상한)는 `execError` 로 남겨 timeout · ssh-error · error(예전 전부 not-linux) — 오류 원문(명령 전문)은 싣지 않는다.
    (b) iDRAC `forbidden`(403) · `ids-unmatched` · `cert-untrusted`(장비 신뢰) 새 code — 수집 건강 · 집중 · 중앙 정제 · 중앙 집중 인출 열거와 웹 문구를 함께. 구버전 중앙은 모르는 code 의 사유 줄을 버리고(실패 수는 그대로) 집중 결측은 'error' 로 본다.
  - **D6**: 자격 해석이 막아(authErrorCode) · 주소가 없어 접속하지 않은 서버는 SSH 소요에 넣지 않는다(정지 서버와 같은 원칙).
  - **재확인(반증) 4건 — 같은 회차에 고침**:
    N1 OS 등록 엣지 지정 위임(`delegatedBy:'os-registry'`)은 **엣지가 그 계정을 갖지 않을 수 있다**(bmstor 위임은 잡마다 비밀을 실어 보내고 엣지는 저장하지 않는다 — `agent/bmstorWorker.js` ·
    키 · 공통 계정 등록은 잡에도 싣지 않는다). 그래서 사유 문구(`NO_PATH_REASON` edge-delegated · os-edge · 웹 각주 · 누락 점검 · 폴더 사유)와 엣지별 칩 · 안내가 ‘엣지가 수집’ 을 단정하지 않는다 —
    ‘그 엣지 포탈에 이 서버의 OS 등록이 있어야 수집’. 그 위임만 있는 칩에는 엣지 표 상태(‘정상’ 등)를 붙이지 않는다(`edgeDelegatedChip` osReg). 누락 점검의 ‘모름(edge-no-record)’ 은 그대로.
    N2 첫 시도가 출력은 받았는데 표지가 없으면(그 형식이 아니라는 증거) 대체 시도의 시한은 execError 가 아니다 — not-linux 그대로(판정은 첫 시도 결과 하나).
    N3 btime 변화 노트는 ‘재부팅 또는 시계 보정’. N4 집중 모니터링 분마다 다시 해석의 차단은 `os-disabled` · `os-edge` code 로(예전 cred-config ‘키 · 계정 설정’ — 조치가 다르다) ·
    FOCUS_MISS · 중앙 집중 인출 열거 · 웹 문구 함께(구버전 중앙은 'error'). 수집 건강 열거에는 넣지 않았다 — 주기 수집은 그 등록을 대상에서 빼므로 그 사유가 나오지 않는다.
  - **남은 것(근거와 함께 · 고치지 않음)**:
    ① iDRAC 장비 동일성은 등록 id · 주소뿐이다(OS 는 접속처 · btime · 호스트 이름). 같은 등록 · 같은 주소로 보드만 바뀌고 키가 서비스태그가 아닌 경우(결정 키 · 태그 없는 키)
    NIC · FC 누적이 새 값이 더 크면 거르지 못한다 — 새 장비 카운터는 대개 작아 음수 → null(리셋 판정)로 걸러지므로 실영향은 작다고 추정(재현 없음). 텔레메트리 리포트에 장비 식별(서비스태그)이 오면 그것을 싣는 것이 다음 후보.
    ② 같은 주소에 포트만 다른 두 OS 등록 중 고른 앞 등록이 꺼졌으면 같은 주소의 켜진 등록(다른 포트)을 고른다(`pickOsEntry prefer` — hostKey 는 포트를 뗀다). NAT 포트 포워딩으로 다른 장비면 다른 장비다.
    기준판의 모호 판정도 같은 전제(주소 = 장비)이고 재확인 생성 입력 20,000건에서 0건이라 새 결함으로 보지 않았다(D1 의 접속처 식별이 포트까지 보므로 누적 차분은 섞이지 않는다).
  - **의심 1 · 2**: `hostKey` 끝 슬래시는 `trimTrailingSlashes`(선형) · 물리서버 폴더 사유 색인은 가상화 호스트 행을 빼고 (법인, 키) 쌍 → 키 순(공통 태그 ESXi 행이 베어메탈 사유를 덮었다 — 재현).

- ⚠⚠ **베어메탈 사용률 점검 반복 2회차(기준판 68b220406) — 쓰기 버튼은 서버 표지로만 · PowerCap 꺼짐은 해당 없음 · 같은 값은 같은 색**
  (`routes/api/{bmWriteGate,bmUsage,bmCapacity,bmIdle,bmAnnotations,bmCompare}.js` · `bmusage/{hwFacts,useJudge,powerAgg,edgePull,trendQuery}.js` · `central/{bmPerfSanitize,bmUsageEdgePull}.js` ·
  웹 `bmWriteText.js` · `Bm{Usage,CapacityFleet,IdleFleet,Annotations,CompareView,PerfDetail,TrendTab}.jsx`. 회귀 `server/test/bmUsageLoop2.test.js` · 웹 `bmLoop2.test.jsx`):
  - **E1 · E2 쓰기 버튼 표지**: 화면이 역할(hasRole)만 보고 연 버튼(수집 설정 카드 · 지금 수집 · 엣지 지금 가져오기 · 용량/저활용 다시 계산 · 저활용 검토 상태 · 주석 추가 · 비교 동시 집중 · 비교 세트)이
    범위 계정 · 조회 전용 법인 · 데모 계정에서 403 이었다. 판정은 **서버 `bmWriteGate.bmGate` 하나** — 요청이 거치는 순서 그대로 ① 데모(authMiddleware 의 `demoGuestDenial` 같은 함수 — ‘지금 수집’ 만 SAFE)
    ② 역할(라우트 requireRole 인자 — `BM_ACTIONS` 표를 시험이 라우터 스택과 대조) ③ 전 법인 동작은 `scopedVcenterIds`(라우트 본문 검사 그대로) · 법인 하나는 `inUserWriteScope`.
    GET 응답이 `actions.<동작> = { ok, why }`(why: demo · role-admin · role-operator · full-scope · read-only) · 행/열 `writable` 을 싣고 웹(`bmWriteText.js`)은 그것으로 잠그거나(이유 툴팁 · 한 줄) 숨긴다
    (역할이 모자란 계정에는 예전처럼 그리지 않는다 · 표지가 없으면 닫는다). 저활용 응답 캐시 열쇠에 `gateKey`(역할 · 데모 · 쓰기 범위) — 같은 조회 범위의 operator · viewer 가 표지를 나누지 않게.
    귀속 없는 저활용 행은 검토 쓰기가 법인을 요구해(400) ‘귀속 없음 — 검토 불가’. 수집 설정 PUT 403 은 원문 ‘forbidden’ 대신 ErrorBox(권한 안내).
  - **E3 PowerCap 꺼짐**: 인벤토리를 읽었고 상한이 0 · 빈 값이면 하드웨어 U 는 `none`(해당 없음 — 못 읽음 아님)이고 ‘읽은 칸’ 분모에서도 뺀다(applicable − none). 판정은 `hwFacts.invCapState` 하나 —
    하드웨어 U · 전력 보기(powerAgg capState) · 엣지 봉투(envelopePowerCaps)가 공유. hw.power.capState 는 엣지 봉투로도 오므로 중앙 정제(`bmPerfSanitize hwOf`)가 아는 값만 싣는다(구버전 엣지는 null → 예전처럼 못 읽음).
    웹: ‘—²’ 각주는 ‘해당 없음’(커널 · 장비) · 근거 한 줄은 항목별(`NONE_BASIS_TEXT` — PSI ‘그 커널에 없음’ · 전력 ‘PowerCap 꺼짐’).
  - **E4 같은 값 같은 색**: 사용률 표 · 상위 · 법인별 색과 ‘초과’ 대수 기준 = 응답 perfThresholds(utilWarn · utilBad — USE 판정과 같은 설정값 · `bmUtilThresholds`). `usageTone` 기본값(75/90)은 법인별 서버 사용량(CorpUsage)용으로 그대로.
  - **E5 · E6 · E7 · E8**: 400 보기 탭 줄바꿈(상세 탭과 같은 한 줄 4개 · 낱말 안에서 끊지 않음) · 범위 계정 비교의 다른 법인 안내는 보이지 않는 ‘법인 간 허용’ 을 가리키지 않는다 ·
    저활용 편집 상태 열쇠 = 행 식별(노드 · 법인 · 키 — `idleRowId`) · 404 상세 머리는 법인을 단정하지 않고(‘—’) 비교 추가를 잠근다(존재 은닉 — 없음 · 범위 밖을 가르는 문구 없음).
  - **I1 · I2 · I3**: 추이 창 문구는 날짜를 붙인 공용 코어(`vmPerfText.windowRangeText`) · 피크 창 ‘줄어듦’ 은 응답의 설정 상한(`peakWindowCapS` = 그 노드 `settings.store.peakWindowS` — 엣지 대행 정제 포함 · 모르면 말하지 않음) ·
    용량 ‘예측’ 색은 임박(도달일 ≤ alertDays — 상세 응답에도 alertDays)만 주의.
  - **재확인(반증) R1~R4 — 같은 회차에 고침**(회귀 `bmUsageLoop2` R1~R4 · 계정 wadm/sadm2/wop = 조회는 넓고 쓰기만 좁은 계정):
    R1 ‘전체 범위’ 는 **조회 ∧ 쓰기**(`isFullReadWriteScope`) — 지금 수집 · 엣지 인출 · 용량/저활용 다시 계산 · 엣지 배포 PUT 둘(`fullReadWriteScopeOnlyWith`) · 배포 관리 표 · 표지 bmGate ③ 이 같은 함수.
    수집 설정 PUT: 전역 값(수집 켜기 · 주기 · 보존 · 경로 · Enterprise · 알림)은 조회 ∧ 쓰기 전체 범위만(그 밖 계정은 v2.607 처럼 버리고 ignoredGlobal) · 법인 칸은 `writeScopedVcenterIds` 로 병합 ·
    **조회는 되는데 쓰기 범위 밖인 법인의 값을 바꾸는 요청은 403 read-only-corps(아무것도 저장하지 않음)** — 규약 ‘조회 밖 404 → 쓰기 밖 403’(v2.369 · v2.733: 보이는 법인이라 숨길 것이 없고,
    조용히 무시하면 ‘저장했습니다’ 가 거짓) · 같은 값을 되돌려 보낸 것은 쓰기가 아니다(화면은 보이는 법인 전부를 보낸다) · 조회 밖 법인 키는 예전처럼 보존 + 개수만(존재 은닉).
    주 조회 vcenters[].writable · actions.settingsGlobal 로 화면이 법인 칸 · 전역 칸을 따로 잠근다. 설정 소유자 등급(requireSettingsOwner)은 걸지 않았다 — 보존 줄이기만 소유자 등급(아래 결정 · 2026-11-19).
    R2 저활용 응답 캐시 열쇠에 사용자(비관리자 — ‘본인 검토 사유는 원문’ 이 사용자마다 다르다). R3 엣지 장치 응답 peakWindowS · peakWindowCapS 는 `settings.peakWindowSOf`(설정 범위의 정수 · 10진 글자만 — ‘1e9’ · ‘0x10’ · 30.5 · 99999 → null).
    R4 정비 창(새 창 · 행 고치기/끝내기/재확인/지우기) · 키 겹침 결정/되돌리기도 bmGate 표지(데모 · 역할) — 데모 계정에 열려 있던 버튼.
    재확인 2: 화면의 법인 칸 저장 본문은 **쓰기 법인 키만**(`bmWriteText.corpsSavePatch` — 쓰기 법인 전부 · 전체 범위 관리자는 목록 밖 켜진 키도) — 보이는 법인 전부를 보내면
    폼을 연 뒤 다른 관리자가 조회 전용 법인 값을 바꿨을 때 낡은 값이 403 이 됐다(fail-closed — 저장값 손상은 없었다). 서버 병합 · 403 판정은 그대로.
  - **결정(2026-11-19 사용자 · 권장안 — 예전 '결정 대기')**: 수집 설정 전체가 아니라 **보존을 줄이는 쓰기만** 설정 소유자 등급(늘리기 · 같은 값 · 법인 켜기/끄기는 그대로) —
    아래 '결정 반영(2026-11-19)' 절 ③. (예전 기록: 형제 판단이 갈렸다 — bm-storage 수집 설정은 admin + 전체 범위 · 용량 증가량 보존 · 알림 규칙 · 목표선 · 튜닝 덮어쓰기는 소유자 등급.)
  - **남은 것(고치지 않음 — 의심 · 미재현)**: 데모에서 KPI ‘OS 경로 0’ ↔ 보드 · 누락 점검 ‘둘 다 15’ 어긋남(데모가 응답 단계에서 OS 성능 열을 겹친다 — 실장비에서는 생기지 않는다고 추정) ·
    수집 건강 저장 카드의 ‘피크 창 · 대상 없음’ 문구(iDRAC 만인 노드에서 오해 소지 — 데모에서만 봄).

- ⚠⚠ **베어메탈 사용률 점검 반복 3회차(기준판 5c6d87a6b) — 재확인은 재확인 라우트 하나 · 끝난 창은 엣지에 history 로 · 창 끝 뒤 억제 점검은 창마다 · 모르는 규칙은 unknown**
  (`bmusage/maint/{store,judge,runtime,deploy,alertHold,partfaultHold}.js` · `bmusage/{perfAlerts,poller,notify,focus/run}.js` · `agent/bmMaintPull.js` · `central/bmPerfOpsPull.js` · `routes/api/bmMaint.js` ·
  웹 `BmMaintPanel.jsx` · `bmMaintText.js` · `BmPerfRulesPanel.jsx` · `bmPerfOpsText.js`. 회귀 `server/test/bmUsageLoop3.test.js` · `bmUsageLoop3Edge.test.js` · 웹 `bmLoop3.test.jsx` · 변이 16건 — 15건 잡힘 · 못 잡은 1건은 아래 D1 비용 단락):
  - **D1 고치기는 재확인이 아니다**: `store.editWindow` 가 고치기마다 confirmedAt 을 지금으로 잡아, 이름 · 사유만 고쳐도 반복 창의 92일 시한이 다시 잡혔다 — 그 경로는 합 규칙(12시간 소유자 규칙)을
    거치지 않아 범위 운영자가 만료된 12h 창 둘(00:00 · 12:00)의 이름만 PUT 해 24시간 상시 억제(30분 칸 336/336 — ② 보류 포함)를 되살렸다(소유자 창의 만료 연장도). 이제 고치기는 confirmedAt 을 바꾸지 않고
    (만료된 창은 고쳐도 만료 그대로 · 합 규칙 후보도 저장될 값 그대로) 시한 연장은 재확인 라우트 하나다. 목록 `canConfirm` 은 재확인 라우트와 같은 판정(`ownerNeed` — 창 하나 규칙 + 합 규칙 ·
    합 입력은 법인별로 미리 나눔: matchTarget 이 법인이 같은 창만 맞추므로 같은 결과)이고 합 규칙에 막히면 `confirmOwner: 'combined'` → 화면 한 줄(‘재확인은 설정 소유자 등급만 — … 고치기는 재확인이 아닙니다’ · 숫자는 limits).
    예전에는 목록이 합 규칙을 보지 않아 재확인 버튼이 열리고 누르면 403 이었다. 기존 시험 `bmMaint8aFixRoute` ① 의 전제(‘이름만 고치기는 억제를 늘리지 않는다’)를 정정 표기 + confirmedAt 그대로 단언.
    비용(요청 경로 — 비소유자 목록이 재확인할 수 있는 창마다 합 규칙을 센다): ⚠ 정정(3회차 재확인 R1 — 수정이 만든 회귀): 첫 판(4b69a1079)은 빠른 길 · 발생 한 번 세기를 넣고도
    **창마다 동기 계산 · 키마다 다시 계산**(법인 창은 모든 키의 동료라 키 20개면 같은 계산 20번 · 양보는 행 사이만)이라, 운영자 목록이 창 200(법인 매월 4h 5 + 서버 20대 매일 2h 50 + 서버 1대 145)에서
    20~32초 · 루프 정지 0.27~0.64초였다(기준판 5c6d87a6b 는 합 규칙을 세지 않아 0.15~0.23초). 이제 `coverNeedsOwner` 는 한 코어(생성기 `coverSteps` — 동기 · 비동기 `coverNeedsOwnerAsync` 두 꼴)에서
    ① **한 요청 메모**(`store.coverMemo(now)` — 창별 발생 8일 조각 · (법인, 키)별 동료 · 기준점을 목록의 행끼리 다시 쓴다 · 창 객체가 그 요청 동안 바뀌지 않는다는 전제) ② **같은 동료 묶음 건너뛰기**(키마다 동료가 같으면
    — 법인 · 태그 창만 동료인 키들 — 한 번만) ④ **단계 사이 시간 기준 양보**(동료 발생 조각을 새로 센 뒤 · 기준점 하나 뒤 — 목록 · 쓰기 라우트 모두 `ownerNeed` 가 async) + 빠른 길(위 상한: 일회 = 길이 · 반복 = 길이 × 2).
    ③(만료 임박 창만 계산)은 쓰지 않았다 — 화면에 ‘재확인을 권하는 기준’ 이 없어 기준을 새로 만들어야 하고, 계산하지 않은 행의 버튼 뜻이 갈린다(모든 행이 재확인 라우트와 같은 판정).
    답은 정확 경로(`exact: true` — 기준점마다 다시 세는 예전 계산 + R2 후보)와 같다: 시험이 시드 고정 무작위 150묶음(후보 최대 3개씩 — 법인 창 · 여러 키 · 메모 공유 · 비동기)을 대조하고, 작업 중 시드 둘로 후보 6,141건(지움 · 끝내기 · Kolkata 포함)을 더 돌려 다름 0.
    실측(이 컨테이너 · `bmMaintList` 직접 · 같은 입력): 위 창 200 운영자 목록 0.36~0.43초 · 루프 최대 정지 32~48ms(소유자 목록 0.20~0.22초 · 4b69a1079 31.5~32.3초 · 266~348ms) ·
    서버마다 창 하나 + 법인 매월 12h 5 → 0.74초(4b69 1.24 · 5c6d 0.24) · 법인 매주 20 + 매월 서버 180 → 0.70초(2.07 · 0.28) · 같은 서버 10개씩 → 1.14초(2.25 · 0.24) · 서버 20대를 같이 덮는 같은 꼴 창 40 → 0.28초(31.6초 · 소유자 0.04초)
    — 남은 배수(소유자 목록의 2~5배)는 합 규칙을 정말로 세는 비용이다(기준판은 세지 않았다). 쓰기 경로(재확인 한 번 · 서버 20대 창 + 법인 창 5)는 1,937ms(5c6d) → 345ms(4b69) → 37ms · 비동기 정지 16ms.
    시험(`bmUsageLoop3` R1): 같은 입력에서 비소유자/소유자 비율 6배 이하 · 루프 정지 ≤ max(150ms, 소유자 × 3) · 합 규칙 단계 사이 양보 기회 · 같은 묶음 40창 비율 15배 이하 · 행 표본의 canConfirm = 정확 경로.
  - **D2 엣지 history**: 중앙 배포가 진행 중 · 예정 창만 실어, 끝난 일회 창 · 지운 창 · 만료 창이 엣지 배포본(통째 교체)에서 빠졌다 — 엣지 서버의 용량 예측 날 제외 · 저활용 날 제외 · 베이스라인 롤업 제외가
    소급해 사라졌다(재현: 다음 날 인출 뒤 제외 구간 [] · 용량 제외 날 [] · exclOf 0구간 · 중앙은 그대로). 이제 `history`(중앙이 지난 구간 계산에 쓰는 것과 같은 집합 — `store.keptPast` 90일 · 쓰기 때 정리 `pruneOld` 와 같은 함수)를
    함께 보낸다. 엣지는 같은 정규화 · 상한(500개 · 1,000,000자)으로 자르고 **지금 판정에는 쓰지 않으며**(`judge.activeOccurrence` 가 history 표지 창을 뺀다) **24시간 시한은 지금 억제에만** 건다 —
    history 는 억제가 아니라 과거 사실이라 마지막으로 받은 것을 유지한다(시험이 두 문맥 · 세 소비처를 대조: 엣지 ⑤ = 중앙 ⑤). 배포 서명 · 구버전 엣지 호환 · 상한 근거는 `docs/rules/edge.md` 8a 3회차 D2.
  - **D3 창 끝 뒤 억제 점검은 창마다**: 적용 기록이 시작(창들 시작의 최소 — `sinceOf`)과 끝(창들 끝의 최대 — 판정 until)을 한 쌍으로 들어, 한 서버를 덮는 창 둘이 겹치면(12h 반복 + 10h 일회 → 19 · 20시간)
    반복 상한 12시간을 넘는 거짓 over-cap 을 매 주기 셌다(정비 창 패널 · 수집 건강 ‘창 끝 뒤 억제 n건’ bad). 이제 적용 기록은 **창마다 그 창 발생의 시작 · 끝**(`judge.scopeOccOf` 하나 — 호출처 5곳:
    perfAlerts.dispatch · poller ④ · focus/run ③ · partfaultHold ② · alertHold/notify)이고 `leakReason` 은 창마다 그 창 꼴의 상한 · ‘끝냄’(그 창 발생의 시작으로 맞춘다)을 본다. 억제 끝(until) 뒤 적용(after-end)은 그대로 범위 전체로 본다.
    랙 항목은 groupMaintState 의 창들(교집합에 든 창 각각)이 그대로 기록된다. 옛 꼴 호출(occ 없음)은 windowIds 마다 since · until 그대로.
  - **I1 모르는 규칙 id**: 중앙 정제(`sanitizeAlertSent`)가 모르는 규칙(판 차이 — 새 엣지 규칙 · 형식 밖)을 'use' 로 바꿔 ‘USE 판정 변화’ 제목으로 보였고 이슈 생성 여부도 중앙 use 규칙 설정으로 판단됐다
    (재현 rule 'diskSmart' → 이슈 1건). 이제 'unknown'(제목 ‘알 수 없는 규칙’ · ‘중앙에서 판단’ 표지는 ‘안 만듦’) · `ingestEdgeAlertIssues` 는 규칙 목록(RULE_IDS)에 있는 id 만 이슈 후보(설정에 같은 이름이 있어도) ·
    화면 알림 이력 규칙 칸은 `sentRuleText`(‘알 수 없는 규칙’ + 툴팁 — 원인을 단정하지 않는다).
  - **재확인(반증 · 표준) 뒤 고친 것 — 같은 회차**(대상 4b69a1079 · 회귀 `bmUsageLoop3` R1 · R2 · `bmUsageLoop3Edge` R3 · 변이 8건 모두 잡힘):
    **R1**(중간 · 수정이 만든 회귀) 비소유자 목록 비용 — 위 D1 ‘비용’ 단락.
    **R2**(낮음 · 수정 전부터) 합 규칙이 ‘이미 넓게 덮인 구간 한가운데’ 의 드문 창을 놓쳤다 — 합친 구간의 끝점(시작 · 끝 − 24시간)만 24시간 창 시작으로 보아, 구간이 후보 발생 앞뒤로 하루 넘게 이어지면
    후보와 겹치는 창을 하나도 세지 않았다(재현: 소유자가 매일 00:00 12h · 12:00 12h 로 상시 덮은 서버에 운영자 ‘수요일 00:00 12h’ · ‘수요일 12:00 12h’ 200 → 소유자 창을 지우면 운영자 창만으로 수요일 하루 연속 보류).
    이제 후보 발생마다 (시작 − 24시간 + 1ms) · (끝 − 1ms) 도 시작 후보(빠른 · 정확 경로가 같은 `windowOver`) — 덮임은 시작 위치에 대해 조각 선형이라 후보와 겹치는 범위의 최대는 꺾이는 점 또는 그 범위 양끝.
    더 엄격해진 쪽이다(전에 200 이던 일부 운영자 만들기 · 고치기 · 재확인이 403 — 재확인 재현과 같은 꼴의 창 200 에서 서버 1대 창 3개가 canConfirm true → false · 정확 경로도 같은 답).
    **R3**(낮음 · 수정이 만든 것) history 상한(500)을 넘으면 최근에 끝난 창부터 남긴다더니 열쇠(`historyRecency`)가 저절로 끝난 일회 창의 끝을 보지 않아, 오래전에 만들어 어제 끝난 창(지난 31일 계산에 걸리는 창)이
    먼저 버려졌다 — 열쇠 = 유효 끝(일회 `onceEndOf` · 반복 만료 시각)과 지운 · 끝낸 시각 중 늦은 것. 엣지는 크기를 **받은 원문 길이**로 잰다(정규화 뒤 꼴로 재면 중앙이 상한 안에서 보낸 것 중 하나를 더 버렸다) ·
    읽을 때는 개수 상한 + 크기 2배(저장한 꼴은 정규화 뒤라 길다 — 다시 버리지 않게).
  - **재확인 2(대상 cacaeb2aa) 뒤 고친 것 — 같은 회차**(회귀 `bmUsageLoop3Edge` R3-2 · 변이 2건 모두 잡힘): R1 · R2 닫힘 · 비소유자 허용 판정 동치(무작위 9,005건 · 네 경로 · 독립 1분 격자 대조 다름 0) ·
    메모는 목록 한 요청 안에서만(쓰기 ownerGate 는 메모 없이) · ownerNeed async 호출처 전수 await.
    **R3-2**(낮음 · R3 수정에서 남은 것) 묘비(지운 창)의 열쇠가 max(유효 끝 · 만료, 지운 시각) 라 미래였다 — 시작 전에 취소한 일회 창 · 지운 반복 창 500개(지난 구간 덮임 0)가 어제 끝난 창을 밀어냈다.
    묘비 열쇠 = **min(유효 끝, 지운 시각)**(지난 구간에 남는 것은 지운 시각까지 — `effectiveOccurrences` history 와 같은 끝).
    **크기 단위**(의심 → 고침) history 상한을 JSON 글자 수로 재어, 한글 이름 · 사유가 가득한 history 는 1,000,000자 = 약 2.7MB 였다(엣지 인출 본문 상한 BODY_MAX 는 바이트 4MB — 지금 억제 창 자리를 먹는다) →
    `store.historySizeOf` = UTF-8 바이트(중앙이 보낼 때 · 엣지가 받을 때 · 다시 읽을 때 같은 함수).
  - **결정(2026-11-19 사용자 · 권장안 — 예전 '결정 대기' · 아래 '결정 반영(2026-11-19)' 절 ② 에서 고침 — 지난 구간은 만든 시각부터)**: 반복 창을 새로 만들면 지난 구간(⑤ 분모 제외 · 추이 음영 · 변경 묶음 · 용량 날 제외)이 **만들기 전 날짜까지 소급**됐다
    (발생 계산은 만든 시각을 보지 않는다 — 3회차 D2 재현에서 오늘 만든 매일 창이 지난 31일 전부를 덮음 · 기준판 5c6d87a6b 와 수정판이 같다). 지운 창은 묘비로 ‘소급 소거 금지’(그때 정비였던 사실은 그때의 일)인데
    만들기는 ‘소급 추가’ 라 비대칭이다 — 만든 시각(at) 앞의 발생을 지난 구간에서 뺄지(만들기 전에는 정비가 아니었다), 지금처럼 둘지(정비 일정은 그 전부터 있었을 수 있다)는 의도 확인이 필요하다.
  - **남은 것(근거와 함께 · 고치지 않음)**:
    ① 파트 장애 폴러의 `auditCycle` 이 bmusage 주기 도중 적용 기록(_cycle)을 먼저 가져가면 그 bmusage 주기 끝 점검은 checked 0 — 수집 건강의 노드 maint.leak · checked 가 그 주기에 0 · 0 으로 보일 수 있다
    (저장된 leak 는 맞다 — 적용 기록이 없는 주기는 지난 결과를 덮지 않는다: runtime.auditCycle). 두 폴러 순서를 만들어 보지 않았다(의심 · 미재현).
    ② `powerSources.inventoryOf` 는 엣지 사본(a.remote) 인벤토리에 2시간 신선도를 보지 않는다(로컬만 본다) — 원천이 엣지 사본인 서버는 판정 노드가 없어(source-edge) 알림에는 영향이 없고
    전력 보기의 상한 표시만 낡을 수 있다(추정 · 미재현). 같은 사실이 로컬은 unread · 엣지 위임은 stale 로 갈린다.
    → **6회차 Y 에서 고침**(아래 6회차 Y 절 — 신선도 판정 하나 `hwFacts.capStateAt`). ⚠ 정정: ‘알림에는 영향이 없다’ 는 틀린 추정이었다 — 전력을 OME(중앙)가 재고 인벤토리는 엣지 사본인 서버는
    판정 노드가 중앙이라 3일 전 상한으로 PowerCap 걸림(powerCondition true)을 판정했다(6회차 Y 에서 실제 powerAlertItems 로 재현).
    ③ (D2 수정의 경계) 엣지 배포본이 24시간 넘게 끊기면 그때 진행 중이던 창(items)의 지난 발생도 지금 억제와 함께 시한에 걸려 ⑤ 에서 빠진다 — 다음 인출에 그 창이 돌아오면 복구된다(엣지 하루 계산이 그 사이에 돌면 그날 결과만 다르다).
    ④ (관찰) 판정기의 창은 저장소 캐시 객체를 같이 쥔다 — 끝내기 · 지우기 · 재확인은 그 객체를 고치므로(고치기는 새 객체) 같은 노드에서 이미 만든 주기 판정기에도 바로 비친다
    (게이트를 지난 쓰기가 다음 판정기보다 조금 일찍 반영될 뿐이라 결함으로 보지 않았다 · 시험 D3 은 사본으로 ‘낡은 판정기’ 를 흉내 냈다 — 실측: 사본 없이 만든 판정기는 끝내기를 그대로 보았다).
    ⑤ (재확인 2 R4 · 낮음 · 수정 전부터 · 6회차 후보) 시간대가 다른 매주 · 매일 창은 서머타임 전환 뒤 12시간 합 규칙을 넘을 수 있다 — 합 규칙 기준점은 앞으로 36일뿐인데 창 수명은 92일이라
    전환 뒤의 겹침을 보지 않는다(재현: 2027-01-20 에 운영자가 바르샤바 매일 10:00 6h + 서울 매일 23:00 7h — 지금 주 최대 12h · 04-02 부터 13h · 만료 04-22 까지 25일). 후보: 창 수명 안의 시간대 전환 둘레를 기준점에 더한다.
    → **6회차 Y 에서 고침**(아래 6회차 Y 절 A3 — 13h 는 3-28 전환 직후부터다: 독립 격자 실측).
    ⑥ (재확인 2 의심) 극단 꼴(법인 10분 창 40 + 서버 20대 창 160)의 비소유자 목록 17초(정지 24ms — 루프는 막지 않는다 · 상시 폴링 아님 · 5c6d87a6b 는 합 규칙을 세지 않아 0.2초) ·
    한 요청 메모는 그 요청 동안 창 객체가 바뀌지 않는다는 전제라 행 사이 양보 중 끼어든 끝내기 · 지우기는 한 응답 안의 행끼리 다른 판을 보일 수 있다(표시만 — 재확인 라우트는 다시 판정).

- ⚠⚠ **베어메탈 사용률 점검 반복 5회차(점검 기준판 5c6d87a6b · 수정 기준판 2d8d9e5a7 — 3 · 4회차 병합 판) — 성능 · DB · 폴러: 자동 인출 상한 · 알림 대기열 · 받은 결과 · 판정기 메모 · 양보 · 작업 로그**
  (`bmusage/{notify,poller,edgePull,opsView}.js` · `bmusage/maint/{deploy,judge,runtime}.js` · `central/bmUsageEdgePull.js` · `routes/api/bmUsage.js` · `util/activityLog.js` ·
  웹 `BmUsage.jsx` · `bmUsageText.js` · `BmMaintPanel.jsx` · `bmMaintText.js`. 회귀 `server/test/bmUsageLoop5.test.js` · 웹 `bmLoop5.test.jsx` · 기존 시험 정정 4곳 · 변이 12건 모두 잡힘):
  - **D1**(중간) 정비 창 배포의 엣지 봉투 자동 인출이 limit 없이 당겨 엣지 기본 400대에서 잘렸다 — 태그 창 펼침도 400대 · 그 뒤 다시 당기지 않음 · 화면은 잘림을 말하지 않음.
    사람 인출과 같은 상수 `EDGE_PULL_LIMIT`(2,000 = 엣지 MAX_LIMIT) · 엣지 표 ‘n대 중 m대만 가져옴’ · 배포 현황 ‘태그 창은 받은 대상만 — m대 억제 안 함’ · 범위 계정은 잘린 대수 대신 사실만. 근거 · 판단은 `edge.md` 8a 5회차 D1.
  - **D2**(중간) 다섯 지표 알림이 발송을 주기 안에서 순차 await — 응답 없는 웹훅 하나가 수집 주기 재진입 가드를 붙잡았다. 대기열(`alerts.enqueueNotify`)로 · 주기 상한은 검토 뒤 넣지 않음(`perf-db.md` 5회차).
  - **D3**(낮음) 채널 실패를 ‘발송’ 으로 세고 다시 보내지 않았다 — `deliveryOutcome` 으로 보냄 · 실패 · 안 보냄을 가르고 실패는 `retryDelayMs`(5분 · 15분 두 번)로 그 상태의 notifiedAt 을 앞당긴다(알림 엔진 applyOutcome 과 같은 방식).
    주기 결과(`_last.alerts`)는 넣은 수(queued)만 · 받은 결과는 `alertStateInfo().delivery`(전체 범위만) — 화면 한 줄 ‘알림 n건 — 보냄 · 실패(재시도 예약) · 안 보냄 · 보내는 중’.
  - **D4**(낮음) 주기마다 대상 전수 정비 창 판정이 같은 창의 발생을 대상마다 다시 셌다 — 판정기 메모(같은 시각 · 같은 창 한 번) + 폴러 한 시각 · 대상 사이 양보.
  - **D5**(낮음) 요청 경로 1,000대분 판정이 한 덩어리 — `perfForRows` · /profiles 함대 루프 · `fleetProfileViewAsync` 양보(결과 같음 — 시험 대조).
  - **I1**(낮음 · 공용 유틸) 작업 로그가 서버 완료마다 링버퍼 전량을 동기로 다시 썼다 — 간격 묶음 쓰기(앞 경계 즉시 · 뒤 경계 1초 · 조회 · 종료 flush 그대로). 소비처 전수: storage · sanswitch(작업 · 성능) · horizon · curuser · bmusage —
    모두 `listActivity` 로 읽는다(파일을 직접 읽는 소비처 없음 — grep). 상한(500)은 그대로 · bm-usage 작업 로그를 그리는 웹 화면은 없다(웹 grep 0 — API 는 이미 `log.max` 를 싣는다). LIFE-03 시험(audit2621d)의 ‘틱 끝’ 을 ‘간격 끝’ 으로 정정.
  - 실측 전/후(이 컨테이너 · 기준판 2d8d9e5a7 소스 추출본 vs 수정판 — 같은 스크립트):
    | 항목 | 입력 | 기준판 2d8d9e5a7 | 수정판 |
    |---|---|---|---|
    | D1 | 500대 엣지 · 정비 창 자동 인출(실제 collector 왕복) | 보관분 400대(truncated 100) | 500대(0) |
    | D2 | 응답 없는 웹훅 · 알림 3건 — runBmUsageAlerts(주기가 기다리는 함수) | 91.2초(시험 — 점검 실측 91.5초) | 16~27ms |
    | D3 | 웹훅 500 · 알림 1건 | 결과 sent 1 · 재시도 없음(재알림 6시간 뒤) | 실패 1 · 재시도 예약 1(5분 뒤 다시) |
    | D4 | 판정기 전수 1,000대 × 창 90개(같은 시각) | 235~244ms 한 덩어리 | 13~42ms + 폴러 대상 사이 양보 |
    | D5 | perfForRows 1,000행(합성 행 — 실장비 행보다 가볍다 · 점검 실측 주 조회 254ms 중 43%) | 30~53ms 한 덩어리 | 최장 정지 15~30ms(서버마다 양보 기회) |
    | I1 | 서로 다른 틱 작업 로그 1,000건(폴러 꼴) | 파일 쓰기 1,000회 · 동기 합 1,369ms(1건 최대 5.9ms) | 쓰기 0~1회(간격 끝 1회 더) · 동기 합 1ms |
    요청 경로 전체(GET /tools/bm-usage · /profiles · /onboard/missing 1,000대)의 최장 정지는 이번에 다시 재지 않았다(1,000대 하네스 없음 — 양보 배선 · 결과 같음만 시험).
  - **재확인(반증 · 표준) 뒤 고친 것 — 같은 회차**(대상 acd6a4bcc · 회귀 `bmUsageLoop5` R1 · I1 확장 · 변이 2건 모두 잡힘): D1 · D2 · D4 · D5 · I1 닫힘(D4 메모 ↔ 직접 판정 무작위 24,000회 다름 0 ·
    I1 종료 경로 SIGTERM · 잡히지 않은 예외 · 자연 종료 모두 대기분 기록 · 소비처 6곳은 수집 이벤트뿐(감사 기록 아님)).
    **R1**(중간 · D3 수정이 만든 회귀) 채널이 계속 실패하면 재시도가 두 번에서 멈추지 않았다 — `alertRules.stepAlert` 가 매 주기 상태를 새로 만들며 `retries` 를 버려
    `applyAlertOutcome` 이 늘 첫 단계(5분)를 골랐다(실측 180분에 18번 · 받지 않은 알림을 ‘알린 것’ 으로 셈). 이제 stepAlert 가 `retries` 를 notifiedAt 과 함께 들고 간다(알림 엔진 applyOutcome 과 같은 규칙 — 받으면 지운다 ·
    두 번 뒤에는 재알림 간격대로). 시험은 가짜 시계로 36주기를 돌린다(1주기만 보는 시험은 이 결함을 못 잡았다).
    **R2**(낮음 · 시험 결함) `bmUsageLoop5` 의 최상위 await(웹훅 listen)가 D1 등록 뒤에 있어 `--test-name-pattern` 으로 D1 을 거르거나 D1 이 곧바로 끝나면(sqlite 없음 skip) 실행이 끝나지 않았다 —
    웹훅 준비를 모든 test() 등록 앞으로 · `hook.unref()`(항목별 걸러 실행 6가지 모두 끝남 확인).
    **R3**(낮음) 작업 로그 간격 묶음이 벽시계로 간격을 재어, 시계가 뒤로 가면 뒤 경계 타이머가 그 차만큼(1시간) 늦어졌다 — `performance.now()`(단조 · 처음은 -Infinity 라 첫 기록은 곧바로).
  - **남은 것(근거와 함께 · 고치지 않음 — 점검 의심 2건)**: ① 매 주기 DB 적재 단일 정지(1,000대 · 장치 7개/대에서 insertUsage 158ms · topWriteBatch + changeWriteBatch 204ms — 파일마다 트랜잭션 · 안에 await 없음 ·
    8b 실측 52~88ms 와 같은 차수 — 규약 위반 아님 · 장치 32개/대면 더 클 것으로 추정 · 미측정). ② 엣지 봉투 생성의 최장 정지는 재지 못했다(점검 하네스 결함) — 이번 회차는 perfForRows 양보만 넣었고 fitEnvelope 의 JSON.stringify 여러 번(봉투 11MB → 2.9MB)은 그대로.
    ③(D1 경계) 엣지 대상이 2,000대를 넘으면 그 너머는 태그 창 억제를 받지 않는다(밝힌다). ④(D2 검토) 주기 상한 abort 를 넣지 않았다 — 근거 `perf-db.md` 5회차.

- ⚠⚠ **베어메탈 사용률 점검 반복 6회차 Y(기준판 04fad6d16) — 합 규칙은 시간대 전환 둘레까지 · PowerCap 신선도는 판정 하나**
  (`bmusage/maint/{schedule,store}.js` · `bmusage/{hwFacts,powerAgg,powerSources}.js` · 웹 `bmPowerText.js`(이유 문구). 회귀 `server/test/bmUsageLoop6y.test.js` · 웹 `bmPowerAlerts.test.jsx` ·
  기존 `bmPower8b` ③ 주입에 collectedAt(원천이 이제 원본을 넘긴다) · 변이 13건 — 12건 잡힘 · 못 잡은 1건은 아래 A3 여유 폭):
  - **A3 서머타임 뒤 12시간 합 규칙(3회차 남은 것 ⑤)**: 매주 창의 합 규칙 기준점이 앞으로 36일뿐이고 창 수명은 92일이라, 시간대가 다른 창끼리 전환 뒤 바뀌는 겹침을 보지 못했다
    (재현 now 2027-01-20: 바르샤바 매일 10:00 6h + 서울 매일 23:00 7h — 독립 격자로 전환 전 최대 12.0h · 3-28 전환 뒤 13.0h · 빠른 · 정확 둘 다 false → 운영자 POST 200 · 만료 창 목록 canConfirm true).
    이제 `schedule.tzTransitions`(UTC 연도마다 하루 걸음 + 분 단위 이분 탐색 · 모듈 메모)로 후보 수명(만료 · 400일 중 이른 것 + 끝 뒤 2일) 안의 전환을 찾아, 전환마다 **앞 2일 ~ 뒤 9일의 후보 발생**을
    기준점에 더한다(`store.dstAnchors` — 빠른 길 · 정확 경로 · 메모가 같은 함수 · 발생 세기만 그 경로의 것). 근거: 매주 창끼리의 덮임은 동료(매주) · 후보 시간대의 오프셋이 그대로인 동안 7일 주기이고,
    발생 o 의 덮임은 [o.start − 1.5일, o.end + 1일] 의 발생만 본다 — 전환이 섞이는 발생은 시작 (T − 1.5일, T + 1.5일], 새 주기의 첫 순수 한 주는 [T + 1.5일, T + 8.5일). 매월 · 일회 동료는 자기 발생이 기준점,
    만료 · 끝내기 · 지움은 덮임을 줄이기만 한다. 빠른 길 상한(반복 = 길이 × 2)은 전환이 있어도 그대로 맞다(이웃 발생 간격 ≥ 23시간).
    대조: 무작위 362 후보(바르샤바 · 뉴욕 · 시드니 · 서울 · 전환이 36~92일 뒤인 now · 경계 쌍)에서 빠른 = 정확 = 메모 = 비동기 = **독립 격자**(수명 전체 후보 발생마다 겹치는 24시간 창 시작을 30분 격자로
    전부 센다 — 기준점을 쓰지 않는다) · 그중 36일 뒤에만 넘는 사례 23. 시험 밖 탐색(경계 쌍 8천 · 단일 요일 후보 1만 — 1만 8천 사례)에서도 고친 판과 독립 격자가 다른 사례 0.
    실제 라우터(deps.now = 재현 시각): 운영자 바르샤바 POST 403 owner-required(예전 200) · 만료 창 canConfirm false + confirmOwner combined(예전 true) · 재확인 403.
    비용: 3회차 R1 비용 시험 그대로 통과(서울만 — 전환 없음 · 추가 0). 목록 꼴(비소유자 · 200창 · 키 50 · 4개 시간대 · 거짓 경로 · now 2027-01-20 · 전환 3개) 0.93~1.05초 → 1.35~1.44초
    (전환 하나당 약 130ms — 점검 추정 100ms 와 비슷) · 서울만 0.88~1.19초 그대로. 시험은 4개 시간대 ≤ 서울만 × 2.5 + 150ms 로 고정. 상시 폴링 없음(목록은 마운트 · 버튼).
    못 잡은 변이 1건: 뒤 여유를 9일 → 8일로 줄여도 시험 · 탐색 1만 8천 사례 모두 같았다(이론 경계 8.5일 — 여유 폭이라 결함 변이로 세지 않는다).
    전제: 한 시간대가 하루 안에 두 번 바뀌지 않는다(하루 걸음 탐색 — IANA 규칙상 없음). 30분 단위 전환(로드하우)도 분 단위로 찾는다(시험).
  - **PowerCap 엣지 사본 신선도(2회차 남은 것 ② · 3회차 남은 것 ②)**: `powerSources.inventoryOf` 가 이 노드 인벤토리만 2시간을 보고 엣지 사본(a.remote)은 3일 전 상한도 set 으로 넘겼고,
    봉투 갈래(powerAgg edgeCap)는 set 만 2시간을 봐 stale · unset 은 3일 전 것도 unset 이었다 — 같은 사실이 갈래마다 set · unread · stale 로 갈렸다. 재현(실제 powerSources · powerAlertItems):
    전력을 OME 가 재고 인벤토리는 엣지 사본인 서버(판정 노드 = 중앙)는 3일 전 500W 상한으로 495W 를 걸림 판정(powerCondition true — 알림) · 화면 걸림 목록에도 올랐다(전력이 엣지 사본이면 source-edge 넘김 — 화면만).
    이제 신선도는 `hwFacts.invFreshAt` 하나 · 상한 상태는 `hwFacts.capStateAt(invCapState, at, now)` 하나 — 이 노드 · 엣지 사본 인벤토리 · 봉투 상한 모두 읽은 상태(set · unset)인데 2시간이 넘었거나
    시각이 없으면 stale(값 없음 · 걸림 판정 없음 · 알림 보류). `powerSources.inventoryOf` 는 원본을 넘긴다(거르지 않는다 — 소스 스윕 고정). 하드웨어 U(shapeHwFacts)는 같은 invFreshAt 으로 인벤토리 전체를
    버리고 상태는 셋(set · unset · unread — 엣지 정제 화이트리스트 그대로). 화면 이유 문구: stale = ‘읽은 지 2시간 넘음(지금 사실이 아님)’(‘엣지가’ 를 뺐다 — 이 노드 것도 stale) · unread 에서 ‘2시간 넘음’ 을 뺐다.
    바뀐 것(의도): 이 노드의 낡은 인벤토리는 unread → stale · 봉투 3일 전 unset → stale. 걸림 · 알림은 둘 다 전과 같이 null(상한 값 없음).
  - **재확인(반증 · 표준) 뒤 고친 것 — 같은 회차**(대상 f651ef8cc · 회귀 `bmUsageLoop6y` Y1 · 변이 1건 잡힘): A3 · PowerCap 닫힘(네 경로 = 독립 판정 무작위 11,200건 —
    시간대 9개(30분 · 전환 없음 · 남반구 · 한 해 세 번) · 여유 폭 변이 대조로 앞 2일 · 뒤 9일이 넉넉함 확인 · PowerCap 3일 전 엣지 사본 = 걸림 알림 null(구현자 정정이 맞음) · 엣지 시각은 들어오는 길에서 이미 수신 시각으로 자른다).
    **Y1**(낮음 · 수정이 만든 것 · 거부 쪽) 전환 둘레 기준점의 앞 끝(T − 2일)이 기본 기준점의 아래 끝(now − 1일)보다 일러 **지난 발생**까지 세었다 — 앞으로는 11.5h 인 창이
    지난 목요일 12.5h 때문에 운영자에게 403(재현: now 2027-03-27 23Z · 바르샤바 매일 01:30 5.5h + 뉴욕 목 13:30 8h). 앞 끝 = max(T − 2일, now − 1일).
    **Y1-2**(2026-11-26 시험 위생 점검 · 재현 · 제품 결함 · 거부 쪽) Y1 은 기준점의 앞 끝만 막았고 `windowOver` 가 기준점 둘레를 **다시 앞으로 2일** 넓혀 지난 후보 발생을
    세었다 — 시간대 전환 **직후** 며칠은 전환 전 오프셋의 지난 발생과 동료가 만든 24시간 덮임(13h)으로 운영자에게 403 이었다(사례: now 2027-03-29 03Z · 서울 매일 03:00 4.5h ·
    바르샤바 매일 00:30 7.5h · 후보 시드니 07:30 3.5h — 03-27 20:30Z 발생은 now − 1일 앞에 끝남 · 독립 격자 false). 시험 `bmUsageLoop6y` A3 무작위 대조가 **실제 시각(T0)** 이
    전환 직후 며칠(03-15 뉴욕 · 03-29 바르샤바 · 10-04 시드니)에 걸릴 때만 실패해 드러나지 않았다. 후보 발생은 **끝이 now − 1일 뒤인 것만**(`windowOver` 의 `mineFloor` · 빠른 길의 건너뛰기 판단 같은 아래 끝 —
    독립 격자와 같은 정의) · 동료 발생은 둘레 전체 그대로. 회귀 `bmUsageLoop6y` 'A3 지난 후보 발생'(전날 대조 포함 · 수정 전 코드에서 실패 확인) + 무작위 대조 시각에 전환 직후 3개 고정.
    **Y2**(낮음 · 시험 흔들림) 비용 시험이 두 꼴을 차례로 한 번씩 재어 러너 부하가 바뀌면 비율이 흔들렸다(부하 러너 4회 중 2회 실패) — 번갈아 두 번씩 재고 각자 최소값.
    (의심 → 고침) `tzTransitions` 는 to 가 아주 먼 미래면 연도마다 Intl 을 365번 불러 사실상 멈춘다 — 한 번에 보는 구간 상한 `TZ_TRANSITIONS_SPAN_MAX_MS`(5년 · 지금 호출처는 400일 + 2일).
    **Y3**(2026-11-26 시험 위생 점검 4회차 · 재현 · 제품 결함 · 허용 쪽) 합 규칙 판정(`ownerGate` — 단계 사이에 양보)과 저장 사이에 잠금이 없어 운영자 요청 둘이 서로를 보지 못하고
    **둘 다 통과**했다(같은 서버에 매일 23:00 1시간 창이 있을 때 00:00 · 06:00 6시간 창을 동시에 만들면 각자 7시간 · 합치면 13시간인데 200 · 200 — 고치기 둘도 같다).
    억제를 늘리는 쓰기(만들기 · 고치기 · 재확인)는 `routes/api/bmMaint.js gateSerial` 한 줄에 서서 앞 쓰기가 저장된 뒤에 판정한다 — 줄 안은 이 노드의 파일 · 메모리만(네트워크 대기 없음 —
    법인 확인 같은 원격 조회는 줄 앞) · 실패해도 다음 차례는 돈다 · 끝내기 · 지우기는 줄 밖(억제를 줄이기만 한다).
    **Y3-2**(4회차 · 재현 · 허용 쪽) 고치기 · 재확인의 cur 는 줄 앞에서 읽는데 저장은 **보낸 rev** 로만 대조했다 — rev 는 쓰기마다 1씩 늘어 '다음 판' 을 미리 넣을 수 있어,
    재확인과 rev+1 고치기를 함께 보내면 고치기가 재확인 전 수명(곧 만료)으로 판정받고 재확인 뒤 수명(92일)에 저장됐다(200 · 200 · 차례대로면 403). 이제 보낸 rev 는 판정에 쓴
    cur.rev 와 같아야 하고 저장도 cur.rev 로 대조한다(`judgedRev` — 저장소 `revCheck` 하나 · 판정과 저장 사이의 어떤 쓰기도 409).
    회귀 `bmMaintRace`(실제 라우터 + 매 단계 양보 — 만들기 · 고치기 · 재확인 경합 + 다음 판 고치기. 수정 전 코드에서 만들기 · 고치기 실패 확인 · 재확인 줄 · judgedRev 를 각각 되돌린 변이도 실패).

- ⚠⚠ **베어메탈 사용률 점검 반복 7회차(기준판 cdd2e3d3c — 1~6회차 병합 판) — 점검 기록은 묶음별로 비운다 · 규칙 읽기 전용 표지는 쓰기 게이트와 같게**
  (`bmusage/maint/{runtime,partfaultHold}.js` · `bmusage/poller.js` · `routes/api/bmPerfOps.js`. 회귀 `server/test/bmUsageLoop7.test.js` · 변이 2건 잡힘). 점검: 새 에이전트(앞 회차 맥락 없음) · 확정 1 · 관찰 1 → 메인이 관찰을 확정으로.
  - **C1**(낮음 · 수정 전부터 — 3회차 남은 것 ①) 적용 기록 버퍼(`_cycle`)를 먼저 부른 쪽이 통째로 비웠다 — 파트 장애 폴러(10분)가 bmusage 주기 앞(noteApplied)과 끝(auditCycle) 사이에 끼면
    그 주기 끝 점검이 checked 0 · leak 0 → 수집 건강 ‘0 · 정상(0건 대조)’ ↔ 정비 창 패널 저장값 leak 1. 이제 `auditCycle({ group })` — 'cycle'(collect · alerts · focus — bmusage 주기가 비운다) ·
    'hold'(파트 장애 폴러) · 범위 없음은 전부(옛 호출 · 시험). 저장 결과도 묶음별(`leakBy`)로 두고 합친 값(`leak`)을 준다 — 한 묶음의 0 이 다른 묶음이 찾은 leak 을 덮지 않게(묶음만 나눴다면 새로 생겼을 회귀).
  - **①**(낮음 · 6회차 A1 뒤 표지) 알림 규칙 GET `readOnly` 가 조회 범위만 봐서 쓰기가 일부인 관리자 · 소유자에게 ‘시험 실행’ 이 열리고 누르면 403(writeScope partial) —
    `!isFullReadWriteScope` 를 더했다(쓰기 게이트와 같은 판정 · 편집은 이미 `settingsOwnerTier` 로 잠겨 있었다). 점검은 ‘설계 결정’ 으로 세지 않았으나 버튼 표지 ⟺ 실제 쓰기(2회차 원칙)에 어긋나 확정으로 바꿨다.
  - **재확인(반증 · 표준) 뒤 고친 것**(대상 3f5569adf): C1 · ① 닫힘(두 폴러 순서를 섞은 1,000판 — 잃은 기록 0 · 두 번 센 판 0 · 계정 9종 표지 ⟺ 실제 PUT · dry-run 불일치 0).
    **R1**(낮음 · ① 이 만든 문구 어긋남) 규칙 화면 괄호 ‘(범위가 지정된 계정은 자기 법인 예외만 봅니다)’ 가 readOnly 로 갈려, 쓰기만 일부인 계정(전 법인 예외를 받는다)에게도 붙었다 —
    응답 `scoped`(조회 범위로 걸렀는가)로 가른다. 범위 없는 `auditCycle()` 은 다른 묶음 기록을 가져가고 leakBy 를 비우므로 운영 코드는 모두 묶음을 준다(소스 스윕 — bmUsageLoop7).
    남은 것(설계 범위): 묶음 결과에 시한 없음(다음 그 묶음 점검까지 합에 남는다 · 화면은 n · last 만) · 공용 버퍼 상한 20,000 은 묶음 공용(쌓이는 경로는 못 찾음) · 업그레이드 때 첫 묶음 점검이 옛 합을 한 번 덮는다.
  - **관찰 · 세지 않음(근거)**: 400px bm-storage 서버 폼은 모달 안 가로 스크롤(격자 252 + 220px — 그리드 자식 min-width:0 규칙 위반 · 기존 · 막히는 흐름 없음) · 1440 bm-storage 서버 목록 표 41px 가로 스크롤(삭제 아이콘 반쯤 가림 —
    이 반복 밖 표) · 엣지 봉투 truncated 정제가 numOrNull 만(음수 · 소수 통과 — 정상 엣지는 도달 경로 없음) · 5회차 의심 ①(주기 DB 적재 단일 정지)은 **기각**(insertUsage 1,000대 × 장치 7: 최장 정지 9~23ms — 158ms 는 합계였다).

- ⚠⚠ **베어메탈 사용률 점검 반복 8회차(기준판 d08c323df) — 로그 보안 상위 목록은 종류마다 · 실행 버튼은 서버 표지 · 패턴 CSV 는 공용 가드**
  (`bmusage/logs/store.js` · `routes/api/{bmWriteGate,bmUsage,bmPerfOps}.js` · 웹 `BmSnapshotTab` · `BmFocusTab` · `bmLogsText.js`. 회귀 `server/test/bmUsageLoop8.test.js` · 웹 `bmLogsText.test.jsx` · 변이 2건 잡힘). 점검: 새 에이전트 · 확정 2 · 개선 1.
  - **F1**(낮음 · 7a 단계부터) 보안 패널 상위 목록 조회가 모든 종류를 한 문장(`GROUP BY kind, item … LIMIT 400`)으로 잘라, 많은 종류(스캐너의 fail_user — 시간마다 상한 20 × 24시간)가 다 채우면
    sudo · 계정 변경 실행자 목록이 비었다(합은 4 · 1 인데 화면 ‘4 · —’). 이제 종류마다 상위 secTop(PK 앞부분 + kind · 집계 함수 하나 — perf-db).
  - **F2**(낮음 · 2회차 E2 와 같은 꼴) 데모 계정에 ‘진단 스냅샷 실행’ · ‘집중 모니터링 시작’ 이 열리고 누르면 403(denyDemoGuest) — GET 이 쓰기 범위(writable)만 실었다.
    `BM_ACTIONS` 에 snapshotRun · focusStart(데모 · 역할) · GET 응답 `actions.run` · `actions.start` · 웹은 표지로 연다(표지가 없는 구버전 응답은 예전처럼 역할) · 데모는 이유 한 줄.
  - **I1**(낮음 · 판정 복제) 로그 패턴 CSV 만 자체 csvCell 사본을 써 앞 탭 · CR 가드가 빠졌다(journald 식별자 ‘탭 + =…’ 가 unit 칸에 그대로 — 실제 journald · 엑셀 동작은 추정) → 공용 `util/csv.js toCsv`.
  - **의심 · 세지 않음**: 엣지 봉투 logsTruncated 를 표시하는 곳 없음(성능 항목을 다 뺀 뒤에도 8MB 를 넘어야 — 지금 규모에서 닿지 않음 · 미실측) · 비관리자 응답의 수집 계정 uid · 그룹(설계 범위) · 'Invalid user ' 500자 줄 2만 개 분류 1.3초(줄 길이 비례 · 256줄마다 양보 — ReDoS 아님).

- ⚠⚠ **베어메탈 사용률 점검 반복 9회차(기준판 15ac5e53a) — 스냅샷 프로세스 사용자 이름 가림 · 데모 KPI 경로 수**
  (`routes/api/bmUsage.js scrubSnapshot` · `mock/demo/baremetal.js demoPathCounts` · `bmusage/edgePull.js`. 회귀 `server/test/bmUsageLoop9.test.js` · 변이 2건 잡힘). 점검: 8회차 점검 에이전트 · 확정 1 · 개선 1.
  - **G1**(낮음 · 4단계 v2.923 부터) 진단 스냅샷 cpuTop · memTop · ioTop 의 user 가 비관리자(운영자 · 조회자 · 데모)에게 원문 — 8b 규약 ‘프로세스 사용자 이름은 관리자 판본만 원문’(Top-N 은 토큰 · 집중 표본은 칸 없음)과
    어긋났다(‘가림은 그 값이 실리는 응답 경로 전부에’). 이제 scrubSnapshot 이 같은 `maskedIdToken`(Top-N 과 같은 값 = 같은 토큰). 실행 응답 · 보관분 조회 둘 다 이 함수를 지난다.
    ⚠ 정정(10회차 K1): 처음 판은 ‘comm 안 IPv4 도 가린다’ 고 적었으나 실제 파서 칸은 `name` 이라 이름 안 주소는 가려지지 않았다(시험이 합성 행을 썼다) — 10회차에서 고침.
  - **J1 — 10회차에서 되돌림(정정)**: 아래 수정은 어긋남을 칩 · 사용률 표 · CSV · 스냅샷 409 쪽으로 옮겼을 뿐이다(10회차 L1) — 지금 코드에는 없다. 원래 관찰(데모 KPI ‘OS 경로 0’ ↔ 신뢰 띠 ‘둘 다 15’)은 남은 것.
    (기록) 데모 KPI ‘OS 경로 0’ ↔ 경로 줄 · 신뢰 띠 ‘둘 다 15’ — 원인은 목 데이터: `demoPerfLatestRows` 가 시나리오 9종 중 8종에 OS 열(os_at)을 응답 단계에서 겹치는데
    KPI 는 대상 등록 경로(paths — 데모 17대는 iDRAC 만)를 셌다. `demoPathCounts` 가 같은 순위 · 같은 시나리오 표로 KPI os · both 도 응답 단계에서 겹친다(GET 주 조회 · 엣지 봉투 — paths 는 그대로: 스냅샷 · 집중이 SSH 를 시도하지 않게).
    실운영은 어긋나지 않는다(판정 코드는 목 경로에서 다르게 돌지 않는다 — coverageOf 는 같은 함수). 기존 범위 시험(bmUsage2550 — `const counts = allowed` 소스 고정)을 지키려 응답에는 `countsOut` 을 싣는다.
  - **관찰 · 세지 않음**: 데모 수집 건강 ‘피크 창 대상 없음’(실제 SSH 수집 대상만 센다 — 설계 · 문구만) · 목표선 상태가 유효 주기 비율을 보지 않음(같은 줄에 ‘1/1주기 · 결측 8,639주기’ 를 밝힘) ·
    스냅샷 · 집중 탭은 GET 실패 때 역할로만 실행 칸을 연다(기존 시험이 고정한 결정) · 8회차 F1 종류별 조회 비용 7일 38ms(예전 15ms — 응답 캐시 뒤).

- ⚠⚠ **베어메탈 사용률 점검 반복 10회차(마지막 · 기준판 34f0dfbd9) — 프로세스 행 가림 하나 · 스냅샷 실행 표지에 OS 경로 · 데모 KPI 겹침 되돌림**
  (`routes/api/bmProcScrub.js`(새) · `routes/api/{bmUsage,bmPerfOps,bmWriteGate}.js` · `bmusage/snapshot/run.js snapshotOsPathIssue` · 웹 `BmSnapshotTab` · `bmWriteText`. 회귀 `server/test/bmUsageLoop10.test.js` · `bmUsageLoop9` G1 입력을 실제 파서 출력으로).
  점검: 새 에이전트 · 목 서버(인증 켬) + Chromium 3계정 × 1440/400 · 실제 중앙 ↔ 엣지 HTTP 왕복(자기 등록) — 확정 1 · 개선 2.
  - **K1**(낮음 · 9회차 G1 수정이 실제 데이터에 닿지 않음 — 정정) 파서(parsePsLine · iotop)가 만드는 칸은 `name` 인데 9회차는 `comm` 만 가려, 이름 안 IPv4 가 비관리자 스냅샷에 원문(화면 ‘프로세스(이름)’ 칸에서 재현).
    같은 꼴이 집중 표본(focus/run.js snap.cpuTop · ioTop) · 기간 비교 procs.rows 에도 있었다. 이제 `bmProcScrub`(scrubProcRow · scrubProcDeep — name · comm 은 IPv4 토큰 · user 는 Top-N 과 같은 토큰)를 세 경로가 함께 쓴다.
    한계: 등록부 호스트 이름 matcher 는 쓰지 않는다(IPv4 패턴만 — 같은 응답의 dmesg · ss 가림과 같은 수준).
  - **재확인 K1b**(낮음) 집중 모니터링 ‘원인 후보’(focus/summary.js — 표본 name 을 그대로 옮긴다: 단건 · 목록 summary.candidates · 함대 candidate)의 이름 안 IPv4 가 비관리자에게 원문 —
    `PROC_KEYS` 에 candidates 를 더하고(scrubProcDeep) 함대 목록 candidate(문자열)도 scrubIp. 재확인: scrubProcDeep 은 cpuTop · memTop · ioTop · candidates 배열 안만 바꾼다(세션 name 등 그대로) ·
    엣지 paths 'os' ⟺ 엣지 실행 osHost 는 같은 조건(targets.js — osSsh ∧ osEntry) · 엣지 대행 표지는 마지막 인출 봉투 기준(다시 가져오기 전까지) · osHost.authError 는 표지에 없음
    — **둘 다 다음 작업(2026-11-19) ⑥에서 고침**(아래 절: 표지 auth-unresolved · 엣지 근거 시각 한 줄 · 봉투 시점 기준이라는 사실 자체는 그대로).
  - **L2**(낮음 · 실운영 포함) OS 경로가 없는 서버에도 스냅샷 실행 칸이 열리고 누르면 409 no-os-path — 표지 = 데모 · 역할(bmGate) ∧ 실행과 같은 판정(`snapshotOsPathIssue` — 엣지 대행은 봉투 paths 'os') ·
    `WRITE_WHY` 에 'no-os-path'(웹 문구 1:1) · 웹은 역할이 아닌 이유를 한 줄로.
  - **L1**(낮음 · 데모만) 9회차 J1 이 어긋남을 옮겼을 뿐 — 되돌렸다. 모든 표시(KPI · 칩 · 표 · CSV · 띠 · 상세 머리)를 맞추려면 데모 대상의 표시 경로를 한 규칙으로(예: 데모 합성 OS 경로 표지) 정해야 한다 — **다음 작업(2026-11-19) ④에서 고침**(아래 절).
  - **의심 · 세지 않음**: 엣지 응답 16MB 초과 때 사유가 ‘응답 형식이 다릅니다’(공용 central/edgePull.js 가 상한 오류 문장을 버림 · 엣지가 8MB 로 줄여 기본값에서는 닿지 않음) ·
    봉투 행 시각(os_at · idrac_at · ts)을 수신 시각으로 자르지 않음(읽는 웹 없음) · 대상 · 행 정제가 아는 필드 목록이 아니라 칸 수 상한(가짜 엣지의 ‘password’ 칸이 관리자 응답에 — 화면에는 안 그림) ·
    엣지 ↔ 법인 대조 없음(설계 범위) · 창이 없을 때 정비 창 문구. — 앞의 셋은 **다음 작업(2026-11-19) ⑤에서 고침**(아래 절) · 엣지 ↔ 법인 대조 · 정비 창 문구는 남은 것(설계 범위).

- ⚠⚠ **결정 반영(2026-11-19 · 사용자 결정 3건 — 모두 권장안 · 기준판 266a350dc) — 소유자 조회 · 정비 창 소급 · 보존 축소**
  (`routes/admin/shared.js requireSettingsOwner` · `routes/auth.js ownerFields`(주석) · `bmusage/maint/judge.js effectiveOccurrences` · `routes/api/bmMaint.js`(born 표지) ·
  `bmusage/settings.js retentionShrink` · `routes/api/bmUsage.js` 설정 PUT · 웹 `BmUsage.jsx` · `bmWriteText.js retentionOwnerNote`. 회귀 `server/test/bmUsageDecideGa.test.js` ·
  웹 `bmDecideGa.test.js` · 정정 `bmUsageLoop6x` A1 ① · `bmUsageLoop2` R1 · `bmUsageLoop3Edge` ① · `audit2633` ② · `rebut83` · 변이 6건 모두 잡힘.)
  - **① 소유자 GET 도 조회 ∧ 쓰기 전체(보안)**: `requireSettingsOwner` 는 모든 메서드에서 `isFullReadWriteScope`(던지면 거부) — 상세 `docs/rules/security-api.md` 6회차 A1 '결정'.
    재현(기준판): 쓰기 vcA 소유자가 소유자 GET 17개(실제 라우터 전수 — 게이트 태그 kind 'settingsOwner')와 비밀 포함 내보내기 8개를 200 으로 받았다 → 403(`SETTINGS_OWNER_WRITE_SCOPE_REASON` — '조회 · 변경').
    등급 질의(`isOwnerTier` — 8a 정비 창 · 7b 묶음 행)는 그대로 · `/auth/me settingsOwnerTier` = 그 GET 의 판정(계정 넷 대조).
    화면: 설정 메뉴는 `isSettingsOwner` 라 그대로 보이고 소유자 화면을 열면 `ErrorBox` 권한 안내. 엣지 배포 화면(AgentDeploy · BulkDeploy)의 중앙 토큰 조회는 403 을 삼켜 '중앙 미설정' 으로
    보인다 — 비소유자 관리자에게는 예전부터 같은 모양이었다(이 결정으로 쓰기 일부 소유자도 같아진다 · 고치지 않음 — 남은 것).
  - **② 정비 창 지난 구간은 만든 시각부터**: `effectiveOccurrences(…, { history: true })`(coverIntervals — ⑤ 분모 제외 · 용량 · 저활용 · 베이스라인 · 음영 · 변경 묶음 ·
    `/maintenance/occurrences`)가 **만든 시각(at) 전 발생은 빼고 걸친 발생은 그 시각부터**(born 표지) — 묘비의 '지운 시각까지' 와 대칭. 재현(기준판): 지금 만든 매일 창이 지난 31일 32구간을 덮었다 → 0.
    만든 시각은 고치기에도 유지(`store.editWindow at: cur.at`) · 배포본도 싣는다(deploy SEND_FIELDS · normalizeWindow · bareWin) — 엣지 왕복 대조 `bmUsageLoop3Edge` ①(만든 시각에 걸친 W4 가 엣지 · 중앙 모두 T0 부터).
    일회 창도 같은 규칙(시작이 지난 일회 창은 끝이 지금 뒤면 만들 수 있다 — 만든 시각부터만 지난 구간). 만든 시각을 모르면(형식 밖 · 옛 꼴 — numOrNull null) 자르지 않는다(예전 그대로).
    **바꾸지 않은 것**: 지금 판정(activeOccurrence · maintStateFor — 만들자마자 진행 중인 발생의 억제는 예전처럼 그 발생 시작 기준) · 합 규칙(coverSteps — 미래 판정이라 history 를 쓰지 않는다) ·
    창 상태의 last(목록 응답 — 화면은 정렬 열쇠로만 쓴다 · history 가 아니다) · history 열쇠(historyRecency — 끝 기준이라 시작을 자르는 것과 무관).
  - **③ 보존 줄이기는 설정 소유자 등급**: 설정 PUT 이 `settings.retentionShrink`(저장과 같은 꼴 — 빈 값 · 0 은 미지정 · 중앙 배포 사본이 있으면 배포 키는 저장하지 않음 · store 키 단위 겹침 · 정규화)로
    **저장된 값보다 줄어드는 보존 칸**을 찾고, 있으면 `settingsOwnerGradeDenial`(isOwnerTier 와 같은 하나)이 아니면 403 `retention-owner`(fields · requiredOwner — 아무것도 저장하지 않는다 · 같은 요청의 법인 칸 포함).
    보존 칸 = rawRetentionDays · dailyRetentionDays + **store 의 rawDays · hourlyDays · devRawDays · devHourlyDays**(같은 PUT 으로 바뀌는 보존 — 원시 실효 보존은 min(store.rawDays, rawRetentionDays)라
    store.rawDays 를 줄이는 것은 같은 값을 다른 칸으로 줄이는 것). 늘리기 · 같은 값은 그대로(전체 범위 관리자). 범위 계정은 전역 값을 이미 버린다(ignoredGlobal — 403 이 아니다).
    **못 읽으면 거부 쪽**: 설정 파일 손상 중 확정 저장(confirmDefaults)은 지금 값을 몰라 줄어듦(['unknown'])으로 본다 · 서비스 점검 '기본값으로 확정' 도 소유자 등급(`_localErr` ownerOnly — checksLogs 확정 라우트).
    재현(기준판): 비소유자 전체 범위 관리자가 원시 90 → 7 · 롤업 1825 → 30 · store.rawDays 30 → 7 을 200 으로 저장했다.
    화면: 보존 칸 아래 표지 '보존 기간 줄이기는 설정 소유자만 …'(전역 값을 저장할 수 있는 비소유자에게만 · 중앙 배포 중이면 칸이 잠겨 말하지 않는다) — 표지는 /auth/me settingsOwnerTier
    (requireSettingsOwner 를 그대로 부른 값 — 전역 값을 저장할 수 있는 계정에서는 이 판정과 같은 답 · 웹은 줄이는지 비교하지 않는다). 저장이 실패하면 숫자 칸을 저장된 값으로 되돌린다(예전에는 입력값이 남았다).
    **다른 경로 전수**: 백업 복원(설정 소유자 등급 — 이미) · 알림 규칙의 Top-N · 집중 · 변경 · 로그 보관(perf-rules PUT — 이미 소유자 등급) · 스냅샷 보관(상수) ·
    **엣지 배포 — 재확인 N1(중간 · 실측 삭제) → 결정(2026-11-19 사용자 '세 경로도 소유자 등급' · 권장안)**: 원시 · 롤업 보존은 배포 키(DISTRIBUTED_KEYS)라 중앙 설정 PUT 의 줄이기는
    위 판정으로 막히지만, **배포를 켜고 끄는 동작**(`PUT /tools/bm-usage/distribute` 켜기 · 끄기 · 제외 · `/distribute/edge` 중앙 켜기 · 해제 · 배포 파일 기본값 확정)은 엣지의 실효 보존을
    중앙 값 ↔ 엣지 로컬 값으로 바꾼다 — 엣지 `bmUsageConfigPull` 적용 · 해제 → 다음 정리 틱(`poller.js pruneTick` → usage_daily · usage_history 청크 DELETE · 월 파일 삭제).
    재현(반증 재확인 — 실제 applyCentralBmUsage · clearCentralBmUsage · pruneTick): 엣지 로컬 3650일 · 6행에서 켜기(중앙 1825일) 3행 삭제 · 끄기(중앙 1825 → 로컬 400일) 5행 삭제.
    **정정**: 처음 이 절은 '엣지 로컬이 더 길면 줄어든다' 한 방향만 적었다 — 끌 때 로컬이 더 **짧아도** 줄어든다. 중앙은 엣지 로컬 보존을 모른다(봉투에 없다) → '모르면 거부 쪽' 으로
    세 경로 모두 설정 소유자 등급(③ 과 같은 판정 `settingsOwnerGradeDenial` — 라우트 `distOwnerOnly` 403 `distribute-owner` · 판정이 던지면 거부 · `_distErr` ownerOnly).
    전체 범위 게이트(fleetOnly — 조회 ∧ 쓰기 전체)는 그대로 먼저 본다. 화면 표지는 GET `distribution.canEdit`(같은 판정) — 웹 `bmUsageDistText.distCanEdit` 가 배포 켜기 · 제외 · 다시 확인 · 해제 칸과
    엣지 표의 중앙 켜기 버튼(edgeOnView canManage)을 닫고 비소유자에게 `DIST_OWNER_NOTE` 한 줄(표지가 없는 구버전 응답은 예전처럼 연다 — 서버가 다시 막는다).
    대가(사용자 승인): 소유자가 아닌 전체 범위 관리자는 엣지 수집을 중앙에서 켤 수 없다(현황은 본다). 정정 시험: `bmUsageLoop2` R1(adm 배포 끄기 → 403) · `bmUsageEdgeOn2927`(adm 을 소유자로) ·
    `audit2633` ②(배포 파일 확정 OWNER_ONLY) · 웹 `bmUsageEdgeOn2927`(canManage 소스). 변이 4건(두 라우트 게이트 · canEdit · ownerOnly) 모두 잡힘.
  - **재확인 N2(낮음) — 세션 보안 소유자 경고 = 게이트 판정**: `opsSettings.scopedOwnerWarnings` 가 조회 범위만 봐서 **쓰기 범위가 일부인 소유자**를 경고하지 않았다(① 뒤 그 계정은 소유자 GET · 쓰기
    모두 403 — UI 목록이 그런 계정뿐이면 '소유자는 있는데 아무도 설정을 못 연다' 가 경고 없이 성립). `isFullReadWriteScope` 하나로 판정 · 사유 `SETTINGS_OWNER_WRITE_SCOPE_REASON` · 던지면 경고.
    회귀 `bmUsageDecideGa` ①(경고 ⟺ 소유자 GET 403 대조) · 변이 잡힘.
  - **재확인 S3(시험 빈 곳)**: `at` 키가 **없는**(undefined) 창이 지난 구간에서 사라지지 않음을 고정(예전 시험은 at: null 만 — `Number(null)=0` 이 같은 답이라 `Number(w.at)` 변이가 살았다).
  - **의심(세지 않음 — 다음 점검 후보)**: ~~at 이 미래 시각이면(엣지 · 중앙 시계 차) 진행 중 발생의 앞부분이 지난 구간에서 빠진다~~ → **2026-12-17 고침**(아래 '11-20 남은 의심 정리' 절 ②) ·
    업그레이드하면 기존 창의 지난 구간도 소급해 줄어든다(SLO · 용량 · 저활용 수치 · 베이스라인 — 의도된 결과) · 중앙 v3.29.1 과 새 엣지 공존 동안 두 쪽 지난 구간이 다를 수 있다.

- ⚠⚠ **다음 작업(2026-11-19) — 데모 표시 경로 · 엣지 봉투 정제 · 스냅샷 표지**(그룹 B · 기준판 266a350dc — 사용자가 고른 다음 작업 ④⑤⑥ · 회귀 `server/test/bmUsageNextGb.test.js` · 웹 `bmNextGb.test.jsx`).
  - **④ 데모 표시 경로 한 규칙**(데모만): 성능 겹침(`demoPerfLatestRows`)이 OS 열을 싣는 시나리오 8종의 데모 대상에 **서버 한 곳**(`mock/demo/baremetal.js demoDisplayTargets` — `poller.currentTargets` 의 mock 갈래)이
    표지 `demoOs` · `pathsShown`(등록 경로 + 'os') · `missingShown`([] — 그 대상은 iDRAC 경로가 있어 누락은 OS 사유뿐)을 싣는다. 시나리오 순위는 `demoScenarioMap` 하나(겹침 · 표지 · 시드가 같은 표).
    KPI(counts — `targets.pathCountsOf`: 표시 경로가 있으면 그것으로 센다 · 대상 해석 · 범위 계정 갈래 · 엣지 봉투 counts 가 같은 함수) · 장비 종류 칩 · 사용률 표 경로 칸 · CSV 수집경로 · 각주(웹 `shownPaths` · `shownMissing` — 서버 값을 고르기만)가
    같은 값을 읽고, 신뢰 띠 · 상세 머리(행 os_at)와 맞는다. **대상 paths · osHost 는 바꾸지 않는다**(SSH 시도 0 — 시험이 고정). mock 이 아니면 입력 그대로(같은 배열 · 표지 0).
    스냅샷은 **합성하지 않고 닫는다**: `snapshotOsPathIssue` 가 `demoOs` 대상에 'demo-target'(표지 · 실행 409 · 웹 문구 ‘데모 합성이라 스냅샷은 실행하지 않습니다’). 근거 — 데모 계정은 역할 표지(demo)로 먼저 닫히고,
    합성 결과를 보관 DB · 하루 상한 경로에 넣는 데모 전용 길을 새로 만들 이유가 없다(집중처럼 분 표본을 합성하는 기능과 달리 스냅샷은 사람이 누르는 원격 명령이다).
    **남은 것**: 데모 집중 모니터링은 iDRAC 만 시나리오(2대)도 OS 값을 합성한다(`focus/run.js` sess.demo → hasOs) — 표시 경로와 어긋나지만 이번 범위(KPI · 띠 · 칩 · 표 · CSV · 상세 머리 · 스냅샷 표지) 밖이라 두었다.
    누락 점검(7b onboard/missing.js)은 내부 `missing` 을 그대로 본다(데모 표지는 응답 표시 전용).
  - **⑤ 엣지 봉투 정제**(엣지 수신 계약 — `docs/rules/edge.md` 같은 날짜 절): (a) 행 `ts` · `os_at` · `idrac_at` 을 수신 시각으로 자르고 원본은 `atRaw`(피크 시각은 예전처럼 `peakAtRaw`) —
    소비처(법인 사용량 · 통합 인벤토리 · CPU 최신값)는 snapAt 으로 한 번 더 자른다(멱등) · 행 os_at 을 읽는 중앙 화면은 없다(성능 항목의 osAt 은 bmPerfSanitize 가 이미 자름).
    (b) 대상 · 행은 **아는 필드 표**(`bmusage/publicFields.js` PUBLIC_TARGET_SPEC · LATEST_ROW_SPEC)만 — 모든 수치 열은 수로(예전 기존 9열 ‘원시값 그대로’ 계약을 바꿈 · 시험 audit2604a · bmPerf2919 갱신) ·
    모르는 칸은 버리고 `sanitizeUnknown` 으로 센다 · 없는 칸은 없는 채로(구버전 엣지). (c) 수신 상한 초과는 kind `too-large`(공용 사다리).
  - **⑥ 스냅샷 실행 표지**: (a) `osHost.authError`(키 · 공통 계정 참조 미해석)를 표지 why `auth-unresolved` 로 — 실행과 같은 함수(`snapshotOsPathIssue`) · `SNAPSHOT_CODE_STATUS` 409(예전 표에 없어 200 ok:false 였고
    웹은 ‘SSH 오류’ 문장에 사유를 숨겼다) · 결과 사유 줄을 보인다 · 중앙의 엣지 스냅샷 정제 code 표를 `SNAPSHOT_CODES` 하나로(예전 사본에 auth-unresolved 가 없어 ssh-error 로 바뀌었다).
    엣지 대행 대상은 공개 대상 판정 `snapshotPublicPathIssue`(demoOs · paths · `osAuthUnresolved` — publicTarget 이 osHost.authError 로 만드는 참 · 거짓 · 사유 글은 싣지 않는다) — 시험이 `snapshotPublicPathIssue(publicTarget(x)) === snapshotOsPathIssue(x)` 를 대조.
    게이트(`snapRunGateOf`)에는 판정 사본을 두지 않는다(라우트가 두 함수를 넘긴다). (b) 엣지 대행 GET 보관분에 `pathBasis { via:'edge', at: 보관분 snapAt }` — 화면이 ‘실행 칸은 엣지 보관분(시각) 기준 · 엣지에서 OS 계정을 바꿨다면 ‘지금 가져오기’ 뒤에 맞습니다’ 를 한 줄로.

### v3.50 물리서버 운영(설계 docs/design/bm-feature-proposals ⑩ ⑥ ⑤ ⑫ ④ · 구현 기록 §12)

- **⑩ 건강 점수**(`server/src/bmcheck/health.js` — 판정 코어 하나): 100 에서 **감점 합산**(시안대로 · Dell 의 ‘가장 큰 감점 하나’ 방식이 아니다 — 사용자가 바꿀 수 있는 결정). 입력은 목록이 이미 가진 판정뿐(부품 장애 수 · v3.45 `chk`) — 새 수집 없음.
  **못 읽은 항목은 감점하지 않고 따로 센다**(`u` · `uk`). **점수는 견준 항목이 `HEALTH_MIN.judged`(2)개 이상이고 볼 항목의 절반 이상일 때만** — 아니면 ‘판정 못 함’ + 견준 사실(`d` · `z`)만
  (반증 B1: 부품 장애 0건 하나만 견준 서버가 목 550대 중 469대 ‘100 · 양호’ 였다). 갈림(split)은 **견준 줄이 있을 때만**(`fwj` · `biosj` > 0) 견준 것(반증 A1 — 판정 함수는 견준 줄 0 이어도 split 을 낸다).
  펌웨어 감점은 **뒤처짐만** — 순서를 모르는 ‘다름’(`differ` · `fwd`)은 감점하지 않는다(점검 화면은 ‘다름’ 그대로 · 반증 B8). 보증 감점 줄은 상태(끝남 · 곧 끝남)를 싣는다.
  **보안 권고는 점수에 넣지 않는다**(따로 보인다 — 화면 머리 문구가 밝힌다). 화면은 견줌 · 모름을 서버 값(`hs.z` · `hs.uk`)으로만 그린다(웹에서 다시 판정하지 않는다).
  감점 크기 · 경계 · 조건(`HEALTH_RULES` · `HEALTH_BANDS` · `HEALTH_MIN`)은 목록 응답 `check.health` 로 화면에 준다. 1440px 표는 ‘부품 장애’ 칸 아래 줄 · 400px 카드는 점수가 있을 때 배지.
- **⑥ 위치 LED**(`server/src/idrac/ledState.js`): 보이기만 — on · blink · off · ''(못 읽음 — 꺼짐이 아니다). 이 노드는 인벤토리 `system.indicatorLED`, 수집 서버 서버는 축약 · 정제 화이트리스트 짝
  (`collector/compactInv.js` ↔ `remoteInventory.js INV_SHAPE.system` — 빠져 늘 못 읽음이었다: 반증 A5), 엣지 서버는 함대 push `led`(중앙 `ledStateOf` 로 다시 정제 · 검증된 이름만 · `/hw` 는 요약이 없어도 싣는다).
  **켜기 · 끄기는 없다**(화면 문구도 출시 약속을 하지 않는다). → **v3.52 정정**: 원격 전원 설정을 켠 포탈에서는 ‘원격 전원 · 위치 LED’ 구역에서 켜기 · 깜빡임 · 끄기를 한다(아래 v3.52 절). 의존 방향: `idrac/*` 는 `bmcheck/*` 를 가져오지 않는다.
- **⑤ 하드웨어 이벤트 로그**(`server/src/idrac/hwLog.js` · 라우트 `GET /tools/bm-folders/hwlog` · 엣지 `GET /api/collector/bm-hwlog` · 중앙 `central/bmHwLogPull.js`):
  SEL 만. 읽기는 디스크 분석의 `readSel` 을 고르기만 바꿔 다시 쓴다(`pick` · `eventsMax` · `pagesMax` · **`tailFirst`** — 기본값은 그대로). 쪽 상한(1,000건)을 넘고 장비가 **오래된 것부터** 주면
  첫 쪽 뒤 끝쪽(가장 새 기록)으로 건너뛰고 건너뛴 수를 `gap` 으로 밝힌다(반증 A10 — 정렬을 모르면 건너뛰지 않고 ‘가장 새 기록이 빠졌을 수 있다’ 고 쓴다). 장비 시한 30초는 세션을 끊는다.
  **주 iDRAC 폴러가 인증 실패로 멈춘 서버는 장비에 묻지 않는다**(`auth-stopped` · `idracAuthStopFor` — 디스크 분석 수동 점검과 같은 판정 · 반증 A13).
  **그 서버를 수집하는 노드가 읽는다**(`hwLogSourceOf` 순수 함수). 같은 서버는 잠깐 합친다(중앙 `trendOnce` · 엣지 `_hwlogMemo` — 화면 문구에 주기 숫자를 박지 않는다). 브라우저 요청은 60초 · 재시도 0(서버 시한보다 길게).
  화면은 **단추로 읽는다**. 가림(`maskHwLogText`)은 알려진 꼴만: IPv4(낱말에 붙어도 · 옥텟 0~255 · 앞자리 0 없음 — ‘7.00.00.00’ 판 번호는 그대로) · IPv6(대괄호 · 영역 포함) · MAC · 글자가 든 FQDN ·
  ‘for/using/user 계정 from’ 꼴 계정 · 서비스 태그(원문 위 대소문자 무시 정규식 — `İ` 같은 글자로 위치가 어긋나지 않게). 화면은 전체 범위 관리자 판본만 원문 · 엣지 실패 사유도 그 판본만.
- **⑫ 제조사 케이스**(`bm-cases.json` · `bmcheck/store.js upsertCase` · `removeCase`): 포탈은 접수하지 않는다. **서비스 태그 + 법인**으로 묶는다(같은 태그가 다른 법인 서버로 나타나도 남의 법인 케이스를 읽거나 고치지 못한다 —
  다른 법인 · 다른 서버의 id 는 404 · 반증 A2). 쓰기 · **끝난 케이스 지우기**(`POST /tools/bm-folders/cases/delete` — 상한 5,000 건이 차면 지울 길이 없었다: 반증 A11) = admin/operator · 데모 아님 ·
  그 법인 쓰기 범위(조회 밖 404 → 쓰기 밖 403) · 감사. **접수 자료 묶음은 제조사에 보내는 파일이라 기록 글자를 판본과 관계없이 가린다**(LC 로그 로그인 실패 문구에 계정 · 주소 — 반증 A3) ·
  계약 번호는 전체 범위 관리자만 · **못 읽은 것은 null + `unread` 이유**(빈 목록 = 읽었고 없음 — 반증 B6) · 부품 장애는 수집 주체(agent) · 태그로 SQL 에서 고른다(`partfault/db.js openFaultsOfDevice` — 반증 A14).
- **④ 보안 권고**(`bm-advisories.json` · `bmcheck/advisory.js`): 표는 **사람이 확인해 올린 것**(포탈은 인터넷에서 가져오지 않는다 · 권고 번호를 코드에 박지 않는다). 상태: no-table(대조 안 함) · no-fw ·
  **unmatched**(맞는 권고 줄 없음 — 안전하다는 뜻이 아니다) · **unknown**(맞는 줄이 모두 순서 모름) · clear · hit(반증 B2). 섞인 줄은 ‘모름’ 으로 센다(반증 A6) · 걸린 수는 자르기 전 `total`(반증 A7) ·
  CSV 의 심각도 · 종류 · 머리글은 `Object.hasOwn` 조회(원형 열쇠가 오류 줄이 되지 않던 것 — 반증 A8) · 오류 번호는 **표의 행 번호**(반증 A12). 올리기 = 검증 → 적용(같은 판정 · 미리본 표와 다르면 409 ·
  실패 뒤 다시 검증) · 머리글만 있는 파일은 ‘표 비우기’(묻고 적용). 목록에 ‘보안 권고 N’ 빠른 거르기(표가 있을 때만 — 반증 B3).
- 회귀: `server/test/bmOps350.test.js` · `server/test/bmHwLogRoundTrip350.test.js`(실제 collector ↔ pull 왕복 · 끝쪽 읽기) · 웹 `bmFolders/bmOps350.test.jsx`(구역은 `initial` 로 응답별 렌더).
  반증 2인(A 서버 15건 · B 화면 17건) 결과와 반영은 `docs/rules/audits.md` ‘v3.50 물리서버 운영 반증’.

### v3.51 부품 수명 지표 · 알림 단계 올리기(설계 docs/design/bm-feature-proposals ⑧ ⑪ · 구현 기록 §13)

- **⑧ SSD 잔여 수명**(`server/src/idrac/partLife.js` — 판정 코어 하나): Redfish Drive 표준 속성 `PredictedMediaLifeLeftPercent`(인벤토리가 디스크마다 이미 GET 하는 응답 — **추가 요청 0**).
  0~100 의 수만(아니면 null — 0 이 아니다). SSD 판정은 `mediaKindOf` · `isSsd` 하나(하드웨어 요약도 이것 — 두 벌이면 요약의 ssd 수와 수명 n 이 어긋났다: 반증 A14).
  **매체 빈칸 디스크는 SSD 로도 HDD 로도 세지 않는다**(화면은 ‘SSD 없음’ 대신 ‘SSD 로 확인한 디스크 없음 · 매체를 모르는 디스크 N개’).
  표지: 낮음 = `LIFE_LOW_PCT`(10) 이하 · 같은 서버 · 같은 모델 SSD 가운데값보다 `LIFE_PEER_GAP`(20)%p 이상 낮음(비교할 다른 SSD 가 `LIFE_PEER_MIN`(2)개 이상일 때만). 90일 추세는 이력 저장소가 없어 내지 않는다.
  요약 `disk.life {n, read, min}` 는 **줄 상한과 관계없이 전부에서** 센다(반증 A15) · 중앙 정제는 read ≤ n · 범위 밖 min null · 구버전 엣지는 키 없음.
  **엣지 축약 ↔ 중앙 정제 화이트리스트 짝**(`collector/compactInv.js` ↔ `remoteInventory.js INV_SHAPE.disks` 의 `lifeLeftPct`): 읽었으나 값 없음은 null 로 싣고, **읽기 전 판 인벤토리(키 없음)는 싣지 않는다** —
  상세 줄의 `stale` 이 ‘수명 값을 읽기 전 판의 인벤토리’ 와 ‘장비가 값을 주지 않음’ 을 가른다(반증 B7).
- **⑧ 메모리 교정 오류 경고**(`memCeOf` · `/hwlog` 응답 `memCe`): 장비가 DIMM 별 교정 오류 **건수**를 주는지 확인하지 못해, SEL 의 **교정 오류 경고 기록 수**를 슬롯별로 센다(오류 건수 자체가 아니다 — 화면이 밝힌다).
  문구는 ‘correctable · corrected’ **바로 뒤에** (memory)(ECC) error 가 와야 한다(설정 문구 ‘… error corrected after reboot’ 를 세지 않게 — 반증 A19) · ‘uncorrect’ 는 뺀다.
  슬롯: Dell `DIMM_B3` · `DIMM.Socket.B3` → B3 · HPE ‘Processor 1, Memory Module 3’ → P1-M3 · 모르면 `unknownSlot`(슬롯 상한 64 를 넘은 것도 거기로 — 반증 S4).
  **`covered`(지난 30일을 다 셌다)는 장비가 준 것을 다 읽었고(멈춤 · 건너뜀 없음 · 전체 수 ≤ 읽은 수) 화면 줄이 기간을 덮을 때만** — 일부만 읽었으면 0 을 ‘없음’ 으로, 건수를 ‘30일 건수’ 로 쓰지 않는다(반증 A9 · B8).
  세기는 가리기 전 원문에서 · 이 노드 서버는 인벤토리 DIMM 위치로 0 인 슬롯도 줄로.
- **⑪ 알림 단계 올리기 · 당직**(판정 순수 `server/src/partfault/escalation.js` · 실행 `escalationRun.js` · 설정 `partfault-escalation.json` · 진행 기록 `partfault-escalation-state.json`):
  **기본 꺼짐 · 중앙만**(엣지는 부품 장애를 판정하지 않는다 · `centralUrl` 이면 시작하지 않는다) · 회차 주기는 `ESC_TICK_MS`(화면은 API `tickMs` 로 — 숫자를 박지 않는다: 반증 B10) · 재진입 가드 · 보내기는 순차.
  **시간은 그 장애를 정책 대상으로 처음 본 때부터 센다**(장애 시각이 아니다 — 켜기 · 정책 수정 · 상태가 정책 안으로 들어옴 · 다시 켬 직후 오래된 장애에 한꺼번에 보내지 않게: 반증 A2 · A5).
  열려 있는 동안은 정책 밖이어도 기록을 둔다(이상 ↔ 주의 왕복에 보낸 단계를 다시 보내지 않게 — 반증 A3) · 장비 키만 바뀐 같은 장애(같은 수집 주체 · 장비 id · 종류 · 부품)는 기록 · 확인을 이어받는다(반증 A4) ·
  꺼져 있어도 닫힌 장애의 기록은 지운다(다시 열린 장애가 옛 확인을 물려받지 않게).
  한 회차에 **가장 높은 지난 단계 하나**만 보낸다(낮은 단계는 ‘건너뜀’ 으로 적는다) · 한 회차 `ESC_SENDS_PER_RUN`(20)건 · 넘으면 다음 회차 · 기록 상한 `ESC_ITEMS_MAX`(5,000)을 넘는 장애에는 보내지 않는다(기록 못 하면 매 회차 다시 보내므로 — 반증 A7).
  **‘보냄’ 은 받는 곳 하나 이상에 갔다고 확인한 것만**(메일 `ok` · 채널 `deliveryOutcome === 'delivered'`) — 메일 꺼짐 · 시간당 한도 · 채널 실패 · 켜진 채널 없음 · 오늘 당직 없음은 ‘안 감’(fail)으로 적고 다음 회차에 다시,
  `ESC_RETRY_MAX`(3)번째면 그만둔다(give). 행 표지는 간 단계(`step`)와 안 간 단계(`tried` · `gaveUp`)를 가른다(반증 A8 · B1).
  **보내지 않는 경우**: 꺼짐 · 부품 장애 점검 꺼짐 · **데모(mock)로만 켜진 점검**(합성 장애가 실제 채널로 — 반증 S1 · poller.js v2.708 규칙) · 진행 기록 손상(보존 뒤 지금부터 셈)이나 **읽기 오류**(보낸 단계를 모르는 채 보내지 않는다) ·
  정비 창 보류 장비(`partfaultMaintHoldPeek`) · 확인함. 보내기 직전에 그 사이 확인됐는지 다시 보고, 회차 끝 저장은 그 사이 들어온 확인을 덮지 않는다(반증 A1).
  채널 억제 열쇠에 수집 주체를 넣는다(두 엣지의 같은 파트 키가 서로를 억제하지 않게 — 반증 A17).
- **⑪ 확인**(`POST /tools/part-faults/ack`): 도구 권한 · 운영자 이상(`writeRole`) · **전체 범위**(`fullScopeOnly`) · 데모 계정 아님(`canAck`) · 감사. 열쇠 `ackId` 는 키를 싣지 않는 HMAC(프로세스마다 비밀 — 재시작 뒤 옛 화면은 404, 사유가 재시작 가능성을 밝힌다)
  이고 입력에 수집 주체가 들어간다(다른 법인 같은 파트 키와 갈린다). **표지는 가리기 전 원본 행으로 만든다**(IP 로 등록한 장비의 비관리자 판본에서 열쇠가 어긋나 404 — 반증 P06).
- **⑪ 설정**(`GET/PUT /tools/part-faults/escalation` — 관리자 · 전체 범위 · 감사 · 데모 READ_DENY): 저장은 엄격 검증(조용히 고치지 않고 사유 — ‘정책 N · K단계’ · 한글 요일 · 메일 CR/LF · 공백 거절 ·
  수집 주체 이름에 쉼표 · 세미콜론 · 제어 문자 · 원형 이름 거절 · 64개 · 중복 메일은 지운 뒤 센다). 손상 · 모르는 판은 꺼짐으로 읽고 쓰기 409(보존). `enabledAt` 은 켜는 순간만 바뀐다.
  당직: 수집 주체(이 포탈 = '' · 엣지 이름 · 모두 = '*')마다 요일별 — **그 주체 표의 그 요일이 비면 ‘모두’ 표의 그 요일**(요일은 포탈 지역 시계 `localClock` — DAY_OFFSET_MIN · 기본 한국 시각 · 프로세스 시간대 · 법인 현지 시각이 아니다 — v3.52 디버깅 1회차).
  진행 기록은 상태 파일(`registerStateFile` · 복원은 지금 것 유지 `RESTORE_KEEP_CURRENT`).
- **⑪ 화면**: 1단계(지금 부품 장애 알림)가 나갔다고 단정하지 않는다(‘2단계 대기’ — 즉시 알림은 데모 · 상한으로 안 나갈 수 있다: 반증 B6) · 같은 수집 주체의 당직표가 겹치면 저장을 막는다(반증 B2) ·
  저장하면 부모 목록을 다시 읽는다(반증 B3) · 확인 결과는 그 행에(반증 B4) · 긴 확인자 이름은 말줄임(반증 B5) · 고친 칸은 지난 거절 사유를 지운다 · 저장 중 칸 잠금 · 바뀐 칸이 있으면 닫기 전에 묻는다.
- 회귀: `server/test/bmLife351.test.js` · `server/test/partFaultEscalation351.test.js` · 웹 `bmFolders/bmLife351.test.jsx` · `partFaultEsc351.test.jsx`(클릭 동작은 jsdom 이 없어 소스 꼴 + Chromium).
  반증 2인(A 서버 20건 · B 화면 15건 + 서버 4건) 결과와 반영은 `docs/rules/audits.md` ‘v3.51 부품 수명 · 알림 단계 반증’.

### v3.52 원격 전원 조작 · 위치 LED 켜기/끄기 · 장애 바로 받기(설계 docs/design/bm-feature-proposals ⑦ ⑥ ⑬ · 구현 기록 §14)

- **⑦ ⑥ 장비 상태를 바꾼다 — 기본 꺼짐**(`server/src/idrac/remotePowerSettings.js` · `bm-power.json`): 켜기 · 강제 동작 허용(강제 재시작 · 강제 끄기)을 따로 연다(켜기를 끄면 강제도 꺼진다).
  바꾸기 = 관리자 · 전체 범위 · **본인 OTP**(`ownOtpGate` — 인증이 꺼진 포탈은 통과) · 감사. 손상 · 모르는 판은 꺼짐 + 쓰기 409. **복원은 지금 것 유지**(`RESTORE_KEEP_CURRENT` KEEP_SWITCH — 백업이 OTP 없이 다시 켜지 않게).
- **⑦ 게이트 순서**(`routes/api/bmFolders.js` powerGate — 시험이 고정): 전원은 **전체 범위(조회 ∧ 쓰기) 관리자**(`fleetAdmin` — 설계 ⑦) · LED 는 운영자 이상 · 데모 아님 → 조회 밖 404 → 미분류 서버는 전체 범위 관리자만(반증 A13) → 그 서버 법인의 쓰기 범위 밖 403 → 꺼짐 403(`remote-power-off`) → 강제 동작은 허용 때만(`force-off`) →
  사유 4자 → **서버 이름을 그대로**(`confirm`) → 보낼 길 · 이 노드 진행 중(409) → OTP. 거절될 요청이 OTP 를 소모하지 않게 OTP 는 맨 끝(반증 A11). LED 는 OTP 없음(위치 표시만 바꾼다 · 같은 스위치 · 감사).
  감사는 **보내기 전**(‘… 요청’)과 결과 둘 다(반증 A12). 화면의 진행 중 잠금 · 마지막 결과는 서버 열쇠마다 모듈에 둔다(↑↓ 로 오가도 풀리지 않게 — 반증 B8).
- **⑦ 실행**(`idrac/power.js` runDeviceAction — 판정 하나): **그 서버를 수집하는 노드가 보낸다**(`hwLogSourceOf` — 이 노드 · 엣지 `POST /api/collector/bm-power` · 중앙이 법인 iDRAC 에 WAN 으로 붙지 않는다).
  장비가 알려 준 `ResetType@Redfish.AllowableValues` 안에서만(강제 재시작은 ForceRestart → PowerCycle) · 장비가 준 대상 경로도 꼴을 본다 · LED 는 `LocationIndicatorActive`(새 표준 — 깜빡임은 켜짐으로 · 밝힌다) 없으면 `IndicatorLED`(If-Match etag).
  **다시 보내지 않는다**(redfishSend 재시도 0 · 401 그대로 · 엣지 당김 재시도 0) · 장비 시한 `BM_POWER_DEVICE_TIMEOUT_MS`(5~30초 · 공용 `reqTimeoutMs`) < 엣지 당김 45초(최소 35초) < 브라우저 75초.
  시한 · 끊김 · 엣지 실패는 **‘닿았는지 모름’**(성공 · 실패로 단정하지 않는다) — 상태를 바꾸는 요청을 내보낸 뒤의 오류는 원인과 관계없이 ‘모름’(반증 A3) · 화면은 그 서버를 잠시 잠근다.
  **보내기 전에 장비가 알려 준 서비스 태그(Dell SKU · HPE SerialNumber)를 등록과 대조**해 다르면 보내지 않는다(`tag-mismatch` — 주소 재배정 · 반증 A5). 경로는 끝 슬래시(iLO 꼴)도 받는다(반증 A4). ‘받음’(2xx)은 끝남이 아니다(화면이 밝힌다). 같은 서버 · 같은 종류 60초에 한 번 · 진행 중 거절. 인증 실패로 멈춘 서버는 장비에 묻지 않는다.
  엣지 응답은 `sanitizeDeviceAction`(아는 필드 · 아는 상태) · 구버전 엣지는 old-version(최소 판은 릴리스 제목 표지 `REMOTE_POWER_TITLE_RE` — **제목에 ‘물리서버 — 원격 전원 조작’**).
  **엣지는 스스로 켜야 보낸다**(반증 A1 — 토큰만으로는 장비를 끌 수 없게): env `BM_POWER_EDGE_ENABLE=true` 없으면 403(disabled) · 강제 동작은 `BM_POWER_EDGE_FORCE=true` 도 · 엣지 전체 10분 `BM_POWER_EDGE_MAX`(기본 30)건 · 옛 `BM_POWER_EDGE_DISABLE=true` 도 막는다.
  장비 오류 글자는 전체 범위 관리자 판본만 원문(그 밖은 `maskHwLogText`) · 감사는 성공 · 실패 모두(엣지도 자기 감사 로그 — 중앙이 알려 준 사용자 · 사유). 데모(mock)는 장비에 보내지 않는다.
- **⑬ 장애 바로 받기**(`idrac/eventSub.js` · `routes/bmEvents.js` · `bm-events.json` 0600 · 기본 꺼짐): 노드마다 **자기 등록부의 iDRAC 에만** Redfish 이벤트 구독을 건다(엣지 서버는 그 엣지 포탈에서).
  위험 · 주의 이벤트를 받으면 **그 서버의 인벤토리를 다시 읽게 표시**(`invCache.markInventoryStale`) → **iDRAC 폴링을 한 번 바로**(`pollNowForEvent` — 수동이 아님 · 인증 정지 서버는 건너뜀) → 부품 장애 판정(중앙 `runPartFaultsNow` · 엣지 `pushPartFaultsNow`).
  캐시(최대 30분)만 다시 판정하면 빨라지지 않는다(반증 A2). 이벤트 글자로 장애를 판정하지 않는다(이벤트는 신호).
  `EVT_DEBOUNCE_MS`(30초)에 한 번으로 묶고 간격은 **앞 점검이 끝난 때부터** 잰다(반증 A14) · 폴링이 바쁘면 같은 서버로 다시(최대 5번).
- **⑬ 받는 주소는 사용자 인증이 없다**(index.js 가 `authMiddleware` 없이 **전역 JSON 파서 앞에** 단다 — ⚠ 되돌리지 말 것):
  ① 주소의 노드 비밀(32바이트 · `timingSafeEqual`) — 꺼짐 · 틀린 비밀은 **본문을 읽기 전에** 404 ② 구독 Context = `dvc:<서버 id>:<HMAC>` — **HMAC 열쇠(ctxKey)는 받는 주소 비밀과 따로**(장비에 주지 않는다 — 장비 하나가 다른 서버 Context 를 만들지 못하게 · 반증 A9) · 틀리거나 **등록부 밖 id** 면 404 ③ 본문 64KB · 한 번에 32건(넘은 수는 셈) · 글자 · 수만(객체는 '' — 반증 A6) · 글자 상한 · 제어 문자 제거 · 라우트는 예외를 잡아 답한다 ·
  ④ 받은 것은 메모리 고리(최근 200건)만 — 파일에 쓰지 않는다 ⑤ **비밀은 응답 · 감사 · 요청 기록 · 성능 표 · 처리 안 된 오류 기록 · 구독 결과 글자에 싣지 않는다**(`scrubEventPath` — 대소문자 무시 · 절대 꼴 요청 대상도 · index.js 두 곳 · `scrubSecret` — 반증 A7 · A8) · 화면은 ‘있음’ 만.
  ⑥ 파일의 두 비밀은 비밀 금고 정책대로 봉인(`sealSecret` · 0600 — 반증 A16).
  비밀이 새면 ‘다시 보라’ 신호만 보낼 수 있다 — 설정에서 새로 만들고 다시 구독한다. 첫 저장의 비밀 생성은 ‘새로 만듦’ 이 아니다(다시 구독하라고 하지 않는다).
- **⑬ 구독 걸기 · 지우기**(장비 설정을 바꾼다 — 관리자 · 전체 범위 · 본인 OTP · 감사 · **뒤에서** 돈다 · 진행 중 409): 장비마다 시한 30초 · 동시 4대 · 인증 정지 서버 건너뜀 ·
  **이 포탈의 받는 주소 앞(base + /api/bm-events/in/ — 끝 빗금까지)의 구독만 지운다**(다른 도구 · **다른 포탈**의 구독은 건드리지 않는다 — 디버깅 1회차 보안 #6) · 동시 4대는 풀(util/pool.js — 묶음이 아니다 · 성능 P6) · 이미 같은 것(주소 · Context)이 있으면 그대로 · 데모는 보내지 않는다. 장비 응답 꼴(iDRAC 9 · iLO)은 실장비로 확인하지 못했다 — 거절하면 사유를 그대로.
  `redfishSend` 의 DELETE 는 본문 · Content-Type 없이.
- 회귀: `server/test/bmPower352.test.js` · `server/test/bmEvents352.test.js` · 웹 `bmFolders/bmPower352.test.jsx`. 반증 결과와 반영은 `docs/rules/audits.md` ‘v3.52 원격 전원 · 이벤트 구독 반증’.

### v3.52 디버깅 1회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 1회차’)

- **엣지가 중앙 열쇠 k 로 서버를 찾는 것은 `findEdgeIdrac` 하나**(collector.js — 하드웨어 로그 · 전원 · LED): 켜진 등록만 · id → 인벤토리 태그 → 등록부 태그 순 · 둘 이상이면 409 ambiguous(보내지 않는다) · 등록부를 못 읽으면 503(없음이 아니다).
- **엣지 상한(BM_POWER_EDGE_MAX)은 장비에 보낸 것만 센다**(`r.sent`) · 0 · 음수는 ‘막음’. 대행 실패 중 엣지가 **보내지 않은 것이 확실한 것**(4xx 사유 · 꺼짐 · 상한 · 겹침)은 `edge-refused` — ‘모름’ 잠금을 걸지 않는다.
- 보내지 않은 결과(tag-mismatch · not-allowed · 보내기 전 오류)는 60초 간격을 세지 않는다. 태그 다름 문구에 태그 원문을 싣지 않고 `gotTag` 는 전체 범위 관리자 판본에만.
- 정비 창 보류의 태그 대응은 **같은 수집 주체 먼저, 없으면 중앙 로컬('')만**(`partfaultHold.js holdSetFor`). 당직 요일은 `localClock`(포탈 지역 시계 — 프로세스 TZ 아님).
- 단계 올리기: 채널 열쇠에 다시 시도 번호 · 정책이 바뀌면(pol) 지금부터 다시 · ‘*’ 와 이름 함께 거절 · 당직표 대소문자 겹침 거절 · 진행 기록 **읽기 오류는 캐시하지 않고 30초마다 다시 읽는다** · 손상 안내는 하루 보인다 ·
  행 표지는 마지막 회차가 보내지 않는 상태(데모 · 부품 장애 점검 꺼짐 · 진행 기록 못 읽음)면 `paused`, 정비 창 보류면 `held` — 화면이 ‘보냅니다’ 라고 약속하지 않는다. 엣지 노드의 단계 설정 PUT 은 409.
- ⑬ 바로 점검은 **이벤트를 보낸 서버만** 읽는다(`pollNowForEvent(ids)` — 정규 주기와 같은 읽기 코드 · 인벤토리는 늘 다시 읽음 · lastRun · 주기 소요 · 센서 주기 시작 · prune · 파트 장애 훅은 건드리지 않는다).
  판정은 eventSub 가 한 번(다시 읽은 인벤토리가 없으면 하지 않는다). 한 묶음 상한(EVT_BATCH_MAX 500)을 넘친 서버는 `deferred` 로 세고 강제 재읽기 표지 → 다음 정규 주기. 엣지 보고(push)의 `urgent` 는 중앙 판정을 30초 안으로.
- 보안 권고 대조(`advisoriesFor`)는 표(배열)마다 색인 · (모델, 펌웨어 줄) 서명 기억(4,096) · **결과는 얼린 공유 객체**(받는 쪽은 읽기만). 버전 파싱은 `util/cmpVersion.js parseVersion · cmpParsed`(판정 코어 하나).
  목록 라우트는 `bmCheckForAsync` + `createYielder` 로 입력 모으기 · 행 만들기 사이에 양보한다.
- 케이스 기록(bm-cases.json)은 들여쓰기 없이 쓰고 **파일 16MB 상한**(넘으면 413 · 지우기는 막지 않음) · 백업 파일 상한(`fileCapFor`)에 등재. 하드웨어 로그 · 추이 합치기 기억은 기한 뒤 결과를 놓는다.
- SSD 수명 줄은 판정은 전부(1,024개까지)로, 줄은 64개 — 넘치면 **가장 닳은 것부터** · 화면 머리는 같은 응답의 전체 요약(summary.disk.life)으로 센다.
- 화면: 전원 구역 진행 중 · 결과는 모듈 상태 + **구독형 다시 그리기**(`_subs` · `notify`) · 등급 · 케이스 상태 정렬은 순위(HWLOG_SEV_ORDER · CASE_STATUS_ORDER) · 구역 머리 배지 nowrap · 권고 오류는 `errorCount` 로 전체 수 ·
  상한 숫자는 API `limits`(perPost · batch) · 원장 · 권고 창은 적용 중 닫히지 않는다.
- 회귀: `server/test/bmDebug1.test.js` · 웹 `bmFolders/bmDebug1.test.jsx`.

### v3.52 디버깅 2회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 2회차’)

- **엣지 전원 상한은 검사할 때 자리를 잡는다**(collector.js — `slot` · `release`): 데모 · 서버 없음 · busy · bad-args · auth-stopped 처럼 장비에 닿기 전에 끝난 것만 돌려준다. 장비를 조회한 뒤 보내지 않은 것(태그 다름 · 허용 안 함)은 센다.
- 엣지 서버 찾기: 장비가 지금 말하는 태그(인벤토리) → 등록 id → 등록부 태그. **등록부 태그가 k 인데 장비 태그가 다른 등록은 낡은 것**이라 id · 등록부 태그 단계에서 뺀다(id 만 같은 등록은 빼지 않는다 — id 가 태그가 아닐 수 있다).
- 전원 태그 대조는 공통 자리표시 태그(`bmusage/commonTag.js isPlaceholderTag`)를 쓰지 않는다(tagChecked:false) · 조회 단계 시한은 `error` + sent:false(‘모름’ 잠금 없음).
- `scrubEventPath` 는 api 바로 앞 빗금에서 시작하는 선형 정규식 + 4KB 자르기(인증 전 모든 요청의 기록 단계 — 정규식 규칙). 데모 판정 `normApiPath` 는 겹친 빗금을 합친다.
- 구독 ‘내 것’ = 같은 받는 주소 앞 **또는** Context 가 이 포탈 열쇠로 맞는 것(받는 주소를 바꾼 뒤의 옛 구독). 등록부를 못 읽으면 이벤트 수신 503 · 구독 걸기 실패 · 중앙 이벤트 로그 why 'registry-unreadable' · 전원 503.
- ~~정규 · 수동 주기는 진행 중인 이벤트 읽기를 기다렸다가 돈다~~ → **4회차 정정**: 이벤트 읽기와 정규 · 수동 주기는 서로 기다리지 않는다(서버 단위로만 겹침을 피한다 — 아래 4회차 절). 정규 주기가 이벤트 표시 서버를 다시 읽으면 부품 장애 훅이 urgent 로 보낸다(`onSnapshotRefreshed(src, { urgent })`) · push 합류도 urgent 유지.
- 알림 단계: 보낸 줄은 `[단계, 시각, 글, 종류, 정책 id]` — `stepDone(sent, i, pol)` 은 그 정책의 줄만(정책 없는 옛 줄은 기록의 pol) · 정책이 바뀌어도 since · 보낸 줄을 지우지 않는다 · 채널 열쇠 `partfault-esc:<수집 주체>|<파트 키>:<정책>:<since>:<단계>:<시도>` ·
  상한 셈은 열쇠 기준(이어받은 기록 포함) · 행 표지 사유는 `escalationMarksNow()`(지금 상태 — 첫 회차 전에도) + 마지막 회차의 정비 창 보류 열쇠.
- 정비 창 보류: 엣지 장비가 중앙 로컬 대상으로 넘어가는 것은 그 엣지가 맡은 법인(`edgeCorpsSource`)의 대상만 · 엣지 이름은 `diskbad/agentKey.js agentKeyOf`(수집 서버 등록 id)로 맞춰 견준다.
- 권고 모델 = 제조사 · 제품군 낱말(dell · poweredge · hpe · proliant · lenovo · thinksystem …)을 뺀 **낱말 집합이 같을 때만**. 서명 기억은 sha1 열쇠 · 2,048.
- 케이스 파일 상한은 **커지는 쓰기만** 413(줄이는 편집 · 끝남으로 바꾸기 · 지우기는 된다) · 자산 원장 · 펌웨어 기준 · 케이스 파일은 백업 상한(`USER_DOC_FILES`)에 등재.
- 교정 오류: 시각 모름 경고는 `untimed` · 슬롯별 `uslots` — `covered` 는 기간 덮음 그대로(다 읽었으면 ‘다 읽지 못함’ 이라 쓰지 않는다). SSD 같은 모델 대비는 한 번 정렬 · 자리 계산. 엣지 수명 요약은 read>0 인데 min 이 없으면 싣지 않는다.
- 이벤트 로그 장비 읽기는 노드마다 동시 `BM_HWLOG_CONCURRENCY`(기본 4 · 1~16) — 넘치면 장비에 묻지 않고 why 'busy'(엣지는 429 code busy → 중앙 edge-busy). 합치기 기억은 밀려날 때 해제 타이머도 지운다.
- 화면: 이 노드 서버의 수명 요약은 `detail.summary` · 띠 글자도 행과 같은 자리수 · 구독 결과 · 원장 결과 열은 순위 정렬(`EVT_SYNC_ORDER` · `IMPORT_ACTION_ORDER`) · 이벤트 구독 표 minWidth 300 · 정책 칸은 당직표 표기(‘이 포탈(중앙 수집)’ · ‘모두’)도 받는다.
- 회귀: `server/test/bmDebug2.test.js` · 웹 `bmFolders/bmDebug1.test.jsx`(2회차 절).

### v3.52 디버깅 3회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 3회차’)

- 알림 단계 기록 `ps` = **정책별 시작 시각**(그 정책 대상이 된 때). 새 정책은 지금부터(1선 단계를 건너뛰지 않는다) · 돌아온 정책은 그 시각 그대로(오가도 진행을 잃지 않는다) · 정책 열이 없는 옛 기록(v3.51)은 처음 보는 정책이 since · 보낸 줄을 넘겨받는다 ·
  `ofPol` 은 정책 열이 같을 때만(정책 없는 줄을 모든 정책의 ‘보냄’ 으로 세지 않는다) · 보낸 줄 상한 40 · 정책 밖으로 이어받은 기록도 상한에 센다.
- 데모 판정 `normApiPath` 는 절대 꼴 요청 대상의 scheme · authority 를 뗀다(express 는 pathname 으로 라우팅한다).
- 엣지 전원 입구: 모르는 동작 · 같은 서버 간격은 **감사 줄 전에** 거르고 자리를 돌려준다(응답 꼴은 runDeviceAction 과 같다) · 감사 줄을 남긴 뒤에는 돌려주지 않는다.
- 이벤트 구독: 비밀을 새로 만들어도 Context 열쇠는 그대로(옛 구독을 ‘이 포탈 것’ 으로 알아본다) · 구독 설정 파일을 못 읽으면 받기는 503(거절로 세지 않고 `unreadable` 로) · 이벤트 받기는 등록부 사본을 한 번만 만든다.
- 정비 창 보류의 엣지 이름 맞춤은 수집 서버 목록을 **한 번** 읽어 넘기고 이름별로 기억한다. 강제 재읽기 표지는 둘 — LED 조작(다시 읽기만) · 장비 이벤트(urgent).
- ~~폴러: 정규 주기는 진행 중인 이벤트 읽기를 기다리고, 기다리는 동안 새 이벤트 읽기는 BUSY 로 양보한다(굶김 없음)~~ → **4회차 정정**: 그 양보 분기는 한 번도 걸리지 않았다(정규 주기가 계속 밀렸다 — 4회차 엣지 #1). 지금은 서로 기다리지 않는다(아래 4회차 절).
- 이벤트 로그: 동시 상한 busy 는 기억하지 않는다 · 진행 중에 밀려난 기억 항목에는 해제 타이머를 걸지 않는다 · 따로 문구가 있는 why 에는 서버 사유를 덧붙이지 않는다. 권고 서명 기억은 오래된 것부터 지운다(8,192).
- 권고 모델: 줄의 낱말이 모두 서버 모델에 있고 서버에만 있는 **판 낱말**(Plus · V2 · Gen10 …)이 없을 때 · 긴 기계 유형 꼬리는 판이 아니다 · 제품군 낱말뿐인 줄은 그 제품군 전부.
- 케이스: 있던 케이스를 ‘끝남’ 으로 바꾸는 쓰기는 상한 밖(그 뒤 지우기로 자리를 만든다).
- 화면: 등록부 못 읽음 503(`registryUnreadable`)은 ‘모름’ 잠금이 아니다 · 진행 기록 못 읽음 행 표지는 ‘기록 못 읽음’(확인 단추 없음) · 드로어 구역 제목은 부제 때문에 꺾이지 않는다 · 미룬 서버는 다시 시작 전까지 한 대로 · 교정 오류 머리는 일부만 읽음 · 시각 모름을 함께 말한다.

### v3.52 디버깅 4회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 4회차’)

- **폴러: 이벤트 읽기와 정규 · 수동 주기는 전역으로 서로 기다리지 않는다**(전역 가드를 나눠 쓰지 않는다). 겹침은 서버 단위로만 피한다 — ~~이벤트 읽기는 정규 주기가 지금 읽는 서버를 건너뛰고~~(5회차 정정: 그 서버만 기다린다 — 아래 5회차 절) · 정규 주기는 이벤트 읽기가 지금 읽는 서버(`_eventIds`)를 그 주기에 건너뛴다(결과 `eventBusy` · 성공 수에 넣지 않는다). 이벤트 읽기는 한 번에 하나.
- 데모 계정은 **평범한 꼴 요청 주소만**(‘/’ 로 시작 · ‘//’ 로 시작하지 않음 · 백슬래시 없음 · 4KB 이하) — 경로 해석을 흉내 내지 않는다. 기록 지우기는 백슬래시를 빗금으로 본 뒤 지운다.
- 이벤트 구독: 비밀을 새로 만들면 Context 열쇠도 새로(`prevCtxKey` = 직전 열쇠 — 구독 걸기 · 지우기의 ‘이 포탈 것’ 판정에만 · 받기는 지금 열쇠만) · 구독 설정을 못 읽으면 걸기 · 지우기를 시작하지 않는다.
- 알림 단계 옛 기록(정책 열 · ps 없음)은 첫 회차에 **정책 안**이면 그 정책이 넘겨받고, **정책 밖**이면 ‘-’ 로 굳혀 나중 정책은 지금부터 센다. 행 표지는 첫 회차 전에도 옛 줄을 지금 정책의 진행으로 보인다.
- 권고 모델: 제조사 이름(dell · hpe · lenovo …)은 Redfish Model 글자에 없으므로 제품군 낱말(PowerEdge · ProLiant · ThinkSystem …)로만 본다 · 제조사 이름뿐인 줄은 CSV 올릴 때 오류.
- 케이스 상한 예외는 ‘끝남’ 으로 **바뀌는** 쓰기만. 이벤트 로그 why 의 서버 사유는 edge-fail · old-version 에만 싣는다. 이벤트 로그 busy · edge-busy 는 기억하지 않는다.
- 화면: 전원 not-found · 등록부 503 문구를 두 번 쓰지 않는다 · 이벤트 구독 창에 503 으로 돌려보낸 수(`unreadable`).

### v3.52 디버깅 5회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 5회차’)

- 폴러: 이벤트 읽기는 정규 주기가 지금 읽는 **그 서버만** 끝나기를 기다렸다 읽는다(6회차: 그래서 판정은 묶음 끝이 아니라 서버마다 — 아래 6회차 절)(`_cycleInflight` 서버 → 약속) · 정규 주기는 이벤트 묶음이 맡은 서버(`_eventPending`)의 인벤토리를 읽지 않는다 · 두 쪽이 **동시 상한 하나**(`acquireSlot` — pollConcurrency)를 쓴다.
  그래도 겹치면(새 주기가 다시 잡음) 그 서버만 돌려주고(`skipped`) eventSub 가 그 서버만 다시 시도한다 · 다시 시도를 다 쓴 서버에만 강제 재읽기 표지(urgent)를 세운다.
- 강제 재읽기 표지는 서버 → **순번**(`staleMarkOf` · `setInventory(id, inv, { mark })`) — 읽기를 시작한 뒤에 선 표지(이벤트 · LED)는 지우지 않는다. `_eventIds` 는 서버를 읽기 시작할 때 넣고 다 읽으면 바로 뺀다.
- 알림 단계 옛 기록 굳히기는 **멈춘 회차(enabled false)에는 하지 않는다** · 굳힐 때 그때 있던 정책(`lp`)을 기억해 그 정책으로 돌아오면 since · 보낸 단계를 이어받는다(나중에 생긴 정책은 지금부터). (6회차 정정: lp 는 멈춘 회차에도 적는다 · 다시 켜면 놓는다 · 넘겨받기는 pol 과 떼어 본다 — 아래 6회차 절. 이 줄대로만 하면 멈춘 동안 새로 만든 정책이 넘겨받았다)
- 권고 모델: 제조사 전체 이름(Hewlett Packard Enterprise …) · 복수형(Servers)도 뺀다 · 제품군 낱말은 앞머리로도 본다(UCS → UCSC-…) · **CSV 검증 때 화면이 지금 목록의 모델(최대 500)을 보내고 서버가 같은 판정으로 맞지 않는 줄(`unmatched`)을 알린다**(적용은 막지 않는다) ·
  모델 칸 오류 사유는 ‘영문 · 숫자 모델 이름 없음’ 과 ‘제조사 이름뿐’ 을 가른다.
- 비밀 금고: `bm-events.json` 은 SECRET_FILES · 파일 한정 추가 필드(secret · ctxKey · prevCtxKey) · 평문 점검도 추가 필드를 본다 · .gitignore(bm-events.json · bm-power.json).


### v3.52 디버깅 6회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 6회차’)

- 이벤트 판정: 묶음 끝 한 번이 아니라 **서버를 다시 읽을 때마다** 판정을 깨운다(`eventSub judgeLoop` — 겹치면 한 번 · 시작 사이 `EVT_JUDGE_GAP_MS` · 묶음 끝에 남은 판정까지 기다림). 폴러 `pollNowForEvent(ids, { onRefreshed })`.
- 이벤트 읽기는 못 읽은 서버(`unread` — 긴급중단 · 인증 정지 · 장비 오류)를 돌려주고 eventSub 가 바로 강제 재읽기 표지(urgent)를 세운다. 정규 주기와 겹쳐 뺀 서버(`skipped`)만 다시 시도한다.
- 옛 알림 기록: 그때 정책(`lp`)은 처음 본 회차에 멈춤과 관계없이 적고 굳히기(pol ‘-’)만 켜진 회차에 한다 · 다시 켜면 lp 를 놓는다 · 넘겨받기는 ‘lp 에 있고 · 그 정책 시작 시각 없음 · 가져가지 않은 ‘-’ 줄 있음’ — 행 표지도 같은 조건.
- 권고 모델: ‘제품군 + 세대 · 판 낱말’ 뿐인 줄은 그 제품군 낱말도 서버 모델에 있어야 맞는다.
- 동시 상한(`acquireSlot`): 자리가 나면 정규 · 수동 대기자 먼저 · 이벤트 대기자(`acquireSlot('event')`)에게는 한 틱 늦게(`drainEventSlots`) — 주기 도중 이벤트 읽기가 자리를 가로채지 않는다. 상한 1 에서는 주기 사이의 이벤트 읽기 한 번이 다음 주기를 밀 수 있다(남긴 것).
- 수동 수집 결과 `lastRun.eventBusy`(이벤트 읽기가 그때 읽던 서버라 건너뛴 수) — 화면은 성공 · 실패 밖으로 따로 말한다.

### v3.52 디버깅 7회차 반영(2026-11-26 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 7회차’)

- 동시 상한: 상한 2 이상이면 이벤트 읽기에 몫(`eventShare` — 상한의 1/4 · 최소 1)을 둔다 · 상한 1 은 정규 먼저. 이벤트 읽기는 자리를 잡은 뒤 그 서버를 정규 주기가 읽고 있으면 자리를 놓고 기다렸다 다시 잡는다(4번까지 — 그 뒤에만 skipped).
- 이벤트 묶음 판정: 첫 판정은 묶음이 끝나거나 `EVT_JUDGE_FIRST_HOLD_MS`(1초)까지 모으고 · 그다음은 앞 판정이 끝난 뒤 `EVT_JUDGE_GAP_MS`(15초)마다 · 묶음 끝에 한 번. 이벤트 자리는 몫이 남았을 때만 바로 · 몫 밖은 늘 줄에 서서 한 틱 늦게 · 중앙 ‘곧 판정’(`PART_FAULT_SOON_MS`) 5초 · 엣지는 보내지 못한 urgent 를 성공할 때까지 다음 push 에 싣는다.
- 알림 단계 회차는 단계 · 당직 설정을 못 읽거나(`settings-unreadable`) 부품 장애 DB 를 못 열면(`openFaultsOrNull` → null) 계획 · 저장 없이 건너뛴다 — 빈 설정 · 빈 목록으로 진행 기록을 바꾸지 않는다.
- 권고 CSV: 세대 · 판 낱말뿐이고 제품군 낱말이 없는 모델 칸은 올릴 때 거절한다.
- 멈춘 동안의 행 표지 설명: 이미 세던 장애는 풀리면 지난 단계 가운데 가장 높은 단계를 바로 · 멈춘 동안 켰거나 새 정책이 걸렸으면 풀린 때부터 1단계부터.

### v3.52 디버깅 8회차 반영(2026-11-27 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 8회차’)

- 알림 단계 회차: 설정을 못 읽은 회차도 닫힌 장애 기록은 정리한다(키 이전 후보는 남김) · 행 표지 `paused: 'settings-unreadable'`(‘설정 못 읽음’ · 확인 됨) · 목록 머리 `escalation.settingsUnreadable`.
- 부품 장애 DB 파일이 없는 노드에서는 단계 회차가 DB 를 열지(만들지) 않는다.
- 건너뛴 단계는 알림 본문과 회차 결과 줄(`results[].skipped`)에 밝힌다.
- 중앙 ‘곧 판정’: 다음 판정은 앞 판정이 끝난 뒤 max(5초, 20 × 앞 판정 길이) · 조용한 뒤 첫 보고는 바로 · 판정 중 보고는 끝난 뒤 한 번 더.
- 엣지 push: 재전송 5회 상한 출구에서도 urgent 를 다음 push 에 싣는다 · 엣지 이벤트 묶음은 마지막 판정 push(WAN)를 기다리지 않고 끝난다(중앙은 로컬 판정을 기다린다).
- 이벤트 몫(상한의 1/4)은 **정규 대기자가 있을 때의 최소 보장**이다(상한이 아님 — 정규 대기자가 없으면 이벤트가 남는 자리를 쓴다).

### v3.52 디버깅 9회차 반영(2026-11-27 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 9회차’)

- 알림 단계 회차의 DB 열기: `partFaultDbMissing()`(ENOENT 만)이고 진행 기록이 없을 때만 ‘0건’ · 그 밖(권한 · 링크 · 기록이 있는데 파일 없음)은 못 읽음으로 건너뛴다. 확인 단추 `canAck` 는 쓰기 범위까지 본다.
- 중앙 ‘곧 판정’ 간격 = max(5초, 20 × 앞 판정의 이벤트 루프 활동 시간) · 상한 60초 · 시계 역행은 경과 0. 이벤트 묶음은 마지막 판정(엣지 push · 중앙 알림 발송)을 기다리지 않고 끝난다.
- 알림 본문 · 결과 줄: 건너뜀(`skippedNote` — 다시 시도 회차 포함)과 안 감(`undeliveredNote`)을 가른다. ‘설정 못 읽음’ 행은 단계 수를 말하지 않고 sig 로도 확인 여부를 찾는다.

### v3.52 디버깅 10회차 반영(2026-11-27 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 10회차’)

- ~~부품 장애 DB `meta.created_at` — 그 DB 보다 오래된 기록 2시간 유예~~(11회차에 되돌림 — 결함 4건). 대신 **새로 만들어진 빈 DB(이력 없음 — `partFaultDbHasHistory()`)의 0건은 진행 기록이 있는 동안 닫힘으로 보지 않는다**(아래 11회차 절).
- ‘설정 못 읽음’ 표지의 키 이전 후보: 요청마다 sig 색인 한 번 · 열린 키 밖 · 마지막 것 · 장애 하나에만(라우트 `openKeys`).
- 곧 판정 비용 = 판정 몫(`runOnce` 의 스캔 · 전이 · 적용 — 알림 발송 제외) · 재진입 5회 상한을 넘은 요청은 곧 판정으로 다시 잡는다. 판정 몫은 곧 판정 시작 때 지우지 않는다(11회차 — 합류만 하면 벽시계로 떨어졌다).
- 비관리자 판본은 DB 오류 · 저장 사유의 절대 경로를 가린다(`hidePaths`). 결과 줄 `notSent`(그 사이 확인) · 본문 ‘N단계(사유)는 받는 곳에 가지 않았습니다’.

### v3.52 디버깅 11회차 반영(2026-11-27 — 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 디버깅 11회차’)

- 알림 단계 회차의 DB 열기: 파일 없음(ENOENT) + 기록 있음 → 못 읽음 · 열었는데 0건 + 기록 있음 + **DB 이력 없음** → 못 읽음(빈 새 DB) · 기록 0건이면 DB 를 열지(만들지) 않는다. 시간 유예는 쓰지 않는다.
- 비관리자 판본: `hook.last.result` 도 `last` 와 같이 가린다(`hookView`). 설정 못 읽음 표지는 DB 순서로 계산한다.
- 알림 본문의 안 간 사유는 짧은 분류(`shortWhy`) · 요약 ‘보낸 결과 N건’ 은 그 사이 확인을 뺀다.

### 번호 안내 — 이 문서의 ‘v3.52(물리서버)’ · ‘v3.54(반증 12~16)’ 는 실제로 **v3.56.0** 으로 게시됐다(2026-11-27)

물리서버 원격 전원 · 위치 LED · 장애 바로 받기와 디버깅 1~11회차 · 설계 과제는 v3.52.0 으로 준비했지만, 그사이 다른 세션이 main 에 **v3.52.0 · v3.53.0(CVP)** 을 먼저 게시해
v3.54.0 으로, 그 뒤 또 다른 세션이 **v3.54.0(실제 설치 OS)** 을 먼저 게시해 v3.55.0 으로, 또 다른 세션이 **v3.55.0(집중 모니터링 자동 설치)** 을 먼저 게시해 다시 **v3.56.0** 으로 번호를 매겼다(릴리스 노트 · 버전 파일만 — 코드 주석 · 시험 이름 · 이 문서의 ‘v3.52’ · ‘v3.54’ 표기는 그대로 둔다. 선례: v3.51.1 번호 재조정). 사용자에게 보이는 문구의 표기는 v3.56 으로 고쳤다.

### v3.52 설계 과제 반영(2026-11-27 — 사용자 결정 · 기록은 `docs/rules/audits.md` ‘v3.52 물리서버 기능 설계 과제’)

- **이벤트 전용 자리**(`idrac/poller.js EVENT_DEDICATED_SLOTS = 1`): 이벤트 읽기는 전용 자리(상한 밖)를 먼저 잡고(토큰 'd'), 차 있으면 공용 자리(몫 · 정규 먼저 — 토큰 's').
  `releaseSlot('event', 토큰)` 로 받은 자리에 돌려준다(섞으면 카운트가 샌다). **전체 iDRAC 동시 세션 ≤ IDRAC_POLL_CONCURRENCY + 1** · 같은 장비 세션 1 은 그대로.
- **이벤트 묶음 동시**(`idrac/eventSub.js EVT_BATCH_CONC = 3`): 폴러의 이벤트 단일 실행 가드(`_eventRunning`)는 없다 — 묶음끼리 막지 않고 `_eventPending` 은 서버별 카운트(Map).
  eventSub 는 도는 묶음의 서버(`_inflightIds`)를 새 묶음에 넣지 않고 그 묶음이 끝난 뒤 다시 읽는다. 간격은 도는 묶음이 있으면 **마지막 시작**부터 · 없으면 마지막 끝부터(반증 A14 그대로).
  다시 시도 수는 서버마다(`_retries` · BUSY_RETRY_MAX). 폴러도 다른 묶음이 지금 읽는 서버는 skipped 로 돌려준다(방어).
- **알림 발송 분리**(`partfault/poller.js enqueueNotify · drainNotify`): 판정(재진입 가드)은 알림을 기다리지 않는다. 일꾼 하나 · FIFO(판정 순서) · 발송 표시(markNotified)는 그 판정의 알림을 보낸 뒤.
  `_last.notify` 는 일꾼이 채우는 **살아 있는 표지**(복사하지 말 것 — pending → sent · dropped). 대기량 상한 `NOTIFY_QUEUE_MAX_ITEMS`(판정마다 200 까지 셈)를 넘으면
  가장 오래된 대기 판정을 빼고 센다(`queueDropped` · `notifyQueue.overflowDropped` · 경고). 재시작하면 대기 중 알림은 사라진다(발송 표시 없이 남음).
- 회귀: `server/test/bmDesign352.test.js`(상한 1 · 3 동시 · 누수 · 묶음 동시 · 알림 큐 순서 · 넘침) · `bmDebug3`·`bmDebug5`(상한 1 시험을 전용 자리 불변조건으로 바꿈) · `bmDebug9`(판정이 발송을 기다리지 않아 5회 연속 합류가 없음).

### v3.54 반증 12 반영(2026-11-27 — 설계 과제 · 11회차 수정분 반증 3인 · 기록은 `docs/rules/audits.md` ‘반증 12’)

- **상한 1(몫 0)이면 이벤트 읽기는 전용 자리만** — 공용 자리를 빌리지 않는다(`drainEventSlots` 의 `share > 0`). 묶음 둘이면 둘째 읽기가 주기 사이의 하나뿐인 자리를 쥐어 다음 주기를 밀었다.
- **서버를 다 읽으면 그 서버만 먼저 푼다**(`pollNowForEvent(…, { onServerDone })` → eventSub `_inflightIds` 는 서버 → 묶음 표 Map · 그 묶음의 표일 때만 푼다).
  바로 읽기 상한(EVT_BATCH_MAX)은 **기다리는 서버 + 도는 묶음이 맡은 서버** 합계. 시험 초기화는 세대(`_gen`)로 — 앞 세대 묶음의 끝 처리는 무시.
- **알림 큐는 알림만 담는다**(`notify.js transitionAlerts` — 본문을 판정 때 만든다 · 전이 전체를 붙잡지 않는다) · 무게 ≥ 1 · 대기 수(queued)는 상한까지(상한 밖은 대기 중에도 capped).
  넘치면 ① 같은 부품의 뒤 알림이 있는 앞 알림부터 대신(superseded — 받는 쪽 마지막 상태 유지) ② 그래도 넘치면 가장 오래된 판정을 뺀다(queueDropped). 판정 뒤 점검이 꺼지면 안 보냄(disabledSkipped —
  꺼진 채 수동 점검이 만든 판정은 보냄). 1분 넘게 기다린 알림은 본문 끝에 판정 시각. 채널 결과는 `alerts.deliveryOutcome` 으로 셈(받은 채널 없이 오류 = failed — 예전에는 ‘발송’).
  발송 표시는 **받은 열림만 · 그 판정이 연 행만**(first_seen 일치). 큐 상태는 `GET /tools/part-faults` 의 `poller.notifyQueue`(queueView — 아는 수 필드만 · numOrNull)로 화면이 말한다.
- **알림 단계의 ‘닫힘’ 은 판정된 수집 주체에만**(`db.js` meta `judged_agents` — applyTransition 이 그 판정의 agentsReported 를 같은 트랜잭션에 적는다 · 스키마 재설정 때 지운다).
  `escalationPlan({ judged })` 는 판정되지 않은 주체의 기록을 손대지 않고 남긴다(키 이전 후보에도 넣지 않음). 판정 기록을 못 읽으면 회차를 건너뛴다. 7~11회차의 ‘DB 를 못 엶 · 파일 없음 · 빈 새 DB · 이력 없음 · 시간 유예’ 판단은 이 하나로 대신한다(파일 없음 + 기록 있음 = 못 읽음은 유지).
- **조회 · 상태 · 발송 표시는 DB 파일을 만들지 않는다**(`openRead` — ENOENT 면 null · 상태는 `notCreated`). 파일을 만드는 것은 applyTransition 하나.
- 판정 몫(`_lastJudgeCost`)은 던진 판정에도 적고 꺼져 건너뛴 회차는 0.
- 서버 린트: `globals.nodeBuiltin`(ESM 에 없는 require · __dirname 를 잡는다) + 전역 `crypto` 금지(`no-restricted-globals` — node:crypto import 누락).
- 회귀: `server/test/bmDesign352b.test.js` · `bmDebug8.test.js`(판정 주체 기준으로 다시 씀) · 변이 11개.

### v3.54 반증 13 반영(2026-11-27 — 반증 12 수정분 재반증 3인 · 기록은 `docs/rules/audits.md` ‘반증 13’)

- ⚠ 위 반증 12 절의 **‘판정된 수집 주체(judged_agents)’ 기준과 ‘넘칠 때만 대신함 · 판정 통째 빼기’ 큐는 반증 13 에서 대체됐다** — 아래가 지금 규칙이다.
- **알림 단계 기록의 ‘닫힘’ = 근거가 있을 때만**(escalationRun 기본 open → `{ open, closed }`): ① DB 의 그 열쇠 마지막 이벤트가 닫힘(`partFaultClosedKeysOrNull` — 평소 닫힘 · 수동 닫기 · 키 이전)
  ② 판정 폴러의 **가상 전이**가 닫음(`closeEvidence.js` — runOnce 가 진행 기록 중 DB 에 열려 있지 않은 것을 판정 재료 `pk` 로 ‘가상의 열린 장애’ 를 만들어 **같은 scan 으로 transition** —
  장비 실패 · 컬렉션 실패 · 보고에서 빠짐(누락) · 정비 창 · 등록부 손상 · 보고 없음이면 전이가 보류하므로 근거가 아니다 · DB 에 쓰지 않는다 · 판정마다 통째로 바꾼다).
  근거가 없는 기록은 남는다(`escalationPlan({ closed })`). 키 이전 후보(sig)는 근거와 상관없이 모든 기록(라우트 표지와 같은 집합). 진행 기록은 열려 있는 동안 `pk`(아는 글자 필드)를 새로 적는다.
  ‘수집 주체가 보고했다’ 는 ‘그 주체의 장애를 판정했다’ 가 아니다(13c N1) — 닫힘 판단을 전이 밖에서 따로 만들지 말 것.
- **알림 큐 = 부품(agent|partKey)마다 마지막 대기 알림 하나**: 같은 부품의 새 알림이 기다리던 앞 알림을 대신한다(앞 판정 표지 superseded · 열림 표시는 해소가 아닌 뒤 알림이 넘겨받음 ·
  본문에 대신한 건수). 상한 `NOTIFY_QUEUE_MAX_ITEMS`(5,000 — 부품 수)를 넘으면 가장 오래된 알림부터 빼고 센다. 보낼 알림이 없는 판정은 넣지 않는다. 판정 표지(view)는 그 판정의 알림이 모두 끝나야 pending 이 풀린다(left).
  늦은 알림 표기 · 발송 표시(수집 주체까지 · first_seen)는 알림마다. 큐 누적(sent · failed · skipped · superseded · overflowDropped · disabledSkipped)은 `poller.notifyQueue` 로 화면에.
  비관리자 판본은 표지의 error 원문을 가린다.
- 이벤트 묶음: 못 읽은 서버의 재읽기 표지는 **그 서버를 끝낸 자리**(`onServerDone(sid, { read })`)에서 세운다(묶음 끝에 몰아 세우면 다른 묶음의 성공 읽기 뒤에 서 지워지지 않았다) ·
  바로 읽기 상한은 서로 다른 서버 수(`distinctPending`) · 다시 시도 수는 이 묶음이 맡은 서버만 지운다.
- 장애별 보기 입력(`incidentInputs`)도 만들지 않은 DB 는 `notCreated`(‘열 수 없음’ 이 아님).
- 회귀: `server/test/bmDesign352b.test.js`(13b · 13c N1 실제 판정 경로 · 13a G1) · `bmDebug8.test.js`(닫힘 근거 기준으로 다시 씀) · 변이 10개(9 잡힘 · 1 동등 — 0건 판정 조기 return 은 구조상 같은 동작).

### v3.54 반증 14 반영(2026-11-27 — 반증 13 수정분 재반증 3인 · 기록은 `docs/rules/audits.md` ‘반증 14’)

- 이벤트 뒤 다시 읽기의 **‘읽음’ = 장비에 닿았고(reachable) 앞 읽기에서 ‘ok’ 였던 컬렉션이 이번에 실패하지 않았음**. fetchInventory 는 503 · 404 에도 던지지 않아 예전에는
  ‘읽음’ 으로 쳐 재읽기 표지가 지워지고 30분 동안 다시 읽지 않았다(14a H1 — 6회차부터). 늘 실패하는 컬렉션(GPU 없는 서버 등)은 세지 않는다(이벤트마다 헛 재읽기 방지). 판정은 그대로 깨운다.
- 가상 전이: 판정 재료(pk)가 없는 기록은 열쇠와 sig 로 만든다(`escalation.js phantomOf` — 업그레이드 전 · 확인 단추가 만든 기록 · 14c M1) · 확인 단추도 pk 를 적는다 ·
  가상 전이에는 그 장비들의 관측만 넘긴다(전체 관측이면 큰 함대에서 판정 몫이 두 배 — 14c M3) · 정비 창은 엿보기(`partfaultMaintHoldPeek` — 부수 효과 없음 · 14c M4).
- 닫힘을 확인할 수 없어 남긴 기록(다시 보이지 않는 장비 — 재배정 · 철수 · 등록 삭제)은 회차가 세고(`run.orphans`) 관리자가 정리한다:
  `POST /tools/part-faults/escalation/forget-orphans`(전체 범위 관리자 · 감사 · 엣지 409 · 회차와 같은 가드 · 지금도 열린 장애에 없는 것만) · 단계 패널의 ‘이 기록 정리’(14c M2).
- 알림 큐: 같은 부품의 새 알림은 **맨 뒤로**(앞 알림의 차례를 쓰면 키가 왕복한 같은 부품의 해소가 먼저 나갔다 — 14b M3 · 넘침은 가장 오래 바뀌지 않은 부품부터) ·
  보내는 중이라 대신될 수 없던 열림이 받지 못했으면 같은 부품의 뒤 알림(해소 아님)이 받을 때 표시(14b M2) · 판정 끝 로그는 마지막이 무엇이든 한 줄(14b M6) ·
  대기 중 문구는 남은 수와 이미 끝난 것(14b M4) · 보낼 알림이 없던 판정은 판정 몫을 말하지 않음.
- 회귀: `server/test/bmDesign352b.test.js`(14a H1 · 13c N1 의 pk 없는 기록 · M2 정리) · 웹 `partFaultEsc351.test.jsx` · `partFaultText.test.js`.

### v3.54 반증 15 반영(2026-11-27 — 반증 14 수정분 재반증 3인 · 20분 상한 · 기록은 `docs/rules/audits.md` ‘반증 15’)

- ⚠ 위 반증 14 절의 ‘같은 부품의 새 알림은 맨 뒤로’ 는 대체됐다 — **같은 열쇠의 새 알림은 앞 차례를 그대로**(맨 뒤로 보내면 대기열 한 바퀴보다 자주 바뀌는 부품이 굶었다 — 15b S1),
  키 왕복은 **판정(전이)이 단 키 이전 표지(`migratedFrom`)로 옛 열쇠의 대기 알림을 함께 대신**해 막는다(`notify.js transitionAlerts` 의 `fromKey`).
  ⚠ 장비 id(iDRAC 은 IP)로 ‘같은 물리 부품’ 을 따로 만들지 말 것 — 주소가 바뀌거나 재사용되면 다른 서버의 알림을 묶었다(반증 16 · 판정은 둘을 구분하는데 큐만 묶었다).
- 이벤트 뒤 ‘읽음’ 기준은 바로 앞 저장값이 아니라 **컬렉션마다 마지막으로 됐던 상태**(`inv.collBase` — 이번에 ok 면 ok, 실패면 앞 기준을 물려받음 · 정규 주기도 갱신).
  바로 앞 저장값을 쓰면 바쁜 읽기 둘째부터 기준이 ‘실패’ 로 바뀌어 읽음으로 치고 표지까지 지웠다(15a J1).
- 가상 전이에 넘기는 관측은 그 장비들의 것 **또는 가상 장애와 열쇠가 같은 것**(장비 IP 가 바뀌어도 서비스 태그 기반 열쇠로 맞춘다 — 15c P1).
- 닫힘을 확인할 수 없는 기록의 정리 대상은 **스스로 풀리지 않는 것만**: 판정이 본 보류 사유가 unassigned(보고는 있는데 장비가 빠짐) · edge-stale · (포탈이 1시간 넘게 돈 뒤) no-report,
  또는 가상 장애를 만들 수 없는 기록. 장비 실패 · 정비 창 · 재시작 직후 엣지 보고 전 같은 일시적 보류는 세지 않는다(그대로 정리하면 확인한 장애에 단계가 다시 갔다 — 15c P2).
  화면은 사유별 건수를 말하고, 정리 결과는 그 줄 자리에 말한다. 정리는 센 뒤에 확인된 기록을 건드리지 않는다.
- 대기 중 문구도 이미 끝난 것(건너뜀 · 넘침 · 꺼짐)을 모두 말한다(15b S4).
- 회귀: `server/test/bmDesign352b.test.js`(15b S1 · 키 왕복 · 15c P1 IP 바뀜 · P2 사유 · 15a J1) · 변이 6개 전부 잡힘.

### v3.74.1 서비스 점검 '전력 수집(iDRAC/OME)' 행 — 관제 콘솔 수 ≠ 물리 수집 대수 · 출처는 수집기가 실제로 도는 대상(2026-12-03)

> 실제 릴리스는 **v3.75.1** 이다(코드 · 시험 표지는 v3.74.1 — 반증 회차를 도는 사이 main 이 v3.75.0 까지 먼저 나가 번호만 올렸다).

- 롤업 값은 `rollups.global.*` 에 있다 — `rollups.powerReporting` 같은 최상위 칸은 없다(서비스 점검이 그 칸을 읽어 '측정 호스트 0' 이 늘 떴다 · v3.74.0 반증).
- `rollups.global.powerReporting`(= `measuredPower.servers` — 관제 콘솔 '서버 전력 보고 N대')은 vCenter 추정 전력 호스트를 **먼저** 넣고(vcenterFirst · includeVcenterPower 기본 켬)
  같은 박스의 iDRAC 을 dedup 으로 뺀 수다 — **iDRAC/OME 수집이 도는가의 근거가 아니다**(iDRAC/OME 0대여도 수백 대 — 첫 수정이 그 수로 판정해 거짓 '정상', 반증 2회차 F1 재현).
  물리 수집 판정은 `measuredPower.physical`(`allMeasuredPower({ physicalOut })` — 같은 후보 · 같은 순서를 별도 추적기로 **물리끼리만** dedup · 반환 목록 불변)로 한다.
  vcenterFirst 목록의 `source` 로 물리 대수를 세지 말 것 — ESXi 를 받치는 iDRAC 서버가 vCenter 추정 항목에 밀려 빠져 줄어든다.
- **'출처' 는 수집기가 실제로 도는 대상만**(반증 3회차 R1 · R4 · E2 재현): 로컬 = iDRAC 폴러가 켜져 있고(`IDRAC_ENABLED`) `idrac/registry.isIdracPollTarget`(폴러와 **같은 함수** — 활성 · 주소 ·
  계정 · 비밀번호 · mock 잔존 아님)인 항목 · 원격 = `collector/pullTarget.isPullTarget`(주기 pull · 즉시 당김과 **같은 함수** — 활성 · URL · 데모 아님) 수집기.
  상태 맵 전체(`allCollectorStatus()`)는 비활성화 · 삭제 · 데모 수집기의 남은 상태를 담아 그대로 쓰면 행이 영영 '주의' 였다. 판정을 복제하지 말 것(소스 스윕이 막는다).
- **판정 증거는 스냅샷에 — 값보다 먼저 찍는다**(반증 4회차 A1 · B 재현 — 증거는 요청 시점 · 값은 스냅샷 시점이라 재시작 직후 잠깐 거짓 '주의'):
  `store.overlayIdracPower` 가 `health/powerEvidence.capturePowerEvidence()` → `allMeasuredPower({ physicalOut })` → `settlePowerEvidence(ev, physOut.remoteFresh)` 순으로 부르고
  `measuredPower.evidence`(수만 — 수집기 id 없음)에 둔다. 행(`health/services.js powerServiceRow`)은 그 스냅샷만 보는 순수 함수다 — 요청 시점에 등록부 · 상태를 읽지 않는다.
  왜 '먼저' 인가: pull 은 원격 값을 쓴 **뒤** 상태(hosts)를 쓰고, 폴러는 값을 쓴 **뒤** 주기를 끝낸다 — 먼저 찍은 증거에 든 시도의 값은 뒤의 읽기에 반드시 들어 있다.
  값을 읽는 사이 새 pull 이 끝난 수집기(상태 `at` 이 바뀜)는 그 판정에서 신선도를 묻지 않는다. 증거 수집이 던져도 전력 집계(Overview)는 계속되고 행만 모름.
- **로컬은 '이 기동에서 폴한 대상' 만 기대**(반증 4회차 B — OME 값은 메모리 캐시뿐이라 재시작 직후 첫 폴 전에는 장비가 멀쩡해도 0): 정규 주기가 끝나면
  `idrac/pollCycle.noteIdracPollCycle(lastRun)`(leaf — store 가 poller 를 import 하지 않게)이 결과의 서버 id 를 남긴다. 값 > 0 → 정상 · 폴러 꺼짐 · 대상 0 → 없음 ·
  긴급중단 → 모름 · 이 기동에서 폴한 대상 > 0 인데 값 0 → 주의 · 그 밖(아직 폴 전 · 새 등록) → 모름('확인 중'). 이벤트 읽기(only)는 주기가 아니라 남기지 않는다.
- **원격은 '전력을 보내는 수집기' — 재시작 뒤에도 안다**(반증 4회차 F 재현 — 수집기 상태가 메모리뿐이라 재시작 뒤 처음부터 끊긴 엣지가 출처에서 사라져 원격만이면 '꺼짐',
  로컬 값이 있으면 '정상'): 보내는가 = 이 기동의 정상 pull 이 받은 `hosts` 가 있으면 `hosts > 0`, 없으면 재시작 전 기록(`collector/powerSenders.js` ·
  상태 파일 `collector-power-state.json` — 정상 pull 두 경로가 `notePowerSender(c.id, r.hosts)` · **보냄/안 보냄이 바뀔 때만** 쓴다 · 등록부를 읽은 갈래에서만 정리).
  안 보냄 → 제외 · 실패 + 보냄 → 주의 · 실패 + 모름 → 확인 중 · 아직 받지 못함 → 확인 중 · 정상 pull 인데 그 수집기의 신선한 값 0 → 주의(오래됨) · 그 밖 → 정상.
  신선한 값 수는 `allMeasuredPower` 의 `physicalOut.remoteFresh`(수집기별 · 신선도 컷 뒤 · 물리 중복 제거 **전** — 같은 서버를 중앙 iDRAC 으로도 폴해도 그 엣지는 보낸 것이다).
  기록 파일을 못 읽으면(읽기 오류) 모름이고 쓰지 않는다(원본 위에 덮지 않게) · 손상은 캐시라 새로 시작 · 못 읽은 hosts(`''` · null)는 '안 보냄' 이 아니다(`numOrNull`).
- 등록부를 못 읽은 부분은 수를 '—' 로 · 모름 — `loadRegistry()` · `loadCollectors()` 는 읽기 오류 때 빈 목록을 주므로 오류 표지를 먼저 본다('등록 0대' 로 말하지 않는다 · R2).
- 판정은 로컬 · 원격을 따로 내고 합친다(주의 > 모름 > 정상 > 꺼짐 — 부분은 정상에 넣지 않는다 · 이유 문구는 최종 등급의 것만). 첫 수집 전 · 집계 못 읽음 · 증거 없음은 행 전체 모름.
  데모(목)는 폴 대상 0대인데 합성 값이 있다 — '데모 — 합성 표본(장비 폴 없음)' 으로 밝힌다.
- **반증 5회차(재현 7건) 반영** — 구조(증거를 스냅샷에 · 같은 시점 규칙)는 유지하고 경계를 고쳤다:
  ① 수집기 상태는 capture 와 **같은 키(원래 꼴)** 로 읽는다 — 손으로 적은 숫자 id(`id: 7`)를 settle 이 `'7'` 로 읽어 '읽는 사이 끝난 pull' 로 오인 · 정상으로 세어
  '오래된 표본뿐인데 정상(물리 0대)' 이었다(`loadCollectors` 는 읽을 때 id 를 글자로 바꾸지 않는다). 읽는 사이 끝난 pull 은 이제 정상이 아니라 확인 중이고,
  행에는 불변식 '정상이면 물리 실측 > 0(아니면 판정 보류)' 을 둔다. ② 주기 pull 꺼짐(`COLLECTOR_PULL_INTERVAL_MS=0`)은 증거 `pullerOn` — 원격은 기대 출처가 아니다:
  그 수집기의 신선한 값이 있으면 정상, 없으면 출처 아님(`pullOff` · 칸에 사실을 적는다 — 로컬 폴러 꺼짐과 대칭). **상태 꼴로 갈래를 나누지 말 것**(반증 6회차 A 재현 —
  처음 수정은 '상태 없음' 만 출처 아님으로 봐서 자기등록 버전 표지 · 업그레이드 표지 · 미검증 등록 표지 · 즉시 당김 한 번이 있으면 영구 '확인 중' · '실패 중' · '오래됨' 이었다). ③ 긴급중단 중에는 `store.refresh` 가 돌지 않아 스냅샷이 언다 —
  `getServiceCheck` 가 `isStopped()` 를 넘기고 행은 '긴급중단 중 — 판정하지 않습니다'(모름 — '첫 수집 전' · '집계 못 읽음' 보다 원인 문구가 앞선다:
  긴급중단이 켜진 채 기동하면 첫 수집이 오지 않는다 · 6회차 B). 마지막 주기가 중단으로 멈춘 기록은 '풀린 뒤 폴이 아직 끝나지 않아 확인 중'.
  ④ 실패 중인데 보내는지 기록이 없는 곳(이 기록을 쓰기 전 판에서 올라온 **업그레이드 첫 기동** · 등록 뒤 한 번도 받지 못함)은 '확인 중' 이 아니라 **판정 보류**(`unrecorded`) —
  수십 번 실패한 엣지를 진행 중인 확인처럼 말하지 않는다. 문구는 원인을 단정하지 않는다(기록 파일 읽기 오류 · 상한 초과도 여기 — 6회차 C). DB 의 원격 전력 키(`rmt:<host>`)에는 수집기가 없어 기록을 씨앗으로 채울 수 없다.
  ⑤ 데모 '합성 표본' 문구는 물리 값이 있을 때만(시드 전 '출처 없음' 과 겹치지 않게). ⑥ 연결부를 **실제 진입 함수로** 시험한다(`test/healthPowerWiring3741.test.js` —
  127.0.0.1 가짜 엣지 `pullNow` · 즉시 당김 `pullCollectorByAgent` · 불통 iDRAC `pollNow` · 긴급중단 · pull 꺼짐 · 불통 엣지는 연결을 받자마자 끊는 서버 —
  닫은 포트 번호를 다시 쓰면 병렬 시험이 그 번호를 잡을 수 있다). 반증이 재현한 '스윕을 통과하는 행동 회귀'(수동 폴에서만 주기 기록 · 보낼 때만 기록)를 이 시험이 잡는다.
- 상태 파일 `collector-power-state.json` 은 복원 때 **지금 것 유지**(`backup/stagedRestore.js` KEEP_OBSERVED — 마지막으로 본 수집 대상의 상태 · 지금 파일이 없을 때만 백업 판본).
  **한계(정정 — 3회차 절의 '재시작 직후 한 주기 주의 가능(추정 E1)' 은 증거를 스냅샷으로 옮겨 없앴다)**: ① 로컬은 여전히 있음/없음 판정이다 — 대상 일부가 멈춰도 다른 값이 있는 동안 정상
  (원격은 수집기별로 본다) ② 판정은 스냅샷 주기만큼 늦다 ③ 재시작 직후 첫 pull · 첫 폴까지는 '모름(확인 중)' 이다(정직한 부팅 단계) ④ 한 번도 정상 pull 을 받은 적 없는 엣지
  (새 등록 · **이 판으로 올라온 첫 기동 때 이미 끊겨 있던 엣지**)가 끊겨 있으면 보내는지 몰라 '판정 보류(모름)' 다 — 복구돼 정상 pull 을 한 번 받으면 기록된다
  ⑤ 폴 주기가 던지면 기록하지 않는다 — 매 주기가 던지면 이 행은 '확인 중' 이고, 던진 주기를 따로 경고하는 행은 없다('iDRAC 폴 주기(센서·전력)' 행은 소요 · 경과만 본다) ⑥ 첫 기록은 5초 지연 쓰기라 그 안에 비정상 종료(SIGKILL · OOM)하면 남지 않는다.
  ⑦ **주기 pull 꺼짐이면 '보내던' 엣지가 죽어도 이 행은 주의로 올리지 않는다**(반증 7회차 1 — 주의로 올리면 pull 꺼짐 정상 운영에서도 값이 늘 오래돼 영구 주의 · 6회차 A-c).
  칸에 '그 가운데 이 기동에 받던 값이 오래된 곳 N' 으로 사실만 적는다. 즉시 당김(`pullCollectorByAgent`) 실패는 상태에 남지 않고(로그만 — 기존 동작) 'collectors' 행은 pull 주기만 본다 —
  수집기별 실패를 알리는 행은 없다(별건 — 다만 '엣지 포탈(에이전트)' 행은 전 엣지 가운데 가장 최근 push 가 15분을 넘으면 주의라, 엣지가 1곳뿐이거나 전 엣지가 멈춘 경우는 그 행이 잡는다).
  '받던 값이 오래된 곳' 은 이 기동 기준이라 재시작 뒤 이미 죽어 있던 엣지는 '받지 않는 곳' 과 구별되지 않는다(반증 8회차 관찰). ⑧ 지속되는 '모름'(판정 보류 · 긴급중단 · 등록부 못 읽음)도 화면 배지는 공용 표시 규약(v2.742 — unknown = '확인 중')을 따르고
  정기 보고 detail 은 주의 · 실패 행만 싣는다 — 이유는 이 행의 본문에만 있다(별건 — 모든 행에 걸친 표시 규약).
  회귀 `test/healthPowerRow3741.test.js`(판정 · 증거 셈 · 기록 파일 · 스윕) + `test/healthPowerWiring3741.test.js`(실제 진입 함수) — 변이 69/69
  (소스 스윕으로만 잡히는 것: 증거 찍는 순서 · try · 즉시 당김의 기록 · 정리 위치 · 건너뜀 조건).

### 11-20 남은 의심 정리(2026-12-17 · 사용자 선택 '전부' · 회귀 `server/test/bmPending1217.test.js` · 웹 `bmPending1217.test.js`)

- 출처: PR #1142 '의심(세지 않음)' 4건 + sanitizeUnknown 화면 · PR #1141 정비 창 시계 차 · storage.md v2.971 ⑧ 전용 시험 없음.
- **① 엣지 봉투 정제**(`central/bmUsageEdgePull.js` · `bmusage/publicFields.js`): (a) 대상 안의 엣지 시각 `license.at` · `hbaBasis.at` 은 꼴 'at' — 수신 시각으로 자르고 원본은 **그 객체의** `atRaw`(엣지가 보낸 atRaw 는 표에 없어 버린다)
  (b) 엣지 봉투 수치는 **십진 표기만** — `util/decNumOrNull.js`(`Number('0x10')===16` · '0b11' · '0o7' 을 못 읽음으로 · 64자 선검사 · 앵커 정규식). 공용 numOrNull 은 그대로 두고 수신 경계에서만:
  bmUsageEdgePull 전체 · bmPerfSanitize(시각 인자 포함) · bmMaintCapSanitize · bmPowerCapSanitize · bmIdleSanitize · bmLogsPull · bmCollectHealthSanitize. 지수 표기('1e3')는 받는다(설정 범위 판정 peakWindowSOf 와 정의가 다르다 — 그쪽은 설정 칸 규칙)
  (c) 글자 목록 원소 상한 64 → 256(license.names 가 엣지 위임에서만 64자로 끊겼다 — 원소 수 32 그대로)
  (d) 중앙이 버린 수를 `/tools/bm-usage/edges` row.`sanitized { unknown, dropped }`(전체 범위만 — truncated 와 같은 판단)로 내리고 엣지 표 대상 수 칸 아래 한 줄(`bmUsageText.edgeSanitizedText`).
  ⚠ 'dropped' 는 객체 아닌 원소와 상한(SNAP_LIST_MAX 등)을 넘어 뺀 원소를 함께 센다 — 문구 '형식 밖 항목' 은 그 둘을 묶은 말이다.
- **② 정비 창 시계 차**: 중앙 `/api/central/bm-maint` 응답에 `serverNow` · 엣지 워커(`agent/bmMaintPull.js`)가 요청 전후 가운데와 견줘 `store.centralSkewMs`(왕복 절반 + 2초 이하 0 · 왕복 60초 초과 · 차 24시간 초과 · 구버전 중앙은 null — 옮기지 않음) →
  `saveDeployed(..., { skewMs })` 가 지금 창 · history 모두 `shiftCentralStamps`(at · confirmedAt · endedAt · deleted.at 을 엣지 시계로 · 만든 시각은 엣지 지금보다 미래로 두지 않음). 일정 · endedOccStart · edits[].at 은 옮기지 않는다.
  매 인출마다 **중앙 원문에서** 옮긴다(누적 없음 — 시험이 두 번 인출로 고정). 배포 파일 · 워커 상태에 `skewMs` · 콘솔 경고(NTP 확인 권장). 결과: 같은 창의 숫자가 중앙 · 엣지에서 시계 차만큼 다르다(같은 실제 순간).
  **남은 것**: 시계 차를 못 잰 경우(구버전 중앙 등)에 중앙이 크게 앞서면 미래 at 자르기로 born 이 인출마다 그 시각으로 밀린다(예전에는 지난 구간이 아예 없었다 — 회귀 아님 · 추론).
- **③ SAN 전체 피크 합**: 라우트 반복문을 `bmstor/ioSeries.js sanAllPeakRaw` 로 옮기고 전용 시험(평균 합 바닥 · null 칸 · 어레이 아닌 끝점 · 모두 0).
- **④ 디스크 시간 32비트 넘침 근거**(storage.md v2.971 ④): 커널 `block/genhd.c diskstats_show` — v3.10 은 `%u` + `jiffies_to_msecs`(unsigned int 반환), 최신 master 는 `(unsigned int)div_u64(nsecs, NSEC_PER_MSEC)` · `jiffies_to_msecs(io_ticks)` — 2^32 ms ≈ 49.7일. RHEL 백포트 커널 실물은 미확인.
- 검증: 변이 15건 모두 잡힘(바닥 · 십진 검사 · at 자름 · 64자 · 저장 이동 · 워커 측정 · 지운 시각 · 미래 at · perf 판정 · perf 시각 · history 이동 · 하위 정제 2 등) · 반증 1인 — 확정 중간 1(워커 시험이 미래 at 자르기에 가려 공허) · 낮음 4(하위 정제기 · perf 시각 시험 · 생성 문서 · JSDoc) 모두 반영.
- **아직 자르지 않는 엣지 시각(기존 잔여 · 이번 범위 밖)**: authStops[].since · 스냅샷 at · 추이 points.t · 장치 firstTs/lastTs · nics at.

## (v3.100.0) 물리서버 관리 — `#/tools/physical-servers`

시안 `docs/design/physical-server/`(2026-12-18 사용자 컨펌 '이 시안으로 구현'). 사용자 결정: 보증 만료·랙 위치는 수집하지 않으므로 1차에서 뺀다 ·
식별 LED 같은 새 Redfish 쓰기 경로는 만들지 않는다(동작은 iDRAC 웹 · 원격 명령 · iDRAC 통합 추이 · 기존 상세 창으로 연결) · 전체 검증.

- **판정을 새로 만들지 않는다** — `server/src/idrac/physicalBoard.js` 는 조립만 한다: 부품 = `serverPartsCell`(+ `withKinds` 로 종류별 최악 상태 `badKinds` —
  `summarizeServerParts` 가 같은 추출 결과로 만든다, 개수 요약 불변) · 흡기 = `roomTemp.classifySensor`(inlet 만) · 기준 = `inletStatus`(27℃ 초과 주의) ·
  신선도 = `sampleMaxAgeMs`(폴 주기로 넓힌 경계) · 구분 = `serverInScope({ baremetal })`(서버 분석 › 구분과 같은 판정) · 법인 = 명시 datacenterId → vCenter 할당.
- **상태 우선순위** fault(부품 장애) > warn(부품 경고 · 흡기 27℃ 초과) > unknown(부품 판정 불가 · 인벤토리 낡음) > ok. 흡기 '못 읽음' 만으로는 상태가 바뀌지 않는다
  (KPI 의 흡기 못 읽음 개수로 따로 보인다).
- **못 읽은 값**: CPU·흡기·전력·전원 상태·메모리는 null(0 W 도 측정값이 아니다) · 합계·평균은 읽은 서버만 · 전력은 `wattsPartial` 로 부분 합을 밝힌다.
  엣지 축약 인벤토리에는 powerState 가 없어 위임 서버의 전원은 '—' 다(지어내지 않는다 — 넓히려면 엣지 compactInv 와 중앙 `INV_SHAPE` 를 한 쌍으로).
- **범위**: 두 라우트(`GET /admin/idrac/physical-board` · `/detail?key=`) 모두 adminOnly + `scopeIdracServers(req, analysisServersWithRemote())`(req 없이 —
  요청 필터 없음) · 상세는 범위 안 목록에서만 키를 찾고 밖·없음은 같은 404 · 응답 행은 필드를 골라 만든다(서버 객체 펼침 금지 — 등록부 행에 BMC 계정·비밀번호가 있다).
  화면은 무거운 API 라 마운트 1회 + 새로 고침(폴링 금지). 회귀 `server/test/physicalBoard3100.test.js`(변이 12건 모두 잡힘) · `web/src/views/tools/physicalServersText.test.js`.
- 반증 1인 low 3건 반영: 메모리 값 `memGiBOf`(빈 글자·불리언 → null) · 이벤트 탭 agent 후보에 수집 서버 이름(idracScan inventoryResponse 와 같은 두 후보) ·
  범위 표지는 `idracScopedAccount`(전체 범위 데모 계정은 범위 계정이 아니다).
- **남은 것**: 랙 위치는 main 에 생긴 랙 실장도(`rack`)가 서비스 태그로 iDRAC 와 잇는다 — 위치 칸에 붙이는 것은 다음 작업 후보(1차는 사용자 결정으로 제외).
  상세 칸을 열 때마다 전 서버 목록 · 귀속 색인 · 전력 목록을 다시 만든다(클릭 1회 · 실측 안 함).

- **대역 스캔은 로그인이 통한 것을 본 장비에만 대역 계정을 적는다**(v3.130 — 난수 비밀번호 정책): 서비스 루트(인증 없음)는 답하고 로그인 단계에서 무응답 · 끊김 · 5xx 인 장비를 예전에는 ‘로그인 성공’ 으로 읽어,
  병합 등록이 서버마다 다르게 바꾼 비밀번호를 대역 공통 비밀번호로 덮고 인증 정지도 풀었다(재현). `probeIdrac` 이 `loginUnknown` 을 싣고, `registerScanned` 는 이미 등록된 장비면 계정 · 이름 · 서비스태그를 그대로 둔다(발견으로는 세므로 교체에서 지우지 않는다).
  거부(401)는 전부터 등록하지 않았고, 거부가 있는 스캔은 법인 교체가 병합으로 내려간다. ⚠ 표지는 엣지도 보내야 한다 — 옛 엣지의 현지 등록은 예전 그대로다. 회귀 `server/test/idracScanLoginUnknown.test.js`.
- **iDRAC 비밀번호의 출처 — 일괄 변경이 바꾼 값은 공통 값이 덮지 않는다**(v3.130 반증 consumers · secweb · policy): 서버마다 다른 비밀번호를 쓰는 iDRAC 을 여러 대가 함께 쓰는 값이 덮던 길이 넷이었다(재현 — 분류가 적힌 CSV 다시 올리기 ·
  엣지 등록 배포 · 일괄 등록 · 대역 스캔). 등록부 항목의 표지 `pwBy: 'rotate'`(`idrac/registry.js` ‘비밀번호의 출처’) 하나로 막는다.
  - 표지는 **서버 안의 호출이 옵션으로만** 붙인다(`updateServer(id, body, { pwBy })` — 본문의 `pwBy` 는 읽지 않는다). 다른 값이 들어오거나 접속처(주소 · 계정)가 바뀌면 떨어진다. 표지를 모르던 판이 바꾼 항목은 중앙이 원장과 견줘 채운다(`pwrotate/idracLink.js fillRotateMarks` — 하루 한 번 + 서버 등록 분석 직전).
    3.129 이하로 되돌려 등록부를 저장하면 표지가 사라진다(값은 그대로). 엣지에서 옛 판이 바꾼 항목은 원장이 없어 다음 변경 · 재검증 때 채워진다.
  - 덮을지의 판정은 `keepsRotatedPassword` 하나 — 분석의 경고(`idrac-rotated-kept`)와 적용(`applied.idracKept`)이 같은 함수를 쓴다. **같은 장비 · 같은 계정**일 때만 지킨다: 다른 계정 · 다른 주소를 적은 행은 사람이 접속 정보를 새로 정한 것이다. 그 서버만 바꾸려면 iDRAC 화면에서 직접 넣는다.
  - **판정은 서비스 태그를 보지 않는다**(v3.141 8차): 태그가 다르면 새 장비로 보던 중간 판은 일괄 등록 · 엣지 배포 · 주기 스캔이 태그의 글자가 다르다는 것만으로 바꾼 비밀번호를 공통 값으로 덮었다(배포판에서 지키던 것 — 재현 · 회귀 `server/test/pwrotateUnit3141.test.js` ⑨). 장비를 바꿔 끼웠으면 그 서버만 iDRAC 화면이나 키볼트의 전용 계정에서 직접 넣는다.
    일괄 변경 원장의 ‘다른 장비’ 판정은 따로다: `provenTag`(등록 줄의 태그 = 수집기가 그 주소에서 읽은 태그)를 두 때에 모두 알고 다를 때만이다(`docs/design/admin-password-rotation/RULES-v3.141.md` §9-1).
  - 지키는 행은 **저장된 주소 표기**를 쓴다 — `10.0.0.1:443` 같은 다른 표기를 넣으면 접속처가 바뀐 것으로 읽혀 비밀번호가 버려진다.
- **대역 스캔과 자기 비밀번호 장비**(같은 회차): 주기 스캔은 등록부의 저장값이 대역 값과 다른 장비에 **로그인하지 않는다**(`scanAuth.js` ⑥ `own-password` — ‘한 번 거부된 뒤’ 가 아니라 보내기 전에 안다). 인증 실패도 정지도 아니라 따로 센다(`ownPassword` · `ownPasswordSkipped` · `ownPasswordFailed`) —
  `authSkipped` 에 넣으면 ‘부분 결과’ 로 법인 교체가 영영 병합으로 떨어진다. 그 등록은 교체가 지우지 않는다(`keepAddrs`). 예외: 표지가 없고 주 폴러가 **그 저장값으로 거부당해** 멈춘 장비는 대역 값으로 한 번 시도한다(정지 기록을 못 읽는 동안은 확인이 아니다). 수동 스캔은 시도하되 몇 대인지 말한다.
  - 등록된 장비는 **주소로** 찾는다(id 로만 찾으면 이름 붙인 장비에 둘째 줄이 생겨 그 줄이 거부된다) · 사람이 정한 vCenter · 사용 여부를 지킨다(주기 스캔이 매 주기 지웠다 — 재현) · 교체 범위는 스캔한 법인이다(항목에 적힌 법인이 아니다).
  - 로그인됐으면 **같은 계정**의 저장값이 틀린 것이라 바꾸고 `overwrote`(주소 · 계정 이름만)로 알린다 → 원장에 거부 표지(`noteScanOverwrites`). 엣지 스캔이면 회신에 실어 중앙이 표시한다(그 잡의 대역 안 · 그 엣지가 맡은 대상만). **다른 계정**이면 저장값이 틀렸다는 근거가 아니다 — 사람이 정한 항목과 일괄 변경 항목은 저장 계정을 둔다.
  - ⚠ **옛 엣지의 한계**: 3.129 이하 엣지는 ⑥ · 주소로 찾기 · `loginUnknown` · `overwrote` 를 모른다 — 그 엣지의 스캔은 예전처럼 대역 값을 보내고 덮으며, 회신의 새 칸은 0 이 아니라 null(모름)이다. 난수 비밀번호를 쓰는 법인은 엣지를 먼저 올린다. 할당 스캐너(`agent/scanner.js`)의 덮음은 엣지 등록부에만 반영되고 중앙 원장에는 알리지 않는다(폴러가 거부되지 않으므로 정책 준수 현황도 모른다).
  - 회귀: `server/test/idracPwSource.test.js`(18건) · 정책 준수 현황 쪽은 `server/test/pwrotatePolicyTruth.test.js`.
  - ⚠ 관찰(2026-12-25 v3.136 작업 — 원인 미확인 · 다음 점검 첫 후보): 전량 시험을 Chromium 측정과 동시에 돌릴 때 '엣지 스캔의 법인 교체도 …' 1건이 `stop: null`(기대 true)로 한 번 실패했다. 단독 3회는 18/18 통과 — 부하에서 정지 기록 읽기 시점이 갈리는 것으로 추정(재현 못 함).
- **스캔하는 사이 바뀐 장비 · 이름으로 등록한 장비 · 두 번 등록된 장비**(v3.130 재반증 — 셋 다 재현):
  - 스캔은 장비에 로그인한 뒤 나머지 주소를 훑는 데 몇 분이 걸린다. 그 사이 일괄 변경이 바꾼 장비를 스캔 등록이 대역 값으로 되돌려 썼다. `makeScanAuthPolicy().start` 가 시작할 때의 등록부 지문이고, 등록하는 모든 길은 그것을 `registerScanned(…, { scanStart })` 로 넘긴다 — **새 등록 경로를 만들면 반드시 넘긴다**(넘기지 않으면 예전 동작이다).
    원장의 거부 표지(`noteScanOverwrites`)도 스캔을 시작한 뒤 바꾼 계정에는 남기지 않는다. 엣지 회신에는 시작 시각이 없어 잡을 만든 때로 견준다.
  - host 가 이름(DNS)인 등록은 이름 칸(`hostNames`)에 적힌 주소로 알아본다(`namedHostIps`) — 주기 스캔이 대역 값을 보내지 않고 둘째 줄을 만들지 않는 데까지만 쓴다. 저장 계정을 고치려면 **서비스 태그가 같아야** 한다. 주소로 등록한 줄의 이름 칸은 서버 OS 의 주소일 수 있어 쓰지 않는다.
  - 예전 스캔이 만든 둘째 줄(번호 = 주소)이 있어도, 난수로 바뀐 이름 등록 줄과 태그가 같으면 대역 값을 보내지 않는다(`scanAuth.js isOwn`). 이름 칸에 주소가 없으면 알 수 없다 — 남은 한계다.
  - 같은 iDRAC 인가는 `pwrotate/storeEntry.js bmcRel` 하나가 정한다(태그 · 실행 위치 · 법인). 태그 열쇠는 `bmusage/commonTag.js tagKey` 하나다(자리표시 값은 없는 것으로 본다). 스캔이 덮은 줄과 원장을 적은 줄이 달라도 같은 장비면 표시한다.
  - **법인 관리 전환과 만나는 자리**(판 5-2 ~ 5-4 를 합치며 찾음): 엣지 스캔의 거부 수에서 자기 비밀번호로 등록된 장비의 것(`ownFailed`)은 빼고 본다 — 판정이 둘이다(`idracHandover.js judgeFirstScan` · `edgeIdracRanges.js directTarget`), 새 판정을 만들면 같이 뺀다. 중앙의 스캔 요청 회신도 그 수를 싣는다.
    중앙 직접 대역을 넘기면 중앙의 서버별 비밀번호를 지운다. 난수로 바꾼 서버는 엣지가 그 값을 모르면 아무도 수집하지 못하므로, 엣지가 **지금도** 수집하는 것(최근 20분의 센서)이 확인되지 않은 서버를 미리 보기가 이름으로 말한다(`randOnly` — 미리 본 것의 지문에도 든다). 막지는 않는다: 값은 일괄 변경의 기록에 남는다.
  - 일괄 등록(`bulkAddByIps`)은 난수로 바뀐 장비의 주소를 건너뛰고 `rotatedSkipped` 로 말한다. 회귀: `server/test/idracScanChanged.test.js` · `pwrotateSameThing.test.js`.

## (v3.132.0) 물리서버 상세 드로어 — OS 줄 커널 · 부품 장애 ‘못 읽음/값 없음’(2026-12-25 시안 대조 수정)

- **커널 출처는 베어메탈 사용률의 OS(SSH) 수집 하나**(사용자 결정 ‘OS SSH 수집 값’): `uname -r`(`parse/linuxHealth.js kern=`) → `usage.js detail.hfacts.kernel` → `health.js cells.uptime.kernel`.
  iDRAC 인벤토리(iSM)의 OS 이름과 **출처 · 시각이 다르다** — 화면 설명(title)에 따로 적는다(`drawerText.js osLine`). 커널을 iDRAC 값으로 지어내지 않는다.
- `/tools/bm-folders/hw` 의 `kernel` · `kernelAt` 은 `routes/api/bmFolders.js kernelFor` 하나: 대상 해석은 추이와 같은 `resolvePerfTarget`(법인 · 키 쌍 · 범위 · 가림 토큰) + `perfTargetFail`.
  이 노드 서버는 **최신 행 한 줄**(`bmusage/db.js latestDetailOf` — 기본 키 조회, `latestUsage({json:true})` 전량 읽기 금지 · 드로어를 열 때마다 부른다),
  엣지 서버는 중앙이 이미 받은 보관분(`rec.snap.perf[].detail.health` — 중앙 정제 `healthOf` full)에서만 — **엣지에 따로 묻지 않는다**(WAN 왕복 없음).
  엣지 값이 64자(정제 `str(…, 64)` 상한)로 꽉 차면 잘렸을 수 있어 싣지 않는다 · 꼴(`^[A-Za-z0-9._+-]{1,80}$`)이 아니면 버린다(잘라 쓰지 않는다) · 실패는 커널만 비운다(하드웨어 응답을 막지 않는다).
  `kernelAt` 은 OS 수집 시각(`os_at`)이 있을 때만(0 으로 채우지 않는다). 회귀 `server/test/bmDrawerKernel.test.js`(세 갈래 응답 소스 스윕 포함).
  **법인 미지정 서버는 찾지 않는다**(반증 6 — 법인 조건 '' 은 ‘아무 법인’ 이라 다른 법인의 같은 키 서버 커널이 붙을 수 있다 · `/trend` 의 `m.corp &&` 와 같다).
  대상 목록(`currentTargets` — 함대 분류, 대상 수에 비례 · 측정하지 않았다 — 처음 적은 ‘실측 17~20ms’ 는 근거 없는 수치였다)은 커널 찾기 전용으로 **15초 기억**(`ttlShared` — 진행 중 호출 공유 · 실패는 기억하지 않음 · 지우는 것은 시각뿐).
  쓰기 · 전원 조작 · 추이 경로의 `D.targets` 는 그대로 매번 계산한다 — 기억을 그쪽으로 넓히지 말 것(15초 늦은 대상으로 장비에 명령이 갈 수 있다).
- **부품 장애 수가 없을 때의 글자는 기능 상태로 가른다**(사용자 결정 ‘구분해서 표시’): 서버의 장애 수 null 은 `svcInventory.js faultsOf` — 부품 장애 기능 상태(`faultsMeta.reason`) 하나로만 생긴다
  (행 종류와 무관 — ESXi 행도 서비스 태그로 센다). `unreadable` 만 ‘못 읽음 — 0건이 아닙니다’, `off` · `no-db` · 상태 모름은 ‘값 없음 — 0건이 아닙니다’(`drawerText.js faultUnreadText` — 목록 응답 `faultsMeta` 를 드로어에 넘긴다).
  ⚠ 정정(2026-12-25): 시안 대조 보고에서 ‘값이 구조적으로 없는 행 = ESXi · 엣지 수집 서버’ 라고 했던 것은 틀렸다 — 위 기능 상태가 유일한 원인이다.
- **v3.136 물리서버 폴더 본 표 넘침 — 세 번째 재발이라 구조로**(시안 대조 B1 · `docs/design/bm-folders`): 1440 에서 법인 · 폴더를 고르면 표 1047 / 상자 807(사이드바 접어도 979) → '전력' 이 가로 스크롤 뒤.
  본 표만 `table.bmf-main` — 칸은 띄어쓰기에서 접힘(keep-all · anywhere 금지) · 상태 점 + 이름은 한 덩어리(`bmf-nm-k`) · 폴더 경로 폭 상한 170px · 사용률 출처 표지 · 사유 글 접힘.
  측정 `scripts/ui-fit/screenLayouts.cjs` ①(3단 폴더를 목 서버에 실제로 만들고 · 엣지 받는 길 · 긴 OS 이름을 응답에 끼워 1440 펼침 · 접음 · 1920 · 1440 펼침은 모든 법인 뿌리).
  ⚠ 정정(반증 M3): 첫 판에 적은 '수정 판 807/807' 은 그 데이터(kr-south · 이름 20자 · 여유 31px)에서만 맞았다 — 이름이 24자인 법인은 817 / 807 로 넘쳤다.
  이름을 통째 nowrap 으로 묶은 것이 원인이라 `HostName`(구분 글자 뒤 `<wbr>` · 점과 첫 마디만 붙임)으로 바꿨고, 가장 나쁜 값(24자 · 46자 FQDN · 상한보다 긴 한 낱말 폴더)을 넣는 검사를 더했다.
  반증 M4: 폴더 경로 상자(max-width)는 `overflow-wrap: break-word` — 상한보다 긴 한 낱말('PRODUCTION_ORACLE_RAC_CLUSTER_SEOUL01')이 옆 칸을 덮었다(새로 만든 결함이었다).
  반증 L4: 넓은 화면(1700px~)은 경로 상한 260px(170px 이면 1920 에서도 경로가 괜히 두 줄).
  반증 2회차: 이름 나누기를 정규식 뒤보기로 쓴 첫 판은 옛 Safari 에서 화면 전체가 오류 상자(N1) → `bmFolders/hostSegments.js`(글자 반복).
  구분 글자가 없는 긴 이름('BMHANADBPRODSEOULCLUSTERNODE0001' 32자)은 접을 자리가 없어 914 / 807 로 넘쳤다(L-b) → 이름 폭 상한 130px(1700px~ 220px) + break-word.
  130px 는 대문자 16자 이름이 들어가는 폭이다(그 데이터에서 표 최소 770 / 807). 측정 ① 가장 나쁜 값에 이 이름을 넣었다(이 이름만 낱말 끊김 허용).
  **한계(타협)**: 1366 · 1280(사이드바 펼침)은 열 최소 폭 합(약 775~800)이 상자(733 · 647)보다 커서 아직 넘친다 — 시안 열을 빼야 맞으므로 사용자 결정 사항으로 남겼다.
  폴더 경로가 좁은 칸에서 최대 5줄로 접혀 행이 높아진다(폴더 안에서 보는데 전체 경로를 다시 적는 열 — 상대 경로로 줄일지는 시안 변경이라 묻지 않고 바꾸지 않았다).


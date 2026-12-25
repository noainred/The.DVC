# 그룹 A 결과 (목 서버 4911, tmp/a)

## bareos-backup — 메뉴 #/tools/bareos-summary · #/tools/bareos-detail · #/tools/backup-detail (구현 BareosSummaryTool/BareosDetailTool 계열 + Backup Detail)
- 상태: README '구현됨 v2.828.0' + §9 '구현 결과'(차이 표 5줄). 대조한 아트보드: Global(통합)·Corp(법인별)·Narrow(400)·Main(Detail ①~⑥). 재현 못 함: 없음(데모 Director 는 잡 5개뿐이라 법인별 화면에 VM 1대·Bareos 방식 VM 0 — 행 수·막대 비교는 제한적).
- 참고: 시안 이후 v2.835(백업 정책 5범주)·사전 점검(bareos-precheck)이 같은 화면에 얹혀 시안과 다른 부분이 섞여 있음 — 아래 '후속 변경 추정' 으로 표시.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Global | KPI 가 시안 7장 → 구현 4장(법인·Director / 보호 VM / 마지막 결과 / 확인 필요). 시안의 '잡 등록'·'지금 백업 중'·'오래된 백업(총 용량 PB)'·'미등록·방식 불일치' 가 '확인 필요' 한 장에 합쳐짐 | 구성 다름 | 기록 안 됨(§9 에 KPI 수 언급 없음) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/design-bareos-backup-BareosGlobal-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-summary-1440.png |
| 2 | Global | 법인 바로가기 칩 바(28개 법인 + 상태 점)·'다빈치/IRS/주의' 칩이 없음. 대신 '전체/확인 필요/정상/모름/점검 경고' 필터 + 법인 이름 검색 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 3 | Global | 법인별 표 열: 시안 '법인·Director·Bareos VM·커버리지 막대·성공·경고·실패·진행·미등록·N일+ 경과·복원 지점·용량·마지막 백업·열기→' → 구현 '법인·Director·보호 VM·마지막 결과(막대)·사전 점검·SD 디스크 여유·확인 필요·용량·마지막 백업'. 복원 지점 열·'열기 →' 링크 열 없음, 성공/경고·실패/진행/미등록/경과 숫자 열은 막대 한 칸 + '확인 필요' 로 압축 | 구성 다름 | 일부 기록(§9: '통합 KPI 최근 24시간 결과 → 마지막 결과'만). 열 압축·복원 지점 열 삭제는 안 적힘. 사전 점검·SD 열은 시안 이후 추가(bareos-precheck, 추정) | 〃 | 〃 |
| 4 | Global | '우선 확인' 표 2개(실패·결과 모름 / 미등록·오래된 백업, 각 '왜' 배지·마지막 성공·로그/다시 조회/설정/지금 백업 링크) → 구현은 '지금 확인할 것' 표 1개(필터 탭 전체·실패·미등록·오래된 백업·백업 없음). 데모는 비어 있어 열 서식은 확인 못 함 | 구성 다름(애매 — 필터 탭으로 합친 설계 변경일 수 있음) | 기록 안 됨 | 〃 | 〃 |
| 5 | Global | 사전 점검 경고 배너(붉은 큰 블록)가 구현에만 있음 | 더해진 요소 | 시안 이후 추가(bareos-precheck, 추정) | - | 〃 |
| 6 | Corp | KPI 7 → 4(Bareos 방식 VM / 잡 등록 / 마지막 결과 / 확인 필요). '지금 백업 중'·'오래된 백업'·'백업 용량·복원 지점 평균' 개별 타일 없음 | 구성 다름 | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/design-bareos-backup-BareosCorp-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-1440.png |
| 7 | Corp | 법인 바로가기 칩 바 없음(대신 ‹ select › 이전/다음) · 머리 카드 '이 법인 VM·백업 방식·방식 불일치·최근 24시간' 4줄 → 한 줄 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 8 | Corp | 선택 바(체크박스 · 보이는 VM 전체 선택 · 선택 반전 · 지금 백업▾ · 'Bareos 대상에 등록 →') 와 표의 체크박스 열이 구현에 없음 | 기능 누락 | 기록 안 됨(§9 '표준 검증' 만, 시안 ④ 설계 4.2 의 버튼 동작 언급 없음) | 〃 | 〃 |
| 9 | Corp | 표 열: 시안 '전원·용량·마지막 백업(레벨·결과)·복원 지점·스케줄·레벨·잡·상태' → 구현 '전원·용량·마지막 실행(결과·레벨·바이트)·마지막 백업·잡·상태' — 복원 지점·스케줄·레벨 열 없음. 폴더 줄 막대는 있음 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 10 | Corp | 오른쪽 상세 패널: 시안 버튼 3개(지금 백업▾·복원…·로그)+'백업 대상에서 보기'+최근 실행 5건 표(시작·레벨·결과 배지·바이트), 항상 표시 → 구현은 VM 클릭 전 안내문만, 클릭 후 패널에 '운영에서 열기 → 실행·결과·복원' 한 버튼. 지금 백업·복원·로그 버튼 없음. 필터 탭 일부('방식 불일치' 등)는 '더 보기' 로 접힘 | 기능 누락(버튼) / 구성 다름 | 기록 안 됨(시안 4.2 는 '기존 TargetsTab 동작을 그대로 호출' — 구현은 링크로 대체) | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-click-1440-after.png |
| 11 | Corp | '칸 읽는 법' 범례 카드가 구현엔 하단 한 줄 + '읽는 법 ⓘ' 로 축소 | 서식·문구 | 기록 안 됨 | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-1440.png |
| 12 | Narrow | 400px: 시안은 열 3개(이름·결과·용량)+한 줄 요약으로 줄인 폴더 트리 · 탭 줄 가로 스크롤 · KPI 2열 4장. 구현 400 은 표가 PC 열 그대로라 오른쪽이 잘림(열 헤더 '용량' 에서 끊김), 사전 점검 표도 오른쪽이 잘림 | 구성 다름(애매 — 표 내부 가로 스크롤일 가능성, 확인 못 함) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/design-bareos-backup-BareosNarrow-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-400.png |
| 13 | Main(Detail) | 시안 ①~⑥(Bareos 칩·Bareos 백업 카드·방식별 용량·Bareos 백업 필터·선택 시 'Bareos 대상으로 등록 →'·백업 열 Bareos 줄). 구현 Detail 은 v2.835 '백업 정책 5범주'(Veeam·Bareos·SSH·백업 안함·확인 필요) 체계로 개편돼 카드·필터 구성이 시안과 다름('실제 Bareos' 카드·'Bareos 그룹 등록 →' 링크는 있음). 데모는 Bareos 0 이라 ⑥ 열 서식은 확인 못 함 | 후속 변경 추정(애매) | 일부 기록(§7 v2.835 는 코드 주석에만 — README 는 안 적음) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/design-bareos-backup-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-backup-detail-1440.png |
- 판정 메모: 차이 있음(통합·법인별 모두 KPI 수·바로가기 바·선택 바·상세 패널 버튼·복원 지점/스케줄 열 누락. §9 표에 없는 차이가 다수).

## bareos-cancel — 메뉴 #/tools/bareos-backup/targets(단일 취소) · /live(진행·이력) · /groups(그룹 카드) (구현 BareosCancelModals.jsx · BareosLiveTab.jsx · BareosGroupsTab.jsx · BareosBackupTool.jsx)
- 상태: README '구현됨 v2.867.0' + §9 '시안과 다르게 한 것' 3줄. 대조한 아트보드: CancelSingle(모달)·Main(진행·이력, 일부)·Narrow(미대조). 재현 못 함: CancelGroup 모달·GroupCard·그룹 회차 띠·멈추는 중 띠·실행 중 행의 '취소…' 열·멈추는 중 판정 칩 (데모에 백업 그룹 0개, 데모 Director 는 잡을 '대기' 로만 보여 줘 '실행 중' 행이 안 생김) → 코드로만 존재 확인(BareosCancelModals.jsx 그룹 모달에 범위·다음 회차 건너뛰기·이름 재입력, BareosLiveTab.jsx 415~432 그룹 회차 띠·'회차 중단…', BareosGroupsTab.jsx 941 '회차 중단…'). Flow 는 설명용 도식이라 대조 안 함.
- 데이터 넣은 방법: 백업 대상 패널에서 '지금 백업 → 시작' 으로 데모 잡을 실제 실행(소스 수정·설정 편집 없음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | CancelSingle | 확인 창: 지금/하는 일/결과 3줄 + '알아 둘 것' 3줄 + 닫기/취소 보내기 — 시안대로. 시안의 '실행 중' 칩·그룹 줄·진행량(%·속도)·다음 증분 안내 일부가 없음(단건·데모라 데이터 없음, 추정) | 서식·문구(경미/애매) | 부분(§9 에는 없음) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/design-bareos-cancel-CancelSingle-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-single-modal-1440.png |
| 2 | Main | 진행 현황: 시안 7 KPI(실행 중 / 대기 / 멈추는 중 / 오늘 성공 / 경고 / 실패 / 취소) → 구현 5 KPI(실행 중 · 대기 · 처리 속도 · 오늘 끝난 백업(성공/실패·경고·취소) · 오늘 저장한 양) | 구성 다름 | 기록됨(§9 '시안 ① 의 KPI 멈추는 중·오늘 취소는 새 카드 대신 기존 카드의 보조 줄… 카드 수를 늘리지 않음') — 속도·저장한 양 카드는 별도 개편(추정) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/design-bareos-cancel-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-live-expanded-1440.png |
| 3 | Main | '시작 대기 38' 상자 → §9 '그룹 회차 띠의 보냄 n/N 으로 합쳤다' 기록됨. 구현에는 '대기' 탭 + 사유 모름 안내 띠 | 구성 다름 | 기록됨(§9) | 〃 | 〃 |
| 4 | Main | 실행 중 표 열: 시안 'VM · 그룹·실행 · 레벨 · 시작·경과 · Director 상태 · 진행량/기준 · 지금 속도 · 판정 · 동작(취소…)' → 구현 표는 'VM · jobid · 레벨 · 보냄 · 경과 · 진행량/기준 · 속도 · 파일 · 상태 · Director 상태', 동작 열이 화면에 안 보임(대기 행이라 없는 것인지 확인 못 함 — 소스에는 291행 표에 '판정 · 동작' 열이 있음). 실행 행 재현 못 해 애매 | 애매(확인 못 함) | 기록 안 됨 | 〃 | 〃 |
| 5 | GroupCard·CancelGroup | 재현 못 함 — 데모에 그룹이 없음. 소스 확인만: 회차 중단 모달(범위 2택·다음 회차 건너뛰기·이름 재입력) 있음. 시안의 상단 4칸 카운트(시작 대기·Director 실행 중·끝남·보내는 중 덩어리)가 모달 안에 있는지는 확인 못 함 | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/design-bareos-cancel-GroupCard-1440.png | (없음) |
- 판정 메모: 확인한 범위(단일 취소 모달)는 시안대로. 진행·이력 화면은 KPI 구성이 시안과 다르나 §9 에 기록됨. 그룹 회차 중단 화면은 데이터 없어 확인 못 함 — 메인이 그룹을 만들어 재현 필요.

## bareos-errlog — 메뉴 #/tools/backup-summary 의 '통합 에러 로그' 구획 (구현 BackupSummaryErrors.jsx · BackupErrorDrawer.jsx · BareosJobLog.jsx)
- 상태: README '구현됨 v2.872.0' + §7 '시안과 다른 점' ①~⑤. 대조한 아트보드: Main(따로 보기+서랍)·Grouped(묶어 보기, 부분). 재현 못 함: 묶음 로그 서랍(데모에 같은 모양 Bareos 실패가 1건뿐 — '묶음 로그' 버튼 0개)·States·Narrow(400 서랍은 안 열어 봄 — 400 캡처는 목록만: /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/app-summary-400.png, 가로 넘침 0)
- 데이터 넣은 방법: 별도 없음(데모 취소 건 1개가 '실패'로 잡혀 서랍을 열 수 있었음 — 앞 bareos-cancel 에서 데모 잡을 실행·취소해 만든 행).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 서랍: 머리(jobid·잡 이름·칩·VM·끝 시각)·요약/타임라인/원문 탭·하단 ‹ 이전 n/N 다음 ›·'이력에서 열기 →' 있음. 시안의 '원문 복사'·'Full 로 지금 실행' 하단 버튼 없음, '같은 모양 N건 중 k번째' 머리 문구 없음(구현은 1/1), 탭 이름이 '타임라인 · 볼륨'·'원문 로그'(시안 '타임라인'·'원문') | 서식·문구 / 기능 누락(Full 실행·원문 복사 위치) | 기록됨(§7 ①Full 단추 없음 ⑤원문 복사 위치). 탭 이름·'k번째' 머리는 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/design-bareos-errlog-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/app-errdrawer-1440.png |
| 2 | Main | 목록: 시안 열 '시각·법인·솔루션·대상·결과·메시지·같은 모양·열기'. 구현 동일 + 보기 세그먼트(따로/묶어 보기 41)·기간 선택. 시안에 있던 '로그 · 이력 →' 열기 칸 있음(Bareos 행). 서랍 열면 목록이 가려지는 폭(시안은 목록 일부가 보임) — 구현 서랍이 목록 열 일부를 덮음 | 서식(경미) | 기록 안 됨(경미) | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/app-errsection-1440.png |
| 3 | Grouped | 묶어 보기: 구현에 '건수' 열(배지)·'펼치기' 버튼·시각 범위(처음~마지막) 있음 — 시안과 같은 구조. 묶음 행의 '대상' 이 시안은 'pv-…-* 15대' 형태인데 구현은 'BJ-Dev 28대' 식(Veeam 묶음만 데모에 있어 Bareos 묶음 서식 확인 못 함) | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/design-bareos-errlog-Grouped-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/app-grouped-1440.png |
| 4 | Grouped | 묶음 로그 서랍(13건 같은 오류 · 대조 목록 · 다시 읽기 · 낱건으로 보기) 재현 못 함. §7 ② 로 진행 막대가 없다는 건 기록됨 | 재현 못 함 | 일부 기록 | 〃 | (없음) |
| 5 | Narrow | 시안 400: 목록 카드 → 구현 §7 ③ 으로 표(가로 스크롤) 유지로 기록됨 | 구성 다름 | 기록됨(§7 ③) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/design-bareos-errlog-Narrow-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-errlog/app-summary-400.png |
- 판정 메모: 대체로 시안대로(차이는 §7 에 대부분 기록). 서랍의 '원문 복사'·'k번째' 문구는 기록 밖 경미 차이. 묶음 로그 서랍·States 는 확인 못 함.

## bareos-precheck — 메뉴 #/tools/bareos-summary(띠·열) · #/tools/bareos-detail(카드) · 설정 › Bareos 백업 서버 › 공통 기본값·수집(구현 BareosHealth.jsx · BareosSummaryTool.jsx · BareosDetailTool.jsx · BareosSettings.jsx)
- 상태: README 상태 줄 '구현 대기' 는 낡음(§8 결정 4 가 '구현 기준'; 코드에 BareosHealth.jsx·bareosHealthText.js 존재, 화면에서 동작 확인). README 에 구현 기록 절이 없음. 대조한 아트보드: Main(현황)·Corp(법인 카드)·Settings·Narrow. 재현 못 함: Mail(메일 본문·메일 종류 표 — 설정>알림·메일 쪽은 안 열어 봄)·중앙 직접 법인 카드(2번째 카드)·Flow(도식).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 경고 띠·표 열('사전 점검'·'SD 디스크 여유')·필터 칩('점검 경고 8')·열 서식(배지+문구, 값/총량/약 n일) 시안대로. KPI 4번째 '사전 점검' 칸 없음 → §8 결정 4 로 의도적 | - | 기록됨(§8-4) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/design-bareos-precheck-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-summary-1440.png |
| 2 | Main | 표 Director 열: 시안 '정상 · 폴란드 · 엣지 edge-pl-01'(엣지 이름) → 구현 '정상 + 북미 법인(데모) · 중앙 직접'. 엣지 이름 표기는 데모가 중앙 직접이라 확인 못 함 | 애매 | 기록 안 됨 | 〃 | 〃 |
| 3 | Corp | 법인 '사전 점검' 카드: 항목 4행(배지·상세·조치)·불가 띠·'지금 점검' 버튼·디스크 스파크라인·최근 7회 있음. 차이: ① 시안의 '설정 →' 링크 없음 ② '최근 7회' 가 시안은 색 사각 7개+날짜 범위, 구현은 글자 화살표 줄('정상 → 정상 … 불가') ③ 카드 머리 한 줄('점검 시각 · 엣지 이름 · 소요')은 있으나 시안의 '메일 보냄(상태 나빠짐) · 회복되면 1통 더' 문구 없음 | 서식·문구(경미) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/design-bareos-precheck-Corp-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-1440.png |
| 4 | Corp | 두 번째 카드(중앙 직접 법인용 '참고' 배지) 재현 못 함 — 데모 법인 대부분이 중앙 직접인데 카드는 법인마다 1장만 보임(첫 법인만 확인) | 확인 못 함 | - | 〃 | - |
| 5 | Settings | 사전 점검 행: 켬·시각·디스크 기준 4칸·알림 3칸·저장·'지금 전 법인 점검'·마지막 실행 요약 있음. 차이: ① '항목 · 어떻게 · 정상 · 경고 · 불가 · 모름' 항목 설명표 없음 ② 디스크 기준 입력이 한 줄이 아니라 줄바꿈으로 흩어짐(입력칸이 넓어 '여유 15 % … 14일 … 위험 …' 이 3줄로 쪼개짐) ③ 설정 위치가 법인별 설정 탭 → 설정 메뉴(설정 › 백업 › Bareos 백업 서버)로 옮겨짐(v2.878 '설정 이동', 추정). 하단 '메일 발송 종류 표' 는 이 화면에 없음 | 구성 다름(설명표 누락)·서식 | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/design-bareos-precheck-Settings-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/app-settings-1440-after.png |
| 6 | Narrow | 400: 시안은 법인 카드 목록(상태 배지·'열기 →')+카드형 사전 점검. 구현은 표 유지(Director 열 이후가 잘려 사전 점검·SD 열이 안 보임, 가로 스크롤은 표 안쪽 추정) | 구성 다름 | 기록 안 됨(README §6 '400px: 표 대신 법인 카드' 로 계획됐으나 구현 기록 없음) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/design-bareos-precheck-Narrow-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/app-summary-400-crop.png |
| 7 | Mail | 확인 못 함(메일 미리보기·종류 표 화면을 열지 않음) | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/design-bareos-precheck-Mail-1440.png | - |
- 판정 메모: 차이 있음 — 400px 법인 카드 미구현, 설정 항목 설명표 누락, 법인 카드 '설정 →'·색 이력 사각. README 가 낡아 구현 기록이 없음.

## isilon-node-clients — 메뉴 #/tools/storage-mon → 장비 PS-FRA-01 상세 모달 › 노드 부하 추이 (구현 web/src/views/tools/storageNodeLoad/NodeClientsDrawer.jsx · ClientDistView.jsx · NodeLoadPanel.jsx)
- 상태: README '구현됨 v2.937.0' + §8 '시안과 달라진 것' 6줄. 대조한 아트보드: Main(드로어+프로토콜·busy 묶음)·Rebalance(클라이언트 분포). 재배치 못 함/안 봄: Flow(설정·산수 도식 — 설정 폼은 안 열어 봄). 400 캡처 안 함(모달 내부 스크롤 화면이라 이번엔 1440 만).
- 데이터: 데모 장비 PS-FRA-01(별도 설정 없음) — 표본·클라이언트 합성 있음. 클라이언트가 노드마다 1노드 '고정'(비중 100%)이라 행렬이 단색.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 드로어가 오른쪽 패널이 아니라 노드 부하 구역 안 구획 | 구성 다름 | 기록됨(§8 '모달 겹침 회피') | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/design-isilon-node-clients-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/app-drawer-1440.png |
| 2 | Main | 드로어 타일: 시안 3타일(전체 ops/s·네트워크 In/Out+CPU+busy·클라이언트 N/관측) → 구현 3타일(창의 클라이언트·지금(마지막 표본)·프로토콜 창 평균 ops/s). 시안의 In/Out·CPU·busy 타일 없음 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 시안의 '프로토콜 구성(ops)' 얇은 분할 막대(NFS 72% · SMB 24% · S3 4%) 없음(문구 'nfs 550 · http 304 · smb 181' 로 대체) | 서식 누락 | 기록 안 됨 | 〃 | 〃 |
| 4 | Main | 시안 드로어 하단 '재배치 참고' 박스(고정 N개가 ops 83%, 옮기면 약 N ops/s, '클라이언트 분포 보기에서 보기 →')가 드로어에는 없음(분포 보기 쪽에 후보 목록은 있음) | 기능/문구 누락 | 기록 안 됨 | 〃 | 〃 |
| 5 | Main | 노드 × 프로토콜 24시간 평균 표(NFS/SMB/S3 ops·지연·전체 ops·busy·IOPS·구성 막대) 가 구현 화면에서 안 보임 — 노드 부하 패널 위쪽 탭 구성에는 디스크 busy·IOPS·프로토콜 ops/s·지연(ms) 토글만 보이고 표는 확인 못 함 | 애매(확인 못 함) | 기록 안 됨 | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/app-panel-1440.png |
| 6 | Main | 클라이언트 표 열: 시안 '클라이언트·이름(인벤토리)·프로토콜·ops/s·In·Out' → 구현 '클라이언트·이름·프로토콜·지금·창 평균·In·Out·지연·이 노드 비중·다른 노드' (더 많음, 이름 출처(VM/IP 대장) 괄호 표기 없음) | 서식 다름(경미) | 기록 안 됨 | 〃 | 〃 |
| 7 | Rebalance | 행렬: 시안은 8노드 열이 한 화면에 들어가는 컴팩트 격자(칸 = 비중 %, 단일 색조). 구현은 표 안에 노드 열 8개 + 주 노드·비중 열이 있어 가로·세로 스크롤 상자 안에 갇히고 노드 7·8 열이 잘림 | 서식·구성 다름 | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/design-isilon-node-clients-Rebalance-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/app-dist-s0-1440.png |
| 8 | Rebalance | 재배치 후보: 시안은 3열 표(지금·제안·옮기는 ops/s, 칩 '고정') → 구현은 번호 목록 문장 형태('demo-smb-81 … 노드 2 → 노드 3 · 1,158 ops/s · 옮긴 뒤 …'). 노드 쏠림 막대는 있음(쏠림 배지 ×배수) | 서식 다름 | 기록 안 됨 | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/app-dist-s2-1440.png |
| 9 | Rebalance | 시안의 상단 컨트롤(값: ops 비중/In+Out/ops/s · 프로토콜 전체/NFS/SMB/S3 · CSV 내보내기)·헤더 이동 경로 — 구현에서 확인 못 함(스크롤 위쪽에 가려짐) | 확인 못 함 | - | 〃 | - |
- 판정 메모: 차이 있음(드로어 타일·프로토콜 막대·재배치 참고 박스 누락, 행렬이 스크롤 상자에 갇힘, 후보 표→문장). §8 에는 드로어 위치 이동 등만 기록됨.

## isilon-node-load — 메뉴 #/tools/storage-mon → PS-FRA-01 상세 모달 › 노드 부하 추이 (구현 storageNodeLoad/NodeLoadPanel.jsx · NodeGraphView.jsx)
- 상태: README '구현됨 v2.931.0' + §8 '시안과 다르게 한 것' 7줄(1차 설계). 대조한 아트보드: Main(히트맵+순위+합계+노드 표)·Multiples(소형 다중)·Narrow(400). 안 본 것: Current(⓪ 지금 상태 — 구현 전 화면 기록)·States(6종 상태 — 데모에서 재현 불가: 이력 없음·DB 비활성·엣지 위임 등)·Flow(도식).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | '표로 보기' 버튼(시안 머리 왼쪽)과 값을 표로 읽는 쌍둥이 표가 구현에 안 보임 | 기능 누락(애매 — 못 찾았을 수 있음) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/design-isilon-node-load-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/app-nl-1440-s0.png |
| 2 | Main | 히트맵 행 라벨에 노드 IP(10.94.42.181…) 병기가 시안에 있는데 구현은 '노드 1' 만 | 서식 | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 4번째 타일: 시안 '표본 24/24 주기 · 읽지 못한 노드값 3개' → 구현 '지난주 같은 요일 대비 +3%' (지난주 비교 ⑤ 를 추가) / 읽지 못한 값 안내는 위 띠 문장으로 | 구성 다름 | 기록됨(§8 '지난주 비교(⑤)… 타일 대비 %') | 〃 | 〃 |
| 4 | Main | 컨트롤 줄: 시안 [기간·네트워크·디스크(쓰기/읽기/합계)·보기(히트맵/소형 다중/겹쳐 보기)] → 구현은 디스크에 busy%·IOPS, CPU, 프로토콜 버튼과 보기에 '클라이언트 분포'·'연결 그래프' 가 추가 | 더해진 요소 | 기록됨(2차 isilon-node-clients 설계) | 〃 | 〃 |
| 5 | Main | 노드 표: 시안은 체크 상자 열 + '추이 24h' 열 → 구현은 둘 다 없음 | 구성 다름 | 기록됨(§8 '추이 열은 넣지 않았다', 체크 상자는 겹쳐 보기 안으로) | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/app-nl-1440-s1.png |
| 6 | Main | 합계 추이 차트 제목 문구·범례 위치 약간 다름, 지난주 비교 선(범례 '지난주 같은 요일') 추가 | 서식 | 기록됨(§8 ⑤) | 〃 | 〃 |
| 7 | Multiples | 소형 다중 카드(노드명·평균 In/Out) — 구현은 카드 안 문구 'In 115 Mbps · Out 266 Mbps'(시안 '평균 In … Out …'), 한 줄 5카드. 겹쳐 보기 아래쪽은 확인 못 함 | 서식(경미) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/design-isilon-node-load-Multiples-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/app-multi-1440.png |
| 8 | Narrow | 400: 모달이 화면 폭으로 줄고 컨트롤이 줄바꿈, 타일 1열, 가로 넘침 0 — 시안과 같은 방향 | - | - | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/design-isilon-node-load-Narrow-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-load/app-nl-400-s1.png |
- 판정 메모: 대체로 시안대로(차이 대부분 §8 에 기록). 확인 못 한 것: '표로 보기' 존재 여부·States 6종·Current.

## san-cvp-traffic — 호스트 상세 #/hosts/<id> 'SAN 경로·트래픽' · #/tools/san-switch '호스트 귀속' 모달 · #/tools/san-flow (구현 HostSanSection.jsx · SanHostAttrib.jsx · SanFlowTool.jsx)
- 상태: README '§7 구현 기록(v2.920 A 단계) · §8 B 단계 · §10 C 단계 구현 기록 · §11 남긴 것' — 시안 폴더에 10장(HostNet·HostSan·SanAttrib·DataMap + C1~C4). 대조한 것: HostSan/C1-HostSanPath(호스트 상세 묶음)·SanAttrib(귀속 화면)·C2-FlowVision. 확인 못 함: HostNet·DataMap·C1-SanAttribIpf·C3-EndpointLoc(VM 상세 CVP 위치 카드)·C4-DataMap(캡처만 해 둠, 대조 안 함 — 시간 부족).
- 데이터: 데모 호스트 vc-eu-central:esxi-eucentral-01 — ESXi 경로 카운터(C-①) 데이터는 데모에 없어 '경로별 실측' 표·분배 규칙 효과는 재현 못 함('아직 측정 전' 문구).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | C1-HostSanPath | 호스트 상세 '분배 규칙 · 우선순위' 카드(4단계 번호 목록: 실측→확정→IPF→분배 불가)와 하단 '출처' 칩 줄이 구현에 안 보임(구현은 한 줄 설명 문장) | 구성 누락(애매 — 접힘 가능성) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/design-san-cvp-traffic-C1-HostSanPath-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-hostsan-crop-1440.png |
| 2 | C1-HostSanPath | '라이선스 없이 납니다' 경고 띠(Flow Vision 라이선스 없음 2대 칩) → 구현은 설명 문장 한 줄에 합쳐짐('Fabric Id 있음 96 · 없음 66') | 서식·구성 | 기록 안 됨 | 〃 | 〃 |
| 3 | C1-HostSanPath | 24시간 처리량 차트: 시안 스토리지별 막대(실측 창 24개, 공백 구간 표시) → 구현은 HBA 포트 합 단일 선 차트 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 4 | C1-HostSanPath | KPI 5장: 시안(기간 전송 합·실측 분배·추정 분배·교차검증·지금 읽기/쓰기(ESXi)) ↔ 구현 5장(24h 전송 합·확정+실측 비율·추정(IPF·포트 비율)·지금 읽기/쓰기(스위치)·지금 읽기/쓰기(ESXi 경로)) — 같은 구성, 라벨 약간 다름. 경로별 실측 표(HBA·타깃 WWN·패브릭·경로 상태…)는 재현 못 함 | 확인 못 함 | 일부 기록(§10 C-① 정직 기록 — 1시간 주기 5분 표본) | 〃 | 〃 |
| 5 | HostSan(초안) | 호스트 상단 KPI에 'SAN 24h 읽기/쓰기'·'SAN 지금 처리량' 타일 — 구현 상단 KPI 줄에는 없음 | 구성 다름(초안 아트보드 — 애매) | 기록됨(§7 '기간 바이트는 읽기/쓰기로 나뉘지 않는다') 일부 | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/design-san-cvp-traffic-HostSan-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-host-top-1440.png |
| 6 | HostSan | HBA↔스위치 포트↔Zone↔스토리지 '조닝 체인' 그림(체인 박스·연결선)과 멀티패스 카드가 구현에 없음 | 기능/서식 누락(애매) | 기록 안 됨(§7 은 '새 묶음 SAN 경로·트래픽' 만 언급) | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-hostsan-crop-1440.png |
| 7 | SanAttrib | 시안은 보기 세그먼트 '호스트 귀속' 인데 구현은 헤더 버튼 + 모달 | 구성 다름 | 기록됨(§7 ①) | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/design-san-cvp-traffic-SanAttrib-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-attrib-1440.png |
| 8 | SanAttrib | 모달 내용: 시안 '스토리지별 트래픽 호스트 스택 막대 + 귀속 신뢰도 규칙 카드 + 호스트×스토리지 행렬 + 정리 후보 표' → 구현 상단은 법인 칩 대량(28개)·IPF 보정 표·Fabric Vision 라이선스 목록·스토리지별 귀속 바이트 막대. 스택 막대(호스트 색 쪼개기)·신뢰도 규칙 카드는 보이지 않음(모달 아래쪽은 안 열어 봄) | 구성 다름(애매) | 기록 안 됨 | 〃 | 〃 |
| 9 | C2-FlowVision | 레이아웃: 시안은 2×2(왼쪽 위 스위치·라이선스 표 · 오른쪽 위 '플로우 만들기' 폼(호스트·HBA·포트·타깃·미리보기 명령·OTP) · 아래 실행 로그 · 플로우 결과). 구현은 한 열 세로 쌓기(실행 기록 → 플로우 결과 → 스위치 표), 만들기 폼은 상시 패널이 아니라 행 '만들기' 버튼 | 구성 다름 | 기록 안 됨(§10 은 '화면 판독으로 고친 것: 폼을 표 위로' 만 언급) | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/design-san-cvp-traffic-C2-FlowVision-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-flow-1440.png |
| 10 | C2-FlowVision | 헤더 칩('운영 작업·스위치 설정 변경'·'admin · OTP 재인증 · 감사 로그')·KPI 5장·경고 박스 있음. 플로우 결과 표 열 중 'SID→DID'·'프레임 Tx/Rx'·'바이트(1h)' 가 구현에선 'Rx/Tx Mbps'·'ESXi 실측 대비'·'호스트·HBA' 로 다름(설명 후속 변경 §11 ③④ 추정) | 서식 | 일부 기록(§11) | 〃 | 〃 |
- 판정 메모: 차이 있음(호스트 상세 분배 규칙 카드·스토리지별 막대 차트 누락, SAN Flow 화면 레이아웃 다름). 데모 데이터 부족으로 확인 못 한 항목 많음.

## san-storage-perf — 메뉴 #/tools/san-storage (현황 · 어레이 상세 · /check · /mapping) (구현 SanStorageTool.jsx · SanStorageDetail.jsx · SanStorageCheck.jsx · SanStorageMapping.jsx)
- 상태: README '구현 v2.948.0' + §8 '시안과 달리 한 것 9줄' + §8.1 Chromium 판독 기록. 대조한 아트보드: Main(현황)·Detail(어레이 상세)·Check(성능 점검). 안 본 것: Directors(벤더별 디렉터 카드)·Mapping(분류·매핑 — 캡처만 해 둠 /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/app-mapping-1440.png)·States 8종·Narrow(400 캡처만: /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/app-main-400.png, 가로 넘침 0).
- 데이터: 데모 어레이 54대(시안 9대)라 행 수만 다름.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 현황 구성(KPI 5·법인/벤더/정렬 필터·표 열·편중 경고·합계 카드)은 시안대로. 차이: 머리 버튼 '기준(임계값) 설정'·실시간 알약 옆 CSV 가 현황 탭에 없음(점검 탭에 있음), '표/용량×성능' 보기 토글이 더해짐, 오른쪽 아래 카드 '법인별 비중' 이 구현에선 보이지 않음(편중 경고 카드는 구현 화면 하단, 확인 못 함) | 서식·구성(경미) | 일부 기록됨(§8 #5 '법인별 비중 대신 합계·상태') | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/design-san-storage-perf-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/app-main-1440-top.png |
| 2 | Detail | 상세는 시안대로(KPI 4·디렉터별 쌓기 차트·디렉터 카드·포트 표·요일×시간 히트맵). 차이: 구간 이동이 슬라이더 대신 날짜 입력 2개+'구간 보기' · '어레이가 보고하는 디렉터 성능' 카드는 '값 없음·수집 전' | 구성 다름 | 기록됨(§8 #1·#3) | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/design-san-storage-perf-Detail-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/app-detail-top.png |
| 3 | Detail | 포트 표 오른쪽 끝(피크 포화도 값 잘림·상태 열 안 보임) — §8.1 에서 '27px 잘림 → 열 병합으로 고침' 이라 했는데 1440 캡처에서 여전히 오른쪽이 잘려 보임(표 안쪽 가로 스크롤일 가능성 — 확인 못 함) | 애매(결함 가능) | 고침으로 기록됐으나 재현됨 | 〃 | 〃 |
| 4 | Check | 판정표 열·아이콘·요약 칩 시안대로. 차이: 시안은 오른쪽 '판정 규칙' 패널(좌우 배치) → 구현은 표 아래로 내려간 전폭 규칙 표 · 'PDF 내려받기' 대신 '알림·월간 보고서·이력' 버튼(후속 기능) · '수집 상태' 열 추가 | 구성 다름 | 일부 기록(§8 #2 PDF·이력은 다음 판 — 이후 구현됨, README §8.1 후속 절) | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/design-san-storage-perf-Check-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/app-check-1440-top.png |
| 5 | Main/States | 상태 8종·Directors·Mapping 미대조 | 확인 못 함 | - | - | - |
- 판정 메모: 대체로 시안대로(차이 대부분 README §8 에 기록). 상세 포트 표 오른쪽 잘림 1건은 재확인 필요.

## unity-iface — 메뉴 #/tools/storage-mon › '🔌 인터페이스' 탭 (구현 web/src/views/tools/storageIfaces/StorageIfacesView.jsx · IfaceDevicePanel.jsx)
- 상태: README '구현됨 v3.35.0' + §9 '시안과 다른 점' ①~⑤. 대조한 아트보드: Main(전 장비)·Device(장비 한 대). 안 봄: States 6종·Narrow(400 미캡처).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | KPI 6장 → 7장(링크 다운 추가), '사용량 못 읽는 장비' 사유별 박스 추가 | 더해진 요소 | 기록됨(§9 ②) 일부 — 사유 박스는 안 적힘 | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/design-unity-iface-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/a-top.png |
| 2 | Main | 포트 표가 1440 에서 표 폭 1598px > 상자 1139px 로 오른쪽 가로 스크롤 — 시안의 '24시간(1시간 칸·피크)' 띠 열과 '올라간 인터페이스·WWN' 열이 첫 화면에서 안 보임(평균 열에서 끊김). (v2.780 선례의 '열 숨김' 패턴) | 서식·결함 가능(애매) | 기록 안 됨 | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/a-top.png |
| 3 | Main | 변화 이력 표와 '이 표를 읽는 법' 카드는 아래에 있음(시안대로, 구현은 이력 표가 더 좁고 '읽는 법' 이 더 길어짐) | - | - | 〃 | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/a-bot.png |
| 4 | Device | 포트 배치(SPA/SPB 칸·I/O 모듈 라벨)·SP 균형 막대·포트 상세 차트·이더넷 인터페이스·속도 변화·수집 출처 — 시안대로. 이더넷 SP 균형 막대 추가 | 더해진 요소 | 기록됨(§9 ⑤) | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/design-unity-iface-Device-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/d2-top.png |
| 5 | Device | 장비 화면은 새 주소 대신 탭 안 전환(← 전 장비) | 구성 다름 | 기록됨(§9 ③) | 〃 | 〃 |
- 판정 메모: 대체로 시안대로. 전 장비 표의 가로 넘침 열(24칸 띠·올라간 인터페이스)은 메인 재판독 필요.

## snapshots — 메뉴 #/tools/snapshots (구현 web/src/views/tools/VmInfoTools.jsx · tools/snapshots/)
- 상태: README '컨펌됨 · 1·2·3단계 구현(v3.26.0·v3.27.0·v3.28.0)' + §9 '구현에서 바뀐 것'. 대조한 아트보드: Snapshots(⑪ 1장). 400 캡처만 해 둠(/tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/app-snap-400.png, 높이 78,692px 로 매우 김 — 데모 982대 전부 펼침, 비교 안 함). 데이터: 데모 982 VM.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Snapshots | 안내 카드 4(사내 기준·VMware 권고·알림·이력 DB)·KPI 5·법인별 카드·산점도('어느 것부터 볼까')·추이·신호·표(빠른 보기·묶어 보기·정리 요청)가 시안과 같은 구성·순서. 시안의 '시안 비교 · 들어온 길' 노란 박스는 시안 전용(구현엔 당연히 없음) | - | - | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/design-snapshots-Snapshots-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/app-snap-top-1440.png |
| 2 | Snapshots | 숫자 5번째 칸 '지난 7일 +5·-3' → 구현도 같은 칸(2단계 이후 이력 반영) · 표 머리 '보류' 탭이 구현에 더해짐 | 더해진 요소 | 기록됨(§9 2·3단계) | 〃 | 〃 |
| 3 | Snapshots | 법인 카드 20곳 이상(데모)이라 카드 행 수가 다름, 'Dubai 법인 — 못 읽음' 카드 상태는 시안에 없는 상태(실제 데이터) | - | - | 〃 | 〃 |
- 판정 메모: 시안대로.

## snapshot-holds — 메뉴 #/tools/snapshots › 표 위 탭 '보류 N' · 400px 법인 카드 (구현 tools/snapshots/ · snapshots.css)
- 상태: README '구현됨 v3.36.0' + §6 '시안과 다른 것' 6줄 + v3.77.0 추가. 대조한 아트보드: SnapHolds(⑫ 탭 화면). 재현 못 함: 보류 목록 표(데모 보류 0건 — '보류 0' 탭이라 빈 상태만)·SnapHolds400·SnapCards400New/Now(400 법인 카드 — 캡처는 /tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/app-snap-400.png 에 있으나 비교 안 함)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | SnapHolds | '보류 N' 탭이 지금 있는 것·정리된 것 옆에 있음(시안대로). 보류 0건이라 숫자 4장·빠른 보기·표는 확인 못 함 | 확인 못 함 | §6 에 달라진 점 기록됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshot-holds/design-snapshot-holds-SnapHolds-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/app-snap-top-1440.png |
| 2 | SnapCards400New | 400px 법인 카드 1열 구현 여부 미대조 | 확인 못 함 | 기록됨(§6) | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshot-holds/design-snapshot-holds-SnapCards400New-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/snapshots/app-snap-400.png |
- 판정 메모: 확인 못 함(데모에 보류 없음 — 메인이 보류를 걸어 재현 필요).

## storage-stale — 메뉴 #/tools/storage-mon (상태 열·KPI·끊김 배너) · 설정 › 스토리지 수집 주기 (구현 StorageMonTool.jsx)
- 상태: README 상태 줄 '시안(컨펌 전 — 구현하지 않았다)' 은 낡음 — §8 '구현 (2026-12-15)' 절과 docs/rules/storage.md v3.90.0 이 구현 기록. 대조: Main 의 KPI 라벨('수집 실패 / 끊김 / 대기')만 화면 확인(/tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/a-top.png 의 상단 KPI·이전 캡처), 끊김 배너 문구('새 값이 오지 않는 장비')는 StorageMonTool.jsx 에 존재. 재현 못 함: 끊김 상태 배지·배너·법인 칩 '끊김 N'·끊김 상세 상자·Alerts·Console·Settings — 데모에 끊김(서비스 상태 모니터링 연속 실패)이 없음(KPI '수집 실패 2' 만 있음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | KPI '수집 실패 / 끊김 / 대기' 라벨 있음. 끊김 값·배너는 데모에서 확인 못 함 | 확인 못 함 | 기록됨(§8) | /tmp/claude-0/s/107299670177/scratchpad/shots/storage-stale/design-storage-stale-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients/app-mon-1440.png(상단) |
| 2 | Settings | 시안 D '생존 확인 주기·연속 실패' 칸이 설정에 없고 포탈 서비스 상태 설정으로 보내는 구역 | 구성 다름 | 기록됨(§8 '시안과 다른 점') | /tmp/claude-0/s/107299670177/scratchpad/shots/storage-stale/design-storage-stale-Settings-1440.png | (미캡처) |
| 3 | Main | 끊김 상세 상자의 '지금 확인' 버튼 없음 | 기능 누락 | 기록됨(§8) | 〃 | - |
- 판정 메모: 확인 못 함(끊김 데이터 없음). README 상태 줄 낡음(구현 기록은 §8).

## gpu-alloc-corp-sheets — 메뉴 #/tools/gpu-alloc › '엑셀' 계층 표 내보내기 모달 (구현 GpuAllocExportModal.jsx)
- 상태: README '구현됨 v2.869.0'(구현 기록은 §5 구현 메모 표만 있고 '시안과 다른 점' 절 없음). 대조한 아트보드: ExportModal. Main(화면 변경 없음 — 모달 아트보드가 본체).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | ExportModal | 법인 칩(기본—모두 선택 배지·모두/모두 해제/화면 선택대로)·행 단계 선택·시트 체크 4개(계층·평면·안내·법인별 시트) 시안대로. 법인 칩 이름이 시안(vcenter-ap-northeast-01)과 데모(vc-ap-northeast)로 다른 것은 데이터 | - | - | /tmp/claude-0/s/107299670177/scratchpad/shots/gpu-alloc-corp-sheets/design-gpu-alloc-corp-sheets-ExportModal-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/gpu-alloc-corp-sheets/app-modal-1440.png |
| 2 | ExportModal | 법인 칩 아래 안내 문장이 '불러오는 중…'(메타 로딩) 상태로 찍힘 — 시안의 '모든 법인 9곳 · 호스트 15대 · GPU 34장' 은 로딩 끝난 뒤 확인 못 함. 법인별 시트 체크 아래 상자('고른 법인 N곳 중 GPU 호스트 있는 M곳 → 시트 M장 + 시트 이름 칩')와 파일 이름·시트 N장 줄·'엑셀 내려받기' 버튼은 모달 아래쪽이라 이번 캡처에서 못 봄 | 확인 못 함 | - | 〃 | 〃 |
| 3 | ExportModal | 시안의 '새로 추가' 배지와 '바뀌는 것 두 가지' 설명은 시안 전용(구현에 없음이 정상) | - | - | 〃 | 〃 |
- 판정 메모: 확인한 범위는 시안대로. 아래쪽(시트 수 상자·파일 이름)은 확인 못 함.

## bm-san-compare — 메뉴 #/tools/bm-storage/compare (구현 베어메탈 스토리지 › SAN 비교 탭)
- 상태: README '구현됨 v2.915(릴리스 v2.956.0)' + §8 '시안과 다르게 한 것' 5줄 + §9 비교 세트. 대조한 아트보드: Main(1440)·Chart(⑥ 장비별 성능 구역). 안 봄: Current·Alt·Corp(법인별 보기)·States·Narrow(400 캡처만 /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/app-compare-400.png, 가로 넘침 0).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 상단 설명·버튼(지금 측정·새로 고침·CSV)·카드 3(용량 사용률·전송 속도·기준 신선도)·비교 표·한눈에 막대·서버별 디스크 I/O 표 순서와 내용 시안대로. 차이: 합계 행이 표 맨 아래·피크가 전송 속도 둘째 줄·법인 칩이 공용 DeviceFacetBar(법인 20곳 칩+SAN 종류 칩+검색)로 바뀜, 하위 탭에 '비교 세트' 추가, 표에 '상태' 열 추가 | 구성 다름 | 기록됨(§8 1·2·3, §9) | /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/design-bm-san-compare-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/a-top.png · /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/a-mid.png |
| 2 | Chart | 장비별 디스크 성능(평균 막대+피크 눈금)·추이 구역은 시안(빈 자리 표시)보다 실제 구현됨(범위·지표 토글·최대 8장비 추이) | - | 기록됨(§8 정정) | /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/design-bm-san-compare-Chart-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/a-mid.png |
- 판정 메모: 시안대로(차이는 §8 에 기록).

## os-security — 메뉴 #/tools/os-security (구현 web/src/views/tools/OsSecurityTool.jsx · osSecurity*.js · server/src/ossec/)
- 상태: README 상태 줄 '결정 확정 · 별도 보안 서비스 목업 대기(구현하지 않는다)' 은 낡음 — 같은 README §5 '1차 구현에서 달라진 것'(2026-12-04 '구현시작')·v3.78~v3.87.4 디버깅 기록이 구현 기록. 시안 24장(Main·Hosts·Checks·Settings·Narrow·Intrusion·IntrusionHost·Report·Logins·LoginMail·Files·LogAnalysis·Cross·Patterns·Advisories·Summary·Targets·Proposals·Ransom·Accounts·Coverage·Flow·LogReport·SecService).
- 구현 탭은 5개(전체 현황·대상별·항목별·설정·예외·보안 서비스) — 시안의 12탭 중 종합 분석·침해 흔적·로그인 감시·위변조 파일·로그 분석·교차 분석·탐지 패턴·보안 권고 8개 탭은 화면에 없음(코드 grep: OsSecurityTool.jsx 에 해당 탭 없음, '침해' 는 보안 서비스 설명 문구에만). README 가 §6 에서 '결정 35(1차 범위 = 높음 항목 + 설정 점검)' 로 1차 범위를 줄인 것으로 보임 → 범위 밖 8탭 + 제안 3장(Ransom·Accounts·Coverage)·Proposals·Flow·Report·LogReport·LoginMail 은 '범위 밖'(미구현 추정).
- 대조한 것: Main(전체 현황)·Hosts(대상별: 대상 탭 클릭이 안 돼 못 봄)·Checks/Settings/SecService(못 봄). 데모는 보안 서비스(EPIPE) 연결 실패라 점검 결과가 일부만 나옴(회차 '끝까지 돌지 못하고 멈춤').
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 시안: 종합 분석·침해 의심 띠·점검 범위 문장·KPI 4(평균 점수·높음 실패·못 읽음·지난 점검 대비)·법인별 표(28곳 점수 막대)·먼저 고칠 항목·점수 분포·영역별 통과율 → 구현: KPI 6장 + vCenter 별 표(대상·점검함·못 읽음·겹침·판정 부족·평균 점수·높음 실패)만. 침해 띠·법인별 점수 막대·먼저 고칠 항목·점수 분포·영역별 통과율·범위 문장 '못 읽은 대상 보기→' 없음. 탭 12개 → 5개 | 기능 누락(대부분)·구성 다름 | 일부 기록(README §5 1차 범위 축소·결정 35) — 개별 위젯 누락은 안 적힘 | /tmp/claude-0/s/107299670177/scratchpad/shots/os-security/design-os-security-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/os-security/app-ov-run-1440.png |
| 2 | Hosts·Checks·Settings·SecService·Narrow | 확인 못 함(대상별 등 탭 전환 클릭이 자동화로 안 먹힘 — 주소 해시로는 탭이 안 바뀜). 5탭 이름은 시안(대상별·항목별·설정·예외)과 같음 | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/os-security/design-os-security-Hosts-1440.png | (캡처 실패) |
| 3 | 나머지 18장 | 대응 탭이 구현에 없음 → '범위 밖(미구현 추정)'. 메인이 README 결정 35·구현 절 확인 필요 | 범위 밖/애매 | README 에 1차 범위만 구현한다고 적힘(결정 35) | /tmp/claude-0/s/107299670177/scratchpad/shots/os-security/ | - |
- 판정 메모: 차이 큼 — 시안 대비 탭 12→5, 전체 현황 구성 축소. 다만 '단계적 구현' 으로 기록돼 있어 누락인지 의도된 범위 축소인지 메인 판단 필요.

## bareos-ui-v2 (추가 과제) — 메뉴 #/tools/bareos-summary(현황) · /bareos-detail(법인) · /bareos-backup/targets|restore|runs(운영) · /bareos-summary/policy · 설정
- README 상태 줄 '시안 — 사용자 컨펌 대기' 는 실제와 다름. 근거: 커밋 881a0e54 'v2.860.0 Bareos 화면 재구성 — 탭 9개를 5개로'(본문 '승인 시안 docs/design/bareos-ui-v2 1차 구현') + README §9 '구현 1차(v2.860.0)·2차(v2.861.0 복원)·3차(v2.862.0 리허설·일일 요약)' + 'Bareos 탭이 현황/법인/운영/정책·보존/설정 5개' 로 화면 확인.
- 아트보드 14장: Main(현황)·Corp(법인)·Operate(운영)·Policy(정책·보존)·Settings·Narrow·IAMap(도식)·RestoreHub/Step1/2/3/Verify/Narrow(복원)·OpsExtras. 대조: Main·Corp·Policy·Settings·RestoreHub 5장 + 400 법인(캡처만). 못 봄: Operate 상세·Step1~3·RestoreVerify·RestoreNarrow·OpsExtras·IAMap·Narrow(미캡처 대조).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 탭 5개(현황·법인·운영(관리자)·정책·보존·설정)·KPI 카드 4장(법인·Director / 보호 VM / 마지막 결과 / 확인 필요)·법인별 표·'지금 확인할 것' 표·읽는 법 — 시안과 일치(이것이 bareos-backup 절 #1·#3 의 KPI 4장·열 압축을 설명). 구현은 사전 점검 열·띠(v2.892)가 더해짐 | 시안과 일치(+후속 추가) | 기록됨(§9) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Main-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-summary-1440.png |
| 2 | Corp | 법인 화면: 시안은 ‹ select › 법인 선택(칩 바 없음)·KPI 4·필터 칩('더 보기' 접힘)·폴더 트리 표·오른쪽 패널(동작 버튼+최근 실행 5건) — 구현 select·KPI 4·'더 보기'·폴더 트리 모두 일치. 불일치: 패널이 시안은 버튼 5개(지금 백업▾·결과·로그·복원…·비활성)+최근 실행 표, 구현은 '운영에서 열기 →' 한 버튼(VM 클릭 후) | 기능 누락(패널 버튼·최근 실행) | 기록 안 됨 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Corp-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-backup/app-bareos-detail-click-1440-after.png |
| 3 | Operate | 운영 > 백업 대상: 시안 5칸 표+오른쪽 패널, 구현 동일(5칸·'대상을 고르면 여기에 상세와 동작이 보입니다' 패널) | 일치 | 기록됨(§9 구현 1차 ② 5칸) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Operate-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-targets-1440.png |
| 4 | Policy | 정책·보존: 시안 '다음 7일 일정' 카드 7개→구현 문구/표 형태로 다름(일정 카드 7개가 세로로 잘려 보임), 구성 섹션 4개 일치(일정·스케줄/JobDefs/FileSet·VM 별 정책·풀/볼륨/보존). 시안 상단 'Director 수집' 한 줄 → 구현은 수집 상태 표(Director 4행) 큼 | 서식·구성 다름 | 기록됨(§9: 두 탭을 한 화면으로 합침) 일부 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Policy-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-policy-top.png |
| 5 | Settings | 시안은 Bareos 탭 안 '설정'(왼쪽 목록+법인별 Director 표) → 구현은 설정 메뉴(설정 › 백업 › Bareos 백업 서버)로 이동 — 탭 '설정' 은 링크로 대체 | 구성 다름(후속 변경) | 코드 주석 v2.878 '설정 이동'(bareosSettingsMove2878 테스트) — README 미기록 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Settings-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-precheck/app-settings-1440-after.png |
| 6 | RestoreHub | 복원: 시안은 '복원하기·복원 검증' 탭+법인 선택+폴더 트리(체크·3대 선택·복원 시작)+우측 '지금 진행 중/최근 7일/방식 미리보기' 카드+하단 진행·최근 복원 표 → 구현: '고르는 방식(간단 목록·폴더 표·재해 복구)' 선택, 단계 1~3 안내 상자, 법인별 평면 체크 목록(폴더 트리 아님), 우측 카드 없음, 진행·최근 복원 표 없음, 복원 검증(리허설)은 아래 한 구획 | 구성 다름·기능(진행 중 카드·최근 복원 표) 미확인 | 일부 기록(§9 2차: 폴더 트리 고르기 구현이라고 적힘 — 데모 화면의 '간단 목록' 이 시안의 폴더 트리와 다른 모드) | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-RestoreHub-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-restore-1440.png |
| 7 | Narrow | 400 법인 화면 캡처만(/tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-corp-400.png) — 표 열 줄임 여부 미대조 | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Narrow-1440.png | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-corp-400.png |
- 판정 메모: 현황·법인·운영(대상)은 시안과 일치(구현됨 확인). 법인 패널 버튼·복원 진행 카드는 불일치. 아래는 bareos-backup 절 연계.

### bareos-backup 절 연계(요청 3) — 후속 시안 bareos-ui-v2 로 대체되는 줄
- bareos-backup #1 (Global KPI 7→4): 후속 시안 bareos-ui-v2 Main 으로 대체 — 그 시안과는 일치.
- bareos-backup #2 (법인 바로가기 칩 바·다빈치/IRS 칩 없음, 필터 칩+검색): 대체 — bareos-ui-v2 Main 은 필터 칩 '전체/확인 필요/정상/모름'+법인 이름 검색 → 일치.
- bareos-backup #3 (표 열 압축·복원 지점 열 삭제): 대체 — bareos-ui-v2 Main 표 열(법인·Director·보호 VM·마지막 결과·확인 필요·용량·마지막 백업·열기) → 일치(복원 지점 열은 시안 v2 에도 없음).
- bareos-backup #4 (우선 확인 표 1개): 대체 — bareos-ui-v2 '지금 확인할 것' 표 1개 → 일치.
- bareos-backup #6·#7 (Corp KPI 7→4·select 이동): 대체 — bareos-ui-v2 Corp(KPI 4·select) → 일치.
- bareos-backup #8·#9·#10 (선택 바·표 열(복원 지점·스케줄)·패널 버튼): bareos-ui-v2 Corp 는 체크박스·선택 바 있음?(시안에 '고른 VM 을 백업 대상으로 →' 버튼은 있으나 체크 열은 안 그려짐) — 열은 시안 v2 도 '폴더›VM·전원·용량·마지막 실행·마지막 백업·상태'(복원 지점·스케줄 없음) → 열 차이는 일치. 단 패널 버튼 5개·최근 실행 5건은 v2 시안에 있고 구현에 없음 → 불일치.
- bareos-backup #12 (400 Narrow): bareos-ui-v2 Narrow 와 대조 안 함 → 미판정.
- bareos-backup #13 (Detail 탭 구성): bareos-ui-v2 와 무관(후속 v2.835).

# ===== 2차 =====

## os-security — 2차 (탭 클릭으로 대상별·항목별·설정·보안 서비스 확인)
- 대조 캡처: /tmp/claude-0/s/107299670177/scratchpad/shots/os-security/t2-targets-top.png · t2-checks-top.png · t2-settings-top.png · t2-service-top.png (시안: design-os-security-Hosts/Checks/Settings/SecService-1440.png)
| # | 아트보드 | 차이 | 심각도 | 기록 |
|---|---|---|---|---|
| 1 | Hosts(대상별) | 시안: 왼쪽 표(체크박스·'고른 N대 지금 점검'·'점검에서 빼기…'·법인/전체/VM/베어메탈/높음 실패/못 읽음 칩·점수 막대) + 오른쪽 상세(점수·영역 막대·결과 칩·항목 펼침: 읽은 값·기대 값·왜·조치·기준·예외 등록). 구현: 한 줄 필터(vCenter·상태·이름 검색)+표(대상·vCenter·OS·점수·높음 실패·실패·못 읽음·지난 대비·점검 시각·사유) 500대 상한. 체크박스·선택 점검·점검 빼기·칩·점수 막대·오른쪽 상세(읽은 값/기대 값/조치) 없음(행 클릭 상세는 이번 캡처에 안 열림 — 추정 없음) | 기능 누락 | 기록 안 됨(결정 35 는 '높음 18항목' 으로 항목 수만 줄임 — 화면 요소는 언급 없음) |
| 2 | Checks(항목별) | 시안: Linux/Windows 전환·영역 묶음·결과 분포 막대·항목 상세(법인별 실패·새로 실패한 대상). 구현: Linux 9/Windows 9 전환+표(번호·항목·영역·심각도·통과·실패·못 읽음·해당 없음·예외·새로 실패). 영역 묶음·분포 막대·항목 상세(법인별 실패) 없음 | 구성 다름/누락 | 기록 안 됨 |
| 3 | Settings | 시안: 일정·범위·법인별 계정 상태·예외 목록. 구현: '주기 점검'(자동 점검·요일·시각·동시 점검·시한) + vCenter 별 대상(수집·VM·켜진 VM·Windows·방식·끔/고른 대상만) 표. 법인별 계정 상태·예외 목록 카드는 이번 캡처 범위(위쪽)에서 안 보임(아래 확인 못 함). README 410줄대 '법인 현지 시각·백업 시간대를 피하는 시각 설정은 다음 판' | 일부 범위 밖(기록됨) | 기록됨 |
| 4 | SecService | 시안: 구성도(두 프로세스)·KPI 4·법인별 보안 서비스 표·두 프로세스가 주고받는 것 표·응답 없을 때 박스·막는 것/못 막는 것 표·설치·중앙 이동·근거 자료. 구현: KPI 4(서비스·판·DB·마지막 결과)+카운터 한 줄+'막는 것/못 막는 것' 목록뿐. 구성도·법인별 서비스 표·주고받는 표·응답 없음 박스·설치/이동·근거 자료 없음 | 기능 누락(대부분) | README §5 '1차 구현에서 달라진 것'(2026-12-04) — 목업 ㉔ 과 다른 점을 적었으나 화면 요소별 누락은 일부만(호출 5개·설치 제약) |
- 범위 판정(인용): ① 침해 흔적(Intrusion·IntrusionHost·Report) = 범위 밖(기록됨) — README 419줄 '침해 흔적 수집(패턴 엔진은 만들었고 수집 자료에 적용은 다음 판)은 다음 판이다', README 결정 10 '설정 점검(1~6 단계)을 먼저 릴리스하고 침해 흔적(7~8 단계)을 다음 릴리스로', server/src/ossec/CLAUDE.md 4줄 '엣지 위임·베어메탈·메일·엑셀·침해 흔적은 다음 판'. ② 종합 분석·로그인 감시·위변조 파일·로그 분석·교차 분석·탐지 패턴·보안 권고(Summary·Logins·LoginMail·Files·LogAnalysis·LogReport·Cross·Patterns·Advisories)와 제안 3장(Ransom·Accounts·Coverage)·Proposals·Flow = 침해 흔적 이후 단계로 보이나 README 에 '미구현' 으로 개별 명시한 곳은 못 찾음 → 기록 안 된 누락(추정: 결정 10 이 7~8 단계만 명시). 또 Targets(점검 대상 고르기·'고른 서버만')는 설정 탭의 '고른 대상만…' 버튼으로 일부 구현.
- Excel 버튼(시안 머리)도 구현에 없음(ossec/CLAUDE.md '엑셀은 다음 판' — 범위 밖 기록됨).

## bareos-ui-v2 — 2차
| # | 아트보드 | 차이 | 심각도 | 기록 |
|---|---|---|---|---|
| 1 | Operate | 운영 > 백업 대상 패널: 시안 버튼 6개(취소·결과·로그·복원…·비활성·삭제) + 진행 막대 + 최근 실행 5건 + '법인 화면에서 폴더와 함께 보기 →'. 구현 패널(웹-us-0006 클릭): 레벨 select+시작/닫기, 결과·로그·복원…·비활성·삭제, 최근 실행·잡·Director·클라이언트·레벨·적용 정책·위치·등록 — 최근 실행 5건 표·'법인 화면에서 보기' 링크 없음, '지금 3건 진행 중' 띠·'법인 Director 칩에 건수' 는 있음(칩 건수 있음). 상단 '지금 진행 중' 띠 없음 | 구성 다름(경미~중) | 기록 안 됨 | 시안 /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-Operate-1440.png / 구현 /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-t3-1440-after.png |
| 2 | RestoreStep1~3 | 시안은 폴더 트리 3대 선택 → 전체 화면 '복원 — 3대' 마법사(3단계 카드 · 우측 '지금까지 고른 것' 요약 · 하단 서버 순서 설명). 구현: '간단 목록' 모드에서 왼쪽 체크 목록 + 오른쪽에 3단계 탭(1 복원 지점: VM별 복원 지점 select·체인 설명 / 2 위치·이름·네트워크: 방식·새 VM 이름·데이터스토어·네트워크 어댑터(끊은 채로) / 3 확인·OTP: 표+OTP 입력+복원 시작). 데이터스토어 여유 검사 표·덮어쓰기/FD 로컬 VMDK 방식 비교 카드·'지금까지 고른 것' 요약·OTP 6칸 분리 입력은 구현에 없음(방식은 select 한 칸) | 구성 다름·기능 일부 누락 | README §9 2차에 구현 범위 기록, 시안 대비 개별 차이는 안 적힘 | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/design-bareos-ui-v2-RestoreStep{1,2,3}-1440.png / /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-rs-step1-1440.png · app-rs-step2-1440.png · app-rs-step3-1440.png |
| 3 | RestoreHub | 이전 판정 유지(폴더 트리 대신 평면 체크 목록, 진행 중/최근 7일 카드·최근 복원 표 없음 — 복원 이력은 진행·이력 탭 맨 아래 '복원 이력(대상마다 최근 기록)' 표로 이동). '폴더 표·재해 복구' 방식 탭은 시안에 없는 추가 | 구성 다름 | 일부(§9 2차) | |
| 4 | RestoreVerify·RestoreNarrow·OpsExtras·IAMap·Narrow | RestoreVerify: 구현 '복원 검증(리허설)' 구획은 꺼짐 상태·정책 바꾸기·지금 검증 버튼만 확인(결과 표는 데이터 없음). 나머지는 캡처만 했고 대조는 못 함 | 확인 못 함 | - | |

## bareos-cancel — 2차 (데모 그룹 '데모그룹A' 생성 — 설정 폴더 bareos-groups.json 에 기록됨)
- 재현: 새 그룹 폼 → VM 4대 → '저장하고 지금 백업' → 그룹 카드 '실행 중' + '회차 중단…' 버튼 → 모달.
| # | 아트보드 | 차이 | 심각도 | 기록 |
|---|---|---|---|---|
| 1 | CancelGroup | 모달: 상단 4칸 카운트(이번 회차 실행 중 4 · 보낼 차례 0 · 그 밖 실행 중 0 · 멈추는 중 0)·범위 체크 2개(그룹 VM 전부 / 다음 회차 건너뛰기)·'알아 둘 것' 4줄·이름 재입력·회차 중단 버튼 — 시안의 구성(README §4.2)대로 | 일치 | - | 구현 /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-grp-modal-1440.png |
| 2 | GroupCard | 그룹 상세 머리에 '실행 중' 배지 + '회차 중단…' 빨간 버튼 + KPI 5칸(스케줄·다음 실행·보관·적용 풀·저장 위치) + 멤버 VM 표 + 실행 이력. 시안 GroupCard(실행 중 진행 막대(끝남·실행 중·대기)·멈추는 중 주황 테두리)는 데모가 30초 안에 끝나 '진행 막대'·'멈추는 중' 상태는 확인 못 함 | 확인 못 함(부분) | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-grp-run-1440.png |
| 3 | Main | 진행·이력 '실행 중 백업' 표: 전체 법인 칸에 그룹 실행 4건이 '대기'로 보임(실행 중 0). 열: VM(그룹명 병기)·jobid·레벨·보냄·경과·진행량/기준·속도·파일·상태·Director 상태. 시안의 '동작(취소…)' 열과 '그룹 회차 띠' 는 대기 행에서는 없음(실행 중 행이 없어 재현 못 함 — 표 하단에 jobid 상세는 있음). 이전 1차 표 #4 는 '확인 못 함 유지' | 확인 못 함 | - | /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-cancel/app-live-grp-1440.png |

## bareos-errlog — 2차
- 묶음 로그 서랍·States·400 서랍: 재현 못 함. 이유: 데모 Bareos 는 잡 실행이 합성이고, 같은 오류 문구 실패를 2건 이상 만드는 입력 경로가 설정 폴더만으로는 없음(데모 실패는 '취소' 1건과 오류 볼륨 행뿐 — 오류 볼륨은 묶음 대상 아님). 소스 확인: 묶음 서랍은 BackupErrorDrawer.jsx 에 있음(README §7 ②).

## unity-iface — 2차 (확정)
- 1440 전 장비 표: 표 scrollWidth 1598 / 상자 clientWidth 1139 / overflow-x:auto → 가로 스크롤 확정. 열 13개(법인·장비·포트·종류·링크 속도·상태·읽기·쓰기·최근 5분 사용률·기간 피크·평균·24시간(칸=피크)·인터페이스·WWN). 오른쪽 끝까지 스크롤하면 24시간 띠와 '인터페이스 · WWN' 열은 존재함(/tmp/claude-0/s/107299670177/scratchpad/shots/unity-iface/app-scrollright-1440.png) — 즉 누락이 아니라 첫 화면 밖(스크롤 뒤). 시안은 같은 열을 한 화면에 보이게 그림 → 서식 차이(스크롤 뒤로 숨음, v2.780 선례와 같은 부류, 애매→'열 숨김' 판정 후보).
- States 6종·400: 재현 못 함(이력 보관 꺼짐·엣지 미보고 등 상태 데이터 없음, 400 미캡처 — 시간 부족).

## san-storage-perf — 2차 (확정)
- 상세 포트 표: scrollWidth 646 / 부모 clientWidth 623 / overflow auto → 23px 가로 스크롤 존재(README §8.1 이 '27px 잘림 → 열 8→6 병합으로 고침, 실측 632=632' 이라 적었으나 데모 어레이 PowerStore 에서 646 > 623 로 재현). 열 6개(디렉터·어레이 포트/스위치:포트/속도/평균/최고(피크)/피크 포화도) — 마지막 '피크 포화도' 열이 23px 가려짐 = 기록과 다른 잔존 결함 후보.
- Mapping(분류·매핑): 구현은 표 하나(연결 대상 분류)+오른쪽 규칙 카드 3 — 시안의 상단 KPI 칩·보기 필터·'② 포트→디렉터 수동 매핑' 표·'변경 이력' 버튼이 이번 캡처 첫 화면에서는 ② 표가 스크롤 아래(확인 못 함). 자동 분류 열이 오른쪽에서 잘림(상자 폭).
- Directors·States·400: 재현 못 함/미대조.

## isilon-node-load · isilon-node-clients — 2차 (grep 확정)
- '표로 보기' 문자열: web/src 전체 grep 0건 → 구현에 없음(시안 Main 머리의 '표로 보기' 버튼·쌍둥이 표 누락 확정. README 1차 규약은 '표 보기 쌍둥이'를 말했으나 §8 에 미구현 기록 없음 → 기록 안 된 누락).
- 노드 IP 병기(히트맵 행 라벨): nodeLoadViz.js 라벨은 name/sub 로 노드 번호 위주, ip 병기 코드는 파이 호 위치 계산뿐 → 병기 없음(기록 안 됨).
- '재배치 참고' 박스: NodeClientsDrawer.jsx grep 0건 → 드로어에 없음 확정(재배치 후보는 ClientDistView.jsx 에만). 기록 안 됨.
- 프로토콜 분할 막대: protoSplit 막대는 NodeGraphView.jsx(연결 그래프 보기)에만 있고 NodeClientsDrawer.jsx 에는 없음 → 드로어 한정 누락 확정(기록 안 됨).

## snapshot-holds — 2차
- 재현 방법: server/tmp/a/vm-snapshot-holds.json 에 holds 4건(데모 VM 3 + 없는 VM 1) 기록 — 소스 수정 없음.
- 결과(/tmp/claude-0/s/107299670177/scratchpad/shots/snapshot-holds/app-holds-1440.png): 탭 '보류 4'·KPI 4장(보류 중·7일 안에 끝남·대상이 사라진 보류·스냅샷 없는 VM 의 보류)·빠른 보기 칩·호박색 안내띠·표(지금 상태 배지·사유·건 사람·건 날·끝나는 날·남은 기간 막대·풀기/연장…) 시안 ⑫ 와 같은 구성. 차이: 시안의 '"지금 상태" 네 가지' 범례 줄과 '고른 N건 풀기' 선택 바(선택 전)·하단 설명 3칸 박스가 구현에 없음/미확인. README §6 은 '확인 줄 표 위' 등만 기록.
- 400px 카드(SnapHolds400·SnapCards400New): 미대조.

## storage-stale · gpu-alloc · bm-san-compare · precheck · san-cvp — 2차
- storage-stale: 끊김 상태는 포탈 서비스 상태(svcstatus)의 TCP 연속 실패로만 생기며 등록 장비 주소가 실제로 끊겨야 함 — 설정 폴더 장비 등록으로 시도하지 않음(시간) → '재현 못 함(미시도)'.
- gpu-alloc 모달 아래쪽·bm-san-compare Current/Alt/Corp/States/Narrow·precheck Mail/중앙 직접 카드·san-cvp HostNet/DataMap/C3/C4: 2차에서 시간 한계로 대조하지 못함('확인 못 함' 유지).

# ===== 3차 =====
(시간 한계로 일부는 코드 존재 확인 수준. 시안 폴더 안 모든 항목을 끝까지 못 본 것은 '확인 못 함'으로 남김)

## bm-san-compare — 3차
- Alt(④ 대안): 범위 밖(기록됨) — README 113~114줄 결정표에서 ④-A(기존 도구의 'SAN 비교' 탭)·④-C(주기 하한 1분 + '지금 측정')를 채택(추천), B·D 는 대안. 구현은 A·C 와 같음(탭 'SAN 비교' + '지금 측정' 버튼 확인).
- Current(⓪ 지금 상태): 구현 전 현황 기록이라 대조 대상 아님(범위 밖).
- Corp(⑤ 법인별 보기): 법인 칩 클릭 방식은 같고(구현은 공용 DeviceFacetBar — §8 3 기록됨) 선택 시 '법인 한 줄 요약·용량·전송·비교 표' 구조 동일. 데모는 수집 직후라 Seoul 법인이 '미수집 5' 로 0 값이어서 합계 서식은 못 봄. 시안 하단 '법인은 어디서 오나'(규칙 4개)+서버 추가 폼 설명 박스는 구현 화면에 없음(설계 설명용 박스로 추정). /tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/app-corpsel-1440.png
- States·Narrow: 400 캡처(/tmp/claude-0/s/107299670177/scratchpad/shots/bm-san-compare/app-compare-400.png, 넘침 0)만 있음 — 대조 못 함.

## gpu-alloc-corp-sheets — 3차 (모달 아래쪽)
- 법인별 시트 체크 아래 상자('고른 법인 20곳 가운데 GPU 호스트가 있는 20곳 → 시트 20장' + 시트 이름 칩), 서식 목록, 파일 이름(gpu-allocation_all_…_percorp.xlsx)·'시트 24장'·'닫기/엑셀 내려받기' 있음 — 시안대로. 차이: 시안 '시트 10장(기본 3 + 목차 1 + 법인 6)' 의 내역 괄호가 구현은 '시트 24장' 만. 줄인 이름(주황 칩)은 데모에 해당 없음. /tmp/claude-0/s/107299670177/scratchpad/shots/gpu-alloc-corp-sheets/app-modal-bottom-1440.png | 서식·경미 | 기록 안 됨

## bareos-precheck — 3차
- Mail: 메일 본문은 화면이 아니라 서버 렌더러. 코드 존재 확인 — server/src/bareos/health.js renderHealthMail(390줄)·digest.js 237줄 '사전 점검 절'·mail/kinds.js 'bareos-precheck'. 실제 메일 본문 렌더는 안 봄(확인 못 함).
- 법인 카드 상태: 데모 법인 4곳 선택 시 불가(vCenter 접속·SD 디스크)·경고(SD 디스크 12%)·'아직 점검 기록 없음' 확인, 항목 표 열(항목·결과·상세·조치)·'지금 점검' 있음. 중앙 직접('참고') 카드는 첫 4곳이 전부 '엣지 노드에서' 로 나와 재현 못 함.
- 400: 법인 카드는 표가 오른쪽에서 잘림(1차 기록 유지).

## bareos-ui-v2 — 3차
- Narrow 현황(400): 시안은 KPI 2×2 + 법인 카드 목록(칩: 확인 필요/정상/모름) + 확인할 것 카드. 구현 현황 400 은 KPI 4장(2×2)은 같으나 '법인별' 이 표(오른쪽 열 가로 스크롤)로 남음 → 불일치(구성 다름). /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-sum-400-crop.png
- Narrow 운영(400 ③): 시안은 행→카드(펼침), 구현은 표 가로 스크롤 유지 + 탭 줄바꿈 → 불일치. /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-ops-400.png
- Narrow 법인(400): KPI 2열·법인 select·사전 점검 카드(구현 추가) 있고 시안 방향과 일치. /tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-corp-400-top.png
- RestoreNarrow: 캡처만(/tmp/claude-0/s/107299670177/scratchpad/shots/bareos-ui-v2/app-restore-400.png) — 대조 못 함.
- OpsExtras(6가지): ①복원 검증·⑤일일 요약 = 구현됨(BareosRehearsal/BareosHealth/digest). ②남은 스냅샷 칩 = bareosRestoreText.js SNAPSHOT_TITLE 존재. ③오류 해석+Full 지금 실행 = BareosJobLog/bareosText 존재. ④복원 뒤 첫 백업 Full = bareosRestoreText 존재. ⑥디스크 불일치 허용 = BareosRestore.jsx 존재. 코드 존재 수준(화면 판독 아님).
- IAMap: 도식(정보 구조) — 화면이 아님, 범위 밖. RestoreVerify: 구현은 '복원 검증(리허설)' 구획이 꺼짐 상태·'지금 검증'(OTP) 만 재현, 결과 표 데이터 없음 → 확인 못 함.

## san-cvp-traffic — 3차
- HostNet: 데모 호스트(esxi-eucentral-01)에 CVP 가 없어('CVP 없음') 시안의 CVP 업링크 열·업링크 포트 블록·KPI(업링크 CVP 매칭/에러/드롭) 없음. HostNetCvp.jsx 코드는 존재 — CVP 있는 호스트에서만 보이는 것으로 추정(확인 못 함). /tmp/claude-0/s/107299670177/scratchpad/shots/san-cvp-traffic/app-hostnet-1440.png
- C3(VM 상세 '네트워크 위치(CVP)'): VmCvpLocation.jsx 존재, 화면 대조는 못 함. DataMap·C4-DataMap(데이터 지도)·C1-SanAttribIpf: 도식/모달 하단이라 못 봄(범위 밖 또는 확인 못 함).

## 400 / States — 3차
- san-storage-perf 400: 시안 ④-a 는 어레이 카드 목록(작은 막대·스파크·평균/피크·7일 대비), 구현 400 은 같은 표 그대로 가로 스크롤(법인 칩·필터는 줄바꿈 OK). → 불일치(README §7 '400px 카드 행' 계획, §8.1 에 구현 기록 없음). /tmp/claude-0/s/107299670177/scratchpad/shots/san-storage-perf/m400.png
- unity-iface 400·States: 재현/캡처 못 함. snapshot-holds 400: 카드 1열 구현 확인(법인 카드가 아니라 보류 카드 — 이름·배지·사유·막대·기한·건 사람·풀기/연장…, 다중 선택은 좁은 화면에서 숨김 — README '여러 건 고르기는 넓은 화면에서만' 일치). /tmp/claude-0/s/107299670177/scratchpad/shots/snapshot-holds/app-holds-sel-400.png

## snapshot-holds — 3차 (선택 바 ⑦)
- 행 하나를 선택(.snp-ck 클릭)하면 표 위에 '고른 보류 1건 · 고른 것 풀기 · 선택 풀기' 바가 뜸 — 시안의 '고른 N건 · 고른 것 풀기' 와 같은 기능. /tmp/claude-0/s/107299670177/scratchpad/shots/snapshot-holds/app-holds-sel-1440.png

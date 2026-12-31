# 그룹 D 결과 (목 서버 4914 · tmp/d)
※ 깊이 주의: 폴더 24개를 한 에이전트로 처리해 아트보드마다 전부 정독하지 못했다. 각 폴더에 '대조한 것 / 못 본 것' 을 구분해 적었다. 못 본 것은 메인이 재확인할 것.

## admin-password-rotation — 메뉴 #/tools/pwrotate (구현 web/src/views/tools/PwRotateTool.jsx)
- 상태: 구현됨 v3.92. 대조한 아트보드: Main(진행) · Rule(규칙) 만 시각 대조. Flow·Ledger·Login·Pilot·Ad·Target·Tree 는 impl 빈 상태(원장·로그인 종합·대상 탭 캡처)만 확인하고 시안과 항목 대조는 못 함.
- 데이터 넣은 방법: 이 기능은 자격증명 저장 방식이 '암호화' 여야 열려서 server/tmp/d/secrets-policy.json 에 {"mode":"encrypted","level":2,"algorithm":"aes-256-gcm"} 를 넣음(설정 폴더만). 회차는 만들지 않아 진행·원장·로그인 종합 탭은 빈 상태.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main(진행)|시안은 진행 중 회차 화면(요약 카드 7장·안전 장치 띠·법인 칩 막대·필터 칩·서버 표). 구현 '진행' 탭은 회차가 없어 빈 안내만 → 회차 없는 상태 재현 불가, 진행 중 화면은 대조 못 함|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/impl-1440-0.png|
|2|Rule|시안은 별도 화면 '후보 5칸(지난 회차 N대 표시)+시도 상한/대기 입력' 왼쪽 + 새 값 방식 4장 카드(선택됨/권장 배지) + 복잡도 기준(길이·대/소문자·숫자·특수·후보와 같은 값 금지) + 규칙 조각 칩 + 미리보기 표(통과/경고) + 약점 경고 박스 + 단일 비밀번호 시 법인별 입력 칸. 구현 '새 회차' 는 한 페이지 ①~⑥ 단계 폼: 후보는 입력 1칸+'후보 더하기', 새 값 방식은 라디오 4개, 복잡도 기준 칸 안 보임, 규칙 조각은 행 형태 입력, 미리보기 표 안 보임(문구만), 시도 상한/대기 입력 안 보임|구성 다름(복잡도 기준·미리보기 표·방식 카드 누락 추정 — 라디오 선택 후 일부 노출될 수 있어 '애매')|일부 기록됨: README 269행 '탭을 8개로 묶었다 — 시험 변경(시안 ⑧)은 별도 화면이 아니라 진행의 첫 단계다' (규칙 화면 차이는 기록 안 됨)|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Rule-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/impl-1440-1.png|
|3|Login/Ledger/Target/Tree|구현 탭 원장·로그인 종합·대상·VM 폴더 는 데이터 없이 빈 안내만 뜸 — 대조 못 함|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Login-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/impl-1440-5.png|
- 판정 메모: 차이 있음(Rule 화면 구성, 애매) · 나머지 확인 못 함(회차 데이터 없음).

## common-catalog — 메뉴 #/tools/portal-check/common (구현 web/src/views/tools/ 의 CommonCatalogView)
- 상태: 구현됨 v3.10.0. 대조: Main · Detail(서랍) 시각 대조. Narrow(400)·States 는 시안 400 캡처만 했고 구현 400 캡처(impl-400.png, 가로 넘침 0)와 항목 대조는 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|하위 보기 단추 5개·안내 줄·숫자 카드 5장·찾기+구분 칩 7개·표 7열·더 보기 모두 시안대로. 사소: 시안 '하는 일' 은 2줄로 자르고 구현은 긴 문구를 다 펼쳐 행이 높아짐; 설명이 없으면 '머리 주석 없음'(시안엔 빈칸 '—' 만); 표 첫 화면 50행(시안 12행 표시)|서식·문구(사소)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/common-catalog/design-common-catalog-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/common-catalog/impl-1440-top.png|
|2|Detail|서랍(하는 일·내보내는 이름 칩·경로+복사·사용처 영역 칩·테스트 목록·안내) 시안대로|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/common-catalog/design-common-catalog-Detail-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/common-catalog/impl-d-1c.png|
- 판정 메모: 시안대로(서식 사소한 차이만).

## feature-usage — 메뉴 #/settings/feature-usage (구현 web/src/views/FeatureUsage.jsx)
- 상태: 구현 v2.914.0. 대조: Main(개요) 만. Features·Users·UserDrawer·Settings·States·Narrow 는 못 봄(데이터 0 이라 표·드로어가 비어 있고, 탭 '기능별' 외 클릭 셀렉터 실패 — 시간 부족으로 재시도 안 함). 구현 400 캡처 impl-400.png 는 찍음(가로 넘침 0)·판독 못 함.
- 데이터 넣은 방법: 없음(사용 기록 0) → 표·차트 서식 대조 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|칸 구성은 시안대로(기간 칩·CSV·새로고침·탭 4·엣지 안내 띠·KPI 5·상위15 표·묶음별 비중·일별 추이·역할별·UI 개선 단서 3칸). 차이: 기간 '직접' 대신 365일 칩; 데이터 0 이라 위 패널은 '기록 없음' 만 표시. 구현에는 제목 '기능 사용 현황' 이 두 번 나옴(상단 브레드크럼 아래 + 본문 제목) — 시안엔 한 번(애매, 설정 셸 영향)|서식·문구(사소)|기간 365일: 기록됨(README 7절 4번 '기간은 7·30·90·365일(직접 대신)')|/tmp/claude-0/s/107299670177/scratchpad/shots/feature-usage/design-feature-usage-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/feature-usage/impl-1440-0.png|
- 판정 메모: 시안대로(개요 한정) · 나머지 탭 확인 못 함(데이터 없음·시간).

## host-insight — 메뉴 #/hosts/insight (구현 web/src/views/hosts/HostInsight.jsx)
- 상태: 구현 v3.22.0. 대조: HostInsight 1장(1440 전체 스크롤). 400 은 캡처만(impl-400.png, 가로 넘침 0) 판독 못 함. 시안의 노란 점선 상자·'반영됨/새 기능' 표식은 시안용 주석이라 차이 아님.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|HostInsight|요약 6장·확인할 것 6장·가상화 호스트 현황 지도·지역별 분포·CPU경합/ESXi 구성 점검/데이터스토어 패널·분포(버전·모델·클러스터 안전도·사용률 분포·통합 비율)·지금 볼 호스트 표 모두 있음. 차이(애매): ① 시안의 '호스트 도구 ▾' 드롭다운 대신 구현은 보기 줄에 도구 탭이 낱개로 늘어섬(ESXi 호스트 구성 점검·ESXi 버전별·HBA 펌웨어 속도·클러스터 HA-DRS) ② 구현에 '성능·구성 점검·용량·분포' 섹션 제목+접기 줄이 추가(시안은 '분포·구성' 하나만 접기) ③ 구현 맨 위에 리전/vCenter 선택 줄이 있음(셸 공용 추정) ④ 지도 칸이 insight-tiles 추천안(그 밖 N개 묶음 칸)이라 시안 지도와 모양 다름 — insight-tiles 로 의도된 변경 ⑤ 지도 크기 조절 칩 줄(자동/보통/크게/아주 크게)은 구현 첫 화면에 안 보임(README 10절·v3.22.1 '설정 누를 때만' 과 일치 추정) ⑥ 구현 표의 호스트 이름이 링크 색 밑줄|구성 다름(애매)|①②는 기록 안 됨 · ④⑤는 README 10절/insight-tiles 로 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/host-insight/design-host-insight-HostInsight-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/host-insight/impl-1440.png|
- 판정 메모: 대체로 시안대로 · ①② 애매.

## insight-tiles — 메뉴 #/hosts/insight 의 '가상화 호스트 현황' 지도 (구현 web/src/views/insight/ treemap.js·Treemap.jsx)
- 상태: 구현 v3.23.0. 시안은 비교용 보드(노란 상자 시안용). 대조: 추천(B+C+D) 방식 대 구현 지도 1장. VM 현황 지도는 못 봄(vm-insight 에서 지도 부분만 확인). 데이터 규모가 달라(구현 클러스터 83개·시안 39개) 칸 수 일치 비교는 불가.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|TileText|구현은 지역별 세로 띠 + 그 밖 N개 묶음(빗금 칸) + 못 버팀 배지를 갖춤. 칸이 얇은 곳(아시아·유럽 열의 한 줄 칸)에서 값 글이 '빠진 …' 으로 말줄임, 중국 열(Shenzhen·Shanghai) 칸은 이름만 보이고 값 자리에 깨진 점 글리프처럼 남음 → 시안의 '잘려 보이는 클러스터 0' 에 못 미침(83개 규모라 시안의 '아주 큰 환경 80개' 경우에 해당, README 8절은 '잘린 칸 0' 이라 측정함 — 구현 캡처는 값이 잘려 보임). 시안의 여러 열(2~3열) 분할은 구현 첫 화면에서 안 보임(지역마다 한 열)|서식(애매 — 값 글 말줄임·깨짐)|README 8절에 '하한 120px 로 내림·이름 우선·값 말줄임' 기록됨; 값 말줄임/깨짐 자체는 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/insight-tiles/design-insight-tiles-TileText-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/insight-tiles/impl-hosttree.png|
- 판정 메모: 애매(구현 캡처에서 값 글 잘림이 보임 — 메인 재판독 필요).

## infra-asset-mail — 메뉴 #/tools/asset-mail (구현 web/src/views/tools/AssetMailTool.jsx)
- 상태: 구현됨 2026-12-07. 대조: Main(설정 화면) 만. Mail·Xlsx·Columns·VmXlsx·HostXlsx·PhysXlsx·GpuXlsx·IpXlsx·Package 는 메일 본문·엑셀·압축 산출물 목업이라 화면 대조 대상이 아님(산출물 파일 확인은 이 점검 범위 밖으로 두었다 — 확인 못 함). 데이터: 최근 발송·담당자 0건 상태라 해당 패널 서식은 대조 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|구성이 다름: 시안은 일정(왼쪽)+엑셀 표(오른쪽) 2단 · 담당자 표(묶음·법인/이름/메일/역할/판본/고치기) · 최근 발송 표(시각·구분·결과·내용) + 보안·크기 안내 패널 · 상단 버튼 '나에게 미리 보내기·지금 보내기…·저장'. 구현은 일정 · 받는 사람 요약(내려받기 선택 포함) 2단 → 담당자 표 → 엑셀 표(첫 칸 '담기' 체크박스·내용 열 추가) → '상태·최근 기록' 순. 시안의 '보안·크기' 패널은 화면에 없음(문구는 엑셀 표 아래 안내와 받는 사람 요약에 일부 흡수 추정). '나에게 미리 보내기' 버튼 없음('이 법인만 보내기…' 가 있음). 요일이 select 대신 요일 7칸 버튼. 구현에 추가: 통합 관리자 포함 체크·실시간 보강 체크·허용 도메인 입력·담당자 검색/법인·전체 법인 담당자 추가|구성 다름(보안·크기 패널 누락 — 애매: 기록된 변경 아님) |README 5절에 법인=DataCenter 변경·시트 2개 미구현은 기록됨; 화면 구성 변경은 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/infra-asset-mail/design-infra-asset-mail-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/infra-asset-mail/impl-1440.png|
|2|Main(표)|시안 표는 '파일·출처 도구·판본' 3열, 구현은 '담기·파일·내용·출처·관리자 판본에만' 4~5열. 시안엔 00_README~12_전력 13행 모두 같음|서식(사소)|기록 안 됨|같음|같음|
- 판정 메모: 차이 있음(구성) — 메인이 보안·크기 패널·미리 보내기 버튼 의도 변경인지 확인 필요.

## inventory-search — 헤더 ⌘K(Ctrl+K) 팔레트 (구현 web/src/components/Palette.jsx · invSearchQuery.js) — 메뉴 키 없음(헤더)
- 상태: 구현 v2.909.0. 대조: Main(혼합 결과 'ash') · Empty(빈 입력). Landing·Prefix·States·Narrow 는 impl 캡처(ip:·sn:·결과 없음·1자·400)를 찍었으나(impl-1440-ip/sn/none/one.png · impl-400-*.png) 시안과 항목 대조는 못 함. 데이터: mock 이라 시안 이름(srv-db) 대신 'ash' 로 검색.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|결과 묶음(제목·'N 중 5'·모두 보기 링크)·행 서식·하단 키 안내·'표시 N · 숨김 N' 줄 시안대로. 칩: 시안 '전체·가상머신·VM호스트·베어메탈·스토리지·SAN·네트워크·PDU·IP 대장·기능·탭'(10), 구현 '전체·가상머신·VM호스트·베어메탈 서버·GPU 서버·스토리지·SAN 스위치·네트워크 스위치·PDU·데이터스토어·vCenter·IP 대장'(12 — 기능·탭 칩 없음, GPU·데이터스토어·vCenter 칩 추가)|서식(사소)·애매|종류 수는 README 7.2 '11종' 으로 기록됨; 기능·탭 칩 부재는 기록 안 됨(검색 'ash' 에선 기능 2건이 별도 묶음 없이 안 보임 — 결과가 많아 5묶음 한도 밖일 수 있음, 추정)|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/design-inventory-search-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/impl-1440-ash.png|
|2|Empty|시안: 타일 12개(가상머신·VM호스트·데이터스토어·베어메탈·스토리지·SAN·네트워크·PDU·IP·vCenter·GPU·기능·탭)에 부제(예 '28 vCenter · 템플릿 제외', 'SAN 엣지 2곳 응답 없음' 경고 타일) + 헤더 '14초 전·출처 9/9·걸린 시간' + 별도 '접두로 종류를 고를 수 있습니다' 칩 줄(vm:·host:…) + 예시 상자 + '최근 연 항목' 목록 + 하단 '내 범위…'. 구현: 타일 10개(기능·탭 타일 없음·부제 없음·SAN 경고 표시 없음, 접두 글자는 타일 오른쪽 아래), 칩 줄 없이 설명 문장 한 단락, 최근 항목은 기록이 없어 안 나옴(재현 못 함), 헤더에 '색인 3초 전' 만|구성 다름(타일 부제·기능탭 타일·접두 칩 줄 누락)|기록 안 됨(README 7.1 은 '빈 입력의 찾는 범위 · 최근 10개' 라고만)|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/design-inventory-search-Empty-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/impl-1440-empty.png|
- 판정 메모: 차이 있음(Empty 빈 입력 화면). Main 은 시안대로(칩 구성만 애매).

## monitoring-autoreg — 메뉴 #/tools/svcmon-config(설정 연동 탭) · #/svcmon(개요 탭) (구현 web/src/views/svcmon/ )
- 상태: 구현 v2.915 + 쉬운 등록 v2.960 이후 여러 차례 개정. 대조: Main(설정 연동) · Dash(개요 기술 뷰) 2장. 못 봄: Register(등록 마법사 모드)·Apply·Tree(트리·배너·출처 모달)·Narrow·Quick·QuickNarrow·Toggle·ToggleParts·Trial·Improve — 구현 캡처 안 함(시간) → 확인 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|상단 변수 칩(kind·corp·edge·state·depth)·시간 창·갱신·'카탈로그 다시 읽기'·'선택 N건 등록…'·KPI 6장(스파크라인 없음)·커버리지 Top List·드리프트 막대·엣지 배정 표·왼쪽 패싯·모니터 목록 표·이벤트 스트림 시안대로. 구현 추가: 소개 문단·'자동 등록 — 종류별(기본 끔)' 패널(README 10절 알림/자동등록). 시안의 KPI 안 '24h ▲ 6' 스파크라인 미니 그림은 구현에 없음(KPI 아래 한 줄 설명만); 시안의 '시간 24시간' 칩이 구현엔 없음(개요에만)|서식(사소)|스파크라인 부재는 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/impl-cfg-1.png|
|2|Dash|KPI 7칸·체크 상태 타일·ALERT/WARN 추이·엣지 보고 표·호스트 맵(육각형)·응답 느린 TOP 8·연속 실패 표·상태 전이 이벤트 모두 시안대로(숫자 차이는 데모). 차이: 시안 맨 위 '인프라|서비스' 전환 + path·edge·origin·type 필터 칩 + '+ 등록' 버튼이 구현엔 없고(구현은 '트리|개요' 전환·time·live·alerts 칩·새로고침) 구현에는 시안에 없는 '설정이 바뀌었습니다' 배너·'감시 범위' 카드가 추가됨(둘은 §11 쉬운 등록 시안 ⑩⑪ 기능). 체크 상태 타일: 시안 종류별 타일 12개 구현은 '수동 등록' 1개뿐(데모에 다른 출처 대상이 없어서로 추정)|구성 다름(인프라/서비스 전환·필터 칩 누락 — 애매)|기록 안 됨(README 10절은 개요 필터 언급 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Dash-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/impl-svc-1.png|
- 판정 메모: Main 시안대로 · Dash 애매(필터·전환 누락) · 나머지 확인 못 함.

## offline-inventory-export — 메뉴 #/tools/offline-export (구현 web/src/views/tools/OfflineExportTool.jsx)
- 상태: 구현됨 2026-12-07. 대조: Main 1장(+ 구현 하단에 Archive 성격의 보관 설정·세대 표가 있어 Archive 아트보드와 겹침 — Archive·Xlsx 는 시안 항목 대조 못 함). 구현 400 은 캡처만(impl-400.png, 가로 넘침 0).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|요약 5칸·vCenter 표·내보낼 파일 체크·'보관본은 지금 값이 아닙니다' 안내 상자·판본 선택 대체로 시안대로. 차이: ① 시안 상단 '미리 보기' 버튼 없음(구현은 '새로 불러오기·전부 고르기·모두 풀기·압축 파일 내려받기') ② 표 열: 시안 '법인' 열 → 구현 '지역'(법인 아님) ③ 시안의 'VM 항목 묶음(전체 항목)' 선택이 구현에 없음 ④ 시안 표의 '지금 상태' 다양 상태(접속 불가·점검 중·급변 감지·등록 해제)는 데모가 전부 '정상' 이라 대조 못 함 ⑤ 시안의 vc-pune 경고 문구(주황 줄)는 데이터 없어 재현 못 함 ⑥ 구현에 보관 설정 폼·보관 세대 40개 표가 추가(시안 ② Archive 아트보드 소관으로 추정, 미대조)|구성 다름(①②③ 애매)|기록 안 됨(README 7절은 보관 설정·세대 삭제 화면을 같은 도구에 넣었다고만)|/tmp/claude-0/s/107299670177/scratchpad/shots/offline-inventory-export/design-offline-inventory-export-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/offline-inventory-export/impl-1440-0.png|
- 판정 메모: 애매(사소한 구성 차이) · Archive/Xlsx 확인 못 함.

## portal-svc-status — 메뉴 #/tools/svc-status (구현 web/src/views/tools/ SvcStatus*)
- 상태: 구현됨 v3.57.0. 대조: Main 1장. Detail(드로어)·Settings('자동 등록·설정')·Narrow 는 못 봄(구현 400 은 impl-400.png 캡처만).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|요약 5타일·법인×종류 격자·종류 칩 5개·표 10열·범례 시안대로. 차이(데이터·추가): 구현 제목 옆 '데모 데이터' 배지·'합계에 넣지 않은 대상' 줄 추가, 이름 칸에 '데모' 배지·부제, 접속처 칸에 '기본 포트 아님' 배지(README 6절 기록). 격자는 28법인이라 오른쪽이 잘려 보임(가로 스크롤 추정 — 페이지 가로 넘침 0)|서식(사소)|'기본 포트 아님' 표지는 README 6절 3번 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-svc-status/design-portal-svc-status-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-svc-status/impl-top.png|
- 판정 메모: 시안대로.

## periodic-report — 메뉴 #/tools/periodic-report (구현 web/src/views/tools/PeriodicReport.jsx + periodicReport/)
- 상태: 구현 v3.32 + 백업 성공·실패 현황. 대조: Main(보관함) · Schedule(일정·전달) · Report(보고서 열람, 구현은 일간 보고서 1건의 위쪽 3절까지). 못 봄: Catalog(점검 항목 탭 impl-1440-1.png 캡처는 했으나 시안 대조 안 함) · Backup · BackupTrend · Flow(다이어그램) · States · Narrow(구현 400 impl-400.png 캡처만). 보고서 4~9절(법인별 현황·인프라·서비스·설비·확인하지 못한 것·전달 기록)은 구현 스크롤 아래를 못 봄.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main(보관함)|탭 3·안내 띠·다음 회차 카드 4·KPI·백업 띠·종류/기간 칩·표 구성은 시안과 같음. 표 열 차이: 시안 '생성·회차·주기·기간·종합·정상·주의·이상·확인 불가·백업 실패·법인·전달(메일 N/채널 N/공지 칩, 실패 시 빨간 칩·재시도 횟수)·열기' → 구현 '생성·회차·주기·종합·정상·주의·이상·확인 불가·정보·백업 실패·법인·만든 이·열기' = **'기간' 열과 '전달 결과(메일·채널·공지) 칩' 열이 없고**, '정보'·'만든 이' 열이 추가됨. 시안 KPI 카드의 부제(예 '일일 22항목 중')·'법인 보고 27/28 · 조치 필요 9건' 카드 → 구현은 '법인 보고' 카드 대신 '확인 불가' 카드, 부제 약함. 시안 하단 설명 4칸(누가 보나·판정·백업 열·열기/내려받기) 구현에 없음|기능 누락(전달 결과 열)·구성 다름|기록 안 됨(README 8절에 전달 열 변경 언급 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/design-periodic-report-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/impl-c0.png|
|2|Schedule|주기 카드 4·메일·알림 채널·공지·이슈·백업 성공 실패 현황·회차 규칙 띠·저장 구성 대체로 시안대로. 차이: 켜기 스위치 대신 체크박스, 보관 일수를 카드 안 입력으로 옮기고 시안의 별도 '보관' 패널(일/주/월/분기 보관 일수·DB 크기)이 없음; '지금 상태' 패널에 구현은 최근 회차 표가 추가; 시안의 '기존 일일 리포트와 겹침' 경고 상자는 문구가 메일/알림 항목 안으로 흡수|서식·구성(사소)|보관 위치는 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/design-periodic-report-Schedule-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/impl-c2.png|
|3|Report|구현(일일 보고서) 위쪽만 대조: 시안은 머리줄에 '기간·생성·데이터 기준·법인·항목·직전 회차' + 버튼 6(9월 보고서(직전 회차)·HTML·XLSX·다시 만들기…) + **목차 칩 9개(1 종합 ~ 9 전달 기록)** + 종합 판정 칩 6개에 '직전 회차 대비 ▲▼' + 조치 필요 표의 '직전 회차 열'·'바로가기' 열. 구현: 머리줄에 기간·생성·법인·항목, 버튼 3(HTML·XLSX·실패한 전달 다시 보내기), **목차 칩 없음, 직전 회차 대비·직전 회차 버튼·바로가기 열 없음**, 종합은 3축 카드+요약 한 줄, 조치 필요 표 4열(판정·법인·축·항목·근거) — 구현 캡처가 일일 보고서·데모라 직전 회차 데이터 유무는 확인 못 함(보관함엔 D-12-17 등 이전 회차가 있음)|기능 누락 후보(목차·직전 회차 대비·바로가기)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/design-periodic-report-Report-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/impl-rc.png|
- 판정 메모: 차이 있음(보관함 열·보고서 열람 화면) — 메인이 보고서 4~9절과 직전 회차 비교 유무를 재확인 필요.

## rack-mask-redesign — 메뉴 #/tools/rack (1단계 '닫기' 만 구현 — 서버 응답 투영·가림·재료 기록)
- 상태: README 3행 '1단계 닫기 구현됨(2~3단계는 아직)'. 1단계 구현 목록(7~12행)은 전부 서버 쪽(칸 목록 투영·메모/서버 이름/미배치/되돌리기 미리보기를 조회 계정 응답에서 제외·가림 재료 기록·시리얼 칸 주소 거절 등)이고 새 화면은 없음.
- 범위 밖: Main · Viewer · Editor · Review(통째 판정·검토 화면=2단계) · Migrate(이력 구조화=3단계) · Narrow — 시안 캡처만 존재(shots/rack-mask-redesign/)하고 구현 화면 대조 대상 없음. 구현 화면 캡처·대조는 하지 않음(1단계에 화면 변경이 기록되지 않았음. 조회 계정에서 메모·서버 이름이 사라진 모습은 계정 전환이 필요해 확인 못 함).
- 판정 메모: 확인 못 함(1단계는 화면 시안 대상이 아님).

## service-map — 메뉴 #/tools/svc-inventory (구현 web/src/views/tools/SvcInventory*.jsx ; 시안 service-map.dc.html = 시안 A 3차 '법인별 인프라' 화면)
- 상태: 구현 v2.887 이후 8차 보강까지. README 구현 절(296행~)은 '시안 2(카탈로그+매트릭스)로 구현' 이라고 기록 — 즉 최종 시안 파일과 구현 첫 화면이 다르다는 점 자체는 기록돼 있음. 대조: service-map.dc.html 1장 vs 구현 '법인별 인프라' 탭 위쪽 1500px. review5.dc.html·한 대씩 추가 모달·미지정·매핑 안 된 값·검토·소속 규칙 뷰·400 은 못 봄(구현 400 impl-400.png 캡처만).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|service-map|① 구현 첫 화면은 '서비스별(전 법인)' 커버리지 매트릭스(시안엔 없음 — README 구현 절 '첫 화면 A 매트릭스 + 목록 토글' 로 기록됨) ② 시안 맨 위 '안내 카드'(파생 호스트·판정 순서·서비스는 사람이 만든다…)가 구현에 없음('읽는 법' 링크 한 줄만) ③ 시안 KPI 5장(서비스·구성원·미지정·매핑 안 된 값·검토 필요) → 구현 KPI 3장(서비스·구성원·정리할 것 96 — 미지정/검토 합침) ④ 시안 뷰 세그먼트 5개(서비스별·미지정·매핑 안 된 값·검토·소속 규칙) → 구현 2개('서비스'·'정리할 것') — 나머지는 '더 보기'/설정으로 옮겨진 것으로 추정(확인 안 함) ⑤ 시안 툴바(＋폴더·＋서비스·vCenter 폴더 가져오기·이동·한 대씩 추가·CSV)가 구현 첫 화면 툴바엔 없음(더 보기 안 추정) ⑥ 시안 서비스 표 열(VM·베어메탈·호스트·켜짐·CPU(가중)·메모리(가중)·부품 장애·백업 24h·못 읽음·소속 근거 칩) → 구현은 구성원 한 칸(VM n·BM n/호스트·켜짐)·사용률 한 칸(CPU/MEM)으로 합치고 '못 읽음' 열 안 보임 — README 구현 절 '구성원·사용률 한 칸으로 합침' 기록 ⑦ 구현 트리 맨 아래 '(법인 미지정)'·폴더 노드 표시는 법인 선택 시에만(전체 법인 상태에선 법인 목록만) ⑧ 시안 하단 '구성원'·'영향 호스트' 패널·갱신 각주는 아래 스크롤에 있는지 확인 못 함|구성 다름(기능 누락 후보: 안내 카드·KPI 5·세그먼트 5)|⑥ 기록됨(README '구성원·사용률 한 칸'), ① 기록됨, 나머지 ②③④⑤ 는 기록 안 됨(8차 보강 절에 있을 수 있어 추정)|/tmp/claude-0/s/107299670177/scratchpad/shots/service-map/design-service-map-service-map-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/service-map/impl-bc.png|
|2|(시안 외)|구현 '서비스별(전 법인)' 매트릭스: 행 서비스·열 법인 칸에 구성원 수(+열린 부품 장애 배지)|—|기록됨|—|/tmp/claude-0/s/107299670177/scratchpad/shots/service-map/impl-1440-0.png|
- 판정 메모: 차이 있음(안내 카드·KPI·세그먼트 구성) — 메인이 README 8차 절과 대조 필요.

- (정정·보충 — service-map 위 판정) 안내 카드 삭제·KPI 5→3·세그먼트 5→2·소속 규칙→설정 분리는 docs/design/svc-inventory-simplify/README.md (v3.101.0, 2026-12-19) 로 **의도된 후속 변경이 기록돼 있다**(그 README 2절 표 1·3·4행 '지금 복잡한 곳'). 따라서 service-map ②③④⑤ 는 '기록됨(svc-inventory-simplify)' 으로 보는 것이 맞다.

## svc-inventory-simplify — 메뉴 #/tools/svc-inventory (+ /settings) (구현 web/src/views/tools/SvcInventory.jsx · svcInventory/)
- 상태: 구현됨 v3.101.0, A안 + 드로어 채택 → 구현 범위는 A_Global·A_Corp·A_Todo·A_Narrow·Settings. B_Global·B_Inbox·B_Main·B_Narrow·Main(현재 화면 캡처 비교 보드)은 채택되지 않은 B안/비교용 = 범위 밖. 대조: A_Global · A_Corp · A_Todo · Settings. 못 봄: A_Narrow(400 구현은 impl-400.png 캡처만), 드로어(편집) 화면.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|A_Global|시안: 머리 한 줄(제목+읽는 법·새로고침▾·CSV·설정), 서비스별/법인별 세그먼트 + 검색 + 칸 값 select + '지역 펼치기'(지역 접힌 상태 기본), 매트릭스 지역 열 4개. 구현: 같은 구성이나 상단 띠 카드 안에 '입력 읽은 시각·인벤토리 스냅샷' 줄 추가, CSV 는 '더 보기' 메뉴로, 매트릭스 제목줄 '서비스별(전 법인) 전역 서비스 15개'+'커버리지 매트릭스/목록' 토글 추가, 지역이 처음부터 펼쳐져 있음('지역 모두 접기' 버튼) — 시안은 '지역 펼치기'(기본 접힘 · 1440 안에 들어오게)이라 첫 화면 가로폭이 28법인으로 넘쳐 가로 스크롤(페이지 넘침 0). 시안 하단 안내 2칸 없음(시안 설명용 추정)|서식(애매 — 지역 기본 펼침)|기록 안 됨(README 6절에 지역 접힘 기본값 언급 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/design-svc-inventory-simplify-A_Global-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/../service-map/impl-1440-0.png|
|2|A_Corp|구성 시안대로(확인할 것 띠·KPI 3장·트리·서비스/정리할 것 세그먼트·표·편집). 차이: 구현에 '확인할 것 띠' 데이터 없음으로 미표시(재현 못 함), 시안의 툴바 '＋ 서비스·한 대씩 고정' 은 법인을 골라야 보일 수 있음(전체 법인 상태에서는 안 보임 — 법인 선택 후 미확인), 표에 '법인' 열 추가(전체 법인 보기 때문)|서식(사소)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/design-svc-inventory-simplify-A_Corp-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/../service-map/impl-bc.png|
|3|A_Todo|묶음 표·드리프트·불필요한 고정·0건 묶음 접기 구성은 시안대로. 차이: 시안 상단 한 줄 설명('지금의 미지정·매핑 안 된 값·검토 세 탭…')이 구현엔 없음, 구현 묶음 행은 '이 폴더를 연결' 버튼·"'…' 서비스로 만들기" 버튼·구성원 칩 목록이 더해져 행이 훨씬 큼|서식(사소)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/design-svc-inventory-simplify-A_Todo-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/impl-tc.png|
|4|Settings|좌측 5개 구역 목록·소속 규칙·전역 서비스·폴더·태그 카테고리·유지 관리 구성 있음. 차이: 시안은 한 화면에 구역을 세로로 쌓아 보여 주고(소속 판정 순서는 칩 한 줄+'각 단계 자세히') 구현은 구역을 하나씩 골라 보는 탭식이며 판정 순서 6단계 설명이 길게 펼쳐져 있음|구성 다름(애매)|D1 에 '법인을 고르는 절은 주소 끝에 법인' 만 기록|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/design-svc-inventory-simplify-Settings-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/impl-setc.png|
- 판정 메모: 대체로 시안대로 · #1 지역 기본 펼침·#4 구역 탭식은 애매.

## upgrade-reload — 헤더 알림(App.jsx · UpgradeNotice.jsx) · 메뉴 키 없음(전 화면)
- 상태: 구현됨 v3.0.0. 대조: Toast(알림 + '새로고침 필요' 배지). 재현 방법: Playwright 로 /api/health 응답 버전만 9.9.9 로 바꿔(브라우저 쪽 가로채기, 서버 무변경) 판 불일치를 만들고 25초 대기. 재현 못 함: Main(오류 경계 상자 + 바뀐 것 3줄·More) — 화면 조각 오류를 일으킬 수 없어 못 찍음 · Narrow 시안과 구현 400 은 impl-400-toast.png 만 캡처, 판독 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Toast|제목 '프로그램이 업그레이드되었으니 새로고침 하세요.'·'v3.107.0 → v9.9.9'·새로고침 버튼·닫기·헤더 버전 옆 '새로고침 필요' 배지 모두 시안대로. 시안의 '· 바뀐 것 8줄' 은 가짜 버전 9.9.9 의 릴리스 노트가 없어 안 나옴(재현 한계)|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/upgrade-reload/design-upgrade-reload-Toast-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/upgrade-reload/impl-1440-toast.png|
- 판정 메모: 시안대로(알림) · Main 확인 못 함.

## vm-insight — 메뉴 #/vms (구현 web/src/views/vms/ VmInsight*)
- 상태: 구현 v3.21.0. 대조: VmInsight 1장(전체 스크롤). 구현 400 은 impl-400.png 캡처만(판독 못 함). 첫 로딩에 10초 이상 걸려 16초 대기 후 캡처.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|VmInsight|상단 숫자 3장·바로가기 칩·보기 줄·요약 6장·확인할 것 6장·VM 현황 지도·지역별 분포·디스크가 차 가는 VM·오래된 스냅샷·꺼진 VM·VM 수 추이·CPU 경합·VM 구성 점검·분포(OS·전원·Tools)·사용 분포·할당 크기·회수 후보 모두 있음. 차이: ① '지금 볼 VM' 표가 시안은 맨 아래, 구현은 지도 바로 아래('지금 볼 것' 묶음 안) ② 구현에 묶음 머리줄(지금 볼 것·용량과 정리·성능·구성 점검·분포 + 접기) 추가 — README 11절 '묶음마다 접기' 권고와 일치 ③ 시안 보기 줄 오른쪽 'VM 도구 6 ▾' 드롭다운 → 구현은 도구 탭(VM 정밀 검색·Guest OS·VMware Tools·수량 추이·디스크 확인 등)이 줄에 낱개로 늘어섬 ④ 시안의 노란 '반영/새 기능' 표식은 시안용|서식·구성(사소~애매)|②는 README 11절 기록됨 · ①③ 은 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-insight/design-vm-insight-VmInsight-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-insight/impl-small.png (50% 축소본 — 원본 /tmp/claude-0/s/107299670177/scratchpad/shots/vm-insight/impl-1440.png)|
- 판정 메모: 시안대로(③ 애매). 보충: host-insight 의 '성능·구성 점검·용량·분포 섹션 머리줄' 차이(위 host-insight ②)도 같은 11절 방식이라 의도된 변경으로 보임(추정 — host 쪽 README 에서 직접 확인은 못 함).

## vm-perf — 메뉴 #/vcenters/<vc>/vm/<id>/monitor (구현 web/src/components/vmperf/VmPerfView.jsx)
- 상태: 구현 v2.913.0 (+v2.927·v2.963 후속). 대조: Main(성능 섹션 1440). VM 목록 로딩이 40초 걸려 대기 40초(목 서버 느림). 못 봄: VcTreeDrawer(트리 클릭 드로어)·States 6종·Narrow(구현 400 은 impl-400.png 캡처만, 판독 못 함)·Current(옛 화면 기록용)·AltModal(채택 안 한 대안 = 범위 밖).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|기간 세그먼트·롤업 알약·CSV·지금 다시 조회·지표 카드 4·추이 차트(한 지표/겹쳐 보기)·이전/다음 24시간 슬라이더·날짜·구간 요약 표·이벤트·알람·작업 카드 시안대로. 차이: 시안 지표 카드 오른쪽 위 보조 표기('8 vCPU'·'32 GB 할당'·'읽기+쓰기'·'수신+송신')가 구현 카드엔 없음; 시안 카드에 값 아래 스파크 + 평균/최대/최저 줄 있음(구현도 있음); 구현은 제목 옆 '데모 데이터' 배지 추가; 시안 헤더 칩(CPU·메모리 90%↑, Tools 구버전 등 알약)이 구현 VM 머리줄엔 없음(데모 VM 이 해당 없어서일 수 있음 — 추정)|서식(사소)|기록 안 됨(README 8절 2번은 '최저 시각 카드 미포함' 만)|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-perf/design-vm-perf-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-perf/impl-c.png|
- 판정 메모: 시안대로(카드 보조 표기만 사소).

## vm-power-calendar — 메뉴 #/vcenters/<vc>/vm/<id> › '전원 이력' 탭 (구현 web/src/views/vms/PowerHistory.jsx)
- 상태: A안 + 드로어 구현 v3.40.0. 대조: Main(A안 12개월 달력) 1장. 못 봄: Drawer·PowerMenu(VM 드로어 전원 상태 카드/버튼)·Narrow(구현 400 미캡처). AltHeatmap(시안 B)은 채택 안 함 = 범위 밖.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|탭 이름·월 이동·범례·요약 타일·월 달력 12개·선택한 날 24시간 막대+구간+전원 전환·전원 전환 기록 표 모두 시안대로. 차이(기록됨): 타일 6장('지금' 타일 추가), 범례에 '기록 전' 추가, 전환 기록에 '수행' 열 대신 출처 칸 통합; 시안의 '모든 건 보기' 버튼은 구현에 없고(2건뿐) 정렬 가능한 표로 대체|서식(사소)|README 6절 '시안과 달리 한 것' 에 타일 6장·범례·수행 열 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-power-calendar/design-vm-power-calendar-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-power-calendar/impl-t-1.png|
- 판정 메모: 시안대로.

## vm-screen (시안 1 만) — 메뉴 #/vms/list · #/vms/corp · #/vms/attention (구현 web/src/views/Vms.jsx · vms/)
- 상태: 시안 1 구현 v2.910.0. 이후 v3.21.0(vm-insight)에서 첫 화면이 '분석' 으로 바뀌고 시안 1 의 '현황' 탭은 '목록' 이 됨. 대조: Main(현황→목록) · ByCorp · Attention. 범위 밖: AltA·Current(시안 2·옛 화면). 못 봄: Narrow·Drawer·DrawerNarrow(드로어)·VmObjectV2(개체 보기) — 구현 드로어·400 미캡처.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main(현황)|타일 5장 중 첫 장 '전체 VM' 이 구현에선 '조치 필요' 카드로 바뀜(전체 VM 수는 위 허브 카드 5,991 로 옮김 — README 7절은 '머리 숫자를 현황 탭 타일로 옮겼다' 인데 구현은 반대로 위 카드에 있음); 분포로 고르기 4패널(CPU·메모리 분포·전원 GPU·Guest OS)은 구현이 '가상머신 상세' 패널 안에 같은 4패널로 있음; 시안의 '조건 일치 48대 · 칩 · 모두 해제' 필터 줄·CSV·'VM 목록 내보내기' 버튼은 구현 위쪽엔 안 보임(표 안 확인 못 함)|구성 다름(애매)|타일 이동은 README 7절에 기록(방향은 다름), 나머지 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/impl-list-c.png|
|2|ByCorp|요약 4장·법인별 현황 표 대체로 시안대로(구현은 법인 열에 지역·수집 줄, VM 칸에 구동·정지·비중 — README 7.1 기록). 시안 헤더의 CSV 버튼이 구현엔 '다시 읽기' 뿐|서식(사소)|열 합침 기록됨; CSV 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-ByCorp-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/mont-corp.png (왼쪽 시안, 오른쪽 구현)|
|3|Attention|신호 카드 5장(과부하·사용률 미수집·VMware Tools 구버전·스냅샷 오래됨·유휴 후보)·선택 카드의 표 모두 시안대로. 시안 표 머리의 'CSV' · '알림 규칙으로 만들기' 버튼, 행 끝 '상세 · 개체 보기' 단추가 구현 표엔 안 보임(오른쪽이 잘렸는지 단추가 없는지 확인 못 함)|기능 누락 후보(애매)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-Attention-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/mont-attention.png|
- 판정 메모: 대체로 시안대로 · Attention 표 단추는 메인이 재확인 필요.

## wiki-mention — 메뉴 #/wiki (문서 댓글 상자) (구현 web/src/components/MentionBox.jsx · views/wiki/Wiki.jsx)
- 상태: 구현 v2.907.0. 대조: Main(@ 자동완성 후보 팝업) · Compose(고른 뒤 등록 줄) — 목 데모 계정으로 '@de' 입력 후 Enter. 못 봄: Posted·Issue·Mail·States·Narrow(구현 400 미캡처)·실제 댓글 등록 결과(데이터를 바꾸는 동작이라 등록은 안 눌렀음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|후보 팝업이 글상자 아래에 뜸·제목 '사람 찾기 — …'·계정 + 'AD/메일 없음' 배지 줄 시안과 같은 계열. 시안의 역할·범위 열·키보드 안내 줄·8명 목록은 구현 캡처에서 아래가 잘려 확인 못 함(후보 5명)|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/design-wiki-mention-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/impl-1440-compose.png (앞 단계 후보 팝업은 캡처 후 덮어씀 — 팝업 확인은 impl 로그만)|
|2|Compose|시안: 글 안에 '@계정/이름'(예 @kim.lee/김이령), 글 아래 '언급 2:' 칩 줄, 등록 상자에 담당자·관찰자·유형·우선순위·법인·제목(미리 채움)·**본문 자동 미리보기 상자**·**메일 상태 줄(주소 있음 초록)**·'취소'·'댓글 달기 + 이슈 등록'. 구현: '@demo-choi'(이름 없는 데모 계정이라 계정만), '언급 1:' 칩 줄, 담당자·유형·우선순위·법인·제목(빈칸 안내)·노란 문구('이슈 알림이 꺼져 있어 메일은 가지 않습니다… 메일 주소 없음')·버튼 하나. **본문 미리보기 상자 없음·취소 버튼 없음·관찰자 칸 없음(언급 1명이라 해당 없음일 수 있음 — 추정)**|구성 다름(미리보기 상자 누락 후보)|기록 안 됨(README 7절 정정 ①~④ 에 미리보기 언급 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/design-wiki-mention-Compose-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/impl-1440-compose.png|
- 판정 메모: 차이 있음(Compose 의 본문 미리보기 · 취소 버튼) — 데모 계정 이름이 없어 '@계정/이름' 형식은 대조 못 함.

## portal-home — 메뉴 #/overview · #/summary · (README 의 '#/m/<menuId>' 메뉴 페이지)  [아트보드 없음 — README 서술 대 구현 1440 캡처]
- 사실: README 가 말하는 'Portal Home.dc.html'(·support.js) 은 이 폴더에 **없다**(README.md 한 개뿐). README 에 상태·구현 기록 절이 없다(Handoff 문서 형태). 그래서 아래는 README 서술과 구현 캡처의 대조이며 시안 이미지는 없다.
| # | 서술 | 차이 | 심각도 | 기록 | 구현 png |
|1|Overview: 콘솔 스트립·상태 타일 4(vCenter·가상화 호스트·VM·활성 알람)·사용률 게이지 3·법인별 상태 그리드·최근 알람 6건 | /tmp/claude-0/s/107299670177/scratchpad/shots/portal-home/impl-overview-c.png 는 'Executive Briefing' 화면: 경영/엔지니어 보기·7/30/90일 칩, KPI 타일 5(가상 서버·물리 서버·스토리지 용량·네트워크 스위치·GPU 카드 + 추이선), 게이지 3, 리전별 워크로드, 법인별 현황 표, '주의가 필요한 항목' 카드. 서술의 타일 4(vCenter·호스트·VM·알람)와 구성이 다름, '최근 알람 6건' 패널은 화면 위쪽에선 안 보임(아래 스크롤 확인 못 함)|구성 다름|기록 안 됨(README 에 구현 기록 없음 — v3 대 Overview 는 경영/엔지니어 보기 로 바뀐 것으로 추정)|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-home/impl-overview-c.png|
|2|Summary: '자원 총량과 할당' — 제거: vCenter/호스트/VM/알람 개수 KPI, 물리 사용률 바. 용량 vs 할당 카드 3·총량 타일 6·OS별 할당·법인별 기여도 표 | 구현 Summary 는 맨 위에 '전체 통합 합계' KPI 9칸(vCenter·호스트·VM·데이터스토어·코어·메모리·스토리지·소비전력·활성 알람)과 '물리 자원 사용량' CPU/메모리/스토리지 바가 있음 = 서술에서 '제거'라 한 개수 KPI·사용률 바가 그대로 존재. OS별 할당은 있음(확장판). 법인(vCenter)별 기여도 표는 위 스크롤에서 확인 못 함|구성 다름(서술상 제거 항목이 남아 있음)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-home/impl-summary-c.png|
|3|메뉴 IA: 상위 12메뉴(Overview·Summary·운영관제·자산·인프라 최적화·서버·네트워크·스토리지·보호/규정·자동화·보안·플랫폼 관리), '특수 기능' 탭 폐지, '#/m/<menuId>' 메뉴 페이지(그룹별 카드 그리드·화면/기능 수), 서버 메뉴의 구분 카드 3·세그먼트·법인별 서버 구분 표 | 구현 사이드바: Overview·Summary·서버(5)·스토리지(10)·네트워크(7)·자원관리(3)·자원 최적화(2)·**특수 기능(그대로 있음)**·이슈·위키·게시판·설정. '#/m/server' 로 열면 Overview 로 떨어짐(메뉴 페이지 라우트 없음). 서버 메뉴 안에는 Virtual Machine·Hypervisor·Physical Server·Backup·알람 하위 항목(서술의 3구분과 비슷하나 구분 카드·산식 안내는 못 찾음)|구성 다름(특수 기능 탭 폐지·메뉴 페이지 미구현으로 보임)|기록 안 됨 — 단 CLAUDE.md 는 '도구 키는 바꾸지 않는다·화면은 기본 셸 + 관제 콘솔' 이라고 적어 다른 구조로 정착했음(추정: 이 시안은 일부만 반영)|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-home/impl-m-server.png|
- 판정 메모: 차이 있음 — 다만 시안 이미지가 없고 README 에 구현 상태가 없어 '채택 안 된 안' 일 수 있음(메인 판단 필요).

## settings-menu — 메뉴 #/settings/<k> (구현 web/src/views/Settings.jsx)  [아트보드 없음 — README 서술 대 구현 1440 캡처]
- 사실: 폴더엔 README.md · status-survey.md 만 있고 .dc.html 없음(README 도 '시안 아티팩트는 만들지 않았다' · 2차 시안은 캔버스 링크로만 존재). README 3절은 v2.905 '9개 묶음 + 2단 가로 탭'(구현됨), 4절은 2차 시안 A(왼쪽 240px 목록·검색·배지) → 4.5 '구현(v2.916)' 기록 있음.
| # | 서술 | 차이 | 심각도 | 기록 | 구현 png |
|1|2차 시안 A: 본문 왼쪽 목록(검색 '/'·묶음 10개 접기·항목 수·활성 점·배지·슈퍼 자물쇠)·상단 '미설정/주의/꺼짐' 칩·본문 머리 '설정 › 묶음 › 항목' 경로 줄+즐겨찾기·링크 복사+제목+설명 한 줄+상태 배지 | 구현 캡처가 서술과 일치: 검색 칸('54개 항목')·칩(미설정 5·주의 1·꺼짐 10)·묶음 10개(인프라 등록·백업·수집 주기·임계·게스트·GPU·엣지·원격·사용자·보안·알림·메일·로그·시스템)·경로 줄·즐겨찾기·링크 복사·설명·'미설정' 배지. 목록 바닥 '최근 3개' 는 방문 기록이 없어 안 보임(재현 안 함). 항목 수는 51 → 54 로 늘었음(후속 기능, README 4.1 의 51 은 시안 당시 값)|시안(서술)대로|기록됨(README 4.5)|/tmp/claude-0/s/107299670177/scratchpad/shots/settings-menu/impl-1440.png (400 은 impl-400.png 캡처만)|
|2|(참고) 일부 하위 화면에서 설정 셸의 제목·설명 아래에 하위 화면 자체 제목이 한 번 더 나옴(feature-usage 캡처에서 '기능 사용 현황' 이 두 번) | 설정 셸 머리와 하위 화면 머리의 중복(애매 — 시안에 없음)|서식(사소)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/feature-usage/impl-1440-0.png|
- 판정 메모: 서술대로.

## secfeed-bundle — 메뉴 없음 (구현 server/src/secfeed/ · packaging/secfeed-bundle/ — 화면 없음)  [아트보드 없음 — README 서술 대 구현]
- 서술: README 1~7행 '화면(가져오기 칸·출처 상태 표)은 아직 없다 — 관리 API 만', '가져오기 화면은 os-security 시안 ⑮ 소유'. 구현 확인: web/src 에서 'secfeed' · '꾸러미 가져오기' · '보안 소식' 검색 결과 0건 → 화면 없음, 서술과 일치. (os-security 시안 ⑮ 의 구현 여부는 이 폴더 밖이라 확인 안 함.)
- 판정 메모: 서술대로(화면이 없는 것이 맞음). 캡처 없음.

## isilon-node-clients-viz — 메뉴 #/tools/storage-mon › PS-SEL-01(Isilon) 모달 › 노드 부하 › 보기 '연결 그래프'  [아트보드 없음 — README 서술 대 구현]
- 사실: 폴더엔 README.md 하나뿐(시안 5종은 캔버스 링크로만 존재). README 7절: ① 현 다이어그램 + ③ 노드 카드만 구현(v2.957), ②④⑤ 는 시안만.
| # | 서술 | 차이 | 심각도 | 기록 | 구현 png |
|1|① 현 다이어그램: 왼쪽 호=노드(쏠린 노드 2 주황, 노드 3 '최근 작업 없음' 문구), 오른쪽 호=클라이언트(프로토콜 색 nfs 파랑·smb 주황·http 초록), 리본 굵기=ops/s, 가운데 합계, 위에 요약 카드 4(쏠린 노드·최근 작업 없는 노드·클라이언트·클러스터 합)·'모양/창/프로토콜/강조' 칩 | 구현 캡처가 서술과 일치(요약 카드 4·칩 4줄·쏠림 2.9×·노드 3 '최근 작업 없음'·클라이언트 라벨 ops 상위 + 값). 시안과 다른 점(라벨 상위 24개만·칩 크기 상대 3단계)은 README 7절에 기록됨|서술대로|기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients-viz/impl-1440-graph.png|
|2|③ 노드 카드 격자 | 캡처만(impl-1440-cards.png) 하고 판독 못 함|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/isilon-node-clients-viz/impl-1440-cards.png|
- 판정 메모: ① 서술대로 · ③ 확인 못 함.

## 정정 (host-insight 위 항목 ② 보충)
- host-insight ② '성능·구성 점검·용량·분포 섹션 머리줄' 은 vm-insight README 11절(묶음마다 접기)과 같은 방식의 의도된 변경으로 보임(host 폴더 README 에서 직접 근거는 못 찾음 — 추정).

# ===== 2차 (전체 검증 보충) =====
(주의: 1차 보고의 '목 서버 종료 확인' 은 틀렸다 — 1차 때 저장한 PID(wrapper)를 죽여서 node(PID 2966)는 계속 살아 있었다. 2차에서 그 서버를 그대로 재사용했고, 맨 끝에 실제 node PID 로 종료·확인한다.)

### admin-password-rotation — 2차
- 회차 만든 방법: 목 모드 API 로 회차 1개 생성(POST /api/admin/pwrotate/ops, kind=os · method=random · 계정 root · 후보 1개, 인증이 꺼진 데모라 OTP 불필요)과 '사전 점검' 실행. 장비 접속 없음(목 통로). 사전 점검이 끝까지 안 돌아 단계는 '사전 점검(진행 중)' 에 머묾 → 시험 변경·단계 확대·원장 값은 재현 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main(진행)|구현 '진행' 탭은 회차 표 + 6단계 진행 표시(회차 만들기→사전 점검→새 값→시험 변경→단계 확대→검증·닫기) + 요약 카드 6장(전체·변경·검증됨·대기·후보 불일치·닿지 못함·제외) + 멈춤 버튼 + 법인별 진행 표 + 서버별 상태. 시안은 요약 카드 7장('진행 중'·'변경했으나 검증 실패' 포함, 제외 없음), 맨 위 '안전 장치' 띠(서버당 시도 상한 3회·후보 순서·자동 멈춤·재시도 자동 없음), 상단 버튼 4(멈춤·실패한 서버만 다시·결과 내려받기·비밀번호 원장 열기), 법인 칩 막대 + 종류 칩 + 필터 칩, 서버 표 9열(변경 경로·맞은 기존 비밀번호·변경·검증·시각·비고). 구현엔 '안전 장치' 띠·'실패한 서버만 다시'·'결과 내려받기' 버튼(진행 중이라 안 보일 수 있음 — 추정)·'진행 중'/'검증 실패' 카드가 없고 법인별 진행 표가 추가됨. 서버별 상태 표는 법인 칩만 확인(표 행 미확인)|구성 다름(안전 장치 띠·카드 2종 누락 후보)|기록 안 됨(README 8절은 탭 8개 묶음만)|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/r3-0c.png|
|2|Target|시안: 화면 하나에 왼쪽 '범위' 패널 4단계(법인·vCenter 칩 / 서버 종류 4종 + '종류 모름' 안내 / AD 가입 여부 3칸 체크 / 고르는 방식 라디오 2개) + 오른쪽 서버 목록(선택·조건 일치·직접 뺌·직접 넣음 카운터, CSV 로 목록 넣기, 선택 저장(묶음 이름), '다음 — 기존 후보·새 규칙'). 구현 '대상' 탭: 하위 3탭(서버 OS 계정/ESXi root/iDRAC) + KPI 7장 + 법인·종류 칩 + '보이는 서버 중 통로 있는 것 모두 고르기' 버튼 + 표(선택·서버·주소·법인·종류·통로·AD·실행 위치·비밀번호 상태·다른 경로) + 위쪽 '고른 N대로 회차 만들기'. 없음: AD 가입 여부 필터 칸(AD 연결 데이터가 없어 카드 0), '고르는 방식' 라디오·'선택 저장(묶음 이름)'·'CSV 로 목록 넣기'·'직접 뺌/넣음' 카운터|구성 다름(기능 누락 후보)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Target-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/r3-1c.png|
|3|Ledger|시안: 원장 머리 안내 띠 + 법인 칩 + 서버 표(이전/현재 비밀번호 '보기'·변경 여부·마지막 검증) + 오른쪽 선택 서버 상세(현재 값 OTP 열람 · 변경 이력). 구현: KPI 5장 + '포탈 밖 사본 만들기'·'사본 복원 시험' 패널 + 빈 표(원장 기록 0건) — 기록이 없어 표·열람 상세는 재현 못 함|확인 못 함(원장 값 없음)|—|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Ledger-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/mont-ledger.png|
|4|Login|시안: Linux/Windows 두 구역(각각 KPI 6장 · '점검 방법' 설명 패널 · 서버별 표) + 위쪽 버튼 3('선택 서버 점검(읽기 전용)'·'문서로 내보내기'·'점검 결과를 변경 대상에 반영') + Linux/Windows 전환. 구현: KPI 7장(Linux·Windows 합산) + 법인/종류 칩 + 하나의 서버 표(구분 열로 root 직접·admin 승격·관리자로 로그인 구분) + 새로고침·CSV. 점검 방법 패널·Linux/Windows 분리·'변경 대상에 반영' 버튼 없음. 이 화면은 사전 점검 데이터가 있어 표는 재현됨(740대)|구성 다름(기능 누락 후보: 점검 방법 패널·결과 반영 버튼)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Login-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/mont-login.png|
|5|Tree(VM 폴더)|시안: 폴더 트리가 VM 행·상태 배지(변경됨·대기·확인 필요 등)·폴더별 '사전 점검'/'이 폴더 변경' 버튼까지 한 화면에 펼치고 오른쪽 '선택한 폴더' 패널(① 사전 점검 ② 시험 변경 ③ 나머지 단계·통과 기준 입력). 구현: 왼쪽 폴더 트리(건수 배지만) + 오른쪽 선택 폴더의 VM 표 + '이 폴더로 회차 만들기' 버튼 — 폴더별 3단계 패널·VM 상태 배지 트리 없음, KPI 6장 없음. 로딩에 40초 걸림(VM 목록 읽는 중)|구성 다름(기능 누락 후보)|기록 안 됨(README 8절은 '폴더 나무는 VM 폴더 화면에서 따로 만들었다' 만)|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Tree-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/mont-Tree.png|
|6|Ad|시안: 왼쪽 법인 표(도메인·읽는 곳·연결·컴퓨터 수·서버와 대조됨) + 오른쪽 선택 법인 연결 폼 + '대조 결과' 카드 5장 + 경고 상자. 구현: 법인 표(도메인·AD 주소·읽기 계정·비밀번호·마지막 읽기·결과·컴퓨터·동작)가 20법인 전부 '연결 없음' 이고 폼은 '연결' 버튼을 눌러야 열림; 대조 결과 카드는 연결 데이터가 없어 재현 못 함|구성 다름(애매 — 데이터 없음)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/design-admin-password-rotation-Ad-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/admin-password-rotation/mont-Ad.png|
|7|Pilot·Flow|시험 변경(Pilot) 화면 — 사전 점검이 끝나지 않아 시험 변경 단계에 못 가 재현 못 함 · Flow(다이어그램 고정 1440)는 구현 대응 화면 없음(문서용 그림으로 추정, 확인 못 함)|재현 못 함|—|(Pilot·Flow 시안 png)|—|
- 판정 메모: 차이 있음(Main·Target·Login·Tree 구성) — 시안 대비 구현이 한 화면 설계를 탭·단계로 쪼개고 일부 기능(AD 필터·점검 방법·폴더 3단계 패널)이 안 보임.

### periodic-report — 2차
- 대조 방법: 월간 보고서 M-2026-11(직전 회차 M-2026-10 존재)·일간 D-2026-12-18 을 구현에서 열어 시안 Report·Backup 과 대조. 못 봄: Catalog(점검 항목 탭)·BackupTrend·States·Narrow·Flow(이번엔 시간 부족).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Report 4~9절|4 법인별 현황(법인·vCenter·인프라·서비스·설비·확인 불가·조치·데이터 기준·수집 방식)·5 인프라(24항목)·6 서비스(11항목)·7 설비(12항목)·8 확인하지 못한 것(항목·범위·사유·확인하려면)·9 전달 기록 모두 시안 구성대로 있음. 5~7절 표에는 '직전 회차' 열이 있음. 단 1차 지적 확정: 머리의 '직전 회차 M-…' 줄·직전 회차 보고서 버튼, 목차 칩 9개, 종합 판정 칩의 직전 대비(▲▼), 2절 조치 필요 표의 직전 회차·바로가기 열이 구현에 없음(월간 보고서에서도 동일 확인 — 직전 회차가 있는 상태). 2절은 시안 8행 + '… N건 더' 인데 구현은 30행 + '전부 보기(339건)'. 구현 7절 값 '베어메탈 스토리지' 등 항목명은 시안과 일부 다름|기능 누락(목차·직전 회차 대비·바로가기)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/design-periodic-report-Report-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/mont-report-top.png (왼쪽 시안·오른쪽 구현), 하단 /tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/impl-m-low.png|
|2|Backup(3절)|3절 구성(요약 카드·Veeam/Bareos/VM 백업 3카드·날짜별 실패·법인별·실패한 백업 표·읽는 법)이 구현에 있음. 데이터 한계(데모엔 백업 적재 0일)로 숫자·표는 비어 대조 못 함. 차이: 시안 KPI 6장 → 구현 7장('실패한 VM' 추가), 시안 날짜별 실패는 막대 그림 → 구현은 번호 칸 격자(데이터 없을 때 모양인지 확인 못 함), 시안 '실패한 백업 12건' 표 → 구현은 '실패한 백업 —' 문장|확인 못 함(데이터 없음)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/design-periodic-report-Backup-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/mont-backup.png|
- 판정 메모: 차이 있음(Report 의 직전 회차 관련 요소).

### vm-screen — 2차 (조치 필요 표 버튼 확정 · 드로어 · 개체 보기 · 400)
- 1920 폭으로 조치 필요 표를 찍어 확정: 표 열은 VM·법인·vCenter·사유·CPU·메모리·vCPU·RAM·Tools·스냅샷 뿐이고 머리에 'CSV'·'알림 규칙으로 만들기' 버튼도, 행 끝 '상세·개체 보기' 단추도 **없다**(잘린 것이 아님). 대신 행을 눌러 드로어를 연다. → 1차의 '애매' 를 **기능 누락(구성 다름)** 으로 확정. 기록 안 됨. (/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/impl-att-1920c.png vs design-vm-screen-Attention-1440.png)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 | 구현 |
|1|Drawer|시안: 머리에 이름+배지(Tools 구버전·CPU 90%↑)·'목록 1/48·스냅샷 시각'·버튼 6(개체 보기·콘솔·원격 접속·사양 변경·**메트릭**·축소 근거 리포트)·'한눈에' 카드 4(CPU·메모리·디스크·네트워크·게스트)·**'신호 4 — 봐야 할 것' 카드 목록(각 항목 오른쪽 바로가기 버튼)**·구성·배치 표·최근 변경·이동. 구현: 이름+배지·경로·'목록 1/125'·버튼 5(개체 보기·원격 콘솔·원격 접속·사양 변경·성능 그래프 보기·축소 근거 리포트)·한눈에 카드 4·**'전원 상태' 섹션(시안 ⑤ PowerMenu 소관)**·'신호 1 — 봐야 할 것'(항목 1개, 바로가기 버튼 없이 글만)·구성·배치. '메트릭' 버튼은 '성능 그래프 보기'로 바뀜(vm-perf 후속)|서식·구성(애매)|전원 카드는 vm-power-calendar README 6절 기록|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-Drawer-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/impl-dr-1.png|
|2|VmObjectV2|시안: 요약 탭에 제목 줄 배지(CPU 90%↑·Tools 구버전·스냅샷 31일)·'모니터 2'·'스냅샷 1' 탭 개수 배지·카드(VM 하드웨어·사용률 도넛 3·신호 4·관련 개체·경합 최근 창 표·스냅샷 트리·태그·메모·게스트 OS·백업·최근 변경·이동). 구현: 제목 줄에 배지 없음·탭 개수 배지 없음(README 7절 '탭 개수 배지는 넣지 않았다' 기록), 카드 구성은 대응(VM 하드웨어·사용률 도넛·신호·스냅샷·최근 변경·경합·게스트 OS·태그) — '백업' 카드 없음(README 7절 '백업 카드는 넣지 않았다' 기록), 스냅샷 트리 대신 '스냅샷 트리 보기' 링크(기록됨)|서식(기록됨)|README 7절에 기록됨(백업 카드·탭 배지·스냅샷 트리)|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-VmObjectV2-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/impl-objc.png|
|3|Narrow(400)|시안 400: 가상화 서버 머리 + 법인/검색/전원 선택 + 탭 + KPI 타일 2열 + '분포로 고르기' + 가상머신 카드 목록. 구현 400: '목록' 탭 첫 화면이 vCenter 바로가기 칩 줄이 화면 대부분을 차지하고 그 아래 '글로벌 가상머신 요약' 카드 — 첫 화면에서 VM 목록이 스크롤 2번째에야 나옴(가로 넘침 0)|구성 다름(애매 — vm-insight 허브 구조 탓)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/design-vm-screen-Narrow-400.png|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-screen/mont400-vs.png (좌 시안·우 구현)|

### insight-tiles — 2차(확대 캡처로 확정, deviceScaleFactor 2)
- 확정: 지도 칸 71개 중 이름은 모두 보이고, 값 글('빠진 뒤 82% · 7대')은 **거의 모든 칸에서 말줄임(…)** 으로 잘림 — 한 줄 칸(높이 24~33px, 폭 125~172px)에서 이름이 먼저 폭을 차지해 값이 '빠진 …' 정도만 남음(오른쪽 열 확대 /tmp/claude-0/s/107299670177/scratchpad/shots/insight-tiles/impl-right2x.png). 중국 열 좁은 칸(폭 약 110px)은 값이 '삐' 한 글자만 남음. '못 버팀' 배지 칸은 이름이 앞쪽만 보임. 즉 1차에서 '깨짐' 이라 쓴 것은 말줄임·잘림이 맞다(글리프 깨짐 아님). README 8절은 '이름이 보이는 칸 우선·값은 남은 폭만 말줄임' 을 기록했으므로 이름 잘림 0 은 사실이나, **값이 읽히지 않는 칸이 대부분**인 점은 기록 안 됨(시안 B 단계 글자 크기·C 묶기로 값까지 읽히게 하는 것이 목적이었음). 심각도: 서식(애매~결함 후보).

### 400px 대조(시안에 Narrow 가 있는 폴더) — 2차
| 폴더 | 결과 | 몽타주(좌 시안·우 구현) |
|common-catalog|시안 400 은 KPI 4장 2열·칩 구분 select·표 + '더 보기', 구현 400 은 KPI 카드가 1열 세로(각 카드 큼)로 쌓여 표가 훨씬 아래로 밀림, 구분 select 대신 칩/표 구성 확인 못 함(캡처 위쪽만 판독). 가로 넘침 0|서식·구성 다름(KPI 1열 vs 2열)|/tmp/claude-0/s/107299670177/scratchpad/shots/common-catalog/mont400-cc.png|
|portal-svc-status|구현 400 캡처가 '로딩 중' 이라(서버 느림) 판독 못 함 — 재캡처했으나 같은 상태 → **확인 못 함**|—|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-svc-status/mont400-ps.png|
|periodic-report|시안 400: 버튼 2열(지금 만들기·일정·전달)·다음 회차 2×2·KPI 2열·세그먼트 전폭. 구현 400: 다음 회차 카드 1열 세로·KPI 2열·세그먼트 있음·표 가로 넘김. 시안의 '지금 만들기 ▾'·'일정·전달' 상단 버튼 2개와 법인/기간 select 가 구현 400 에 없음(구현은 칩)|구성 다름|/tmp/claude-0/s/107299670177/scratchpad/shots/periodic-report/mont400-pr.png|
|feature-usage|구현 400 이 데이터 0 상태(활성 0/2)라 시안과 숫자·'많이 쓰는 기능' 카드 대조 불가. 구조: 시안은 탭(개요·기능별·사용자별·수집 설정)+KPI 2열+상위 8 카드, 구현도 같은 구조(KPI 2열·탭 줄바꿈)이나 설정 셸의 '설정 검색·칩·묶음 select' 가 위에 붙어 첫 화면이 길어짐. 제목이 두 번 나옴('기능 사용 현황' 중복) 재확인|서식(사소)|/tmp/claude-0/s/107299670177/scratchpad/shots/feature-usage/mont400-fu.png|
|inventory-search|시안 400 vs 구현 400 'ash' 결과: 몽타주만 만들었고 판독 못 함|확인 못 함|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/mont400-is.png|
|vm-perf|시안 400 몽타주 있음(vm-perf/mont400-vp.png) — 판독 못 함|확인 못 함|—|
|wiki-mention|시안 400: 후보 팝업이 글상자 아래 전폭·키보드 안내 줄 숨김('좁은 화면에서는 안내 줄을 숨기고 행을 46px 로')·등록 줄 세로. 구현 400 은 댓글 상자까지 못 내려가 판독 못 함(문서 본문이 길다) → 확인 못 함. 참고: 구현 400 문서 머리는 버튼이 7개 줄바꿈으로 쌓여 첫 화면 대부분 차지(시안 Narrow 는 버튼 3개)|확인 못 함/서식|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/mont400-wm2.png|
|monitoring-autoreg|시안 Narrow(설정 연동 400, 칩·카드형 행) 대조 대상은 '설정 연동' 탭인데 400 에서 탭 클릭이 안 돼(셀렉터 실패) 구현 400 설정 연동 화면은 **확인 못 함**. 참고로 Monitoring 개요 400 은 '트리/개요' 전환·경고 배너·KPI 2열로 정상|확인 못 함|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/mont400-ma2.png|
|upgrade-reload|구현 400 알림 캡처(impl-400-toast.png) 판독 못 함|확인 못 함|—|
|svc-inventory-simplify|시안 A_Narrow vs 구현 400(service-map/impl-400.png) 몽타주(svc-inventory-simplify/mont400-sv.png) 판독 못 함|확인 못 함|—|
|vm-power-calendar|구현 400 캡처 안 함|확인 못 함|—|

### 여전히 확인 못 한 것(2차 종료 시점)
- monitoring-autoreg 의 Register·Apply·Tree·Trial·Quick·Toggle·ToggleParts·Improve (등록 마법사·시험 점검은 데이터를 바꾸는 동작이라 시작 못 함 — 목 서버 응답이 느려(12초) 시간 초과도 있었음).
- wiki-mention Posted·Issue·Mail·States (댓글 등록이 데이터를 바꾸는 동작이라 안 눌렀음).
- infra-asset-mail 의 메일·엑셀 산출물 아트보드(실제 발송·압축 파일 생성이 필요, 미리보기 화면은 구현에 없음 — '나에게 미리 보내기' 버튼이 없어 미리보기 경로 없음).
- periodic-report Catalog·BackupTrend·States·Narrow(구현 400 은 위 판독만)·Flow, 보고서의 백업 데이터가 있는 상태.
- feature-usage 기능별·사용자별·수집 설정·UserDrawer·States(목 서버가 느려 '불러오는 중' 에서 끝남, 사용 기록 0).
- admin-password-rotation Pilot·Flow, 원장 값이 있는 상태.
- 위 400px 표의 '확인 못 함' 항목.

# ===== 3차 =====
### wiki-mention — 3차 (목 서버에서 실제 댓글+이슈 등록)
- 방법: 위키 '장애 대응 절차'(W2)에 '재확인 부탁 @demo-park 확인 바랍니다 감사합니다' 댓글을 달며 '이슈로 등록' 체크(기본 켜짐) → ISS-13 생성(server/tmp/d 안에만 기록, 메일은 알림 꺼짐이라 안 나감).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 | 구현 |
|1|Posted|시안: 댓글에 멘션 칩(@kim.lee/김이령 — 계정/이름)·'이슈로 등록됨 ISS-42' 띠(회색 점+키+'담당 kim.lee')·성공 알림 '댓글을 달고 ISS-42 를 만들었습니다 — 담당자…·관찰자… 메일은 1분 안에 2명에게 한 통씩'·오른쪽 '관련 이슈' 카드에 ISS-42. 구현: 댓글에 '@demo-park' 주황 글자(칩 아님 — 데모 계정엔 표시 이름이 없어 칩 대신 글자인 것으로 추정)·'이슈로 등록됨 [ISS-13]' 칩·결과 줄 '이슈 ISS-13 를 만들었습니다 — 담당자 demo-park · 이슈 알림이 꺼져 있어 메일은 가지 않습니다'(알림 토스트 아닌 입력창 아래 띠)·오른쪽 '관련 이슈' 에 ISS-13 칩. 구성은 대응|서식(사소)|README 7절 정정 ②(이름 없이 친 멘션은 글자 그대로) 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/design-wiki-mention-Posted-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/p4-posted-c.png|
|2|Issue|시안: 상단에 '위키 댓글에서 등록 · the DVC 주요 기능 소개 v5 · 댓글 noainred' 보라 띠·제목 '[위키] 문서 — 댓글 앞부분'·본문에 댓글 원문 인용 블록(문서 링크)+'문서: [[…]]' 줄·오른쪽 속성(담당자 칩·관찰자 칩·라벨 wiki·출처 '위키 댓글' 배지)·이력 2건. 구현(이슈 보드 카드 클릭 시 열린 상세): 머리 '작업 ISS-13 · anonymous 등록 · 위키 댓글에서 등록 · W2 · 문서로 →' 띠·제목 '[위키] 장애 대응 절차 — 재확인 부탁…'·본문 '위키 댓글에서 등록 — 장애 대응 절차 · anonymous' + 댓글 글자·오른쪽 속성 열(담당자·진행률·에픽·스프린트·우선순위·기한·상태·보고자·법인·라벨 wiki). 차이: 본문에 인용 블록 형태·'문서: [[…]]' 줄 없음, '출처' 속성 칸 없음(상단 띠로 대체), 관찰자 칸 없음(멘션 1명이라 해당 없음일 수 있음), 상세가 보드 안 '돌아가기' 패널(별도 ISS 화면 주소 #/issues/ISS-13 는 보드로 열림 — 시안은 '목록 › ISS-42' 단독 화면)|서식·구성(애매)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/design-wiki-mention-Issue-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/p5-1c.png|
|3|(실패 사례)|**새로 찾은 동작 차이**: 첫 시도에서 댓글 맨 앞에 멘션을 둔 '@demo-choi  시안 대조용 댓글입니다'(후보 선택 Enter 뒤 공백 둘)로 등록하자 화면은 '언급 1: @demo-choi' 를 보였는데 서버/폼이 '댓글에 언급한 사람(@계정)이 없어 담당자를 정할 수 없습니다' 로 거절함(스크린샷 p3-posted-c.png). 멘션 앞에 다른 글자가 있는 둘째 시도는 성공. 원인은 확인 못 함(맨 앞 멘션·이중 공백·계정 'demo-choi'(AD 배지·메일 없음) 중 무엇인지 분리 못 함) — 결함 후보|애매(결함 후보)|기록 안 됨|—|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/p3-posted-c.png|
|4|Mail|메일 발송은 하지 않기로 해서 재현 안 함 — 확인 못 함|—|—|—|—|
|5|States|재현된 것: '메일 주소 없음'(demo-choi/demo-park 둘 다)·'이슈 알림 꺼짐' 문구 노란 줄이 시안 States ⓐⓑ 와 같은 취지로 표시됨(노란 안내 줄). 나머지(범위 밖 후보·이미 등록된 댓글 등)는 재현 안 함|부분 대조|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/wiki-mention/p3-posted-c.png|

### monitoring-autoreg — 3차 (목 서버에서 실제 등록 · 시험 점검)
- 방법: Monitoring 트리 '＋ 등록' → '설정된 시스템에서 선택' → 엣지 3건 체크 → 미리보기 → 적용(추가 3·점검 9, 중지 상태로 등록, server/tmp/d 안에만 기록). 이어서 트리 '선택 모드'로 mock-Edge-Seoul 선택 → '시험 점검 후 사용 · 1' 실행(실제 TCP 는 demo.invalid 라 ENOTFOUND 로 실패 — 외부로 나간 것 없음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 | 구현 |
|1|Register|시안: 마법사 ① 어디에 만들까요(구분·트리 경로 '설정 연동\(그룹)\(법인)')·② 입력 모드 4개 + 'NEW' 배지·**왼쪽 '종류별 · 미등록 / 전체' 트리(가상화·중앙↔엣지·서버·스토리지·네트워크·백업·알림 7묶음 + 법인별 목록, 칸마다 미등록/전체 수)** + 오른쪽 항목 표(이름·법인·DC·주소·점검 위치·기본 점검) + 하단 안내. 구현: 같은 마법사 ② 단계에 4번째 모드가 있으나 안쪽은 '설정 연동' 탭과 같은 **패싯 패널(STATE·KIND·CORP·EDGE·DEPTH 체크박스) + 이름 검색 + 표(STATE·NAME·TAGS·HOST:PORT·CHECKS·비고)** 이고, 시안의 7묶음 종류 트리·'점검 위치' 열·'기본 점검' 칩 열 이름이 다름(CHECKS 칩으로 대체), 'NEW' 배지 없음. 단계 ① 은 모달 맨 위에 안 보임(스크롤 위쪽 확인 못 함)|구성 다름(종류 트리 대신 패싯)|README 10절 '자유 질의 대신 패싯(STATE·KIND·CORP·EDGE·DEPTH)' 기록됨 — 단 마법사 안에서 종류 트리를 패싯으로 바꾼 것은 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Register-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/g1-2.png|
|2|Apply|시안: 전체 화면 '등록 — 미리보기'(요약 5칸: 추가·주소 변경 반영·설정에서 사라짐·건너뜀·오류) + '등록될 대상' 표 + '종류별 기본 점검(설정 연동 템플릿)' 표 + 오른쪽 '적용 옵션'(등록 직후 상태·사라진 대상·주소 갱신 체크·배정 동기화·**이 종류의 새 설정 항목을 앞으로 자동 등록**) + '13건 적용(추가 11·변경 1·중지 1)' 큰 버튼. 구현: 작은 대화상자 — 옵션 4개(등록 직후 상태·사라진 대상·종류별 기본 점검·엣지 배정 동기화) + '미리보기' 먼저 → 표(결과·이름·경로·호스트:포트·점검·점검 위치) + '적용 (추가 3·변경 0·사라짐 0)' 버튼; 적용 뒤 한 줄 결과 '추가 3(점검 9) · 주소 반영 0 · 사라짐 처리 0' + 설정 판 id. 없음: **요약 카드 5칸·'종류별 기본 점검' 표·'주소 갱신' 체크·'자동 등록' 체크(자동 등록은 설정 연동 탭 하단 패널로 이동)**|구성 다름(요약 카드·기본 점검 표 누락)|기록 안 됨(README 10절은 '미리보기·적용' 만)|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Apply-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/g3-preview.png · g3-applied.png|
|3|Tree/Toggle|등록 뒤 트리: '설정 연동 > 중앙↔엣지 > Seoul 법인 > mock-Edge-Seoul' 폴더와 '설정'·'중지' 배지가 대상 이름 옆에 붙음 — 시안 Tree 의 출처 배지('vCenter/NSX/주소 변경/사라짐')와 같은 계열. 선택 모드에서 폴더 체크박스가 '1 선택' 배지로 올라가고 하단에 '대상 1·점검 3 선택 · 지금 중지 1 · 사용 중 0 | 시험 점검 후 사용 · 1 | 바로 사용 | 중지 | 선택 해제' 막대가 나타남(시안 Toggle/ToggleParts 의 일괄 막대와 같은 구성)|시안대로(대체로)|README 11.7 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Toggle-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/t3-bar.png|
|4|Trial|시안: 제목 '시험 점검 후 사용 대상 13·점검 15·시작 시각·걸린 시간' + 설명 + 카드 4(통과 9·실패 2·엣지 보고 대기 2·점검 위치) + 결과 표(대상·점검 위치·결과·점검 결과·조치 '다시 시험'·'그래도 사용') + '통과 기준' 설명 + 하단 '실패 2건 다시 시험'·'닫기 — 대기 2건은 뒤에서 계속 판정'. 구현: 같은 구성이나 카드는 '실패 1'·'점검 위치 이 포탈 1·엣지 0' 2장만(통과·대기 0 이라 숨김 추정), 결과 행에 '그래도 사용' 버튼·'실패 1건 다시 시험'·'닫기' 있음, '통과 기준' 설명 박스는 없음|시안대로(대체로)|README 11.7 기록됨|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Trial-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/t3-trial.png|
|5|Quick|시안 Quick: 개요의 '감시 범위' 카드 + 추천 등록(법인별) — 1차에서 확인한 개요 화면(감시 범위 카드·'법인별 추천 등록'·'설정 연동에서 직접 고르기')이 구현에 있음. 등록 후 숫자 변화는 대조 안 함|시안대로(1차 근거)|—|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/design-monitoring-autoreg-Quick-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/monitoring-autoreg/impl-svc-1.png|

### 400px 판독 — 3차(만들어만 두었던 것)
| 폴더 | 결과 | 심각도 | 몽타주(좌 시안·우 구현) |
|inventory-search|시안 400: 검색 상자가 화면 거의 전폭 시트·종류 칩 가로 스크롤·행이 한 줄 메타. 구현 400: 동일하게 전폭 시트·칩 가로 스크롤·결과 묶음 구성 일치. 차이: 구현은 한 행 메타가 2~3줄로 길어짐(PowerEdge R740·시리얼·버전이 줄바꿈), 하단 키보드 안내 줄('이동·열기·닫기')이 좁은 화면에서도 보임(시안 README 는 좁은 화면에서 숨김)|서식(사소)|/tmp/claude-0/s/107299670177/scratchpad/shots/inventory-search/mont400-is.png|
|vm-perf|시안 400: 드로어 아닌 개체 보기 화면에서 지표 카드 2×2·세그먼트 줄바꿈 없이 한 줄 5칸·차트. 구현 400: 머리가 vCenter 상세 헤더+경로 줄+VM 카드까지 쌓여 성능 섹션이 한참 아래서 시작, 세그먼트는 5칸 2줄 안 쪼개짐(한 줄에 들어감), 카드 2×2 일치. 차이: 시안 지표 카드 오른쪽 위 보조 표기(8 vCPU 등) 없음(1440 때와 같음)|서식(사소)|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-perf/mont400-vp.png|
|svc-inventory-simplify|시안 A_Narrow: 법인별 보기 — '확인할 것 2건' 띠·세그먼트 서비스별/법인별·**'법인·폴더' 선택 상자**·KPI 3·서비스 카드 목록(구성원·편집 버튼)·'(미지정)' 카드. 구현 400: 기본 진입이 '서비스별(전 법인)' 커버리지 매트릭스이고 가로 스크롤 표(법인 열 많음)·'법인별 인프라' 탭은 별도(이번에 안 열어 봄). 즉 첫 화면 기본이 시안(법인별)과 다름 — 매트릭스는 400 에서 서비스명 열만 겨우 보임|구성 다름(기본 보기)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/svc-inventory-simplify/mont400-sv.png|
|upgrade-reload|시안 Narrow: 화면 위쪽에 전폭 알림 카드(제목·'v2.991.0 → v2.993.0'·큰 '새로고침' 버튼)와 오류 경계 상자('이번 업그레이드에서 바뀐 것 3줄 + More'). 구현 400: 알림은 화면 **아래쪽에 떠 있는 작은 카드**(제목·버전·작은 새로고침 버튼·닫기)이고 머리 배지 '새로고침 필요' 는 있음. 시안의 전폭 위쪽 배치·큰 버튼과 다름(1440 은 위쪽 오른쪽이라 같았음). 오류 상자는 여전히 재현 못 함|서식(사소~애매)|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/upgrade-reload/mont400-ur.png|
|portal-svc-status|대기 60초로 다시 찍음: 시안 400 은 요약 4칸 + 칩 + **카드형 목록(나쁜 상태 위, 24시간 띠)**. 구현 400: 제목·설명 문단·'지금 측정'·'자동 등록·설정' 버튼 줄·요약 4칸·칩 5개(줄바꿈)·찾기·카드형 목록(끊김 카드 맨 위, 띠 있음) — 카드형 전환·나쁜 상태 우선은 시안대로. 차이: 구현에 설명 문단·'합계에 넣지 않은 대상' 줄이 더해져 길어짐|서식(사소)|README 6절 일부 기록|/tmp/claude-0/s/107299670177/scratchpad/shots/portal-svc-status/mont400-ps2.png|
|vm-power-calendar|시안 Narrow: 타일 2열 + **'월 고르기' 12칸(칸마다 그 달 비율 띠) → 고른 달 달력 1개 → 선택한 날 막대**. 구현 400: 타일 2열은 같으나 '월 고르기' 가 **없고 12개월 달력이 세로로 그대로 이어짐**(2026-01~12 월 단위 카드가 길게 쌓임), 헤더·탭이 vCenter 상세 위에 길게 쌓임. → 시안 ④ 의 400px 월 고르기 UI 미구현으로 보임|구성 다름(기능 누락 후보)|README 6절에 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/vm-power-calendar/mont400-vp.png|

### 3차 후에도 확인 못 한 것
- wiki-mention Mail(메일 발송 금지 지시로 안 함)·States 중 범위 밖 후보·이미 등록된 댓글 등.
- monitoring-autoreg Improve·ToggleParts·QuickNarrow·Narrow(설정 연동 400)·Register 단계 ① 영역(스크롤 위쪽).
- 이전 차수의 '확인 못 한 것' 중 이번에 다루지 않은 것(infra-asset-mail 산출물·periodic-report Catalog 등·feature-usage 나머지 탭).

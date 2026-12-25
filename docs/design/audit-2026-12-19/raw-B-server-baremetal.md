# 그룹 B 결과 (목 서버 4912)

## baremetal — 메뉴 #/tools/serveranalysis/baremetal/board (구현 BaremetalBoard.jsx)
- 상태: 컨펌·구현됨(README §시안과 의도적으로 달리한 점 6건 기록) / 대조한 아트보드: baremetal-board 1440·400 / 참고용: baremetal-current(대조 안 함)
- 데이터: 목 데이터 Baremetal 구분 서버가 4대뿐(시안 214대) → 호스트 맵 법인 묶음 2개, 표 4행. 시안의 '왜 판정을 못했나' 패널은 구현에서 '판정 못한 사유'(0건이라 목 데이터에선 안 보임 — 코드상 board.reasons 로 존재, 재현 못 함).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|board|서버 표에서 흡기 °C·BIOS·iDRAC 열 없음, 부품 열·인벤토리 수집 열로 대체|구성 다름|기록됨(README 의도적 차이 1)|/tmp/claude-0/s/107299670177/scratchpad/shots/baremetal/design-baremetal-baremetal-board-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/baremetal/impl-1440.png|
|2|board|KPI 7개(일부 확인 불가 추가) 순서 장애·경고·정상 (시안은 정상·경고·장애, 6개)|구성 다름|기록됨(README 구성 2·차이 3)|위와 같음|위와 같음|
|3|board|주의 서버 줄에 부품 이름(PSU2 Critical 등) 대신 '장애 부품 N · 모델'|서식·문구|기록됨(차이 2)|〃|〃|
|4|board|우측 '왜 판정을 못했나' 패널 문구가 '판정 못한 사유' 로 바뀜, 0건이면 패널 숨김|서식·문구|부분 기록(README 구성 4 '판정 못한 사유')|〃|〃|
|5|board|구현은 기존 화면 머리(법인·구분 select, 안내 문장)가 위에 더해지고 하위 탭이 아이콘 버튼 줄(시안은 밑줄 링크 탭)|구성 다름|기록됨(차이 5 일부: 기존 버튼 줄 사용·법인 select 기존 것) — 구분 select·안내 문장은 기록 안 됨|〃|〃|
|6|board 400|400 에서 표 오른쪽이 카드 안에서 잘림(가로 스크롤 추정), 시안은 표 영역이 비어 보임|애매|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/baremetal/design-baremetal-baremetal-board-400.png|/tmp/claude-0/s/107299670177/scratchpad/shots/baremetal/impl-400.png|
|7|board|호스트 맵 법인 묶음 카드가 시안은 4열 그리드, 구현은 2대뿐이라 비교 불가(데이터 부족)|확인 못 함|—|—|—|
- 판정 메모: 대체로 시안대로(README 기록된 차이 외 눈에 띄는 누락 없음). 데이터가 4대뿐이라 대규모 맵·사유 패널은 확인 못 함.

## baremetal-hw-xlsx — 메뉴 #/tools/fleet (통합 서버 인벤토리) · 구현 FleetInventory.jsx + FleetHwExportModal.jsx
- 상태: 구현됨 v2.967 (README §구현 뒤 정정 v2.968: 법인 vCenter→DataCenter) / 대조: Main(진입 버튼), ExportModal(창, 끝까지 스크롤해 확인), Workbook·SpecSheet(xlsx 파일 — API /api/insights/fleet/hardware-export?kind=both&spec=1 로 받아 시트 구조를 exceljs 로 읽음; 화면 캡처 아님) / 400 아트보드 없음(구현 400 은 미촬영 시안 폭 없음 — impl-400.png 만 찍음)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|ExportModal|구현에서 법인 표시(④)·사양서(⑤)·내보낼 값(⑥) 번호 순서가 다름(시안: ⑤ 내보낼 값 · ⑥ 사양서). 창 레이아웃은 동일(좌 선택·우 값 칩)|서식·문구|기록 안 됨(사소)|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/design-baremetal-hw-xlsx-ExportModal-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/impl-tall-after.png|
|2|ExportModal|하단 요약 줄에 시안의 파일 이름 예(server-hardware_..._.xlsx) 줄이 없고 '시트 N장' 구성 내역(서버 요약 1+상세 2+안내 1…)도 간단히 '시트 2장'|서식·문구|기록 안 됨|〃|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/impl-bottom-after.png|
|3|ExportModal|사양서 기본 끔(README §6-1 기본안과 같음)이며 시안 렌더는 켠 상태 — 차이 아님. 법인 라벨 (vCenter)→(DataCenter)|서식·문구|기록됨(README '구현 뒤 정정')|〃|〃|
|4|ExportModal|칩 구성 소폭 다름: 구현에 vCenter(요약)·스레드·최대 클럭 MHz·랭크·회전수 RPM·속도 Gbps·뜻 등 추가, 시안의 'NIC 상세 → NIC 시트 1장' 같은 칩 옆 화살표 안내(→ 'NIC' 시트 1장) 없음|서식·문구|기록 안 됨|〃|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/impl-tall-after.png|
|5|ExportModal|시안 하단의 '이 창은 눌러 볼 수 있습니다' 주석은 시안 설명이므로 해당 없음. 닫기 버튼 위치(× → '닫기')|서식·문구|—|〃|〃|
|6|Main|시안은 단순화된 표(수집원·전력). 구현은 기존 화면(안내 띠·일괄 등록·vCenter 열 등)이 있고 버튼 '하드웨어 정보 내보내기' 는 CSV 옆 위치로 동일. '새로 추가' 배지는 시안 주석|서식·문구|—|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/design-baremetal-hw-xlsx-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/impl-1440.png|
|7|Workbook/SpecSheet|xlsx 시트 구조(서버 요약 '포함된 법인' 줄·합계 칸·안내·목차·서버별 시트 '← 목차')는 시안 구성과 일치(exceljs 로 확인). 서식(색)은 시각 확인 안 함|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/hwx/design-baremetal-hw-xlsx-Workbook-1440.png|(파일 /tmp/claude-0/s/107299670177/scratchpad/shots/hwx/x/)|
- 판정 메모: 시안대로(경미한 번호·칩·하단 요약 차이만). 파일 서식 색은 확인 못 함.

## bm-drawer — 메뉴 #/tools/bm-folders 행 클릭 드로어 (구현 bmFolders/BmDrawer.jsx, v3.44.0)
- 상태: 구현됨, README §8 '시안과 달라진 점' 7건 기록 / 대조: Main·Full(1440, 드로어 위·아래 스크롤) / Narrow(400) — 구현 400 드로어는 단계 JS 가 행 클릭에 실패해 **재현 못 함**(목 화면에서 400 폭 목록이 표가 아닌 형태로 바뀌어 셀렉터가 안 맞음, 확인 못 함) / Compare·States(비교·상태 변형 보드): 값없음·엣지 요약·범위 계정·ESXi 상태는 재현 안 함
- 데이터: 목 서버 베어메탈 정상 목록, 법인 ap-northeast-01 › (미분류) 의 첫 행 bm-daejeon-aigpu06 로 열음
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Full|구현 드로어에 시안에 없는 구역이 더해짐: 건강 점수(100·양호 + 점수 설명 줄글), 같은 묶음 대비, 보증·계약, 원격 전원·위치 LED, 하드웨어 이벤트 로그, 제조사 케이스 — 시안 §5-4 '추가 후보 없음'과 별개로 이후 기능이 얹힌 것으로 추정(코드 이력 확인 안 함)|더해진 요소|기록 안 됨(README §8 에 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/bmd/design-bm-drawer-Full-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmd/impl-drawer-1440.png , /tmp/claude-0/s/107299670177/scratchpad/shots/bmd/impl-drawer-1440-bottom.png|
|2|Main|단추 줄: 시안은 'iDRAC 접속 + 옮길 폴더 select + 옮기기 + 폴더에서 빼기', 구현은 '넣을 폴더 select + 넣기'(미분류 서버라 '넣기' 로 바뀐 것 — 폴더에 속한 서버에서 옮기기/빼기 단추 상태는 확인 못 함)|애매|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/bmd/design-bm-drawer-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmd/impl-drawer-1440.png|
|3|Main|머리: 목록 위치 '목록 1/64' 가 시안은 경로 줄 오른쪽, 구현은 줄이 바뀌어 아래 줄에 있음, 이름 옆 상태 표지가 '전원 켜짐'(시안 '켜짐'+장애 배지)|서식·문구|기록 안 됨|〃|〃|
|4|Main|한눈에 타일: 시안 CPU/메모리 타일 우상단 배지 'OS' vs 구현 'iDRAC'(데이터 출처가 다른 서버라 정상 추정), 부품 장애 타일 '없음/읽었고 0건' 은 값 차이|—|—|〃|〃|
|5|Main|드로어 폭 640, 가림막, 하단 바로가기 4개·Esc/↑↓ 안내 고정줄 — 시안과 일치|—|—|〃|〃|
|6|Full|신호 구역: 구현은 '신호 0 — 신호 없음 …' 문구, 시안은 장애 있는 서버 예(신호 1)라 비교 불가|확인 못 함|기록됨(§8 신호 문구)|〃|〃|
|7|Narrow|400 구현 미촬영|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/bmd/design-bm-drawer-Narrow-400.png|(없음)|
- 판정 메모: 1440 핵심 틀은 시안대로. 시안에 없는 구역(건강 점수·묶음 대비·보증·이벤트 로그·제조사 케이스)이 더해진 것은 '더해진 요소'(애매 — 후속 기능일 가능성). 400·상태 변형은 확인 못 함.

## bm-folders — 메뉴 #/tools/bm-folders (구현 BmFolders.jsx · bmFolders/{BulkAdd,MapView,parts}.jsx)
- 상태: README §7 1단계 구현(v2.984) + 2단계(맵·저장한 보기·400 카드, v2.987) + 후속 묶음 A~D(v2.993~996)·드로어(v3.44). 지시에 따라 1단계 범위 = Main(목록)·BulkAdd·Overview·States·Narrow 만 대조 + 2단계 Map 은 참고로 대조.
- 대조: Main, BulkAdd, Overview, Map (1440). 
- 범위 밖(지시상 1단계만; 후속 묶음에서 구현됐으나 대조 안 함): Why*(4장)·BulkSelect·SrcMain·OsFind·ScanName(묶음 A/B)·Edge*(5장, 엣지 포탈 모드라 목 서버로 재현 불가)·States·Narrow(400 구현 미촬영 — 단계 JS 가 400 폭 목록에서 실패)
- 데이터: 목 베어메탈 550대, 폴더 0개(전부 미분류 548) — 폴더 트리·폴더 요약(시안 KR-HQ>DB>Oracle RAC)·체크 선택 바·폴더별 요약 표는 재현 못 함(폴더를 만드는 쓰기는 하지 않음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|BulkAdd|왼쪽 조건별 개수(패싯) 5묶음(법인·서버 목록을 받는 길·지금 폴더·일치한 곳·모델) 중 구현은 '법인' 하나뿐 — 받는 길·지금 폴더·일치한 곳·모델 패싯 없음|구성 다름(기능 일부 누락)|기록 안 됨(README §7 '시안과 달라진 점' 에 없음. §3·§4.9 는 패싯을 설계로 적음)|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/design-bm-folders-BulkAdd-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/impl-bulk-1440-after.png|
|2|BulkAdd|아래 '넣을 폴더' 줄의 법인별 전→후 미리보기(KR-HQ/DB 32→46 …·합 +33대·폴더 2개 생성)와 '다른 폴더에 있는 4대는 선택 안 됨' 배지·'이 법인/전 법인' 토글 구성이 구현은 단순(넣을 폴더 입력 + 안내 문구)로 보임 — 일치 목록이 길어 아래 영역이 이 캡처에서 안 보임(확인 못 함·애매)|애매|기록 안 됨|〃|〃|
|3|BulkAdd|쿼리 토큰 입력: 시안은 토큰이 입력칸 안에 들어간 한 줄(포함 db · 포함 ora · 제외 bak), 구현은 입력칸 아래 별도 줄에 토큰 표시, 입력 형식은 쉼표 텍스트|서식·문구|기록 안 됨|〃|〃|
|4|Main|폴더 요약 첫 칸 '서버 N대 — 상태'에 시안은 서버별 작은 상태 칸 줄(미니 스트립)이 있는데 구현은 '켜짐 64 · 꺼짐 0' 글자만|서식·문구|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/design-bm-folders-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/impl-list-1440.png|
|5|Main|질의 막대: 시안은 '폴더 DB/Oracle RAC' 범위 토큰 + 거르기, 구현은 단순 검색칸 + 장애/못읽음/꺼짐/보증 칩(더 많음)|구성 다름|기록 안 됨(§9 '질의 막대 + 토큰' 은 설계 결정 4.9 에 있음)|〃|〃|
|6|Main|표 열: 시안(이름·서비스태그·모델·출처·iDRAC 주소·부품장애·CPU·메모리·전력) vs 구현(이름·폴더·모델·서비스 태그·하드웨어·받는 길·부품 장애/건강·사용률·전력): iDRAC 주소 열 없음(README §7 기록: 관리자만 별도), CPU/메모리 인라인 막대 대신 합친 사용률 칸 — 폴더 선택 시 화면 미확인|서식·문구|부분 기록됨(README §7 'iDRAC 주소 열…넣지 않았다', §9 '관리 주소' 로 후속 추가)|〃|〃|
|7|Main|상단 머리: 구현 머리에 시안에 없는 버튼(보기 저장·자산 원장·보안 권고 표·원격 전원 설정·이벤트 구독·입력 다시 읽기)과 설명 안내 띠|더해진 요소|기록됨(README §9 일부)|〃|〃|
|8|Overview|법인별 현황 표: 시안 '마지막 보고'·'동작(미분류 보기 버튼)' 열이 구현엔 없고 '보류·없어짐' 열·행 클릭으로 대체. 이름 앞부분 같은 미분류 카드 구성은 일치. '폴더 구조 복사(법인→법인)' 버튼 없음. 구현 법인 20곳(시안 28곳 — 데이터 차이)|구성 다름|기록 안 됨(§7 '만료 표지…' 일부는 기록)|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/design-bm-folders-Overview-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/impl-all-1440.png|
|9|Overview|엣지 보고 만료 경고 띠(VN 베트남): 목 데이터에 만료 엣지가 없어 확인 못 함|확인 못 함|—|〃|〃|
|10|Map|구성 일치(묶기·색 범례·칸·묶음 요약 표). 시안의 질의 막대 토큰('법인 KR-HQ')·미분류 묶음의 '찾아 등록…' 버튼·'밝은 칸 11대가 붙어 있습니다' 힌트·우측 옆 패널(시안은 맵 옆 고정 패널, 구현은 드로어) — 구현 미분류 묶음 위에 힌트/버튼 없음(아래 확인 못 함·애매)|애매|옆 패널→드로어는 기록됨(§21)|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/design-bm-folders-Map-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/bmf/impl-map-1440-after.png|
- 판정 메모: 차이 있음 — BulkAdd 패싯 4묶음 누락이 가장 큼(애매~기능 누락). 폴더 데이터가 없어(전부 미분류) 폴더 화면은 확인 못 함 → 필요하면 폴더를 만드는 쓰기 후 재촬영 필요.

## host-drawer — 메뉴 #/hosts/list 표의 '빠른 확인' (구현 hosts/HostDrawer.jsx, v2.975)
- 상태: 구현됨, README §8.1 '시안과 달리 한 것' 6건 기록 / 대조: Full(드로어 1440 상단), Narrow(400 상단) / 대조 못 한 것: Main(vCenter 트리 진입)·Entry(진입점 8곳)·States(점검·끊김·신호 없음·묶음 못 읽음 — 주입이 필요해 재현 안 함)·Current(변경 전)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Full|'전체 페이지 상세' 단추가 단추 줄이 아니라 하단 바로가기 줄로 이동|서식·문구|기록됨(README §8.1 첫 줄)|/tmp/claude-0/s/107299670177/scratchpad/shots/hd/design-host-drawer-Full-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/hd/impl-drawer-1440.png|
|2|Full|타일 글자 축소(CPU 코어 수 → GHz 만, VM 한 줄 한 가지), 신호 사실 글자 'DSwitch-Prod/vmnic3'|서식·문구|기록됨(§8.1)|〃|〃|
|3|Full|CPU/메모리 타일의 24시간 스파크가 시안은 얇은 선, 구현은 두껍고 굴곡이 큰 선 + '24시간 최대 100%' 줄(목 데이터 차이로 추정)|서식·문구|기록 안 됨(사소)|〃|〃|
|4|Narrow|400: 단추가 2열 44px 격자가 아니라 줄바꿈 줄|서식·문구|기록됨(§8.1 마지막)|/tmp/claude-0/s/107299670177/scratchpad/shots/hd/design-host-drawer-Narrow-400.png|/tmp/claude-0/s/107299670177/scratchpad/shots/hd/impl-drawer-400.png|
|5|Full|구성·보안·경합·클러스터·HBA·GPU·전력 하단 구역은 스크롤 아래라 이번에 판독 안 함|확인 못 함|—|〃|/tmp/claude-0/s/107299670177/scratchpad/shots/hd/impl-drawer-1440-bottom.png(촬영만)|
- 판정 메모: 시안대로(기록된 차이만 확인). 하단 구역·상태 변형 아트보드는 확인 못 함.

## idrac-disk-badsector — 메뉴 #/tools/disk-bad (DiskBadTool.jsx) + iDRAC 상세/분석 '디스크 이력' (DiskBadServerPanel.jsx)
- 상태: 범위 A 구현(v3.8.0, README §20) / 대조: Fleet(요약), Scan(점검), Main(서버 디스크 이력 — 분석 화면 '서버' 탭 모달로 열음; iDRAC 상세 모달 탭 경유는 안 봄) / 촬영만 하고 판독 못 함: FleetCorp·Basis·Refs·States·Narrow(구현 corps·basis·servers png 는 있음, 비교 안 함) / 범위 밖(§20 '이번에 넣지 않음'): Usage·Priority·Health·Config, 그리고 §22 과거 기록 읽기 시안(PastFleet·PastServer·PastSources — 컨펌 전·구현 안 함), Report
- 데이터: 목 데이터가 디스크 이력 합성 데이터를 이미 가짐(별도 주입 없음). 요약 API 가 16초 걸려 대기 25초로 촬영.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|시안의 **'슬롯별 발생 시점' 타임라인 차트**(슬롯 행·발생 마커·교체 선·'교체 전 구간' 빗금)가 구현 서버 화면에 없음. 대신 '어디까지 봤나' 출처 표·디스크 값 표·SEL 표가 있음|구성 다름(기능 누락)|기록 안 됨(README §20 은 'Main·States·Narrow → 탭' 이라고만, 차이 미기재)|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/design-idrac-disk-badsector-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/impl-srv-1440-after.png|
|2|Main|시안의 수치 4칸(복구 불가 3 · PDR54 3 · PDR16 1 · 로그 남은 구간 3년 8개월) 없음 — 구현은 빨간 판정 띠 안 문장만|구성 다름|기록 안 됨|〃|〃|
|3|Main|CSV 버튼 · '스토리지 계열 N건 전체 보기' 버튼 없음(구현은 '분류 밖 스토리지 기록도 보기' 체크박스)|서식·문구|기록 안 됨|〃|〃|
|4|Main|모달 제목/탭: 구현은 분석 화면의 '<서버> — 디스크 이력' 모달(탭 없음), 시안은 iDRAC 상세 탭 4번째. iDRAC 상세 안의 탭은 이번에 열어보지 않음|확인 못 함|기록됨(README §20 '구현은 기존 iDRAC 상세 모달의 탭')|〃|〃|
|5|Fleet|요약 KPI 5칸·'아직 사용 중' 표·국가·법인·모델·월별 추이 구성은 일치. 차이: 표 열이 시안(위치·모델시리얼·지금 쓰이는 곳·복구 불가·PDR54/59/57·최근 기록·지금 상태 11열) → 구현(서버·위치·모델·기록·최근·판정·근거 6열로 합침), 시안에 없는 구역 2개 추가('iDRAC 가 지금 이상을 알리는 디스크', '로그 기록은 없는데 디스크 값에 흔적 있는 디스크'), 시안에 있던 버튼 '조치할 디스크 N개'·'못 읽은 서버 N대'·'엑셀' 없음|구성 다름|부분 기록(§20 탭 구성)|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/design-idrac-disk-badsector-Fleet-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/impl-summary-1440.png|
|6|Fleet|탭: 시안 요약·디스크 목록·국가·법인·모델·추이·조치·상태 값·설정 점검·근거 → 구현 요약·디스크 목록·국가·법인·모델·추이·서버·근거·점검('조치·상태 값·설정 점검'은 범위 B·C 라 없음)|구성 다름|기록됨(README §20)|〃|〃|
|7|Fleet|구현 상단에 '읽은 서버 1,200대 가운데 239대는 iDRAC 가 보여 주는 로그가 30일치 미만' 주황 경고 띠 추가(시안 없음)|더해진 요소|기록 안 됨(후속 v3.8.x 추정)|〃|〃|
|8|Scan|시안의 왼쪽 '1·범위 고르기'(법인 목록 체크박스·검색칸·칩·'법인 3곳 · 서버 196대' 합계)가 구현은 라디오 2개뿐 — '법인을 골라서' 선택 시 목록이 나오는지는 클릭해 보지 않음(애매). 오른쪽 '진행' 표는 일치(엣지·상태·진행·실패·새 기록·이 법인만). '3 · 끝난 뒤 — 지난 점검 결과'(읽은 서버/못 읽은 서버/새 기록 5건 KPI + 버튼 3개) 구현엔 없음. 구현에 시안에 없는 '설정'(자동 점검·법인 담당자) 구역이 같은 화면 아래에 있음(README §20 에 기록)|구성 다름|부분 기록됨(§20 '설정은 같은 화면 점검 탭 아래')|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/design-idrac-disk-badsector-Scan-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/dbs/impl-scan-1440.png|
|9|Scan|화면 머리: 시안은 별도 화면 제목 '디스크 배드 섹터 — 지금 점검' + '분석 화면으로' 버튼, 구현은 같은 화면의 탭|구성 다름|기록됨(§20)|〃|〃|
- 판정 메모: 차이 있음 — 서버 화면 Main 의 슬롯별 타임라인·수치 4칸 누락이 가장 큼. Scan 의 '지난 점검 결과' 구역 누락.

## physical-server — 메뉴 #/tools/physical-servers (구현 PhysicalServers.jsx, v3.100.0)
- 상태: 컨펌·구현됨(README '사용자 결정'·'구현에서 확인한 것' 기록) / 대조: physical-server.dc.html 1440 1개 아트보드(400 도 촬영: /tmp/claude-0/s/107299670177/scratchpad/shots/ps/design-physical-server-physical-server-400.png, 구현 /tmp/claude-0/s/107299670177/scratchpad/shots/ps/impl-400.png — 판독 안 함) / 상세 서랍은 시안에 닫힌 상태만 있어 대조 안 함(/tmp/claude-0/s/107299670177/scratchpad/shots/ps/impl-detail-1440.png 촬영만)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|물리서버 관리|도구 줄의 '묶기(데이터센터·모델·구분)' 토글이 구현에 없음 — 정상 묶음이 법인별 묶음으로 고정(전체 법인 보기 기준; 법인 하나를 골랐을 때 DC 묶음인지는 안 열어 봄 — 애매)|구성 다름(기능 일부 누락 가능)|기록 안 됨(README 에 '묶기' 변경 언급 없음)|/tmp/claude-0/s/107299670177/scratchpad/shots/ps/design-physical-server-physical-server-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/ps/impl-1440.png|
|2|〃|머리 버튼: 시안 '인벤토리 다시 읽기' + 'CSV · 엑셀' → 구현 'CSV' + '새로고침' (README: '다시 읽기는 장비를 다시 읽지 않고 화면 값을 새로 받음')|서식·문구|부분 기록됨(README 동작 버튼 줄)|〃|〃|
|3|〃|KPI 7칸 구성은 일치. 구현은 법인 전체(1202대) 기준이라 '못 읽음 0' 등 데이터 차이. 표에 시안에 없는 체크 열·'법인'·'위치' 열(시안은 상세 서랍 열림 때 위치·모델·보증 열 접는다고만 기술)|서식·문구|—|〃|〃|
|4|〃|법인 칩: 시안 국가·법인 단위 이름(한국·독일), 구현은 목 데이터의 법인 이름(Frankfurt 등) — 데이터 차이. 구현에 '(법인 미지정)' 칩 있음|—|—|〃|〃|
|5|〃|'정상 N대 — 묶음 줄로 접힘' 구성·'확인이 필요한 서버' 표·'더 보기 · 30대(남은 320대)'·저장한 보기 칩 3개·구분 토글은 일치|—|—|〃|〃|
- 판정 메모: 대체로 시안대로. '묶기' 토글 유무만 코드/클릭 확인 필요(애매).

## server-temp — 메뉴 #/tools/esxitemp/server (구현 CapacityTools.jsx EsxiTemp)
- 상태: 컨펌·구현됨(README '디자인과 의도적으로 달리하는 점' 5건) / 대조: server-temp.dc.html 1440·400 (-current 는 참고용이라 대조 안 함)
- 주의: **시안 캡처가 데이터 없는 빈 상태로 렌더됨**(프로토타입이 temp-data.js 를 못 불러 KPI 숫자·히스토그램·법인 막대·히트맵·표 행이 비어 있음 — 시안 쪽 캡처 한계, 구현이 틀린 것이 아님). 그래서 블록 구성(제목·범례·칩)만 대조하고 값 서식은 대조 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|server-temp|블록 구성 일치: 툴바(샘플링·범위·여유/촘촘히) · KPI(온도 수집 서버 + 물리/가상화 평균) · 분포 히스토그램(32℃/40℃ 점선) · 법인 비교(범례 물리/가상화/전체 평균) · 이상 서버 · 히트맵(15~45℃ 범례·40℃↑ 표지) · 하단 표|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/st/design-server-temp-server-temp-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/st/impl-1440.png|
|2|server-temp|구현 툴바에 하위 탭 5개(서버별·ESXi 호스트별·클러스터별·법인별·센서 상세) — 시안은 4개(탭 막대 자체는 시안에 그려지지 않음). '센서 상세' 는 시안·README 에 없는 탭|더해진 요소|기록 안 됨(README 는 4탭 '유지'만 적음)|〃|〃|
|3|server-temp|상단 앱 셸: 시안(README §0)은 2단 상단 메뉴(브랜드 행+메뉴 행)·모노 상태바, 구현은 좌측 사이드바 셸 + 하단 상태바 — 사이드바 셸은 별도 후속 변경으로 보이며 README 에 기록 없음. 범위 select 는 README 의도대로 기존 도구 헤더에 위치(기록됨)|구성 다름(셸)|부분 기록됨(범위 select 위치만)|〃|〃|
|4|server-temp|표 열: 구현 서버·구분·출처·법인·클러스터·현재온도·흡기·배기·CPU·최고·24시간(스파크) — 시안 표 행이 비어 있어 비교 못 함|확인 못 함|—|〃|〃|
|5|server-temp 400|구현 400 은 촬영만(높이 900 으로 로드 전 화면 — 판독 안 함: /tmp/claude-0/s/107299670177/scratchpad/shots/st/impl-400.png)|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/st/design-server-temp-server-temp-400.png|/tmp/claude-0/s/107299670177/scratchpad/shots/st/impl-400.png|
- 판정 메모: 구성은 시안대로로 보임. 값 서식·400 은 확인 못 함.

## server-access — 메뉴 설정 › 보안 › 서버 접속(SSH · Windows) #/settings/ssh-access (구현 SshAccessSettings.jsx + ServerAccessHier.jsx, v3.24)
- 상태: README §8 — 1단계 구현(계층·공통 계정·비밀번호 장치·설정 화면 ⑤), 2단계 '서버 정보' 도구(v3.25) / 3단계(WinRM) 미구현 가능성(확인 안 함). 이 시안 폴더는 화면 시안이 ⑤ Settings·⑥ Password 둘뿐이고 나머지(Main·Arch·Flow·Windows·Reads·Hier)는 검토·도식 문서 보드라 화면 대조 대상 아님.
- 대조: Settings(1440). 구현 400 은 시안에 400 없음(README '400px 시안은 만들지 않았다').
- 재현 못 함: Password(비밀번호 바꾸기 창·보호 장치 표) — 목 데이터에 공통 계정이 0개라 '비밀번호 바꾸기' 창을 열 수 없음(공통 계정 탭에서 계정 추가 쓰기를 하지 않음). 계층 트리의 '정함/물려받음/따로 정함/로그인 거부/승인 대기' 상태 칸도 목 데이터가 법인 20곳 전부 '비움'·서버 24대 전부 '따로 정함 0' 이라 재현 못 함.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Settings|상단 버튼: 시안 '지금 접속 확인 · 공통 계정 목록 · 키 폴더 · 서버 추가'(우상단 버튼 4개) → 구현은 같은 기능을 탭 6개(계정 계층·공통 계정·법인·서버(키)·키 폴더·쓰는 기능·키 보안)로 구성 — 구성 다름|구성 다름|기록 안 됨(README §8.1 은 '탭 계정 계층/공통 계정' 만 적음)|/tmp/claude-0/s/107299670177/scratchpad/shots/sa/design-server-access-Settings-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/sa/impl-hier-1440.png|
|2|Settings|요약 카드 5개(법인·서버·물려받는 서버·따로 정한 서버·확인 필요)는 구현도 5개(법인·서버, 물려받는 서버, 따로 정한 서버, 승인 대기·미설정, 공통 계정 정지·활성 키) + 시안에 없는 '키 점검' 카드 1개 추가. 항목 이름/묶음이 약간 다름|서식·문구|기록 안 됨|〃|〃|
|3|Settings|트리: 구현은 법인 단계만 펼침(법인 › OS 종류 › 서버 3단계 중 OS/서버는 펼쳐 보지 않음 — 확인 못 함). 법인 행의 '정함/물려받음/비움' 표지·대수는 동일 꼴|확인 못 함|—|〃|〃|
|4|Settings|우측 단계 계정 영역: 시안의 '이 단계의 계정(물려받기/여기서 정하기 · 닿는 서버 수 · 로그인 거부 경고)' + '위 단계' 카드 2열 → 구현은 '이 단계의 계정' 1개 영역 + 안내 문장, '위 단계' 카드는 법인 단계라 없음(OS 단계 선택 시 나올 수 있음 — 확인 못 함)|애매|—|〃|〃|
|5|Settings|서버 표: 시안 열 서버·주소·계정이 오는 곳·쓰는 계정·로그인·접속 방식·상태·마지막 확인·바꾸기 → 구현 서버·OS·계정이 오는 곳·쓰는 계정·로그인·바꾸기(접속 방식·상태·마지막 확인 열 없음 — 접속 방식은 README §8.1 '3단계(WinRM)와 함께'로 기록됨). 구현 표에 체크박스·'물려받기 승인/되돌리기/OS 종류 정하기/본인 OTP' 일괄 줄이 추가|서식·문구|부분 기록됨(접속 방식 열)|〃|〃|
- 판정 메모: 구조는 시안과 같으나 상태 표현·표 열이 달라 보임(데이터 부족으로 확정 못 함 — 필요 시 계정·법인 지정 쓰기 후 재촬영).

## server-cmd — 메뉴 #/tools/server-cmd (구현 ServerCmdTool.jsx, v3.30)
- 상태: 구현됨(README §8.1 '시안과 달라진 것' 3건). 아트보드 4장 중 화면은 ③ Screen 뿐(Main·Decide 는 검토·결정 문서, ② Presets 는 프리셋 표 문서) / 대조: Screen(1440; 400 은 시안 없음 — 구현 400 촬영만 /tmp/claude-0/s/107299670177/scratchpad/shots/sc/impl-400.png 판독 안 함) · Presets 는 프리셋 목록이라 화면 대조 아님(개수 차이는 아래 8번)
- 재현 못 함: ③ 의 '3 · 결과' 구역(서버별 결과 표·펼치기·실행됨/로그인 거부/시한 칩·끝 코드) — 서비스 이름 값을 못 넣어(입력 자동 채움 실패) 실행 단추가 막혀 실행하지 않음(실행은 데모 서버 접속 안 함이지만 쓰기성 호출이라 보류). 값이 있을 때 '실행될 명령' Linux/Windows 코드 상자도 못 봄.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Screen|구성 일치: ① 프리셋 고르기(묶음 탭 5개 시스템 3·디스크 5·프로세스 3·네트워크 4·서비스·로그 4·접속 3, 프리셋 행 + Linux/Windows 칩 + '값' 배지) · ② 대상 서버 고르기(법인·OS 종류·찾기·'고를 수 있는 서버 모두 선택' + 표 선택·서버·법인·OS·계정이 오는 곳·고를 수 있나) · ③ 결과|—|—|/tmp/claude-0/s/107299670177/scratchpad/shots/sc/design-server-cmd-Screen-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/sc/impl-run-1440-after.png|
|2|Screen|제목 줄: 시안 '서버 명령 실행' 큰 제목 + 한 줄 설명(읽기 전용…), 구현은 같은 제목 + 긴 안내 문단(계정은 설정 › 보안…) + '다시 읽기(화면)' 버튼 추가|서식·문구|기록 안 됨(사소)|〃|〃|
|3|Screen|대상 표: 시안은 서버명 옆 주소 한 줄 + '법인' 열 값(KR-본사)·OS 값(Linux/Windows)·계정 '물려받음 · svc-portal · 키', 구현은 목 데이터라 법인 '—'·OS '미지정(Linux 로 붙음)'·'따로 정함' — 데이터 차이(법인/OS 칸이 비어 의미 없는 값이 나오는 점은 목 데이터 한계)|확인 못 함|—|〃|〃|
|4|Screen|'불가 이유' 칩: 시안 '이 계정은 서버 명령에 쓰이지 않음 · 엣지 PL-EDGE 포탈의 같은 화면에서 · 수집 꺼짐', 구현은 '수집 꺼짐' 등 일부만 목 데이터에서 보임. README 에 '이 계정은 서버 명령에 쓰지 않음은 실행 전에 보이지 않는다' 기록됨|서식·문구|기록됨(README §8.1 첫 불릿)|〃|〃|
|5|Screen|하단 '화면 규칙(구현 때 지킬 것)' 3박스는 시안 안내 문서라 구현 대상 아님|—|—|〃|〃|
|6|Screen|결과 구역: 구현은 실행 전이라 '아직 실행하지 않았거나… 30분이 지나면 지워집니다' 한 줄 상태(시안은 실행 후 모습) — 비교 못 함|확인 못 함|—|〃|〃|
|7|Screen|'서비스 이름' 입력 아래 문구: 시안 '영숫자로 시작 · …80자까지', 구현 동일 + 오류 안내 주황 줄 추가|서식·문구|—|〃|〃|
|8|Presets|프리셋 개수: 시안 22개(Linux 22·Windows 16) — 구현 묶음 합 3+5+3+4+4+3 = 22 로 일치(프리셋 이름 일치는 시스템 묶음만 봤고 시안(서비스 상태/로그 ...)과 같음; 시스템 묶음의 3개는 시안 시스템 묶음과 비교 안 함)|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/sc/design-server-cmd-Presets-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/sc/impl-1440.png|
- 판정 메모: 시안대로(구성). 결과 화면·명령 미리보기 상태는 확인 못 함.

## server-menu-rename — 사이드바 서버 그룹 · 특수 기능 카드 · Hypervisor 허브 (구현 topMenu.js · platform/PlatformHub.jsx · specialToolsList.js, v2.998)
- 상태: 구현됨(README §5 구현 기록 — 결정 6개·바꾼 것) / 대조: Hypervisor(1440; #/hosts) · Main(사이드바 이름 — 구현 사이드바를 Hypervisor 캡처 안에서 확인) · Tools(카드 이름 — 구현은 코드 grep 으로 확인, 화면 판독 안 함)
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|사이드바 서버 그룹 이름: 구현 기본 메뉴 Virtual Machine · Hypervisor · Physical Server · Backup · 알람 — 이름 변경은 반영됨(README 결정 2: 기본 메뉴 '물리 서버' 는 'Physical Server · Baremetal' 로 바꾼다고 기록돼 있으나 사이드바에는 'Physical Server' 로만 보임 — 시안/README 의 'Bare Metal Server' 메뉴는 '편집된 메뉴' 전용이라 기본 메뉴엔 없음(README §2 에 기록))|서식·문구|기록됨(§2·§5 결정 2·4)|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/design-server-menu-rename-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/impl-hv-1440.png|
|2|Hypervisor|**허브 화면 구성이 시안과 다름**: 시안은 제목 'Hypervisor' + 카드 3(vCenter·법인 28 / Hypervisor·ESXi 호스트 658 / Virtual Machine·VM 5,850) + 필터(리전·vCenter·검색) + 도구 버튼 4 + 호스트 표. 구현 #/hosts 는 '호스트 분석' 대시보드로 확장돼 카드 3개는 유지(vCenter·법인 20 / Virtual Machine·VM / Hypervisor·ESXi 호스트)지만 그 아래 바로가기 칩·분석/목록/법인별 탭·KPI·확인할 것·호스트 맵·성능·구성 점검·용량·분포 등 구역이 대량 추가됨. 시안의 도구 버튼 4개(ESXi 호스트 구성 점검 · ESXi 버전별 · HBA 카드 속도 · 클러스터 HA·DRS 점검)는 탭 줄로 옮겨짐|구성 다름(더해진 요소 다수)|기록 안 됨(README §5 에 호스트 분석 대시보드 언급 없음 — 별도 시안(host-analysis 류) 후속 변경으로 추정, 확인 안 함)|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/design-server-menu-rename-Hypervisor-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/impl-hv-1440.png|
|3|Hypervisor|카드 이름 'Hypervisor · ESXi 호스트' · 'Virtual Machine · VM' · 'vCenter · 법인' 문구는 시안대로|—|—|〃|〃|
|4|Tools|특수 기능 카드 이름 'Physical Server' · 'Bare Metal Server' 는 코드로 확인(grep 결과 위) — 화면 판독은 안 함(/tmp/claude-0/s/107299670177/scratchpad/shots/smr/impl-tools-1440.png 촬영만)|확인 못 함|기록됨(§5 카탈로그)|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/design-server-menu-rename-Tools-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/smr/impl-tools-1440.png|
- 판정 메모: 이름 변경은 시안대로. Hypervisor 허브 본문은 이후 변경으로 시안과 크게 다름(기록 없음) — 메인 확인 필요.

## focus-mon — 메뉴 #/tools/focus-mon '서버 집중 모니터링' (구현 FocusMonTool.jsx 외, v2.976~v3.18)
- 상태: 구현됨(README §14 시안과 다르게 만든 것 · §16 프로세스 상세 v2.981 · §19 개선 ⑬~⑯ v3.12~v3.16 · §20 디스크 점검 v3.11 · §21 v3.17 · §22 v3.18). 아트보드 21장 중 이번에 실제로 대조: Main(개요) · Compare(비교) · Process · Targets(대상·키). 
- 촬영했으나 대조 못 함(시간): Server(서버 상세) · Metrics · Load · History · Groups · Alerts · Apps · DiskAudit · DiskAuditInstall · DiskHourly · NetHourly · DiskIostat · IostatCompare · ProcDetail · AccessSetup · States · Narrow(400) → 시안 png 는 /tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-*.png 에 있으나 구현 화면(서버 카드 클릭 상세·상태 변형·400)을 열지 않았음. '확인 못 함'.
- 데이터: 목 서버 데모 모드 수집(대상 10대·주기 10초). 시안은 20대.
- 경고: #/tools/focus-mon/<탭> 해시로는 개요로 떨어짐 — 탭은 클릭으로만 이동(캡처 시 클릭 사용).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|머리/KPI 5칸/정렬/담당 노드/구간 띠/서버 카드 격자(카드마다 CPU·메모리·네트워크·디스크 추이·↓↑·쓰기 지연)는 일치. 구현에 시안에 없는 추가: 그룹 칩 줄, 긴 구간(1시간~30일) 버튼, 날짜 칸 줄바꿈 + '링크 복사', '나눠 보기(한 판/그룹별)·카드 아래 줄·2개' 옵션, 탭 3개(수집 부하·디스크 점검·알림) / 시안의 '15분 연장·화면 멈춤' 버튼은 구현 머리에 없음('수집 종료'만) — 이 두 버튼 부재는 계속 수집 모드로 바뀐 때문일 수 있음(추정)|구성 다름(더해진 요소 · 일부 버튼 빠짐)|부분 기록됨(§19 개선·§14 일부) — '15분 연장·화면 멈춤' 은 §14 에 언급 없음(확인 못 함)|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/impl-main-1440.png|
|2|Compare|구성 일치(보기·지표·항목 13개·범위·고정·구간 띠·선 차트·지금 높은 순·시간 칸). 차이: 지표 탭에 파일시스템·TCP·스케줄링·메모리 압박 추가(시안은 4개), 차트 우상단 '표로 보기' 버튼이 구현에 없고 CSV 만 있음, '무엇이 가장 변했나 — 계산' 카드 추가. 시안 20대×시간 히트맵(칸 수십 개)은 구현이 10대×8칸 굵은 블록(데이터 양 차이로 추정)|서식·문구 + 더해진 요소 + 기능 일부 빠짐('표로 보기' — README §7 에 명시된 보기)|기록 안 됨('표로 보기' 부재)|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Compare-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/impl-compare-1440.png|
|3|Process|시안은 2열(왼쪽 통합 상위 30 표 + 오른쪽 '이름별 묶음 합 · 서버별 개수 · 읽는 법·한계' 카드 3개)·행 펼침 시 '전체 명령'·열: # 서버 PID 사용자 CPU 서버 대비 메모리 스레드 실행 시간 명령. 구현은 1열 표(열: # 서버 PID 사용자 CPU 메모리 스레드 실행 시간 명령(comm)) — 오른쪽 카드 3개 없음(이름별 묶음은 보기 단추로 이동), '서버 대비' 열 없음(CPU 기준 토글로 대체), 명령은 comm 만. 구현 보기에 '앱 단위' 추가|구성 다름|부분 기록됨(README §14 ⑧⑮ '명령줄은 모으지 않는다 — comm 만'); 오른쪽 카드 3개·서버 대비 열 부재는 기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Process-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/impl-tab-프로세스.png|
|4|Targets|구성 일치(4단계 안내·대상 표·서버 추가·DB 보관 카드·노드별 SSH 공개키 카드). 구현은 안내 띠 줄바꿈, 그룹 카드·그룹별 묶기·'기록 보기'·'진행 중 수집에 더하기'·CSV 대량 등록 등 추가. 시안의 '대상 서버에 넣는 방법 — 명령 복사' 상자는 아래쪽(미확인). README §14 '대상 표는 포트·계정을 주소 칸에 합쳤다' 와 일치(주소·계정 칸)|더해진 요소|기록됨(§14 마지막 불릿)·추가분은 §19~22|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Targets-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/impl-tab-대상_·_키.png|
|5|Server·Metrics·Load·History·Groups·Alerts·Apps·DiskAudit·DiskAuditInstall·DiskHourly·NetHourly·DiskIostat·IostatCompare·ProcDetail·AccessSetup·States·Narrow|이번에 구현 화면을 열지 않음|확인 못 함|—|(시안 png 만 촬영)|(없음)|
- 판정 메모: 4장 대조 범위에서는 주 구성이 시안대로이고 확장이 많음. 확인된 누락: 비교의 '표로 보기', 프로세스의 우측 카드 3개·서버 대비 열, 개요의 '15분 연장·화면 멈춤'. 나머지 17장은 확인 못 함.

# 추가 과제 1 — docs/design/ssh-access (README 상태 줄 '시안 — 컨펌 대기(구현 전)' 인데 구현됨)
## ssh-access — 메뉴 설정 › 보안 › 서버 접속(SSH · Windows) #/settings/ssh-access (구현 SshAccessSettings.jsx · sshaccess/)
- **README 상태가 실제와 다름**: docs/design/ssh-access/README.md 3행 '상태 **시안 — 컨펌 대기**(구현 전)'. 그러나 커밋 6b3c0cae(2026-11-14 'release: v3.9.0 — SSH 공용 접속(법인 공통 / 서버 단독 키 로그인 · 키 폴더 · 서버별 키 고르기 · 키 보안)')가 구현·릴리스했고, server/src/release-notes.json 3.9.0 항목과 server/src/sshaccess/CLAUDE.md('SSH 공용 접속(v3.9.0) 불변조건 · 설계 docs/design/ssh-access/README.md')가 이를 기록한다. README 마지막 수정 커밋은 01e74279(시안 단계, 구현 전)이고 이후 상태 줄이 갱신된 적 없음(git log -- docs/design/ssh-access/README.md). 이후 v3.24 에서 이 화면이 '서버 접속(SSH · Windows)'(계정 계층) 로 확장·개명됨(server-access README §8.1).
- 구현 범위(릴리스 노트 3.9.0 기준): 탭 4개(법인·서버 / 키 폴더 / 쓰는 기능 / 키 보안) · 키 폴더(법인›공통·서버별›서버, 받는 곳 승인) · 서버별 키 고르기(법인 기본 따름 / 이름 고정, authorized_keys 읽기) · 키 보안 = 키 점검(평문 저장·파일 권한·포탈 밖 변경·폴더/기능 미지정·교체 시기·승인 대기) · **법인 키 사용 중지(긴급 조치 1종)** · 키 사용 기록 90일 · 키 변경 기록. 시안의 '보호 장치 9가지'(두 사람 승인·서버 쪽 제한(from=,restrict)·쓸 수 있는 기능만·교체 기준 180일·알림·포탈 백업에 키 넣기·잠금 해제 방식) · 긴급 조치 3종 중 '서버에서 키 거두기'·'새 키로 교체' 는 릴리스 노트·sshaccess/CLAUDE.md 에 구현 항목으로 나오지 않음(grep '두 사람'·'보호 장치' 0건 — 미구현 추정).
- 대조: Ssh(①) · SshKeys(②) · SshSec(⑤) · SshPick(⑥) 구현 화면 촬영·대조 / SshKey(③ 키 로그인 설정 창)·SshUse(④ 다른 기능에서) 는 시안 png 만 촬영, 구현은 열지 않음(확인 못 함). 400 시안 없음.
- 데이터: 목에 키·공통 계정이 0개 → 키 표·키 사용 기록·승인 대기·'이 서버에 들어 있는 키' 줄 비어 있음(재현 못 함).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|SshSec|**'보호 장치' 카드(스위치 9개) 전체 없음**: 항상 켬 2(키 항상 암호화·키 작업은 본인 OTP는 상시 동작이라 화면 표시만 없음 추정) + 스위치 7(두 사람 승인·서버 쪽 제한·쓸 수 있는 기능만·교체 기준 180일·알림·포탈 백업에 키 넣기·잠금 해제 방식) 구현 화면에 없음. '키 점검' 7항목은 구현이 항목 이름이 다른 4~6개 규모로 축소(서버 쪽 제한·키 나이·승인 안 된 키·서버 신원 고정 항목은 이 목 데이터에서 안 보임, 확인 못 함)|기능 누락(구성 다름)|기록 안 됨 — README 는 '시안 — 컨펌 대기'로 구현 범위를 적지 않음. 릴리스 노트에는 구현된 항목만 나열|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-SshSec-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/impl-tab-키보안.png|
|2|SshSec|긴급 조치: 시안 3종(이 법인 키 사용 중지 · 서버에서 키 거두기 · 새 키로 교체) → 구현 1종(법인 키 사용 중지 — 법인 select·사유·OTP 입력 줄)|기능 누락|기록 안 됨|〃|〃|
|3|SshSec|키 사용 기록 / 키 변경 기록 표는 구현됨(열: 시각·키·서버·기능·시작·결과 / 시각·무엇·대상·누가 — 시안의 '요청·승인' 열은 구현에 '누가' 1열) / '이 보호가 막지 못하는 것' 구역 구현됨|서식·문구|—|〃|〃|
|4|Ssh|법인 목록: 시안은 왼쪽 법인 리스트(법인명·엣지·공통 계정·키 수) + 우측 '공통 계정' 상세 표(계정·로그인 방식·법인 키·개인키 보관·root 권한) 2열 → 구현은 법인 select 드롭다운 + 상단 '법인 공통 계정' 문장 + 서버 표. 서버 표 열도 시안(서버·계정·로그인·쓰는 키·상태·호스트 키·root 권한·쓰는 기능·마지막 확인)과 구현(서버·계정·쓰는 키·상태·서버에 들어 있는 키·동작 [키 고르기·연결 시험])이 다름. 요약 카드: 시안 4개(법인·서버/키 로그인/비밀번호 저장/확인 필요) → 구현 5+1(v3.24 계정 계층 카드로 교체됨)|구성 다름|부분 기록됨(server-access README §8.1 에서 설정 화면 개편)|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-Ssh-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/impl-tab-법인서버키.png|
|5|SshKeys|키 폴더: 시안 왼쪽 트리(법인›공통/서버별›서버 + 개수) 유사하게 구현, 오른쪽 '폴더 정보 카드(있는 곳·경로·권한)'와 '공통 N개/서버별 N개' 표는 구현이 폴더 한 줄 설명 + 한 개 표(이름·지문·쓸 수 있는 기능·쓰는 곳·마지막 사용·동작)로 단순화, '키 가져오기·키 만들기·폴더 다시 읽기' 버튼 대신 '이 폴더에 키 등록' 입력 폼(이름·회전 예정일·PEM·passphrase·쓸 기능·OTP)|구성 다름|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-SshKeys-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/impl-tab-키폴더.png|
|6|SshPick|키 고르기 창: 시안 구조(법인 기본 키를 따름 / 공통 / 서버별 + 이 서버에 들어 있는 키 + 본인 확인 OTP + 이 키 사용) 일치. 시안의 검색칸·필터 칩(전체/이 서버에 들어 있음/공통/서버별)·하단 설명 3블록은 구현에 없음(목 데이터에 키가 없어 키 목록 부분은 확인 못 함)|서식·문구 + 확인 못 함|기록 안 됨|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-SshPick-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/impl-pick.png|
|7|SshKey·SshUse|구현 화면 열지 않음|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-SshKey-1440.png , /tmp/claude-0/s/107299670177/scratchpad/shots/ssh/design-ssh-access-SshUse-1440.png|(없음)|
- 판정 메모: 구현은 됐으나 시안 범위의 '보호 장치'(두 사람 승인 등)·긴급 조치 2종이 빠졌고 README 에 기록 없음(릴리스 노트도 '구현한 것만' 나열) → 메인 확인 필요. README 상태 줄은 정정 대상.

# 추가 과제 2 — docs/design/rack-elevation (README 상태 줄 '시안(컨펌 전 — 구현하지 않음)' 인데 1차 구현됨)
## rack-elevation — 메뉴 #/tools/rack '랙 실장도' (구현 RackTool.jsx · rackView.js · server/src/rack/ · routes/api/rack.js)
- **README 상태가 실제와 다름**: docs/design/rack-elevation/README.md 3행 '상태 **시안(컨펌 전 — 구현하지 않음)**'. 그러나 같은 README 의 §11 '1차 구현(2026-11-20 …)'·§12 '법인별 판(최근 30개)·되돌리기' 가 구현 기록이고, 커밋 95da87d4 'release: v3.31.0 — 랙 실장도 1차' · 64b111a2 'release: v3.32.0 — 랙 실장도 1차 (main 3.30.6 병합…)' · e076bf49 'Merge pull request #1148 — 랙 실장도 1차 (v3.33.0)' · f3c8e60b 'feat(rack): 랙 실장도 1차 — 중앙 원장 · 조회 · 관리자 끌어 놓기 편집 · 엑셀 내보내기' · f8f8d91f '법인별 판(최근 30개) · 되돌리기' · 이후 1c9a505e 'release: v3.99.0 — 랙 실장도 점검 19~40회차 수정분' · 5552d2f5 'v3.103.0 법인 › 데이터센터 단계(결정 D4)' · 02fbbe05 'v3.105.0 장비(스토리지·SAN·PDU) → 물리 데이터센터 연결' 가 이어서 구현. docs/rules/rack.md(1,129줄)·demo.md(v3.75.0 랙 실장도 데모 원장)도 구현 기록. README 마지막 수정 커밋은 d1a246d6(판 반증 반영)으로 상태 줄(3행)은 한 번도 안 고쳐짐. 사용자 컨펌은 README §4 '결정(2026-11-19 사용자)'·§9~10 에 기록.
- 구현 범위 판정(근거: README §11 '시안과 다른 점'·'다음 차수 후보', specialToolsList.js 의 rack 도구 설명, RackTool.jsx 5행 주석 '엑셀 가져오기·PDU 측정값·데이터센터 요약·평면도·배치 계획은 다음 차수(시안에는 있다)'): **구현** = ① Main(조회) · ② Drag(끌어 놓기 편집, 놓을 때마다 저장) · ④ States 일부(겹침·미배치·저장 충돌·범위 계정 등) · ⑤ Narrow · 판 기록(§12). **범위 밖(다음 차수 — 구현 근거 없음)** = ⓪ Summary(데이터센터 요약) · ③ Import(엑셀 가져오기) · ⑥ Floor(평면도) · ⑦ FloorEdit(평면도 그리기) · ⑧ Plan(배치 계획) · Template(엑셀 양식 맞추기) — 시안 png 만 촬영(/tmp/claude-0/s/107299670177/scratchpad/shots/rack/design-rack-elevation-{Summary,Import,Floor,FloorEdit,Plan,Template}-1440.png), 구현 대조 안 함. 단 데이터센터 사이트·장비 연결은 v3.103/3.105 로 일부 진행(시안 ⓪ 와 직접 대응은 아님 — 확인 안 함).
- 대조: Main(1440) / Narrow(400 — 구현 촬영만 /tmp/claude-0/s/107299670177/scratchpad/shots/rack/impl-400.png, 판독 안 함 → 확인 못 함) / Drag 편집 모드는 열지 않음(편집은 쓰기성 — 확인 못 함) / States 의 위치 불일치·사라진 장비 등은 목 데이터로 재현 못 함.
- 데이터: 목 데모 원장(v3.75.0 데모 랙) — Seoul 본센터 3층 전산실 A 랙 5개.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main|보기 전환 '평면도 / 평면도 + 실장도 / 실장도' 줄 없음(⑥ 평면도는 다음 차수), 겹쳐 보기 4종(종류·상태·온도·전력) 중 종류·상태 2종만(온도·전력은 다음 차수), '가져오기' 버튼 없음|기능 누락(범위 밖으로 기록됨)|기록됨(README §11 '시안과 다른 점' · 다음 차수 후보)|/tmp/claude-0/s/107299670177/scratchpad/shots/rack/design-rack-elevation-Main-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/rack/impl-1440.png|
|2|Main|머리 줄에 시안에 없는 버튼: '새로 고침' · '판 기록' · '랙 종류' · '가림 집계' / 시안의 '내보내기' → '엑셀 내보내기'|더해진 요소|부분 기록됨(§12 판 기록) — '랙 종류'·'가림 집계' 는 README 에 없음(rack.md 에 있을 수 있음 — 확인 안 함)|〃|〃|
|3|Main|요약 타일: 시안 6개(랙·사용 U·배치·미배치·위치 불일치·못 읽음) → 구현 5개(랙·사용 U·배치된 장비·미배치 서버·서버 장애·경고; '못 읽음' 이 마지막 타일 안으로 합쳐짐, '위치 불일치' 는 2단계(iDRAC 위치 수집) 전이라 없음)|구성 다름|기록됨(README §11 '위치 불일치는 2단계 뒤')|〃|〃|
|4|Main|랙 정면도: 시안 랙 옆 PDU A·B 띠에 소비전력 색 구간(1kW 미만 … 3kW 이상)·편중 표시 → 구현은 PDU A·B 계통 개수 띠만, 범례 문구 '전력 측정값은 표시하지 않습니다'|기능 누락(범위 밖 기록됨)|기록됨(README §11 '세로 PDU 는 A·B 계통 개수만')|〃|〃|
|5|Main|우측 패널: 시안 선택 장비 상세(위치 불일치 경고 · iDRAC 정보 · 연결 단추 3) + 미배치 장비 목록(서버·스토리지·SAN·네트워크 혼합) → 구현은 장비를 누르기 전엔 안내 문구, 미배치는 '미배치 서버' 만(스토리지·SAN·네트워크 미배치 없음 — 서버 외 장비는 시리얼 기록만, 연결은 다음 차수)와 '변경 이력' 카드 추가|구성 다름|기록됨(README §11 서버 외 장비)|〃|〃|
|6|Main|랙 머리 정보: 시안 '전력 · 흡기 최고 · 세로 PDU · 한쪽이 꺼지면 남은 쪽 %' 3줄 → 구현 '전력 · 세로 PDU A·B' 요약 줄(흡기 온도·편중 줄 없음) — 온도·전력은 다음 차수|기능 누락(범위 밖)|기록됨(§11 겹쳐 보기 종류 2가지)|〃|〃|
|7|Narrow|400 구현 촬영만 — 판독 안 함|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/rack/design-rack-elevation-Narrow-400.png|/tmp/claude-0/s/107299670177/scratchpad/shots/rack/impl-400.png|
|8|Drag|편집 모드 미진입(쓰기성) — 시안은 '초안 → 저장' 흐름, 구현은 놓을 때마다 즉시 저장(README §11 기록됨)|확인 못 함|기록됨(§11)|/tmp/claude-0/s/107299670177/scratchpad/shots/rack/design-rack-elevation-Drag-1440.png|(없음)|
- 판정 메모: 1차 구현 범위 안에서는 시안대로(차이 전부 README §11 에 기록). README 상태 줄 정정 필요. 범위 밖 6장은 대조 안 함.

# ===== 2차 (전체 검증 보강) =====
## server-temp — 2차
- 시안 빈 렌더 원인 확정: shot-design(file://)에서는 `import('./temp-data.js')` 가 막혀 데이터가 비었음. shot-design-http.cjs 로 다시 찍으니 값이 채워짐(shots/st/design-server-temp-server-temp-1440.png, 400 도 재촬영).
- 대조(시안 채워진 상태 vs impl-1440.png): 구성·블록·범례 일치. 시안 상단은 앱 셸 2단 상단 메뉴(Overview … 설정)+하단 상태바, 구현은 좌측 사이드바 셸 → 구성 다름(기록: README §0 은 셸 변경을 요구했으나 이후 사이드바 셸로 대체된 것으로 추정, 기록 안 됨). 시안 하위 탭은 4개(서버별·ESXi 호스트별·클러스터별·법인별)인데 구현은 '센서 상세' 5번째 탭 추가(기록 안 됨). 법인 비교·이상 서버(스파크라인 포함)·히트맵·표 열(현재·흡기·배기·CPU·최고·24시간 추이) 서식 동일. 구현 목 데이터는 이상 서버 0대라 '이상 서버' 카드가 비어 있음(데이터 차이). 시안 표의 '출처' 열 있음, 구현 동일.
- 400: 구현 400 은 로드 전 화면(h=900)이라 판독 불가 → 확인 못 함.

## physical-server — 2차(확정)
- 코드 grep: PhysicalServers.jsx 276행 `groupBy`('site') 상태, 394~396행 '묶기' 버튼 줄(GROUP_TEXT), 448행 '정상 … 묶음'. → '묶기' 토글은 **있음**(1차 '없는 것으로 보임' 정정). 법인 하나(Frankfurt) 선택 화면(shots/ps/impl-corp-1440-after.png)에서 '묶기: 데이터센터 / 모델 / 구분' 3버튼이 시안과 같은 위치에 보임. 전체 법인 보기에서는 법인별 고정(코드 311행 `allCorps ? 'corp' : groupBy`)이라 토글이 숨겨질 뿐. 차이 없음.

## idrac-disk-badsector — 2차
- FleetCorp: 시안은 범위 select 로 법인을 고른 상태(제목 줄 'PL 바르샤바만 보는 중 · 전체로' 칩, '전체와 견주기' 막대 카드, 모델별, 서버별 표, 월별 추이). 구현(범위=Australia 선택, impl-scoped-1440-after.png)은 '… 만 보는 중 · 전체로' 칩, 요약 KPI, 아직 사용 중 표 등 구성은 있으나 '전체와 견주기'(법인 vs 전체 1,000개당 막대 비교) 카드와 '기록 없는 서버 N대도 보기' 버튼이 없음 → 구성 다름. 시안 요약 줄의 '이 법인 점검 / 못 읽은 서버 3대 / 엑셀' 버튼 3개도 구현 상단엔 '지금 점검' 1개뿐(법인 점검은 '국가·법인' 표의 '점검' 링크로 대체). 기록 안 됨(README §20 은 '범위(법인) 선택' 만 언급).
- Basis: 시안 '판단 근거' 사례 8장 카드(1~8번)+참고 자료 표(판단 규칙을 정할 때 참고한 자료, '시안에 추가·실장비 확인 전' 배지). 구현 '근거' 탭은 '기록 ID 가 뜻하는 것' 표(ID·포탈 분류·Dell 문서가 말하는 뜻·권장 조치·출처·확인) + '판정과 확인 수준' 문단. 8장 사례 카드는 없음(판단 근거는 서버 화면의 각 자리 '판단 근거' 펼침으로 이동 — README §20 '자리마다 판단 근거 펼침'으로 기록됨). 참고 자료 표는 형태가 다름(기록 안 됨).
- Narrow(400): 시안은 iDRAC 상세 모달 전체 화면 시트(탭 4개 상단, 슬롯별 발생 시점 미니 타임라인, 기록 카드 목록). 구현 400(impl-srv-400-top.png)은 분석 화면 모달(탭 없음), '어디까지 봤나' 출처 표가 가로로 잘려 가로 스크롤, 슬롯별 타임라인·수치 타일 없음(1차 #1·#2 누락과 동일), 기록은 표(카드 아님) → 구성 다름. 기록 안 됨.
- States: 시안 8상태(조회 전·조회 중·기록 없음·로그 짧음·일부만 읽음·인증 실패·엣지 무응답·대상 아님) — 목 데이터로 재현 안 됨(전 서버 성공 데모) → 확인 못 함. Refs: 구현 '근거' 탭과 같은 성격이라 Basis 와 함께 판정(Refs 시안 png 는 촬영만, 개별 판독 안 함 → 확인 못 함).

## focus-mon — 2차 (개요·비교·프로세스·대상 외 구현 화면 촬영: shots/fm/i2-*.png)
- Load(수집 부하): 시안은 서버별 표 + 선택 서버 펼침(CPU 구획별·보내는 양 구획별·줄이는 방법·어떻게 쟀나) + 노드 표 + '수집 방법별 분석' 두 카드 + 설명 두 카드, 우상단 '부하 측정(1분)' 버튼. 구현(i2-load.png)은 KPI 4칸·대상 서버 표·노드 표·'수집 방법별 분석'·'프로세스 표본 주기를 바꾸면'(+부하 손잡이)·안내 문장. 시안의 행 클릭 펼침(구획별 막대·'줄이는 방법' 카드)·'부하 측정(1분)' 버튼·'어떻게 재나/정직하게 밝힐 것' 박스 2개는 구현에 없음(펼침은 '이 줄을 누르면 묶음별 비용' 안내로 있다고 구현 상단 문구에 적혀 있음 — 클릭해 보지 않음 → 확인 못 함). README §19.x '⑬~⑯' 후속 구현 기록과 대조해야 하나 시간상 못 함. 시안과 구성은 같은 계열이고 칸 구성이 단순화됨. 기록 확인 못 함.
- Server(서버 상세 #/tools/focus-mon/server/<id>): 서버 카드 이름 클릭으로 상세가 열리지 않아(해시도 그대로) 구현 화면 재현 못 함 → 확인 못 함. 시안(design-focus-mon-Server-1440.png)은 CPU 구성 쌓은 면·메모리 구성 막대·네트워크(본딩›구성원)·디스크 트리 표(iostat 요약/전체 열)·상위 5 프로세스.
- Alerts·Apps·DiskAudit·ProcDetail·IostatCompare: 구현 촬영만(i2-alerts/apps/diskaudit/procdetail/iostatcmp.png) 하고 시안과 판독 대조하지 못함 → 확인 못 함. Metrics·Groups·History·DiskHourly·NetHourly·DiskIostat·AccessSetup·DiskAuditInstall·States·Narrow: 구현 화면 미촬영 → 확인 못 함(README §19~§22 에 후속 구현으로 기록된 화면들로 추정, 범위 판정 못 함).

## bm-folders — 2차 (화면에서 만든 쓰기: 목 설정 폴더 tmp/b 의 bm-folders.json 에 폴더 DB › Oracle RAC 와 서버 8대 등록)
- 방법: '서버 찾아 등록' 에서 검색어 'bm-seoul,bm-ap-northeast-db'(찾기 이름) · 넣을 폴더 'DB\Oracle RAC' → '8대 등록'. 폴더 트리·폴더 요약·체크 선택 바·표 재현됨(shots/bmf/impl-folder-sel-1440.png, impl-folder-400.png).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Main(폴더 선택)|폴더 요약 칸: 시안 '서버 12대 — 켜짐 12 · 부품 장애 1대 · CPU 31% · 메모리 54%(11대) · 전력' 칩 줄 + 법인›폴더 경로 머리 → 구현 5칸 카드(서버 8대 — 상태 켜짐 8·꺼짐 0 / CPU(용량 가중) 43% / 메모리 67% / 전력 3,770 W / 부품 장애 3대)로 구성은 일치(README §7 '용량 가중' 기록됨). 시안의 폴더 단계 '이름 바꾸기·폴더 옮기기·삭제' 버튼은 구현 '서버 찾아 등록 / + 하위 폴더 / 이름 바꾸기 / 옮기기… / 폴더 삭제' 로 있음|—|기록됨|$PWD/shots/bmf/design-bm-folders-Main-1440.png|$PWD/shots/bmf/impl-folder-sel-1440.png|
|2|Main(체크 선택 바)|선택 바('2대 선택 · 옮길 폴더 select · 옮기기 · 폴더에서 빼기')는 표 위에 있고 시안(400 Narrow 는 하단 고정 바 '2대 선택 · 다른 폴더로 · 폴더에서 빼기')과 위치만 다름(1440 은 표 머리 위)|서식·문구|기록 안 됨(사소)|〃|〃|
|3|Main(표)|표 열이 구현에서 많음(이름·폴더·모델/서비스 태그·하드웨어·받는 길·부품 장애/건강·사용률·…)이고 오른쪽이 가로 스크롤로 잘림(1440 에서 열이 넘침: 스크롤바 표시). 시안은 한 화면에 들어옴 → 가로 스크롤 발생. README §8 '400px 의 맵 요약 표는 아직 가로 스크롤' 은 기록됐으나 1440 목록 표의 가로 스크롤은 기록 안 됨|구성 다름(서식)|기록 안 됨|〃|〃|
|4|Narrow(400)|시안: 폴더 select 한 줄·상태 칩 3개·'서버 찾아 등록'·3버튼(이름 바꾸기·폴더 옮기기·삭제)·검색칸·서버 카드(체크·이름·태그·모델·CPU/메모리/전력)·하단 고정 선택 바. 구현(impl-folder-400.png): 상단 안내 문단과 버튼 줄이 길어 폴더 트리 카드가 먼저 나오고 폴더 요약·카드 목록은 아래로 밀림(스크롤 필요), 폴더 select 대신 트리, 하단 고정 바 없음(카드 위 줄에 '선택' 바 추정, 확인 못 함). 즉 시안의 '폴더 고르기 → 카드' 흐름이 구현은 '머리·안내·트리 → 폴더 요약 → 필터 칩 → 카드' 로 길어짐|구성 다름|README §9 '400px 카드(640px 이하에서 표 대신 카드)' 로 구현 기록됨, 시안과의 구성 차이는 기록 안 됨|$PWD/shots/bmf/design-bm-folders-Narrow-400.png|$PWD/shots/bmf/impl-folder-400.png|
- 정정: 1차 bm-folders #1(패싯 4묶음 누락)은 그대로 유효. Overview(전체) 화면은 폴더 8대 등록 후에도 1차 판정 유지.

## server-access — 2차
- 공통 계정 추가 폼까지만 재현(impl-accform.png): 시안 ⑥ Password '비밀번호 바꾸기' 창은 계정이 저장된 뒤에만 열리는데 현재 정책이 평문이라 '공통 비밀번호를 받지 않습니다(키·이름·허용 기능만 바뀔 수 있습니다)' 안내가 떠 계정 저장·비밀번호 창 모두 재현 못 함(쓰기 보류). 계층 상태 칸(정함·물려받음·따로 정함)은 계정 저장이 필요해 재현 못 함 → 확인 못 함.
- 폼 자체: 이름·법인·OS·계정명·기본 키·비밀번호·교체 예정일·쓸 수 있는 기능(7개 체크)·OTP — 시안 ⑥ 의 '보호 장치 12가지' 표·'막지 못하는 것' 은 이 폼에 없음(설정 화면 다른 위치인지 확인 못 함).

## server-cmd — 2차(재현됨)
- 목 모드에서 '가동 시간·부하' 프리셋을 3대에 실행됨(impl-run-1440-after.png): 결과 구역이 표로 나옴(서버·결과 칩('실행됨 · 끝 코드 0')·출력 첫 줄('(데모 서버 — 실제로 실행하지 않았습니다)')·줄 수·걸린 시간·펼치기) + '모두 펼치기·전체 복사' 버튼 + 상단 칩('실행됨 3 · 실행 못 함 0')·'8초 전 끝남 · … 지움'. 시안 ③ 과 구성 일치(시안의 '시한 1·로그인 거부 1' 같은 혼합 결과는 데모가 전부 성공이라 재현 못 함). 시안 '실행될 명령(Linux/Windows)' 코드 상자는 구현에 있음(Windows '시험' 칩). 차이: 시안의 결과 머리 '서비스 상태 · 값 chronyd … admin1 실행 · 6/6 끝남' 문구 서식이 구현은 '가동 시간 · 부하 · 2026. 12. 19. 오후 3:20:32 · anonymous 실행 · 3 / 3대 끝남' (서식·문구). 대상 표에 구현은 '법인' 칸이 '—', OS '미지정(Linux 로 붙음)'(데모 데이터).

## 못 한 것(2차 후반, 시간)
- rack-elevation Narrow 400 구현 판독, ssh-access SshKey·SshUse 구현 대조, bm-drawer 400 상세 대조 중 일부: bm-drawer 400 구현은 촬영·판독함(shots/bmd/impl-drawer-400.png): 시안 Narrow 는 전체 화면 시트 + 타일 2열·값 표 1열·부품 줄 두 줄, 구현은 폭 400 이 드로어(전체 화면 시트)로 열리고 타일 2열·단추 줄 줄바꿈 — 구성 일치. 시안에는 있는 '신호 구역·식별·배치·iDRAC 관리·하드웨어 요약·부품 목록' 순서가 구현 400 에서는 '건강 점수'가 타일 아래 먼저 나와 본문 순서·구역(건강 점수 설명 문단이 김)이 다름(1차 #1 과 동일 — 더해진 요소).
- host-drawer States: 구현 두 상태 재현(shots/hd/impl-state-*.png). 끊김(DISCONNECTED) 호스트는 목 데이터에서 '연결됨/정상'으로 표시되어 재현 못 함(hosts API 상 esxi-apnortheast-63 이 DISCONNECTED 이나 화면은 녹색 점·CPU 55% — 데모 합성값, 시안 B '끊김 · 무응답' 상태와 다름 → 차이로 기록: 끊김 호스트가 값을 '—' 로 두지 않고 값이 채워짐; 단 목 데이터 한계일 수 있음, 추정). 점검(MAINTENANCE) 호스트 esxi-useast-32 는 시안 A 와 같이 '점검' 배지·'점검(Maintenance) 모드' 신호가 뜸. 단 시안 A 의 CPU '0%'·VM '0대'(사용률 색 안 올림)과 달리 구현은 CPU 55%·메모리 97%·VM 11대 값이 표시됨(데모 값, 시안 A 는 점검 호스트가 값이 비는 예) → 애매.
- host-drawer 하단 구역(구성·보안·경합·클러스터·HBA·GPU·전력): 스크롤 맨 아래 스크린샷(impl-drawer-1440-bottom.png)에 '서버 소비전력(Dell iDRAC)' 카드(현재 0.58 kW·24시간 추이 차트)와 'iDRAC 서버 상세 정보' 카드(+BIOS/CMOS 설정 접힘) 가 보임 — 시안 Full 의 전력 구역과 대응, 추가로 'iDRAC 상세 정보' 구역(시안 없음)이 더해짐(더해진 요소). 중간 구역(구성·경합·클러스터·HBA·GPU)은 판독 안 함 → 확인 못 함.

# ===== 3차 =====
## server-access — 3차
- secrets-policy.json({"mode":"encrypted","level":2,"algorithm":"aes-256-gcm"})를 server/tmp/b 에 넣고 목 서버 재기동 → 평문 경고 사라지고 '키 점검 위험 0'(이전 위험 1), 공통 계정 폼이 비밀번호 입력을 받음(shots/sa/impl-acc2.png).
- 그러나 '저장' 은 본인 OTP 6자리 필요('OTP(6자리)를 넣으세요 — 바꾸는 동작마다 새 번호가 필요합니다') — 목 서버(AUTH_ENABLED=false)에는 OTP 가 없어 계정 저장 불가. GET /settings/ssh-access accounts=[] 확인. → Password 창·계층 상태 칸(정함/물려받음/로그인 거부/승인 대기)은 **재현 못 함(이유: OTP)**. 계정 저장 없이는 확인 불가 — 그룹 D 가 어떻게 OTP 를 넘겼는지는 확인하지 않음.

## focus-mon — 3차
- 서버 상세는 카드 이름의 링크(`a.fm-name`, FocusMonTool.jsx 299행)로 열림(해시 #/tools/focus-mon/server/<id>). 탭은 button 이 아니라 a/role=tab.
- README §14 범위 판정(§14 는 v2.976 개요·비교·프로세스·대상·서버 상세; 후속 §15 시간별(DiskHourly·NetHourly)·§16 프로세스 상세(ProcDetail)·§19 개선(Groups·Alerts·Load 등)·§20~22 디스크 점검·접속 준비는 각 절에서 구현 표기): Server(v2.976)·ProcDetail(§16 v2.981)·DiskHourly/NetHourly(§15, 사용자 선택 '구간 평균 단추만 — 1시간 단위 표는 만들지 않음' → 두 시안의 '1시간 단위 표' 부분은 **범위 밖**)·Alerts/Load/Groups/Apps(§19 ⑬~⑯ 구현)·DiskAudit(§20 v3.11)·DiskAuditInstall(§21 v3.17)·AccessSetup(§22 v3.18) 는 범위 안. 
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|1|Server|구성 일치(구간 띠·CPU 구성 면·코어별 띠·메모리 구성·네트워크 본딩›구성원 표·디스크 트리 표(요약 열/iostat 전체 열)·처리량/지연 차트·상위 5). 시안 머리의 '비교에 고정·개요로' 버튼은 구현에서 '겹쳐 보기 없음/어제/지난주·구간 끝 순간/5분 평균·개요로' 줄로 바뀜. 구현에 시안에 없는 구역 더해짐: 사건(이 구간 0건)+직접 적기, 파일시스템(df 시한 초과 경고), TCP·소켓, CPU 스케줄링, 메모리 압박. 시안 디스크 표의 '지연 위험/응답 없음' 행 배지·경고 줄은 목 데이터에 없어 확인 못 함|더해진 요소|부분 기록됨(§19 후속)|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Server-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/i3-server.png|
|2|Alerts|구성 일치(알림 규칙 표·최근 24시간 발생/해제·OOM 표·규칙 만들기·수집 부하 자동 조절·컨펌 항목). 차이: 구현 규칙 만들기 문턱이 80/85/90/95 버튼이 아닌 숫자 입력, '취소' 버튼 없음, 대상 '계속 수집 전체/그룹/서버 하나' 탭, 시안 규칙 6개·발생 2·판정 보류 1 은 목 데이터에 규칙 0개라 비어 있음(데이터). 시안 '컨펌 받을 것' 박스는 설계 메모라 구현 대상 아님. OOM 표 열: 시안 '서버·읽기·OOM·마지막·그 밖 오류' = 구현 동일(권한 없음 행은 목에 없음)|서식·문구|기록 안 됨(사소)|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Alerts-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/i3-alerts.png|
|3|DiskAudit|시안 KPI 4칸·'서버별 점검(전체/기록 있음/준비 안 됨)'·묶어 보기 단추 6개·표 열(서버·법인 담당 노드·준비 상태·마지막 점검·매체 오류·I/O 경로·재할당·못 읽은 것·점검 버튼)·'kr-db-01 점검 결과'(확정/참고/불명 근거·디스크 표·읽은 자료·근거 오류 기록 6줄)·대상 서버 준비 설명·실행 규칙. 구현은 표·묶어 보기·설치 디렉터리·자동 설치 표·'손으로 설치'·'실행 규칙'까지 있고(§21 설치 기능이 더해짐) 목 데이터는 전 서버 '확인한 적 없음/점검한 적 없음'이라 시안의 '점검 결과 상세·읽은 자료' 구역은 재현 못 함(서버 '점검' 버튼은 데모 값이라 눌러 보지 않음 — 쓰기성)|확인 못 함 + 더해진 요소|기록됨(§20·§21)|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-DiskAudit-1440.png|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/i3-audit.png|
|4|Apps·ProcDetail|구현 촬영함(i3-apps.png·i3-procdetail.png) — 판독하지 못함(시간)|확인 못 함|—|/tmp/claude-0/s/107299670177/scratchpad/shots/fm/design-focus-mon-Apps-1440.png , ProcDetail|i3-apps.png , i3-procdetail.png|
|5|Groups·Metrics·History·DiskHourly·NetHourly·DiskIostat·IostatCompare·DiskAuditInstall·AccessSetup·States·Narrow|구현 화면 미판독(IostatCompare 는 i2-iostatcmp.png 촬영만)|확인 못 함|—|—|—|
## 3) 시간 부족으로 하지 못함: ssh-access SshKey·SshUse, host-drawer 중간 구역, server-temp·rack-elevation 400.

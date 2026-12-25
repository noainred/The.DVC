# 그룹 C 결과 (목 서버 4913)
공통 메모: 도구 shot-app 이 fullPage 로 8000px+ 를 찍어 읽기 어려워 `tools/shot-clip.cjs`(shot-app 복사본, CLIP_Y/CLIP_H 환경변수로 잘라 찍음)를 추가로 썼다. 시안 Narrow 파일은 400/1440 어느 폭에서도 빈 어두운 화면으로 캡처된다(렌더 실패 추정) — 그 경우 400 대조는 '확인 못 함'.
앱 하단 고정 바(서버 Uptime·전체 호스트…)가 fullPage 캡처 중간에 겹쳐 찍힌다(캡처 아티팩트, 결함 아님).

## cvp-config-backup — 메뉴 #/tools/cvp/cfgbak (설정은 #/tools/cvp/settings) (CvpCfgBackup.jsx · CvpCfgSettings.jsx)
- 상태: README '구현(v3.60 — §11)'. 대조한 아트보드: Main · Feed · Search · Settings. 재현 못 함: States(8종 문구 — 조회 경로 없음 등 오류 상태, 목 데이터에 없음). Narrow(400): 시안 캡처 성공(tools/shot-design-http.cjs 로 재촬영 — dc-import 가 file:// 에서 안 읽혀 처음엔 빈 화면), 앱 400 은 오버플로 0 이며 상단 타일·표 2열 배치까지만 육안 확인(시안과 같은 흐름: 타일 → 장비 표 → 상세 → 안내 박스, 앱은 안내 박스 누락).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 화면 맨 아래 '이 화면이 하는 일과 하지 않는 일' 3줄 박스가 구현에 없음(CvpCfgBackup.jsx 에 해당 문구 0건) | 구성 다름(안내 띠 누락) | 기록 안 됨 | shots/cvp-config-backup/design-cvp-config-backup-Main-1440.png | shots/cvp-config-backup/app-Main-1440.png |
| 2 | Main | 표 열이 시안 5칸(장비·법인·마지막 백업·마지막 변경·기준 대비) → 구현 4칸(장비·법인 한 칸 합침) | 서식 | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 오른쪽 상세 머리에 시안은 '모델 · EOS 버전'(7050X3 · EOS 4.30.5M) 표시, 구현은 호스트명만 | 서식(애매 — 목 데이터에 모델이 없어서일 수도) | 기록 안 됨 | 〃 | 〃 |
| 4 | Main | 요약 줄 문구: 시안 '+4 −2 줄 · 바뀐 곳 3군데 · 비밀 줄 1개' 구현 '+1 −0 줄 · 비밀 줄 1개 값이 바뀜' (바뀐 곳 군데 수 없음) | 서식·문구(애매) | 기록 안 됨 | 〃 | 〃 |
| 5 | Main | 표 바닥 안내 문구 '시안에는 173대 중 8대만…'(시안 설명) 은 구현에서 빠짐 — 정상 | - | - | | |
| 6 | Feed | 법인 선택 드롭다운(구획 칩 옆)이 구현 화면에 안 보임 | 기능 누락(애매 — 폭/잘림 가능) | 기록 안 됨 | shots/cvp-config-backup/design-cvp-config-backup-Feed-1440.png | shots/cvp-config-backup/app-Feed-1440-after.png |
| 7 | Feed | 같은 변경 묶음의 장비 칩: 시안 3개 + '외 9대' 로 접음, 구현은 23대 전부 펼침. diff 머리글도 시안은 구획 한 줄(@ ntp) 아래 줄들, 구현은 줄마다 @ 머리 반복 | 서식 | 기록 안 됨 | 〃 | 〃 |
| 8 | Search | 대체로 시안대로(입력·예시 4종·타일 4·줄 모양별·있는/없는/알 수 없음·CSV). 판 열이 1440 에서 '찾은 줄' 이 길어 오른쪽으로 밀려 안 보임 | 서식(애매) | 기록 안 됨 | shots/cvp-config-backup/design-cvp-config-backup-Search-1440.png | shots/cvp-config-backup/app-Search-1440-after.png |
| 9 | Settings | 시안 ① '어디서 가리고 어디에 두나' 4단계 흐름도(CVP→법인 엣지→중앙→화면)가 구현에 없음 | 구성 다름(설명 구획 누락) | 기록 안 됨 | shots/cvp-config-backup/design-cvp-config-backup-Settings-1440.png | shots/cvp-config-backup/app-Settings2-1440.png |
| 10 | Settings | 시안 '가림 규칙' 9줄 표(어떤 줄/가린 뒤 모습/남는 것) → 구현은 문장 하나('가림 낱말' 나열) | 구성 다름(표 → 문장) | 기록 안 됨 | 〃 | 〃 |
| 11 | Settings | 시안 우측 '보관' 패널(저장하는 것·저장하지 않는 것·기준 판·쓰는 양·포탈 백업 묶음) 구현에 없음(보관 기간·판 수 입력만 있음) | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 12 | Settings | 수집 표: 시안 CVP·법인·받는 곳·읽은 경로·마지막 결과(61/62 배지) → 구현 CVP·법인·읽은 경로·마지막 시도·마지막 성공(받는 곳·성공/전체 배지 없음) | 서식·칸 구성 | 기록 안 됨 | 〃 | 〃 |
| 13 | Settings | 가림 미리보기: 시안은 입력|결과 2칸 나란히 + 가려진 줄 보라 하이라이트, 구현은 입력 칸 + '미리보기' 버튼(결과 칸은 클릭 전이라 확인 못 함) | 확인 못 함(결과 칸 미확인) | 기록 안 됨 | 〃 | 〃 |
| 14 | Settings | 시안 '변경 알림' 선택(끔/화면만) → 구현 '하루 한 번 변경 요약 메일' 체크 + 시각 | 구성 다름 | **기록됨** README §11 '변경 알림 하루 한 번 메일 요약(§8-2 대안)' | 〃 | 〃 |
| 15 | 전반 | 지문 키: 시안 엣지 보유 → 구현 중앙이 내려줌 | - | **기록됨** README §11 '지문 키는 중앙이 만들어 엣지에 내려보낸다' | | |
- 판정 메모: 차이 있음 — Settings 의 설명 구획 3종(흐름도·가림 규칙 표·보관 패널)과 Main 의 안내 박스 누락이 기록 밖. (README §11 '시안과 달라진 것' 은 지문 키·데모 규칙·판 전체 모달·STable 만 적음.)

## cvp-network-features — 메뉴 #/tools/cvp/<linkq|portmap|optics|topology|locate|compare|compliance|redundancy> (CvpLinkQuality · CvpPortPlan · CvpOpticsTrend/CvpOptics · CvpTopology · CvpLocate · CvpCompare · CvpCompliance · CvpRedundancy)
- 상태: README '2차 구현(v3.38.0 — §9)' + §10(v3.41: ③ 버전 준수 · ⑧ 이중화) + §11(⑪⑭ 시안 없이 구현). 대조한 아트보드: Main(탭 묶음) · LinkQuality · PortReclaim · ChangeCompare · OpticsTrend · Topology · MacLocator · Compliance · Mlag. 범위 밖: ConfigBackup(README 상단 '옛 판 — cvp-config-backup 이 대체'), MacNarrow(400 — 시안은 재촬영해 두었으나 앱 위치 찾기 400 대조는 하지 않음 → 확인 못 함), States(오류·빈 상태 문구 — 목 데이터로 재현 못 함).
- 400 폭: 이 폴더 앱 화면은 1440 만 대조(시간상). 400 오버플로는 확인 안 함 → '확인 못 함'.
- 데이터 넣은 방법: 없음(목 기본 데이터). 작업 전후 비교는 앱에서 스냅샷 #1 을 한 번 저장(tmp/c 안 DB). 위치 찾기는 'esxi-useast-01' 로 검색.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 탭 묶음 4개(현황/포트·링크/연결/변경·준수/설정)는 시안대로. 묶음 이름 '변경 · 준수' 유지(README §9 는 '변경' 으로 쓴다고 했으나 §10 에서 준수 추가) | - | 기록됨 | shots/cvp-network-features/design-cvp-network-features-Main-1440.png | shots/cvp-network-features/app-linkq-1440.png |
| 2 | LinkQuality | 요약 타일: 시안 4(오류가 늘고 있는 링크·교체 후보·플랩 포트·판정 못 함) → 구현 5(교체 후보·플랩·상태 확인·관찰·판정 못 함) | 구성 다름 | 기록 안 됨 | shots/cvp-network-features/design-cvp-network-features-LinkQuality-1440.png | shots/cvp-network-features/app-linkq-1440.png |
| 3 | LinkQuality | 시안의 '순서' 토글(오류 많은 순 / 플랩 많은 순)·법인 선택 → 구현은 '모든 CVP' 선택 + 판정 칩(전체/교체 후보/플랩/상태 확인/관찰) 만 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 4 | LinkQuality | 표 열: 시안 '14일 추이' 스파크라인·'연결 장비'·플랩 횟수 열 → 구현엔 추이 그림·연결 장비 없고 속도·드롭·링크 내려감·근거·설명 열 | 구성 다름(추이 그림 누락) | 기록 안 됨 | 〃 | 〃 |
| 5 | LinkQuality | 우측 상세 패널(일별 오류 막대·연결 장비·바로 가기) 구현 첫 화면에 없음(행 클릭 후는 확인 안 함) | 기능 누락(애매) | 기록 안 됨 | 〃 | 〃 |
| 6 | LinkQuality | 하단 '판정 규칙' 박스 → 구현은 상단 설명 문단으로 대체(판정 용어 3종 색 설명 없음) | 서식·구성 | 기록 안 됨 | 〃 | 〃 |
| 7 | PortReclaim | 시안은 '회수 · 예측' 한 화면(회수 후보 표 + 예비 포트 고갈 예측 + 업링크 포화 예측 + 노트 3줄) → 구현은 서브탭 '회수 후보'·'고갈 · 포화 예측'(업링크는 그 안 토글)으로 분리 | 구성 다름 | 기록 안 됨(§9 표는 장소만 적음) | shots/cvp-network-features/design-cvp-network-features-PortReclaim-1440.png | shots/cvp-network-features/app-reclaim-1440-after.png , shots/cvp-network-features/app-forecast-1440-after.png |
| 8 | PortReclaim | 회수 후보 표: 시안 열 법인·스위치·포트·설명·마지막 링크·미사용·GBIC·권고 / 요약 타일 4(회수 후보·회수 가능 GBIC·설명 정리 필요·기록 없음) + CSV → 구현은 GBIC·권고 열·CSV·GBIC/설명 타일 없고, 30/90/180일 타일 중복(90 과 180 이 똑같이 438) | 기능 누락(권고·GBIC) + 더해진 요소 | 기록 안 됨 | 〃 | shots/cvp-network-features/app-reclaim-1440-after.png |
| 9 | PortReclaim | 업링크 포화: 시안 '95백분위' → 구현 '일 최대 사용률' | 서식·문구 | **기록됨** README §9 '업링크 포화는 시안의 95 백분위가 아니라 일 최대 사용률' | 〃 | shots/cvp-network-features/app-forecast-1440-after.png |
| 10 | ChangeCompare | 시안: 좌 스냅샷 목록(전/후 지정) + 우 비교 결과(칩 8종 + 표 종류·대상·전·후·읽는 법) + '무엇을 비교하나' 박스 → 구현: 세로 카드 3개(저장 카드·스냅샷 표·'비교' 선택줄)로 구성 다름. 비교 결과 화면은 같은 데이터라 차이가 없어 확인 못 함 | 구성 다름 + 결과 화면 확인 못 함 | 기록 안 됨 | shots/cvp-network-features/design-cvp-network-features-ChangeCompare-1440.png | shots/cvp-network-features/app-compare-1440-after.png |
| 11 | OpticsTrend | 시안 서브탭 2(지금 상태 / 추세 · 재고) 한 화면에 열화 순위+상세 차트+GBIC 재고 표(사용 중·꽂혀 있으나 미사용·합계·열화 중·분포 막대) → 구현 서브탭 3(현재/추세/재고)으로 분리, 재고는 타일 5 + 종류별 표(분포 막대·법인 선택·열화 중 열 안 보임) | 구성 다름 | 기록 안 됨 | shots/cvp-network-features/design-cvp-network-features-OpticsTrend-1440.png | shots/cvp-network-features/app-optrend-1440-after.png , shots/cvp-network-features/app-opinv-1440-after.png |
| 12 | OpticsTrend | 추세 표: 시안 종류·30일 변화·90일 추이(임계 도달 예상 배지 '장애 임계까지 약 N주') → 구현 일 최저 Rx 스파크라인이 매우 들쭉날쭉(목 데이터) + 종류 열 없음, 우측 예측 차트 패널 없음 | 구성 다름 | 기록 안 됨 | 〃 | 〃 |
| 13 | Topology | 시안: 한 화면에 지도+장비 클릭 상세 패널+'양끝 불일치' 표+노트; 선 색(상태/사용률)·문제 링크만 토글, 링크 위 라벨(MTU 불일치 등), 연결 장비는 리프 아래 별도 점선 상자(ESXi 12 · 스토리지…) → 구현: 서브탭 3(지도/링크 표/양끝 불일치)로 분리, 선 색 토글·링크 라벨 없음, 서버 개수는 리프 노드 안에 'ESXi 16 · 기타 0' | 구성 다름 | 일부 기록됨(§9 '서버·스토리지는 ESXi·기타 두 가지'), 분리·선 색 토글·라벨은 기록 안 됨 | shots/cvp-network-features/design-cvp-network-features-Topology-1440.png | shots/cvp-network-features/app-topology-1440.png |
| 14 | MacLocator | 시안: 'VM→ESXi 호스트→스위치 포트→VLAN' 4단 흐름 카드, 찾음 배지, 포털 인벤토리 패널, 이동 이력(최근 30일) 패널, 노트 4줄 → 구현: 대상 표 + '붙어 있는 곳' 표만(흐름 카드·인벤토리 패널·이동 이력·VLAN 값 없음) | 구성 다름 + 기능 누락(이동 이력) | 기록 안 됨 | shots/cvp-network-features/design-cvp-network-features-MacLocator-1440.png | shots/cvp-network-features/app-locate-1440-after.png |
| 15 | Compliance | 시안 기본 보기 = 권고(SA·BUG) 단위 표(종류·심각도·노출 장비·영향 버전·고친 버전) + 단종·EOS 버전별 3서브탭 + 목록 날짜 경고 띠 + CSV → 구현은 장비별/버전별 2보기(장비 한 줄씩 EOS·수명주기·버그·CVE·설정 준수), 권고 단위 표·고친 버전·CSV 없음. 타일도 다름(5개) | 구성 다름(권고 단위 → 장비 단위) | 기록 안 됨(README §10 은 '이미 읽던 준수 코드·버그/CVE·수명주기'만 언급) | shots/cvp-network-features/design-cvp-network-features-Compliance-1440.png | shots/cvp-network-features/app-compliance-1440.png |
| 16 | Mlag | 시안: MLAG 쌍 카드(주/부·피어 링크 그림·MLAG 상태·정합성) + 포트 채널 표(이쪽/쪽 멤버·판정·읽는 법) → 구현: 장비 단위 한 표(MLAG 상태·세부·문제 채널·채널 멤버 칩) | 구성 다름 | **기록됨(일부)** README §10 '정합성 안 넣음 · MLAG 쌍(피어 장비) 묶기도 없다' | shots/cvp-network-features/design-cvp-network-features-Mlag-1440.png | shots/cvp-network-features/app-redundancy-1440.png |
- 판정 메모: 차이 있음 — 거의 모든 화면이 '한 화면 구성'(시안) → '서브탭·표 단위 분리'(구현)로 바뀌었고 대부분 기록 밖. 특히 LinkQuality 추이 그림·상세 패널, PortReclaim 권고·GBIC 열, MacLocator 흐름 카드·이동 이력, Compliance 권고 단위 표는 칸/요소 누락.

## cvp-port-map — 메뉴 #/tools/cvp/portmap (CvpPortMap.jsx · cvpPortMapText.js)
- 상태: README '구현됨 v3.37.0'(§9 시안과 다른 점 기록). 대조한 아트보드: Main · Capacity · Models(7504N 슬롯 형태만 앱에서 확인) · Evidence/Narrow/States 는 요약만. 재현 못 함: States. Evidence(색 기준 '연결 근거' 모드)는 시안 캡처 성공했으나 앱 대조는 안 함 → 확인 못 함. Narrow 400 앱은 오버플로 확인만.
- 데이터 넣은 방법: 없음(목 기본). 앱 첫 장비는 7504N, Main 대조는 ash-leaf-05(7050SX3) 선택 + Ethernet17 클릭.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 대체로 시안대로(포트 사용·예비 막대·타일 4·속도별 막대·전면 배치도 4블록·범례·포트 상세·표). 표 열: 시안 포트·분류·연결 장비·근거·설명·LLDP 이웃·트랜시버·수신/송신·마지막 링크 → 구현 포트·분류·연결 장비·근거·설명·LLDP 이웃 만(트랜시버·수신/송신·마지막 링크는 우측 포트 상세로만) | 서식(칸 줄임) | 기록 안 됨 | shots/cvp-port-map/design-cvp-port-map-Main-1440.png | shots/cvp-port-map/app-Main-1440-after.png |
| 2 | Main | 하단 '이 화면이 말하는 것 · 말하지 않는 것' 5줄 박스가 구현에 없음(JSX·화면 텍스트에 문구 0건) | 구성 다름(안내 박스 누락) | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 시안 우측(후면) 표시등 PS1·PS2 상태색 → 구현 이름만 | 서식 | **기록됨** README §9 '표시등은 상태를 그리지 않고 이름만 적는다' | 〃 | 〃 |
| 4 | Main | 상세 패널의 '포탈 인벤토리' 줄 구현엔 없음 | 서식 | **기록됨** README §9 '포탈 인벤토리는 CVP 스위치 이름만 대조' (줄 자체 유무는 애매) | 〃 | 〃 |
| 5 | Main | 헤더 아래 '전 스위치 여유 / 스위치 1대' 토글 + 구현에는 '회수 후보' · '고갈 · 포화 예측' 서브탭이 더해짐 | 더해진 요소 | **기록됨** v3.38.0 §9 | 〃 | 〃 |
| 6 | Capacity | 구현: 법인 칩(법인별 건수)·6타일·분포 막대·정렬 헤더 시안대로. 예비 옆 '(GBIC 꽂힘 + 빈 케이지)' 괄호 분해 없음, '근거 확인할 것' 열 없음, '100G 예비' → '40G 이상 예비' | 서식 | **기록됨** README §9 '근거 확인할 것 열은 뺐다 · 100G 예비는 40G 이상 예비' (괄호 분해는 기록 안 됨) | shots/cvp-port-map/design-cvp-port-map-Capacity-1440.png | shots/cvp-port-map/app-Cap-1440-after.png |
| 7 | Capacity | 시안 하단 설명 3줄 박스(예비 옆 괄호·확인 불가·법인 기준) 없음 | 구성(안내 박스 누락) | 기록 안 됨 | 〃 | 〃 |
| 8 | Models | 7504N 슬롯(슬롯 3·4 각 1–16 · 17–24 QSFP + 슈퍼바이저 2칸) 형태는 시안 의도대로 그려짐(시안 Models 캡처 세부는 미대조) | - | - | shots/cvp-port-map/design-cvp-port-map-Models-1440.png | shots/cvp-port-map/app-Main-1440.png |
- 판정 메모: 차이 있음(경미) — 설명 박스 2곳 누락, 표 열 3개 줄임이 기록 밖. 나머지는 기록된 차이.

## ip-scan-hostname — 메뉴 #/ipam (상단 IP관리 탭 › IP 주소 / 스캔 › 스캔 대역·설정) (IpamCore.jsx · IpamHostName.jsx · IpScanSettings.jsx · IpamScanStatus.jsx)
- 상태: README '구현됨 v2.991.0'(§8 '시안과 달리 한 것' 7항 기록). 이후 ipam-redesign(v3.4~3.7)이 IPAM 탭 구조를 5탭(현황·대역·IP 주소·스캔·설정)으로 바꿨다 — Main 보드의 옛 탭 줄(대장 목록·서브넷 대장·…)과 목록 열 구성은 그 재설계의 영향이라 '재설계로 대체(애매)'로 적는다.
- 대조한 아트보드: Main(대장 목록) · Detail(IP 상세 창) · Settings(스캔 설정·에이전트 표). 범위 밖: Current(⓪ 구현 전 캡처). 재현 못 함: States(9종 — 일부 상태), Narrow(400 — 앱 400 대조 안 함 → 확인 못 함).
- 데이터: 목 서버가 이미 스캔 결과 1,427건(tmp/c/ipam-scan-results.json, 목이 만든 것)을 가졌고 넣은 것 없음. 대조에는 IP 주소 탭 + 필터 '스캔만(수동 확인)' 사용.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 호스트명 열(이름 + 출처 배지 역DNS·NetBIOS·mDNS·수동)·'호스트명 없음(스캔 IP)' 칩·요약 줄(스캔 IP 호스트명 58/63 · 역DNS 58 · 없음 5) 구현됨. 열 구성은 시안(IP·호스트명·분류·센터·서버종류·확인 방식·관리상태·소유 자원) → 구현(IP·호스트명·용도·제조사·MAC·분류·센터) | 구성 다름(애매 — ipam-redesign 영향) | 재설계 쪽 기록 여부는 ipam-redesign 항 참고 | shots/ip-scan-hostname/design-ip-scan-hostname-Main-1440.png | shots/ip-scan-hostname/app-ledger-1440-after.png |
| 2 | Main | 시안 하단 4줄 설명(호스트명 열·표시 순서·못 찾은 IP·소유 자원/ESXi 호스트 칸) 문구가 화면 하단에 없음(캡처 하단 확인 못 함 — 애매) | 서식(애매) | 기록 안 됨 | 〃 | 〃 |
| 3 | Detail | 호스트명 묶음(표시 이름·배지·방식별 결과 표·확인 시각·'이름 직접 지정')은 시안대로 + MAC·제조사 블록(시안에 없음, 이후 추가) / 상단 배지(스캔 확인·사용 중·사설)·열린 포트 칩·사용 이력 표('이름 변경' 줄)·하단 'IP 관리상태 편집/닫기' 는 모달 스크롤 안에 있어 확인 못 함 | 확인 못 함(일부) | 일부 기록됨(§8.1 '이력의 이름 변경 줄' 확인 기록) | shots/ip-scan-hostname/design-ip-scan-hostname-Detail-1440.png | shots/ip-scan-hostname/app-detail-1440-after.png |
| 4 | Settings | 에이전트 표에 '이름 확인' 열 + 방식 보고 현황 타일·MAC 열(시안에 없음)은 구현됨. 설정 편집 폼의 '호스트명 확인(역DNS·mDNS·NetBIOS 체크)' 묶음은 폼을 끝까지 못 봄 → 확인 못 함 | 확인 못 함 | - | shots/ip-scan-hostname/design-ip-scan-hostname-Settings-1440.png | shots/ip-scan-hostname/app-scan2-1440-after.png |
| 5 | Settings | 시안 '스캔 한 번의 순서 4단계' 그림 구현 없음 | 구성 다름(안내 그림 누락) | **기록됨** README §8-5 '4단계 그림은 화면에 넣지 않았다' | 〃 | 〃 |
- 판정 메모: 시안대로(기록된 차이 제외) — 단 Detail 스크롤 내부·설정 폼 일부·Narrow 는 확인 못 함.

## ipam-alerts-mac-dns — 메뉴 #/ipam (스캔 › IP 변화 · IP 주소 목록/상세) · #/settings/alerts (IpamChanges.jsx · Alerts2.jsx · IpamHostName.jsx)
- 상태: README '컨펌됨 — 가(MAC·제조사) v2.999.0 · 나(변화 기록·알림·충돌) v3.1.0 · 다(DNS 정합성) v3.2.0'. README 에 '시안과 달라진 점' 절은 **없음**(§7 구현 메모와 상태 줄뿐) → 모든 차이는 '기록 안 됨'.
- 대조한 아트보드: Main(IP 변화 페이지) · AlertRules(설정›알림 카드) · Mac/Dns 는 IP 주소 목록 열·IP 상세 창만 부분 대조. 범위 밖(설명·참고용): Current(⓪ 캡처) · Flow(데이터 흐름 도식) · Conflict(추천 카드 판정 순서). 재현 못 함: AlertStates(8종 상태) · MacStates(9종) · Narrow(400 앱 대조 안 함 → 확인 못 함).
- 데이터: 목 서버 기본(IP 변화 25건 등).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | IP 변화 페이지는 시안대로(종류 칩·표·알림 열). 시안은 별도 서브메뉴 페이지, 구현은 '스캔' 탭 안 서브탭. 칩에 '충돌 의심 해소'·'기준선'이 더해짐(시안 칩: 충돌 의심·MAC 변경·새 미등록·예약폐기·호스트명 변경·DNS 불일치) | 더해진 요소 | 기록 안 됨 | shots/ipam-alerts-mac-dns/design-ipam-alerts-mac-dns-Main-1440.png | shots/ipam-alerts-mac-dns/app-chg-1440-after.png |
| 2 | Main | 검색 칸: 시안 'IP · 이름 · MAC 검색' + '에이전트 전체' 필터 → 구현 'IP 로 찾기(정확히)' + '최근 500건' 선택(에이전트 필터·이름/MAC 검색 없음) | 기능 누락(경미) | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 시안 표 아래 '채널로 나가는 알림 — 스캔 한 번·종류 하나에 한 건' 예시 카드 3장 → 구현 화면에 없음(시안 설명용 예시일 수 있음 — 애매) | 애매 | 기록 안 됨 | 〃 | 〃 |
| 4 | AlertRules | 규칙: 시안 6(충돌 의심·MAC 변경·새 미등록·예약폐기·호스트명 변경·DNS 불일치(기록만)) → 구현 8(+중복 IP 새로 생김·대역 가득 참·스캔 보고 끊김, 'DNS 불일치' 줄은 없음). '연속 스캔 수'·점유율·배수 입력칸 더해짐 | 구성 다름(규칙 3개 추가는 기록됨, 'DNS 불일치 기록만' 줄 없음은 기록 안 됨) | 규칙 3개 추가는 **기록됨** ipam-redesign README §5-0 '바로 알림 3가지(충돌·중복 새로 생김·대역 가득 참·스캔 보고 끊김) 포함 — 사용자 결정' / DNS 불일치 줄은 기록 안 됨 | shots/ipam-alerts-mac-dns/design-ipam-alerts-mac-dns-AlertRules-1440.png | shots/ipam-alerts-mac-dns/app-alert-1440.png |
| 5 | AlertRules | '알리지 않을 에이전트': 시안 칩 + '에이전트 고르기' 버튼 → 구현 쉼표 구분 텍스트 입력 | 서식 | 기록 안 됨 | 〃 | 〃 |
| 6 | AlertRules | 시안 하단 '사건과 상태 / 채널 / 기본값' 3줄 설명 → 구현은 한 문단으로 줄임 | 서식(경미) | 기록 안 됨 | 〃 | 〃 |
| 7 | Mac / Dns | IP 목록에 제조사·MAC 열, IP 상세에 MAC·제조사·ARP 배지·정방향(일치) 줄 구현됨(시안 의도와 같음). 세부 배지(가상 NIC·임의 지정 등)는 확인 못 함 | 확인 못 함(일부) | - | shots/ipam-alerts-mac-dns/design-ipam-alerts-mac-dns-Mac-1440.png | shots/ipam-alerts-mac-dns/app-detail-1440-after.png (ip-scan-hostname 폴더 shots) |
- 판정 메모: 시안대로(경미한 서식 차이) — 규칙 목록 구성(DNS 불일치 줄 없음·규칙 3개 추가)은 기록 밖 차이로 메인 판정 필요. 상태 9종·8종은 확인 못 함.

## ipam-redesign — 메뉴 #/ipam (IpamHome · IpamSubnets · IpamCore · IpamHostNames · 스캔 일정 · IpamExportModal …)
- 상태: README '구현 — 묶음 가 v3.4.0 · 나 v3.5.0 · 다 v3.6.0 · 라 v3.7.0'. README 에 '시안과 달라진 점' 절 없음 — 기록은 docs/rules/ipam.md 의 각 버전 항목('정직 기록 · 하지 않은 것/남긴 것')과 README §5-0 확정 표.
- 대조한 아트보드: Main(현황) · Subnets(대역) · Addresses(IP 주소) · HostNames · ScanSchedule · Export. 대조 못 함(시간상 — '확인 못 함'): Ledger · Server · ServerOs · Scan · ScanAdd · Settings · AlertMail · AlertSettings · ExportSheet · Narrow(400).
- 데이터: 목 기본.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 머리줄: 시안 법인 선택 + 큰 통합 검색창 + '빈 IP 찾기' + '+ IP 등록·예약' → 구현 머리는 범위 선택뿐(검색·빈 IP 찾기·등록 버튼 없음, 다른 탭에 있을 수 있음) | 기능 누락(애매) | 기록 안 됨 | shots/ipam-redesign/design-ipam-redesign-Main-1440.png | shots/ipam-redesign/app-home-1440.png |
| 2 | Main | 시안 '조치 필요'(23건 표: 충돌·중복·예약 만료…) 패널 구현 없음 — 대신 'vCenter별' 표. 시안 '법인별' 표 → 'vCenter별'. '지금 확인할 것' 6번째 칸: 시안 '스캔 보고 늦음' → 구현 '복수IP' | 구성 다름·기능 누락(조치 필요 목록) | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 현황 안에 서브탭 '현황 / 추천 기능 30선' 이 더해짐(시안은 점검 항목 칩으로 흡수) | 더해진 요소 | 기록 안 됨(시안 §흡수 표에는 '추천 기능 30선 → 점검 항목') | 〃 | 〃 |
| 4 | Main | 사용률 계산: 시안 예약·DHCP 포함 26% → 구현 39.6%(대장 주소만, 예약 0·DHCP 0) | 서식·값 정의 | **기록됨** ipam.md v3.4.0 '현황의 사용률은 대장에 있는 주소만 — 예약·DHCP 는 묶음 나에서' (v3.5.0 에서 집계 추가했으나 현황 화면에 예약·DHCP 0 표시 — 애매) | 〃 | 〃 |
| 5 | Subnets | 시안: 좌 대역 목록(용도명·칩 필터 전체/80%이상/용도 없음/정책 있음·정렬) + 우 대역 머리(용도 입력·KPI 5·'대역 정책/엑셀') + 주소 맵/대장(표)/시간대별 전환 + 선택 주소 상세 패널 + '빈 주소 N개 / 예약하기' 줄 + 대장 미리보기. → 구현: 서브탭 3(서브넷 대장/대역 정책/네트워크 맵), 목록은 서브넷+막대만(용도·칩 필터 없음), 머리 KPI 없음, 주소 맵과 표를 토글 없이 연달아, 선택 주소 패널·빈 주소 예약 줄 없음, 맵 색 단색(시안은 VM/물리/스캔/예약/DHCP/문제 색) | 구성 다름·기능 누락 | 기록 안 됨 | shots/ipam-redesign/design-ipam-redesign-Subnets-1440.png | shots/ipam-redesign/app-sub-1440-after.png |
| 6 | Addresses | 시안: 필터 한 줄(상태·문제·출처·공인사설·관리 상태·이름DNS MAC 드롭다운 + 필터 지우기) + 6열 표 + **오른쪽 상세 패널 하나**(문제 설명·소유 자원·관리 폼·사용 이력). 구현: 필터(출처 select·분류 select), 표 7열(IP·호스트명·용도·제조사·MAC·분류·센터), 상세는 **가운데 모달** (관리 정보 카드·서버 보기·원격 접속) | 구성 다름(패널 → 모달, 필터 드롭다운 수) | 부분 기록됨(ipam.md v3.5.0 '상세 창 하나' — 모달인지 패널인지 서술 없음, 애매) | shots/ipam-redesign/design-ipam-redesign-Addresses-1440.png | shots/ipam-redesign/app-ledger-1440-after.png (ip-scan-hostname 폴더) |
| 7 | HostNames | 구현 타일 5(대조 장비·모두 같음·서로 다름·비교 불가·가장 어긋나는 곳)·표(장비·종류·iDRAC·vCenter·OS·DNS·판정)·종류 칩은 시안대로. 시안의 우측 선택 장비 상세 패널(출처별 이름·확인 시각·서버 보기/대장에서 보기/확인함으로 표시)·'비교 규칙' 패널(기준으로 삼을 곳 · 정기 보고에 넣기)·'서로 다름/비교할 수 없음' 필터 칩·'어디가 가장 많이 어긋나나' 분해 3줄은 구현에 없음 | 기능 누락 | 기록 안 됨(README §5-0 '호스트명 대조 — 기준 없음·첫 마디만 견줌·정기 보고에 넣는다' 확정이지만 화면에 기준 선택·보고 체크 없음) | shots/ipam-redesign/design-ipam-redesign-HostNames-1440.png | shots/ipam-redesign/app-hn-1440-after.png |
| 8 | ScanSchedule | 시안: 상단 요약 5칸(켜짐 28/29 · 스캔 중 · 놓침 · 꺼짐 · 다음 스캔) + 오늘 시간표(시간 칸·범례 끝남/스캔 중/예정/놓침/쉬는 시간) + 우측 편집 패널(주기 켜기·기본 일정 따르기·주기·속도·동시 IP·쉬는 시간·저장/지금 한 번 스캔) + '기본 일정' 패널 → 구현: 표 한 개(상태·주기·쉬는 시간·0–24시 막대·마지막 완료·다음 예정), 요약·편집 패널·기본 일정 없음 | 구성 다름·기능 누락 | **일부 기록됨** ipam.md v3.7.0 '하지 않은 것: 에이전트 공통 기본 일정 · 시작 분 흩기 · 시간표의 쉬는 시간 음영' (요약 5칸·우측 편집 패널은 기록 안 됨 — 편집은 스캔 대역·설정에 있을 수 있음) | shots/ipam-redesign/design-ipam-redesign-ScanSchedule-1440.png | shots/ipam-redesign/app-sched-1440-after.png |
| 9 | Export | 시안: 범위 4(이 대역·이 법인·전체 법인·지금 목록) 카드 · 시트 구성 7 체크 · IP 대장에 넣을 열 13/전체 칩 선택 · 행과 서식 4옵션 · 파일 이름/들어가는 것/빠지는 것 요약. 구현: 범위는 화면 위 선택을 따름(안내 한 줄) · 시트 5 체크(고정) · 열 선택·행서식·들어가는/빠지는 요약 없음 | 기능 누락(대부분) | 기록 안 됨(ipam.md v3.5.0 '엑셀 창'은 있으나 선택 항목 축소 서술 없음) | shots/ipam-redesign/design-ipam-redesign-Export-1440.png | shots/ipam-redesign/app-exp-1440-after.png |
- 판정 메모: 차이 있음 — 구성이 가장 많이 갈라진 폴더(대역·엑셀·호스트명·일정). 대부분 기록 밖. Ledger/Server/ServerOs/Scan/ScanAdd/Settings/Alert*/ExportSheet/Narrow 는 확인 못 함.

## net-path — 메뉴 #/tools/net-path (NetPathTool.jsx · netPathText.js)
- 상태: README '1차 구현 v3.88 — §12'(시안과 다른 길로 구현 — 표로 기록). 대조한 아트보드: Main(서버 상세) 일부 · Fleet(법인 현황). 재현 못 함/확인 못 함: 서버 상세의 '경로 보기' 화면(자동 클릭 스크립트가 시한 안에 끝나지 않음 → 경로 구간 표·번호 선·드롭 관측 패널·24시간 시각 대조 히트맵은 **확인 못 함**) · States · Narrow(400 앱 대조 안 함).
- 데이터: 목 기본. 서버 'backup-us-0001'(VM) 선택.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 시안 머리(서버 이름·OS·IP·호스트·포트그룹 칩 + 기간 1/6/24/7 + '지금 다시 읽기' + '양쪽 캡처로 확인') → 구현 서버 한 줄 정보 + 기간 선택(24시간 기본)만 | 서식·기능 누락(캡처 확인 버튼) | 기록 안 됨 | shots/net-path/design-net-path-Main-1440.png | shots/net-path/app-Main-1440-after.png |
| 2 | Main | 상단 요약 타일 4(통신 상대 수·재전송 오른 상대·드롭이 늘어난 구간·읽은 구간 8/10) 구현에 없음 | 기능 누락(요약 카드) | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | '통신 상태' 표: 시안 열 상대·포트·방향·연결·재전송 → 구현 상대·보냄·받음·합·서비스·'경로 보기' 버튼(재전송·포트 열 없음, 바이트 기준) | 구성 다름 | **기록됨** §12 표 '통신 상대 = CVP 흐름 기록…', '재전송은 연결 표가 없어 뺐다' | 〃 | 〃 |
| 4 | Main | '앞 구간 — 서버 쪽 NIC' 카드(게스트 NIC · vmnic 읽기 버튼)가 더해짐 | 더해진 요소 | **기록됨** §12 '② ④ … ESXi vmnic 은 버튼으로 실시간 1시간' | 〃 | 〃 |
| 5 | Main/Fleet | 시안 '드롭이 관측된 곳'·'이 화면이 말하지 못하는 것' 패널·24시간 시각 대조 히트맵 | 확인 못 함(경로 보기 화면 미캡처) | - | 〃 | - |
| 6 | Fleet | 시안: 법인 선택·기간 4·검색 + '수집 범위' 타일 5+1(가상 NIC 드롭·호스트 pNIC·스위치 포트 카운터·호스트↔스위치 연결·게스트 NIC·OS NIC 진행 막대) + '드롭·에러 늘어난 곳' 표(구분: 가상 NIC/호스트 pNIC/서버 NIC/게스트 NIC/스위치 포트) + '재전송 높은 통신 쌍' 표 → 구현: 법인별 표(스위치·포트·종류(가장자리/스위치 사이/LLDP 못 읽음/가상화 호스트)·드롭·오류 받음/보냄·그 포트를 쓰는 서버) 만, 법인마다 접어 15행 + '전체 N개 보기', 기간 오늘/7일/30일 | 구성 다름(수집 범위 타일·재전송 쌍 표 없음) | **기록됨** §12 '② 법인 현황(수집 범위 6칸 · 재전송 쌍) → 드롭·오류 포트 → MAC → VM·호스트 NIC … 재전송은 뺐다' | shots/net-path/design-net-path-Fleet-1440.png | shots/net-path/app-Fleet-1440-after.png |
- 판정 메모: 기록된 차이가 대부분 — 단 Main 요약 타일 4장·머리의 '양쪽 캡처로 확인'·시안의 서버 상세 안내 문구는 기록 밖(확인 못 한 경로 화면 요소 제외).

## xfer-ping — 메뉴 #/tools/xfer-speed (법인 상세) (XferSpeedTool.jsx)
- 상태: README '구현됨 v2.899.0'(§10 '시안과 다르게 한 점' 7항). 대조한 아트보드: Main(보기 '전송 속도 + Ping'). 부분 확인: PingOnly(보기 3종 버튼 존재 확인만). 확인 못 함: Menu(오버 상자 3경우) · States(Ping 패널 4상태) · Narrow(400) · AltA(권하지 않은 대안 — 범위 밖).
- 데이터: 목 기본(법인 5곳, 'mock-Edge-Frankfurt' 상세).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 통계 6칸·24시간 추이 차트·보기 3종 세그먼트·Ping 패널(평균·중앙값·최고·손실 알약 + 보라 평균선/띠/손실 빨간 표식)·이전/다음 24시간 슬라이더·측정 기록 표 모두 시안대로 | - | - | shots/xfer-ping/design-xfer-ping-Main-1440.png | shots/xfer-ping/app-detail-1440-after.png |
| 2 | Main | 구현에 더해진 것: Ping 알약 '평균'·'마지막'·'날짜로 이동' 날짜 선택·측정 기록 '전체/실패만' 칩 | 더해진 요소(경미) | 기록 안 됨 | 〃 | 〃 |
| 3 | Main | 시안의 Ping 패널 제목 줄 '(443) · 1분 간격' → 구현 '(4000) · 1초마다 측정 · 1분 요약'(데모 값, 포트 표시는 §10 '포트는 싣는다'와 일치) | 서식 | **기록됨** §10 '포트는 싣는다' | 〃 | 〃 |
- 판정 메모: 시안대로(경미 차이만). 확인 못 한 보드: Menu · States · Narrow.

## real-os — 메뉴 #/summary (Summary 'OS 종류 · 버전별 합계') · #/tools/guestos (Guest OS 도구 '실제 설치 OS' VM 목록) (SummaryOsActual.jsx · GuestOsActual.jsx)
- 상태: **README 상태 줄은 '…4단계(Summary · Guest OS 화면) 대기'(3행) 이나 같은 README 진행 기록(§8, 98~100행)에 'v3.71.0 — 4단계(화면): Summary 합계 · Guest OS 실제 설치 OS VM 목록 구현', 'v3.73.0 — 5단계' 가 적혀 있다**(코드: web/src/views/SummaryOsActual.jsx · tools/GuestOsActual.jsx 존재, git 병합 #1205 'v3.71.0 — 실제 OS 4단계'). → 상태 줄이 실제와 다름(문서 정정 필요).
- 범위 판정: 아트보드 ① Main(Summary 합계표) · ② VmList(Guest OS VM 목록) = 4단계 구현 범위 → 대조. ③ NoReport(확인 안 된 VM 사유별 화면) · ④ Narrow(400) = 구현 여부 확인 못 함(대조 안 함).
- 데이터: 목 기본.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 확인 출처 막대·범례, 지원 상태 4칸 카드, 종류/버전 펼침 표(VM·vCPU·메모리·디스크·지원 상태 배지·설정값과 다름), '확인 안 됨'·'그 밖의 종류' 행, 합계 행, 기준 전환(실제 설치 OS/vCenter 설정값) 모두 시안대로. 구현엔 '게스트 조회' 출처가 더해짐 | 더해진 요소 | **기록됨** README v3.73.0 '보완 출처 게스트 조회' | shots/real-os/design-real-os-Main-1440.png | shots/real-os/app-Main-1440-after.png |
| 2 | Main | 시안은 종류·버전 행을 펼친 상태로 그렸고 버전 행에 커널·패치 요약 — 구현은 기본 접힘(▸ 눌러 펼침) | 서식 | 기록 안 됨(시안 설명도 '펼침 표'; 경미) | 〃 | 〃 |
| 3 | VmList | 칩(전체/종류/지원 종료/최신 마이너 아님/설정값과 다름/확인 안 됨)·필터 4개·열(VM·vCenter·실제 OS·커널/빌드·지원 상태·vCenter 설정값(다르면 노랑)·성격) 시안대로. 구현엔 선택 체크박스 열과 '게스트 조회 날짜' 부기가 더해짐 | 더해진 요소 | **기록됨(일부)** v3.73.0 | shots/real-os/design-real-os-VmList-1440.png | shots/real-os/app-Vm-1440.png |
- 판정 메모: 시안대로 — 단 README 상태 줄 정정 필요. NoReport · Narrow 는 확인 못 함.

## real-os-nature — 메뉴 #/tools/guestos (Guest OS › 실제 설치 OS) · #/tools/guestos/manual (수동 지정) (GuestOsActual.jsx · GuestOsManual*.jsx)
- 상태: README '컨펌 2026-12-06 · v3.80.0 구현'(상태 줄과 §7 진행 기록 일치). 대조한 아트보드: Main(선택한 VM 성격 지정 패널) · Manage(수동 지정 관리). 확인 못 함: Summary(어플라이언스 칸의 '수동 지정 N건' 줄) · Narrow(400).
- 데이터: 목에는 수동 지정이 0건이라 Manage 는 빈 상태로만 확인(행 서식·'다시 확인'·'정리 대상' 상태 배지는 확인 못 함). Main 패널은 VM 1대를 체크 후 '선택한 VM 성격 지정'.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 라디오 3(어플라이언스/일반 VM/자동 판정으로 되돌리기)·제품 이름·사유(필수)·영향 문구·확인 버튼·'N대 선택/선택 풀기' 시안대로 | - | - | shots/real-os-nature/design-real-os-nature-Main-1440.png | shots/real-os-nature/app-Main-1440-after.png |
| 2 | Manage | 칩·타일 4(어플라이언스로/일반 VM 으로/다시 확인/정리 대상)·액션 줄(고른 것 자동 판정으로 되돌리기/다시 확인함/CSV)·표 머리·하단 안내문 시안대로. 구현은 하위 칩에 '전체' 만(시안 '다시 확인 2 · 정리 대상 3' 칩은 데이터가 없어 확인 못 함) | 확인 못 함(데이터 0건) | - | shots/real-os-nature/design-real-os-nature-Manage-1440.png | shots/real-os-nature/app-Manage-1440.png |
- 판정 메모: 시안대로(확인한 범위). 지정 행 서식·Summary 보드는 확인 못 함.

## vcenter-tabs — 메뉴 #/vcenters/<vcId> (탭 12 + 개체 보기 #/vcenters/<vcId>/vm/<id>) (VCenterDetail.jsx · views/vcd/*)
- 상태: README 'A·B·C 모두 구현됨 — v2.895.0 · 2차(수집하지 않음 칸 채우기) §12 v2.898'. §12 에 2차에서 '수집하지 않음' 칸을 실제 값으로 채웠다고 기록(그러므로 시안의 회색 뼈대 '2차 · 수집 추가 필요' 칸은 의도적으로 달라짐).
- 대조한 아트보드: Main(요약) · Monitor · Configure · Datacenter · VmObject. 범위 밖: Proposals(⑭ — §11 '§10 제안은 범위 밖'). 확인 못 함(시간상): Extensions · NewCollect(사용 권한·연결된 vCenter·업데이트) · HostObject · ObjectTabs · ObjectNarrow · VmTuning · HostTuning · Narrow(400).
- 데이터: 목 vCenter 'vcenter-us-east-01', VM 'backup-us-0001'.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 탭 12개·카드 6장(vCenter 정보·인벤토리·용량·포탈 알람·라이선스·인증서·확장 프로그램)은 시안대로. 하단 표: 시안 '최근 이벤트'(심각도 열·24시간 건수) → 구현 '최근 변경'(분류 열, 심각도 없음). 용량에 '디스크 추이' 한 줄 없음 | 서식 | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-Main-1440.png | shots/vcenter-tabs/app-요약-1440-after.png |
| 2 | Main/전 탭 | 시안 탭 배지('모니터 2')와 하위 칸 건수 배지(이벤트 143·라이선스 3 등)가 구현엔 없음(호스트/VM 탭에는 점 표시) | 서식 | 기록 안 됨 | 〃 | 〃 |
| 3 | Monitor | 포탈 알람 표 열: 시안 심각도·종류(규칙)·대상·대상 종류·메시지·처음 본 시각·지속·열기 + '종류 전체' 필터 → 구현 심각도·대상·대상 종류·메시지·처음 본 시각(종류·지속·열기 링크·필터 없음). 구현에 'vCenter 알람 7'(트리거 알람) 표가 위에 더해짐 | 구성 다름(열 누락 + 더해진 표) | 더해진 표는 **기록됨** §12 '③ vCenter 트리거 알람'; 열 누락은 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-Monitor-1440.png | shots/vcenter-tabs/app-모니터-1440-after.png |
| 4 | Configure | 하위 칸(라이선스·클러스터 HA·DRS·태그·고급 설정·인증서·호스트 구성 점검)과 라이선스 표 시안대로. 시안의 '코어 라이선스 →' 두 번째 버튼·사용률 막대·하위 칸 건수 배지 없음(구현은 % 숫자만) | 서식 | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-Configure-1440.png | shots/vcenter-tabs/app-구성-1440-after.png |
| 5 | Datacenter | 시안: 'vSphere 데이터센터 2' 머리 + 타일 4(DC별 클러스터·호스트/VM) + 데이터센터 › 클러스터 트리 표(CPU·MEM·가상화 비율 열) + 모두 펼치기 + 'Off VM 포함' + 클러스터 밖 독립 호스트 줄 → 구현: 데이터센터 한 개 머리 + 평면 표(클러스터·호스트·VM·CPU 평균·메모리 평균·열기), 타일·가상화 열·펼치기·Off VM 체크·독립 호스트 줄 없음(목에 DC 1개라 트리 여부는 확인 못 함) | 구성 다름(가상화 열·타일 누락) | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-Datacenter-1440.png | shots/vcenter-tabs/app-데이터센터-1440-after.png |
| 6 | VmObject | 시안: 3열 카드(VM 하드웨어·게스트 OS·관련 개체 / 사용률 게이지 3 + Ready·Co-stop·디스크 지연 / 구성 점검·태그·메모·백업) + '최근 변경' 표 + 여는 방법 2가지 → 구현: 4개 열(하드웨어·관련 개체·태그 / 도넛 게이지 3 + 24h 추이 + 경합 + 게스트 OS + 구성 점검 / 신호·스냅샷·최근 변경·이동). 탭 줄에 '전원 이력'·'성능 튜닝' 더해짐. '최근 변경' 표는 우측 카드로, '백업' 줄(Veeam/Bareos 배지)·instanceUuid 줄은 구현에 없음(데이터 없을 수도) | 구성 다름 | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-VmObject-1440.png | shots/vcenter-tabs/app-VmObj-1440.png |
- 판정 메모: 차이 있음(구성·서식 위주) — Monitor 열 누락·Datacenter 트리/가상화 열·VmObject 카드 배치가 기록 밖. 기능 자체는 구현됨.

## virt-platform-menu — 메뉴 #/vcenters · #/hosts · #/vms (PlatformHub.jsx · VCenters.jsx · HubTabs.jsx)
- 상태: README '시안 A 구현됨 — v2.942.0'(§8 구현 표). §9 2차 시안(⑩ Tree 트리 보기 · ⑪ CorpMerge 표 열 묶음)은 README 가 '컨펌 대기 — 구현 전' 이라 적었고 코드에도 트리 보기·열 묶음이 없다(web/src/views/platform/ 에 VcTable/VcTree 없음) → **미구현**(차이로 세지 않음). ⑦ AltTree · ⑧ AltList 는 채택하지 않은 대안(범위 밖).
- 대조한 아트보드: Main(②, vCenter 탭 진입). 확인 못 함(시간상): Hosts(③) · Vms(④) · Drill(⑤) · Narrow(⑥) · IA(①, 설명 보드). ⑨ VcTable('표' 보기)은 v2.942.0 에서 구현됐으나 **v3.19.0(vm-menu 1번 덩어리)에서 의도적으로 삭제** — VCenters.jsx 175행 주석 '카드 | 표 보기 전환은 없앴다'; 이 폴더 README 에는 삭제 기록이 없고 vm-menu README 가 기록.
- 데이터: 목 기본.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main | 제목 '가상화 플랫폼' → '서버 › Virtual Machine'(메뉴 이름 변경). 엔티티 탭 3장 순서·내용은 시안대로 | 문구 | **기록됨** vm-menu README §1 '메뉴명을 Virtual Machine 으로 변경' · server-menu-rename | shots/virt-platform-menu/design-virt-platform-menu-Main-1440.png | shots/virt-platform-menu/app-vcenters-1440.png |
| 2 | Main | 시안의 '카드 / 법인별 비교 / 트리' 보기 줄 + vCenter 버전별·VMware 솔루션/NSX·라이선스… 도구 줄, 'VM 백업' · 'VM 증가 추이' · '스토리지 증가 추이' KPI 3장이 구현 화면 카드 위에 없음 | 기능 누락(보기 줄·KPI 카드) | **기록됨(타 폴더)** vm-menu README 4~5행 'v3.19.0 — 숫자 3장 순서 · 설명 문구 제거 · vCenter 탭 카드 위 걷어냄(A)' (이 폴더 README 에는 정정 없음) | 〃 | 〃 |
| 3 | Main | 바로가기 칩: 시안은 접기·찾기 입력이 오른쪽/아래, 칩 앞 점 + 알람 수. 구현은 '바로가기' 찾기 입력이 앞에, 법인 칩 수가 더 많음(20곳 전부 표시) | 서식 | v3.20.0 '바로가기 복수 선택' 기록(vm-menu README) | 〃 | 〃 |
| 4 | Main | 카드 안: 시안 '호스트 →/VM(on) →/알람' 숫자 3 + veeam/bareos 상자 + CPU/메모리/스토리지 막대 ✓. 구현은 막대 위에 수치가 오른쪽 정렬로 더 큼, 카드 우하단에 vCenter id 링크 | 서식 | 기록 안 됨(경미) | 〃 | 〃 |
- 판정 메모: 시안대로(기록된 후속 변경 제외) — Hosts/Vms/Drill/Narrow 는 확인 못 함.

## vm-menu — 메뉴 #/vcenters (서버 › Virtual Machine) (PlatformHub.jsx · VCenters.jsx)
- 상태: **README 상태 줄(2행)은 '시안(컨펌 대기)' 이나 같은 README 4·5행에 'v3.19.0 — 1번 덩어리 구현' · 'v3.20.0 — 2번 덩어리(복수 선택) 구현'이 적혀 있고 화면에도 반영돼 있다 → 상태 줄이 실제와 다름.** 구현분만 대조: Main(카드만 — 보기 줄·KPI 걷어냄) · Picked(복수 선택) · Search(바로가기 텍스트 검색).
- 범위 밖/확인 못 함: Current(⓪ 현재 캡처) · AltB(대안) · Proto(클릭 시안 — 동작 프로토타입, 미대조) · MenuName(메뉴 이름 후보 — 사이드바 이름은 Virtual Machine · Hypervisor · Physical Server 로 구현됨, 이름 결정 상세 미대조) · Narrow(400).
- 데이터: 목 기본, 칩 vc-us-east · vc-us-west 선택, 검색어 'vc-ap'.
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Main(A) | 시안대로: 제목·숫자 3장·바로가기·카드만(보기 줄·도구 줄·요약 3장 없음) — 앞 virt-platform-menu 항 #2 와 같은 근거 | - | **기록됨** README 4행 | shots/vm-menu/design-vm-menu-Main-1440.png | (../virt-platform-menu/app-vcenters-1440.png) |
| 2 | Picked | 범위 드롭다운 '법인 N곳 선택'·숫자 3장이 고른 법인 합으로·카드가 고른 법인만 — 동작은 시안대로 | - | **기록됨** README 5행 | shots/vm-menu/design-vm-menu-Picked-1440.png | shots/vm-menu/app-Picked-1440-after.png |
| 3 | Picked | 시안: 칩 줄 맨 앞에 '3곳 선택 ✕ 전체 법인' 묶음 칩, 고른 칩은 ✓ 표시 + 진한 파랑 채움, vCenter 숫자 카드에 '고른 법인의 합' 부기. 구현: '✕ 전체 법인' 이 칩 줄 맨 끝, 고른 칩은 ✓ 없이 파란 테두리, '고른 법인의 합' 부기 없음 | 서식 | 기록 안 됨 | 〃 | 〃 |
| 4 | Search | 바로가기 안 '법인 찾기 · 이름 · id · 도시 · 버전' 입력은 있음(시안 placeholder '법인 찾기'). 입력 'vc-ap' 후 결과 화면은 시각 대조 안 함 → 확인 못 함 | 확인 못 함 | **기록됨** README(바로가기 글자로 찾기 v3.19.0) | shots/vm-menu/design-vm-menu-Search-1440.png | shots/vm-menu/app-Search-1440-after.png |
- 판정 메모: 시안대로(서식 차이 경미). 상태 줄 정정 필요.

## wiki-issues (추가 과제) — 메뉴 #/wiki · #/issues (views/wiki/Wiki.jsx · views/issues/IssuesPlus.jsx)
- **README 상태 줄 '시안 — 컨펌 대기'(3행)는 실제와 다름.** 근거: 같은 README §6.5 '구현 기록' 이 D v2.880.0 · A(위키+대문) v2.881.0 · B(이슈 확장) v2.882.0 · C-1 v2.883.0 · C-2/C-3 v2.888.0 · C-4/C-5 v2.889.0 로 적고, git log 에 c5f72b0b 'v2.881.0 — 위키(컨플루언스형)…' · cefc9120 'v2.882.0 — 이슈 확장…' · a760dee8 'v2.883.0 — 기능 모음 1' · 8701c60c 'v2.885.0 기능 모음 2·3' 이 있고, web/src/views/wiki/ · views/issues/ 에 코드가 있다. (참고: README 의 버전 번호 일부(v2.885/2.888)는 git 커밋 메시지 번호와 어긋나지만 구현 사실은 같음.)
- 구현 판정(아트보드별): ① WikiHome 구현(v2.881, 6.5 A) · ② 페이지 보기 = Main 구현 · ③ WikiEdit 구현 · ④ WikiHistory 구현 · ⑤ WikiNew 구현 · ⑥ IssueEpic 구현(v2.882) · ⑦ Sprint 구현(v2.882) · ⑧ SavedFilter 구현(v2.882/2.883) · ⑨ WikiFeatures 구현(C-2/C-4/C-5 — 일부 항목 '이번에 넣지 않음' 기록) · ⑩ IssueFeatures 구현(C-1~C-3, 일부 미구현 기록) · ⑪ AutoIssue 구현(v2.880 — ESXi·NIC·SFP 행 없음 기록) · ⑫ NarrowWiki · ⑬ NarrowEpic(400 구현 — 앱 400 은 대조 안 함).
- 대조한 아트보드: WikiHome · Sprint. 확인 못 함(시간·토큰): Main · WikiEdit · WikiHistory · WikiNew · IssueEpic · SavedFilter · WikiFeatures · IssueFeatures · AutoIssue · NarrowWiki · NarrowEpic(시안 캡처는 shots/wiki-issues 에 있음, 앱 대조는 안 함).
- 데이터: 목에 스프린트가 없어 API 로 스프린트 1개('2026-12 점검')를 만들고 active 로 바꾼 뒤 이슈 6건을 넣었다(POST /api/issues/sprints · PUT …/issues/<key> — tmp/c 의 issue-sprints.json 에 기록, 소스 수정 없음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | WikiHome | 대문 구성 대부분 구현(공지·소개·담당/당번·바로 가기·숫자 타일·최근 수정·내 할 일·FAQ·정리 필요·라벨·전체 목차). 차이: 상단 탭(대문·페이지·검색·템플릿·최근 변경)이 구현은 단추(대문·새로고침·알림함·정리·+새 문서)와 왼쪽 문서 트리 고정으로 다름 · 바로 가기 6→3칸 · 숫자 타일 8→6 · '이번 분기 우선 과제(에픽)' 구획이 목 데이터(에픽 ISS-11 존재)에도 대문에 안 보임 · 많이 본/즐겨찾기 구획은 비어 있음(데이터 없음) | 구성 다름 + 일부 기능 누락 | 타일 8→6 및 담당·당번·많이 본·우선 과제 미구현은 **기록됨** §6.5 A(v2.881 '이번에 넣지 않은 것'), 이후 C-2/C-5 로 넣었다고 기록 — 대문의 에픽 구획이 안 보이는 것은 기록과 어긋남(애매: 에픽 데이터 조건 가능성) | shots/wiki-issues/design-wiki-issues-WikiHome-1440.png | shots/wiki-issues/app-wiki-1440.png |
| 2 | Sprint | 시안: 머리(목표·기간·번다운 막대·사람별 막대) 아래 **4열 칸반**(할 일/진행 중/검토/완료) 가로 배치 + 오른쪽 **백로그 서랍** + '묶기(없음/에픽별/담당자별)' + 끝내기 확인 패널(다음 스프린트/백로그 선택) → 구현: 번다운(선 그래프)·사람별 카드가 위, 상태 4칸이 **세로로 쌓인 가로 긴 줄**(카드가 전폭), 백로그는 아래 접이식 목록, '묶기' 토글 없음, 끝내기는 버튼(확인 패널은 클릭 전이라 확인 못 함) | 구성 다름(4열 가로 → 세로 쌓임, 묶기·오른쪽 서랍 없음) | 묶기·'이전 스프린트 회고' 화면 없음은 **기록됨** §6.5 B '정정'; 칸반 가로 4열이 아니라 세로 쌓임·서랍 위치는 기록 안 됨(README 는 '4열'이라 적음) | shots/wiki-issues/design-wiki-issues-Sprint-1440.png | shots/wiki-issues/app-스프린트-1440-after.png |
- 판정 메모: 차이 있음(Sprint 보드 칸반 배치) / 나머지 11장은 확인 못 함. 상태 줄 정정 필요.

### ipam-redesign — 2차(코드 grep 확정 + 추가 대조)
- 코드 grep 확정(web/src/views/tools): 현황 '조치 필요' 패널 — IpamHome.jsx 에 문구 0건(**없음 확정**). 대역 주소 맵 — IpamSubnets.jsx 49행 '주소 맵'(칸 클릭 = IP 이력 창)은 **있음**, 선택 주소 요약 패널·'빈 주소 N개 / 예약하기' 줄·'시간대별' 보기는 grep 0건(**없음 확정**). 호스트명 대조 — IpamHostNames.jsx 101행에 '비교 규칙' 문장만 있고 '기준으로 삼을 곳'·'정기 보고에 넣기'·'확인함으로 표시' 0건(**우측 상세·기준 선택 없음 확정**). 엑셀 창 — IpamExportModal.jsx 3행 주석 '열 고르기는 하지 않는다 … 사용자 결정 2026-11-13'(범위 4카드·열 칩·행/서식 옵션 **없음 확정, 기록됨**). 주기 스캔 일정 — IpamScanSchedule.jsx 에 '지금 한 번 스캔'·'기본 일정'·요약 칸 문구 0건(**없음 확정**).
- 기록 판정: docs/rules/ipam.md v3.7.0 항 62행 '정직 기록 · 하지 않은 것: 매월 주기 · 에이전트 공통 기본 일정 · 시작 분 흩기 · 관리 정보 변경 절 · 쉬는 시간 음영' → 기본 일정은 기록됨. 요약 5칸·우측 편집 패널·'조치 필요'·선택 주소 패널·예약하기·호스트명 우측 상세 및 기준 선택은 ipam.md(270~332행) 와 README 어디에도 '하지 않은 것' 기록 **없음**(README §5-0 '호스트명 대조 — 기준 없음·첫 마디만·정기 보고에 넣는다' 는 확정 항목이지만 화면에 기준 선택·보고 체크 없음).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Ledger(대역 › 대장(표)) | 시안: 대역 머리(용도 편집·177 사용/9 예약/55 DHCP/13 빈/2 문제 숫자·이전/다음 대역) + 주소 맵·대장(표)·시간대별 + 상태 칩 + '문제 2' 띠(.47 충돌 · .131 중복) + '열 선택·숨김 4' + 엑셀 + '연속된 예약·DHCP·빈 주소 한 줄로 묶기'. 구현(1차 Subnets 캡처): 머리 숫자·칩·문제 띠·열 선택·묶기 체크 확인 못 함(표는 전체 254행을 한 번에, 서브탭 '서브넷 대장/대역 정책/네트워크 맵') | 구성 다름 | 기록 안 됨 | shots/ipam-redesign/design-ipam-redesign-Ledger-1440.png | shots/ipam-redesign/app-sub-1440-after.png |
| 2 | Server | 시안: 서비스 태그 큰 글씨 머리 + 숫자 4(서버가 쓰는 IP·VM 수·DNS 불일치·역DNS 없음) + '서버가 직접 쓰는 IP'(역할·IP·대역·대장 이름·역DNS 이름·DNS 확인 배지·출처·마지막 확인) + 'VM 의 IP' 표(DNS 확인 칩) + '예시: 가상화 호스트/물리 서버' 전환 + 찾기 입력, **페이지** 형태 → 구현: **모달**(860px) · 머리에 모델/vCenter/OS 이름/VM 대수 · 표 열(역할·IP·인터페이스·용도·설정한 이름·역DNS 이름·이름 확인) · 숫자 4칸·DNS 불일치 요약 없음 · 목 데이터는 역DNS 가 비어 전부 '확인 안 됨' | 구성 다름(페이지→모달, 요약 숫자 누락) | **일부 기록됨** ipam.md v3.6.0 '② 서버 보기는 주소(#/ipam/server/…)가 아니라 창이다' (숫자 4칸 누락은 기록 안 됨) | shots/ipam-redesign/design-ipam-redesign-Server-1440.png | shots/ipam-redesign/app-server-1440-after.png |
| 3 | ServerOs | 시안: OS 직접 설치 물리 서버의 인터페이스별 IP(bond·NIC Team·추가 주소·숨김 대역)·OS 정보·열린 포트 → 구현: 모달에 '물리 서버 OS 주소는 아직 모으지 않는다' 안내(IpamServerModal.jsx 97행) | 기능 누락 | **기록됨** ipam.md v3.6.0 '남긴 것 ① 물리 서버의 OS 인터페이스별 주소 · Linux OS 호스트명은 아직 모으지 않는다' | shots/ipam-redesign/design-ipam-redesign-ServerOs-1440.png | (목에 물리 서버 행 없어 모달 안내 문구는 코드로 확인) |
| 4 | Scan(스캔 › 대역·설정) | 시안: 머리 요약 5칸(스캔 에이전트 29곳·정상 27·보고 늦음 1·꺼짐 1·미완료 0)과 '주기 일정/+대역 추가' 버튼 + 좌 에이전트 표 + 우 편집 패널(스캔 대역 목록·저장 전 표시·주기·포트·호스트명 확인 체크·저장/되돌리기) + 실행 기록 표(진행 중·완료·설정 변경) → 구현은 1차 캡처대로 서브탭 5(대역·설정/주기 일정/상태/로그/IP 변화)와 에이전트별 표+설정 편집 | 구성 다름 | 기록 안 됨(실행 기록 표는 '스캔 로그' 서브탭으로 분리 — 기록 안 됨) | shots/ipam-redesign/design-ipam-redesign-Scan-1440.png | (ip-scan-hostname) shots/ip-scan-hostname/app-scan2-1440-after.png |
| 5 | Settings | 시안: 4개 카드(대장에서 숨길 대역 · 공인/사설 분류 · 가져오기/내보내기 · 알림 정기 보고 요약 · 공유 DB)를 한 화면에 → 구현: 서브탭 3(IPMS 설정/정기 보고/CSV 가져오기·내보내기), '스캔 대역' 카드 추가(②), 공유 DB 정보는 페이지 맨 아래 | 구성 다름 | 기록 안 됨(탭 분리) | shots/ipam-redesign/design-ipam-redesign-Settings-1440.png | shots/ipam-redesign/app-iset-1440-after.png |
| 6 | AlertSettings | 시안: '알림 · 정기 보고' — 다음 발송 바·언제(매일/매주/매월 세그먼트·시각·메인/엣지 시각)·무엇(체크 10)·누구(전체 종합 · 법인별 표 4열+지난 발송+미리 보기)·바로 알림 3·발송 기록. 구현: 체크 7 · 주기 매주/매일(월 간 없음) · 법인별 표 3열(vCenter 이름) · '바로 알림'·'발송 기록'(표 없음, '기록이 없습니다') · 다음 발송 바 없음 · 법인 28곳 전부 나열 | 구성 다름 | **일부 기록됨** ipam.md v3.7.0 '매월 주기 … 넣지 않았다'(매월·기본 일정) ; 체크 항목 수·바로 알림 3가지 위치는 기록 안 됨 | shots/ipam-redesign/design-ipam-redesign-AlertSettings-1440.png | shots/ipam-redesign/app-irep-1440-after.png |
| 7 | AlertMail · ExportSheet | 메일 본문/엑셀 미리보기 시트는 화면이 아니라 생성 결과물 — 앱에서 '미리 보기' 버튼으로 열리나 목에 설정 꺼짐이라 생성 못 함 | 확인 못 함 | - | shots/ipam-redesign/design-ipam-redesign-AlertMail-1440.png | - |
| 8 | Narrow(400) 현황 | 시안(400)은 카드 한 열. 구현 400: 카드 한 열 OK, 오버플로 0. 단 'IP 변화' 카드의 내용 열이 폭이 좁아 IP·MAC 문구가 글자 단위로 세로로 늘어진다(사실상 읽기 불가) · 'vCenter별' 표가 오른쪽으로 잘림 | 서식(결함 의심 — 400 에서 읽기 어려움) | 기록 안 됨 | shots/ipam-redesign/design-ipam-redesign-Narrow-400.png | shots/ipam-redesign/app-home-400.png |
- 판정 메모(2차): 차이 있음 확정 — 1차 '없음' 항목은 grep 으로 모두 확정, 호스트명 우측 상세·조치 필요 패널·선택 주소 패널·예약하기·주기 요약/편집 패널은 기록 밖.

### vcenter-tabs — 2차
- 대조: Extensions · NewCollect(사용 권한·연결된 vCenter·업데이트) · HostObject · VmTuning · Narrow(400). 미대조/확인 못 함: ObjectTabs(⑩ 탭 규약 보드) · ObjectNarrow · HostTuning(앱 캡처만 확보 shots/vcenter-tabs/app-HostTune-1440.png, 시안과 미대조).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Extensions | 표 열(이름·key·버전·회사·fleet 안 같은 key)·VMware/타사 칩·검색·'솔루션 도구에서 열기' 시안대로. 시안 '(label) 정렬 화살표/… N개 더' 문구 외 동일. 오류 상태(확인 불가 + 사유 박스)는 재현 못 함 | - | - | shots/vcenter-tabs/design-vcenter-tabs-Extensions-1440.png | shots/vcenter-tabs/app-확장프로그램-1440-after.png |
| 2 | NewCollect(업데이트) | 시안은 '지금 아는 것 | 수집하면 보일 것(회색 뼈대)' 2칸. 구현은 §12 대로 뼈대 자리를 실제 값으로 채움: ESXi 버전별 표 + vCenter 업데이트(8.0.3.00100 등) + vLCM 이미지 준수 4/6. 시안의 'vCenter Server 버전/빌드 한 줄·ESXi 보다 낮음 배지' 는 '같거나 낮음' 칸으로 | 구성 다름(의도) | **기록됨** README §12 ④ 표 | shots/vcenter-tabs/design-vcenter-tabs-NewCollect-1440.png | shots/vcenter-tabs/app-업데이트-1440-after.png |
| 3 | NewCollect(사용 권한·연결) | 같은 보드의 위 두 구획 — 앱 캡처 shots/vcenter-tabs/app-사용권한-1440-after.png · shots/vcenter-tabs/app-연결-1440-after.png 확보, 세부 시각 대조는 안 함(§12 로 실제 값 채움 기록) | 확인 못 함(세부) | **기록됨** §12 | 〃 | 〃 |
| 4 | HostObject | 시안: 3열 카드(하드웨어·사용률·관련 개체) + 구성·보안 점검 + HBA/물리 NIC 표 + 머리 버튼(VM 41대·메트릭·iDRAC 추이·SSH). 구현 요약: 첫 카드 '하드웨어·상태' 가 전폭 한 장(이름·상태·전원·ESXi·CPU·메모리·소비전력·iDRAC 실측·VM/HBA/GPU) + '사용률' + '클러스터' 카드. 머리 버튼은 '성능 그래프 보기' · '전체 페이지 상세'(VM 41대·메트릭·iDRAC·SSH 버튼 구성 다름) · 하단의 구성·보안 점검/HBA·NIC 카드는 스크롤 아래라 캡처에서 확인 못 함 | 구성 다름 | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-HostObject-1440.png | shots/vcenter-tabs/app-HostObj-1440.png |
| 5 | VmTuning | 진단 띠 5칸(자원 적정화·CPU 경합·메모리 압박·스토리지 지연·구성)·기간 7/30/90일·카드 4(자원 적정화·CPU 경합·스토리지 지연·구성 권장)·조치 계획 구조는 시안대로. 목 데이터가 '측정하지 않음' 이라 값은 비어 있음. 조치 계획 표(# 조치/기대 효과/위험·조건/어디서/상태)와 '체크리스트 내보내기·변경 뒤 다시 평가' 버튼은 근거가 없을 때 안내 문구로 대체돼 확인 못 함 | 확인 못 함(데이터) | - | shots/vcenter-tabs/design-vcenter-tabs-VmTuning-1440.png | shots/vcenter-tabs/app-VmTune-1440.png |
| 6 | Narrow(400) | 시안 Narrow(vCenter 요약 400): 머리 두 줄 · 탭 가로 스크롤(오른쪽 흐림) · 카드 한 열. 구현 400(기본으로 '호스트 및 클러스터' 탭이 열림): 가로 넘침 0 이나 트리 행 오른쪽 지표(CPU/MEM 막대 옆 %, 'CPU 가상화 1.4:1 MEM 가…')가 잘리고 툴바 버튼 '호스트·클러스터 엑셀…' 이 말줄임 | 서식(400 에서 값 잘림) | 기록 안 됨 | shots/vcenter-tabs/design-vcenter-tabs-Narrow-400.png | shots/vcenter-tabs/app-Narrow-400.png |
- 판정 메모(2차): 확인 범위 내에서 새 구성 차이 = HostObject 카드 배치/머리 버튼, Narrow 값 잘림. 나머지는 §12 에 기록된 차이.

### virt-platform-menu / vm-menu — 2차
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 png | 구현 png |
|---|---|---|---|---|---|---|
| 1 | Hosts | 시안: 호스트 탭 = 탭줄(호스트별·법인별 ‹2차: vCenter 탭 '표' 로›·ESXi 구성 점검·ESXi 버전별·HBA 카드 속도·클러스터 HA·DRS 점검) + 타일 7 + '지금 확인할 것' 3 큰 칩 + 칩 8 + 클러스터별 호스트 CPU + CPU 분포 + 호스트 표(열 묶음 기본/자원/구성·보안/경합·지연…) → 구현: 탭줄(분석·목록·법인별·ESXi 구성 점검·ESXi 버전별·HBA 카드 속도·클러스터 HA·DRS 점검) + 타일 6 + 확인할 것 5칸 + 가상화 호스트 현황 트리맵(시안에 없음) + 지역별 분포 + 성능·구성 점검·용량·분포 구획 요약 + 하단 '지금 볼 호스트' | 구성 다름(이후 진화) | 기록 안 됨(README §8 '지금 ESXi 호스트 화면 그대로' 라 후속 개편이 이 폴더에는 미반영 — 애매) | shots/virt-platform-menu/design-virt-platform-menu-Hosts-1440.png | shots/virt-platform-menu/app-hosts-1440.png |
| 2 | Vms | 시안: VM 탭 = 현황 KPI 5칸 + 분포 4(CPU·메모리 분포 · 전원·GPU · Guest OS 상위 5) + 가상머신 상세 표(신호 배지·1,000대 페이지) → 구현: 분석/목록/법인별/조치 필요/과할당 탭 + 타일 5+5 + VM 현황 트리맵 + 영역별 요약 구획(용량·성능·구성·분포) 대시보드, VM 목록은 '목록' 탭으로 분리 | 구성 다름(이후 진화) | 기록 안 됨(애매 — 위와 같음) | shots/virt-platform-menu/design-virt-platform-menu-Vms-1440.png | shots/virt-platform-menu/app-vms-1440.png |
| 3 | Drill | 브레드크럼('Virtual Machine › vCenter › vCenter이름 › 데이터센터 › 클러스터 › 호스트')과 '1/20 이전/다음 vCenter' 는 구현됨(vcenter-tabs 캡처에서 확인). 시안의 '← 목록' 대신 크럼 | - | **기록됨** §8 '상세 한 규칙 · 브레드크럼 · 이전/다음' | shots/virt-platform-menu/design-virt-platform-menu-Drill-1440.png | shots/vcenter-tabs/app-요약-1440-after.png |
| 4 | Narrow(400) | 엔티티 탭 3칸 한 줄·바로가기 칩 줄바꿈·카드 한 열 모두 구현, 오버플로 0. 시안의 KPI 2열 대신 숫자 줄이 줄바꿈 | - | - | shots/virt-platform-menu/design-virt-platform-menu-Narrow-400.png | shots/virt-platform-menu/app-vc-400.png |
- vm-menu 400: virt 와 같은 화면(#/vcenters) — 위 4번으로 대체(시안 vm-menu Narrow 는 shots/vm-menu/design-vm-menu-Narrow-400.png, 세부 대조 안 함 → 확인 못 함).

### wiki-issues — 2차
- 대조(앱 캡처 shots/wiki-issues/app-*): Main(페이지 보기) · WikiEdit · WikiHistory · WikiNew · IssueEpic(이슈 상세) · SavedFilter · AutoIssue(설정). 미대조: WikiFeatures · IssueFeatures · NarrowWiki · NarrowEpic(400).
| # | 아트보드 | 차이 | 심각도 | 기록 | 시안 | 구현 |
|---|---|---|---|---|---|---|
| 1 | Main(페이지 보기) | 시안: 페이지 헤더 안 크럼·라벨·본문 + 오른쪽 아래 속성 패널(관련 이슈 4·지켜보기·템플릿·상태·최근 버전 3·동작). 구현: 크럼·상태 배지·라벨 칩·액션 줄(편집/이력/.md/인쇄/지켜보기/하위 문서/지우기/다른 스페이스로)·오른쪽 목차 + 관련 이슈 + '이 문서를 가리키는 문서'. 본문 이슈 키가 칩(ISS-20 카드)이 아닌 일반 글자 가능. 최근 버전·템플릿 정보 패널 없음 | 구성 다름 | 기록 안 됨 | shots/wiki-issues/design-wiki-issues-Main-1440.png | app-wk-1440-after.png |
| 2 | WikiEdit | 마크다운 편집+미리보기 나란히·툴바(이슈 찾기·멘션·페이지 링크 포함)·버전 메모·상태·저장 구조 일치. 시안의 '충돌 안내(baseVersion)' 박스·'초안 자동 저장 시각' 표시는 화면에서 확인 못 함(문구 '초안은 이 브라우저에 자동 저장' 있음) | 확인 못 함(일부) | 기록됨(§6.5 A '충돌 안내 시안') 불명 | design-…-WikiEdit-1440.png | app-wk-edit-1440-after.png |
| 3 | WikiHistory | 시안: 판 12 표(누가·메모·바뀐 줄 +/−·상태·되돌리기 버튼) + 우측 줄 단위 diff 패널 + 되돌리기 설명 → 구현: 판 표(시각·쓴 사람·메모·상태·길이·비교 라디오·'이 판으로') 에 diff 는 아래 접힘 + '렌더 나란히' 버튼. '바뀐 줄 +n −n' 열 없음 | 구성 다름 | 일부 기록됨(§6.5 A: 판 본문 30판만) | design-…-WikiHistory-1440.png | app-wk-hist-1440-after.png |
| 4 | WikiNew | 시안: 템플릿 카드 5(내용 미리보기 문구 포함)+제목·관련 이슈·라벨 + 아래 검색 화면 통합. 구현: 템플릿 카드 5(설명 한 줄만, 미리보기 없음) + 제목·상위 문서·관련 이슈, 검색은 별도 | 서식 | 기록 안 됨 | design-…-WikiNew-1440.png | app-wk-new-1440-after.png |
| 5 | IssueEpic | 시안: 이슈 상세에 에픽 카드(진행률)·하위 작업 표(키·제목·담당·상태·진행·기한·'열기'/'나에게 할당')·관련 문서 칩·'이 이슈로 장애 보고서 만들기'. 구현: 하위 작업 입력·연결·시간·첨부·댓글/이력 카드 + 우측 속성(담당·진행률·에픽·스프린트·관련 문서). '이 이슈로 장애 보고서 만들기' 버튼 없음 | 기능 누락(1) | **기록됨** §6.5 B '⑥ 이 이슈로 장애 보고서 만들기 … C 로' (이후 C 에 구현 기록 없음 — 남은 것으로 추정) | design-…-IssueEpic-1440.png | app-idet-1440-after.png |
| 6 | SavedFilter | 시안: 좌 빠른/내/공유 필터 목록(건수·구독 배지) + 검색식 큰 입력 + 자동 완성 팝업 + 해석 칩 + 결과 표 + 문법 도움 3열. 구현: 좌 빠른 필터·내/공유 필터, 검색식 입력(한 줄 작은 칸)·'다른 이름으로 저장'·'보드로 보기'·해석 칩·결과 영역. '주간 메일 구독'·'CSV'·'보드에 적용' 버튼 없음(보드로 보기 있음) | 기능 일부 누락 | **기록됨** §6.5 B '⑧ 주간 메일 구독·CSV·보드에 적용은 넣지 않았다(C 로)' → v2.883/2.888 에서 구독·CSV 구현 기록 있음 — 이 화면 캡처엔 없음(저장 필터가 있어야 노출되는 것일 수 있음, 애매) | design-…-SavedFilter-1440.png | app-필터-1440-after.png |
| 7 | AutoIssue | 시안: 설정 서브탭(자동 할당·알림·자동 등록·SLA·자동화 규칙·템플릿) + 자동 등록 매트릭스(부품×장비군 끔/fault/fault+warn) + 만드는 이슈·중복 폭주·장애가 바뀌면·시험 실행 + '다른 알람도 같은 틀로'(6 스위치 '다음 단계') + 자동화 규칙 4 + 리포트 4주. 구현: 설정이 한 장의 긴 페이지(서브탭 없음)에 자동 할당·알림·자동화 규칙(2)·SLA·자동 등록(부품 행 × 드롭다운)·'다른 알림·백업 실패 자동 등록'(체크 9)·템플릿·첨부. 매트릭스 열 ESXi 없음·NIC·SFP 행은 있음 | 구성 다름 | **일부 기록됨** §6.5 D '매트릭스의 ESXi 열·NIC·SFP 행 없다' 는 정정(캡처상 NIC/포트 행은 있고 ESXi 열은 없음 — 기록과 대체로 일치) · 서브탭 없음·'리포트 4주' 패널 없음(리포트는 별도 탭)은 기록 안 됨 | design-…-AutoIssue-1440.png | app-iauto-1440-after.png |
- 판정(2차): 구성·서식 차이 다수, 기능 누락은 '장애 보고서 만들기' 버튼. 상태 줄 정정 필요는 1차와 동일.

### net-path · xfer-ping · real-os — 2차
- net-path '경로 보기'(상대 web-us-0030): 구현은 통신 상태 표 아래에 '경로: A ↔ B' 카드를 붙여 그린다(A/B 끝 점 카드·'읽지 못함' 배지·끝 포트 표·설명 문구). 시안의 8단 번호 구간 선(①~⑧)·구간 표(구간·장비·수신/송신 드롭·에러·판정)·'드롭이 관측된 곳'·24시간 시각 대조 히트맵은 이 목 데이터가 '위치를 못 찾음'(끝 위치 미확정)이라 재현 못 함 → **확인 못 함**. 문구 구성은 README §12 의 '⑭ 경로 추적 계산' 방식과 일치(기록됨). 캡처 shots/net-path/app-Path-1440-after.png.
- xfer-ping Menu(보기 메뉴 3상태·오버 상자 3경우): 코드 주석상 보기 3종은 구현(XferSpeedTool.jsx 798행)이고 1차에서 버튼·오버 확인. 3경우 오버 상자 상태 재현은 못 함 → 확인 못 함.
- real-os NoReport(확인 안 된 VM 사유별 화면): 구현은 별도 보드가 아니라 Summary 의 '확인 출처 막대 + 확인 안 된 사유 보기' 링크 · Guest OS 칩 '확인 안 됨 1,171'로 흡수(GuestOsActual.jsx '원인 미상' 분해 문구는 존재). 시안의 '사유별 무엇을 하면 확인되는가' 4칸 + 원인 미상 분해(vCenter·ESXi·Tools·설정 OS 계열) 화면은 앱 캡처로 확인 못 함.

### cvp-network-features · cvp-config-backup — 2차
- LinkQuality 상세 패널: 코드(CvpLinkQuality.jsx 59행)에서 행의 장비 이름 버튼이 `onOpen`(= CvpTool 의 장비 상세 모달 DeviceModal, 탭 'ports')을 열 뿐 시안의 '표 오른쪽 상세 패널(일별 오류 막대·연결 장비)'은 구현에 없음 → **기능 누락 확정**, 기록 안 됨. 행 클릭 자체는 이름 버튼만 반응.
- Feed 법인 선택: CvpCfgBackup.jsx FeedView(215행~)에 `Select aria-label="법인"` 없음(DevicesView 83행에만 있음) → **누락 확정**(시안 Feed 구획 칩 옆 법인 선택), 기록 안 됨.
- 400 앱: cvp-config-backup 400 은 1차에서 확인(오버플로 0), 나머지 cvp 폴더(network-features/port-map) 400 앱 대조는 시간상 하지 못함 → 확인 못 함. (cvp-port-map 앱 400 은 portmap 오버플로 0 만 확인.)

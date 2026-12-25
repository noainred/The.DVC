# 시안 충실도 점검 — 컨펌된 시안과 다르게 구성된 메뉴 (2026-12-19)

- 요청(사용자 원문): "the dvc 에서 시안과 다르게 구성된 모든 메뉴 찾아" · "시안과 다르게 구성된 모든 메뉴를 새로운 세션에서 찾아"
- 진행 선택: 깊이 **전체 검증** · 병렬 Sonnet 에이전트 **4개**(캡처·1차 대조) — 최종 판정은 메인(Opus)이 스크린샷·코드·README 를 다시 보고 했다.
- 기준: `origin/main` b7d4206b(v3.107.0, 2026-12-19 21:38 KST). 코드는 고치지 않았다(찾기·보고만).
- 배경: 아이실론 OneFS(v3.89.0)가 컨펌 시안과 크게 다르게 구현된 것이 드러났다 — **이 점검에서 대조하지 않았고 '이미 확인됨(다른 세션에서 재작업 중)'** 으로만 둔다.

## 0. 한눈에

| 구분 | 수 |
|---|---|
| 처리한 시안 폴더 | 68 — 그룹 A 16 · B 14 · C 14 · D 24(아트보드 없는 구현 폴더 4 포함). README 가 '구현됨' 이라 적은 것 + 상태 줄은 '대기 · 시안' 인데 실제 구현된 것(§2) |
| 메인이 스크린샷·코드로 **직접 확정한 '기록 안 된 차이'** 가 있는 메뉴 | 17 (§3) |
| 에이전트 판독만 있고 메인이 다시 보지 않은 '기록 안 된 차이' 후보 | §4 표 25줄 |
| 기록된 차이만 있거나 시안대로 | §5 |
| README 상태 줄이 실제와 다른 폴더 | 12 (§2) |
| 제외(컨펌 전 · 설계안 · 제안 · 재작업 중) | §7 |

**가장 큰 발견 두 가지**
1. OneFS 와 같은 유형(시안의 패널 · 버튼 · 표 열 · 요약 칸을 빼고 기록하지 않음)이 **최소 17개 메뉴**에서 확인됐다. 특히 IP 관리 › 대역, 정기 점검 보고(보관함 · 보고서), iDRAC 디스크 이력, Bareos 법인 패널, CVP 위치 찾기, 서버 관리자 비밀번호 일괄 변경, VM 조치 필요 표는 **기능이 빠진 것**이다.
2. 시안 폴더의 **README 상태 줄이 12곳에서 실제와 다르다**(컨펌 대기 · 구현 안 함이라 적혔는데 구현돼 릴리스됨). ssh-access 는 시안을 만든 날 바로 릴리스됐고 README 에 컨펌 기록이 없다 — 컨펌을 받았는지 **확인 못 함**.

## 1. 방법 · 환경 · 한계

- 시안: 폴더의 `*.dc.html` 을 스크래치에 복사해 Chromium(Playwright)으로 1440 · 400 캡처. unpkg 의 react 18.3.1 · react-dom · @babel/standalone 은 `page.route` 로 로컬 파일(web/node_modules · server/src/intro/vendor/babel.min.js)을 대 줬다. `dc-import`(temp-data.js 등)를 쓰는 시안은 `file://` 에서 비어 보여 HTTP 로 다시 찍었다(server-temp · 일부 Narrow).
- 구현: `npm --prefix web run build` 뒤 그룹마다 `DATA_SOURCE=mock AUTH_ENABLED=false` 목 서버(포트 4911~4914 · 설정 폴더 `server/tmp/<그룹>`)를 띄워 같은 폭으로 캡처 · 클릭(탭 · 드로어 · 모달).
- 데이터 넣은 것(전부 `server/tmp/<그룹>` 안 — 소스 무수정): 비밀번호 일괄 변경용 `secrets-policy.json`(암호화 저장) · 데모 Bareos 잡 실행/취소 · 데모 백업 그룹 · 스냅샷 보류 4건 · 베어메탈 폴더 'DB › Oracle RAC' 8대 · 위키 댓글 1건 + 이슈 1건 · 모니터링 대상 3건 · 스프린트 1개 + 이슈 6건 · 비밀번호 회차 1개.
- 판정: 차이마다 README 의 '시안과 달라진 점' · 구현 기록 절과 `docs/rules/*.md` 를 찾아 **기록됨 / 기록 안 됨** 을 나눴다. 데모 숫자 차이는 차이로 세지 않았다.
- **한계(정직)**: 아트보드 약 400장 가운데 상당수를 대조하지 못했다(§6). 오류 · 빈 상태(States) 아트보드는 목 데이터로 대부분 재현이 안 됐다. 400px 앱 대조는 폴더의 절반 정도만 했다. §4 는 에이전트 판독을 메인이 다시 보지 않은 것이라 **오판이 섞여 있을 수 있다**(실제로 1차 보고 중 3건이 오판이었다 — §8).
- 원자료: 폴더별 아트보드 · 차이 · 스크린샷 경로 표는 `docs/design/audit-2026-12-19/raw-*.md`, 메인 판정 기록은 `main-verdicts.md`. 스크린샷은 이 세션의 스크래치(`/tmp/claude-0/s/107299670177/scratchpad/shots/<폴더>/`)에만 있어 **세션이 끝나면 사라진다** — 저장소에는 png 를 넣지 않았다.

## 2. README 상태 줄이 실제와 다른 폴더 (12)

| 시안 폴더 | README 상태 줄 | 실제(근거) |
|---|---|---|
| bareos-precheck | 컨펌됨 — 구현 대기 | v2.891~2.892 구현(145898fe · 01246f8f) · README 에 구현 기록 절 없음 |
| bareos-ui-v2 | 시안 — 컨펌 대기 | v2.860.0 '승인 시안 bareos-ui-v2 1차 구현'(881a0e54) · 같은 README §9 에 1~3차 구현 기록 |
| ssh-access | 시안 — 컨펌 대기(구현 전) | v3.9.0 릴리스(6b3c0cae, 시안 작성 당일) · **컨펌 기록 없음**(§6 '결정이 필요한 것' 이 답 없이 남음) |
| rack-elevation | 시안(컨펌 전 — 구현하지 않음) | v3.31~3.33 1차(95da87d4 · 64b111a2 · e076bf49) · 같은 README §11 · §12 |
| vm-menu | 시안(컨펌 대기) | 같은 README 4~5줄 v3.19.0 · v3.20.0 구현 |
| storage-stale | 시안(컨펌 전 — 구현하지 않았다) | v3.90.0 구현(같은 README 120~127줄 · `docs/rules/storage.md`) |
| os-security | 결정 확정 · 목업 대기(구현 안 함) | v3.78~3.87 구현(같은 README 391~509줄) |
| real-os | 4단계(Summary · Guest OS 화면) 대기 | 같은 README 진행 기록에 v3.71.0(4단계) · v3.73.0(5단계) |
| wiki-issues | 시안 — 컨펌 대기 | 같은 README §6.5 v2.880~2.889 구현 · c5f72b0b · a760dee8 |
| cpu-stability | 설계안 — 구현 없음 | 같은 README §8 '구현 결과(v3.91.0)' · 아트보드 없음 → 화면 대조 안 함 |
| powerscale-inspection | 시안 단계 — 구현하지 않았다 | 'PowerScale 장비 점검' 구현(ba72ae4c · 76410b59) · 아트보드 없음 → 화면 대조 안 함 |
| portal-home | (상태 · 컨펌 · 구현 기록 없음) | README 가 말하는 `Portal Home.dc.html` 이 폴더에 없다 — 상태 불명. 구현(Overview = Executive Briefing · '특수 기능' 메뉴 유지)은 README 서술과 다르다 |

→ 다음 점검의 첫 후보는 이 상태 줄 정정이다(문서만 — 이번 PR 에서는 고치지 않았다: 사용자가 순서를 정할 일).

## 3. 메인이 직접 확정한 '기록 안 된 차이' (17 메뉴)

심각도: **기능 누락**(시안의 동작 · 정보가 화면에서 사라짐) / **구성 다름**(배치 · 칸 구성) / **서식 · 문구**.
근거 스크린샷 이름은 `/tmp/claude-0/s/107299670177/scratchpad/shots/<폴더>/` 아래.

| # | 메뉴(경로) | 시안 폴더 | 기록 안 된 차이 | 심각도 | 근거 |
|---|---|---|---|---|---|
| 1 | IP관리 › 대역 `#/ipam/sheet`(대역 탭) — **대역 부분은 v3.112.0 에서 시안대로 복원**(설계 README §7 · 현황 조치 필요 · 호스트명 · 주기 스캔은 다음 판) | ipam-redesign | 대역 머리 KPI 5칸 · '대역 정책' 버튼 · 목록 칩(80% 이상 · 용도 없음 · 정책 있음) · '주소 맵/대장/시간대별' 전환 · 맵 옆 **선택 주소 패널** · **'빈 주소 N개 — 예약하기' 줄** · 머리 '+ IP 등록 · 예약' · '내보내기' 없음. 맵 색이 VM/물리 서버를 가르지 않는다. 현황의 '조치 필요' 패널 · 호스트명 대조 우측 상세 · 기준 선택 · 주기 스캔 요약 · 편집 패널도 없음(코드 grep 확정 — 그룹 C 2차) | 기능 누락 | design-ipam-redesign-Subnets-1440 ↔ app-sub-1440-after |
| 2 | 정기 점검 보고 › 보관함 `#/tools/periodic-report` | periodic-report | 표의 **'기간' 열 · '전달(메일/채널/공지 · 실패 · 재시도)' 열** 없음, KPI 부제 · '법인 보고 27/28 · 조치 필요' 카드 · 하단 설명 4칸 없음 | 기능 누락 | design-periodic-report-Main-1440 ↔ impl-c0 |
| 3 | 정기 점검 보고 › 보고서 열람 | periodic-report | **목차 칩 9개 · '◀ 직전 회차 보고서' 버튼 · 직전 대비 ▲▼ · 조치 필요 표의 '직전 회차' · '바로가기' 열** 없음(월간 · 직전 회차가 있는 상태로 재확인) | 기능 누락 | design-periodic-report-Report-1440 ↔ impl-rc |
| 4 | iDRAC 디스크 이력(서버) · 디스크 배드 섹터 `#/tools/disk-bad` | idrac-disk-badsector | 서버 화면의 **'슬롯별 발생 시점' 타임라인**(README 30줄에 Main 구성으로 명시) · 수치 4칸 · CSV · '스토리지 계열 전체 보기' 없음(web/src 에 '발생 시점' 0건). 법인 화면 '전체와 견주기' 카드 · 점검 탭 '지난 점검 결과' 없음 | 기능 누락 | design-idrac-disk-badsector-Main-1440 ↔ impl-srv-1440-after |
| 5 | Backup 현황 › Bareos › 법인 `#/tools/bareos-detail` | bareos-ui-v2(+bareos-backup) | 오른쪽 패널: 시안(두 판 모두)의 **동작 줄(지금 백업▾ · 결과 · 로그 · 복원… · 비활성)** · 최근 실행 5건 → 구현은 '운영에서 열기' 한 버튼 + 최근 1건. 선택 바(체크 · 전체 선택 · 반전 · 일괄 백업 · 미등록 등록)도 없음. KPI 7→4 · select 는 v2 시안대로(차이 아님) | 기능 누락 | design-bareos-backup-BareosCorp-1440 ↔ app-bareos-detail-click-1440-after |
| 6 | CVP › 연결 › 위치 찾기 `#/tools/cvp/locate` | cvp-network-features | 'VM → ESXi → 스위치 포트 → VLAN' 흐름 카드 · 찾음 배지 · 포탈 인벤토리 패널 · **'이동 이력 — 최근 30일'** · 노트 없음(ARP 미사용만 README 112 에 기록) | 기능 누락 | design-…-MacLocator-1440 ↔ app-locate-1440-after |
| 7 | 서버 관리자 비밀번호 일괄 변경 › 새 회차 `#/tools/pwrotate` | admin-password-rotation | **'규칙 조합 · 단일 비밀번호의 약점' 경고 상자**(README 216 '화면에 약점을 그대로 적고' — 코드에 '약점' 0건) · 미리보기 표(장비 규칙 검사) · '전체 N대 미리 검사' 없음. 방식 카드 → 라디오, 후보 5칸 → 1칸+더하기. 복잡도 · 시도 상한은 '설정' 탭으로 이동(누락 아님). 진행 · 대상 · 로그인 종합 · VM 폴더 탭의 패널들도 시안보다 적음(그룹 D 2차) | 기능 누락 | design-admin-password-rotation-Rule-1440 ↔ impl-1440-1 |
| 8 | VM › 조치 필요 `#/vms/attention` | vm-screen | 표 머리 **'CSV' · '알림 규칙으로 만들기'** · 행 끝 '상세 · 개체 보기' 없음(1920 캡처로 잘림 아님 확정) | 기능 누락 | design-vm-screen-Attention-1440 ↔ impl-att-1920c |
| 9 | 설정 › 보안 › 서버 접속(키 보안) `#/settings/ssh-access` | ssh-access | 시안 '보호 장치' 카드(두 사람 승인 · 서버 쪽 제한 · 교체 기준 · 알림 · 백업에 키 넣기 · 잠금 해제 방식) · 긴급 조치 3종 중 '서버에서 키 거두기' · '새 키로 교체' 없음(web/src grep 0건). 단 **컨펌 여부 확인 못 함**(§2) | 기능 누락 | design-ssh-access-SshSec-1440 ↔ impl-tab-키보안 |
| 10 | 서버 집중 모니터링 › 비교 `#/tools/focus-mon` | focus-mon | '표로 보기'(README §7 에 명시된 보기) 없음(코드 0건). 프로세스 탭 오른쪽 카드 3 · '서버 대비' 열, 개요 '15분 연장 · 화면 멈춤' 없음(에이전트) | 기능 누락 | design-focus-mon-Compare-1440 ↔ impl-compare-1440 |
| 11 | ⌘K 장비 · 기능 찾기(빈 입력) — 헤더 | inventory-search | 타일 부제 · 경고 타일 · '기능 · 탭' 타일 · **접두 칩 줄** · 예시 상자 · 헤더 '출처 9/9 · 걸린 시간' 없음(타일 11개, 접두는 타일 귀퉁이 글자) | 구성 다름 | design-inventory-search-Empty-1440 ↔ impl-1440-empty |
| 12 | 인프라 자산 주간 메일 `#/tools/asset-mail` | infra-asset-mail | **'나에게 미리 보내기'** 버튼 · '보안 · 크기' 패널 없음, '최근 발송' 표 → 글 3줄, 배치 순서 변경 | 기능 누락 · 구성 다름 | design-infra-asset-mail-Main-1440 ↔ impl-1440 |
| 13 | 위키 댓글 › 이슈로 등록 `#/wiki` | wiki-mention | '본문(자동 — 미리보기)' 상자 · '취소' 버튼 · 메일 상태 칩 줄 · 제목 미리 채움 없음. 등록된 이슈 상세의 본문 인용 · '문서: [[…]]' · '출처' 칸 없음(에이전트 3차) | 구성 다름 | design-wiki-mention-Compose-1440 ↔ impl-1440-compose |
| 14 | 네트워크 › Monitoring 개요 `#/svcmon` | monitoring-autoreg | 머리 '인프라 \| 서비스' 전환 · path/edge/origin/type 변수 칩 · '+ 등록' 없음. 등록 마법사의 종류 트리 · '점검 위치' 열 · 적용 전 전체 화면 미리보기도 축소(에이전트 3차) | 구성 다름 | design-monitoring-autoreg-Dash-1440 ↔ impl-svc-1 |
| 15 | SAN 스토리지 성능 › 어레이 상세 `#/tools/san-storage` | san-storage-perf | 포트 표 23px 가로 스크롤(scroll 646 > client 623) — README §8.1 은 '열 병합으로 고쳤다' 고 적음(기록과 실제 불일치). 400 은 시안 카드 목록 ↔ 표 가로 스크롤 | 서식(기록 불일치) | app-detail-top |
| 16 | Bareos 현황 · 운영 400px · 사전 점검 400px | bareos-ui-v2 · bareos-precheck | README 99줄(v2) · §6(precheck) '400px 은 표 대신 법인 카드 · 운영은 행이 카드' → 구현은 표 가로 스크롤 유지 | 구성 다름 | app-corp-400 · app-summary-400-crop |
| 17 | 아이실론 노드 부하 · 클라이언트 `#/tools/storage-mon`(장비 모달) | isilon-node-load · isilon-node-clients | '표로 보기' · 노드 IP 병기 없음, 노드 드로어에 '재배치 참고' 박스 · 프로토콜 분할 막대 없음(다른 보기에만) — 코드 grep 확정(그룹 A 2차) | 기능 누락 · 서식 | design-isilon-node-*-Main-1440 ↔ app-drawer-1440 |

## 4. 에이전트 판독만 있는 '기록 안 된 차이' 후보 (메인 미재확인)

메인이 스크린샷을 다시 보지 않았다 — 고치기 전에 확인할 것. 자세한 표는 raw 파일.

| 메뉴 · 시안 폴더 | 후보 | raw |
|---|---|---|
| CVP 설정 백업 · cvp-config-backup | 설정의 흐름도 · 가림 규칙 표 9줄 · '보관' 패널, 메인의 '하는 일과 하지 않는 일' 박스, Feed 법인 선택(코드 확정) | C |
| CVP 링크 품질 · 포트 회수 · 광신호 · 토폴로지 · 버전 준수 · cvp-network-features | 한 화면 → 서브탭 분리 · 14일 추이 스파크 · 상세 패널(코드 확정 없음) · GBIC/권고 열 · 권고 단위 표 · 선 색 토글 | C |
| CVP 포트 구성도 · cvp-port-map | 안내 박스 2곳 · 표 열 3개 축소 | C |
| IP 변화 · 알림 규칙 · ipam-alerts-mac-dns | 'DNS 불일치(기록만)' 줄 없음 · 알리지 않을 에이전트 칩 → 글 입력 · IP/이름/MAC 검색 · 에이전트 필터 | C |
| IP관리 400 · ipam-redesign | 현황 'IP 변화' 카드 글자가 세로로 늘어짐 · 'vCenter별' 표 잘림(결함 의심) · 서버 보기 숫자 4칸 · 설정/알림 탭 분리 | C |
| 통신 경로 점검 · net-path | 요약 타일 4 · '양쪽 캡처로 확인' 버튼 | C |
| vCenter 상세 · vcenter-tabs | 포탈 알람 표 종류 · 지속 · 열기 열, 데이터센터 탭 평면 표, 개체 보기 카드 배치, 호스트 개체 보기 머리 버튼, 400 트리 CPU · MEM 잘림 | C |
| 가상화 플랫폼 · virt-platform-menu | Hosts · Vms 가 단일 표 → 트리맵 대시보드(후속 개편, 이 README 미반영) · ⑨ 표 보기 삭제는 vm-menu README 에만 기록 | C |
| 위키 · 이슈 · wiki-issues | 스프린트 보드 4열 → 세로(README '4열') · 백로그 서랍 위치 · '장애 보고서 만들기' 버튼 · 이력 '+n −n' 열 · 템플릿 미리보기 · 이슈 설정 서브탭 | C |
| Bareos 전 화면 · bareos-backup · bareos-precheck | 사전 점검 설정 항목 설명표 · 법인 카드 '설정 →' · 색 이력 사각 | A |
| Bareos 복원 · bareos-ui-v2 | 전체 화면 마법사 · '지금까지 고른 것' 요약 · 데이터스토어 여유 표 · 덮어쓰기/로컬 VMDK 비교 카드 · OTP 6칸 | A |
| SAN 경로 · 트래픽 · san-cvp-traffic | 호스트 상세 '분배 규칙' 4단계 카드 · 스토리지별 막대 차트 · SAN Flow 2×2 → 한 열 · 조닝 체인 그림 | A |
| OS 보안 점검 · os-security | 대상별 체크 · 선택 점검 · 오른쪽 상세, 항목별 영역 묶음 · 분포 막대, 보안 서비스 구성도 · 서비스 표. 미구현 탭 7개(종합 분석 · 로그인 감시 · 위변조 파일 · 로그 분석 · 교차 분석 · 탐지 패턴 · 보안 권고)는 미구현 기록을 못 찾음 — '기록 불명확'(침해 흔적 · 엑셀은 다음 판으로 기록됨) | A |
| Unity 인터페이스 · unity-iface | 전 장비 표 1440 가로 스크롤(1598 > 1139) — 24시간 띠 · WWN 열이 첫 화면 밖(누락 아님) | A |
| 베어메탈 폴더 · bm-folders | '서버 찾아 등록' 조건 패싯 5 → 1 · 질의 토큰 · 폴더 요약 미니 스트립 · 법인 현황 '미분류 보기' · '폴더 구조 복사', 1440 목록 표 가로 넘침, 400 하단 고정 선택 바 없음 | B |
| 베어메탈 드로어 · bm-drawer | 시안에 없는 구역 추가(건강 점수 · 묶음 대비 · 보증 · 이벤트 로그 · 제조사 케이스) — 후속 기능 추정 | B |
| 서버 접속 · server-access | 상단 버튼 4 → 탭 6 · 서버 표 열(접속 방식 · 상태 · 마지막 확인) | B |
| 서버 온도 · server-temp | '센서 상세' 탭 추가 · 셸(포탈 전역 변경) | B |
| 정기 점검 보고 400 · periodic-report | 상단 버튼 2 · 법인 · 기간 select 없음 | D |
| 오프라인 인벤토리 내보내기 · offline-inventory-export | '미리 보기' 버튼 · 'VM 항목 묶음' 선택 · '법인' 열 → '지역' | D |
| VM · 호스트 분석 · vm-insight · host-insight | 'VM 도구 ▾' 드롭다운 → 낱개 탭 · '지금 볼 VM' 위치 | D |
| 현황 지도 · insight-tiles | 대부분 칸에서 값 글이 '…' 로 말줄임(2배 확대 확정) — 값 말줄임 자체는 기록됨, 정도는 기록 안 됨 | D |
| VM 전원 이력 400 · vm-power-calendar | 시안 ④ '월 고르기' 12칸 없음 | D |
| 서비스 인벤토리 · svc-inventory-simplify | 지역 열 기본 펼침(시안 접힘) · 설정 구역 탭식 · 400 기본 진입 '서비스별' | D |
| 공용 카탈로그 400 · common-catalog / 업그레이드 알림 400 · upgrade-reload | KPI 1열 · 알림 위치 | D |

## 5. 기록된 차이만 있거나 시안대로인 것

**시안대로(확인한 범위)**: bareos-cancel(회차 중단 모달 포함) · bareos-errlog(차이 §7 기록 · 서랍 '원문 복사' 위치만 경미) · snapshots · snapshot-holds · gpu-alloc-corp-sheets · bm-san-compare(채택안 ④-A · ④-C 기준) · baremetal · baremetal-hw-xlsx · host-drawer · physical-server · server-cmd · rack-elevation(1차 범위 — §11 에 전부 기록) · ip-scan-hostname · xfer-ping · real-os · real-os-nature · vm-menu(서식만) · common-catalog · portal-svc-status · vm-perf · vm-power-calendar(1440) · settings-menu(서술 기준) · secfeed-bundle(화면 없음이 맞음) · isilon-node-clients-viz(① 연결 그래프) · feature-usage(개요만) · server-menu-rename(이름 변경 — Hypervisor 본문은 후속 시안 host-insight 로 대체) · service-map(후속 svc-inventory-simplify 로 대체 — 기록됨) · upgrade-reload(알림).

**기록된 차이로 판정**: net-path(§12 '시안과 다른 길') · cvp-port-map 일부(§9) · san-storage-perf 대부분(§8) · isilon-node-load 대부분(§8) · unity-iface(§9) · monitoring-autoreg 설정 연동(§10) · os-security 1차 범위 축소(결정 35 · 결정 10).

## 6. 확인 못 한 것

- **상태 · 오류 아트보드(States 계열)** — 목 데이터로 대부분 재현 불가: bareos-errlog · isilon-node-load · san-storage-perf · unity-iface · storage-stale(끊김) · idrac-disk-badsector · ipam-alerts-mac-dns · ip-scan-hostname · cvp-config-backup · host-drawer 끊김 · focus-mon · periodic-report.
- **재현 못 한 화면**: server-access Password 창 · 계층 상태(저장에 본인 OTP 필요 — AUTH_ENABLED=false 목 서버에서 불가) · bareos-errlog 묶음 로그 서랍 · bareos-precheck 중앙 직접 카드 · 메일 본문 · infra-asset-mail 메일 · 엑셀 산출물 · ipam-redesign AlertMail · ExportSheet · net-path '경로 보기' 구간 표 · san-cvp-traffic 경로별 실측 · HostNet CVP 블록 · feature-usage 기능별 · 사용자 탭(사용 기록 0).
- **대조하지 않은 아트보드**: focus-mon(Groups · Metrics · History · DiskIostat · DiskAuditInstall · AccessSetup · States · Narrow · 앱 단위 · 프로세스 상세 · iostat 비교) · vcenter-tabs(ObjectTabs · ObjectNarrow · HostTuning) · wiki-issues(WikiFeatures · IssueFeatures · NarrowWiki · NarrowEpic) · san-cvp-traffic(DataMap · C1-SanAttribIpf · C3 · C4) · bareos-ui-v2(RestoreVerify · RestoreNarrow) · bm-san-compare(States · Narrow) · ssh-access(SshKey · SshUse) · periodic-report(Catalog · BackupTrend · Flow) · admin-password-rotation(Pilot · Flow · AD 연결) · monitoring-autoreg(Improve · ToggleParts · QuickNarrow) · xfer-ping Menu · real-os NoReport.
- **400px 앱 대조를 하지 않은 폴더**: cvp-network-features · cvp-port-map · ip-scan-hostname · ipam-alerts-mac-dns · net-path · xfer-ping · real-os · real-os-nature · wiki-issues · server-temp · rack-elevation · unity-iface.
- **아트보드 없는 구현 폴더의 화면 대조**: cpu-stability · powerscale-inspection(README 서술 대조도 안 함).

## 7. 제외한 시안 폴더와 이유

| 폴더 | 이유 |
|---|---|
| isilon-onefs | 이미 확인됨 — 다른 세션이 재작업 중(이 점검에서 대조하지 않음) |
| bm-feature-proposals | 제안 문서 |
| corp-federation-vcenter · corp-model | 컨펌 전 · 구현하지 않음(아트보드 없음) |
| disk-audit | 시안 — 컨펌 대기 · 관련 구현 커밋 못 찾음 |
| linux-bm-perf | 시안 4차 — 컨펌 대기 |
| multi-process | 원칙만 컨펌 · 구현 없음 |
| storage-capacity-sort | 시안(컨펌 전 — 구현하지 않음) · 설계 커밋만 |
| vm-perf-peak | 시안 · 컨펌 대기 |
| rack-mask-redesign | 1단계 '닫기' 만 구현 — 서버 응답 가림뿐이라 화면 대조 대상 없음(2 · 3단계 화면은 미구현) |
| cpu-stability · powerscale-inspection | 구현됐으나 아트보드 없음(§2) |

## 8. 점검 중 정정한 것

- physical-server '묶기' 토글 '없음' → **오판**: `PhysicalServers.jsx` 276 · 394행에 있고 전 법인 보기에서만 숨는다.
- unity-iface '24시간 띠 · 인터페이스 열 없음' → **오판**: 있다(표 안 가로 스크롤 밖).
- admin-password-rotation '복잡도 · 시도 상한 누락' → **오판**: '설정' 탭(PwSettings.jsx)으로 옮겨져 있다.
- inventory-search 구현 타일 '10개' → 11개.
- 에이전트들의 첫 '목 서버 종료 확인' 은 셸 PID 를 죽여 틀렸다 — 마지막에 메인이 포트 4901 · 4911~4914 무응답 · `src/index.js` 프로세스 0 을 확인했다.

## 9. 이 점검 밖의 결함 후보(별건)

- **위키 언급**: 댓글 맨 앞이 '@계정' 이면 화면은 '언급 1' 인데 서버가 '언급한 사람이 없어 담당자를 정할 수 없습니다' 로 거절했다(그룹 D 1회 재현 · 앞에 글자가 있으면 성공 · 원인 미분리 · 메인 미재현).
- **IP관리 400 현황**: 'IP 변화' 카드 글자 세로 늘어짐 · 표 잘림(§4).

## 10. 진행(고친 것)

| 날짜 | 판 | 메뉴 | 고친 범위 · 남은 것 |
|---|---|---|---|
| 2026-12-20 | v3.112.0 | IP관리 › 대역 | 시안 ② 전부(목록 칩 · 정책/문제 수 · 머리 숫자 5칸 · 대역 정책 · 보기 전환 3개 · VM/물리 색 · 고른 주소 패널 · 빈 주소 예약 · 대장 미리 보기 · 머리줄). 반증으로 v3.5.0 의 목록 예약 · DHCP 집계 결함(범위 계정에 전역 정책)도 함께 정정. **남은 것**: 현황 '조치 필요' · 호스트명 대조 오른쪽 상세 · 주기 스캔 요약/편집 패널 · 시안의 '마지막 스캔 보고' 시각(대역별 값을 주는 응답이 없음) |

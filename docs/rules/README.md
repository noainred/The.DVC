# 영역별 규칙 문서 색인

> 루트 `CLAUDE.md` 가 6,209줄·902KB 까지 자라 매 턴·매 하위 에이전트에 실리던 것을 2026-10-20 에 나눴다.
> 루트에는 요약·사용자 선호·색인만 남고, 영역별 '되돌리지 말 것' 규칙과 버전 기록은 이 폴더에 **원문 그대로** 있다.
> 각 파일 첫머리의 '언제 읽나' 와 목차(원래 루트 행 번호)를 보고 필요한 항목만 읽으면 된다.

| 파일 | 항목 | 다루는 것 | 언제 읽나 |
|---|---:|---|---|
| [perf-db.md](perf-db.md) | 29 | 성능·DB·폴러 규약 | 폴러·DB 모듈·캐시·대량 쓰기·응답 캐시를 새로 만들거나 고칠 때 |
| [common.md](common.md) | 18 | 공통 코드·테스트·문서 규약(numOrNull·주석 제거·TDZ·생성기·의존 방향·릴리스 워크플로) | 테스트·스윕·문서 생성기·릴리스 워크플로를 만질 때 |
| [security-api.md](security-api.md) | 26 | 보안·라우트·외부 API·감사 로그·라이선스 | server/src/routes/ · publicapi · auth · 압축 해제 · CSP |
| [web.md](web.md) | 53 | 웹 화면·메뉴·표·문구 규약 | web/src/ 전반(메뉴·사이드바·표·문구·드롭다운·게시판) |
| [edge.md](edge.md) | 21 | 중앙↔엣지 통신·엣지 로그·통신 점검·토큰 점검·지도·전송 속도·스캔 재개 | server/src/{agent,central,collector,linkcheck,edgelog,portalcheck,commmap,dataflow,devflow,xferspeed}/ |
| [storage.md](storage.md) | 41 | 스토리지 모니터링·증가량·Unity/PowerMax·전력·시리얼 | server/src/storage/ · web/src/views/tools/Storage* · bmstor |
| [sanswitch.md](sanswitch.md) | 22 | SAN 스위치(수집·조닝·사용량·월간 점검) | server/src/sanswitch/ · web/src/views/tools/SanSwitch*·san* |
| [idrac-server.md](idrac-server.md) | 43 | iDRAC·베어메탈 사용률·파트 장애·서버 온도·전력·Overview 서버 수량 | server/src/{idrac,bmusage,partfault,corpusage,power}/ · Overview |
| [vcenter.md](vcenter.md) | 32 | vCenter 점검 기능(VM 구성·호스트·DS·클러스터·라이선스·태그·이벤트·증분 수집·스파이크·실제 설치 OS) | server/src/{vcenter,vcinfo,vmcfg,inventory(실제 OS),vmhygiene,hostcfg,dscfg,clustercfg,corelicense,tags,vmchanges,vmlife,contention,availability,cost,migration,vmseries,vmtrack,snaphist}/ |
| [gpu.md](gpu.md) | 8 | GPU 모니터링(할당·메모리·온도·수집 점검) | server/src/gpu/ · web/src/views/tools/Gpu* |
| [cvp.md](cvp.md) | 27 | Arista CVP 수집·장애·GBIC·Overview | server/src/cvp/ · web/src/views/tools/Cvp*·cvp* |
| [isilon.md](isilon.md) | 7 | 아이실론 디렉터리 사용량·메일 | server/src/isidu/ · web/src/views/tools/Isidu*·isidu* |
| [ipam.md](ipam.md) | 20 | IP 관리(IPMS·대역·스캔·원장·VM DNS) | server/src/{ipam,vmdns}/ · web/src/views/tools/Ipam*·Ipms*·IpScan*·VmDns* |
| [horizon-curuser.md](horizon-curuser.md) | 6 | Horizon 세션·앱 사용·현재 사용자(Windows) | server/src/{horizon,curuser}/ · web/src/views/tools/Horizon*·CurrentUsers* |
| [demo.md](demo.md) | 12 | 데모(mock) 모드·데모 계정 | server/src/mock/ · auth/demoGuest.js |
| [audits.md](audits.md) | 87 | 회차별 점검(감사) 기록 v2.583~v3.87.4(전체 점검 1~135회차 · 새 코드 점검 136~145회차 · 결정 반영 146~151회차 · 전체 소스 점검(Fable) 152~162회차 · 결정 구현 163~165회차 · v3.52 물리서버 디버깅 1~11회차 · 반증 12~16 · 보안 잔여 11-27(2026-11-08 감사 잔여) · v3.78 OS 보안 디버깅 1 · 2회차 · v3.87.1 같은 기능 디버깅 3 ~ 8회차 · v3.87.3 화면 지켜보기 재설계 7 ~ 9회차 포함 — 1.2MB · `grep -n` 으로 해당 절만) | 같은 영역을 다시 점검할 때 — 확정분·남긴 것·작업 방식 교훈 |
| [focusmon.md](focusmon.md) | 17 | 서버 집중 모니터링 — v2.976 반증 · v2.978 CSV 대량 등록 · 일괄 시험 · 다시 연결 · v2.979 구간 평균 · v2.981 프로세스 세부 · v2.982 서버 그룹 · v2.983 수집 부하 · v2.992 카드 아래 줄 원문 · v3.11.0 디스크 점검(배드 섹터 프로그램 · sudo 예외 · 묶어 보기) · v3.12.0 더할 지표 · v3.17.0 자동 설치 · v3.18.0 접속 준비 · v3.54.0 보강(엣지 대상 확인 · 같은 서버 · lost · sudo 판정 · 원격 시한) · v3.58.0 기계 경계 · 합쳐 쓰기 · v3.83.0 제거 · 되돌리기 · 그룹별 쓰기 권한 · 키 가져오기 · RHEL 확인 도구 | server/src/focusmon/ · central/focusMonEdge.js · agent/focusMonWorker.js · web/src/views/tools/FocusMon* |
| [ossec.md](ossec.md) | 8 | OS 보안 점검 — `server/src/ossec/CLAUDE.md` 에서 옮긴 원문(설치 · 제거 · 게스트 출력 · 스크립트 · 설치 안내 · supervisor · id) · 반증 10 ~ 14회차 반영 상세(SSH 거부 판정 · 일곱 도구 · 끝내는 신호 표 · 연결 상한 · 시작 표지 · 멈춤 감시 · 세 도구 한 계정 판정 코어 · 끊긴 출력 판정 · 끊긴 회차 · 수명표 대조 · 범위 알림 조각 · 예외 정리 · 도구 권한) | server/src/ossec/ · routes/api/osSecurity.js · packaging/offline/install.sh · uninstall.sh · web/src/views/tools/OsSecurity* |
| [rack.md](rack.md) | 78 | 랙 실장도 점검 기록(2026-11-26 1~4회차 — 비관리자 가림 규칙 · 화면의 늦은 응답 · 자리표시 태그 · 테스트 공백 · 2026-11-27 칸 목록 투영 · 재료 기록 · 6회차 · 11-28 7회차 — 메모리 몫 · 시리얼 칸 오라클 · 쌍둥이 이름 · 12-01~12-08 8~39회차 · 12-20 40 · 41 · 42 · 43 · 44 · 45 · 46 · 47회차 — 원장 쓰기 번호 · 한 시점 · 지속 503 · 못 읽음 · 서버 목록 재료 공백(엣지는 매칭 법인만) · 데모 표시 서명 · 받아들이기 · 끊김 감지 · 초점 복구 · 고치기 창 잠금 = 쓰기 추적표 · 48회차 이름 정리 = 가림 판정 글자 · 조회 읽기/투영 나눔 · 49회차 공백 갈래 · 엑셀 XML 밖 글자 · 랙 종류 동작 잠금 · 50회차 띄운 IP 나눔 전수 · 빈 글리프 · 되돌리기 대조 값 · 51회차 글자 허용 목록 · 종류 표지 · 가장 새 목록 읽기 · 52회차 글꼴 무관 허용 규칙(양방향 · NFC · 결합 문자) · 목록 읽기 실패 때 받은 목록 · 53회차 결합 문자 연속 상한 · 접은 글 판정 · 구분자 규칙 · 종류 창 잠금 · 54회차 집계 · 미리 채우기 토큰 판정 하나 · 옛 눈 기록을 지금 눈으로 · 상한 식 뒤 보기 · 55회차 지금 눈 변형도 주소 관문 · 접기 조각 잇기(색인 힙) · 집계는 가린 글의 나머지도 · 문구 IPv4 · 56회차 낱말 구간 통째 찾기 · 원문 host 퓨니코드 · id 관문 · 길이 비례 고리 16개 양보 · 접기 꼬리 칸 번호 배열 · 띠 · 창 열기 함수 · 57회차 IDN 사람 꼴 · 걸친 낱말 묶음 · host 갈래 기억 · 공백 마디 관문 · 판 목록 자기 신호 · 58회차 id 갈래 먼저 · 가장자리 눈 꼴 · 사람 꼴 왕복 · 두 세대 기억 · 던짐 결과 모름 · 59회차 안쪽 공백 눈 꼴 · 던진 쓰기 결과 판정 하나(구조 재설계) · 실패 사유 함수 · 세대 상한 · 60회차 전산실 쓰기 하나(다시 읽기까지 잠금 · 구조 재설계) · 종류 쓰기 결과 모름 잠금 · 기억 무게 힙 바이트 · 61회차 잠금의 끝은 화면 자료가 내 쓰기를 담음(창 안 잠금 · 구조 재설계) · 기억은 처음 열쇠 객체로 옮김 · 62회차 되돌리기 성공도 부모 알림이 목록 다시 읽기 앞 · 63회차 가림 집계는 법인마다 표식 대조 · 쓰기 뒤 다시 읽기를 표 + 실제 함수로 · 64회차 가림 집계 재료 한 순간(같은 세대 · 처음부터 다시) · 쓰기 대상 자리 표 · 지운 항목 숨김 · 새 항목은 목록이 담았을 때만 · 65회차 iDRAC 주소 꼴 하나(canonIdracHost) · 되돌리기 숨김(없앤 · 되살린 id) · 가림 집계 다시 읽기는 재료 흡수 없이(재료 순간 · 읽기 순간 + 다 센 뒤 흡수) · 66회차 iDRAC 주소 꼴 규칙(탭 · 스킴 흉내 · 두 읽기 대조 — hostForm.js) · 저장값 쪽 비교 키 하나(savedCarryKey) · 판정 함수는 등록부 복제 없이 · 67회차 스킴 흉내는 낱말 꼴만 · 비정규 IPv4 · 이름 253자 · 키 · 재료는 판정 없는 꼴(canonIdracForm) · 저장값 비교 지름길 · 68회차 빗금 하나 · 빈 이름 거절 · 판정 글 300자 · 결합 문자 연속 · 비정규 IPv4 관리 주소 링크 막음 · 온보딩 비밀번호 버림 안내 · 69회차 중앙 → 엣지 이동은 확인 뒤 삭제(보관) · 엣지는 거부한 행을 다시 봄 · URL 은 판정마다 한 번 · 70회차 엣지 적용 상태(적용 중 · 서명은 끝까지 적용한 판만) · 비밀을 쓰는 쪽마다 승인 · 되살리기 판정 하나 · 사설 주소는 법인끼리 겹침 · 71회차 보관 항목도 센다 · 회차는 접속한 주소의 항목에만 저장 · 72 ~ 76회차 어느 서버인가(`rowIdentity`) · 확인한 접속처의 비밀번호만 · 보내기 직전의 관문 · 누가 맡는가 · 재검증은 본 서버만 · v3.103 랙 사이트 = 정식 데이터센터 · v3.105 장비 → 데이터센터 연결) | server/src/rack/ · routes/api/rack.js · web/src/views/tools/RackTool.jsx·rackView.js |
| [server-security-history.md](server-security-history.md) | 20절 | 서버 보안 감사 조치 기록 | 서버 인증·권한·SSRF·비밀·엣지 수신 코드를 고칠 때 |

## 남기는 방법

1. 교훈은 먼저 **테스트**로 고정한다(소스 스윕·실제 라우터·변이 검증).
2. 한 폴더에만 해당하면 그 폴더의 `CLAUDE.md`(자동 로드), 여러 폴더에 걸치면 이 폴더의 영역 파일 끝에 덧붙인다.
3. 루트 `CLAUDE.md` 에는 버전별 단락을 쌓지 않는다. 같은 실수가 여러 영역에서 재발할 때만 '반복된 교훈' 에 한 줄로.

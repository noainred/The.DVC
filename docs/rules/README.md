# 영역별 규칙 문서 색인

> 루트 `CLAUDE.md` 가 6,209줄·902KB 까지 자라 매 턴·매 하위 에이전트에 실리던 것을 2026-10-20 에 나눴다.
> 루트에는 요약·사용자 선호·색인만 남고, 영역별 '되돌리지 말 것' 규칙과 버전 기록은 이 폴더에 **원문 그대로** 있다.
> 각 파일 첫머리의 '언제 읽나' 와 목차(원래 루트 행 번호)를 보고 필요한 항목만 읽으면 된다.

| 파일 | 항목 | 다루는 것 | 언제 읽나 |
|---|---:|---|---|
| [perf-db.md](perf-db.md) | 29 | 성능·DB·폴러 규약 | 폴러·DB 모듈·캐시·대량 쓰기·응답 캐시를 새로 만들거나 고칠 때 |
| [common.md](common.md) | 19 | 공통 코드·테스트·문서 규약(numOrNull·주석 제거·TDZ·생성기·의존 방향·릴리스 워크플로) | 테스트·스윕·문서 생성기·릴리스 워크플로를 만질 때 |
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
| [audits.md](audits.md) | 88 | 회차별 점검(감사) 기록 v2.583~v3.131.2(전체 점검 1~135회차 · 새 코드 점검 136~145회차 · 결정 반영 146~151회차 · 전체 소스 점검(Fable) 152~162회차 · 결정 구현 163~165회차 · v3.52 물리서버 디버깅 1~11회차 · 반증 12~16 · 보안 잔여 11-27(2026-11-08 감사 잔여) · v3.78 OS 보안 디버깅 1 · 2회차 · v3.87.1 같은 기능 디버깅 3 ~ 8회차 · v3.87.3 화면 지켜보기 재설계 7 ~ 9회차 포함 — 1.2MB · `grep -n` 으로 해당 절만) | 같은 영역을 다시 점검할 때 — 확정분·남긴 것·작업 방식 교훈 |
| [focusmon.md](focusmon.md) | 19 | 서버 집중 모니터링 — v2.976 반증 · v2.978 CSV 대량 등록 · 일괄 시험 · 다시 연결 · v2.979 구간 평균 · v2.981 프로세스 세부 · v2.982 서버 그룹 · v2.983 수집 부하 · v2.992 카드 아래 줄 원문 · v3.11.0 디스크 점검(배드 섹터 프로그램 · sudo 예외 · 묶어 보기) · v3.12.0 더할 지표 · v3.17.0 자동 설치 · v3.18.0 접속 준비 · v3.54.0 보강(엣지 대상 확인 · 같은 서버 · lost · sudo 판정 · 원격 시한) · v3.58.0 기계 경계 · 합쳐 쓰기 · v3.83.0 제거 · 되돌리기 · 그룹별 쓰기 권한 · 키 가져오기 · RHEL 확인 도구 · v3.122.0 디스크 속도 측정 · v3.122.1 로그인 결함 4건(설치 명령 · 비밀번호 만료 · 엣지 다시 연결 · 복사 키 주석 — 반증 1 ~ 6회차 기록) | server/src/focusmon/ · central/focusMonEdge.js · agent/focusMonWorker.js · web/src/views/tools/FocusMon* |
| [ossec.md](ossec.md) | 15 | OS 보안 점검 — `server/src/ossec/CLAUDE.md` 에서 옮긴 원문(설치 · 제거 · 게스트 출력 · 스크립트 · 설치 안내 · supervisor · id · 수명표 · 설정 검증) · 반증 10 ~ 20회차 반영 상세 · 같은 계정의 다른 표기(main v3.131.3) · 회차 장치 × 표기 장부 병합(SSH 거부 판정 대기 · 되보내기 힙 · 퍼지 수집 폴더 · SSH 거부의 게스트 작업 확인 · 계정 SSH 문 · 하루 뒤 선택 내림 · 되보내기 기억 정리 · SSH 거부 판정 · 일곱 도구 · 끝내는 신호 표 · 연결 상한 · 시작 표지 · 멈춤 감시 · 세 도구 한 계정 판정 코어 · 끊긴 출력 판정 · 끊긴 회차 · 수명표 대조 · 범위 알림 조각 · 예외 정리 · 도구 권한) | server/src/ossec/ · routes/api/osSecurity.js · packaging/offline/install.sh · uninstall.sh · web/src/views/tools/OsSecurity* |
| [rack.md](rack.md) | 39 | 랙 실장도 점검 기록(2026-11-26 1~4회차 — 비관리자 가림 규칙 · 화면의 늦은 응답 · 자리표시 태그 · 테스트 공백 · 2026-11-27 칸 목록 투영 · 재료 기록 · 6회차 · 11-28 7회차 — 메모리 몫 · 시리얼 칸 오라클 · 쌍둥이 이름 · 12-01~12-08 8~39회차 — 원장 쓰기 번호 · 한 시점 · 지속 503 · 못 읽음 · 서버 목록 재료 공백(엣지는 매칭 법인만) · 데모 표시 서명 · 받아들이기 · 끊김 감지 · 초점 복구) | server/src/rack/ · routes/api/rack.js · web/src/views/tools/RackTool.jsx·rackView.js |
| [server-security-history.md](server-security-history.md) | 20절 | 서버 보안 감사 조치 기록 | 서버 인증·권한·SSRF·비밀·엣지 수신 코드를 고칠 때 |

## 남기는 방법

1. 교훈은 먼저 **테스트**로 고정한다(소스 스윕·실제 라우터·변이 검증).
2. 한 폴더에만 해당하면 그 폴더의 `CLAUDE.md`(자동 로드), 여러 폴더에 걸치면 이 폴더의 영역 파일 끝에 덧붙인다.
3. 루트 `CLAUDE.md` 에는 버전별 단락을 쌓지 않는다. 같은 실수가 여러 영역에서 재발할 때만 '반복된 교훈' 에 한 줄로.

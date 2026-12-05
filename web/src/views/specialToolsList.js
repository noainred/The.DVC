// 특수 기능(SpecialTools) 도구 정의 — 화면 렌더와 권한 매트릭스 편집이 공유하는 단일 소스.
// k(권한 키의 대상)·label·icon·desc + 플래그(adminOnly/disabled/comingSoon/danger/external).
// aka(선택): **구 명칭·별칭 배열**(v2.508). 이름을 바꾸면 옛 이름으로 검색이 안 되는데(실제 사례:
//   v2.507 '낭비 리소스' → '자원 최적화'), desc 에 옛 이름을 억지로 남기는 대신 여기에 적는다.
//   toolSearch.js 가 k·label·desc·aka·분류명을 함께 본다. **k 는 어떤 경우에도 바꾸지 않는다.**
// external: 이 포탈의 화면이 아니라 다른 포탈을 새 탭으로 여는 항목. 주소는 서버가
// 인증 후에만 내려주므로(`/auth/me` serviceHubUrl), 미설정이면 카드 자체가 나오지 않는다.
export const TOOLS = [
  { k: 'service-hub', icon: '🧰', label: '서비스 허브 (별도 포탈)', desc: '운영 서비스 바로가기 모음 · 링크 상태 점검/추이 · 데이터센터 구성 (새 탭)', external: 'serviceHubUrl' },
  { k: 'aisearch', icon: '🔎', label: 'AI 검색 (자연어)', desc: '자연어로 VM/호스트/IP 검색 · 로컬 LLM' },
  { k: 'insights', icon: '🧠', label: '운영 인사이트', desc: 'VM 라이트사이징 · 클러스터 N+1 여력 · 알람 핫스팟 · GPU 유휴' },
  // v2.592: 상단 메뉴 '인사이트'(FinOps·이상탐지 등 7패널)를 특수 기능으로 옮겼다. 위 'insights'(운영 인사이트)와
  // 다른 화면이다 — 키를 합치면 permissions.json 의 toolsDenied 'insights' 가 엉뚱한 화면을 막는다.
  { k: 'insights-hub', icon: '📊', label: '인사이트', desc: 'FinOps · 이상탐지 · 용량예측 · 보안 · 토폴로지 · 인시던트 · ChatOps — 예전 상단 메뉴의 인사이트', perm: 'insights', aka: ['insights', 'finops', '이상탐지', '용량예측', '인시던트', 'chatops', '상단 인사이트'] },
  { k: 'explore', icon: '🏆', label: '탐색·랭킹', desc: '자원 최다 사용 Top 랭킹(CPU·메모리·디스크·전력) + 상세 스펙 VM 검색 — 리전/vCenter 범위 선택', perm: 'dashboard' },
  { k: 'threats', icon: '🛡️', label: '위협 탐지', desc: '마이닝 의심 · 위험 포트 노출 · EOL OS · 신규 rogue IP · NSX IDS' },
  { k: 'os-security', icon: '🧷', label: 'OS 보안 점검', desc: 'Linux · Windows VM 의 계정 · 원격 접속 · 권한 · 서비스 · 패치 설정을 읽기 전용으로 점검해 점수 · 항목별 실패를 보인다(1차: 높음 항목 · 직접 수집 vCenter) — 별도 보안 서비스가 판정 · 저장', aka: ['보안 점검', '취약점 점검', '설정 점검', 'CIS', 'KISA'] },
  { k: 'secret-scan', icon: '🔐', label: '평문 자격증명 점검', desc: '설정 파일·portal.env·로그·소스에 평문으로 남은 계정정보/토큰/키 탐지(값은 마스킹) · 암호화 저장 전환 안내', adminOnly: true },
  { k: 'codex-check', icon: '🛡️', label: '보안점검', desc: '프로그램 보안·완성도 점검 리포트 — 외부 전수 점검 결과 + 실시간 지표 · Markdown 저장/다운로드', adminOnly: true },
  { k: 'vm-clone', icon: '🧬', label: 'VM 복제(백업)', desc: 'VM 백업 센터 — 스냅샷 시점 복제(무중단) · 법인(엣지)별 실행 · 복원 지점 · 부팅 검증 · 새 VM 으로 복구 · 법인 저장소(ESXi NFS 데이터스토어·엣지 NFS) · 최근 N개 보존', adminOnly: true },
  { k: 'bareos-backup', icon: '💽', label: 'Backup 현황 · Bareos', desc: '포탈에서 고른 VM 을 Bareos VMware 플러그인으로 백업한다 — vCenter·VM 지정(여러 대·폴더 단위) → Bareos 잡 등록 · 지금 실행(Full/Incremental/Differential) · Bareos 스케줄 · 실행 상태·이력·로그 · 복원(원래 VM 덮어쓰기 / 새 VM / FD 로컬 VMDK, OTP 재인증) · 실패 알림 메일 · 단계별 연결 진단 · 트리에 Bareos 배지', aka: ['Bareos VM 백업', 'Bareos', 'bareos', '백업', 'VM backup', 'VM 백업', '이미지 백업', '복원', 'restore', 'Bacula'], adminOnly: true },   // v2.822 Backup 상단 메뉴의 탭 — 이름을 다른 탭과 맞췄다(옛 이름은 aka)
  { k: 'storage-mon', icon: '🗄️', label: '스토리지 모니터링', desc: '글로벌 법인 스토리지 8종(PowerScale/Isilon·PowerStore·Unity·XtremIO·VMAX/PowerMax·VPLEX/Metro Node) 사용량·버전·노드 통합 조회 · 용량 시계열/추이 · 엣지 현지 수집→중앙 집계 · 법인별/타입별 뷰', adminOnly: true },
  // v2.965 — 독립 도구 'PowerScale 장비 점검'(설계 docs/design/powerscale-inspection · 메뉴 '스토리지 › PowerScale 장비 점검'). 조회는 tools + 전체 범위 · 지금 점검 · 설정 · 발송은 전체 범위 관리자.
  { k: 'ps-inspect', icon: '🩺', label: 'PowerScale 장비 점검', aka: ['아이실론 점검', 'Isilon 점검', 'PowerScale 점검', '주간 점검', '장비 점검', '노드 편중', 'Top 10 노드'], desc: '법인별 전체 PowerScale(아이실론) 장비의 주간 점검 20항목(구성 요소 · 구성 · 용량 · 성능 · 데이터 보호 — 정상 · 주의 · 이상 · 확인 불가 · 해당 없음) · 장비별 결과(본 값 · 기준 · 명령 · 근거) · 주간 보고서(메일 · PDF 저장 · CSV · 법인판) · 전 노드 Top 10 사용 노드와 편중 · 점검 주기와 Dell 근거 자료 22건. 명령은 전부 조회 · 엣지 법인은 엣지가 로컬에서 실행', adminOnly: true },
  { k: 'storage-growth', icon: '📈', label: '스토리지 증가량', desc: '임원 보고 형태의 스토리지 증가량 보고서 — 전체/장비별 용량과 1일·1주·1개월·3개월·6개월·1년 증가량 매트릭스 · 증가 단위 GB/TB 전환 · 소진 예상 · 일 단위 추이(기본 5년 보관, 보관 기간 설정 가능)', aka: ['storage-growth', '증가량', '용량 증가', '보고서'], adminOnly: true },
  { k: 'storage-usage', icon: '🧮', label: '스토리지 사용량 보고서', desc: '스토리지 사용량을 일간·주간·월간 표로 — 날짜 행 × 법인 › 장비(Total Usable·Used·Percent) 엑셀형 표가 기본이고 Unity 는 LUN·파일시스템까지 · CSV 2종(표 그대로·행 단위) · 법인별·같은 종류 장비끼리 비교(추이 차트·순위·법인 × 종류) · 정한 요일·시각에 전체 사용량 메일 발송', aka: ['storage-usage', '사용량 보고서', '스토리지 사용량', '주간 사용량', '일간 사용량', 'LUN', '파일시스템', 'CSV', '사용량 메일'], adminOnly: true },
  { k: 'bm-usage', icon: '📟', label: '베어메탈 사용률', desc: 'Physical Server › 구분 › Baremetal(미가상화 물리) 로 분류된 서버만 CPU·메모리·디스크·네트워크·HBA 사용률을 수집한다 — 법인 단위로 켜고, OS 계정(베어메탈 스토리지 등록부)이 있으면 다섯 지표 전부, iDRAC 텔레메트리만 있으면 CPU·메모리·I/O. 원시 표본과 하루 단위 롤업(평균·최대)을 함께 보관해 장기 추세를 본다', aka: ['bmusage', '베어메탈 사용률', 'baremetal usage', '물리서버 사용률', 'CPU 사용률', 'HBA 사용률', '미가상화'], adminOnly: false },
  { k: 'focus-mon', icon: '🔬', label: '서버 집중 모니터링', desc: '중앙·엣지에 연결된 리눅스 서버(RHEL 7.8 기준) 최대 20대를 IP·SSH 키 로그인으로 붙어 CPU·메모리·네트워크(본딩·인터페이스별)·디스크(전체·디스크·파티션별 iostat -x -m 13열)·CPU 상위 30 프로세스를 2초 단위로 실시간 수집하고 차트로 비교한다. 수집한 값은 DB 에 30일 남아 1·5·10·30분 구간 단위로 되돌아볼 수 있다(베어메탈 사용률 안의 ‘집중 모니터링’ 과는 다른 화면 — v2.977 에 메뉴 이름을 ‘서버 집중 모니터링’ 으로 바꿨다)', aka: ['집중 모니터링', 'focus monitor', 'focus-mon', '실시간 성능', '서버 성능 비교', 'iostat', 'iostat 비교', 'top 프로세스', '프로세스 CPU', '본딩 사용률', 'bond', '디스크 지연', 'await', 'RHEL', '리눅스 서버 모니터링'], adminOnly: true },
  { k: 'power-total', icon: '⚡', label: '전체 소비 전력', desc: '서버(iDRAC 실측)·네트워크(CVP PSU 입력 전력)·스토리지(Unity 전원공급장치) 소비 전력을 한 곳에 합산한다 — 법인별 합계와 장비 목록, 못 읽은 장비·수집 경로가 없는 장비 수를 함께 밝힌다(0 W 로 채우지 않는다)', aka: ['소비 전력', '전력 합계', '전체 전력', 'power total', '전력 사용량', 'kW'], adminOnly: false },
  { k: 'corp-usage', icon: '📊', label: '법인별 서버 사용량', desc: '법인별(전체·다빈치·IRS)로 서버 전체·물리 서버·가상화 서버의 CPU·메모리 사용량을 한 페이지에 합산한다 — 서버마다 사용률 × 용량으로 사용량을 더한 가중 사용률이고, 물리는 iDRAC·OS 값, 가상화는 iDRAC 값(ESXi 수집을 켠 경우) 또는 vCenter 값이며 출처와 합계에서 뺀 서버 수를 함께 밝힌다', aka: ['법인 사용량', '서버 사용량', 'CPU 메모리 사용량', '가상화 사용량', '물리서버 사용량', 'corp usage', 'IRS', '다빈치'], adminOnly: false },
  // v2.994 이름 '물리서버 폴더' → 'Bare Metal Server'(사용자 요청 — 도구 키 그대로 · 옛 이름은 aka). v2.984 물리서버 폴더(설계 docs/design/bm-folders · 사용자 '기본값대로 구현') — 조회는 tools + 범위, 쓰기는 법인 쓰기 범위 · 전 법인 규칙은 전체 범위 관리자.
  { k: 'bm-folders', icon: '📁', label: 'Bare Metal Server', desc: 'iDRAC 으로 인식된 물리서버(베어메탈)를 법인 › 폴더에 등록해 서비스별로 묶어 본다 — vCenter 의 호스트 ↔ 클러스터처럼 한 서버는 한 폴더 · 글자가 들어간 서버를 찾아 한 번에 등록(전 법인 · 엣지 · 수집 서버가 보고한 서버 포함 · ESXi 호스트는 고를 때만) · 폴더별 상태 · CPU · 메모리 · 전력 · 부품 장애 · 미분류 묶음 · 자동 규칙(꺼진 채 시작) · CSV', aka: ['물리서버 폴더', '물리 서버 폴더', '베어메탈 폴더', '서버 폴더', '서버 분류', '서비스별 분류', '물리서버 분류', 'baremetal folder', '서버 그룹'], adminOnly: false },
  { k: 'svc-inventory', icon: '🧩', label: '서비스 인벤토리', desc: 'VM(vCenter)과 베어메탈(iDRAC)을 서비스 단위로 통합 관리한다 — 서비스별(전 법인) 커버리지 매트릭스·법인별 투입 자원(vCPU·메모리·스토리지 할당) · 법인 › 폴더 › 서비스 트리 · 소속은 고정 → vCenter 폴더 규칙 → 스캔 엔트리 라벨 → 태그 → 이름 규칙 순 · 미지정은 출처별 묶음으로 한 번에 연결 · ESXi 호스트는 서비스 VM 이 올라간 영향 호스트로 파생 · 드리프트·유령 키 검토', aka: ['서비스 맵', 'service map', 'service inventory', '서비스별 서버', '서비스별 인프라', '전역 서비스', '커버리지 매트릭스', 'VM 베어메탈 통합'], adminOnly: false },
  { k: 'link-check', icon: '🔗', label: '통신 점검', desc: '중앙 포탈과 엣지 포탈 사이의 모든 통신을 단계별(DNS → TCP → TLS → HTTP → 인증 → 정체)로 재서 어디서 막혔는지 기록한다 — 점검 대상은 등록된 수집 서버·vCenter에서 자동으로 뽑고, 중앙이 잴 수 없는 방향(엣지→중앙 push·설정 pull·엣지→vCenter·엣지↔엣지)은 엣지가 재서 올린다. 실패와 상태 변화는 인증서 만료일·응답 조각까지 남겨 이슈 분석 자료로 쓴다', aka: ['linkcheck', '통신 점검', '통신 테스트', 'link check', '엣지 통신', '중앙 엣지 통신', '연결 점검', '도달성', 'reachability', '엣지간 통신'], adminOnly: true },
  { k: 'comm-map', icon: '🕸️', label: '통신 지도', desc: '중앙 포탈과 엣지(수집 서버)의 통신을 라디얼 그래프로 본다 — 가운데 중앙, 안쪽 링에 엣지(상태색), 바깥 링에 각 엣지가 위임받은 vCenter·스토리지·SAN·PDU. 허브↔엣지 선은 중앙→엣지 pull 과 엣지→중앙 push 두 가닥이고 마지막 두 조회 사이에 관측된 통신에만 점이 흐른다. 노드를 누르면 사유·조치·수신 통계·통신 점검 결과가 나온다', aka: ['commmap', '통신 지도', '통신 시각화', '엣지 지도', 'comm map', 'topology', '토폴로지', '중앙 엣지 그래프', '라디얼'], adminOnly: true },
  { k: 'xfer-speed', icon: '📶', label: '법인 간 전송 속도', desc: '메인 포탈과 각 엣지(법인) 사이에 무작위 10MB 를 30분마다 주고받아 실제 전송 속도를 잰다(↓ 엣지→메인 · ↑ 메인→엣지). 법인별 최신값·평소(7일 중앙값) 대비·최근 24시간·시간대별 히트맵·실패 원인을 보여 주고, 법인을 누르면 24시간~1년 추이와 측정 기록이 나온다. 기본 꺼짐 — 켜면 회선을 실제로 쓴다', aka: ['xferspeed', '전송 속도', '전송속도', '대역폭', 'bandwidth', 'throughput', '처리량', '회선 속도', '법인간 속도', '속도 측정', 'speed test', '스피드 테스트'], adminOnly: true },
  // 포탈 서비스 상태 모니터링(설계 docs/design/portal-svc-status · 사용자 '기본값대로 구현') — 응답에 전 법인 엣지 · 장비 주소:포트가 실려 조회 · 설정 모두 관리자 + 전체 범위(서버 집행과 같다).
  { k: 'svc-status', icon: '🚦', label: '포탈 서비스 상태 모니터링', desc: '포탈에 등록된 엣지 포탈 · vCenter · CVP · 스토리지를 등록부에서 자동으로 대상에 올려 등록된 주소:포트(포트 포워딩 포함)로 TCP 연결을 재고 정상 · 지연 · 끊김 · 못 잼으로 보여 준다 — 장비 건강이 아니라 포탈이 그 포트에 닿는지를 본다', aka: ['포탈 서비스', '서비스 상태', '포트 모니터링', '포트 감시', 'port monitor', 'TCP 감시', '포트 포워딩'], adminOnly: true },
  { k: 'data-flow', icon: '🔀', label: '데이터 흐름 지도', desc: '포탈 사이를 오가는 모든 경로(엣지→중앙 push·pull·작업 인출·결과 회신, 중앙→엣지 호출)를 노드 그래프로 본다 — 왼쪽 데이터 종류(인벤토리·iDRAC·GPU·전력·스토리지·SAN·장애 감시·사용자·운영 작업·등록), 가운데 경로 버스(눈금 1개 = 실제 라우터에 선언된 경로 1개), 오른쪽 엣지. 선은 기록이 있는 연결만 그리고 실패·낡음을 색으로 구분한다. 엣지 안의 수집 상태는 누를 때만 가져온다', aka: ['dataflow', '데이터 흐름', '데이터 플로우', 'data flow', 'push pull', '경로 지도', '노드 그래프'], adminOnly: true },
  { k: 'device-flow', icon: '🧭', label: '3단 지도(장비 → 엣지 → 메인)', desc: '장비·엣지·메인 포탈을 세 칸으로 본다 — 왼쪽은 엣지마다 붙은 장비를 종류별 묶음(vCenter·iDRAC·스토리지·SAN·PDU)으로, 가운데는 엣지, 오른쪽은 메인. 엣지와 메인 사이 선은 방향 넷(올림·가져감·메인이 가져옴·메인이 보냄) 중 가장 나쁜 상태로 칠하고, 묶음을 누르면 장비 목록이 펼쳐진다. 메인이 직접 수집하는 장비와 어느 엣지에도 붙일 수 없는 장비도 따로 보인다', aka: ['device flow', '3단 지도', '장비 엣지 메인', '장비-엣지-메인', 'edge main', '엣지 메인 통신', '3단계'], adminOnly: true },
  { k: 'portal-check', icon: '🧪', label: '포탈 점검', desc: '중앙 포탈과 엣지 포탈의 설정이 실제로 맞물려 있는지 점검한다 — 첫 항목은 토큰 점검: 등록된 모든 엣지·수집 서버의 토큰을 모아 중복(서로 다른 엣지가 같은 값, 수집 토큰이 중앙 토큰과 같음)을 찾고, 중앙에 저장된 값으로 실제로 통신해 보고, 엣지가 저장하고 있는 값과 같은지 확인한다. 토큰 값은 화면에 나오지 않는다(sha256 앞 8자 지문과 길이만). 둘째 인벤토리 점검(위임 vCenter push 수신 여부), 셋째 아키텍처 점검(이 서버가 자기 라우트 게이트·도구 매핑·카탈로그·엣지 로그 표·BIG_JSON·DB·설정 파일·import 그래프의 정합을 스스로 본다 — 못 읽은 항목은 정상이 아니라 확인 불가)', aka: ['portalcheck', '포탈 점검', '토큰 점검', 'token check', '토큰 중복', '토큰 불일치', '수집 토큰', 'CENTRAL_TOKEN', 'COLLECTOR_TOKEN', '엣지 토큰', '인벤토리 점검', '아키텍처 점검', 'arch check', '라우트 게이트', '정합 점검'], adminOnly: true },
  // v2.827(사용자 요청 "토큰 맞추는 독립적인 메뉴 · 기존 메뉴에서 추출해서 공통 메뉴로"): 설정 › 수집 서버 하위 탭(v2.825)에서 꺼내 독립 도구로.
  //   공통 메뉴(topMenu.js 설정 그룹)의 항목이기도 하다. 화면 EdgeTokenSync.jsx · API 는 /admin/collectors·/admin/central/*(adminOnly·fleetOnly) 그대로.
  { k: 'edge-tokens', icon: '🔑', label: '엣지 토큰 맞추기', desc: '등록된 엣지(수집 서버) 전체의 개별 central 토큰 상태(개별 토큰 사용 / 발급됨·사용 기록 없음 / 공유 토큰)와 엣지 판을 한 표로 보고, 공유 토큰 엣지는 그 자리에서 자동 적용(발급 → 엣지 전달 → 중앙 확인 → 배포 기록 맞춤 · 옛 판 엣지는 업그레이드 뒤 적용) · 전 엣지의 자동 적용 작업 기록. 토큰 값은 화면에 나오지 않는다(지문만).', adminOnly: true, aka: ['토큰 맞추기', '개별 토큰 자동 적용', '개별 central 토큰', '엣지 토큰'] },
  { k: 'edge-log', icon: '📜', label: '엣지 로그 · 진행상태', desc: '각 엣지(수집 서버) 포탈의 콘솔 로그와 폴러 진행상태를 중앙에서 그때그때 당겨서 본다 — 수집·push·pull 워커가 지금 무엇을 하고 있는지, 마지막 성공·실패가 언제였는지. 중앙이 엣지에 닿지 못하면 요청만 남기고 엣지가 스스로 인출해 회신한다(inbound 가 막힌 법인도 동작). 비밀번호·토큰은 엣지에서 가린 뒤 보낸다', aka: ['edgelog', '엣지 로그', 'edge log', '수집 서버 로그', '진행상태', '워커 상태'], adminOnly: true },
  { k: 'part-faults', icon: '🔧', label: '파트 장애(부품)', desc: '서버(iDRAC)·스토리지의 부품 단위 장애를 한 곳에서 — PSU·디스크·메모리(DIMM)·팬·CPU·컨트롤러·노드/SP·배터리. 상태가 바뀐 순간만 DB 에 남기고(열림/변화/해소) 발생 시 알림 발송 · 확인 불가(unknown)와 빈 슬롯(absent)을 정상에도 장애에도 넣지 않고 따로 표시 · 엣지가 현지에서 판정해 장애만 중앙으로 push', aka: ['part-fault', '부품 장애', '하드웨어 장애', 'PSU', 'DIMM', '디스크 장애', 'FRU'], adminOnly: true },
  // v3.8.0 — iDRAC Lifecycle 로그의 디스크 배드 섹터 계열 기록(PDR46·47·63·64·54·59·57). 조회는 tools 권한 + 범위 계정은 자기 법인만(adminOnly 아님 — 서버 집행과 같다).
  { k: 'disk-bad', icon: '💽', label: '디스크 배드 섹터 분석', desc: '전 법인 서버의 iDRAC Lifecycle 로그에서 디스크 배드 섹터 기록(복구 불가 · PDR54 · PDR59 · PDR57)을 찾아 그 디스크를 아직 쓰는지(시리얼 · 로그 근거와 함께), 국가 · 법인별 · 모델별 빈도 · 월별 추이를 본다 · 전체 / 법인별 / 서버 1대 점검 · 6시간 자동 점검(새 로그만) · 새 기록 메일 · 판정마다 판단 근거와 Dell 문서 출처', aka: ['bad sector', '배드 섹터', '배드섹터', 'PDR46', 'PDR54', 'lifecycle log', 'LC 로그', '디스크 이력', 'media error'] },
  { k: 'serial-lookup', icon: '🔎', label: '시리얼 조회', desc: '등록·수집된 모든 장비의 시리얼을 한 번에 검색 — 서버(iDRAC) 섀시와 부품(PSU·디스크·메모리·NIC) · OME 장비 · ESXi 호스트 · 스토리지 어레이 · SAN 스위치(섀시·PSU·SFP) · 엣지 베어메탈 · 대소문자와 :·- 무시 부분 일치 · CSV 내보내기', adminOnly: true },
  // 랙 실장도(설계 docs/design/rack-elevation) — 법인 › 데이터센터 › 전산실 › 랙의 U 단위 배치 원장(중앙). 조회는 tools + 법인 범위(adminOnly 아님 — 서버 집행과 같다) · 편집은 관리자만(서버 집행).
  { k: 'rack', icon: '🗄️', label: '랙 실장도', desc: '데이터센터 › 전산실 › 랙의 U 단위 장비 배치(전면 · 후면) · 서버는 서비스 태그로 iDRAC 정보와 연결(상태 · 부품 · 관리 주소) · 미배치 서버 · 랙 종류(40 · 42 · 45 · 48U) · 관리자 끌어 놓기 편집(겹침 · 범위 검사 · 동시 편집 충돌 감지 · 변경 이력) · 엑셀 실장도 내보내기' },
  { k: 'pdu', icon: '🔌', label: 'PDU 정보', desc: 'APC Rack PDU 2G(rpdu2g) — 전력(kW·누적 kWh·피상·역률) · 뱅크/상별 전류 · 온도·습도. 데이지체인 PDU 대수와 환경 센서 개수를 자동 탐지 · 엣지 현지 수집→중앙 집계 · 수집 주기 중앙 배포 · CSV 일괄 등록/수정 · 전용 시계열 DB', adminOnly: true },
  { k: 'san-switch', icon: '🔗', label: 'SAN 스위치 모니터링', desc: 'Brocade(Fabric OS) FC 스위치·디렉터 전 모델 — 포트별 상태·속도·연결 장비·에러 카운터·SFP 광레벨(Tx/Rx dBm) · 포트 용량(라이선스/사용중/여유, POD 미라이선스 제외) · SSH CLI 또는 REST(FOS 8.2.1+) · 엣지 현지 수집→중앙 집계 · 법인별 필터', adminOnly: true },
  // v2.608 — Arista CloudVision(CVP) 에 등록된 네트워크 스위치를 읽는다(엣지 위임 또는 중앙 직접). adminOnly 아님 — 조회는 tools + 전체 범위.
  // v2.948 — 독립 도구 'SAN 스토리지 성능'(설계 docs/design/san-storage-perf · 메뉴 '스토리지 › SAN 스토리지 성능'). 조회 게이트는 san-switch 와 같다(tools + 전체 범위).
  { k: 'san-storage', icon: '📈', label: 'SAN 스토리지 성능', aka: ['SAN 스토리지', '디렉터 성능', '컨트롤러 성능', 'SAN storage', '스토리지 사용량 분석'], desc: 'SAN 스위치 portperfshow 표본을 스토리지 어레이 → 디렉터(PowerMax FA) · 컨트롤러(PowerStore Node · Unity SP) → 포트로 묶어 지금 처리량 · 회선 사용률 · 24시간 평균/피크 · 7일 대비 · 1년 트렌드를 본다 · 편중 · 팹 비대칭 · 회선 포화 점검(정상 · 주의 · 이상 · 확인 불가) · 관리자 분류 · 디렉터 매핑 · 포트 이름 CSV · 어레이 측 busy% · IOPS 는 다음 판', adminOnly: true },
  { k: 'san-flow', icon: '🔬', label: 'SAN 플로우 모니터 (Flow Vision)', aka: ['Flow Vision', 'Fabric Vision', '플로우 비전', '플로우'], desc: 'Brocade Fabric Vision 라이선스가 있는 스위치에 포탈이 호스트 HBA ↔ 스토리지 타깃 플로우(dvc_ 접두)를 만들어 장비가 센 실측 전송량을 읽는다 · 라이선스 · 계정 확인 · 스위치 상한(128 · 디렉터 512) 안에서만 · 만들기 · 지우기는 OTP 재인증 · 사람이 만든 플로우는 보여 주기만 · 엣지 법인은 엣지가 대행', adminOnly: true },
  { k: 'cvp', icon: '🛰️', label: 'Arista CloudVision (CVP)', aka: ['CloudVision', 'Arista', 'CVP', '아리스타'], desc: 'CVP 에 등록된 Arista 네트워크 스위치 — 인벤토리·EOS 버전·장애 파트(전원·팬·온도·트랜시버)·포트 구성·포트 사용량 추이·BGP 피어 요약 · 엣지 현지 수집→중앙 집계 또는 중앙 직접 · 토큰/ID·비밀번호 인증' },
  { k: 'relaytopo', icon: '🗺️', label: '중계 토폴로지 (HAProxy 구성)', desc: 'Main – Edge DVC – IRS 구조를 표로 입력(스프레드시트 붙여넣기 · CSV/JSON 가져오기·내보내기 · 노드별 SSH ID/비밀번호/키) → 필요한 서비스(IRS 포탈 4068 · IRS SSH 4067 · IRS vCenter 4066 · Edge vCenter 4065 · HQ 4001 …)를 중계 엣지 HAProxy 관리 블록으로 생성·검증(haproxy -c)·적용(백업·reload·롤백) · 입력 표 자체 오류 점검(중복 IP·self-loop·수집 서버 누락) · 각 노드에 SSH 로 실제 haproxy.cfg/서비스/리스너/portal.env 를 가져와 표로 대조하고 오류·해결책 제시 · 2D/3D 토폴로지 그래픽', adminOnly: true },
  { k: 'relaycheck', icon: '🛣️', label: 'HAProxy 경로 점검', desc: '중앙 → 중계 엣지(Edge DVC) HAProxy 포워딩 포트(4000 자기 포탈 · 4065 자기 vCenter · 4066 IRS vCenter · 4067 IRS SSH · 4068 IRS 포탈 · 4001 HQ 포탈)를 주기 점검 — TCP → 프로토콜(SSH 배너/TLS·HTTP/포탈 ping) → 정체 대조(IRS 포트가 중계 엣지 자신으로 되돌아오는지, HQ 포트가 이 중앙에 닿는지). 연속 실패 시 알림 채널 발화·복구 알림, 실패 행에 원인 후보·조치 순서·haproxy.cfg 예시 제시. 호스트는 수집 서버 URL 에서 자동, 포트 프로파일·수동 호스트 편집 가능.', adminOnly: true },
  { k: 'credentials', icon: '🔑', label: '통합 계정 관리', desc: 'RMA 가 엣지 망 안의 서버에 SSH 로 점검·명령을 실행할 때 쓰는 계정을 한 곳에서 관리 — ID/비밀번호 또는 SSH 개인키(+패스프레이즈) 선택 · 봉인 저장(secretVault) · 비밀 값 무반환(지문만) · 법인/대상 호스트 사용 범위 · 변경 시 OTP 재인증 · 사용 감사 · 브로커 1회 전달(엣지 메모리에서만 사용)', adminOnly: true },
  { k: 'rma', icon: '🖥️', label: '원격 명령 실행 (RMA)', desc: '엣지 서버의 별도 프로세스(vmware-portal-rma@인스턴스)가 중앙을 롱폴해 프리셋 명령(서비스 상태/로그/재시작·df·free·ping·traceroute·포트 확인 등)을 실행하고 결과 회신 · 법인당 다중 인스턴스(한 서버 여러 프로세스/여러 서버) · 분배 방식 Active-Active/부하 분산/Active-Backup 선택 · 법인별 서명 비밀번호 · SSH 원격 배포 · 감사로그', adminOnly: true },
  { k: 'server-info', icon: '🧾', label: '서버 정보', desc: '등록된 서버(Linux · Windows)의 OS · 제조사 · 모델 · CPU · 메모리 · 디스크 · 파일시스템을 누를 때만 읽기 전용으로 읽기 — 계정은 설정 › 보안 › 서버 접속(SSH · Windows)이 정한다 · sudo 없음(권한이 필요한 칸은 ‘못 읽음 · 권한’)', adminOnly: true },
  { k: 'server-cmd', icon: '⌨️', label: '서버 명령 실행', desc: '등록된 서버(Linux · Windows)에 정해 둔 확인 명령(가동 시간 · 디스크 · 프로세스 · 네트워크 · 서비스 상태 · 로그 등 — 목록은 화면이 서버에서 받는다)을 누를 때만 돌리고 출력을 보기 — 읽기 전용 · sudo 없음 · 명령 글자를 넣는 칸 없음 · 출력은 저장하지 않음 · 공통 계정 · 키는 ‘서버 명령 실행’ 을 직접 켜야 씀(서버에 따로 정한 비밀번호는 그대로)', adminOnly: true },
  { k: 'bm-storage', icon: '💽', label: '베어메탈 스토리지', desc: '서버 SSH(df)로 로컬 디스크 마운트 포인트 용량 수집 · 서버/그룹/전체 합산(총·사용·가용) · 사용자 지정 주기 · 엣지 위임(중앙→엣지 PUSH) · SAN 비교(VMAX·PowerMax 용량 사용률·전송 속도 · 법인별 · 장비별 평균/피크 차트) · 비교 세트(SAN 어레이·베어메탈 서버·그룹·법인 합계를 2~4개 섞어 전송 속도·IOPS·응답 시간·바쁨·용량 비교 · 기준 대비 배율)', adminOnly: true },
  { k: 'vm-track', icon: '📈', label: 'VM 수량 추이', desc: 'vCenter별 매일 00시·12시 VM 수 스냅샷(전용 DB) · 전체·단위 vCenter 추이 차트 · 증감 클릭 시 생성·삭제 VM 과 클러스터·호스트·데이터스토어 확인' },
  { k: 'storage-track', icon: '💾', label: '스토리지 사용량 추이', desc: 'vCenter 데이터스토어 용량·사용량·사용률 매일 00시·12시 추이(VM 수량 추이와 같은 스냅샷) · vCenter별 현재/증감 표 · 데이터스토어별 개별 추이(선택 차트 + 기간 증감 상위) · 일평균 증가량과 가용 소진 예상(선형 추정) · 증감 클릭 시 변화 데이터스토어 상세' },
  { k: 'vmfinder', icon: '🧭', label: 'VM 정밀 검색 / 유휴 VM', desc: '다수 vCenter·폴더·클러스터·풀 + 조건 · 1일/1주 평균 CPU로 미사용 VM' },
  { k: 'deepsearch', icon: '🔭', label: '심층 검색', desc: '게이트웨이·서브넷·GPU·OS 등 다조건 + 게스트 탐침(GPU드라이버·프로세스) · 전체/복수 vCenter' },
  { k: 'capacity', icon: '📈', label: '용량 리포트', desc: '클러스터별 여유·오버커밋·수용여력 · 디스크 트렌드(할당·사용·회수 가능) · 전체/법인별' },
  // 이름 변경 이력(사용자 요청): v2.507 '낭비 리소스' → '자원 최적화 (CPU/Memory/Disk)',
  //   v2.508 → 'Optimization'. 키 `waste` 는 세 번 모두 유지했다 — 권한 매트릭스의 toolsDenied 값·
  //   딥링크 `#/tools/waste`·서버 매핑(auth/toolAccess.js)이 이 문자열이라, 바꾸면 각 법인이 저장해 둔
  //   거부 설정과 사용자 북마크가 조용히 깨진다.
  //   옛 이름은 전부 `aka` 에 남긴다 — 그래야 예전 이름으로 찾던 사용자가 기능을 잃지 않는다.
  { k: 'waste', icon: '♻️', label: 'Optimization', aka: ['자원 최적화', '자원 최적화 (CPU/Memory/Disk)', '낭비 리소스', '낭비 자원', '최적화'], desc: 'CPU·메모리 과할당(할당 vs 실사용 추이 · 감축 근거 리포트) · 전원 꺼진 VM · 스냅샷 · thin 회수가능 · Tools 미실행 — 낭비 자원 회수' },
  // v2.660 — 사용자 제공 핸드오프(design_handoff_idrac_trend). 주 API 가 /api/admin/idrac/*(adminOnly)라 adminOnly.
  { k: 'idrac-trend', icon: '📈', label: 'Infra Observability', desc: '성능 지표 — CPU 사용률 · CPU/GPU 온도 · 소비 전력을 한 차트로 — 법인 → 데이터센터(iDRAC 스캔 대역) → 서버 · 1시간~1년·기간 지정 · 서비스태그로 ESXi/베어메탈 판별 후 상세 · CSV(단일 서버/데이터센터 전체)', aka: ['iDRAC 통합 추이', 'iDRAC 추이', '성능 지표', '성능지표', 'GPU 온도 차트', 'CPU 온도', '소비 전력 추이', '서버 추이', 'idrac trend'], adminOnly: true },
  { k: 'esxitemp', icon: '🌡️', label: '서버 온도', desc: 'iDRAC/ESXi 수집 온도 — 물리·가상화 구분, 법인별 평균, 5년 추이' },
  { k: 'forecast', icon: '🔮', label: '용량 추세/예측', desc: '데이터스토어 증가율·가득 찰 예상일' },
  { k: 'dsusage', icon: '💽', label: 'vCenter별 스토리지', desc: 'DataCenter/vCenter별 데이터스토어 연결 현황 · 가용/전체 용량' },
  { k: 'guestos', icon: '🐧', label: 'Guest OS 종류/버전', desc: 'OS·버전별 VM 수 · 전체/법인별 · 검색' },
  // v2.520 — 게스트 계정 없이(사용자 결정 "Guestos 계정 없이") 게스트가 스스로 발행한
  // `guestinfo.curuser.*` 를 vCenter 구성에서 읽는다. `aka` 는 옛/다른 이름으로도 찾게 한다.
  { k: 'curuser', icon: '👥', label: '현재 사용자', desc: '지정 폴더의 Windows 서버에 로그인한 사용자 수 · 전체/법인(vCenter)별 · 같은 계정이 여러 서버에 있으면 1명 · 활성/연결끊김 구분 · 10분 주기 DB 저장·추이 · 게스트 계정 불필요(VMware Tools 발행값 읽기)', aka: ['로그인 사용자', '접속자', 'quser', 'rdp 사용자', 'current users'] },
  // v2.613(CATALOG2613-01): 아래 adminOnly 5개(real-os·portaldb·serveranalysis·nic-speed·nic-models)는 주 API 가 `/api/admin/*`
  //   (역할 admin)인데 플래그가 없어 viewer 에게 '열 수 있는 카드' 로 보였다(열면 403). 플래그는 docs/API.md 게이트 열과 대조한다
  //   (web/src/views/audit2613a.test.js). shutdown 은 v2.590 W2 가 operator 문구('❔ 확인하지 못했습니다')를 의도적으로 확정해 그대로 둔다.
  { k: 'real-os', icon: '🔎', label: '실제 OS 확인(게스트)', desc: '게스트 OS에서 실제 설치 OS(/etc/os-release 등) 읽기 · ESXi 보고와 불일치 탐지 · 주기 스캔 · CSV', adminOnly: true },
  { k: 'thinvms', icon: '💧', label: 'Thin VM 찾기', desc: 'Thin 프로비저닝 VM · 회수 가능 용량(추정)' },
  { k: 'orphanvmdk', icon: '🧩', label: '고아 VMDK 찾기', desc: '데이터스토어에 있지만 어떤 VM 에도 연결되지 않은 가상디스크 · VM 소유 파일(layoutEx)과 대조 · FCD·콘텐츠 라이브러리·복제는 제외 · 확인 필요 후보만 제시(삭제 기능 없음)' },
  { k: 'guest-disk', icon: '🧹', label: '게스트 디스크 회수', desc: 'VM 게스트(VMware Tools) 파티션의 할당 대비 사용·비율 · 파티션별 사용량 증가 추이(전용 DB) · 줄일 수 있는 여유가 큰 VM 정렬 · 회수 판정(증가 중이면 보류) · CSV export' },
  { k: 'guest-partition', icon: '💽', label: '게스트 파티션 사용률', desc: 'VMware Tools 가 보고한 게스트 파티션(드라이브·마운트)의 할당 대비 사용률이 지정한 %(기본 80) 이상인 게스트 — 전체 vCenter 한눈에·특정 vCenter 의 게스트별 전 파티션 · Windows/Linux 무시 규칙 · 7일 증가와 가득 참 예상 · 통합·vCenter 별 담당자 메일 · CSV', aka: ['파티션 사용률', '디스크 사용률', '드라이브 사용률', '디스크 부족', '파티션 부족', 'disk full', 'partition usage', 'C 드라이브', '디스크 80%'] },
  { k: 'vm-export', icon: '📤', label: 'VM 전체 정보 내보내기', desc: '선택 vCenter 의 VM 을 필요한 항목만 골라 CSV · 엑셀로 — 호스트·클러스터/CPU·코어/메모리/NIC·MAC·IP·DNS/디스크 1~7 슬롯/게스트 파티션/스냅샷/Tools/UUID · 태그·사용자 지정 속성 · CD-ROM·통합 필요 등 장치 위생 · 빠른 조합 · 내 저장값(기본값·1~5칸) · 엣지 위임 vCenter 는 구성 캐시로 채움', aka: ['VM 전체 정보 CSV', 'vm-export', 'RVTools', 'CSV', '엑셀', '내보내기'] },
  // ipam 은 상단 'IP관리' 탭으로 승격(v2.274, 화면은 SpecialTools.jsx IpamStandalone). topTab:
  // 특수 기능 카드 그리드에는 안 보이지만 항목은 유지 — 권한 매트릭스(사용자 관리 › 도구별 접근)의
  // toolsDenied 'ipam' 키 편집 UI 가 이 목록에서 나오고, 그 값이 상단 탭 노출(App.jsx toolKey)을 결정한다.
  { k: 'ipam', icon: '📒', label: 'IP관리 (상단 메뉴)', desc: '상단 IP관리 탭으로 이동 — 여기서의 접근 차단이 상단 탭 노출에 그대로 적용됩니다.', topTab: true },
  // v2.696 — 게스트 OS 가 VMware Tools 로 보고한 DNS 설정(v2.695 수집)을 모아 본다. 조회는 tools 권한(범위 계정은 허용 vCenter 만),
  //   정책 저장·도달성 점검만 서버가 adminOnly + fullScopeOnly 로 집행한다 — 카드 자체는 adminOnly 가 아니다.
  { k: 'vm-dns', icon: '🌍', label: 'VM DNS 설정 확인', desc: 'VM 이 쓰는 DNS 서버를 vCenter 별로 모아 본다 — 주소마다 정체(VM·ESXi 호스트·공인 DNS·대장에 없음)를 IP 대장에서 찾고, 법인별 승인 DNS 정책 위반·공인 DNS 사용·NIC 설정과 OS 실제 값 불일치·다른 법인 DNS·DNS 1개만 설정을 표시 · 법인 × DNS 매트릭스 · 53번 도달성 점검(누를 때만) · DNS 변경 이력 · 모름(Tools 미보고)과 미수집(엣지 구버전)은 따로 센다', aka: ['DNS', 'DNS 서버', '네임서버', 'resolver', 'nameserver', 'vm dns'] },
  { k: 'dupip', icon: '🔁', label: '중복 IP 찾기', desc: '둘 이상 VM이 같은 IPv4를 쓰는 경우' },
  { k: 'vmtools', icon: '🧩', label: 'VMware Tools 버전', desc: '버전별 집계 + 업그레이드' },
  { k: 'snapshots', icon: '📸', label: '스냅샷 있는 VM', desc: 'vCenter/용량/개수별 정렬' },
  { k: 'periodic-report', icon: '🗓️', label: '정기 점검 보고', aka: ['정기 보고', '정기 점검', '주간 보고', '월간 보고', '분기 보고', '일일 보고', '점검 보고서'], desc: '일일 · 주간 · 월간 · 분기 — 인프라 · 서비스 · 설비 53개 항목을 이미 저장된 수집 결과로 점검해 보고서를 만들고(정상 · 주의 · 이상 · 확인 불가) 메일 · 알림 채널 · 공지로 보냅니다. 보관함 · 법인별 현황 · 조치 필요 · HTML(PDF 저장) · XLSX · 범위 계정은 자기 법인만' },
  { k: 'daily-health', icon: '📋', label: '일일 헬스체크 리포트', desc: 'vCheck 스타일 아침 점검 — 스냅샷·용량·Tools·연결·인증서 요약 + 매일 지정 시각 웹훅 자동 발송' },
  { k: 'snapshot-age', icon: '⏳', label: '스냅샷 나이 감시', desc: '생성일 기준 오래된 스냅샷 탐지 · 나이/크기 필터 · CSV' },
  { k: 'storage-paths', icon: '🧷', label: '데이터스토어·경로 점검', desc: '데이터스토어 운영(일부 호스트 미마운트·유지보수 모드·씬 오버할당·VMFS 5 이하·SIOC·VM 수) + 호스트별 스토리지 경로(죽은 경로·단일 경로 공유 LUN·경로 정책 분포) + vSAN(분할 의심·디스크 문제·사용률) · CSV', aka: ['multipath', '멀티패스', 'dead path', '죽은 경로', 'PSP', 'SIOC', 'VMFS', '오버할당', 'overcommit', 'vSAN', 'datastore health', '데이터스토어 점검', 'SDRS'] },
  { k: 'vm-hygiene', icon: '🩺', label: 'VM 구성 점검', desc: 'VM 구성 위생을 한 표로 — 디스크 통합 필요·응답 대기 질문·CBT 꺼짐·CPU/메모리 제한·예약·설정 OS 와 실제 OS 불일치·CD-ROM 연결·독립/비영구 디스크·multi-writer·물리 RDM·레거시 장치 + 스냅샷 정책(나이·개수·크기, 예외 목록, 하루 한 번 알림)·유령 스냅샷(스냅샷 없이 남은 델타)·Tools 미설치·장기 미재부팅 · 아직 읽지 않은 VM 은 따로 센다 · CSV', aka: ['vm hygiene', '구성 점검', '스냅샷 정책', 'snapshot police', 'consolidation', '통합 필요', 'CBT', 'CD-ROM', 'ISO', '유령 스냅샷', 'ghost snapshot', 'RDM', 'multi-writer'] },
  { k: 'zombie-vms', icon: '🧟', label: '좀비/방치 리소스', desc: '고아·접근불가 VM · 장기 정지 VM · 템플릿 · 스냅샷 대식가 — 회수 가능 용량(RVTools 스타일)' },
  { k: 'cert-expiry', icon: '📜', label: '인증서 만료 감시', desc: 'vCenter·NSX TLS 인증서 만료일 — D-90 경고 · D-30 위험 · 12시간 자동 프로브' },
  { k: 'rightsizing', icon: '📐', label: 'VM 라이트사이징', desc: '관측 평균/피크 기반 과대할당 VM 축소 추천 · 회수 가능 vCPU/RAM' },
  { k: 'capacity-forecast', icon: '📉', label: '용량 고갈 예측', desc: '데이터스토어 증가 추세 선형회귀 → 가득 찰 예상일(ETA) · 30일 임박 경고' },
  { k: 'alert-channels', icon: '📣', label: '알림 채널·이력', desc: 'Slack/Teams/웹훅 채널 상태 · 발화 중/최근 알림 이력 · 중복 억제 · 테스트 발송' },
  { k: 'compliance-report', icon: '📑', label: '버전/패치 준수', desc: 'VMware Tools 업그레이드 필요 · VM 하드웨어 버전 · ESXi 지원 종료(EOL) 분포' },
  { k: 'change-history', icon: '🕘', label: '구성 변경 이력', desc: '누가 언제 무엇을 바꿨나 — vCenter 이벤트 기반 변경 타임라인 · 분류/계정/대상 필터' },
  { k: 'unprotected-vms', icon: '🛟', label: '미보호 VM (백업 공백)', desc: '백업 소프트웨어의 스냅샷 이벤트가 관측되지 않은 가동 VM — 계정 패턴·기간 설정' },
  { k: 'solutions', icon: '🧱', label: 'VMware 솔루션 / NSX', desc: 'vCenter별 설치 버전' },
  { k: 'licenses', icon: '🔑', label: '라이선스 한눈에', desc: '제품별 할당/사용/만료' },
  { k: 'license-expiry', icon: '📅', label: '라이선스 만료일 확인', desc: 'ESXi·vCenter·vSAN·VCF/VVF·NSX·Horizon 등 수집 가능한 전 라이선스의 유효/만료 날짜 — 만료·90일 임박 강조, Horizon 연결 서버 등록, CSV' },
  { k: 'esxi', icon: '🖳', label: 'ESXi 버전별', desc: '호스트 ESXi 버전 분포/목록' },
  { k: 'host-hygiene', icon: '🛡️', label: 'ESXi 호스트 구성 점검', desc: 'ESXi 호스트 보안·구성을 한 표로 — 호스트 인증서 만료·재부팅 필요·SSH/ESXi Shell 실행·NTP/syslog 미설정·커뮤니티 VIB 허용·계정 잠금 꺼짐·MOB·잠금 모드 + 클러스터 안에서 빌드·NTP·DNS·syslog·허용 수준이 다른 호스트(구성 드리프트) · 아직 읽지 않은 호스트는 따로 센다 · CSV', aka: ['host hygiene', '보안 하드닝', 'hardening', 'CIS', 'STIG', 'lockdown', '잠금 모드', 'SSH', 'NTP', 'syslog', '드리프트', 'drift', '인증서 만료', 'reboot required', '재부팅 필요', 'acceptance level', 'VIB'] },
  { k: 'core-license', icon: '🧮', label: '코어 라이선스 산정', desc: 'ESXi 호스트 소켓·코어로 코어 단위 구독(VVF·VCF) 필요 코어(소켓당 최소 16코어)와 vSAN 용량(TiB)을 법인별로 산정 · vCenter 가 보고한 코어 라이선스 사용량과 비교 · CSV', aka: ['Broadcom', 'VCF', 'VVF', 'vSphere Foundation', 'per-core', '코어 라이선스', 'core license', '16 core', 'vSAN TiB', '라이선스 산정'] },
  { k: 'vm-tags', icon: '🏷️', label: '태그·사용자 지정 속성 점검', desc: 'vSphere 태그 카테고리 인벤토리 · 필수 태그가 빠진 VM · 법인 카테고리 태그로 본 귀속 · 사용자 지정 속성 채움률 + VM 상세에 그 VM 의 태그·속성 · CSV', aka: ['tag', 'tags', '태그', 'custom attribute', '사용자 지정 속성', 'category', '카테고리', 'Owner', 'CostCenter', '태그 누락'] },
  { k: 'vm-lifecycle', icon: '🧬', label: 'VM 생성·삭제 이력', desc: '새로 만든 VM(생성·복제·템플릿 배포·등록)과 지운 VM, 이름 변경을 기간별로 — 하루 단위 증감·순증, 누가 만들고 지웠는지, 만들고 곧 지운 단명 VM, 지금 인벤토리에 있는지 · 이 포탈이 받아 둔 vCenter 이벤트 기준 · CSV', aka: ['VM 생성', 'VM 삭제', 'sprawl', 'lifecycle', 'VmCreatedEvent', 'VmRemovedEvent', 'clone', '복제', '템플릿 배포', 'deploy', '단명 VM', '누가 만들었', '순증'] },
  { k: 'contention', icon: '⏱️', label: 'CPU 경합·디스크 지연', desc: 'CPU 대기(Ready)·Co-stop·CPU 지연과 VM 디스크 읽기/쓰기 지연을 VM·호스트·데이터스토어별로 — 같은 호스트의 시끄러운 이웃(상위 VM), 데이터스토어별 지연 · 최근 실시간 창의 평균(최대) · 아직 측정하지 않은 VM 은 따로 센다 · CSV', aka: ['CPU ready', 'ready time', 'co-stop', 'costop', 'contention', 'noisy neighbor', '시끄러운 이웃', 'latency', '디스크 지연', 'datastore latency', 'kernel latency', 'DAVG', 'KAVG', '성능 저하'] },
  { k: 'backup-summary', icon: '🗂️', label: 'Backup 현황 · Summary', desc: '28개 법인(vCenter)의 Veeam + Bareos 백업을 한 기준으로 — 백업 정책 세 묶음(BackedUp = Veeam · Bareos · SSH 합 · 백업 안함 · 확인 필요) · RPO 충족 · 정책≠실제 · 지금 백업 중 · 최근 24시간 실패 · Veeam·Bareos 카드 · 법인 › 폴더 › VM 트리 표(폴더를 누르면 VM 목록) · 전체 법인 백업 안 된 VM 찾기', aka: ['백업 서머리', '백업', 'backup', 'Veeam', 'Bareos', '백업 현황', 'backup coverage', 'Veeam 현황', 'Veeam 현황 · Summary', 'Veeam 백업 현황 · Summary', 'BackedUp', '폴더 구조', '백업 안 된 VM', 'RPO'] },   // v2.785 옛 이름 '백업 서머리' · v2.836 Summary 개편(스냅샷 지표·우선순위 표는 뺐다)
  { k: 'backup-detail', icon: '🗃️', label: 'Backup 현황 · Detail', desc: '법인(vCenter) 하나의 폴더 › VM 마다 백업 정책(사람이 정한 값 — Veeam · Bareos · SSH · 백업 안함 · 확인 필요)과 실제 백업(Veeam 대조 · Bareos 잡)·정책≠실제·RPO·마지막 성공·다음 예정·최근 실패 · 백업 안 된 VM 찾기(최근 N 시간·일·주) · 고른 VM 에 정책 적용 · Veeam 백업 실행·Bareos 대상·그룹 등록으로 넘기기 · Veeam 백업(마지막 완료·작업·복원 지점·백업 중 진행률) — 보기 필터·검색', aka: ['백업 세부내용', '백업', 'backup', 'Veeam', 'Bareos', '폴더별 백업', 'VM 백업', 'Veeam 현황', 'Veeam 현황 · Detail', 'Veeam 백업 현황 · Detail', '백업 정책', '백업 안 된 VM', 'RPO'] },   // v2.785 옛 이름 '백업 세부내용'
  { k: 'bareos-summary', icon: '🗄️', label: 'Backup 현황 · Bareos 통합', desc: '28개 법인(vCenter)의 Bareos 백업을 한 표로 — 법인마다 Director 상태(정상·인증 정지·조회 실패·미설정)·Bareos 방식 VM·잡 등록·미등록·성공·경고·실패·진행·오래된 백업·용량 · 실패·미등록·오래된 백업 우선 확인 목록 · CSV (조회 전용 — Director 에 접속하지 않는다)', aka: ['Bareos 통합', 'Bareos 현황', 'Bareos', 'bareos', '백업', 'backup', '법인별 백업'] },   // v2.828 권장안 A 조회 전용 키(adminOnly 아님)
  { k: 'bareos-detail', icon: '📂', label: 'Backup 현황 · Bareos 법인별', desc: '법인 하나에서 백업 방식이 Bareos 인 VM 과 Bareos 잡이 있는 VM 만 폴더 › VM 으로 — 마지막 실행(레벨·결과·바이트)·마지막 백업·진행 중·미등록·방식 불일치·인벤토리에 없음 · 보기 필터·검색 · CSV (조회 전용)', aka: ['Bareos 법인별', 'Bareos VM 폴더', 'Bareos', 'bareos', '백업', 'backup'] },   // v2.828
  { k: 'backup-em', icon: '🛰️', label: 'Backup 현황 · Veeam', desc: 'Veeam Backup Enterprise Manager 가 아는 전 백업 서버의 작업(백업 정책) 결과 정상·경고·실패 · 최근 24시간 실행 · VM 마지막 상태 · 저장소 사용률 · B&R 서버에서 읽은 라이선스 사용 수량과 만료(D-day) · 라이선스·저장소 90일 추이', aka: ['Backup 현황 · EM', 'Enterprise Manager', 'EM', 'Veeam EM', 'VEM', '라이선스', 'license', '백업 정책', '작업 결과', '저장소', 'repository', 'Veeam', '백업', 'Veeam 백업 현황 · EM'] },   // v2.788 · v2.813 이름 'Veeam 백업 현황' → 'Backup 현황'(옛 이름은 aka)
  { k: 'backup-run', icon: '▶️', label: 'Backup 현황 · 백업 실행', desc: '고른 VM 을 Veeam B&R REST API 로 백업 — Quick Backup(기존 잡으로 그 VM 만 증분) · 미보호 VM 은 포탈 전용 잡 · 미리보기 → OTP 재인증 → 실행 · VM 별 세션 결과 · 담당 엣지가 있으면 엣지가 대행', adminOnly: true, aka: ['백업 실행', 'Veeam 백업 실행', 'Quick Backup', '포탈 전용 잡', 'VM 백업 실행'] },   // v2.818
  { k: 'vm-availability', icon: '📈', label: 'VM 가용성(SLA)', desc: '전원 이벤트로 VM 가동률·정지 시간을 재고 목표(99.9% 등) 미달 VM 을 법인별로 — 재부팅·재설정·HA 재시작·전원 켜기 실패 횟수, 사람이 끈 정지를 뺀 가동률 · 이벤트를 받지 못한 vCenter 는 판정하지 않는다 · CSV', aka: ['SLA', 'availability', 'uptime', '가동률', '다운타임', 'downtime', 'HA restart', 'HA 재시작', '경영 보고'] },
  { k: 'cost-showback', icon: '💰', label: '비용 배분(쇼백)', desc: '할당 vCPU·메모리·스토리지 × 월 단가를 법인·클러스터·폴더·태그별로 나눠 보여 준다 — 단가는 화면에서 입력(관리자), 비우면 할당량만 · 꺼진 VM 처리·스토리지 기준 선택 · CSV', aka: ['showback', 'chargeback', '차지백', '비용', 'cost', '과금', '배분', 'FinOps', '경영 보고'] },
  { k: 'migration-readiness', icon: '🚚', label: 'VM 이전 준비도', desc: '다른 클러스터·vCenter·클라우드로 옮기기 전에 막는 요인(물리 RDM·공유 디스크·패스스루 GPU·응답 대기·통합 필요)과 확인할 요인(스냅샷·USB·오래된 하드웨어·Tools·vGPU)을 VM·법인별로 · 구성 미수집 VM 은 판정 불가로 따로 · CSV', aka: ['migration', '이전', '마이그레이션', 'HCX', 'readiness', 'RDM', 'passthrough', '클라우드 이전', '경영 보고'] },
  { k: 'vm-changes', icon: '🔀', label: 'VM 이동·구성 변경 이력', desc: 'vMotion·DRS·Storage vMotion 이동 횟수와 과다 이동(churn) VM, 구성 변경 전/후·권한/역할 변경·누가 바꿨는지 + VM 상세에 그 VM 의 최근 이력 · CSV', aka: ['vMotion', 'DRS', 'Storage vMotion', 'svMotion', 'migration', '이동 이력', 'churn', 'reconfigure', '구성 변경', '권한 변경', 'permission', 'audit', '누가 바꿨'] },
  { k: 'cluster-check', icon: '🧩', label: '클러스터 HA·DRS 점검', desc: '클러스터마다 HA(수용 제어·호스트 모니터링)·DRS(자동화 수준)·유효 호스트 수·선호도/반선호도 규칙 위반·EVC 꺼짐(CPU 세대 혼재)을 한 표로 + VM·호스트 상세에 그 클러스터 상태 · CSV', aka: ['HA', 'DRS', 'vSphere HA', 'admission control', '수용 제어', 'affinity', '선호도 규칙', 'anti-affinity', 'EVC', 'cluster', '클러스터 점검'] },
  { k: 'vcversion', icon: '🏛️', label: 'vCenter 버전별', desc: 'vCenter 버전 분포' },
  { k: 'nsx', icon: '🛡️', label: 'NSX 관리', desc: '게이트웨이·세그먼트·노드·DFW 방화벽·보안그룹 등 NSX 전체 관리', perm: 'inv.nsx' },
  { k: 'hardware', icon: '🏷️', label: '벤더/모델 서머리', desc: '법인별 호스트 벤더·모델 수량' },
  // v2.613(CATALOG2613-01): powermap·fleet·topo3d 의 주 API 는 `/api/insights/*`(마운트 requirePerm('insights')) — insights-hub 와 같은 perm.
  { k: 'powermap', icon: '⚡', label: '전력 분석 (법인/모델별)', desc: '측정된 모든 서버 소비전력을 법인(vCenter)·모델·지역별로 분해 · 미매핑 포함 · CSV', perm: 'insights' },
  { k: 'hba', icon: '🔌', label: 'HBA 카드 속도', desc: '호스트 FC/iSCSI 어댑터 속도' },
  { k: 'gpu', icon: '🎮', label: 'GPU 인벤토리', desc: '호스트/모델별 GPU + 사용률 최근 5년 추이' },
  // v2.857: 사용자 요청 'gpu 할당율 이라고 이름 짓고 특수기능에' — GPU 인벤토리의 '할당 계층' 보기를 독립 도구로. 이름은 요청 그대로(표준 표기 '할당률' 은 aka 로 찾힌다).
  { k: 'gpu-alloc', icon: '📊', label: 'GPU 할당율', desc: '법인 › 데이터센터 › 클러스터 › 호스트 › GPU › VM 별 vGPU/GPU 할당량 · 예비량 · 엑셀·CSV', aka: ['GPU 할당률', 'vGPU 할당', 'GPU 예비', '할당 계층'] },
  { k: 'serveranalysis', icon: '🔬', label: 'Physical Server', desc: 'iDRAC 수집 하드웨어 분석 · GPU 찾기(모델별 장수)', aka: ['서버 분석', '서버분석'], adminOnly: true },   // v2.994 이름 '서버 분석' → 'Physical Server'(사용자 요청 — 도구 키 그대로 · 옛 이름은 aka)
  { k: 'fleet', icon: '🗂️', label: '통합 서버 인벤토리', desc: 'iDRAC 태그 + vCenter 조합 → 가상화 호스트 / 베어메탈 자동 분류 · 베어메탈 전력 합계 · 수동 예외 · CSV', perm: 'insights' },
  { k: 'nic-speed', icon: '🔌', label: '서버 NIC 속도 구분', desc: 'iDRAC 수집 서버의 물리 NIC 속도(10G/25G/100G…)별 분류 — DataCenter·가상화/베어메탈 필터 + CSV', adminOnly: true },
  { k: 'nic-models', icon: '🧬', label: '서버 NIC 모델 확인', desc: 'iDRAC 수집 서버에 설치된 NIC 어댑터 종류·모델명(Intel/Broadcom/Mellanox…)별 분류 — DataCenter·가상화/베어메탈 필터 + CSV', adminOnly: true },
  { k: 'topo3d', icon: '🌐', label: '구성도 (3D)', desc: '설정된 구성을 3D 네트워크로 — 줌인/아웃·회전·VM 펼치기', perm: 'insights' },
  { k: 'davinci-svc', icon: '🩺', label: '다빈치 서비스 점검', desc: '포탈 내부 서비스/수집기(vCenter·NSX·전력·지표·GPU·알림·백업·에이전트) 상태 한눈에' },
  { k: 'capacity-advisor', icon: '📊', label: '리소스 적정성 진단', desc: '포탈 서버(중앙+엣지)의 CPU·메모리·네트워크·디스크 상시 실측 — 1일/1주/1달 추이로 인프라 증설/감축 조언 (관리자)', adminOnly: true },
  // svcmon: /api/svcmon 전체가 svcmon 기능 권한 게이트(v2.506) 아래다 — perm 이 없으면 카드가 열리고
  //         화면 전체가 403 이 된다(상단 'Monitoring' 탭과 같은 경계를 여기서도 유지).
  { k: 'svcmon-config', icon: '⚙️', label: 'Monitoring 설정', desc: 'Monitoring 대상·점검 항목을 CSV 로 가져오기/내보내기 (샘플 제공) · 대량 자동등록 · 점검 템플릿', perm: 'svcmon' },
  { k: 'net-check', icon: '📡', label: '글로벌 네트워크 점검', desc: '전세계 vCenter·NSX 제어플레인 도달성·RTT + 네트워크 객체 요약' },
  // v2.742(WEB-04): 캡처·이력·연속 모니터 탭의 API 가 전부 /api/admin/net/*(adminOnly + fleetOnly)다 — 표시가 열려 있으면 operator 가
  //   입력 폼까지 채운 뒤 403 을 받았다(CATALOG2613-01 의 누락). toolAccess.js 선언과 카탈로그를 audit2613a 가 전체 대조한다.
  { k: 'net-traffic', icon: '🔬', label: '네트워크 트래픽 분석', desc: '두 서버 간 tcpdump 캡처·분석(핸드셰이크·재전송·RST) + 로그 자체 장애 탐지', adminOnly: true },
  { k: 'vmware-backup', icon: '🗃️', label: 'VMware 구성 백업', desc: '사이트의 수집 구성(호스트·VM·DS·네트워크·NSX) 스냅샷 내보내기' },
  { k: 'roomtemp', icon: '🌡️', label: '법인 전산실 운영 온도', desc: '모든 법인의 흡기(Inlet)·배기(Exhaust)·CPU 온도 범위를 카드로 한 페이지 종합 · ASHRAE 권장 대역(18~27℃) 대비 상태 · 배기−흡기 ΔT · 서버별 상세', adminOnly: true },
  { k: 'portaldb', icon: '🗄️', label: '포탈 DB', desc: '사용 중 모든 DB/데이터 파일의 경로·파일명·용도·크기·증가 추이', adminOnly: true },
  { k: 'mail-diag', icon: '✉️', label: '메일 진단', desc: 'SMTP 서버 설정 + 테스트 발송 · 연결/STARTTLS/인증/수신자까지 단계별 대화 로그로 실패 지점 확인(비밀번호는 가려짐)', adminOnly: true },
  { k: 'dir-usage', icon: '📁', label: '폴더 사용량 Top-N', desc: '엣지에 마운트된 공유 폴더의 하위 폴더(=사용자)별 사용량 Top N · 직전 대비 증감 · 주기 수집 결과와 메일 발송 이력', adminOnly: true },
  { k: 'isilon-dirusage', icon: '🗂️', label: '아이실론 디렉터리 사용량', desc: '지정한 아이실론(PowerScale) 디렉터리 바로 아래 폴더(= 사용자)의 크기를 du 로 조사해 Top 10 · 7일·30일 변화 · 신규·사라진 폴더 · 사용자별 추이를 본다. 비밀번호 없이 SSH 키로 접속하고, 엣지 법인의 아이실론은 그 엣지가 조사해 결과를 메인으로 올린다. 결과는 DB 에 쌓여 주기적으로 추적된다(-h 반올림 값은 오차 안의 흔들림을 변화로 세지 않는다)', aka: ['isidu', 'isilon du', 'powerscale du', '아이실론 du', '디렉터리 사용량', '디렉토리 사용량', '폴더 크기', '사용자 홈', 'home 사용량', 'du -h', 'Top 10', '사용자별 용량'], adminOnly: true },
  { k: 'diskadd', icon: '🧩', label: '디스크 추가 자동화', desc: 'VM 디스크 추가 할당 자동화 (준비 중)', disabled: true, comingSoon: true },
  { k: 'backup', icon: '💾', label: '백업', desc: '설정 백업/복원 (준비 중)', disabled: true, comingSoon: true },
  { k: 'massdeploy', icon: '🚀', label: '대용량 배포', desc: '대량 배포 (준비 중)', disabled: true, comingSoon: true },
  { k: 'shutdown', icon: '🛑', label: '긴급중단', desc: '온도 상승·재난·PM 등 긴급 시 법인 전 장비 shutdown — 2인 이상 관리자 동의 필요', danger: true },
  { k: 'vmprovision', icon: '🆕', label: 'VM 생성', desc: '템플릿/사양 지정으로 신규 VM 생성 (관리자)', adminOnly: true },
  { k: 'agent-scans', icon: '🛰️', label: '에이전트 작업', desc: '에이전트별 IP 대역+iDRAC 계정 할당 → 각 에이전트가 로컬 스캔·자동등록·보고 (관리자)', adminOnly: true },
  { k: 'login-fails', icon: '🔐', label: '로그인 실패 분석', desc: 'vCenter/포탈 로그인 실패 이벤트 원인·추이 분석 (관리자)', adminOnly: true },
  { k: 'net-issues', icon: '🩺', label: '네트워크 이슈 분석', desc: '로그·캡처 기반 네트워크 장애 징후(재전송·RST·핸드셰이크) 분석 (관리자)', adminOnly: true },
];

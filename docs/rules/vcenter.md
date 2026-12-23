# 규칙 — vCenter 점검 기능(VM 구성·호스트·DS·클러스터·라이선스·태그·이벤트·증분 수집·스파이크)

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: server/src/{vcenter,vmcfg,inventory(실제 OS — osIdentity · osLifecycle · osProbe · guestDetail),vmhygiene,hostcfg,dscfg,clustercfg,corelicense,tags,vmchanges,vmlife,contention,availability,cost,migration,vmseries,vmtrack}/

## 목차

- (원래 2827행) 추이 트래킹 diff-저장
- (원래 2858행) 서버별 시계열을 새로 만들 때는 계열 수를 먼저 계산할 것
- (원래 2866행) 키 하나의 첫/마지막 관측은 `metaKey`(MIN/MAX)로
- (원래 2869행) 파괴적 판단의 근거가 되는 기능은 '후보' 까지만 말한다
- (원래 2879행) 가끔 쓰는 무거운 리포트는 상시 적재하지 않는다
- (원래 2885행) 실시간(20초) 스파이크 수집은 '임계 이상 순간' 만, vCenter 마다 독립 파일
- (원래 3190행) 기간은 필터가 아니라 해상도 스위치다 — 화면이 그 사실을 말해야 한다
- (원래 3714행) v2.746 — 가상머신 상세 C안: 사용률 분포 4패널 + 선택 칩 + 400px 목록. 칸·선택 판정은 서버 `inventory/vmDist.js` 하나다
- (원래 5614행) v2.697 — VM 구성 속성(B10)은 30초 인벤토리 요청에 싣지 않는다 — 오래된 VM 부터 주기당 상한만큼 다시 읽는 캐시다
- (원래 5622행) v2.698 — 특수 기능 'VM 구성 점검'(`vm-hygiene`). 판정은 `server/src/vmhygiene/analyze.js` 하나이고 B10 판정(`vmCfgFin
- (원래 5632행) v2.699 — ESXi 호스트 구성·보안(A1·A9·A11·A12). 수집은 호스트 전용 캐시 `hostcfg/cache.js`(VM 캐시와 나눴다) · 판정은 `hostcfg/
- (원래 5644행) v2.700 — 데이터스토어·경로 점검(A2·A17·A19). 멀티패스·vSAN 은 호스트 캐시의 '선택 경로 묶음', DS 운영 속성은 DS 전용 캐시(`dscfg/`)
- (원래 5652행) v2.707 — 경영 보고 묶음(C6·C11·C7). 새 수집 없음 — 이벤트·스냅샷·B10 캐시만 읽는다
- (원래 5692행) v2.706 — 운영 점검 묶음(C5·C4·C2·C3). 새 수집은 '실시간 통계 최근 창' 하나뿐이고, 나머지는 이미 받는 이벤트·호스트 캐시에 얹었다
- (원래 5705행) v2.705 — 인벤토리 증분 수집(B1 — WaitForUpdatesEx). 기본 꺼짐이고, 실패하면 그 주기는 전체 조회다
- (원래 5716행) v2.704 — vCenter 속성 조회는 페이지로 받는다(B2 — RetrievePropertiesEx). 파서는 한 벌이다
- (원래 5725행) v2.703 — 코어 라이선스 산정(A13) + 태그·사용자 지정 속성 점검(A15). 규칙을 모르면 산정하지 않고, 못 읽은 vCenter 는 '확인 안 됨' 이다
- (원래 5738행) v2.702 — VM 이동·구성 변경 이력(A7·A8). 원천은 logs DB 의 vCenter 이벤트이고 상세는 수집 시점에 `detail` 열로 싣는다
- v2.898 — vCenter 알람 · 최근 작업 · 권한 목록 · Linked Mode · 업데이트 · vLCM(`vcinfo/`) + 스냅샷 트리 · VM NIC. 캐시는 스냅샷 vCenter 객체 밖이고 호출은 읽기 전용뿐이다
- v2.901 — 리소스 풀 설정(`vcinfo` pools) · NIC 팀 구성(hcfg.net teaming) · 호스트별 DS 마운트(dscfg mounts) · VMXNET3 권장(nic-legacy) · Linked 범위 가림 · 엣지 vcInfo 계약(키 없음 = 유지 · 낡음 · 만료)
- v2.906 — 분산 포트그룹 팀 구성 · LACP · VLAN(`vcinfo` dvpg — 6시간 · 이미 받은 포트그룹 moref 만 · Enhanced LACP 의 LAG)
- v2.935 — ESXi 경로 카운터(`storpath/` — storagePath 그룹 · 한 시간마다 5분 표본 · 비율만 실측)
- v3.2.1(코드·테스트 표지는 v3.0.1) — vim25 데이터 객체는 스키마 원소 순서로 보낸다(NIC connectable — `vcenter/connectInfo.js` 하나 · 장치 edit 은 읽은 본문 그대로 + connectable 만 교체)
- 54회차 F4 · F5 — VM 사양 변경 · SOAP 호스트 용량의 못 읽음은 null(0 아님) · 현재 값을 모르면 변경을 막는다 · 용량 판정 서버 ↔ 웹 한 벌
- (원래 5751행) v2.701 — 클러스터 HA·DRS 점검(A6) + 호스트 네트워크(A10). 클러스터 구성은 클러스터 전용 캐시(`clustercfg/`)이고 vcenter.clusterCfg
- (v3.35.0 추가) 스냅샷 보류 목록 — 지금 상태는 holdRows 하나 · 풀기는 VM 이 없어도 · 걸기 · 연장은 VM 이 있어야 · 여러 건은 전부 아니면 0
- (v3.54.0 추가) 실제 설치 OS 1단계 — VMware Tools 보고(guestDetailedData)는 이 요청만 SOAP 8.0.2.0 · 판 미달이면 묻지 않음 · 점검 카드는 VM 이름 없이
- (v3.62.0 추가) 실제 설치 OS 2단계 — 판정 코어 하나(Windows 는 빌드 · 서버/클라이언트는 이름 · 모르는 OS 는 이름 그대로) · 지원 상태 기준 표는 확인 등급 · 출처 문서와 함께 · 어플라이언스는 경고에서 따로 · 원인 미상 분해
- (v3.69.0 추가) 실제 설치 OS 3단계 — os-inventory.db(Tools 보고 최신값 · OS 변경 이력 · 게스트 조회 결과) · 스냅샷만 읽는 기록기 · JSON 들여오기
- (v3.71.0 추가) 실제 설치 OS 4단계 — 합계 · VM 목록 판정 한 벌(칩 = 카드) · 함대 최신 마이너는 범위 전체 · 합이 맞게(상한 생략분) · 표 칸은 <td> 를 돌려주는 함수 · 설정값 이름 한 벌
- (v3.73.0 추가) 실제 설치 OS 5단계 — 게스트 조회는 Tools 로 확인되지 않은 VM 만 · 게스트 결과도 판정 코어(옛 글자 비교의 거짓 불일치) · 읽을 때 맞춤 · 보완 출처 · 엣지 로컬 실행(정제 · 소유 · 병합 · 보고 없는 엣지)
- (v3.80.0 추가) 실제 OS · VM 성격 수동 지정 — 판정 한 벌(vmNature · 세 집계) · 저장은 JSON 설정 파일(백업 대상) · 쓰기는 VM 마다 404 → 403 · 하나라도 걸리면 무변경 · 판(rev) · 기한 없음 + 다시 확인

## 본문

- **추이 트래킹 diff-저장**(`vmtrack/`, v2.345~2.355): VM 수량·DS 사용량 추적은 **변경분만
  저장**한다 — 전량 로스터를 매 슬롯 적재하면 5,850 VM·1,100 DS × 2회/일 = 연 수백만 행.
  ds_series 는 첫 관측 + 1GB 이상 변화만(UNIQUE(slot, ds_id) upsert) 기록하고 조회 시 step
  펼침(stepFill). 기준선 원칙: 첫 관측 이전 값은 소급 표시 금지(null/'—'), 구버전 행(ds 열 0)을
  증감 기준으로 쓰지 말 것(v2.351 '+2만 TB' 오표시 실제 발생). prune 용 `ts` 단독 인덱스 유지.
- **서버별 시계열을 새로 만들 때는 계열 수를 먼저 계산할 것**(`idrac/serverTempSeries.js`, v2.504):
  서버별 적재는 (대상 수 × 계열 수 × 24 × 365) 행/년 이다. iDRAC 온도 추이는 사용자 요청으로
  추가했지만 **기본은 서버당 1계열**(`idractemp_max`)로 뒀다 — 965 서버 ≈ 연 845만 행으로, 이미
  쓰고 있는 `temp_host`(ESXi 655 호스트 ≈ 연 574만 행)와 같은 규모다. 흡기·배기·CPU 를 더하면
  4배(연 3,380만 행)라 `IDRAC_TEMP_SERIES_DETAIL=true` 옵트인으로만 켜진다. 시간당 롤업은
  `(metric,k,hour)` upsert 라 **샘플 주기를 줄여도 행 수가 줄지 않는다** — 계열 수가 전부다.
  결측 종류는 행을 만들지 않고(0 은 '급냉' 으로 보인다), 15분 이상 지난 표본은 적재하지 않는다
  (죽은 서버의 마지막 값을 매 분 다시 쓰면 장기 차트가 평탄선이 된다 — v2.387 실제 사례).
- **키 하나의 첫/마지막 관측은 `metaKey`(MIN/MAX)로**(`metrics/db.js`, v2.504): `meta(metric)` 의
  `COUNT(*)` 는 그 지표 파티션 전체를 훑는다(v2.503 감사 지적). 기준선 표시처럼 건수가 필요 없는
  곳에서 `meta()` 를 부르지 말 것.
- **파괴적 판단의 근거가 되는 기능은 '후보' 까지만 말한다**(`tools/orphanVmdk.js`, v2.505):
  고아 VMDK 탐지는 사용자가 **파일을 지울지 결정하는 근거**가 된다. 그래서 ① 삭제 API 를 만들지
  않았고(화면에도 버튼 없음) ② 문구를 '삭제 대상' 이 아니라 **'확인 필요 후보'** 로 고정했고
  ③ 판정을 세 단계로 나눴다(소유 VM 없음 / 미등록 VM 폴더 / 판정 보류). 판정은 **이 vCenter
  인벤토리 기준**이라 공유 데이터스토어·FCD(쿠버네티스 PV)·콘텐츠 라이브러리·Replication·
  미등록 VM 은 멀쩡히 쓰이는데도 소유자 없이 보인다 — 이 제외 목록과 `SHARED_DS_WARNING`,
  `confidenceOf()` 를 화면에서 지우지 말 것. 경로 비교는 반드시 `normDsPath` 로 정규화한다
  (대소문자·공백 표기 차이로 비교가 어긋나면 **쓰고 있는 디스크가 고아로 보고된다**).
  디스크립터와 익스텐트는 `logicalDiskKey` 로 묶어 크기를 합산한다(따로 세면 회수 용량이
  디스크립터 크기로 보인다). 데모(mock) 모드에서는 판정하지 않는다 — 없는 고아를 지어내지 않는다.
- **가끔 쓰는 무거운 리포트는 상시 적재하지 않는다**(`vcenter/orphanScan.js`, v2.505): 고아 VMDK 의
  소유 집합 원천(`layoutEx.file`)은 이미 매 폴링에서 받지만, 경로 문자열을 스냅샷에 넣으면
  5,850 VM × 파일 10~20개 = 6~12만 문자열이 `/central/inventory` push 와 응답 캐시에서 매번
  직렬화된다. 그래서 실행 시점에 그 데이터스토어의 VM 만 다시 읽는다 — 정상 운영 비용 0,
  실행 시 SOAP 왕복 2회. 기존 `dsBrowse` 의 60초 캐시·90초 시한·파일 상한·시한초과 태스크 취소를
  재사용하고 데이터스토어별 재진입 가드를 더했다(연타가 vCenter 부하를 곱하지 않게).
- **실시간(20초) 스파이크 수집은 '임계 이상 순간' 만, vCenter 마다 독립 파일**(`vmseries/`, v2.510 —
  사용자 결정 "50% 이상만 저장 · 평균은 vCenter 병행 · DB 분리하는거 꼭 기억해"):
  - 20초 원본을 행으로 쌓지 말 것 — 5,850 VM × 10계열 × 4,320/일 = 연 **184억 행**이다. 저장 단위는
    트리거(cpu/mem % · ready %/vCPU · 벌룬/스왑>0) 중 하나라도 넘는 **순간의 전 카운터 값**을 50분치
    BLOB 1행으로 패킹한 것(`spikes.js packMoments`)이고, 임계 미만은 저장하지 않는다. 평균·p95 는
    vCenter 롤업이 맡는다(롤업은 평균을 보존하고 피크를 파괴한다 — 이 수집은 그 반대만 한다).
  - **'스파이크 0' 과 '미측정' 을 구분하는 것은 `cover` 표다**(엔티티·시간별 관측 표본 수). 행이 없는 것을
    '스파이크 없음' 으로 읽는 화면을 만들지 말 것 — `localReportFor` 의 `freq[].measured`·`coverage` 를 써서
    미측정은 회색 음영으로 그린다. 커서(`cursor`)가 50분 주기 × 60분 버퍼의 겹침을 두 번 세지 않게 한다.
  - **DB 파일은 `vmseries/<id>-<sha1 8자>.db`** — `metrics/vmperfDb.js dbFileName` 재사용(단사 매핑). 조회
    경로는 `create:false` 로 열어 없는 id 로 파일을 무한 생성하지 않는다. 대상 제외 = 파일째 삭제.
  - **권고 vCPU 산정에 20초 최대를 넣지 말 것** — `rightsize.js:176` 의 `최대 > p95 × 1.5` 규칙에 20초 최대를
    넣으면 거의 전 VM 이 스파이크형이 되어 권고가 전반적으로 커진다. '20초 Peak + vCenter' 템플릿(v2.723 에 'Local + vCenter' 에서 이름만 바꿨다 — 키 'both' 그대로)은 표시만 한다.
    반영 규칙(예: 지속 1분 이상 run 만)은 운영 데이터를 본 뒤 별도 결정.
  - 주기 50분은 겹침 10분(ESXi 버퍼 60분) — 한 주기 실패 = 40분 영구 소실. 상한 60·하한 20 을 서버가
    강제하고 설정 화면이 `intervalWarning` 으로 그 사실을 적는다. 기본 **꺼짐(opt-in)**, 디스크 여유 가드
    (`VMSERIES_MIN_FREE_GB`)로 포탈 디스크를 채우지 않는다. 위임 vCenter 는 엣지가 수집해 `/api/central/vmseries`
    로 push(gzip·청크·BIG_JSON 등록·413 로그 — v2.503 규약)하고 설정은 `vmseries-config` pull 로 내려간다.
- ⚠⚠ **기간은 필터가 아니라 해상도 스위치다 — 화면이 그 사실을 말해야 한다**
  (`web/src/views/trendMeta.js` + `routes/api/toolsCapacity.js`, v2.578. 회귀는 `trendMeta.test.js`):
  - **배경 — 약속하고 67개 릴리스 동안 하지 않은 일**: 사용자 질문(2026-09-14) "guestos 의 CPU·
    메모리를 7일·14일·30일·60일로 조회하면 결과가 모두 다르다" 에 v2.510 은 **수집 기능**으로
    답했고, 그 릴리스 노트가 *"기간별 결과 차이를 화면이 설명하지 않는 결함 4건은 v2.511 로
    분리"* 라고 적어 두었다. v2.511 은 SAN 조닝이었고 그 넷은 **아무도 하지 않았다**.
    ⚠ **릴리스 노트에 '다음 릴리스로 분리' 라고 적은 것은 그 자체로 미완 작업이다** — 다음
    릴리스 계획에 옮기지 않으면 노트 안에서 잊힌다.
  - **원인 자체는 설계다(고치지 말 것)**: 기간을 늘리면 vCenter 도 이 포탈도 더 거친 롤업을
    쓴다(`USAGE_RANGES` 7d=1h · 30d=6h · 60d=12h · 365d=1d / `PERF_INTERVALS` 30분·2시간·1일).
    실측(90일 표본을 심어 조회) — 평균은 **32.6% → 33.1%** 로 보존되는데 **평균선의 최고점은
    79% → 49% → 44%** 로 무너진다. 비용 근거가 각 주석에 있으므로 롤업 매핑을 바꾸지 말 것.
  - ⚠⚠ **D1 — `collectedSince` 를 '수집 시작' 이라 단정하지 말 것.** `vmperfMeta().firstTs` 는
    **prune 된 `samples` 의 MIN(ts)**(`vmperfDb.js:146`+`pruneVmperf`)라 실제 값은
    `max(수집 시작, 지금 − 보존일)` 이고 보존 기본은 90일이다. 그래서 90일 넘게 돌아간 포탈에서
    "더 긴 기간은 그만큼 시간이 지나야 채워집니다" 는 **거짓**이다(120·365일은 영원히 안 찬다).
    서버가 두 원인을 구분할 정보를 **갖고 있지 않으므로**(지워진 뒤에는 알 수 없다) `sinceNote`
    가 `kind:'either'` 로 **둘 다 말한다**. 응답의 `retentionDays` 를 빼지 말 것 — 빼면 판정이
    경계를 몰라 다시 단정한다. v2.493 '값이 없는 이유를 단정하지 말 것' 계열이다.
  - **D2 — 조용한 기간 대체**: `/tools/rightsize` 는 프리셋 밖이면 **7일**, `POST /vms/usage` 는
    **30일**로 떨어진다. 응답의 `requestedDays` 는 **캐시 객체 밖**에 둘 것 — 캐시 키가 정규화된
    `days` 라 안에 넣으면 다른 요청의 값이 섞인다.
  - ⚠⚠ **D3 — 최대 사용률의 분모는 '구간 평균 할당' 이라 100% 를 넘을 수 있다**(v2.578 검증에서
    실측 **192%** — 12시간 버킷에서 할당 729.7GHz · 최대 1,400.5GHz). 차트 y축이 `[0,100]` 이라
    그대로 두면 **조용히 잘려 100% 에 붙은 선**이 되고 그것은 '꽉 찼다' 는 거짓이다. 넘는 구간은
    **null 로 비우고 개수(`maxPctUnstable`)를 화면이 밝힌다**. ⚠ **클램프(`Math.min(100, …)`)로
    바꾸지 말 것** — 그것이 바로 조용한 보정이다. 절대량(GHz·GB)은 언제나 옳으므로 그대로 둔다.
  - **D4 — 같은 '7일' 의 해상도가 화면마다 다르다**(트리 2시간 · 리포트 30분 · 호스트 추이 30분 ·
    vCenter 합계 1시간). 전부 비용 근거가 있는 설계이므로 통일하지 말고 **각주에 적는다**.
    숫자를 문장에 박지 말 것 — 서버가 주는 `intervalSec`·`bucketMs` 만 쓴다(그래서 호스트·클러스터
    추이 응답에 `intervalSec` 을 추가했다).
  - **조용한 절단**: `/tools/waste/history` 에 `bucket=hour` 를 손으로 주면 365일 × 1시간 = 8,760점
    > 상한 3,000 이라 `ORDER BY b DESC LIMIT` 이 **최근 ≈125일만** 남긴다. `truncated`·`coveredDays`·
    `limit` 을 실어 화면이 밝힌다(v2.509 규약).
  - ✅ v2.510 계획의 **6번(vCenter 실측 설정 읽기)** 의 남은 절반 — `perfCounterMap()` 이 `<level>` 을
    버리던 것 — 은 v2.582 에 `perfCounterLevels()` 로 고쳤다(자기모순 주석도 정정. v2.586 에 이 줄을 갱신).

- ⚠⚠ **v2.746 — 가상머신 상세 C안: 사용률 분포 4패널 + 선택 칩 + 400px 목록. 칸·선택 판정은 서버 `inventory/vmDist.js` 하나다**
  (사용자 요청 "가상머신 상세가 텍스트만 나오는데 멋있게" → 시안 3안 중 C. `server/src/inventory/vmDist.js` + `routes/api/inventory.js /vms` +
  웹 `views/vmDistText.js`(순수)·`VmDistPanels.jsx`·`vmDist.css`·`Vms.jsx`. 회귀 `server/test/vmDist2746.test.js` + 웹 `vmDistText.test.js`·`vmDistRender.test.jsx` —
  변이 서버 15/15 · 웹 22/22 · 검토 수정분 20/20):
  · 칸 = 5% × 20(`usageBinOf` — 못 읽음·음수 null, 100 이상은 칸 19, 100 **초과**는 `over100` 으로 따로 센다). 75 는 칸 15, 90 은 칸 18 — 화면의 75%↑·90%↑ 와 같다.
    **분포·칸 선택은 POWERED_ON VM 만**(꺼진 VM 의 사용률은 낡은 값) — 나머지는 `off` 로 센다. 웹은 칸을 다시 판정하지 않는다.
  · 각 패널의 개수는 **다른 패널의 선택만** 반영한다(자기 선택으로 자기 칸이 0 이 되면 다른 칸을 고를 수 없다 — `deviceFacets.js` 와 같은 규칙).
    **KPI 8장은 선택과 무관**하다 — 응답 `totals`(KPI 집합)와 `total`(표·페이지 집합)은 선택이 있을 때만 다르다. 선택이 없으면 응답은 예전 본문에 `facets:{}` 만 더한 것과 바이트 단위로 같다(테스트 ④ — BASE 구현 오라클 대조).
  · 쿼리 `cpuBin`·`memBin`(`a-b` 칸 번호)·`power`·`osName` 은 `vmPaging.js VM_FILTER_KEYS` 에도 넣었다 — 선택을 바꾸면 옛 커서는 400 `cursor-query-mismatch`.
    `dist=1` 일 때만 분포를 계산한다. 형식 오류는 400 `bad-facet`(field)이고 **memoJson·paged 판정보다 먼저**다.
  · ⚠ 운영 앱은 `util/queryNormalize.js` 가 배열을 마지막 값으로, 객체(`키[x]=`)를 버림으로 바꾼다 — `req.query` 만 보면 '같은 키 두 번 → 400' 이 운영에서 성립하지 않는다.
    라우트가 원문 쿼리를 `parseVmFacets(q, { rawQuery })` 로 넘긴다(`facetShapeIssues`). 테스트 하니스도 그 정규화기를 라우터 앞에 단다 — 빼면 운영 경로를 보지 않는 테스트가 된다.
  · Guest OS 키는 앞뒤 공백을 지운 원문(대소문자 그대로) · 비면 `~` · 200자에서 자르되 서로게이트 쌍 가운데서 자르지 않고 끝 공백을 지우며 `toWellFormed` —
    분포에 나온 이름을 그대로 다시 보내면 같은 키가 된다(검토 RV-S1·C-02: 200번째가 공백이거나 쌍 가운데서 잘리면 그 줄을 눌러도 0대였다).
  · 웹: '보이는 응답이 지금 선택으로 받은 것인가' 는 `selectionView().current` 하나 — 페이저·칩 개수는 current 일 때만 쓴다(선택을 바꾼 직후 한 렌더는 옛 응답이라
    옛 커서로 '다음 페이지' 가 켜졌다). 선택만 바뀐 동안 직전 응답을 흐리게 둔다(필터·GPU 가 바뀌면 예전처럼 Loading). 막대 칸의 aria-pressed 는 **그 칸 하나만 고른 경우**뿐
    (`binButton` — 90%↑ 구간 안의 칸은 '구간에 포함'). 패널의 POWERED_OFF 라벨은 '꺼짐'(KPI '정지' = 전체 − 구동은 그대로). 좁은 화면은 표 대신 2줄 목록이고
    `.vmd-mlist` 는 `max-height:64vh`(없으면 문서가 4만 px 로 늘었다). CSS 는 전부 `.vmd` 아래 · uppercase 금지 · 색은 var(--…).
  · ⚠ 조건(queryKey)이 바뀌면 쪽 번호 기록을 **실제로 비운다**(`vmPageText.navSync` + Vms.jsx 효과). `navView` 는 무시만 해서, 2페이지에서 막대를 골랐다가 '모두 해제' 하면
    예전 커서가 살아나 2페이지로 돌아갔다(통합 Chromium 확인에서 발견 — 요청에 cursor 가 실려 나갔다).
  · ⚠ (같은 릴리스 CI) ReDoS 비율 테스트의 '옛 정규식 > 40ms' 하한은 **고정 입력 크기로 두지 말 것** — 빠른 러너에서 옛 판정이 34.5ms 로 나와 실패했다
    (`audit2744h` INJPKG-02 ③). 옛 판정이 하한을 넘을 때까지 입력을 두 배로 늘린 뒤 같은 크기로 새 판정을 잰다(`growUntilSlow` — 변이 검증: 새 판정을 O(n²) 로 되돌리면 실패).
  · ⚠ 정직 기록: 실운영 vCenter 의 사용률 분포(값이 한쪽에 몰린 경우의 막대 높이)는 보지 못했다 — 목 데이터 2,242대로 확인했다.
- ⚠⚠ **v2.910 — 가상화 서버 허브(코드·테스트 표지는 v2.909 — 준비 중 main 이 2.909.0(통합 장비 검색)을 먼저 써서 2.910.0 으로 게시) (시안 `docs/design/vm-screen` 시안 1 · 사용자 컨펌 2026-11-06 '시안 1 · 신호 만들어 · 타일로 줄여 · 드로어로 · ⑨ 포함'). 신호 판정은 서버 `inventory/vmSignals.js` 하나다**
  (서버 `inventory/{vmSignals,vmByVcenter,vmTotals}.js` + `routes/api/inventory.js /vms`·`/vms/by-vcenter` + `vcenter/hostCorp.js corpIdentityOf·corpUnknownOf`(호스트·VM 법인별 공용) ·
  웹 `views/vms/*`(VmHubTabs·VmsByCorp·VmsAttention·VmDrawer·vmSeries·vmHubText·vmHub.css) · `Vms.jsx` 셸 · `vcd/VmObject.jsx` 요약 탭 · `topMenu.js vm.also` · `SpecialTools.jsx` 탭 줄.
  회귀 `server/test/vmHub2909.test.js`(8 · 변이 11/11 — 범위 4 · 판정 4 · 캐시 2 · 커서 1) + 웹 `views/vms/vmHub2909.test.jsx`(13)):
  · 신호 4종은 **새 기준을 만들지 않는다**: 과부하 = 구동 VM · CPU 또는 메모리 칸 ≥ 18(분포 패널 90%↑ 와 같은 `usageBinOf`) · 사용률 미수집 = 구동 VM · CPU/메모리 중 하나라도 못 읽음
    (과부하로 세지 않는다) · Tools 구버전 = `reports/compliance.js TOOLS_NEED_UPGRADE`(템플릿 제외 · 전원 무관) · 오래된 스냅샷 = 'VM 구성 점검' `snap-age` 그대로(`snapAgeDays`·예외 목록).
    '유휴 후보' 는 신호가 아니다(1주 평균 CPU 는 vCenter 성능 조회 — VM 정밀 검색 도구 몫). 웹은 신호를 다시 판정하지 않는다(서버 키 = 웹 `SIGNAL_ORDER` — 테스트가 서버 파일과 대조).
  · `/vms?signal=<키>` 는 **items·total 만** 거른다(KPI totals·분포는 그대로 — 패널 선택과 같은 규칙) · `signal` 은 `vmPaging.VM_FILTER_KEYS` 에 있다(바꾸면 옛 커서 400) ·
    `signals=1` 은 개수(`signalCounts` — **KPI 집합 기준**, 패널·신호 선택으로 줄지 않는다)와 항목별 `signals[]`(페이지 항목만 · 스냅샷 원본은 바꾸지 않는다). 둘 다 없으면 응답은 예전 그대로.
    형식 오류 400 bad-facet(field `signal`) — 같은 키 두 번·`signal[x]=` 도(`vmDist.facetShapeIssues(raw, keys)`). 캐시 키에 vm-hygiene 설정 개정(`rev`)을 넣는다(설정을 바꾸면 다음 요청부터).
  · `/vms/by-vcenter`: 법인 목록은 **범위가 먼저**(요청 vcenterId·region 으로 넓힐 수 없다 · 범위 밖 법인 이름도 싣지 않는다) · 평균은 구동 VM · 미수집 제외(`vmTotals.usageAvg` — /vms 와 한 벌) ·
    합계 줄 평균은 법인 평균의 평균이 아니다 · 모르는 법인(첫 수집 중·연결 실패·인증 정지이며 VM 0)은 null · 목록 밖 vCenter 의 VM 은 `unlisted` 줄 · memoJson + `scopeKey` + 설정 rev.
  · `/vms` totals 계산은 `inventory/vmTotals.js` 로 **글자 그대로** 옮겼다(vmDist2746 ④ 바이트 대조 통과) — 합의 순서를 바꾸지 말 것(부동소수).
  · **v3.21.0 `/vms/insight`(VM 탭 '분석' 보기 · 설계 `docs/design/vm-insight` · 집계 `inventory/vmInsight.js` · 회귀 `server/test/vmInsight3210.test.js`)**: **판정을 새로 하지 않는다** —
    조치 필요 · 신호 = `vmSignalsOf` · 사용률 칸 = `usageBinOf` 를 10% 로 접은 것(90%↑ = 과부하 칸) · 평균 = `usageAvg` 규칙 · 스냅샷 지난 일수 = `hygieneFindings` snap-age 사실 ·
    OS 계열 = `osKind` · Tools = `toolsRead` + `TOOLS_NEED_UPGRADE` · 모르는 법인 = `corpUnknownOf`(수 전부 null). **법인(vCenter)마다 한 줄**을 주고 **화면이 고른 줄을 더한다**
    (바로가기 복수 선택에 서버 왕복 없음 — 그래서 `vcenterId` · `vcenterIds` 를 받지 않는다 · 범위가 먼저 · `region` 만). 줄의 값은 더할 수 있는 모양이다: 평균은 `{ sum, n }` ·
    분포는 칸별 수 · OS 종류는 법인마다 50종까지(상위 8 만 주면 여러 법인 합의 상위 8 이 틀린다 — 접기는 화면) · 상위 목록은 법인마다 N(합집합의 상위 N 은 법인별 상위 N 의 합집합 안).
    기준값(스냅샷 기준 일수 · 구간 경계 · 크기 칸 · N)은 `thresholds` 로 싣는다(화면에 박지 않는다). 법인별 합 = `/vms` totals · signalCounts(테스트가 대조). memoJson + `scopeKey` + 설정 rev · VM 사이 `createYielder`.
  · **v3.22.0 `/hosts/insight`(Hypervisor 탭 '분석' 보기 · 설계 `docs/design/host-insight` · 라우트 `routes/api/hostInsight.js` · 집계 `vcenter/hostInsight.js` · 회귀 `server/test/hostInsight3220.test.js`)**:
    `/vms/insight` 와 같은 꼴(법인마다 한 줄 · 화면이 고른 줄을 더한다 · `vcenterId` · `vcenterIds` 받지 않음 · 범위가 먼저 · `region` 만). **판정을 새로 하지 않는다** —
    법인 · 클러스터 줄(상태 · 용량 · 여유 · HA · 수용 제어 · DRS · N+1) = `/hosts/corp` 의 `hostCorpOf` 를 같은 입력으로 · 확인 대상 · 과부하(CPU > 90) · 끊김 · 못 읽음 = `platformSummary.hostsSection` ·
    하드웨어 · 예기치 않은 재부팅 = `/hosts/checks` 의 `hostChecksOf` + `rebootsOf`(권한 `accessOf` 그대로 — 없는 묶음은 **키가 없다**, 0 이 아니다) · 사용률 칸 = `usageBinOf` 10% 접기 ·
    VM 할당 · 호스트당 VM 수 = `vmSumsOf`(템플릿 제외). 클러스터 칸(`clusters[]`)은 hostCorp 클러스터 줄 + 법인마다 '독립 호스트' 한 줄(`hostStats` — N+1 판정 없음 null).
    모델 · 버전 · 제조사는 법인마다 상한까지(접기는 화면) · 평균 `{ value(hostCorp 값), sum, n }`. 못 읽음(usageUnknown) · 용량 모름(capUnknown) · 여유 제외(headroom.excluded) · 설정 미수집(cfgUnknown)은 따로 센다 ·
    개수 모르는 법인은 `unknown:true` + 수 전부 null. 캐시 = memoJson + `scopeKey` + 권한 판본(`accessOf` 결과 c/h/a — 역할 글자 아님) · 60초(재부팅이 로그 DB 를 읽는다) · 호스트 사이 `createYielder`.
    ⚠ 이 라우트는 `/hosts/:id` 보다 먼저 등록한다. 법인별 합 = `/hosts/corp` 법인 줄 · `/hosts` 합계 · `/hosts/checks` 수(테스트가 실제 라우터로 대조).
  · 웹: 탭 `#/vms/<list|corp|attention>`(첫 조각 vms — 탭 id 그대로) + 도구 6개 링크(`#/tools/<k>` — 도구 키 그대로 · 권한 없으면 숨김 · 그 도구 화면 위에도 같은 줄 · `topMenu vm.also` 로 메뉴 위치 유지).
    법인별·조치 필요는 **15초 폴링 금지**(열 때 1회 + 다시 읽기 · 늦은 응답 버림). KPI 8장 → 타일 5장(값은 그대로 `unitText` — v2.629 고정 테스트 · vCore 는 vCPU 와 같은 값이라 한 줄).
  · VM 클릭 = 오른쪽 드로어(`VmDrawer` — 720 미만 전체 시트). **예전 모달 기능을 빠짐없이**: 버튼 6 · KV 17 · 섹션 6(`EntityDetail.jsx` 에서 꺼내 재사용 — 복제 금지).
    ‹ › · ↑↓ 는 **표가 그린 순서**(DataTable onVisible — 정렬 반영). z-index 150/151 — 드로어 안에서 여는 공용 Modal(200)이 위에 온다. 24h 추이는 열 때 1회(`vmSeries.useDaySeries` — 꺼진 VM 은 조회 안 함 · AbortController).
    `EntityDetail type='vm'` 모달은 다른 화면(검색·호스트 VM 목록 등)에서 그대로 쓴다 — 이 화면만 드로어다.
  · ⚠ 1440 에서 표 오른쪽 열은 가로 스크롤 밖으로 밀린다(현황 표는 v2.898 부터 그랬다 — A/B) — **열을 늘리지 말 것**(신호 열을 끝에 두면 보이지 않았고, VM 다음에 끼우면 기본 정렬 열 CPU 값이 잘렸다 — 그래서 신호는 VM 이름 아래 줄 배지). 법인별 표는 10열로 맞췄다. 이 앱에는 전역 a 글자색이 없다 — class 없는 링크는 `.vmh` 범위 토큰 색.
  · 개체 보기 요약 탭 4/5/3(`.vmo-grid` — 1280 미만 2열 · 760 미만 1열). 신호는 `VCenterDetail` 의 /vms 폴링에 `signals=1`. 시안의 '백업' 카드는 VM 행에 값이 없어 넣지 않았다(지어내지 않는다).
- **v2.913 — VM 상세 · 성능 그래프(코드·테스트 표지는 v2.911 — 준비 중 main 이 2.911.0(장비 검색) · 2.912.0 을 먼저 써서 2.913.0 으로 게시)(시안 `docs/design/vm-perf` ①②③④ · 사용자 컨펌 2026-11-06 '개선' = 기본값 6가지). 성능 조회는 지표 4개를 한 번에(로그인 1회) · 성능 화면은 개체 보기 › 모니터 첫 섹션 · vCenter 트리의 VM 클릭은 드로어**
  (서버 `vcenter/soapClient.js fetchEntityMetrics·pickPerfInterval·parseHistoricalIntervals·perfRetention` · `routes/api/vmMetrics.js parseMetricTypes·synthMetrics` ·
  웹 `components/vmperf/{VmPerfView.jsx,vmPerfText.js,vmPerf.css}` · `components/VmMetrics.jsx`(링크 단추만) · `vcd/{VmObject,HostObject}.jsx` 모니터 탭 · `VCenterDetail.jsx` + `vcd/treeRows.js` · `vms/vmSeries.jsx`.
  회귀 `server/test/vmPerf2911.test.js`(6 — 가짜 vCenter 로그인 수) · 웹 `components/vmperf/vmPerfText.test.js` · `views/vcd/treeRows.test.js` · `views/vmPerf2911.test.jsx` · `audit2744k.test.js`(409 skip 정지를 VmPerfView 로)):
  · `GET /vms|hosts/:id/metrics?types=cpu,mem,disk,net` 은 **login 1회 · QueryPerf 1회**(`queryEntityPerfMulti` — 축소 근거 리포트와 같은 길). 단건 `type=` 은 그대로(호환). 응답 `series{cpu,mem,disk,net}{unit,points|null,error}` ·
    실제 쓴 롤업 `interval`·`sampleSec` · `retention`(vCenter `historicalInterval` — 6시간 캐시 · 못 읽으면 기본값 + `retentionSource:'default'`) · `refreshSec` · `overloadPct`(= `vmSignals.OVERLOAD_PCT` — 화면에 90 을 박지 않는다).
    범위 밖 404 · 인증 정지 409 `authStopped`(manual 통과) · 직접 수집 대상 아님 409 `skipReason`(manual 도 막음)은 **복수 지표에서도 같다**(authStopGate 한 벌).
  · 과거 창은 `start/end` + 서버가 창의 **나이**로 롤업을 고른다(`pickPerfInterval` — 요청보다 가늘게 가지 않는다 · 보관 밖은 1년 롤업 — vCenter 가 빈 답을 주면 화면이 '표본 없음'). 실시간은 창 없음(최근 1시간 · maxSample 180).
    카운터가 없는 지표는 던지지 않고 그 계열만 `error`(나머지는 그린다).
  · 웹 `VmPerfView`: 기본 24시간(모달은 실시간이 기본이었다 — 열 때 로그인 1회) · 실시간만 응답 `refreshSec` 마다 자동 갱신 · 409 authStopped/skip 이면 멈춤(`vmMetricsText` 한 벌 · `audit2744k` 가 고정) ·
    ◀ 이전 · 슬라이더(놓을 때만) · 날짜로 이동 — 뒤로 갈 수 있는 칸은 응답 `retention` 에서 `maxBackOf`(24시간 창은 1달 · 7일·30일 창은 1년 · 실시간·1년은 없음) · 결측은 선을 끊고 분모에서 뺀다(`seriesStats`) ·
    차트는 SVG 직접(recharts 를 개체 보기 경로에 더 싣지 않는다) · CSV 는 받은 값으로 브라우저가 만든다(서버 호출 없음 · `canCsv`). 꺼진 개체는 실시간 세그먼트를 잠근다.
  · `📈 성능 그래프 보기` 7곳(VM 모달 · 드로어 · VM 개체 머리 · 호스트 모달 · 호스트 개체 머리 · 호스트 전체 페이지)은 **링크**(`#/vcenters/<vc>/vm|host/<id>/monitor`) — vcenterId 를 모르면 그리지 않는다(id 를 콜론에서 자르지 않는다). `MetricModal` 은 지웠다(대안 ⑤ 미채택).
  · vCenter 트리(호스트 및 클러스터 · VM 및 폴더 · 검색 결과)의 VM 클릭 = `VmDrawer`(가상화 서버와 같은 컴포넌트) · ‹ › ↑↓ 는 `treeVmRows`(보이는 트리 순서 · 펼침 무관 · 검색은 cap) · 개체 보기로 가면(해시에 obj) 드로어를 닫는다 ·
    호스트 · 데이터스토어 모달은 그대로 · `EntityDetail type='vm'` 을 쓰는 다른 5곳(알람 · 탐색 · Platform VM 검색 · VmLink · 호스트 전체 페이지)은 **그대로**(질문 ① 기본값 — 다음 후보).
  · 드로어 · 개체 보기 요약의 24h 스파크(`vmSeries.useDaySeries`)는 `types=cpu,mem` 한 번(예전 2회 로그인 → 1회).
  · 남긴 것: 엣지 위임 vCenter 의 성능을 그 엣지 포탈에서 보는 링크(`findRemoteServer` 안내)는 넣지 않았다(옛 모달에도 없던 것 — 다음 후보).
    → ✅ **v2.927 에 해결**(아래 v2.927 '엣지 위임 vCenter 의 성능' — 관리자에게 담당 엣지 포탈 링크).
- **v2.927 — VM 상세 · 성능 그래프 후속 3건(코드·테스트 표지는 v2.926 — 준비 중 main 이 2.926.0(리눅스 성능)을 먼저 써서 2.927.0 으로 게시)(사용자 선택 A '성능 화면·드로어 후속' · 표준)**(웹 `components/EntityDetail.jsx` · `vmMetricsText.js` · `vmperf/VmPerfView.jsx` · `views/VCenters.jsx` ·
  서버 `vcenter/authStopGate.js skipExtra` · `routes/api/vmMetrics.js edgeHint`. 회귀 `server/test/vmPerf2926.test.js`(3) · 웹 `views/vmPerf2926.test.jsx`(6) · `audit2744k`(링크)):
  · **VM 상세는 드로어 한 벌** — `EntityDetail type='vm'` 은 `VmDrawer` 로 위임한다(동적 import — VmDrawer 가 EntityDetail 의 섹션을 import 하는 순환을 끊는다 · `rows:[]` 라 ‹ › 잠김 ·
    signals 없는 항목은 '신호를 함께 받지 않았다'). 알람 · 탐색 · Platform VM 검색 · `VmLink`(도구 표 · 호스트 VM 목록 모달) · 호스트 전체 페이지가 자동으로 드로어다. 옛 VM 모달 본문은 지웠다.
    모달(z 200) 안에서 연 드로어(z 151)는 그 모달의 쌓임 맥락 안에서 모달 본문 위에 그려진다(Chromium 확인) — 드로어 z 를 올리지 말 것(드로어가 여는 공용 Modal 이 아래로 간다).
  · **엣지 위임 vCenter 의 성능**: 409 skip(site) 본문에 담당 엣지 포탈 주소 `edge:{id,name,url}` — **관리자만**(`isAdminReq` · 관리 주소 가림 규칙) · 수집 서버 등록부 `remoteAgent` 일치(id/name · 대소문자 무시) ·
    url 없으면 싣지 않는다. 화면은 `edgePortalHref(edge, vcHash(...monitor))` 로 같은 화면 링크(새 창 · '따로 로그인' 안내). 판정 · 사유 문구 · 로그인 0 은 그대로(`respondIfVcAuthStopped` 의 `skipExtra` 훅).
  · **vCenter 상세 `key={site.id}`**: 같은 페이지에서 해시로 다른 vCenter 의 개체로 건너뛰면 옛 `obj` 가 남아 '이 VM 이 없습니다' 가 떴다(A/B 재현) — vCenter 가 바뀌면 새로 마운트.
- **v2.963 — 목록 없이 연 VM 드로어의 신호 · 남은 경로 실검증(사용자 선택 '①② · 표준')**(서버 `routes/api/inventory.js /vms/lookup` · 웹 `views/vms/{vmSeries.jsx useVmSignals·signalsFromLookup, VmDrawer.jsx}`.
  회귀 `server/test/vmDrawerSig2963.test.js`(3 — `/vms?signals=1` 과 같은 VM 에 같은 신호 대조 · 원본 스냅샷 불변 · 범위 밖 null) · 웹 `views/vms/vmDrawerSig2963.test.jsx`(6)):
  · `/vms/lookup?signals=1` → `{ vm:{...vm, signals}, snapAgeDays }` — 판정은 `/vms` 와 같은 `vmSignalsOf` + 같은 문맥(`vmSignalCtx`) · **사본에** 싣는다 · signals 없으면 응답 모양 그대로 · 범위 밖은 예전처럼 `{vm:null}`.
  · 드로어는 `vm.signals` 가 배열이 아닐 때만 **열 때 1회** 묻는다(폴링 없음 · AbortController · 늦은 응답 버림) — 첫 렌더부터 '신호 확인 중'(받지 않았다고 말하지 않는다) ·
    실패는 '읽지 못했습니다' · 그 VM 이 응답에 없으면 '찾지 못해 계산하지 못했습니다'(신호 없음으로 말하지 않는다) · 기준 일수는 prop(목록 응답) 우선.
  · ⚠ **`/alarms` 에는 VM 알람이 없다**: 포탈 알람 규칙은 호스트(끊김 · 유지보수 · CPU · 메모리) · 데이터스토어(사용률 · 접근 불가)뿐이고(`soapClient.js` mkAlarm · 목 생성기 같음) REST 폴백은 알람을 만들지 않는다 —
    알람 화면의 VM 클릭(`ENDPOINT.vm`)은 지금 실데이터로 일어나지 않는다. Chromium 은 VM 알람 행을 **주입**해 경로만 확인했다(드로어 · 신호 정상). vCenter 자체 트리거 알람은 별도 카드(`vcinfo`)다.
  · 엣지 포탈 링크(v2.927)는 실 엣지 환경에 이 컨테이너가 닿지 않아 **409 응답을 주입**해 Chromium 1440/400 으로 확인했다(안내 아래 · 새 창 · 주소 = 엣지 url + 같은 해시 · `window.opener === null`).
- **v2.975 — ESXi 호스트 상세도 드로어 한 벌(사용자 요청 '가상화 호스트 정보도 vm 처럼 깔끔하게' · 시안 `docs/design/host-drawer` · 컨펌 '기본값대로')**
  (웹 `views/hosts/{HostDrawer.jsx, hostDrawerText.js}` · `components/EntityDetail.jsx`(호스트 가지 위임 · `HostCfgSection foldValues`) · `views/{VCenterDetail,Hosts}.jsx` · `views/vcd/treeRows.js treeHostRows` ·
  `views/vms/vmSeries.jsx useDaySeries(…, { entity, delayMs })`. 서버 변경 없음. 회귀 웹 `views/hosts/hostDrawerText.test.js`(18) · `views/hosts/hostDrawer2975.test.jsx`(12) · `views/vcd/treeRows.test.js`(+3)):
  · **호스트 모달은 없다** — `EntityDetail type='host'` 는 `HostDrawer`(동적 import · `rows=[]`)로 위임한다. 알람 · 탐색 Top-N · IP 관리 소유 호스트 · 통합 성능 모니터링이 자동으로 드로어다.
    남은 모달은 데이터스토어뿐. `HostBasicRows` 는 개체 보기 요약 · 전체 페이지가 쓰므로 지우지 않는다. 드로어 뼈대는 VM 과 같은 `.vmh-drawer`(새 틀을 만들지 않는다).
  · **판정을 새로 하지 않는다**: 신호 줄 = `hostChecksText.reasonBadges`(호스트 표 사유와 같은 목록 · 같은 순서 — 테스트가 대조) · 사실 줄 = `hostCfgText.findingDetail` · 임계값 숫자는 `CPU_ATTENTION_PCT`.
  · **점검 묶음(`/hosts/checks`)은 vCenter 마다 1회**(드로어가 열려 있는 동안 기억 · 폴링 없음) — 호스트 표에서 열면 표가 가진 `checks.byId` 를 넘겨 **다시 묻지 않는다**(Chromium 확인: 요청 0).
    못 받은 묶음(권한으로 빠진 `hw`·`boot` 키 · 수집 안 된 `veeam` · 실패)은 '이상 없음' 으로 세지 않고 `checksGap` 이 따로 말한다. 읽는 중에는 '확인 중'.
  · **24시간 추이는 잠깐 기다렸다 조회**(`delayMs` 400ms) — ‹ › 로 빠르게 넘길 때 지나친 호스트마다 vCenter 로그인이 생기지 않게(Chromium 확인: 5번 넘겨도 마지막 1건). VM 드로어 기본값(0)은 그대로다 — **같은 문제가 VM 에도 있다(남긴 것)**.
  · 끊김 · 무응답 호스트는 사용률 · 추이 · 구성 판정을 그리지 않는다(`—` · 단위 없음). 타일은 좁다(640px 에서 안쪽 약 110px) — **한 줄에 한 가지만**(처음 판본은 '32코어 · 72.5 / 76.8 GHz' 가 잘렸다).
  · ‹ › 순서는 연 곳을 따른다: 트리 = `treeHostRows`(검색 중이면 일치한 호스트) · 호스트 표 = `DataTable onVisible` 이 준 행 · 그 밖 = 잠김. 폴링으로 값이 바뀌면 같은 id 의 최신 행을 그린다.
  · `.vmh-acts > .login-btn, .logout-btn { margin: 0 }` — 공용 단추의 바깥 여백(로그인 화면용 4px)이 드로어 단추 줄을 어긋나게 했다(VM 드로어도 같이 고쳐졌다 · Chromium 확인).
  · 실 vCenter · 엣지에서는 확인하지 못했다(이 컨테이너) — 끊긴 호스트 · 점검 호스트 · 점검 묶음 실패는 **응답을 주입**해 확인했다. 모달 안에서 연 호스트 드로어(IP 관리)는 따로 보지 않았다(VM 드로어와 같은 CSS).
- ⚠⚠ **v2.697 — VM 구성 속성(B10)은 30초 인벤토리 요청에 싣지 않는다 — 오래된 VM 부터 주기당 상한만큼 다시 읽는 캐시다**
  (`server/src/vmcfg/`{parse.js(순수 파서·판정·엣지 정제),cache.js,collect.js} + `soapClient.js` 배선 + 웹 `views/vmcfg/vmCfgText.js` + `EntityDetail.jsx VmCfgSection`.
  회귀 `server/test/vmCfg2697.test.js`(변이 5/5) + 웹 `vmCfgText.test.js`(서버·웹 판정 대조)):
  · 구성 16개 경로(`VM_CFG_PATHS`)는 30분, `config.hardware.device` 는 6시간 주기 · 주기당 1,000/150대 · 한 주기 추가 조회 예산 20초(넘기면 다음 조각을 시작하지 않는다).
    **경로는 전부 vSphere 5.0+ 에 있는 것만** — 없는 경로 하나가 RetrievePropertiesEx 전체를 InvalidProperty 로 만든다. 그 오류는 그 종류만 갱신 주기만큼 쉰다.
  · 캐시에 없는 VM 은 `cfg`·`dev` 키 자체가 없다(= 미수집) — 화면이 '아직 읽지 않았습니다' 라고 말한다. 불리언·수치는 못 읽으면 null, limit -1 은 '무제한'.
  · 엣지 수신은 `sanitizeVmCfg`·`sanitizeVmDev`(아는 필드만) · 인벤토리에서 사라진 VM 은 prune · 상태는 `storeStatus().vmCfg`.
  · 판정 코드(`VM_CFG_CODES` 15종)는 서버·웹 두 벌이고 테스트가 같은 입력으로 대조한다 — 코드를 더하면 웹 `VM_CFG_TEXT` 도. ② VM 점검 묶음(A3·A4·A5·A16·A18·A20)이 이 데이터를 쓴다.
- ⚠⚠ **v2.698 — 특수 기능 'VM 구성 점검'(`vm-hygiene`). 판정은 `server/src/vmhygiene/analyze.js` 하나이고 B10 판정(`vmCfgFindings`)을 그대로 쓴다**
  (`vmhygiene/{analyze,settings,notifier}.js` + `routes/api/vmHygiene.js` + 웹 `views/tools/VmHygieneTool.jsx`·`views/vmcfg/vmHygieneText.js`, 사용자 요청 A3·A4·A5·A16·A18·A20.
  회귀 `server/test/vmHygiene2698.test.js` + 웹 `vmHygieneText.test.js` — 변이 4/5 검출, 남은 1종은 결과가 같은 동등 변이(`numOrNull('')` 이 이미 null)):
  · 코드 집합 = 서버 `ALL_CODES`(B10 15 + 이 모듈 6) = 웹 `ALL_TEXT` 키(테스트 대조). 설정 범위 `RANGES` 도 서버·웹 대조.
  · **유령 스냅샷 후보 = 스냅샷 0개 + 델타 파일 있음**(`soapParse.snapshotInfo orphanDeltaGB` — 이미 받는 layoutEx 에서 계산, 왕복 0). 파일 목록이 없으면 null(모름) ·
    스냅샷이 있으면 델타는 정상 체인이다. 엣지 수신 `INV_NUM_KEYS` 에 넣었다. 포탈은 파일을 지우지 않는다(v2.505 규약).
  · 스냅샷 생성일을 모르면 나이를 판정하지 않는다 · 템플릿은 판정 밖(개수만) · 예외 목록(이름·메모 부분 일치)은 스냅샷 정책만 빼고 개수를 밝힌다 ·
    cfg/dev 를 아직 읽지 않은 VM 은 `coverage.notCollected` 로 '구성 판정에서 빠졌다' 를 화면이 말한다.
  · 알림은 기본 꺼짐 · 하루 한 번(시각 이후) · 엣지(`config.agent.centralUrl`)는 보내지 않는다 · 상태 파일 `vm-hygiene-state.json`(등록·손상 보존).
  · ⚠ 칩 버튼은 `whiteSpace:'normal' + maxWidth:'100%'` — 긴 판정 제목이 400px 에서 페이지를 38px 밀어냈다(Chromium 측정).
- ⚠⚠ **v2.699 — ESXi 호스트 구성·보안(A1·A9·A11·A12). 수집은 호스트 전용 캐시 `hostcfg/cache.js`(VM 캐시와 나눴다) · 판정은 `hostcfg/parse.js` 하나**
  (`hostcfg/{parse,cache,collect,analyze}.js` + `routes/api/hostHygiene.js` + 웹 `views/tools/HostHygieneTool.jsx`·`views/hostcfg/hostCfgText.js` + 호스트 상세 `HostCfgSection`.
  회귀 `server/test/hostCfg2699.test.js` + 웹 `hostCfgText.test.js` — 변이 6/7 검출, 남은 1종(InvalidName 처리 제거)은 호출부 catch 가 같은 결과를 내는 동등 변이):
  · ⚠ **VM 캐시(`vmcfg/cache.js`)에 호스트를 넣지 말 것** — 그 prune 은 VM ref 집합 기준이라 매 주기 호스트 항목을 지운다.
  · ⚠ **prune 은 인벤토리의 호스트 전부(`allRefs`) 기준**이다 — 읽을 대상(연결된 호스트)으로 prune 하면 끊긴 호스트의 직전 값이 사라진다(테스트 고정).
  · 경로는 5.0+ 만 본 요청에 · `config.lockdownMode`(6.0+)는 따로 요청하고 InvalidProperty 면 그 vCenter 는 다시 묻지 않는다(`noLockdownPath`) ·
    고급 설정은 `ADV_OPTIONS` 이름마다 QueryOptions(없는 이름은 그 값만 null) · 허용 수준은 QueryHostAcceptanceLevel · 인증서는 HostCertificateManager.certificateInfo.
    6시간 주기 · 주기당 40대 · 예산 15초(시작 전 예산을 넘기면 `cut`). 엣지 수신은 `sanitizeHostCfg`(아는 필드만).
  · 값은 '모름(null)' 과 '없음(빈 값·0)' 을 구분한다 — `syslogHost:''` 는 '설정 없음'(판정), null 은 '아직 안 읽음'(판정 안 함). `ntpServers:[]` 도 읽은 값이다.
  · 드리프트는 같은 클러스터의 **값을 아는 호스트끼리**만(standalone·한 대짜리 클러스터는 밖) · 다수값이 동률이면 `majority:null` 이고 양쪽을 다 표시한다.
  · 끊긴 호스트·미수집 호스트는 판정하지 않고 `coverage` 로 센다. 수집 상태(`status` — vCenter 오류 원문)는 전체 범위 관리자에게만.
  · 정직 기록: vLCM 이미지 준수(REST)는 넣지 않았다 · 실장비 응답(QueryOptions 값 타입·certificateInfo·lockdownMode)은 합성으로만 확인했다.
- ⚠⚠ **v2.700 — 데이터스토어·경로 점검(A2·A17·A19). 멀티패스·vSAN 은 호스트 캐시의 '선택 경로 묶음', DS 운영 속성은 DS 전용 캐시(`dscfg/`)**
  (`dscfg/{parse,collect,analyze}.js` + `hostcfg/parse.js parseMultipath·parseVsan` + `routes/api/storagePaths.js` + 웹 `views/tools/StoragePathsTool.jsx`·`views/dscfg/dsCfgText.js`.
  회귀 `server/test/dsCfg2700.test.js` + 웹 `dsCfgText.test.js` — 변이 7/7):
  · `hostcfg/collect.js OPTIONAL_GROUPS` — 잠금 모드·vSAN·멀티패스를 각각 따로 요청하고 InvalidProperty 면 **그 묶음만** 다시 묻지 않는다(`no*Path`). 새 버전 의존 경로는 여기에 묶음으로 더할 것.
  · ⚠ **멀티패스는 `<path>` 블록만 훑는다** — LU 블록 안에 `<lun>` 태그가 중첩돼 LU 로 자르면 틀린다. 단일 경로 판정은 **공유 LUN(FC·iSCSI·FCoE 전송)만**(로컬 디스크·CD-ROM 은 정상).
  · DS 오버할당은 **내림**(149.9% 는 150% 가 아니다 — 자체 테스트가 잡았다) · 사용량을 모르면 판정하지 않는다 · SIOC 는 마운트 2대 이상 VMFS/NFS 만.
  · VMFS 주 버전은 30초 요청의 `info` 에서 뽑는다(왕복 0, `vmfsMajor` — 중앙 `INV_NUM_KEYS`). SDRS 는 부모 moref 'group-p' 규칙의 **추정**이고 화면이 그렇게 말한다.
  · vSAN 분할 = 보고 멤버 최소값 < vSAN 호스트 수(같으면 정상 — 테스트 고정). ⚠ vsanHealth API(리싱크·객체·헬스 점수)는 읽지 않는다 — 화면이 말한다.
- ⚠⚠ **v2.707 — 경영 보고 묶음(C6·C11·C7). 새 수집 없음 — 이벤트·스냅샷·B10 캐시만 읽는다**
  (`availability/analyze.js` · `cost/{analyze,settings}.js`(`cost-rates.json`) · `migration/analyze.js` + 라우트 `vmAvailability.js`·`costShowback.js`·`migrationReadiness.js` +
  웹 `views/bizreport/*Text.js` + `VmAvailabilityTool`·`CostShowbackTool`·`MigrationReadinessTool`. 회귀 `server/test/biz2707.test.js`(변이 9/9) + 웹 `bizreport/biz2707.test.js`):
  · C6 가동률 = 1 − 정지 ÷ 측정 구간. 측정 구간 = max(기간 시작, 그 vCenter 이벤트 수집 시작, **그 VM 의 마지막 생성·복제·배포·등록**) ~ 그 vCenter 이벤트가 온전한 마지막 시각(로그 폴러의 마지막 수집 성공 — 지금과의 차이가 max(1시간, 수집 주기×3) 안이면 지금. v2.731 A2-01 — 예전 '~ 지금' 은 수집이 멈춘 꼬리를 정상 가동으로 셌다).
    정지 = 끔·일시정지 → 다음 켬(지금도 꺼져 있으면 지금까지). 첫 전원 이벤트가 '켬' 이면 그 전은 꺼져 있던 것이다. 재부팅·재설정·HA 재시작·켜기 실패는 **횟수만**.
    판정 안 함: 이벤트를 받은 적 없는 vCenter(lastTs 없음) · 끔 이벤트 뒤 켬 이벤트 없이 지금 켜져 있음(inconsistent) · 기간 내내 꺼짐(offAll). 법인 합산 = 정지 합 ÷ 측정 합.
    ⚠ '사람이 끈 정지' 판정의 시스템 계정 정규식에 **빈 대안 `^(|…)` 을 넣지 말 것** — 모든 문자열과 맞아 사람 판정이 항상 거짓이 됐다(자체 테스트가 잡았다).
  · C11 단가는 월 단가 · **빈 칸 = null(계산 안 함) · 0 = 무료** · 꺼진 VM 정책 기본 storage · 합계는 단가가 있는 항목만(partialRates). 태그 기준은 첫 태그 하나(multiTag 로 밝힘).
    단가 저장은 admin + 전체 범위 + 감사. 비용은 할당 기준이고 청구서가 아니다(화면이 말한다).
  · C7 등급 blocked > caution > ready > unknown — **막힘은 미수집이어도 사실**이라 먼저 판정하고, 그 밖에서 cfg·dev 중 하나라도 없으면 unknown. 준비율 분모는 판정한 VM(unknown 제외).
    코드 `MIG_CODES` 는 서버·웹 두 벌(테스트 대조). 가상 호환 RDM 은 막지 않는다(물리 호환만).
- ⚠⚠ **v2.706 — 운영 점검 묶음(C5·C4·C2·C3). 새 수집은 '실시간 통계 최근 창' 하나뿐이고, 나머지는 이미 받는 이벤트·호스트 캐시에 얹었다**
  (`vmlife/analyze.js` · `hostcfg/reboots.js` · `contention/{parse,cache,collect,analyze}.js` + 라우트 `vmLifecycle.js`·`contention.js`·`hostHygiene.js /reboots` +
  웹 `VmLifecycleTool.jsx`·`ContentionTool.jsx`·`HostHygieneTool RebootPanel`·`EntityDetail PerfcSection`. 회귀 `server/test/ops2706.test.js`(변이 8/8) + 웹 `views/ops2706.test.js`·`hostCfgText.test.js`):
  · ⚠⚠ **운영 이벤트는 별도 부분 인덱스 `idx_events_ops`**(`OPS_TYPES` = 생성·삭제 + 가용성 + 호스트 운영) — `idx_events_tracked` 에 종류를 더하면 옛 DB 의 인덱스 정의와
    `INDEXED BY` 가 어긋난다. 두 목록은 겹치지 않는다(테스트 고정). 가용성 종류(`AVAIL_TYPES`)는 v2.707 C6 이 같은 경로로 읽는다.
  · C5: VM 은 이벤트 이름으로 묶는다 · VmRemovedEvent 는 '디스크 삭제' 와 '인벤토리 제거' 를 구분하지 못한다(화면이 말한다) · '지금 있는가' 는 이름 대조이고 첫 수집 중이면 null.
  · C4: 스크래치·로그 위치·진단 파티션·BlueScreenTimeout 은 호스트 캐시(`ADV_OPTIONS`·`configManager.diagnosticSystem`). **못 읽은 값은 판정하지 않는다** —
    로그가 스크래치를 따라가는데 스크래치를 모르면 null. 원격 syslog 가 빈 값('')일 때만 'logs-lost'(null 은 모름). 재부팅 분류는 계획(24h 안 유지보수·종료) → 예기치 않음(2h 안
    연결 끊김) → 원인 불명(그 시간대 이벤트를 받았음 = 수집 시작이 부팅 2h 전보다 이르고 부팅 뒤 이벤트가 있음) → 이벤트 없음. 원인을 단정하지 않고 근거 이벤트를 싣는다.
  · C2·C3: 실시간(20초) 통계 최근 15표본을 VM 50개·호스트 25개 묶음 QueryPerf 로(`CONTENTION_*` — 기본 켜짐·15분·주기당 400·15초 예산). Ready %/vCPU = ms ÷ (20,000 × vCPU) × 100,
    `cpu.latency` 는 ×100 값 · -1 표본은 버리고 vCPU·카운터를 모르면 null(0 아님) · 판정은 창 **평균**, 최대는 근거. 측정 안 함·오래됨(max(45분, 주기×3))은 '경합 없음' 이 아니라 따로 센다.
    DS 지연은 호스트 `datastore.*` 인스턴스(UUID) ↔ `ds.dsUuid`(info url) — 못 잇는 UUID 는 개수로. 이웃 VM 은 **상관**이다(화면이 말한다). 엣지 수신은 `sanitizeVmPerfc`·`sanitizeHostPerfc`.
  · 정직 기록: 실장비 vCenter 응답(실시간 통계·HostDiagnosticSystem·BlueScreenTimeout 타입)은 확인하지 못했다(목·합성 입력).
- ⚠⚠ **v2.705 — 인벤토리 증분 수집(B1 — WaitForUpdatesEx). 기본 꺼짐이고, 실패하면 그 주기는 전체 조회다**
  (`vcenter/updateSession.js` + `soapClient.js collectFromVCenterSoap` 의 `INV_TYPES`·`INV_SPECS` + config `VC_WAIT_UPDATES`·`VC_WAIT_UPDATES_FULL_MS`.
  회귀 `server/test/waitUpdates2705.test.js` — 변이 8/8):
  · vCenter 마다 **주 수집과 별도의 오래 사는 세션** + 전용 PropertyCollector + 필터. `maxWaitSeconds=0`(기다리지 않는다) · 잘림이면 같은 호출에서 이어 받는다.
  · 바뀐 속성 이름이 **요청 경로와 정확히 같을 때만** 적용하고, 더 깊은 경로·op add 는 그 객체만 RetrieveProperties 로 다시 읽는다(부분 변경을 합치다 틀리면 오류 없이 틀린 값).
    enter 는 전체 값이다(이전 속성을 남기지 않는다).
  · 실패는 상태를 버리고 던진다(DestroyPropertyCollector + Logout) → 수집기가 그 주기를 예전 전체 조회로. **abort 는 폴백하지 않고 그대로 던진다**(데드라인 규약).
    세션 로그인 거부는 30분 쉰다(접속처·자격증명 지문이 바뀌면 즉시 재시도). 6시간마다 처음부터 · 15분 미사용 세션 정리.
  · ⚠ `updateSession.js` 는 `soapClient.js` 를 import 하지 않는다 — 클라이언트는 호출자가 `makeClient` 로 넘긴다(순환 SCC 상한 `arch2579`).
  · ⚠ 정직 기록: 실장비 vCenter 의 UpdateSet(특히 changeSet name 이 요청 경로보다 깊게 오는 빈도)은 확인하지 못했다 — 깊게 자주 오면 재조회가 늘어 이득이 줄어든다.
    스냅샷 `vcenter.invFetch.refetched` 로 확인할 것. 설정은 포탈 단위다(엣지 하나에서 먼저 켤 것).
- ⚠⚠ **v2.704 — vCenter 속성 조회는 페이지로 받는다(B2 — RetrievePropertiesEx). 파서는 한 벌이다**
  (`vcenter/soapClient.js #retrieveSpec` + `soapParse.js retrieveResultToObjectXml` + config `VC_PROPS_PAGING`·`VC_PROPS_PAGE_SIZE`·`VC_PROPS_MAX_PAGES`.
  회귀 `server/test/retrievePaging2704.test.js` — 변이 7/7):
  · `retrieveProperties`·`retrieveManyObjectProps` 가 Ex + Continue 로 받는다. 응답의 `<objects>` 를 `<returnval>` 로 바꿔 **기존 `parseObjectContent` 를 그대로** 쓴다
    (파서를 두 벌 두면 자기닫힘 같은 수정이 한쪽에만 들어간다). 토큰은 **첫 objects 앞**에서만 읽는다(속성 값 안의 `<token>` 원소를 토큰으로 읽지 않는다 — 테스트 고정).
  · 실패하면 `CancelRetrievePropertiesEx`(외부 신호 무시 — 정리 호출) · `MethodNotFound` 면 그 클라이언트 동안 예전 방식 · 다른 오류(NoPermission 등)는 폴백하지 않는다 ·
    페이지 상한을 넘으면 오류 + 취소. objects 없이 returnval 에 바로 obj 가 오는 응답(옛 모양)도 읽는다(버리면 인벤토리가 통째로 빈다).
  · ⚠ 가짜 vCenter 테스트를 쓸 때 연산 이름 `RetrievePropertiesEx` 를 함께 처리할 것 — `audit2598d` 가 정확히 `RetrieveProperties` 에서만 매달려 실패했다.
  · `retrieveObjectProps`(단일 객체)는 바꾸지 않았다. ⚠ 정직 기록: 실장비 vCenter 로 확인하지 못했다(가짜 서버).
- ⚠⚠ **v2.703 — 코어 라이선스 산정(A13) + 태그·사용자 지정 속성 점검(A15). 규칙을 모르면 산정하지 않고, 못 읽은 vCenter 는 '확인 안 됨' 이다**
  (`corelicense/analyze.js` + `routes/api/coreLicense.js` + `tags/{parse,collect,policy,analyze}.js` + `routes/api/vmTags.js` + 웹 `views/tools/CoreLicenseTool.jsx`·
  `VmTagsTool.jsx`·`views/corelicense/coreLicenseText.js`·`views/tags/vmTagsText.js` + `EntityDetail.jsx VmTagsSection`. 회귀 `server/test/coreLicense2703.test.js`(변이 6/6)·
  `vmTags2703.test.js`(변이 7/7) + 웹 문구 테스트 2종):
  · 코어 규칙 = 호스트마다 **소켓 × max(16, ceil(코어/소켓))**(`MIN_CORES_PER_SOCKET`). 소켓(`summary.hardware.numCpuPkgs` → `host.cpuSockets`)·코어를 모르면 그 호스트는
    산정하지 않고 개수를 밝힌다. vSAN 추가분은 `VSAN_TIB_PER_CORE`(none 0 · vvf 0.25 · vcf 1) 기준 전체 합으로만 낸다. 보고된 코어 라이선스 비교는 **부분 합이면 하지 않는다**.
    엣지 수신 `INV_NUM_KEYS` 에 `cpuSockets` — 위임 vCenter 는 엣지 2.703 이 필요하다.
  · 태그는 vAPI REST(`/api/cis/tagging`, 7.0U2+)를 **인벤토리 수집 안에서 `tagRefreshMs`(기본 6시간)마다** 읽는다(`TAG_SCAN`·`TAG_REFRESH_MS`). REST 세션을 따로 연다.
    사용자 지정 속성은 SOAP `CustomFieldsManager.field` + VM `customValue`. 실패해도 **직전 값을 유지**하고 오류만 남긴다. 엣지 수신은 `sanitizeTagInv`(아는 필드·상한·예약어 VM 참조 거부).
  · 상태 판정은 `tags/analyze.js tagStateOf` 하나(웹 `vmTagsText.js` 와 키 1:1). 못 읽은 vCenter 의 VM 은 '누락' 이 아니라 '확인 안 됨'. 정책(`tag-policy.json` — 설정 파일,
    비밀 없음)은 `rev` 충돌 409 · preserveCorrupt · 저장은 admin + 전체 범위 + 감사. CSV 는 `data.csv`.
  · poolSettled 결과는 `{status, value|reason}` 이다 — `r.ok` 로 읽지 말 것(초판이 그랬다).
  · ⚠ 정직 기록: Broadcom 코어 규칙은 공개 공지 기준(계약마다 다를 수 있다). vAPI 태그·customValue 응답은 실장비로 확인하지 못했다(목 데이터 · 합성 입력).
- ⚠⚠ **v2.702 — VM 이동·구성 변경 이력(A7·A8). 원천은 logs DB 의 vCenter 이벤트이고 상세는 수집 시점에 `detail` 열로 싣는다**
  (`vmchanges/{eventDetail,analyze}.js` + `logs/db.js trackedEvents` + `routes/api/vmChanges.js` + 웹 `views/tools/VmChangesTool.jsx`·`vmchanges/vmChangesText.js` +
  `EntityDetail.jsx VmChangesSection`. 회귀 `server/test/vmChanges2702.test.js`(변이 7/7) + 웹 `vmChangesText.test.js`):
  · 상세는 이동·구성 변경·권한/역할 이벤트에만 싣는다(`TRACKED_TYPES` — 모든 이벤트에 붙이면 장기 보관 DB 가 커진다). 4KB 상한, 잘린 JSON 은 저장하지 않는다.
  · ⚠⚠ **vSphere 이벤트 인자는 같은 태그가 중첩된다** — `<host><host type="HostSystem">host-2</host><name>esx-b</name></host>`. 첫 닫는 태그에서 끊으면 이름을
    놓쳐 '도착 호스트 모름' 이 된다(자체 테스트가 잡았다). `eventDetail.js inner` 는 깊이를 센다. 장치 xsi:type 에는 숫자가 들어간다(`VirtualE1000`).
  · ⚠ 조회는 `INDEXED BY idx_events_tracked`(부분 인덱스) — 통계가 없으면 플래너가 `(vcenterId,ts)` 인덱스로 기간의 **모든 이벤트**를 훑었다(EXPLAIN 실측 — 테스트가 계획을 고정).
    옛 DB 는 `detail` 열을 table_info 로 확인해 더한다(v2.603 규칙). 2.702 이전 이벤트는 상세가 null 이고 화면이 개수로 밝힌다.
  · VM 은 이벤트 엔티티 **이름**으로 묶는다(동명 VM 구분 불가 — 화면이 말한다). 과다 이동 기준 = 7일에 10회를 기간에 비례(`churnThreshold`, 최소 3).
  · 이벤트를 받은 적 없는 vCenter·수집 꺼짐·최소 심각도 > info 는 '이동 없음' 이 아니다(`coverageNote`). 읽기 상한 20,000(`truncated`) → v2.932: 화면은 행을 모으지 않고 조각으로 흘려보내며 센다(`trackedEventsEach` · 누적기 `createMovesAcc`·`createChangesAcc` · 상한 `SCAN_MAX` 30만 · 잘리면 `coveredSince` — 그 시각 이후는 빠짐없이). CSV 만 `READ_MAX` 2만(시험 `vmChanges2932`).
  · VM 상세는 `/tools/vm-changes/of`(30일·20건, 범위 밖 VM 404) — 모달은 `white-space: nowrap` 을 물려받으므로 이력 줄에 `whiteSpace:'normal'` + 그리드 트랙 `minmax(0,1fr)` 이 필요하다
    (Chromium 판독에서 오른쪽이 잘려 발견 — 같은 원인으로 구성 점검·클러스터 칸의 각주도 잘리고 있어 함께 고쳤다).
  · ⚠ 정직 기록: 실장비 이벤트 본문(configChanges·PermissionAddedEvent)은 합성 입력으로만 확인했다.
- ⚠⚠ **v2.701 — 클러스터 HA·DRS 점검(A6) + 호스트 네트워크(A10). 클러스터 구성은 클러스터 전용 캐시(`clustercfg/`)이고 vcenter.clusterCfg 로 싣는다**
  (`clustercfg/{parse,collect,analyze}.js` + `hostcfg/parse.js parseNetwork` + `routes/api/clusterCheck.js` + 웹 `views/tools/ClusterCheckTool.jsx`·`views/clustercfg/clusterCfgText.js` +
  `EntityDetail.jsx ClusterCfgSection`. 회귀 `server/test/clusterCfg2701.test.js` + 웹 `clusterCfgText.test.js`·`hostCfgText.test.js` — 변이 12종 중 11종, 남은 1종은 동등 변이):
  · `configurationEx` 는 VM 별 재정의(dasVmConfig·drsVmConfig)를 함께 실어 커진다 — **5개씩**·30분 주기·주기당 50(`CLUSTER_CFG_*`). HA 의 첫 `<enabled>` 만 HA 다(defaultVmSettings 안의 enabled 를 읽지 말 것).
  · 블록 추출은 선형 indexOf 이고 **태그 다음 글자가 공백·'>' 일 때만** 같은 태그다(`<rules>` 를 `<rule>` 로 읽지 않는다 — 테스트 고정). EVC 는 summary 를 읽었는데 키가 없으면 ''(꺼짐), summary 를 못 읽으면 null.
  · 판정: HA 를 켰는지 모르면 수용 제어·모니터링도 판정하지 않는다 · 단일 호스트 클러스터는 single-host 하나 · EVC 혼재는 **연결된 호스트**의 CPU 모델로만.
  · VM 상세의 '이 VM 의 규칙' 은 vmId 에서 **vCenter id 접두를 떼서** moref 를 얻는다(콜론 split 금지 — vCenter id 에 콜론이 있다). 상세 창은 `toolAllowed('cluster-check')` 를 먼저 본다(403 을 만들지 않게).
  · 엣지 수신은 `sanitizeClusterCfgList`(아는 필드만·규칙 50·VM 참조 100·클러스터 500). ~~vcenter 객체의 다른 필드(solutions 등)는 여전히 정제하지 않는다~~ → licenses·solutions 는 v2.742, **그 밖의 최상위 필드는 ✅ v2.938**(`central/vcenterTop.js` — 아는 키·형식만, 모르는 키는 이름·개수로 응답·콘솔에 · 수집기 키와 표를 대조하는 스윕 `vcenterTop2938`). 새 vcenter 필드를 수집기에 더하면 그 표에도 더할 것.
  · 네트워크(A10)는 호스트 캐시의 선택 경로 묶음 `noNetPath`(20대씩). 업링크 = 스위치 **직속 `<pnic>`**(브리지 nicDevice 아님) · 무차별 = **computedPolicy**(유효 정책) ·
    포트그룹 없는 표준 스위치는 판정에서 뺀다 · 링크 다운은 인벤토리 `host.nics[].link` 를 알 때만 · 포트그룹 드리프트는 목록이 잘렸으면(`pgsTotal > pgs.length`) 비교하지 않는다.
  · ⚠ 정직 기록: 실장비 응답(configurationEx·vswitch·proxySwitch XML)은 합성 입력으로만 확인했다. 위조 전송·MAC 변경은 vSS 기본값이 허용이라 판정하지 않았다(소음).

- **v2.771(점검 R6-F3)**: SOAP → REST 폴백은 **능력 부재의 증거**가 있을 때만(vim fault 는 MethodNotFound·NotSupported·NotImplemented 만, 그 밖의 vim fault 는 던져 lastGood 이월 — `soapFallbackAllowed`).
  VM 장치 조회 실패는 `vmGpuUnknown` 표지 + 직전 vm.gpu 이월(`carryVmGpu`) · 점검중 분기도 보존 창 안의 lastGood 을 싣는다(stale) · 위임 병합은 엣지 stale 을 보존(`edgeStale`)·공개 API 수집 시각 = min(receivedAt, staleSince).
  /summary 의 vCPU/코어·RAM 할당률은 용량 미상 호스트가 있으면 null + `hostsCapacityUnknown`. 남김: 재시작 직후(직전 스냅샷 없음) vmGpuUnknown 표지를 소비처(overview gpuVms·hardwareGpu·gpu/poller)가 아직 읽지 않는다.

- **v2.792 — vCenter › VM 및 폴더 'VM 목록 CSV · 엑셀(폴더 트리)'(Veeam·스냅샷 포함). 판정은 새로 만들지 않는다 — '백업 세부내용' 과 같은 `vcBackup → vmBackupView`, 한 칸 판단은 `backupStatus.backupVerdict`(= `viewClass`)**
  (사용자 요청 "vm 폴더에서 vm list export 할때 Veeam 백업여부, 백업여부 판단할 수 있는 snapshot 포함여부 포함해서 csv export" · 선택 '화면 기준 전체' · 표준 검증. 회귀 `server/test/vmListCsv2792.test.js` + 웹 `vcdVmList.test.js`):
  · `POST /veeam/vm-list.csv?vcenterId=`(읽기 POST — 본문에 화면 VM id) · 게이트 `requirePerm('data.csv')`(관리자 전용 · 웹 canCsv 와 같은 판정) · 조회 범위 밖 404(`vcOf`) ·
    받은 id ∩ 그 vCenter 인벤토리(남의 vCenter id 는 빠진다) · id 없으면 전체(`power:'noOff'` = 화면 visibleVms 와 같은 꺼진 VM 제외) · 상한 `VM_LIST_MAX_IDS`(2만 — /api 본문 1MB 안) 400 ·
    동시 1건(`exportBusy`) · 감사(대수만). 사람이 정한 표시(중요도·메모)는 백업 세부내용 도구 데이터라 싣지 않는다.
  · 열은 `veeam/vmListCsv.js` 하나: Veeam 상태는 '백업 대상·백업 중·대기·없음·연동 없음·모름' 을 나누고(모름 ≠ 없음), 스냅샷은 ① 지금 Veeam 임시 스냅샷(하루 넘으면 '잔존' 따로 — 백업 흔적으로 치지 않는다)
    ② 최근 N일 Veeam 계정 스냅샷 이벤트(모르면 '모름') ③ VM 의 전체 스냅샷(수·크기·최근·이름 — 사람이 만든 것 포함)을 따로 싣는다. 시각은 포탈 시각(머리에 UTC 오프셋).
  · 웹은 판정하지 않는다 — 보이는 VM(검색 중이면 일치 VM) id 만 보낸다(`vcdVmList.vmListRequest`). 검색 결과가 상한을 넘으면 잘라 보내지 않고 거절한다.
  · **엑셀(같은 대상·판정·게이트 — `POST /veeam/vm-list.xlsx`, 시안 https://claude.ai/artifact/MENTpVFxe9D4Y4XgAazpBg 승인 · 회귀 `vmListXlsx2792.test.js`)**: `veeam/vmListXlsx.js` —
    요약 · VM 목록(폴더 트리) · 데이터(행 단위 = CSV 와 같은 `vmListColumns`) · 읽는 법. 폴더 트리는 **엑셀 개요(행 그룹)** 로 접는다 — `outlineProperties.summaryBelow=false`
    (폴더 행이 하위 행 위 — 기본값(아래)이면 −/+ 가 엉뚱한 행에 붙는다) · 단계 = 폴더 깊이, **7 상한**(엑셀 한계 — 더 깊으면 7에 모이고 들여쓰기·'폴더 경로' 는 그대로).
    들여쓰기는 `alignment.indent` 에 **`horizontal:'left'` 를 같이** 줘야 적용된다(빠지면 엑셀·LibreOffice 가 무시 — 렌더 판독에서 확인). 폴더 행 수는 하위 포함 합계,
    Veeam 백업률 = Veeam 백업 ÷ **Veeam 상태를 아는 VM**(연동 없음·아는 VM 0대면 '—', 0% 아님). '먼저 볼 VM' 은 켜진 VM 의 확인 안 됨·모름 + 잔존(전원 무관), 템플릿·vCLS 제외.
    **워커에서 만든다**(`renderVmListWorkbook` — 2만 대를 메인에서 만들면 약 7초·최대 정지 5초, 워커는 최대 정지 62ms · 작성 중 실측) · 워커로는 열이 쓰는 인벤토리 필드만(`slimVmRows`).
    끄는 길 env `VM_LIST_XLSX_WORKER=0` · 시한 `VM_LIST_XLSX_TIMEOUT_MS`(기본 3분 = 웹 내려받기 시한). CSV 도 요청 경로에서 조각으로 만든다(`vmListCsvAsync` — 2만 대 약 130ms).
  · 폴더는 '폴더 1~N단계'(가장 깊은 VM 기준) + '폴더 경로' 열(`vmListCsv.folderParts` — 화면 `buildFolderTree` 와 같은 규칙: '/' 로 나누고 숨은 'vm' 을 뺀다). 열 수가 파일마다 다르니 **테스트는 그 파일의 머리로 열을 찾는다**.
  · **행 순서는 하나**(`vmListCsv.vmTreeCmp` — 라우트·엑셀 트리·데이터 시트·CSV 공용): 폴더는 화면 트리와 같은 **코드 단위 순서**(`Object.keys().sort()` — 'DMZ' < 'Dev'),
    같은 단계에서는 하위 폴더 먼저 그다음 직속 VM(이름 자연 순서). 검증 지적 2건(엑셀 폴더 순서 ≠ 화면 · CSV 경로 문자열 순 ≠ 데이터 시트)을 이것으로 맞췄다 — 라우트 정렬을 되돌리면 테스트가 깨진다.
  · 본문 `view`(search·all·noOff)는 **이름표일 뿐**(파일 이름·엑셀 '화면 조건') — 대상은 ids/power 로만 고른다. 모르는 값은 무시(검증 지적: 세 조건의 파일 이름이 같았다).
- **v2.795 — Veeam Enterprise Manager 를 vCenter 화면의 Veeam 출처로(VM 단위). 대조·수·판정 코어는 그대로 — EM 기록을 B&R 결과와 같은 모양(`jobs[]`·`vms[]`)으로 만들어 `resultsFor` 한 곳에서 합류한다**
  (사용자 요청 'EM 에서 등록되면 vCenter 화면에서도 등록되고 vCenter 세부 백업 내용에도 반영' · 결정 'VM 단위까지' · 'B&R 우선, 실패 시 EM' · 표준 검증. 회귀 `server/test/veeamEmVm2795.test.js`(변이 8/8)):
  · 수집(`veeam/em/client.js readVmBackups` — 항목 `vmBackups`): BackupTaskSession·VmRestorePoint 를 **새것부터 페이지로 받다가 기준보다 오래된 행에서 멈춘다**(날짜 필터 문법 미확인 — 기대지 않는다).
    항목 예산(env `VEEAM_EM_VM_BUDGET_MS`, 기본 120초)·페이지 상한이면 미완결 → 기준을 옮기지 않는다. 행은 결과 파일에 싣지 않고 `veeam/em/vmStore.js`(`veeam-em-vms.json`)에 합친다(폴러 `absorbVmRows`).
  · 저장소: 더 최신일 때만 덮음 · 진행 중 task 는 싣지 않는다(15분 주기 — 오래된 '백업 중' 금지) · 접속처 지문이 바뀌면 비움 · 서버 링크가 없는 행은 EM 의 백업 서버가 하나뿐일 때만 그 서버, 아니면 세기만(`ua`).
  · 출처(`veeam/em/sources.js`): vCenter 는 매핑 결과(수동 > 짝 B&R 등록 > 모름)만 — **모르면 어디에도 싣지 않는다**. 짝 B&R 이 이 vCenter 를 맡고 **지금 정상**(`routes/api/veeam.js brHealthy` —
    마지막 읽기 성공 ∧ `resultMaxAgeMs` 이내)이면 EM 을 빼고, 아니면 넣는다. 설정 매핑 표의 'vCenter 반영' 칸(`admin/veeamEm.js reflectOf`)도 같은 `brHealthy` 하나를 쓴다.
    VM 기록을 아직 저장하지 못했거나 서버를 가릴 수 없는 기록뿐이면 결과를 내지 않는다(뷰만 — '0대' 가 아니라 첫 수집 대기).
  · '연동됨' 판정은 `veeamLinked`(B&R 등록 ∨ EM 출처) 하나 — `serversForVcenter(...).length` 를 다시 직접 쓰지 말 것(EM 으로만 연동된 법인이 '연동 없음' 으로 돌아간다).
  · EM 기록은 `h:''`(vCenter 이름 없음) → `matchToVcenter` 가 moref 면 이름까지 같아야, moref 가 없으면 그 vCenter 에서 유일한 이름일 때만 짝짓는다. 복원 지점 수는 모른다(`rp:-1`).
    HierarchyObjRef 의 루트 GUID 는 vCenter 식별자와 같다는 보장이 없어 쓰지 않는다(문서와 사례 보고가 엇갈림).
  · 응답 캐시(backup-counts·summary·detail) 키에 `em${emSourcesRev()}`(VM 기록·매핑 리비전) — 새 기록이 60초 캐시를 기다리지 않는다.
  · ⚠ 실물 EM 응답 미확인(엔티티·필드는 문서 검색 결과 기준). 실물에서 행이 0이거나 서버 링크가 없으면 설정 › EM 수집 상태의 'VM 별 기록' 칩과 비고가 말한다.
- **v2.798 — VM 목록 내보내기 '필요한 항목만 고르기' + 계정 저장값. 열은 `veeam/vmListCatalog.js` 하나(key 고정 — 저장값에 남는다, 바꾸지 말 것)**
  ⚠ v2.800 정정: 이 창은 **백업 현황 › Detail 의 ‘CSV · 엑셀…’ 로 옮겼고** 디스크·파티션·구성·사용률 항목과 `multi:'partRows'` 는 지웠다(아래 v2.800). vCenter 화면은 VM 전체 정보 내보내기.
  (사용자 요청 "메모, TAG, 디스크 파티션 종류 등 구성 정보에서 내가 필요한 것만 선택해서 export" + "기본값 · 이름1~5 다섯 칸 · 저장하는 값 지정" · 시안 https://claude.ai/artifact/FS8Uk5piEnbFJE7qvLRWQW ·
  결정: 저장값은 계정 · 파일 시스템 종류 수집 포함 · 실시간 조회(생성일·UUID·NIC) 제외 · 표준 검증. 회귀 `server/test/vmListSelect2798.test.js`(변이 7/8 — 남은 1건은 전역 `denyDemoGuest` 가 먼저 막는 이중 방어) + 웹 `vmListExportText.test.js`):
  · `POST /veeam/vm-list.{csv,xlsx}` 본문 `cols`(고른 순서 = 열 순서 · 모르는 key 400) · 없으면 v2.792 열 그대로(`LEGACY_KEYS` — 머리·칸이 같다는 것을 테스트가 대조). `multi:'partRows'` 는 파티션 열을 고른 때만 행 반복 · `tagCols` 는 카테고리별 열.
  · 고른 항목에 필요한 소스만 읽는다(`needsOf`): Veeam 열이 없고 CSV 면 `vcBackup` 을 부르지 않는다(무겁다) — 엑셀은 요약·트리 시트가 써서 늘 부른다. 엑셀 '데이터' 시트는 라우트가 만든 표(`dataTable`)를 그대로 쓴다.
  · 값 규칙: 그 vCenter 에서 못 모은 소스(태그 수집 전·실패 · 게스트 파티션 이번 수집에 없는 VM · 구성 캐시 미도달)는 ‘수집 안 됨’(`MISSING`) · 못 읽은 값은 빈칸 — 0·없음 금지.
  · 저장값 `veeam/vmListPrefs.js`(`vm-list-prefs.json`) — 키는 **인증된 req.user.username**(본문 값 무시) · 'u:' 접두(‘__proto__’ 계정) · 저장할 내용은 사람이 고른 것만(고르지 않은 것은 불러올 때 지금 값 유지) ·
    손상 보존 → 쓰기 503 · 쓰기 게이트 data.csv + 관리자·운영자 · 칸에서 온 기본값(`def.from`)은 그 칸과 같이 바뀐다.
  · 파일 시스템 종류: `soapParse.parseGuestDisks` 가 `filesystemType` 을 읽고(`util/fsType.js fsTypeOf` — 영숫자·._- 32자, 그 밖은 버림) 엣지 정제(`sanitizeGuestDiskVms`)도 같은 함수 · `part_latest.fs` 열(ALTER — 없을 때만).
    ⚠ vSphere 7.0 이상이 주는 값으로 **추정**(실물 미확인) — 옛 판·엣지가 이 판 전이면 빈칸.
  · ⚠⚠ v2.799.1(사용자 보고 — Excel '내용에 문제가 있습니다 · 복구하시겠습니까?'): v2.792 부터 VM 목록 엑셀은 **매번** 손상 판정이었다. 'VM 목록(폴더 트리)' 시트가
    fitToPage(폭 한 장 인쇄)와 outlineProperties(개요 단추 위치)를 함께 쓰는데 exceljs 4.4.0 이 `<sheetPr>` 안에 pageSetUpPr 를 outlinePr **앞**에 쓴다(스키마는
    tabColor → outlinePr → pageSetUpPr). 바로잡기는 `util/xlsxSheetPrOrder.js`(exceljs 렌더 함수 하나를 스키마 순서판으로 — 워커가 불러오는 모듈이 import 해야 워커에도 걸린다).
    LibreOffice·openpyxl·exceljs 로 다시 읽기는 순서를 보지 않아 통과한다 — **엑셀 검증은 생성 XML 의 요소 순서를 직접 본다**(회귀 `server/test/xlsxSheetPr2799.test.js` — 인라인·워커, 변이 2/2).
- **v2.798 — EM 백업 서버 목록 보강 + 매핑 줄에서 '포탈에 B&R 로 등록'** (사용자 보고 'EM 에 등록된 서버가 많은데 전체 리스트를 못 가져온다 — 표에도 일부만' · 선택 '바로 등록' · 표준. 회귀 `server/test/veeamEmBs2798.test.js`(변이 4/4) + 웹 `backupEmText.test.js`):
  · `veeam/em/client.js completeBackupServers` — 목록(`/api/backupServers`)이 개요(`overview.backupServers`)보다 적을 때만 질의 서비스 `type=BackupServer` 로 다시 읽어 이름(대소문자 무시)으로 합친다.
    개요 수를 모르면 그대로(지어내지 않는다) · 질의 실패는 목록 유지 + 사유 · 인증 실패는 위로. 결과 `backupServersMeta`(개요·목록·합친 수) → 매핑 화면 `counts` 가 모자란 EM 을 경고로 밝힌다.
    ⚠ 원인은 **추정**(EM 계정의 역할·범위가 일부만 보이게 함) — 실물로 확인하지 못했다. 고친 뒤에도 경고가 남으면 그 EM 계정 역할부터 볼 것.
  · '포탈에 B&R 로 등록' 은 새 API 를 만들지 않는다 — 기존 `POST /admin/veeam/servers`(관리자·전체 범위·감사·비밀 봉인·SSRF 검사) 그대로 → 성공하면 `PUT /admin/veeam/em/map` 으로 그 줄을 짝짓는다(법인은 비워 B&R 등록을 따름).
    주소는 EM 이 아는 서버 이름을 미리 채울 뿐 — 접속 가능한지는 사람이 확인(화면이 말한다). 두 요청 모두 `r?.ok === false` 확인.
- **v2.799 — 특수 기능 'VM 전체 정보 내보내기'(`vm-export`) — 항목 고르기 · 출처 대체 · 계정 저장값. 열은 `vcenter/vmExportCatalog.js` 하나(key 고정 — 저장값에 남는다)**
  (사용자 요청 "VM 전체 정보 CSV 버그 수정 · 추가할 수 있는 정보 · 클로드 디자인으로 멋지게 · vm list export 참고" · 시안 https://claude.ai/artifact/FCUJ73AgKCxpzcr4J6Y6TC ·
  선택: 시안대로 · 표준 검증 · main 기준 독립. 회귀 `server/test/vmExport2799.test.js`(변이 10/11 — 남은 1건은 data.csv 게이트가 데모 계정을 먼저 막는 이중 방어) + 웹 `vmExportText.test.js`):
  · 출처(`src`)는 항목마다 하나 — snap(인벤토리) · cache(`vm.cfg`·`vm.dev`) · both(실시간 → 없으면 구성 캐시) · live(실시간 전용) · parts(실시간 guest.disk → 없으면 `partsForVcenter`) · tags(`tagInv`).
    실시간 보강은 `liveAvailability`(= `onDemandVcBlock` — 엣지 위임·비활성·점검중·인증 정지는 로그인하지 않는다) 하나로 판정하고, 접속 정보(비밀번호)는 판정 객체에 섞지 않는다(`liveGate`).
  · ⚠ 결함 재발 금지: 실시간 '성공' 이어도 **VM 마다** 속성이 왔는지로 판정한다(예전 `enriched ? 0 : ''` 는 응답에 없는 VM 의 NIC·디스크 수를 0 으로 썼다) ·
    Thin(추정)은 uncommitted 를 못 읽었으면 빈칸 · 메모리 결측 빈칸 · 시각은 `localStamp` + 머리에 시간대(예전 UTC …Z) · 장치 목록이 상한(32)에서 잘린 캐시는 디스크 수·합계를 쓰지 않는다.
  · 미리보기(`POST /tools/vm-export/preview`)는 **실시간을 부르지 않는다** — 실시간 칸은 ‘내려받을 때 조회’(예전: 화면을 열기만 해도 vCenter 전량 조회 + 60초 뒤 내려받으면 한 번 더).
  · 내려받기 `POST /tools/vm-export.{csv,xlsx}` · 예전 `GET /tools/vm-export.csv`(= ‘예전 CSV 그대로’ 100열) 모두 동시 1건(`acquireExport`) + 조건·행 수 감사(VM 이름 없음) · 내려받기 POST 는 `AUDIT_SKIP`(두 줄 방지).
    엑셀은 워커(`util/xlsxWorkerRun.js` — 새 엑셀은 이 공용 실행기를 쓴다; ipam·storage·veeam 의 기존 실행기 이전은 별건).
  · 저장값 `vcenter/vmExportPrefs.js` = `util/exportPrefs.js` 공장(파일 `vm-export-prefs.json`) — 규칙은 v2.798 `veeam/vmListPrefs.js` 와 같다(그쪽 이전은 별건).
  · 라우트는 `routes/api/vmExport.js`(ipamExport.js 에서 옮김) — 전부 data.csv + tools · 범위 밖 404 · 저장값 쓰기는 역할 게이트 먼저.
- **v2.800 — 내보내기 화면 분리(vCenter = 전체 VM · 백업 현황 = 백업)**
  (사용자 보고 "엑셀 다운 받으면 데이터가 안나와"(폴더 트리 시트가 Protected View 에서 빈 화면) + "export 는 여기(백업 현황 Detail)의 CSV 로" + "vCenter 는 전체 VM, 여기는 백업 — 분리" ·
  결정: 화면별 전용 창 · vCenter 쪽은 v2.799 VM 전체 정보 내보내기 재사용 · 표준 검증. 회귀 `vmListSelect2798.test.js` 갱신 · 웹 `vmListExportText`·`vcdVmList`·`audit2785e` 테스트):
  · 빈 시트의 원인(<sheetPr> 의 pageSetUpPr/outlinePr 순서)은 같은 날 다른 세션이 **v2.799.1 `util/xlsxSheetPrOrder.js`**(exceljs 렌더 순서 교정 — 위 항목)로 먼저 고쳤다.
    이 세션은 처음에 폴더 트리 시트에서 fitToPage 를 빼는 쪽으로 고쳤다가, main 병합 때 v2.799.1 로 통일하고 되돌렸다(폭 맞춤 인쇄 유지 · 수정 한 벌).
  · 화면 분리: vCenter › VM 및 폴더의 버튼은 ‘⤓ VM 전체 정보 내보내기…’(창 안에 `tools/VmExport.jsx` 를 그 vCenter 로 — 도구 권한 `toolAllowed('vm-export')`) ·
    백업 현황 › Detail 의 ‘CSV · 엑셀…’ = `VmListExportDialog`(백업 내보내기 — 대상: 화면에 보이는 VM(보기·검색 반영, `backupScreenRequest`, view `detail` → 파일 꼬리 `backup`) 또는 폴더).
    예전 `GET /tools/backup-detail.csv` 는 창 안 ‘예전 CSV(화면 열 그대로)’ 로 남겼다(외부 스크립트 호환).
  · `veeam/vmListCatalog.js` 는 백업 전용 — 묶음 기본 · 메모·태그·속성(+백업 표시) · 자원·IP(v2.792 열인 vCPU·메모리·스토리지·IP 만) · 스냅샷 · Veeam. 구성 항목을 다시 늘리지 말 것
    (같은 값을 `vcenter/vmExportCatalog.js` 와 두 벌로 만들게 된다). 예전 저장값의 사라진 항목은 불러올 때 빼고 개수를 알린다(`droppedCols`), `multi` 는 저장할 때 버린다.
- **v2.801 — VM 엑셀 꾸미기 · 폴더 트리 시트 · Veeam '여부' 두 항목 · 미리보기 크게 보기**
  (사용자 요청 "엑셀로 예쁘게, 가독성 좋게" · "디렉터리를 계층별로 — 폴더별로 나눠서" · "선택 항목에 veeam 마지막 백업 여부 / 백업용 snapshot 최근 생성 여부도" ·
  "미리보기를 전체화면 팝업으로" — 시안 https://claude.ai/artifact/5PT9nUWUwMPTxwURq3xm1h 승인 · 결정: 폴더 트리 시트 · 시안대로 전부 · 여부 기준 기본 1일. 회귀 `vmExcel2801.test.js`):
  · VM 전체 정보 엑셀 = 요약(`vcenter/vmExportSummary.js` — 고른 항목과 무관 · 인벤토리·구성 캐시 · 못 읽은 값은 unknown 으로 따로 · 부분 합은 '≥') · **폴더 트리**
    (뿌리 'vCenter / vm' → 폴더 → VM · 개요 단계 = 깊이(7 상한) · 폴더 행은 굵은 이름 + 회색 'N VM' · 합할 수 있는 열만 합(`SUM_KEYS`) · 전원·여부는 셈 · 열은 앞 20개 `TREE_COLS_MAX`)
    · 데이터 · 읽는 법. VM 목록 엑셀 폴더 트리도 같은 뿌리 행·표기(개요 단계가 한 칸씩 내려갔다 — `vmListXlsx2792` 갱신).
  · 서식은 `vcenter/vmXlsxStyle.js` 하나(두 엑셀 공용 · 워커 안전): 값은 그대로, 색·숫자 서식·줄무늬만. 종류는 **열 key** 로(`KIND_BY_KEY` — 테스트가 key 가 카탈로그에 있는지 본다).
    조건부 서식·수식은 쓰지 않는다(칸 고유 색을 덮고 '복구' 위험). ‘아니오’ 에 빨간 바탕을 칠하지 말 것 — 백업 안 된 VM 이 많은 법인에서 표 전체가 빨갛다(렌더 확인).
    웹 미리보기 칸 색(`web/src/views/tools/exportPreviewText.js cellTone`)은 이 규칙과 한 쌍 — 서버 테스트가 같은 입력으로 대조.
  · Veeam 묶음(VM 전체 정보)은 VM 목록 카탈로그 항목을 key·머리·칸 그대로 빌린다(`VEEAM_KEYS`). 판정 입력(vcBackup)은 veeam 라우트에 있어 **라우트끼리 import 하지 않고**
    `veeam/vmViewProvider.js` 에 veeam 라우트가 mount 때 함수를 건다(의존 방향 — arch2579). 걸린 것이 없거나 실패하면 null → 칸 '수집 안 됨'. Veeam 은 Veeam 항목을 골랐거나 엑셀(요약)일 때만 읽는다.
  · ‘여부’ 판정은 `backupStatus.recentBackupYn`·`recentBackupSnapYn` 하나(예 · 아니오 · 모름 — 연동 없음·Veeam 모름·이벤트 못 읽음은 모름). 기준 `YN_DAYS` 1·2·3·7(기본 1).
  · 미리보기 ‘크게 보기’(`components/ExportPreviewModal.jsx` — body 로 portal · 열 때 한 번 · 첫 100대 · 폴더별로 나눠 보기면 표 정렬은 끈다). 서버 상한: VM 전체 정보 `rows` 3~100 · VM 목록 ids 100.
  · ⚠ 성능(실측 6,000대 × 60열): 처음 판이 19.9초(예전 2.9초)였다 — 열 너비 계산의 `toLocaleString` 칸마다 호출이 5.6초. 숫자 길이는 직접 세고, 트리 열은 20개 상한으로 6.3초.
    나머지 비용은 exceljs 직렬화(워커 안이라 이벤트 루프는 막지 않는다). 칸마다 부르는 함수에 `toLocaleString`·`Intl` 을 넣지 말 것.
- **v2.802 — vCenter 화면 '호스트 · 클러스터 엑셀'(호스트 1대 = 시트 1장)**
  (사용자 요청 "호스트 및 클러스터 정보로 VM 처럼 멋지게 · 호스트에는 정보가 많으니 호스트 1개에 엑셀 sheet 1개 · 최대한 자세하고 많은 정보" —
  시안 https://claude.ai/artifact/HKxFuVeie66ddR2i8VxmFX 승인 · 결정: 시안대로 · 표준 검증. 회귀 `hostExport2802.test.js` · 웹 `hostExportText.test.js`):
  · 시트 = 요약(KPI 8칸 · 클러스터별 · 확인할 것) · 클러스터(HA · 승인 제어 · 모니터링 · DRS · EVC · 규칙 · 빌드 종류) · 호스트 목록(호스트 이름 = 그 시트 링크) ·
    호스트마다 한 장(머리 · KPI · 왼쪽 기본/클러스터/구성·보안 점검 · 오른쪽 네트워크/스토리지/하드웨어/온도/최근 재부팅 · 아래 VM 표) · 읽는 법.
  · **판정을 새로 하지 않는다**: 구성·보안 = `hostcfg/parse.js hostCfgFindings` + `clusterDrift`(드리프트 행) · 재부팅 = `hostcfg/reboots.js analyzeReboots`(라우트가 hostHygiene 과 같은 입력으로 읽는다) ·
    iDRAC 부품 = `idrac/invView.js inventoryView` partState · 업링크 끊김 = 구성 점검의 `net-uplink-down` 사실. 클러스터 묶음 = `clustercfg/analyze.js clusterRefMode`(열쇠 'r:ref'·'n:이름'·'standalone').
  · 화면 글자는 웹 `views/hostcfg/hostCfgText.js` 에 있다 — 서버 사본 `hostcfg/text.js`(번들 경계라 두 벌)를 테스트가 같은 입력으로 대조한다(날짜 줄만 다르다: 화면 = 브라우저 시각, 엑셀 = 포탈 시각).
  · 게이트: data.csv(관리자 전용 키) · 범위 밖 404 · 묶음 권한은 그 기능과 같은 판정(`accessOf` — tools + 도구 키 host-hygiene · cluster-check / iDRAC = `isAdminDetailUser`).
    권한으로 뺀 묶음은 그 자리와 '읽는 법' 에 사유를 적는다(조용히 빼지 않는다). ⚠ 지금은 data.csv 가 관리자 전용이라 내려받는 계정은 전부 관리자이고 묶음이 빠지는 경로는 실제로 열리지 않는다 —
    data.csv 를 운영자에게 열 수 있게 바꾸면 이 판정이 살아난다(그래서 지우지 않는다).
  · 세그먼트 `host-export` 는 특수 기능 카드 키가 아니다 — `toolAccess.UNMAPPED_TOOL_SEGMENTS` 에 사유와 함께 선언. 내려받기 POST 는 `AUDIT_SKIP`(라우트가 감사 한 줄) · 동시 1건 · 한 파일 최대 `HOSTS_MAX`(300)대.
  · 시트 안 링크는 규격 모양(`<hyperlink ref location>` — 관계 없음)으로 쓴다: `util/xlsxInternalLink.js`(exceljs 가 `시트!A1` 링크에 외부 관계 + location 을 둘 다 싣는다 — xlsxSheetPrOrder 와 같은 방식의 패치).
    ⚠ exceljs 는 **읽을 때** 이 링크를 되살리지 않는다(관계 기반만 읽는다) — 링크 검사는 XML 로 할 것. Excel · LibreOffice · openpyxl 은 location 을 읽는다.
  · 데이터스토어는 '이 호스트 VM 의 디스크가 놓인 곳'(VM 장치 캐시)이다 — 호스트별 마운트 목록은 수집하지 않는다(VM 이 없는 데이터스토어는 나오지 않는다 — 읽는 법에 적었다).
    vmk(VMkernel) 목록도 수집하지 않아 관리 IP 만 싣는다.
  · 실측(목 데이터 복제): 300대 · VM 4,800대 — 내용 120ms(메인) · 워크북 3.2초(워커 3.8초) · 1.7MB. 30대 0.5초.
- **v2.803 — 백업 현황 › Detail '백업 방식'(사람이 정한 값) · 표 6열(백업 = Veeam 또는 스냅샷 · Clone) · CSV·엑셀 반영**
  (사용자 요청 "업무 중요도 다음 '백업 방식' — Veeam · Clone · Config 백업 · 백업 안함" + "작업 열 대신 Clone 열" + "스냅샷은 Veeam 이 없을 때 Veeam 자리에" + "CSV/Excel 에도" ·
  시안 https://claude.ai/artifact/D9BQPJJdZ7XQ5iLr4F525V · 결정: 사람이 정한 값만(수집값으로 추정 안 함) · Clone 칸 = 복제 잡 마지막 실행 · 표준 검증.
  회귀 `server/test/backupMethod2803.test.js`(변이 2/2 — method 검증 제거 · PUT 키 목록에서 method 제거) + 웹 `backupViewText.test.js` v2.803 묶음):
  · 저장은 `veeam/backupMarks.js` 표시의 `method`('veeam'|'clone'|'config'|'none'|'') — 중요도와 같은 파일·같은 PUT(`/tools/backup-detail/marks`)·같은 게이트(역할 → 조회 밖 404 → 쓰기 밖 403 → 소속).
    글자는 서버 `backupStatus.METHOD_TEXT` = 웹 `backupViewText.METHODS`(테스트 대조) · 보기 필터 `method-*`(서버 VIEW_FILTERS = 웹 FILTERS + CRIT_FILTERS + METHOD_FILTERS).
  · Clone 칸 자료(`c`)는 **백업 방식이 Clone 인 VM 에만**(`vmBackupView`) — `vmclone/jobState.js cloneStateByVm` 이 실행 노드 기준으로 고른다: 중앙 직접 수집은 이 노드의 `job.lastRun`,
    엣지 위임(site)은 그 엣지의 보고(`dispatch.edgeStateOf` — VM 백업 센터 `mergeJobView` 와 같은 규칙). 보고가 없거나 담당 불일치면 '모름' — 이 노드의 낡은 기록으로 채우지 않는다.
    잡 파일을 못 읽으면 null(모름 — '잡 없음' 을 지어내지 않는다). 잡 이름·대상 경로는 싣지 않는다. Detail 응답 캐시 키에 `vmclone/store.js jobsRev()`(c) — 실행 직후에도 낡지 않게.
  · 예전 CSV(`/tools/backup-detail.csv`)는 '작업' 열을 지우지 않았다(파일 소비자 호환) — '중요도' 앞에 '백업 방식 · Clone 마지막 실행(UTC) · Clone 결과'.
    엑셀 폴더 트리 시트는 '백업 방식'(4)·'Clone'(6) 열이 들어와 폴더 행 병합이 (2~5)·(7~8), 잔존은 9번 칸 — 시트 열을 더 바꾸면 이 번호들을 함께 옮길 것.
  · v2.804(사용자 결정 '백업 방식도 반영'): 엑셀 요약 '먼저 볼 VM'(`vmListXlsx.watchList`)은 '백업 안함' VM 과 Clone 마지막 복제 성공 VM 을 '확인 안 됨'·'모름' 에서 뺀다.
    그 밖의 방식은 이유 앞에 밝히고, 잔존 스냅샷은 방식과 무관 · 표시 파일을 못 읽으면 방식으로 빼지 않는다.
  · v2.806: Summary 우선순위 VM(`backupStatus.priorityCandidates`)도 같은 규칙 — 백업 안함·Clone 은 gap(Veeam 미백업)이 아니고, Clone 은 `cloneBadOf`(잡 없음·마지막 실패·건너뜀 — 모름 제외)로 후보 · Config 는 gap 유지('확인 불가' 태그).
  · v2.807: 엑셀 'VM 목록(폴더 트리)' 폴더 행 4~6열 병합 = 방식별 수(`vmListXlsx.methodCountsRich` — 0 생략·미지정 회색·못 읽으면 '모름') · 2~3열 = 백업 판단 합계(예전 2~5 병합 · 6열 'Clone N' 은 이 합계에 흡수). 방식 색은 `vmXlsxStyle.METHOD_LOOK` 하나(키 = `METHOD_TEXT` — 테스트 대조) · 웹 미리보기 `exportPreviewText` 의 `m-*` 와 한 쌍(vmExcel2801 ⑥).
  · v2.814: Detail 응답 VM 에 `gb`(디스크 사용 GB — `backupStatus.gbOf`: 0 이상 유한수·1자리·모르면 null) · 웹 `backupViewText.fmtGb`·`methodGbTotals`·트리 agg `gb`/`gbUnknown` — 모르는 VM 은 합에 넣지 않고 따로 센다.
  · v2.817 EM 연결 현황: EM `hierarchyRoots` 수집(soft — 실패해도 다른 섹션 유지 · 응답 모양 추정) · `em/view.js matchVcenter` 는 host·이름 **정확 일치**만(autoBrMatch 의 앞 마디 비교를 되풀이하지 말 것) · 화면 연결 현황은 `ems` 전체(선택 EM 아님) — 회귀 `veeamEmLinks2817`.
    서머리 응답 캐시 키에도 `c${jobsRev()}`. Detail 단축키 V·C·G·N(`backupViewText.methodKeyOf` — 조합키·IME·반복·입력 칸이면 무시 · 같은 값이면 저장하지 않음).
- **v2.898 — vCenter 알람 · 최근 작업 · 권한 목록 · Linked Mode · 업데이트 · vLCM(`server/src/vcinfo/`) + 스냅샷 트리 · VM NIC**(사용자 요청 '수집하지 않음 항목 반영' · '전체 검증' — 변이 20건 중 2건 생존: 1건(작업 파서의 사유 구간 자르기)은 테스트를 보강해 검출, 1건(`tried`)은 판정에 영향이 없는 값이라 코드에서 뺐다).
  - **호출은 읽기 전용뿐**: SOAP `RetrieveProperties`(rootFolder.triggeredAlarmState · TaskManager.recentTask · Task.info · Alarm.info.name · AuthorizationManager.roleList · 이름) +
    `RetrieveAllPermissions`, REST `GET` 7개(topology/nodes · nodes/{n} · replication-status · appliance/update · update/pending?source_type=**LAST_CHECK** ·
    esx/settings/clusters/{c}/enablement/software · software/compliance). 확인 · 스캔을 일으키는 호출(`LOCAL_AND_ONLINE` · `action=scan`)을 넣지 말 것(`vcinfo2898` 이 소스로 고정).
  - **캐시는 스냅샷 vCenter 객체에 싣지 않는다** — `/vcenters` 가 vCenter 객체를 모든 인증 사용자에게 통째로 준다(권한 목록이 샌다). 엣지는 push 본문 `vcenter.vcInfo` 로 따로 보내고,
    중앙은 `sanitizeVcInfo` 로 정제한 뒤 vcenter 객체에서 **지우고**, `setInventory`(소유권 검사 통과) 다음에만 캐시에 넣는다.
  - 주기(`VCINFO_REFRESH_MS`): 알람 5분 · 작업 3분 · 권한 · Linked · 업데이트 · vLCM 6시간. 실패하면 직전 값 + 오류, 다음 시도는 `retryAt`(시한 · 중단은 5분, 그 밖은 주기 뒤) —
    권한 부족 vCenter 에 매 수집 주기 묻지 않는다. REST 는 셋 중 하나라도 때가 됐을 때만 세션을 열고, 그 로그인 거부는 그 종류의 오류로만 남긴다(authGuard 로 올리지 않는다 — tags 와 같은 판단).
  - vLCM: 이미지 관리(`enabled=true`) 클러스터만 준수를 묻는다. 시한에 걸리면 못 읽은 클러스터는 직전 값 + `partial`, 다음 시도는 오래 전에 읽은 클러스터부터.
  - 작업은 recentTask(끝나면 몇 분 뒤 사라진다)를 갱신 때마다 key 로 모아 24시간 · 200건 버퍼로 둔다 — 갱신 사이에 시작해 끝난 짧은 작업은 빠질 수 있다(화면이 그렇게 말한다).
    TaskInfo 파싱은 `<result>` · `<reason>` 앞까지만 본다(TaskReasonAlarm 의 entityName 을 작업 대상으로 읽지 않게).
  - 라우트 `GET /api/vcenter-info/:kind` — 종류별 requirePerm(알람 · 작업 · 권한 = inv.alarms, Linked · 업데이트 · vLCM = inv.hosts) → 범위 밖 · 없는 vCenter 404 → 권한 목록은
    `isAdminDetailUser` 만(403) → 작업 시작 사용자 · 알람 확인자 이름은 관리자 판본만. Linked 노드의 '포탈 등록' 짝은 **조회 범위 안 등록 주소와 같을 때만**(범위 밖 등록 여부도 알리지 않는다) ·
    발견한 노드 주소로 접속하지 않는다(SSRF · TLS 신뢰 규약).
  - 스냅샷 트리(`soapParse.snapshotTreeNodes`)는 이미 받는 `snapshot` XML 을 한 번 선형으로 훑는다(64개 · 이름 80자 · 설명 200자). VM NIC(`vmcfg dev.nics`)는 이미 받는
    `config.hardware.device` 를 넓혀 읽고, 'NIC 인가' 판정은 `soapParse.NIC_TYPE_RE` 하나(VM CSV 내보내기와 같다). 둘 다 키가 없으면 '아직 읽지 않음'(빈 배열 = 없음과 다르다).
  - 실 vCenter 로 확인하지 못한 것(정직 기록 — 조사 `docs/design/vcenter-tabs/README.md` §12): Lookup Service 는 쓰지 않았다 · `appliance/update` 는 SSO 그룹 권한이라 읽기 전용 계정에서
    403 일 가능성이 높다(추정) · 베이스라인 클러스터에 compliance 를 부르면 무엇이 오는지 모른다(그래서 부르지 않는다) · 응답 필드는 공식 바인딩(8.0.3) docstring 기준.
- **v2.901 — 수집 확장 3종 · VMXNET3 권장 · 점검 확정분**(사용자 요청 '버그 수정이나 개선' · '표준'). 회귀 `server/test/fix2901.test.js` · `vcinfo2898.test.js` · `dsCfg2700.test.js` · `clusterCfg2701.test.js`.
  - **NIC 팀 구성**: `hostcfg/parse.js teamingOf` 는 `inner(container,'nicTeaming')` 으로 읽는다 — 스위치 spec 의 `<policy>` 가 중첩이라 `inner(spec,'policy')` 는 안쪽 `</policy>` 에서 멈춘다.
    표준 스위치만 `teaming{policy,active,standby,failback}` · 분산 스위치는 null(모름) · 포트그룹은 유효 정책 글자. 엣지 정제 `sanitizeTeaming`(아는 정책 · NIC 이름 형식만).
  - **호스트별 DS 마운트**: `dscfg/parse.js parseMounts` 는 앞 mountInfo 끝과 이 원소 사이에서만 호스트 키를 찾는다(앞 원소의 키를 줍지 않게) · `hosts`(상한 · `hostsOmitted`) · `bad`(접근 불가 · 미마운트) ·
    판정 사실(ds-mount-partial)에는 개수만 싣는다(목록은 화면 값).
  - **리소스 풀**: `vcinfo` 종류 'pools'(inv.hosts) — 수집은 이미 받은 ResourcePool moref 만(`poolRefs`) · `parseAllocation` 은 중첩 `<shares>` 를 `first(xml,'shares')` 로 · 무제한 -1 · 상한 `POOLS_MAX`.
  - **VMXNET3 권장**: 판정은 `vmcfg/parse.js LEGACY_NIC`(E1000 · E1000E · PCNet32 · VMXNET · VMXNET 2) → 'nic-legacy'(info) 하나 — 웹 `vmCfgText.js` 와 대조 테스트 · 튜닝 계획 행 `cfg:nic-legacy`.
  - **Linked Mode 범위 가림**: 범위 계정에는 조회 범위 안 등록 vCenter 와 짝지은 노드만 이름(파트너 · 복제 이름도 — `maskLinkedForScope`) · 짝 못 지은 자기 자신도 가린다(이름을 지어내 짝짓지 않는다).
  - **엣지 vcInfo 계약(E3 · E7)**: 중앙 지원이 확인되면 키를 늘 싣고(`{}` = 비움) 모르면 키를 뺀다 — 중앙은 키가 없으면 직전 값을 유지 · `putFromEdge` 는 종류째 교체 · 엣지 `at` 은 받은 시각으로 자른다 ·
    받은 지 30분이면 낡음(`stale`) · 24시간이면 보이지 않는다(`EDGE_EXPIRE_MS` — 엣지가 멈춘 뒤 옛 권한 목록을 계속 보이지 않게). 못 읽은 알람 원소는 `unreadable` 로 센다(0건이 아니다 — E1).
  - **E6**: 장비 출력 정규식 규칙 — VM PCI 패스스루 주소는 `firstBacking`(indexOf · 조각 64KB). 게으른 `[\s\S]*?` 를 닫힘 없는 반복 태그 위에 두지 말 것(실측 132KB 1.3초).
- **v2.906 — 분산 포트그룹 팀 구성 · LACP · VLAN(`vcinfo` 종류 'dvpg')**(사용자 선택 'vDS 팀 구성 수집' · '표준'). 회귀 `server/test/dvpg2906.test.js`(변이 3/3) · 웹 `vcd/vcInfo.test.js` · `vcdTabsRender.test.jsx`.
  - **인벤토리 호출에 싣지 않는다**: `config.defaultPortConfig` 는 포트그룹마다 수 KB 라 매 수집 주기에 실으면 고RTT 법인 응답이 커진다 — vcinfo 6시간 주기로 따로, 수집이 이미 가진 포트그룹 moref 만(`dvpgRefs`).
  - 경로는 `config.defaultPortConfig` 통째로(선언 타입 DVPortSetting 의 하위 속성 경로를 쓰면 InvalidProperty 위험) · 업링크 포트그룹은 `tag` 의 `SYSTEM/DVS.UPLINKPG`(uplinkPg — 화면이 뺀다).
  - 값은 `<inherited>…</inherited><value>…</value>` 의 value(상속받은 유효 값) · failback = !rollingOrder(표준 스위치 `teamingOf` 와 같은 규칙) · 정책 이름은 `hostcfg/parse.js TEAMING_POLICIES` 한 벌.
  - LACP: vDS `config.lacpGroupConfig` 의 LAG 가 활성 업링크에 있으면 그 LAG, 아니면 포트그룹 `lacpPolicy`. vDS 호출이 실패하면 이름만 다시 읽고 `lagError`(LACP 는 포트그룹 설정만) ·
    이름도 못 읽으면 `dvsError`(화면이 '짝짓지 못함' 으로 말한다 — 지어내지 않는다). 호스트와의 짝은 hcfg.net 의 분산 스위치 **이름**(`dvpgRowsForHost`).
  - 실 vCenter 로 확인하지 못했다(추정 — 응답 모양은 공식 바인딩 기준): `config.lacpGroupConfig` 경로가 받아지는지 · 3rd-party DVS(타입이 VmwareDistributedVirtualSwitch 가 아님)면 vDS 호출 전체가 실패한다(lagError · dvsError 로 남는다).

- **ESXi 경로 카운터(v2.935 C-① — `server/src/storpath/`, 회귀 `test/sanStorPath2935.test.js`)**
  - vCenter perf `storagePath` 그룹(읽기 · 쓰기 · 지연)을 FC HBA 가 있는 호스트만 **한 시간마다 5분(표본 15개)** QueryPerf 로 읽는다(실시간 20초 · instance `*`).
    고RTT 함대에서 응답 크기를 묶으려는 선택 — 주기마다 200대(`STORPATH_PER_CYCLE`), 예산 10초 · 4대씩. 실시간 통계 수준 · 인스턴스 이름 형식은 실장비 미확인(추정).
  - 경로 → 타깃 WWN 은 인스턴스 이름(`fc.<node>:<port>-fc.<node>:<port>-<dev>`) 또는 `vmhbaN:Cn:Tn:Ln` + 멀티패스 rt 표(`hcfg.mp.rt`)로 푼다. 못 풀면 그 경로는 세지 않는다(0 이 아님).
  - 이력은 인메모리(호스트당 26개 — 5분 스냅샷 스윕)이고 귀속 엔진에는 **비율만** 넘긴다. 엣지가 보낸 `spath` 는 중앙에서 아는 필드만 정제한다(`sanitizeHostSpath`).
  - v2.940: 못 푼 경로 인스턴스 이름의 원문 표본 5개(`unparsedSamples` — 120자 · 제어문자 제거 · 엣지 정제 포함)를 남기고 호스트 상세 '이름 못 푼 경로' 에 마우스를 올리면 보인다 — 이름 형식이 실장비 미확인이라 처음 붙은 현장에서 확인할 근거.
- **v2.958 `/tools/vm-track` 의 `?region=`**(허브 범위 바): 사용자 범위(`scopedVcenterIds`)와의 **교집합**으로만 좁힌다(`vmtrack/scopeIds.js trackScopeIds`) · 맞는 vCenter 가 없으면 빈 Set(전체로 넓히지 않는다 — service 는 `scopeIds.has` 로만 거른다) · `vcenterId` 가 있으면 region 은 무시. 회귀 `test/vmtrackScope2958.test.js`.
- **v3.2.1 — vim25 데이터 객체는 스키마 원소 순서로 보낸다(vCenter SOAP 역직렬화는 순서를 지킨다)**(코드·테스트 표지는 v3.0.1 — 준비 중 main 이 3.1.0 · 3.2.0 을 먼저 써서 3.2.1 로 게시 · 사용자 보고 'network 끊으려고 하는데 안 돼' · '전체 검증'). VM 사양 변경의 NIC 연결 해제가
  'SOAP 500: Required property allowGuestControl is missing from data object of type VirtualDeviceConnectInfo' 로 늘 실패했다 — `startConnected · connected · allowGuestControl` 순서였다
  (스키마: migrateConnect? · startConnected · allowGuestControl · connected · status?). NIC 추가도 같은 순서였다(같은 거부 추정).
  - connectable 조립은 `server/src/vcenter/connectInfo.js` 하나(사양 변경 토글 · NIC 추가 · VM 복제 NIC 끊기). 밖에서 `<connectable><…>` 를 조립하면 소스 스윕이 막는다.
  - 장치 edit 은 **읽은 장치 본문을 그대로** 되돌려 보내고 connectable 만 바꾼다(MAC · addressType · DVS 포트 · slotInfo 보존 — govc device.connect 와 같은 방식). `key`+`backing` 만으로 다시 만들면 빠진 칸을 vCenter 가 무엇으로 채울지 모른다.
  - 사용자가 바꾸지 않은 `allowGuestControl` 은 읽은 값을 지킨다. 본문(`deviceInner`)과 `backingXml` 은 열거 불가 — GET `/vm/:id/hardware` 응답에 DVS connectionCookie 를 싣지 않는다.
  - 새 vim25 쓰기(deviceChange · RelocateSpec 등)를 손으로 조립할 때는 govmomi `vim25/types` 필드 순서(= WSDL sequence)와 대조하는 테스트를 둘 것. 회귀 `server/test/nicConnectInfo301.test.js`(변이 9/9 · 반증 1인).
  - 남긴 것(반증 판독 — 실환경 미확인): 프로비저닝 RelocateSpec 의 스토리지 정책이 `<profile><profile …><profileName>` 모양이다(스키마는 배열 원소 하나 + 필수 `profileId`) — 정책을 입력한 클론은 거부될 것으로 본다.
- **v3.10.15 `/tools/vm-track` `vcenterList[].region`**: 화면의 리전 선택용(스냅샷 `location.region` 그대로 · 없으면 빈 글자). `?region=` 의 교집합 규약(v2.958)은 그대로.
- **54회차 F4 · F5 — 못 읽은 하드웨어 수치는 null(0 아님)**(2026-11-16 · 회귀 `server/test/leftoverC56.test.js` · web `components/vmReconfigText.test.js`):
  ① VM 사양 변경 `provision/reconfig.js parseHardware` 는 못 읽은(빈 값 · 수 아님 · 0 이하) vCPU · 코어/소켓 · 메모리 · 디스크 용량을 **null** 로 싣고, `buildReconfigSpec` 은
  현재 값을 모르는 항목의 변경을 **막는다**(fail-closed — 라우트 400 · ReconfigVM_Task 를 보내지 않는다). '증설만' 검사의 기준을 0 으로 두지 말 것 — 어떤 값이든 '증설' 이 된다
  (전원 OFF VM 은 vCenter 가 vCPU · RAM 감소를 받아들인다). 웹 창의 판정은 `components/vmReconfigText.js` 하나('—' · 입력 잠금 · 계획에 싣지 않음).
  ② SOAP 호스트 용량(`vcenter/soapClient.js hostCapacityOf`)도 못 읽음 · 0 이하는 null · 총량을 모르면 사용률 null. 용량 판정은 서버 `store.hostCapacityKnown` ↔ 웹 `web/src/hostCapacity.js`
  (세 칸 — 코어 · 총 MHz · 메모리)가 같은 입력에 같은 답이다(웹 `vcdVirt.virtSum` 도 이것 — 예전 두 칸). ⚠ 실 vCenter 가 끊긴 호스트 · 값 없는 VM 에 무엇을 주는지는 확인하지 못했다
  (가짜 vCenter 의 '속성 없음 · 0' 만 고정). 예전 판 엣지는 못 읽은 용량을 0 으로 올린다 — 엣지가 업그레이드돼야 위임 vCenter 에도 반영된다.
- **v3.26.0 — 스냅샷 화면 · VM 별 스냅샷 이력 DB(`server/src/snaphist/` · 웹 `views/tools/snapshots/`)**(사용자 ‘기본값대로 구현해’ · 세 단계 중 1단계 · 표준 + 이력 DB 반증 1회 — 확정 9건 수정. 설계 `docs/design/snapshots`). 회귀 `server/test/snapHist3260.test.js` · 웹 `snapshots/snapTool3260.test.jsx`.
  - **판정은 `vmhygiene/analyze.js hygieneFindings` 하나**(‘오래된 스냅샷’ 카드 · ‘VM 구성 점검’ 과 같다) — 화면(snapText)은 서버가 준 `sig` · `band` 로 거르고 묶기만 한다. 지난 일수도 판정과 같은 `snapshotOldestTs` 만(줄기 시각으로 보충하면 band 와 sig.age 가 갈린다 — 반증 9).
  - 스냅샷이 있는데 크기 0 이면 못 읽은 것(`view.snapGbOf` — layoutEx 가 없으면 수집기가 0 을 남긴다). 데이터스토어는 `vm.dev.disks[].datastore`(같은 vCenter 안 이름) 중 가장 찬 것.
  - 이력 기록: 하루 1번(`SNAPHIST_HOUR` 기본 3시 뒤) · 스냅샷이 있는 VM 만 · 한 트랜잭션 · 같은 날 'ok' 는 덮지 않는다. **못 읽은 vCenter(unreadVcenters · pending · disabled) · REST 폴백(`collectSource:'rest'` — 개수가 없다)은 행 없이 사유만**(‘0개’ 로 적지 않는다 — 반증 1) · 개수를 못 읽은 VM 이 있으면 'partial'(추이에 넣지 않는다).
  - ‘없어진 스냅샷’ 은 그 VM 의 집합을 **알 때만**(개수 0 · 줄기/이름이 개수만큼) · VM 이 인벤토리에서 사라지면 사유 'vm'. 열쇠는 생성 시각(이름 변경은 같은 스냅샷 — 반증 4), 모르면 '|이름' 이고 양방향으로 하나씩 짝짓는다(`db.matchItems` — 반증 5 · 6). 백업 도구 임시 스냅샷(`soapParse.VEEAM_SNAP_NAME`)은 항목으로 만들지 않는다(반증 8).
  - 추이(`history.aggregateDays`): 기록 시작 = 그 vCenter 의 첫 행(상태 무관 — 반증 2) · 빠진 vCenter 가 있는 날은 null + missing(부분 합 금지) · 점검중 · 비활성은 묶음에서 뺀다(excluded — 한 곳이 오래 점검중이면 전 함대가 비던 함정, 반증 3) · **REST 수집('no-snap')도 뺀다**(147회차 — 사유 판정 `history.excludeKindOf` 하나를 추이 · 빠진 날이 같이 씀 · 그 수는 `excludedRest` · 화면은 뺀 날을 그림 아래 띠 + 사유 문구로 밝힌다 · 일시 실패 · partial 은 그대로 빠진 날) · 크기를 못 읽은 VM 이 있는 날의 크기 합은 null. 없어진 목록은 읽기 창을 다 쓰면 `goneMore`(반증 7).
  - 라우트 `/tools/snapshots`(+`/history` · `/history/vm`): 범위 → 고른 법인 순 · memoJson 열쇠에 `scopeKey` + `vcenterPickKey`(+ 이력 세대) · VM 단건은 범위 밖 404. 카드의 ‘모두 보기’ 는 `#/tools/snapshots/old/<vCenter id>`(본체 합과 같은 집합 toolIds — `snapText.buildSnapHash`).
- **v3.27.0 — 스냅샷 화면 2단계(이력 화면)**: 추이 · 법인 카드 그림 · 7일 변화 · VM 이력 · ‘정리된 것’ 탭은 서버 `snaphist/history.js` 결과만 그린다(화면에 두 번째 판정 없음). **빠진 날(null)은 선을 끊는다**(`snapText.lineGeom` — 0 으로 잇지 않는다) · 7일 전 그 vCenter 를 'ok' 로 기록하지 않았으면 7일 변화는 ‘—’(모름) · 값이 낡은 vCenter 는 ‘스냅샷을 다 지운 VM’ 에서 뺀다 · 정리 실적에서 사유 'vm'(VM 삭제)은 뺀다 · 스냅샷 하나하나의 크기는 수집하지 않아 ‘정리된 것’ 에 회수 크기를 적지 않는다. 회귀 웹 `snapshots/snapHist3270.test.jsx`.
- **v3.28.0 — 스냅샷 화면 3단계(만든 계정 · 보류)**. 회귀 `server/test/snapHold3280.test.js` · 웹 `snapshots/snapHold3280.test.jsx`.
  - **보류 = 기한 있는 예외**(`vmhygiene/holds.js` · `vm-snapshot-holds.json`): 1~90일 · 사유 필수 · 0 = 풀기. 판정은 `hygieneFindings` 하나(`holdOf` — 기한은 판정 시각으로 다시 본다) — `loadVmHygieneSettings` 가 **열거되지 않는 속성 `holds`**(Map)로 붙여 카드 · VM 구성 점검 · 알림 · 스냅샷 화면 · 이력 기록이 같은 판정을 본다. 이 속성을 열거되게 바꾸면 설정 저장 파일 · 설정 응답 · rev 에 보류가 섞인다(시험 ②가 막는다). 못 읽은 보류 파일 위에는 저장하지 않는다(503).
  - 쓰기 `PUT /tools/snapshots/holds` = 관리자(`requireRole('admin')`) · 조회 범위 밖 404 → 쓰기 범위 밖 403 · 감사 `snapshot.hold`. 조회는 범위 안 보류만 · 건 계정(by)은 관리자 판본만. 화면 응답(`/tools/snapshots`)에는 by 를 싣지 않고 캐시 열쇠에 보류 세대(`holdsGeneration`)를 넣는다.
  - **만든 계정**(`snaphist/creators.js`): 스냅샷 이벤트 DB(31일)에서 VM **이름**으로 잇는 VM 단위 ‘최근 생성 계정’ — 같은 이름 VM 은 잇지 않음 · 백업 도구 계정 제외 · 엣지 위임(site) vCenter 는 'site'(모름) · 상한까지 읽으면 'truncated'. 계정 이름은 관리자 판본만(`user:null` + `userMasked` — vcInfo 작업 사용자와 같은 규칙) · 캐시 열쇠에 관리자 여부.
- **v3.30.4 — ‘만든 계정에서 뺄 백업 계정’(`vm-hygiene.json` `creatorExclude`)**(사용자 ‘나머지 작업 모두 진행’ · 고른 방식 ‘관리자 목록 추가’). 회귀 `server/test/snapCreatorExclude3304.test.js` · 웹 `snapshots/snapCreatorExclude3304.test.jsx`.
  - 왜 사람이 적나: Bareos 플러그인 vCenter 계정은 Bareos FD 의 INI 에만 있다(`bareos/autoSetup.js fdIniText` — 포탈은 vcuser 를 저장하지 않는다) · Rubrik · Commvault 는 포탈이 모른다.
  - **Veeam 계정 목록(`veeam/snapEvents.js`)에 섞지 않는다** — 거기 넣으면 Veeam 스냅샷 판정(임시 스냅샷 · 학습)이 바뀐다. 이 목록은 ‘만든 계정’ 표시에서만 빼고 스냅샷 판정은 그대로다.
  - 맞춤은 Veeam 계정과 같은 규칙(`creators.js listedMatcher` → `makeVeeamAccountMatcher` 의 'account' 만 — 'veeam' 이름 규칙은 끼지 않는다). 뺀 이벤트 수 `listed` · 적은 개수 `excludeCount` 를 응답에 싣고 화면이 밝힌다.
  - 계정 이름이라 **관리자 판본(`isAdminDetailUser`)이 아니면 개수만**(`vmHygiene.js creatorMasked` — 분석 · 설정 조회 · 저장 응답 세 곳이 `settingsFor` 하나) · 저장(관리자 · 전 법인)에서도 관리자 판본이 아니면 이 칸을 버린다(가린 빈 목록이 저장값을 지우지 않게 — 웹 `settingsPatch` 도 가린 판본은 보내지 않는다).
  - 만든 계정 응답은 5분 캐시 — 열쇠에 설정 판본(`|s${rev}`)을 넣어 목록을 바꾸면 바로 갈린다.
- **스냅샷 보류 목록(v3.35.0 — 실제 릴리스 v3.36.0 · 시안 `docs/design/snapshot-holds` ⑫~⑮ — 사용자 '시안 권장안대로 구현해줘')**:
  - 보류의 **지금 상태는 `snaphist/view.js holdRows` 하나**(has · none · gone · unknown). 그 vCenter 를 지금 못 읽으면(`vcReadIssue` — 점검중 · 수집 실패 · 첫 수집 중 · 비활성 · REST) ‘VM 없음’ 이 아니라 unknown ·
    개수를 못 읽은 VM 도 unknown(‘스냅샷 없음’ 아님) · 등록에서 뺀 vCenter 는 gone(why `vc-removed`) — **등록부를 못 읽었으면(`loadVcenterConfig().readError`) 단정하지 않는다**(registered = null). 화면(`snapText.holdSummary`)은 unknown 을 ‘대상 없음’ · ‘스냅샷 없음’ 에 세지 않는다.
  - **풀기(0일)는 VM 이 인벤토리에 없어도** 그 보류가 지금 목록에 있으면(`holds.activeHold`) — 예전 404 라 기한(최대 90일)까지 상한(2,000건)을 차지했다. **걸기 · 연장은 여전히 VM 이 있어야** 한다(없는 VM 에 새 예외를 만들지 않는다). 조회 밖은 어느 쪽이든 404(존재 은닉) → 쓰기 밖 403.
  - 여러 건 풀기 `POST /tools/snapshots/holds/release` 는 **전부 아니면 0**(보류마다 조회 밖 · 목록에 없음 404 → 쓰기 밖 403 · 하나라도 걸리면 아무것도 풀지 않는다) · 파일은 한 번만(`holds.releaseHolds`) · 못 읽은 파일 위에는 쓰지 않는다(503) · 감사 한 줄(500자에서 자름 — 수는 target 에).
  - GET 응답의 건 계정(`by`)은 관리자 판본만 · 상한 대비 전체 수(`total`)는 전체 범위 계정만(범위 밖 보류 수를 흘리지 않는다).
  - **반증 r3350(확정 3 · 낮음)**: ① 줄마다 `writable`(쓰기 범위 — `writeScopedVcenterIds`) — 화면은 쓰기 밖 줄의 풀기 · 연장 · 고르기를 잠근다(섞어 고르면 서버가 전부 403 — server/CLAUDE.md v2.733 규칙)
    ② 등록부 JSON 손상이면 `loadVcenterConfig` 가 readError 없이 빈 목록을 준다 — `registered` 는 `!readError && file` 일 때만(아니면 모든 보류가 ‘vCenter 등록 삭제’ 로 나와 풀기를 권했다)
    ③ 여러 건 풀기 감사 줄은 이름 경계에서 자르고 ‘… 외 N건’(조용한 절단 금지). 연장 창의 기본 기간은 남은 일수 이상인 가장 짧은 선택지(고정 30일이면 ‘연장’ 이 기간을 줄였다 — D2).
    (위 r3350 이 남긴 결정 셋은 v3.77.0 에서 구현 — 아래 항목.)
  - **v3.77.0 결정 1 · 2 · 3(사용자 '결정 1 2 3 권장안대로 구현해줘')**:
    ① **본 판이 바뀐 보류는 바꾸지 않는다(409 `hold-changed`)** — 보류의 판 = 건 · 연장한 시각 `at`(옛 보류는 null). 여러 건 풀기는 키마다 `at` 을 **반드시**(수 · null — 없으면 400) 보내고,
      지금 목록의 판과 하나라도 다르면 아무것도 풀지 않는다(`changed` 수). 한 건 걸기 · 연장 `PUT` 은 `expect: { held, at }` 를 **선택으로**(없으면 예전 그대로 — 외부 호출 호환) 받고 화면은 늘 보낸다
      (‘있음’ 을 봤는데 그 사이 풀렸으면 연장이 보류를 되살리지 않는다 · ‘없음’ 을 봤는데 그 사이 걸렸으면 덮지 않는다).
      순서: 키 모양 400 → 조회 밖 · 목록에 없음 404 → 쓰기 밖 403 → 409(범위 밖 보류의 판을 흘리지 않는다) · PUT 의 expect 모양 400 은 404 · 403 뒤(165회차 규칙). 화면은 409 면 목록 위에 안내를 남기고 다시 받는다.
    ② **여러 건 풀기 감사는 건마다 한 줄**(target `vcenterId/VM 이름` · 걸었던 사유 · 건 사람 · 끝날 예정) — `audit.js logAuditMany` 가 **한 번에 append**(건마다 파일을 열지 않는다)하고 정리 셈은 줄 수만큼 오른다
      (500줄마다 정리 — 묶음 하나가 500줄을 넘어도 그 자리에서 정리된다). 한 요청이 최대 2,000줄(보류 상한)을 쓰므로 감사 보존(`AUDIT_MAX` 기본 20,000줄)의 그만큼을 밀어낸다 — 알고 고른 것.
    ③ **VM 줄의 보류 단추도 쓰기 범위**: 스냅샷 응답의 VM 마다 `writable`(쓰기 범위 — `writeScopedVcenterIds`) · 화면 판정은 `snapText.holdAction` 하나(쓰기 밖이면 ‘보류 — 쓰기 범위 밖이라 바꿀 수 없습니다’).
      응답 캐시 열쇠에 **쓰기 범위 서명**(`scopeSig(writeScopedVcenterIds(...))`)을 더했다 — 조회 범위가 같고 쓰기 범위만 다른 두 계정이 서로의 `writable` 을 받지 않게.
    회귀 `server/test/snapHolds3770.test.js` · `web/src/views/tools/snapshots/snapHolds3770.test.jsx`(변이 17/17).
    **반증 r3770(확정 4 · 낮음)**: ① PUT 의 판 비교 전에 **보류 파일 읽기 오류면 503**(못 읽은 동안의 목록 — 기동 직후 빈 목록 — 과 견주면 거짓 409 였다)
    ② 본 보류가 지금 목록에 없으면 409 사유는 ‘풀렸거나 기한이 지났습니다’(‘다른 관리자가 바꿨다’ 고 단정하지 않는다 · 코드는 같은 `hold-changed`)
    ③ 감사 줄의 끝날 날짜는 Date 범위 밖이면 ‘—’(`toISOString` 이 던지면 파일을 고쳐 쓴 **뒤** 500 — 풀렸는데 감사 줄이 없었다 · normHold 는 until 위 끝을 보지 않는다)
    ④ 보류 창(HoldForm)은 409 면 창을 닫고 다시 받는다(열어 둔 창은 연 때 본 판을 들고 있어 저장할 때마다 409 였다) · 단추를 다시 누르면 새 판으로 연다.
    **보류 쓰기 결과 · 진행 — 구조 재설계**(④ → 재반증 r3770b → 화면 2차 → 반증 r3770c → r3770d 로 부분 수정마다 새 결함 — CLAUDE.md '부분 수정을 멈추고 구조를 다시'):
      실패 사유를 창(`holdForm` · 연장 `ext`)이나 보류 탭 지역 상태(풀기 `err` · `busy`)에 두거나 실패 시점에 ‘어디에 둘지’ 판정하면(옛 `holdFailPlace`) 창이 안 보이거나(다른 줄을 펼침 · 탭을 옮김)
      버려질 때(다른 줄 창을 엶 · 탭을 옮겨 언마운트) 사유가 어디에도 안 남았고(r3770c · r3770d D1), 요청을 동시에 여럿 허용하면 앞 요청 응답이 같은 키로 다시 연 창 · 다른 확인 줄에 붙었다(D3 · D8b).
      → ① 결과는 **VM 키마다 하나(풀기는 ‘*’), 스냅샷 화면(부모)이 갖는다**(`holdNotes` — `snapText.holdNotesSet` · 글 `holdNoteText`: 409 는 서버 사유 그대로 · 그 밖은 ‘보류를 저장하지 못했습니다 — ’ · 풀기는 ‘보류를 풀지 못했습니다 — ’ · 줄은 ‘VM · vCenter — 사유’).
        ② **보류를 바꾸는 요청은 화면에 하나씩**(`runHold` — 진행 중인 요청 `holdBusy` 를 부모가 갖고 ref 로 같은 틱 두 번 누름도 막는다 · 진행 중이면 VM 줄 ‘보류…’ · 연장 · 풀기 · 고른 것 풀기 · 저장 단추를 잠근다 ·
        탭을 옮겨도 잠김이 남는다 — 쓰기 요청은 api.js 시한이 있어 영원히 잠기지 않는다 · 잠긴 이유는 VM 줄 · 보류 탭에 글로 보인다 — r3770e N6). 겹친 누름의 거절(`hold-busy` — 진행 중인 키를 싣는다)은 결과로 남기지 않는다(앞 요청이 마무리 ·
        같은 창의 두 번째 누름이면 창을 ‘저장 중’ 그대로 둔다 — r3770e N1).
      보이는 곳: VM 줄(펼치면 창 아래 · 접혀 있으면 **VM 이름 칸** ‘보류 저장 실패’ — title 에 사유 · 신호 칸은 400px 에서 x 1035~1125 로 화면 밖이었다 — r3770e N7) ·
      보류 탭 목록 위(‘*’ 가 맨 앞 · 풀기 결과는 대상을 싣는다 — 한 건 ‘VM · vCenter’ · 여러 건 ‘고른 보류 N건’ — 확인 줄을 닫으므로 r3770e N2 · 연장 창이 열린 VM 의 것은 그 창 아래 한 곳만) ·
      그 밖에서 지금 화면에 그 VM 줄이 없으면 표 위 한 줄(`offNotes` — 찾기 · 빠른 보기 · 법인 고르기 · 묶음 접기 · ‘정리된 것’ 탭 · 보류 목록을 못 받은 보류 탭 — D2).
      지우는 때: 그 키의 요청 시작(runHold) · 그 VM 의 창을 열거나 닫음 · 그 VM 이 든 풀기 성공 · ‘지우기’. 다른 VM 의 동작 · 풀기를 고르기만 함은 지우지 않는다(D5 · D7).
      창 응답은 **그 창이 아직 열려 있을 때만** 창을 바꾼다(`snapText.sameHoldForm`). 409 가 아닌 거절은 창을 열어 둔다(고쳐서 다시) · 풀기 확인 줄은 어느 결과든 닫는다(409 면 고른 것도 비움).
      회귀 `web/src/views/tools/snapshots/holdNotes3770.test.jsx` — 실제 SnapshotTool · HoldList 를 훅 흉내로 돌려 눌러 본다(잠긴 단추는 못 누름 · 보류 목록 받기 효과를 돌려 409 뒤 다시 받기를 센다 — r3770d T1 · T2).
      시험 틀은 React 와 같게(r3770e C1 · C2): 훅 칸은 상자라 언마운트된 인스턴스의 늦은 갱신이 새로 마운트된 쪽에 닿지 않고, 보류 목록 받기는 다시 받은 판(`at`)으로 답한다(409 → 다시 받기 → 새 판으로 연장).
      (r3770e 반영 판: 25건 · 변이 33/33 — 잠금 · 잠긴 이유 글 · 풀기 결과 대상 · 표 위 줄 · 다시 받기 세 길 · 겹친 누름 · 지우는 때 · vCenter · 접힌 표시 자리.)
      반증 r3770e(재설계 재반증): r3770d 결함 전부 사라짐 확인 · 새 지적 N7(보통 — 위) · N2 · N6 · N1 · 시험 틀 C1~C4 · 접근성 A1(표 위 줄 묶음 `role="group"`) 반영 ·
      N3(창을 여는 단추도 잠금)은 의도 — 진행 중에 연 창은 저장할 수 없고 응답이 붙을 곳을 하나로 둔다.
      **재반증 r3770f — 진행 중 표시도 부모 하나에서**: r3770e 의 잠긴 이유 글을 HoldList 지역 상태(확인 줄 `ask` · 연장 창 `ext`)로 가렸더니 탭을 오가 그 상태가 버려지면
      풀기 중에 아무 글도 없었고(F1) 제가 시작한 연장을 ‘다른 요청’ 이라 했다(F2 · VM 줄 F3) — 부분 수정이 다시 결함을 내서 **무엇이 진행 중인지는 부모 `holdBusy` { key, id, name } 하나**에서만 말한다
      (`snapText.holdBusyText(busy, here)` — ‘보류를 푸는 중’ · ‘이 VM 의 보류를 저장하는 중’ · ‘<VM> 의 보류를 저장하는 중’ · 단추 title 도 같은 글). 창 · 확인 줄이 보이며 진행 중이면 그 자리가 말하므로 겹쳐 쓰지 않는다.
      겹친 거절을 받은 창이 ‘제 요청이 도는 중’ 인지는 **키가 아니라 요청을 낸 창(form 객체 — `runHold` meta.owner)** 으로 가린다(키로 가리면 같은 VM 의 보류 탭 연장이 도는 동안 VM 줄 창이 ‘저장 중’ 으로 남았다 — F4).
      접힌 줄 ‘보류 저장 실패’ 는 단추(누르면 줄을 펼쳐 사유가 보인다 · 이름에 사유 — title 만으로는 터치 · 화면 읽기에 안 갔다 — F5) · 이름 아래 제 줄(9차 판독: inline-block 이면 호스트 글에 붙었다).
      펼친 줄의 바닥 줄(데이터스토어 · VM 상세 · 보류 단추 · 잠긴 이유 글)과 이력 줄도 표 상자 폭에 고정(9차 400px — 표 폭 그대로라 상자 밖).
      시험 틀은 스냅샷 목록 받기도 돌려 답한다(`H.dataBody` — VM 줄 409 → 다시 받기 → 새 판으로 다시 저장, M5: 의존성에서 tick 을 빼도 통과하던 공백).
      (r3770f 반영 판: 31건 · 변이 47/47.)
      **재반증 r3770g**(낮음 6 · 시험 공백 1) — 반영: ① **409 뒤 다시 받기 전의 옛 판**(G1 — r3770 부터 있던 틈): 409 를 받은 키는 그 판을 읽는 목록(VM 줄 = 스냅샷 목록 x.hold ·
      보류 탭 = 보류 목록 h.at)을 다시 받을 때까지 그 VM 의 보류 창 · 연장 · 풀기를 잠그고 ‘판이 바뀌어 목록을 다시 받는 중입니다’ 를 보인다(`snapText.holdResyncMark/Done` · 표 `resync` —
      도착은 성공 · 실패 모두 내린다(실패면 더 기다려도 오지 않는다) · 그 키의 열린 VM 줄 창(옛 판)은 닫는다). ② 진행 글의 대상은 **이름 · vCenter**(G3 — 목 데이터에 lb-us-0067 이 두 vCenter 에 있어 10차 화면이 남의 VM 을 ‘그 VM’ 처럼 보였다)
      · 풀기는 대상 키로 ‘이 VM 의 보류를 푸는 중’ 을 가린다(G2). ③ 접힌 표시는 접힌 줄에만(G4 — 펼친 줄에서는 눌러도 아무 일이 없었다) · 이름에 사유를 다시 싣지 않는다(title 설명과 두 번 읽힘).
      ④ 열어 둔 창의 저장 단추 title 도 같은 글(G5 — `lockText`). ⑤ 저장 중인 판의 저장 재호출을 막는다(G6 — `if (locked || form.busy) return`).
      시험 틀: 받기 응답을 시험이 쥔다(`H.holdsBody` · `H.dataBody` 가 함수 — 늦게 · 뒤바뀌어 — 늦은 응답 버림 seq 를 지킨다, M11).
      (r3770g 반영 판: 39건 · 변이 61/61.)
      **재반증 r3770h — 다시 받기 잠금을 한 곳(runHold)에서 · 받기 번호로**: r3770g 는 잠금을 **409 길에만** 걸어(VM 줄 `holdFail` · 보류 탭 `onStale`)
      훨씬 자주 지나는 **성공 길**이 비었다(H2 보통 — 저장 · 연장 · 풀기 성공 직후 다시 받기 전에 그 VM 창을 다시 열면 옛 판으로 보내 ‘다른 관리자가 바꿨습니다’).
      이제 `runHold` 가 쓰기가 끝나면 **성공 · 판이 바뀐 거절 · 답을 못 받음**(본문 없음 — 서버가 했는지 모른다 · `snapText.holdStaleAfter`)에 그 키(풀기는 대상 키들)를
      표시하고 두 목록을 다시 받는다 — 본문이 있는 그 밖의 거절(400 · 403 · 404 · 503)은 서버가 바꾸지 않았으니 잠그지 않는다. 409 길의 표시(`onStale` · `holdFail`)는 지웠다(한 곳).
      표 `resync` 의 값은 참 · 거짓이 아니라 **받기 번호**(스냅샷 목록 `seq` · 보류 목록 `hgen`): 표시 뒤에 시작한 받기만 그 칸을 내린다(H1 — 참 · 거짓이면 표시 뒤 · 새 받기 전에
      도착한 앞선 받기(옛 판)가 잠금을 풀었다) · 더 새 받기에 밀려 버려진 응답은 내리지 않는다(seq 검사 안 — Mc).
      진행 글은 이름이 비어도 vCenter 를 남기고(H6) · 보류 탭의 ‘다시 받는 중’ 줄은 목록에 있는 줄이 잠길 때만(목록에 없는 키만이면 잠글 줄이 없다).
      문구는 ‘보류가 바뀌어 목록을 다시 받는 중입니다’(성공 뒤에도 걸리므로 ‘판이 바뀌어’ 가 아니다).
      Mb(보류 목록 받기 실패에 그 칸을 내림)는 화면에 드러나지 않는다 — 보류 목록 받기가 실패하면 목록 대신 오류가 보여 잠글 줄이 없다(시험은 상태 표를 본다).
      (r3770h 반영 판: 50건 · 변이 73/73.)
      **재반증 r3770i — ‘결과를 모름’ 의 판정 · 열린 창**: r3770h 는 ‘본문이 객체면 서버가 거절(안 바뀜)’ 으로 읽어 **앞단 502 · 504 HTML**(api.js 가 빈 본문 `{}` 을 만든다) ·
      **공통 오류 처리기 500**(처리 도중 예외 — 쓰기 뒤일 수 있다)을 ‘안 바뀜’ 으로 놓쳤다(I1 보통 — 잠그지도 다시 받지도 않았다). 이제 **서버가 바꾸지 않았다고 확실히 답한 것만**
      거절로 본다(`snapText.holdRefused`): 우리 서버의 거절 본문 `{ ok:false, reason: 글자 }` 을 4xx 로(또는 400 · 409 본문을 돌려받아 `requireChanged` 가 던진 것 — `changeRejected`) ·
      권한 403 `{ error:'forbidden' }` · 보류 파일 못 읽음 503 `holdsUnreadable`. 그 밖(답 없음 · 5xx · 빈 본문 · 사유 없는 본문)은 결과를 모른다 → 409 와 같이 **열린 창(옛 판)을 닫고**
      다시 받는다(I2 연장 창 · I3 VM 줄 창 — 열어 두면 줄은 잠겨도 창이 옛 판으로 다시 보냈고, 다시 받은 뒤 저장하면 제 요청 탓의 409 를 ‘다른 관리자’ 탓으로 말했다) ·
      고른 것 풀기면 고른 것도 비운다. 결과를 모를 때는 ‘실패’ 라 단정하지 않는다 — 결과 글 ‘보류를 저장했는지(풀었는지) 확인하지 못했습니다 — … · 다시 받은 목록에서 지금 상태를
      확인해 주세요’ · 접힌 표시 ‘보류 저장 확인 필요’(`holdChip`) · 잠금 글은 중립 ‘최신 보류 상태를 다시 받는 중입니다’.
      시험 틀은 효과의 정리 함수(cleanup)도 React 처럼 부른다(보류 목록 받기의 live 가드 — M6) · 보류 목록 쪽 받기 번호 시험(M7 H1 · M6 Mc) ·
      실제 api.js 오류 모양 시험 `holdStale3770.test.jsx`(fetch 만 바꿔 끼움 — 502 · 504 HTML · 500 · 끊김 · 시한 · 409 · 400 · 403 · 404 · 503).
      남긴 것(추정 · 범위 밖): 쓰기가 도는 중 다른 화면으로 갔다 돌아오면 새 화면 인스턴스에는 다시 받기 표시가 없다(새 인스턴스도 마운트 때 목록을 새로 받지만, 받기 전 그 사이에는 옛 판을 보일 수 있다 — 막으려면 인스턴스 사이 공유 상태가 필요하다).
      **재반증 r3770j — 구조 재설계: 쓰기 결과 판정은 HTTP 상태 하나**(r3770h · r3770i 가 본문 모양으로 ‘안 바뀜’ 을 추측할 때마다 새 틈이 났다 — ‘부분 수정마다 새 결함이면 구조를 다시 설계’ 규칙):
      r3770i 의 ‘ok:false + 사유 글자면 거절’ 은 사유 칸이 다른 거절 — **429 `{ error, retryAfterSec }` · 본문 파서 413 · 400 `{ ok:false, error }` · OTP 등록 403** — 을 ‘결과 모름’ 으로 읽어
      **창을 닫고 적던 사유를 버렸다**(J1 — r3770i 가 만든 회귀). 또 api.js `sendJson` · `postJson` 은 JSON 이 아닌 400 · 409 를 `{}` 로 돌려줘 `requireChanged` 가 **‘보류했습니다’ 로 읽었다**(J4 — 156회차부터 · 앞단이 HTML 오류를 줄 때).
      이제 쓰기는 상태를 버리지 않는 **`api.js sendJsonStatus`**(`{ status, data }` · JSON 이 아니면 data null · 던지는 것은 답 없음 · 401 뿐)로 보내고, 판정은 **`snapText.holdOutcome(status, data)` 하나**:
      `ok`(2xx + ok:true) · `changed`(409 + hold-changed) · `gone`(404 — 아무것도 바꾸지 않았지만 목록이 옛것) · `refused`(그 밖의 4xx · 2xx + ok:false · 503 + holdsUnreadable — 서버 · 앞단이 받지 않았다) ·
      `unknown`(5xx · 앞단 502 · 504 · JSON 이 아닌 2xx · 답 없음). `holdWrite(call)` 이 성공이 아니면 `holdOutcome` · `status` · `body` 를 단 오류를 던지고(글은 한글 reason · error 가 먼저 — 영문 코드는
      ‘권한이 없습니다(HTTP 403 · forbidden)’ 처럼 괄호에 · 답 없음은 ‘응답을 받지 못했습니다(원문)’ · 401 은 refused), `holdFailNote(e, { release })` 가 글 · 확인 필요(unknown) · 다시 받기(changed · gone · unknown)를
      정한다 — VM 줄 창 · 보류 탭 연장 창 · 고른 것 풀기가 모두 이것 하나(`holdRefused` 는 걷었다). 받지 않은 거절은 **창 · 입력을 남기고 다시 받지 않는다** · 풀기 404 는 다시 받고 고른 것을 비운다(J3).
      창에서 0일(풀기)을 고른 결과는 ‘풀기’ 로 말하고(J2 — 접힌 표시 ‘보류 풀기 실패 · 확인 필요’ · `holdChip`), 결과 모름 표시는 노랑(`.snp-tg.a` · `holdChipCls`). 고른 것 풀기 결과(키 ‘*’)는 글 줄로만 보여 unsure · release 칸을 싣지 않는다.
      runHold 의 겹친 누름 거절은 `holdOutcome: 'busy'`(보내지 않았다 — 다시 받지 않는다 · 부르는 쪽은 hold-busy 를 먼저 본다).
      시험: 시험 틀은 `sendJsonStatus` 를 흉내 내 본문 · HttpError 모양을 상태로 바꾼다 · r3770j 화면 재현(J1 VM 줄 · 연장 · J2 VM 줄 · 연장 · J3 · J4) · `holdOutcome` 표 · 실제 api.js 시험(`holdStale3770.test.jsx` — HTML 400 · 409 · 200 · 502 · 504 · 500 · 503 · 끊김 · 시한 · 409 · 404 · 400 · 403 · OTP · 413 · 429 · 401).
      **재반증 r3770k**(재설계를 깨는 확정 반례 없음 · 확정 1 · 추정 2 — 모두 낮음): K2 창에서 0일(풀기)을 보내는 동안의 글이 ‘저장 중…’ · ‘보류를 저장하는 중입니다’ 였다(결과 글만 ‘풀기’) —
      HoldForm 이 run meta 에 `release` 를 싣고 `holdBusy.release` · 창 단추 ‘푸는 중…’. K1 성공 판정이 ‘2xx + ok:true’ 만 보아, 앞단이 303 으로 넘기면(fetch 는 PUT · POST 를 GET 으로 바꿔 따라간다)
      같은 주소의 GET 목록 `{ ok:true, holds }` 을 ‘보류했습니다’ 로 읽을 수 있었다 — `sendJsonStatus` 가 `redirected` 를 돌려주고 `holdOutcome` 은 넘겨진 응답을 결과 모름으로 ·
      `holdWrite(call, okShape)` 가 라우트의 성공 모양(PUT `hold` 칸 · 풀기 `released` 정수)을 본다. K3 받지 않은 거절 중 **403 · 503 holdsUnreadable** 은 목록의 표지(쓰기 범위 · 못 읽음 잠금)가 옛것일 수 있어
      잠그지도 창을 닫지도 않고 두 목록만 다시 받는다(`holdRefreshAfter` — 429 · 413 · 400 은 요청을 더 보내지 않는다).
      **재반증 r3770l**(K1 · K2 · K3 고침 확인 · 확정 3): L1(보통) K3 로 다시 받은 표지(‘못 읽음’ · ‘쓰기 범위 밖’)가 줄의 연장 · 풀기만 잠그고 **열린 연장 창**의 ‘보류’ 는 그대로 눌렸다 —
      누를 때마다 같은 503 · 403 과 네 목록 다시 받기. L1c(낮음 · 그 전부터) VM 줄 탭은 `holds.unreadable` 을 읽지 않았다(소비처가 보류 탭 하나). L3(문구) 연장 창에서 0일을 골라도 제목이 ‘연장’.
      고침: 판정 `snapText.holdBlockText({ unreadable, outOfScope, off })` 하나 — HoldForm 의 `blocked` 로 **창은 닫지 않고(적던 사유) 잠그며** 이유를 보이는 글로(‘… — 적던 내용은 그대로 둡니다.’ · 단추 밖 입구도 보내지 않는다) ·
      VM 줄은 `holdsBlock`(못 읽음)으로 ‘보류…’ 단추를 잠그고 줄에 이유 글 · 창은 못 읽음 · 쓰기 범위 밖(holdAction 'locked') · 바꿀 수 없는 줄(holdAction null — 예외 목록 · 템플릿)로 잠근다 · 보류 탭 연장 창은 못 읽음 · 줄 writable:false 로 잠근다 · 0일이면 제목 ‘보류 풀기’.
      진행 중 잠금(holdBusyText — 끝나면 풀린다)과 다르다: 다시 받은 목록이 바뀌어야 풀린다. 추정 L2(넘겨진 307 · 308 쓰기도 ‘확인하지 못했습니다’)는 거짓 성공이 없는 보수 쪽이라 그대로(저장소에 /api 를 넘기는 곳 0건 — 고객 앞단 프록시가 있을 때만).
      **재반증 r3770m**(L 고침 확인 · 확정 3 — 낮음): M1 L1 잠금이 ‘다시 눌러 503 → 다시 받기’ 로 스스로 풀리던 길을 닫았는데 화면은 보류 목록을 폴링하지 않아(서버는 `READ_RETRY_MS` 30초마다 다시 읽음)
      ‘서버가 다시 읽으면 풀립니다’ 가 사실이 아니었다 — 보류 목록 받기 효과 안에서 `unreadable` 이면 `HOLD_RECHECK_MS`(30초) 뒤 **보류 목록만** 다시 받는다(`hre` — 스냅샷 목록 · 이력은 그대로 · 읽히거나 받기가 실패하면 멈춤 · 정리 함수가 시계를 지움).
      M2 · M3 보류 탭은 줄(canWrite · rowWrite · state==='has')과 연장 창 · 풀기 확인 줄이 판정을 따로 해, 다시 받은 줄이 ‘스냅샷 없음’ · ‘못 읽음’ · ‘쓰기 범위 밖’ 이어도 창 · 확인 줄은 보냈다 —
      **판정 하나 `snapText.holdRowBlock(h, { admin, unreadable })` → { release, extend }** 를 줄 단추 · 고르기 · 연장 창(`blocked`) · 확인 줄(`askBlock` — 잠금 · 이유 글 · 입구)이 함께 쓴다(연장은 스냅샷이 있는 보류만 — 그 밖은 ‘… 이라 연장하지 않습니다(풀기는 됩니다)’).
      관찰 반영: VM 줄 창이 잠기면 같은 이유 글을 줄에서는 뺀다 · 글 ‘이 보류를’ → ‘이 VM 의 보류를’(보류가 없는 VM 에도 맞게).
      **재반증 r3770n**(M 고침 확인 · 확정 2 — 낮음): N1 다시 확인은 보류 목록만 받아, 풀릴 때 VM 줄의 보류 표시 · 판(x.hold — 스냅샷 목록)이 못 읽던 때 그대로였다
      (못 읽는 채 서버가 다시 시작하면 보류가 모두 빠진 목록 — 보류 중인 VM 이 ‘보류…’ · expect held:false 로 열려 409) — 다시 확인(`recheck` 표지)으로 읽힌 것을 알면 **한 번** tick 을 올려
      스냅샷 목록을 새로 받고, 다시 받기 표의 모든 VM 줄 칸(`HOLD_RESYNC_ALL` · `holdResyncMarkAll`)으로 받을 때까지 VM 줄 보류를 ‘다시 받는 중’ 으로 잠근다(`holdDataWaits` — 실패해도 풀린다. 이 판의 ‘손으로 ‘다시 받기’ 한 것은 이미 같이 받았으니 또 받지 않는다’ 는 틀렸다 — r3770o O1).
      N2 연장 창에서 0일(풀기)을 고른 창은 `blk.release` 로(연장 판정이면 ‘풀기는 됩니다’ 인데 잠겼다). 회복 판정은 `viaRecheck` 하나(r3770o 에서 상태 전이로 바꿈) — 보류 목록 GET(`routes/api/vcTools.js`)은 늘 `ok:true` 에 `unreadable` 표지를 따로 싣고 2xx 가 아니면 `fetchJson` 이 던져 catch 로 가므로 `d.ok !== false` 조건은 닿지 않아 뺐다(커밋 a598ad6a 메시지의 ‘ok:false 가 unreadable 과 함께 온다’ 는 틀린 근거 — 정정). 남긴 것: 풀리는 순간 이미 열려 있던 VM 줄 창은 연 때의 판을 든다(보내면 409 → 닫고 다시 받기) ·
      400px 한글 줄바꿈이 낱말 가운데서 끊긴다(그 전부터 — keep-all 없음) · 백그라운드 탭에서도 30초 다시 확인(못 읽음일 때만 · 화면당 시간 120회 — 추정).
      **재반증 r3770o**(N1 · N2 고침 확인 · 확정 1 — 중간): O1 풀림을 ‘다시 확인으로 시작한 받기’ 표지(`viaRecheck`)로만 알아봐, 다시 확인 받기가 나간 뒤 ‘다시 받기’ 를 누르거나(표지를 든 받기가
      live=false 로 버려짐) 시계 전에 ‘다시 받기’ · 범위 바꿈으로 읽힌 것을 알면 잠금 · 새로 받기가 없었다 — 그 ‘다시 받기’ 의 스냅샷 목록은 서버 응답 캐시(20초 · 열쇠 `h${holdsGeneration()}`)가
      못 읽음 때 판을 줬다(세대는 loadHolds 가 풀릴 때 올리는데 열쇠는 처리 **전에** 만든다 — 실서버 재현: 같은 다시 받기에서 스냅샷 hold=null · 보류 목록 읽힘 · 1건). N1 을 한 길만 고친 부분 수정이었다 →
      두 곳의 판정 구조를 바꿨다. 서버: `holdsGeneration()` 은 읽기 오류 동안 파일을 먼저 다시 본다(공용 리더 간격 안이면 디스크를 보지 않음 · 읽히는 동안은 쓰기만 세대를 올리므로 보지 않음 —
      `rebut3770.test.js` ④. ‘쓰기만 세대를 올린다’ 는 틀린 전제였다 — r3770p P1b). 화면: 마지막으로 넣은 보류 목록의 못 읽음(`holdsUnread` ref — 버려진 응답 · 받기 실패는 바꾸지 않는다)에서 읽힘으로 바뀌면 **어느 받기든** 모든 VM 줄 잠금 + tick 한 번
      (‘다시 받기’ 가 본 풀림도 한 번 더 받는다 — 같은 받기의 스냅샷 목록이 풀림 전에 처리됐을 수 있다). 시험 `holdNotes3770` ‘재반증 r3770o’(O1a · O1b · 범위 · 실패 사이 · 버려진 늦은 응답 · V11 열린 창 잠금 ·
      잠금 번호 V5 · 깜빡임). 추정으로 남긴 것: 새로 받기가 실패하면 잠금을 푼다(E1 — 그때 보이는 판은 못 읽음 때 것 · 서버 expect 가 409 로 막음) · 처음 들어올 때 보류 목록보다 스냅샷 목록이
      먼저 오면 수 ms 동안 VM 줄 단추가 열린다(E2 — 못 읽음이면 서버가 503).
      **재반증 r3770p**(O1 고침 확인 · 시험 공백 1 · 이 판 이전부터 있던 서버 어긋남 2 — 중간 · 낮음): P1 판정 설정 캐시(`settings.js`)는 읽힐 때 붙인 보류 Map 을 들고 있어
      ‘못 읽음 → 다른 내용으로 풀림’ 을 몰랐다(보류 목록은 새 내용 · 스냅샷 hold · 판정은 옛것) · P1b 장애 없이 읽히는 동안 밖에서 파일을 고쳐도(같은 이름 바꿔치기 포함) 세대가 오르지 않았다 ·
      P3 읽기 오류에서 ‘손상’ · ‘없음’ 으로 넘어가면 세대가 오르지 않았다. 세 길을 하나씩 막는 대신 구조를 바꿨다 — **세대는 ‘적용한 내용’ 이 바뀔 때마다 오른다**(`holds.js`:
      `_sig` = 적용한 글(없음 · 손상은 ‘’) · `_stat` = `mtimeMs:size:ino`. `holdsGeneration()` 은 못 읽음이면 리더 간격대로 다시 읽고, 읽히면 stat 만 견줘 바뀌었을 때만 다시 읽는다 —
      읽히는 동안 디스크 읽기 0(시험 P2b) · 쓰기는 `_sig` · `_stat` 을 같이 맞춘다), 설정 캐시의 보류 Map 은 그 세대에 묶는다(`cacheHoldsGen`). 시험 `snapHoldsGen3770p.test.js`(P1 · P1b ·
      P2b · P2 · P3 · P4 · 쓰기 1회 = 세대 1 — 고치기 전 코드에서 P1 · P1b · P3 실패) · 화면 Q3(읽힘 → 받기 실패 → 읽힘은 전이가 아니다 — `holdNotes3770`). 추정으로 남긴 것: 다시 마운트 경계에서
      스냅샷 목록과 보류 목록이 서로 다른 세대를 볼 수 있다(Q2 — 고치려면 두 응답에 세대를 싣고 견준다) · ~~같은 ms · 같은 크기 · 같은 inode 로 덮어쓴 편집은 stat 이 같아 놓친다~~(r3770q 에서 고침 — 아래).
      **재반증 r3770q**(P1 · P1b · P3 고침 확인 · 확정 3 낮음 · 관찰 1): R2 판정 설정 캐시가 Map 을 붙인 **뒤** 세대를 따로 물어, 그 사이 밖에서 바뀐 파일로 Map 은 옛 판 · 세대는 새 판이 되어
      다음 내용 변경 · 쓰기 · 재시작까지 굳었다(경합 주입 재현) · R2b 다시 붙이는 길도 같은 순서 · R3 서명(mtime · 크기 · inode)은 같은 inode 에 같은 크기로 고치고 mtime 을 되돌린(또는
      파일 시각 눈금 안에서 다시 쓴) 파일을 놓쳤다. 고침: `loadHolds` 가 그 읽기의 세대를 같이 돌려주고(`activeHolds` — Map · 세대 · 못 읽음 표지를 **같은 읽기 한 번**에서) 설정 캐시는
      그것을 기록 · 서명에 ctime(사람이 되돌릴 수 없다) · **막 바뀐 파일(ctime · mtime 이 2초 안)은 서명을 믿지 않고 물을 때마다 다시 읽는다**(git 의 racy 처리 — 미래 시각은 믿는다) ·
      못 읽음 동안 리더 간격 안에서는 stat 도 하지 않는다(E1 — `jsonFileRead` 리더에 `due()`). 관찰(이 판 이전부터 — 같은 계열이라 고침): VM 구성 점검(`routes/api/vmHygiene.js`) ·
      VM 신호(`inventory.js vmSignalCtx` — ‘오래된 스냅샷’ 신호 · VM 분석) 응답 캐시 열쇠가 설정 rev 만 봐, 보류를 바꾼 뒤 TTL(12 · 30초) 동안 옛 판정이 나갔다 → 판정 개정
      `vmHygieneJudgeRev()`(rev + 보류 세대). 판정을 캐시하는 새 열쇠는 rev 가 아니라 이것을 쓴다. 시험 `snapHoldsGen3770q.test.js`(R2 · R2b 두 설정 · R3 · R3b · 성능 잰 값 · 판정 개정 ·
      R1 · R4 ~ R8 반증 실패 고정) · 실서버 A/B 18차(r3770p — 밖에서 고친 파일).
      **재반증 r3770r**(r3770q 고침 확인 · 확정 2 · 관찰 1): S1(재현) r3770q 가 만든 판정 개정을 VM 신호(`inventory.js vmSignalCtx` — ‘오래된 스냅샷’ 신호 · VM 분석 · 플랫폼 요약)는
      판정 설정(Map)을 받은 **뒤** 세대를 따로 물어 만들었다 — 그 사이 밖에서 바뀐 파일로 열쇠는 새 세대 · 계산은 옛 Map 이 되어 새 세대 칸에 옛 판정이 TTL(30초) 동안 남았다(R2 와 같은 꼴이
      응답 캐시 층에 남은 것). 고침은 구조로: 설정 객체가 붙인 Map 과 **같은 읽기의 세대**를 열거 안 되는 `holdsGen` 으로 싣고 `vmHygieneJudgeRev(s)` 가 그것을 쓴다 ·
      보류 세대가 바뀌면 설정 캐시는 **새 객체**를 만든다(이미 돌려준 객체의 holds · holdsGen 을 제자리에서 바꾸지 않는다 — 조각마다 양보하는 VM 분석이 도중에 다른 판 Map 을 보거나 Map 과 열쇠가
      다른 판이 되지 않게). 열쇠를 계산 **전에** 만들고 계산이 설정을 다시 받는 라우트(VM 구성 점검 · 스냅샷 목록 · 공개 API)는 열쇠의 판이 계산의 판보다 새롭지 않아 안전하다(S2 반증) —
      판정을 캐시하는 새 열쇠는 ‘열쇠의 판 ≤ 계산의 판’ 을 지킬 것. C1(조건 흉내 · 낮음) 파일 시각이 서버 시계보다 앞서면(NFS 서버 시계가 빠름 등) 막 바뀐 파일 창이 꺼지고 그 상태의 같은 서명
      재쓰기를 못 봤다 → 서명이 같아도 마지막으로 내용을 읽은 지 30초(`RECHECK_MS` · 단조 시계 `performance.now` — 벽시계를 되돌려도 멈추지 않는다)가 지나면 한 번 다시 읽는다(그 조건의 상한 = 30초 ·
      비용은 간격마다 읽기 1). 관찰(이 판 이전부터 — 같은 계열이라 고침): 공개 API 스냅샷 행(`publicApiRows.js snapshotRowsMemo` — 20초 메모)은 열쇠에 보류 세대도 설정 rev 도 없어 보류 · 기준 설정을
      바꾼 뒤 20초 동안 옛 판정이었고, 내부 스냅샷 목록(`vcTools.js`)은 보류 세대만이라 기준 설정이 20초 늦었다 → 둘 다 판정 개정. 시험 `snapHoldsGen3770r.test.js`(반증 재현 하니스 그대로 —
      S1 두 설정 · 구조(새 객체 · 옛 객체 그대로) · S2 · C1 · 다시 읽기 비용 · 단조 시계 · 공개 API · 내부 목록 — 고치기 전 코드(1cd717b1)에서 새 시험 8건과 바꾼 단언 2건
      (`full153` 설정 캐시 객체 동일성 → 새 객체 · `snapHold3280` 내부 목록 열쇠) 실패 · 단조 시계 시험은 변이 U10(기본 시계 고정값)이 살아남아 더함).
      **재반증 r3770s**(r3770r 고침 확인 · 확정 2): G1 판정 개정을 응답 캐시 열쇠의 **끝 조각**(extraKey · 공개 API 는 마지막 `|` 뒤)에 넣어, 같은 스냅샷 세대에서 보류를 쓸 때마다
      옛 판 응답이 세대가 바뀔 때까지 남았다(`perf-db.md` genKey 규칙 위반 — 7경로 · 쓰기 10번에 이름마다 11칸 · 시험 VM 5,850대에서 힙 +18MB · r3770q 부터의 꼴에 이 판이 공개 API 를 더함) →
      판정 개정은 **세대 조각**(memoJson `genKey` · 공개 API 는 첫 조각 `${generatedAt}.j…`)에. VM 목록(`/vms`)은 신호를 안 쓰는 요청도 같은 조각을 준다(조각이 다르면 두 꼴의
      요청이 새 열쇠를 넣을 때 서로의 칸을 세대 축출로 지운다 — r3770t 에서 캐시 이름을 나누는 쪽으로 바꿈, 아래). F1 다시 읽기 간격을 빼기(`now - readAt >= 30000`)로 견주면 소수 자리 시각에서 `(p + 30000) - p` 가 30000 아래로
      떨어져(10~20%) 시험이 간헐 실패했다 → 더하기(`now >= readAt + 30000`)로. 시험 `snapHoldsGen3770r.test.js` G1 두 건 · 단조 시계(그 시각을 고정) — 835a7ebd 에서 3건 실패.
      **재반증 r3770t**(r3770s 고침 확인 — G1 · F1 고침이 맞다 · 확정 2 · 모두 낮음): R1 스냅샷 작성자 목록(`/tools/snapshots/creators` — 300초 메모)이 설정 rev 를 extraKey 끝 조각에 넣어
      설정 저장마다 옛 칸이 남았다(같은 세대에서 저장 5번에 6칸 — 이 PR 이전부터) → `genKey: s${vmHygieneSettingsRev()}`(보류 세대는 넣지 않는다 — 응답은 creatorExclude 만 쓴다).
      R2 VM 분석 · 플랫폼 요약은 열쇠에서 판정 개정을 통째로 빼도 잡는 시험이 없었다(G1 시험은 '이름마다 한 칸' 만 봐 열쇠가 늘 같아도 맞음) → 보류를 걸면 두 응답이 곧바로 바뀌고 풀면 처음과 같은지 보는 시험.
      관찰 E1(고침): 신호 없는 `/vms` 가 같은 조각을 받느라 요청마다 보류 파일 stat · 보류를 쓸 때마다 다시 계산(VM 5,850대 · 보류 2,000건 11~16ms) · 설정을 못 읽는 동안 요청마다 보류 파일 읽기(E2) ·
      보류 모듈 예외에 묶임(E3 — 던지는 경로는 못 찾음) → 캐시 이름을 나눔(`inv:vms` 신호 없음 · 조각 없음 / `inv:vms-sig` 신호 · `h${sig.rev}`) — 이름이 다르면 snapCache 칸 묶음도 따로라 서로 축출하지 않는다.
      E4: 더하기 견줌의 남은 오차는 '이르게 읽기' 반 ulp 이하(1년 가동 약 2e-6ms) — 늦게 읽는 일은 없다. 위 F1 의 '10~20%' 는 가동 100초 안쪽 값이다(1e5~1e7ms 0.4~0.6% · 그 위 0%).
      시험 `snapHoldsGen3770r.test.js`(작성자 목록 칸 · VM 분석 · 플랫폼 요약 판정 · VM 목록 두 이름과 신호 없는 칸 유지 · extraKey 스윕).
      **재반증 r3770u**(r3770t 고침 확인 — 주장 셋이 맞다 · 정확성 결함 없음 · 낮음 3): 신호 없는 꼴 14가지(`signal=` · `signals=0/false/TRUE/yes/` · 중복 · dist · paged …)는 모두 `inv:vms`(보류 파일 io 0 · 판정을 바꿔도
      본문 = 새로 계산한 본문), 신호 꼴 8가지는 `inv:vms-sig`, 형식 오류는 캐시 앞 400. K1 이름을 나눠 한 세대 칸 상한 32 → 64(최악 약 117 → 219MB — perf-db.md 에 적음 · 받아들임).
      K2 소스 스윕 정규식이 안쪽 백틱에서 멈춰 extraKey 안 삼항 템플릿의 `sig.rev`(835a7ebd 꼴)를 못 봤다 → 식을 짝 맞춰 읽는 `exprsAfter`(그 꼴을 넣는 변이는 동작 시험이 못 잡고 이 스윕만 잡는다 —
      genKey 도 같은 값이라 옛 칸이 축출되므로). K3(관찰 · 이 판 이전과 같음): 작성자 목록 열쇠 `vmHygieneSettingsRev()` 는 값은 설정만이지만 부르는 길이 설정 캐시의 보류 세대 확인을 지나
      요청마다 보류 파일 stat 1회. 빈틈: `signals` 키가 있기만 하면 신호 이름으로 보내는 변이를 커밋 시험이 못 잡았다 → 재반증 U1 을 회귀 시험으로 옮김.
      남긴 것: 계산 도중 새 세대가 시작된 비동기 계산(VM 분석 — 조각마다 양보)의 끝난 옛 값은 `dropSuperseded` 를 켜지 않아 다음 스냅샷 세대까지 한 칸 남을 수 있다(한 응답 · 상한 있음).
      남긴 것: api.js 의 `sendJson` · `postJson` 이 JSON 이 아닌 400 · 409 를 `{}` 로 돌려주는 것(J4 의 뿌리)은 **보류 길만** 고쳤다 — 같은 함수를 쓰는 다른 화면의 `requireChanged` 길은 그대로다(별건 — 다음 점검의 첫 후보).
    **화면 폭(3~6차 실측)**: 표 안의 보류 창(`.snp-hold`) · 실패 사유(`.snp-rownote`)는 **모든 폭에서** 왼쪽 고정 + 폭 = **표 상자 기준**(`div:has(> table.snp-tbl)` 에 container-type · `100cqw - 52px` · vw 는 대체값) —
    720px 아래만이면 1280 · 1024(표가 상자 안에서 밀리는 폭)에서 상자 밖, vw 어림은 세로 스크롤 막대(15px)만큼 넘쳤다. 본표 최소 폭 1,100(161회차의 1,122 는 막대가 없을 때 — 막대가 있으면 1440 상자 1,107).
    회귀 `server/test/rebut3770.test.js` · `web/src/views/tools/snapshots/rebut3770.test.jsx`.
  - 화면 `HoldList.jsx`: 못 읽은 보류 파일이면 목록은 보이고 풀기 · 연장을 잠근다 · 목록을 못 받으면 탭 수 ‘—’ · 연장 창은 표 밖(위)에(표 줄 사이에 끼우면 STable 정렬이 짝을 잃는다) · 720px 이하는 카드.
  - 720px 이하 법인 카드는 1열(`snapshots.css` — 2열이면 글자 자리 약 143px 라 이름 · 크기 줄이 말줄임). 회귀 `server/test/snapHolds3350.test.js` · `web/src/views/tools/snapshots/snapHolds3350.test.jsx`.
- v3.39.0(실제 릴리스 v3.40.0 — main 이 v3.39.0 을 먼저 써서 번호만 올렸다 · 코드 · 테스트 표지는 v3.39.0) — VM 전원 구간(켜짐 · 꺼짐 달력 · 드로어 '전원 상태' — 시안 `docs/design/vm-power-calendar` A안 · ⑤). 판정은 `server/src/vmpower/spans.js` 하나
  - 저장은 VM 추적 DB(vm-track.db) 같은 연결의 표 3개(`vmpower/db.js`): `power_spans`(VM 의 같은 상태 구간 한 행 — **전환이 있을 때만 행이 생긴다** · `start_lo` null = 기록 시작 전부터 그 상태) ·
    `power_watch`(vCenter 별 첫 · 마지막 관측) · `power_gaps`(관측이 `GAP_MS` 넘게 끊긴 구간). 10분마다 5,850 VM 을 갱신하지 않는다 — 관측 시각은 vCenter 당 한 행.
  - 관측기 `vmpower/watcher.js`: 60초 틱 · 10분마다 스냅샷만 읽음(vCenter 왕복 0) · 재진입 가드 · vCenter 하나당 트랜잭션 하나 + 양보. 못 읽은 vCenter 판정은 `samplingUnreadReasons` 하나(사본 금지 —
    긴급중단 · 점검중 · 연결 실패 · 낡음) · 스냅샷이 `GAP_MS` 보다 오래됐으면 관측 안 함 · **열린 구간이 있는데 VM 목록이 비면 닫지 않는다**(인벤토리 일시 누락을 '전부 삭제됨' 으로 기록하지 않게 — v2.590 P6 와 같은 이유).
  - 소급: vCenter 의 첫 관측 때 한 번 VM 추적 `changes`(powered_on/off) · `snaps` 슬롯 · `roster.first_seen` 으로 지난 구간을 만든다(`planBackfill` — src 'backfill', 창 = 두 슬롯 사이).
    슬롯 사이에서 바뀌었다 돌아온 것은 추적에 없다 — 화면이 '소급 · 정밀도 12시간' 을 밝힌다.
  - 이벤트 보정: 조회 때 로그 DB 의 `VmPoweredOnEvent`/`VmPoweredOffEvent`(부분 인덱스 `idx_events_power` 와 같은 IN 리터럴 — `powerEventsOf`) 중 **전환 창 안의 같은 방향** 마지막 것으로 시각 · 수행 계정을 정한다.
    이벤트 키가 VM 이름이라 **같은 vCenter 에 같은 이름 VM 이 둘 이상이면 보정하지 않는다**(`eventsNote: 'duplicate-name'` 을 화면이 밝힌다). 관측 간격(10분)보다 짧은 꺼짐 · 켜짐은 보정하지 않는다(남긴 것).
  - 화면 상태 4가지 on · off · est(경계 불확실) · unk(기록 없음). **est · unk 는 켜짐 · 꺼짐 합 · 비율의 분모에 넣지 않는다**(못 읽은 값은 0 이 아니다). '처음 Power On' 이 기록 시작 전이면 날짜를 지어내지 않고 '기록 시작 전'.
  - API `GET /api/vms/:id/power-history?from&to` — `requirePerm('inv.vms')` · 범위 밖 404 · 범위 상한 400일(`normRange`) · 화면은 **열 때 1회**(useOnce · 15초 폴링 없음). 데모(mock)는 `mock/demo/vmPower.js` 결정적 구간을 같은 판정에 넣는다.
  - 화면: 개체 보기 탭 `power`(`objTabs.js POWER_TAB` — VM 에만 · 호스트는 요약으로) · 드로어 '한눈에' 아래 카드 → 드로어 본문이 상세로 바뀜(← VM 상세). 문구 · 달력 계산은 `web/src/views/vms/powerHistText.js`(날짜 경계 = 브라우저 지역 시각).
  - 정리: 관측 144회(약 하루)마다 · 기동 첫 틱 아님 · **끝난 구간만**(`end_ts < 보존 경계` — 진행 중 구간은 지우지 않는다) · 2,000행 조각 + 양보. 보존은 `VMTRACK_RETENTION_DAYS`(기본 1095일).
  - 기존 '꺼진 지 N일'(`tools/powerOff.js resolveOffSince`)은 그대로 둔다 — 이 표를 그 판정의 출처로 합치는 것은 남긴 것(두 숫자가 다르게 보일 수 있다 · 출처와 정밀도는 각 화면이 밝힌다).
  - 회귀 `server/test/vmPower3390.test.js`(실제 DB 로 소급 → 전환 → 빈 목록 → 끊김 → 사라짐 → 정리) · `web/src/views/vms/powerHistText.test.js`.
  - **v3.42.0 재검토(독립 반증 4회차까지) — 되돌리지 말 것**:
    ① 전환은 **화면 범위 안만**(최대 `TRANSITIONS_CAP` · `transitionsInRange` · `transitionsInRangeBy` · 잘림 표시) — 범위와 상관없이 최신 N건이면 이전 창이 '바뀐 적 없음' 으로 보였다.
    ② 같은 상태로 `ABSENT_MERGE_MS`(6시간) 안 목록에서 빠졌다 돌아오면 한 구간 · 빠진 시간은 '기록 없음'(holes) · `startKnown` 이 거짓인 구간(기록 시작 전 · 목록에 나타남 appear)은 꺼짐 횟수 · 길이 위 끝 · '처음 Power On' 에 넣지 않는다.
    ③ `buildTimeline` 은 정렬 + 선형 칠하기 + 이분 탐색(2만 구간 · 5천 끊김 · 5천 이벤트 1초 미만 — 시험이 고정) — 요청 경로에서 제곱 비용 금지.
    ④ 관측이 끊긴 채면 '마지막으로 본 상태'(current.stale · seenTs) · 지금 상태 길이에 낀 기록 없음(unknownMs)을 밝힌다. 카드 보조 문구는 `powerHistText.js lastOnSub · lastOffSub` 하나.
    ⑤ 소급 중 추적 슬롯이 빈 기간(`TRACK_GAP_MS` 초과)과 마지막 슬롯 ~ 지금은 끊김(`backfillGaps`).
    ⑥ 수행 계정 이름은 관리자 판본(`isAdminDetailUser`)에만 — 아니면 user 를 비우고 `userMasked`. 엣지 위임(site) vCenter 는 `eventsNote: 'site'`.
    ⑦ 시계: 직전 관측 이하 시각은 쓰지 않는다(skip) · 6시간 넘게 미래인 관측은 `repairFuture`(미래에 시작한 구간 삭제 → 그 VM 의 남은 마지막 구간은 **끝이 튀기 직전 실제 관측(`power_obs` · 7일) 이상일 때만** 다시 열기 — 진짜로 사라진 VM 은 되살리지 않는다 → 끊김 자르기 · first_ts 보정) · 그보다 작은 역행은 따라잡을 때까지 건너뛰고(`hold_from`) 다시 관측할 때 그 사이를 끊김으로 · 건너뛰는 동안 지금 상태는 `clockHeld` · 틱 게이트는 미래 관측에서 멈추지 않는다.
    ⑧ 보존 정리는 끝난 구간을 실제로 지운 vCenter 에만 `pruned_to` 를 남기고, 남은 첫 구간의 앞 끝이 그보다 앞이면 기록 시작 전(처음 Power On 도) · 보존 기간 넘게 관측 안 된 vCenter 는 열린 구간 · 끊김 · 관측 행까지 정리.
    ⑨ 한 관측 안 중복 VM id 는 첫 것만 · 처음 보는 VM 은 첫 관측이면 기록 시작(src watch), 관측 중이면 목록에 나타남(src appear — Power On 이 아니다).
    ⑩ 화면: 오차는 전환마다 실제 창 폭 · 개체 보기 탭 `key={vm.id}` · 달력은 요청 기준 시각(q.base) · 이전 12개월 창의 기본 선택 날은 범위 끝(포함 안 함) 1ms 앞.
    회귀 `server/test/vmPower3420.test.js` · `web/src/views/vms/powerHistText.test.js`. 남긴 것: 위임 vCenter 의 관측 시각은 데이터 시각이 아니라 관측 시각(엣지 수집 지연만큼 창이 밀림 — 추정 · 재현 안 함).

### (v3.54.0 추가) 실제 설치 OS 1단계 — VMware Tools 보고 수집 · 수집 점검(설계 `docs/design/real-os/README.md`)

- **출처**: `GuestInfo.guestDetailedData`(vSphere API **8.0.2.0** 부터 · Tools 11.2.0 이상 · 게스트 계정 불필요 · 꺼진 VM 도 마지막 값) + `config.vAppConfig.product`(OVF 어플라이언스 제품 정보).
  파서 · 정제 · 판 판정은 `server/src/inventory/guestDetail.js` 하나. 키=값 목록은 정규식이 아니라 **한 번 훑는 스캐너**(입력 4KB 로 먼저 자른다 — 선형 시험).
- **SOAP 판**: 포탈의 SOAPAction 은 `urn:vim25/8.0.0.1` 이다. 이 속성만 `retrieveManyObjectProps(…, { soapVersion: '8.0.2.0' })` 로 보낸다(첫 요청 · 이어 받기 · 취소 · 예전 방식 모두 같은 판).
  **전역 판을 올리지 말 것**(다른 응답의 직렬화가 바뀔 수 있다). 판 문자열은 `SOAP_VERSION_RE` 꼴만 헤더에 싣는다. vCenter `about.apiVersion` 이 8.0.2 미만이거나 못 읽으면 **묻지 않는다**
  (`asked:false` — 화면이 'Tools 가 보고하지 않음' 과 '묻지 않음' 을 가른다). 없는 속성은 요청 전체를 InvalidProperty 로 만든다.
- **수집**: vmcfg 의 셋째 종류 `os`(`vmcfg/collect.js` — **cfg → dev → os(마지막 · 12회차)** · 6시간 · 주기당 1,000 · 실패는 그 종류만 쉼). 설정 객체에 `vmOsScan` 이 없으면 끈 것으로 본다(옛 호출 · 시험 보존).
  스냅샷 `vm.gos`(없으면 미수집). 정상(ok) 보고는 원문을 싣지 않고, **형식 밖 조각 · 같은 키 중복이 있거나(partial) 아는 키를 하나도 못 읽은(malformed) 보고만** `raw`(512자) — 실측으로 형식을 고치기 위해서다(규칙은 `normalizeGos` 하나 · 6회차 정정).
- **엣지 수신**: `routes/central.js sanitizeInventoryList` 가 `sanitizeVmGos` 로 다시 좁힌다(아는 키만 · 글자만 · 상한 · 시각은 수신 시각 이하). 수집기가 `vm.gos` 에 필드를 더하면 여기에도.
- **점검**: `GET /api/admin/os-scan/probe`(관리자 · 조회 범위 먼저 · 요청 필터 뒤) — 집계는 `inventory/osProbe.js buildOsProbe`(O(N) 1회 · 목록마다 상한 + 생략 수). **VM 이름을 싣지 않는다**
  (화면이 응답을 그대로 JSON 파일로 내려받게 한다). 보고 없음 사유 키는 `NO_DETAIL_REASONS` 하나 — 웹 문구 `views/tools/realOsProbeText.js REASON_TEXT` 와 시험이 대조.
  수집 상태(vmcfg `statusOf`)는 이 포탈이 직접 수집하는 vCenter 만 있다. **상태가 없는 이유를 단정하지 않는다**(점검 1회차 정정 — 첫 판은 상태가 없으면 무조건 '엣지 수집' 이라 말했다):
  행의 `collectSource`('site' 만 엣지 수집) · 응답의 `collect.osEnabled`(꺼짐) · `demo` 로 가른다(`realOsProbeText.js statusText`). 상태는 vCenter 마다 `statusOf` 로 — `vmCfgStatus()` 는 64개로 자른다.
  주기 문구는 응답 `collect.refreshMs`(숫자를 박지 않는다). `VM_CFG_SCAN` 과 `VM_OS_SCAN` 은 따로 끈다. 경로 오류 판정은 `vmcfg/collect.js isPathFault` 한 벌(cfg · dev · os — 단어 하나로 넓히지 말 것).
  **점검 5회차 구조 재설계(부분 수정이 회귀를 만들어 — 4회차 빈 값 판정이 형식 밖 보고를 삼킴)**: 보고를 읽은 결과는 `vm.gos.parse` **한 값**
  (`ok · partial · empty · malformed`, 없으면 null — `guestDetail.js outcomeOf`)이고, 묶음 규칙(묻지 않았으면 없음 · detailed ⇔ ok/partial · raw 는 partial/malformed 만)은
  **`normalizeGos` 하나**가 세운다 — 수집기(`parseVmGosProps`)와 엣지 정제(`sanitizeVmGos`)가 둘 다 지난다(무작위 2,000조합 시험). 점검의 사유는 parse 만 본다(raw · extra 로 다시 짐작하지 않는다).
  글자 칸은 전부 `cleanText`(짝 잃은 서로게이트 → U+FFFD · 자른 자리 반쪽 제거). 수집 경로는 세 값(`direct` · `rest` · `site` + 엣지 `collectMethod:'rest'`) — 이 포탈 상태는 `direct` 에만.
  보고 나이는 구간으로 따로 센다(`detailedAge` — 읽은 시각 기준 · 문턱을 지어내지 않는다). `VM_OS_SCAN=false` 면 캐시의 os 를 버린다(`cache.dropKind`). 모르는 키 버림 수 `extraDropped`. schema 5.
  6회차: partial 은 원문이 있을 때만(엣지가 원문 없이 보내면 ok) · 같은 아는 키 중복은 처음 값 + partial · **옛 엣지(3.54 ~ 3.58, parse 칸 없음)의 raw 는 같은 파서로 다시 판정**(빈 값 보고가 '형식 못 읽음' 으로 바뀌지 않게 — 옛 엣지 partial 은 되살릴 수 없다) ·
  ~~장치 목록(dev)에 읽을 VM 이 있으면 os 는 남은 예산의 절반까지만~~(12회차에 걷어냄 — 순서로 해결) · dev 도 예산으로 건너뛰면 `devSkipReason`.
  7회차: 중복 키는 **값이 있는 첫 값**(값이 모두 비면 empty) · **malformed 도 원문이 있을 때만**(partial 과 대칭) · 옛 엣지 원문 재판정은 '형식 밖 조각 없이 아는 키만' 이면 512자 잘림과 무관하게 empty(`oldEdgeOutcome`) ·
  버전 열 정렬 키 `versionSortKey`(8.10 > 8.4) · **데모 vm.gos 도 `normalizeGos` · `parseVmGosProps` 를 지난다**(정제 고정점 시험 · 판정 갈래 표본 — 원문은 그림용 가정).
  8회차(7회차 수정의 결함 2건): 정렬 키는 **늘 글자**('v' 접두 — STable 이 마디 1~2개 키를 수로 읽어 섞인 열이 틀렸다 · 시험은 실제 `sortKeyOf + compareKeys` 로) ·
  ~~옛 엣지 원문이 512자에 닿았으면 마지막 공백 뒤 꼬리를 떼고 재판정~~ → **9회차 정정**: 꼬리 떼기는 온전한 마지막 토큰까지 버렸다(재현). 이제 **파서가 알린 끝 조각**(`tailFragment` — 입력 끝까지 이어진 형식 밖 조각)이
  올바른 토큰의 앞부분일 수 있을 때만(`isTokenPrefix`: key · key= · key=') 잘림 흔적으로 본다. 교훈: **정렬 · 판정 시험은 실제 경로로**(대용 함수 localeCompare 로 고정한 시험이 결함을 놓쳤다) · **추측 덧대기 대신 파서 한 벌의 판정을 재사용**.
  ⚠⚠ **10회차 결정 — 위 6 ~ 9회차의 '옛 엣지 원문 재판정'(oldEdgeOutcome · 꼬리 떼기 · tailFragment · isTokenPrefix)은 모두 걷어냈다**: 잘린 원문에서 원래 보고를 추측하는 규칙을
  덧댈 때마다 다음 회차에 새 경계 사례가 나왔다(따옴표 안 · 키 이름 가운데 · 온전한 끝 토큰 · 옛 중앙의 끝 공백 다듬기 — 4회 연속). 이제 parse 칸 없는 옛 엣지 원문은
  **`parse: 'legacy'`(판정 보류 · 원문 유지)** 로 따로 센다(사유 `legacyEdge` · `total.legacyVms` · 원문 목록 unparsed 에는 넣지 않음). 엣지가 업그레이드되면 새 모양으로 다시 올라오는 일시 상태다.
  교훈: **호환 경로에서 원래 값을 추측하지 말 것** — 모르면 '모름' 으로 따로 센다.
  10회차 · 11회차: edgeAt 판정은 `futureEdgeAt` 하나(안전 정수 · 결과 at 보다 뒤 · 10년 이하 — 첫 수신의 잘림과 재정제가 같은 상한 = 고정점) · **이어받기는 재정제(`carryEdgeAt`, parseInventoryFile)에서만** —
  수신 경로는 엣지가 보낸 edgeAt 을 받지 않는다(잘리지 않은 보고에 지어낸 원본 시각이 붙었다).
  ~~11회차: os 요청 시한을 남은 예산으로(`boundToBudget`) · 예산 끊김은 VM 탓 아님~~ → **12회차 정정(재현 — 수집 영구 정지)**: 기본 설정에서 예산(20초) < 요청 시한(30초)이라 os 시한 초과가 모두 '예산 끊김' 으로 분류돼
  매달리는 조각이 쉬지도 끝나지도 않았다(+ 페이지마다 시한이 새로 걸림 · 끊긴 주기 상태 낡음). 6회차 '절반 예산' 과 함께 **걷어내고 순서를 cfg → dev → os(마지막)** 로 —
  os 는 dev 를 굶길 수 없고, 시한 · 실패 · 쉼은 cfg · dev 와 같은 규칙(요청 시한 · 시한 실패 조각은 S1-03 백오프로 쉼 · 시작한 조각은 끝까지). 교훈: 공정성은 **순서로**, 예산을 요청 단위로 쪼개지 말 것.
  시한 초과로 **지금** 쉬는 VM 수 · 다음 시도(osBackoffVms · osBackoffNextAt — 수집 때 cache 에서 센다, 끝난 쉼 제외)와 경로 오류 쉼은 화면이 정상 톤으로 덮지 않는다 ·
  수집을 끄면 경로 오류 쉼 · 쉬는 VM 기록도 초기화.
  9회차: 수집기 출력은 늘 asked(불리언) — 없으면 `sanitizeVmGos` 가 null(모양 없는 객체를 '묻지 않음' 으로 지어내지 않는다) · at · extraDropped 의 숫자 글자는 수로 · 읽을 VM 이 0 이면 `osCut` 0 ·
  수집을 끄면 상태의 os 칸도 지움 · 상태 글은 **수집 경로를 먼저**(site · rest 행은 이 포탈 상태를 읽지 않음) · 빈 값 표기는 정렬 맨 뒤 · **옛 중앙 저장본(central-inventory.json)의 vm.gos 도 기동 · 재읽기 때 재정규화**(`parseInventoryFile`).
  **형식을 못 읽은 보고(raw · extra)는 사유 'unparsed' 로 따로** — 'Tools 정상인데 보고 없음'(other)과 섞으면 파서 결함이 Tools 미보고로 읽힌다(반증 지적).
  14회차: vCenter 가 응답의 `missingSet` 으로 알린 읽기 거부(권한 등)는 '보고 없음' 이 아니다 — 공용 `parseObjectContent` 는 **있을 때만** `missing` 칸을 덧붙이고(모양 유지 · 상한 16),
  os 만 읽어 `parse: 'unreadable'`(사유 unreadable · 원문 없음) · `vappUnreadable`(제품 정보 거부 — 어플라이언스 아님과 다르다)로 따로 센다. 거부 VM 은 `OS_UNREADABLE_RETRY_MS`(30분) 뒤
  **정상 VM 뒤에서** 다시 묻는다(거부가 계속돼도 정상 VM 을 굶기지 않게). 실제 vCenter 가 이 속성에 missingSet 을 돌려주는지는 **실측 전**(합성 응답으로 재현).
  15회차: 재요청 간격은 `guestDetail.js osUnreadableRetryMs`(min(갱신 주기, 30분)) 하나 — 수집기 · 점검 응답 `collect.unreadableRetryMs` · 화면 글이 같은 값(사유 글자에 숫자를 박지 않는다).
  어플라이언스 행은 Tools 보고 OS 가 없는 VM 수(`osMissing`)를 함께 싣는다(부분 합을 전체 분포처럼 보이지 않게 · 판 8).
  16회차(15회차 수정의 결함 — 재현): `osMissing` 은 **보고(detailed)가 없는 VM 만** — prettyName 칸만 빠진 보고는 `reportedOsName`('이름 + distroVersion' — 이름은 distroName, 없으면 familyName · 이름이 없으면 '(이름 없는 보고)')으로 센다(total.detailed 와 같은 기준).
  17회차: 판 숫자만으로 이름을 만들지 않는다(distroVersion 단독 → familyName 을 버리고 '9.4' 가 종류처럼 실렸다 — 재현).
  19회차(다른 각도 — 5건 재현): ① '일부만 읽음(N대 남음)' 은 상한(perCycle)으로 자르기 전 대상 기준 `osLeft`(몫을 다 읽어도 남으면 일부만 읽음 · 아직 읽지 않음 사유 수와 맞는다)
  ② 쉬는 VM 수는 끝나는 시각별 대수 `osBackoffEnds` 로 **조회 시각 기준** 다시 센다(경로 오류 쉼처럼 상태가 갱신되지 않는 동안 끝난 쉼이 남았다) ③ 수집을 끄면 설명이 주기를 말하지 않고
  배너가 '이미 읽은 값도 지워짐' 을 밝힌다(`collectPhrase` · `OS_OFF_BANNER`) ④ 403 이면 직전 결과를 비운다 ⑤ Tools 를 못 읽은 VM(REST 폴백 — `vmToolsDist.js toolsRead` 하나)은 `toolsUnread` 로 따로 ·
  전부 못 읽은 행은 Tools 칸 null('—'), 일부면 '(못 읽음 N)'(판 9).
  20회차(3건 재현): ① 수집 끄기는 os 상태 칸 **전부**를 지운다(`OS_STATUS_RESET` 하나 — 시험이 수집기가 쓰는 os 칸과 대조. 예전 조건은 성공 없이 '예산 건너뜀' 만 있던 vCenter 의 건너뜀 · 남은 수를 JSON 에 남겼다)
  ② 진단 원문은 **다듬지 않는다**(`cleanRaw` — trim 이 BOM · NBSP 를 지워 원인이 사라졌고 다시 읽으면 'ok' 였다. 다시 읽은 판정 = 저장 판정) ③ REST 폴백 행(엣지 REST 포함)의 VM 은 보고 칸에 넣지 않는다 —
  사유 `restFallback` · `restVms`, 전부 REST 인 행은 보고 · 제품 정보 · 시스템 VM 칸 null, 보고율 분모는 `readableOf`(REST 제외)(판 10).
  21회차(20회차 수정의 경계 — 재현): `cleanRaw` 는 앞쪽의 **파서 공백(isSpace)만** 건너뛴 자리부터 남긴다(앞 512자가 공백인 원문을 남기면 수집기와 중앙 정제가 다른 판정 — 수집 · 정제 · 재정제 같은 판정을 시험으로 고정) ·
  Tools 를 못 읽은 VM 은 사유 toolsUnknown(미실행으로 세지 않는다) · 상단 시스템 VM 카드 분모도 `readableOf`.
  22회차: 수집기의 판 자리표시 'unknown'(REST 폴백 · 판 미상 SOAP)은 행의 판 · 빌드에 싣지 않는다(null — 화면 '—' · 정렬 뒤).
  23회차: 수집이 꺼졌으면 `collect.unreadableRetryMs` 는 null · 읽기 거부 사유 글은 '이 포탈 수집은 꺼짐'(19회차 collectPhrase 와 같은 규칙).
  24회차: 데모는 꺼짐을 말하지 않는다(`showOsOffBanner` · `collectPhrase(…, demo)` · `reasonText(…, demo)` — demo.md '꺼짐을 말하는 화면은 데모를 먼저 본다'. 데모 생성기는 설정과 무관하게 값을 만든다).
  25회차: 보고(gos)를 하나도 받지 못한 행 · 함대(옛 엣지 · 수집 꺼짐 · 재기동 뒤 첫 주기 전)는 asked · detailed · detailedOff · vapp 를 null(못 읽음 — '0 · 0%' 가 실측처럼 보였다 · 판 11). 일부만 받은 행은 수 그대로(사유 notRead 가 나머지를 센다).
  26회차: 데모의 읽기 거부 사유는 재요청을 말하지 않는다 · 설명 문단 식 뒤 `{' '}`(JSX 줄바꿈 공백 — '…따릅니다).이 카드는').
  27회차: 표본의 설정 OS(configOs)도 자리표시 'unknown' 을 못 읽음('—')으로(`knownText` 하나) · 데모 사유 글은 키보다 데모를 먼저(notRead 가 꺼짐 · 미업그레이드를 말했다) · 설계 문서 §2 의 엣지 정제 서술 정정(모르는 필드 통과 · 구조 필드는 전용 정제기).
  29회차(다른 각도 — 3건 재현): 예산 건너뜀은 `osSkipReason === 'budget'` 하나로(시각 비교는 시계 역행 때만 결과를 바꿔 '일부만 읽음' 으로 가렸다) · 미래 시각 보고는 detailedAge.unknown ·
  스냅샷에 인벤토리가 없는 vCenter(unreachable · disabled · pending · maintenance 이고 stale 아님 · VM 0)는 행 `noInventory` — 수 칸 null, 상태 글이 낡은 수집 상태보다 먼저, 함대는 `vcNoInventory` 로 제외 수를 밝힌다 · stale 행은 '접속 실패 — 마지막 정상 수집 값'(판 12).
  30회차(29회차 수정의 결함 — 재현 · 구조 재설계): 오래됨의 원인은 행 `edgeStale` · `receivedAt` · `vcStatus` 로 가른다(`staleText` — 위임 push 지연 '담당 엣지 수신 지연' · 엣지 이월 · 점검 중 · 접속 실패 · 모르면 '오래된 값'). 29회차 판은 stale 이면 늘 '접속 실패' 였다.
  `noInventory` 는 **이월 값 기준**(직접 = stale · 위임 = edgeStale — push 지연 stale 은 이월이 아니다) · 데모보다 먼저 · Tools 실행 판정은 `vmToolsDist.js toolsRunningOf` 하나(데모 OUTDATED 호환)(판 13).
  31회차(재현): 점검 중(maintenance) 행은 오래됨 여부와 상관없이 '점검 중 — 수집 멈춤'(이어 읽기 · 다음 시도를 약속하지 않음) · 인벤토리 유무는 호스트 수도 본다(`hostCounts` — 라우트가 snap.hosts 로 · VM 0 인 점검 중 vCenter 가 '인벤토리 없음' 이었다)(판 14).
  32회차(재현): auto 폴백 데모 데이터(vc.mock — store.js pushSite mock:true)는 실측에서 뺀다(사유 mockFill · mockVms · 분모 readableOf 에서도) · 인증 정지(authStopped) 행은 '인증 실패로 수집 정지'(이어 읽기 약속 없음) · 꺼짐 배너는 점검 · 정지 vCenter 예외를 밝힌다(판 15).
  33회차(32회차 수정의 결함 — 재현): 데모 VM 은 **무엇보다 먼저** 뺀다(VM 수 · 켜짐 · Tools 수에도 넣지 않음 · 전부 데모인 행은 수 칸 · 판 null) · 꺼짐 배너의 '점검 · 정지 예외' 문구 철회(도달 불가 — 설정은 기동 때만 · 캐시는 메모리) ·
  ~~store.js 점검 분기는 위임(site) vCenter 에 collectSource:'site' 최소 항목~~ → **34회차 정정(재현 — 그 최소 항목이 엣지 인벤토리를 버리고 담당 엣지 없는 site 항목으로 정기 보고 신선도 · 파트 장애 귀속을 틀었다)**:
  위임 vCenter 는 점검 중이어도 점검 분기를 타지 않고 **위임 분기**가 엣지 인벤토리 · 수신 시각 · 담당 엣지를 그대로 싣고 상태만 '점검중' 으로 덧씌운다(엣지 인벤토리가 없으면 33회차 이전 최소 항목) — 직접 수집 캐시(vcCache)는 위임 vCenter 에 쓰지 않는다.
  화면: 인증 정지는 인벤토리 유무보다 먼저 · 위임 점검 중은 '점검 중(중앙 등록부) — 엣지가 보낸 값'(수집 멈춤 단정 안 함). 회귀 `test/_fixtures/storeSiteMaint.mjs`(실제 store.refresh).
  **35회차 재정정(재현 — 34회차 재설계도 공용 소비처를 틀었다: 점검 항목에 방금 받은 엣지 값을 싣자 공개 API collectedAt · 내보내기 기준 · 정기 보고가 '수집 중단 · 시각 모름' 으로 말했다)**:
  store.js 는 33회차 이전 모양으로 되돌리고 **한 줄만** 남긴다 — 점검 분기에서 위임 vCenter 는 vcCache 를 쓰지 않는다(최소 항목 · 공용 소비처가 읽는 '점검중 = 수집 중단' 모양 그대로).
  실제 OS 쪽: 수집 경로는 등록부 수집 모드도 본다(`collectModes` — 최소 항목에는 collectSource 가 없다) · 인벤토리 없는 행에는 이 포탈 상태를 붙이지 않는다 · 위임 행의 점검 표지는 '점검 중(엣지 보고)'(엣지 REST 폴백 함께)(판 16).
  교훈: **공용 스냅샷(store.js)은 한 화면의 결함 때문에 모양을 바꾸지 않는다** — 소비처 전수가 그 모양을 전제로 판정한다. 화면 쪽에서 사실대로 읽는다.
  36회차: 등록부 수집 모드는 **점검 중 최소 항목에만**(수집 경로 칸 없음 · status maintenance · 호스트 0) — 넓게 쓰면 수집 모드 변경 직후(스냅샷 재구성 전) 직접 수집 행이 '엣지 수집' 으로 바뀌고 상태가 지워졌다.
  37회차: 값별 개수 표기는 `값 (N대)`(`topText`) — 숫자로 끝나는 값('Red Hat Enterprise Linux 9 9' · '17763.6293 511')이 판 · 빌드처럼 읽혔다.
  모르는 키도 중복을 센다(받은 키의 둘째 값 → dups · partial · 원문, 버린 키는 한 번만 셈). 상태 글의 쉬는 VM 수는 오류 · 예산 건너뜀 · 일부만 읽음 · 정상 분기 전부에.
  **어플라이언스 = OVF 제품 정보(vapp)가 있는 VM 만** — 확장이 관리하는 VM(managedBy: 복제본 · vCLS)은 '확장 관리' 로 따로 센다. 묶음 키는 `JSON.stringify([…])`(값 안 구분자로 합쳐지지 않게).
- ~~남긴 것(다음 단계): 판정 코어 · … · EOL~~ — **v3.62 에서 판정 코어 · 지원 상태 · 원인 미상 분해를 했다(아래 절)**. 남은 것은 아래 절 끝.
  ~~Windows 의 실제 보고 글자는 실측 전~~ — 2026-12-01 운영 실측으로 확인했다(`docs/design/real-os/measured-2026-12-01.md` — `distroVersion` 은 전부 '10.0', 빌드는 `buildNumber` · `kernelVersion` · 이름의 'Build').
  회귀 `server/test/realOs354.test.js`.

### (v3.62.0 추가) 실제 설치 OS 2단계 — 판정 코어 · 지원 상태 · 원인 미상 분해(설계 `docs/design/real-os/README.md` §9 · 사용자 결정 2026-12-01)

- **판정 코어 하나** `inventory/osIdentity.js identifyOs` — Tools 보고 → 종류(`OS_KINDS`) · 버전 행 · 포인트(행을 가르지 않는 세부) · 에디션 · 연장 커널 표식.
  버전 행 단위(사용자 결정 '그대로'): Rocky · Alma · RHEL · Oracle 마이너 · SLES 'SP' · Ubuntu YY.MM(+LTS) · Windows Server 릴리스 · Windows 10/11 기능 판(LTSC 는 채널 이름) · CentOS · Debian 주 버전 · Photon major.minor.
  **Windows 는 빌드로 가른다**(빌드가 이름을 이긴다 — 이름은 게스트가 고칠 수 있다 · 빌드 22000 이상은 이름이 'Windows 10' 이어도 11) · 표에 없는 빌드는 버전 null(지어내지 않는다).
  단 **서버 · 클라이언트는 이름으로** 가른다(14393 · 17763 · 26100 을 둘 다 쓴다) — 보고된 이름이 없으면 종류를 짐작하지 않고, 클라이언트는 'Windows 10/11 · Enterprise · Pro …' 글자가 있을 때만(Azure Stack HCI 를 10 으로 읽었다 — A2-N5).
  **모르는 배포판은 'Other' 로 뭉치지 않는다** — kind null · 보고된 이름 그대로(`classify.unclassified` — 화면 '분류하지 못한 이름'). 새 배포판은 `NAME_PREFIX` · `CPE_KIND` 에 더하고 시험 MEASURED 에 실측 줄을 넣는다.
  외부 입력이라 정규식 대신 앞머리 비교 · 한 번 훑는 숫자 스캐너(`numParts`) · 길이 먼저 자르기(시험 M — 입력은 재기 전에 만든다: 만드는 시간이 판정 시간을 가렸다).
- **설정값과 다름** — `configKindOf(guestFullName)` · `configDiffers`: 종류가 다르거나(일반 리눅스 'Other …Linux' · 'Other' 포함) 설정값이 말한 주 버전 · 릴리스와 다르면 true.
  'CentOS 4/5/6/7' 은 목록 · '2016 or later' 는 하한 · '(64-bit)' 의 64 는 버전이 아니다. 설정값 못 읽음 · 실제 종류 모름은 null → `configUnread` 로 따로(같다 · 다르다로 단정하지 않는다).
  설정값은 **비교에만** 쓴다 — 종류를 가르는 근거가 아니다(실측: Rocky 923대 중 760대가 RHEL · 기타 Linux 로 설정).
- **지원 상태** `inventory/osLifecycle.js lifecycleOf` — 상태 키 `LIFE_STATUS`(웹 `LIFE_ORDER` 와 시험 대조). 기준 표 `LIFECYCLE` 은 포탈에 실린다(실행 중 인터넷 조회 없음) ·
  행마다 확인 등급(official = 공식 원문 · indirect = 원문을 못 열어 제조사 데이터 · 집계 출처) · **출처끼리 어긋나는 값은 넣지 않는다** · 출처는 `docs/design/real-os/lifecycle-sources.md`
  (값마다 출처 수 — 시험 G 가 종류마다 절과 날짜 글자가 있는지 본다) · 표에 없는 버전은 '기준 없음'(지원 중으로 채우지 않는다) · 끝난 지 오래된 판은 날짜 없이 state 'ended'.
  (첫 판은 '공식 출처로 확인한 날짜만' 이라 적었으나 실제 표의 다수가 간접 확인이었다 — 5축 점검 B-8 정정.)
  날짜는 그날 UTC 23:59:59 까지. 최신 마이너는 **표와 함대에서 본 가장 높은 마이너 중 큰 값**(표가 낡아도 새 마이너가 보이면 옛 마이너를 '지원 중' 이라 하지 않는다) ·
  마이너가 없는 보고는 'minorUnknown' · 연장 지원 커널(TuxCare `tuxcare` · `.els`)은 끝났거나 최신 마이너가 아니어도 'extendedKernel' · RHEL EUS 는 note 로(가입 여부를 알 수 없다) ·
  Windows 10/11 은 Enterprise · Education · IoT 와 그 밖 에디션의 끝이 다르다(`endOther` · `endIot` — 'Pro Education' 은 그 밖) · **에디션을 못 읽으면 짧은 기한으로 단정하지 않고**
  갈래별 판정이 다를 때 'editionUnknown'(보류) · 에디션은 이름에 실제로 있는 제품 글자 뒤에서 자른다(빌드로 11 이 된 'Windows 10 Enterprise' — 5축 점검 A-1 · B-2).
  RHEL EUS 는 그 마이너의 EUS 끝이 지났는지에 따라 문구가 다르다(B-1). 함대 최신 마이너는 정식판 일반 VM 2대 이상 · 표보다 1 이하로 앞선 값만(아래 2회차 반영 · C-3 · B-4).
  ~~행의 기한 · 설명은 그 행의 대표 판정으로~~ → 7회차 구조 재설계로 대표 판정을 없앴다(아래). 날짜 경계는 다음 날 UTC 0시(B-11). 릴리스마다 `LIFECYCLE_AS_OF` 와 표를 갱신한다.
- **어플라이언스는 지원 상태 경고에서 따로 센다**(사용자 결정 1 — 제조사 제품 업데이트로만 OS 가 올라간다). 행 · 요약의 상태 수에는 일반 VM 만, 어플라이언스 수는 따로(분류하지 못한 어플라이언스 포함 — 반증 D8).
  불변식: 상태 합 + appliance + unclassified(일반) = vms. 설정값 비교는 어플라이언스도 센다. 보고를 하나도 받지 못했으면(total.detailed null) classify · otherBreakdown 은 null(0 이 아니다 — C-1).
  읽은 지 7일 넘은 보고는 판정에 넣되 행 · 요약에 수(old)를 밝힌다(반증 D11). 버전 행 상한은 많은 순으로 골라 버전 순으로(오래된 버전부터 잘리지 않게 — C-5).
- **판정 코어 보강(5축 점검 · 반증)**: 다른 제품인데 앞머리가 같은 이름(RHEL CoreOS · Fedora CoreOS · AlmaLinux Kitten)은 그 종류가 아니다 · 배포판 칸 'CentOS' 와 이름 'CentOS Stream' 이면 Stream ·
  옛 Windows(XP ~ 8.1)는 `windows-legacy` · 이름에 연도 없는 서버는 SAC · 모르는 Windows 는 쉼표 앞 이름 + 빌드(한 줄로 뭉치지 않는다) · 모르는 배포판 버전은 글자 그대로('22.03') ·
  SLES 16 이상은 소수 판 · 'SP4' · '15-SP4' 표기 · 버전 칸이 주 버전뿐이면 이름의 마이너 · 위치 계산은 ASCII 소문자로('İ' 가 두 글자가 되어 위치가 밀렸다 — D10) ·
  설정값 'Windows Server 2012' = 2012 · 2012 R2, 'CentOS N' = Linux · Stream, 'SUSE openSUSE' · 'Red Hat Fedora' 인식 · 실제 버전을 모르면 '비교 못 함'(같음이 아니다).
- **원인 미상 분해**(사용자 결정 3 '먼저') `otherBreakdown` — 모집단은 켜짐 · 템플릿 아님 · Tools 11.2 이상 실행 · 물어본 VM 중 보고 있음과 사유 'other' 뿐(원인을 이미 아는 사유는 넣지 않는다).
  칸: vCenter · ESXi 판(**(vCenter, 호스트 이름)으로** — 다른 vCenter 의 같은 이름을 섞지 않고, 같은 이름이 두 판이면 못 읽음) · Tools major.minor · VM 하드웨어 판 · 설정 OS 계열.
  못 읽은 값은 null 한 칸('못 읽음' — 0 이나 다른 값에 섞지 않는다). 칸마다 30개 · 잘라낸 수. 원인을 **단정하지 않는다**(화면 문구) — 몰린 칸을 보여 줄 뿐이다.
  라우트는 같은 범위의 호스트만 넘긴다(`scopedOsProbe`). 범위 밖 판이 섞이지 않는 실제 보장은 호스트 판 열쇠가 (vCenter, 이름)이라는 데서 온다 — 라우트 거르기는 이중 방어다(시험 L · 5축 점검 E-6 정정).
  설정 OS 계열 칸은 `inventory/osKind.js osKind` 하나로(사본 판정을 두지 않는다 — E-5).
- 점검 JSON 판 17. 화면은 `web/src/views/tools/RealOsClassify.jsx`(점검 카드 안 — 새 요청 없음).
- (v3.63.1 — 실제 릴리스 **v3.64.1**: 코드 · 시험 · 문서의 표지는 v3.63.1 이고, main 이 v3.64.0 까지 먼저 나가 번호만 올렸다) **점검 카드 표 폭 — 'vCenter별 수집 현황' · 분류 결과 · '보고 그대로'(+ 분해 · 미분류 · 어플라이언스)**: 1440 폭에서도 끝 열이 가로 스크롤 뒤로 숨었다
  ('보고 그대로' 166px — v3.54 부터 · 'vCenter별 수집 현황' 스크롤 막대가 보이면 28px · 분류 결과 1366 + 막대에서 넘침). 원인은 전역 css 의 td · th nowrap — 칸 글자 · 머리글 길이가 그대로 표 폭이 됐다.
  규약(`realOsProbeText.js`): **글자 칸 `WRAP_CELL`**(낱말 단위 · 칸보다 긴 낱말만 아무 데서나 + 칸마다 최소 폭) · **수가 든 글 `WRAP_NUM`**(판 · 커널 · 빌드 · ‘11,000 (못 읽음 123)’ —
  낱말 가운데서 끊지 않음. 판 · 커널 · 빌드는 `realOsCells.jsx BreakText` 가 **구분 글자(. - _ / :) 뒤와 마디 폭 상한마다**만 `<wbr>` — 폭은 글자 폭 단위(숫자 · 소문자 1 · 대문자 1.25 · W M 1.6 · 한글 · 전각 2)로
  세고 상한은 숫자 8자(`BREAK_MAX`) · 고정폭 커널 칸은 12(`BREAK_MAX_MONO` — 'lowlatency' 같은 커널 낱말을 자르지 않는다). 현실의 마디(날짜 · VMware 빌드 8자리)는 끊지 않고 그보다 긴 · 넓은 마디만 끊어 폭을 위로 묶는다) ·
  순수 수 칸만 한 줄 · **정렬 머리글은 `<br />` 로 줄 자리를 정하고 nowrap**(STable 화살표가 한글 낱말과 끊겨 혼자 떨어졌다 · 수 칸 머리글은 줄마다 한 낱말) · 정렬 없는 머리글만 `WRAP_HEAD` ·
  **칸 안 nowrap 은 날짜뿐**(`DateText` — 기한 조각과 설명 줄 모두). 계열은 배포판 칸 둘째 줄(같을 때만 한 줄 · **미보고는 '—'**) · 아키텍처 · 비트 두 줄 ·
  **이름(vCenter 표시 이름 · 분해의 vCenter 값)은 `NameText`** — 구분 글자 뒤에만 줄바꿈 자리(FQDN 이 'exampl' ⏎ 'e.com' 으로 갈리던 것 · 반증 5회차) ·
  **수 + 설명은 두 줄**(`ToolsNum` · `ManagedNum` — 첫 줄 값 · 둘째 줄 '못 읽음 N' · '읽은 N대 중'. 한 줄 글로 두면 '110 (못 읽음' ⏎ '3)' 처럼 값과 설명이 아무 데서나 갈렸다 ·
  설명 줄을 줄바꿈 없는 공백으로 묶으면 다섯 자리 수에서 칸이 넓어져 표가 넘쳤다 — 실측. Tools 두 칸은 최소 폭 92 — 못 읽음 세 자리까지 1280 에서도 한 줄(80 은 두 자리부터 다시 갈렸다 · 반증 7회차 실측) ·
  그 몫은 vCenter 이름 · 수집 상태 칸 최소 폭 92 에서 가져왔다) ·
  카드 본문은 데이터만 받아 그리는 `ProbeBody`(표마다 `VcenterCollectTable` · `SampleTable` · `ApplianceTable`) · 모든 목록은 `objRows`(배열이 아니면 빈 목록 · 객체가 아닌 행은 거름 — 개수 문구도 그 목록으로).
  예산 = **1280 · 사이드바 펼침 · 스크롤 막대 보임(표 자리 951px)** · **분해 칸 = 격자 상수 `DIM_TRACK_MIN − DIM_CELL_INSET` = 318px**(1369 · 1548 접힘 · 1719 등에서 실제로 그 폭).
  **출처별 극단값**(모든 수 다섯 자리 · 게스트 글자는 공백 · 구분 글자 없는 긴 글 · 'W' · 한글 40자 판 · 120자 커널 / vCenter API 판 · 분류 판은 현실의 가장 긴 모양 · FQDN)에
  **브라우저 최소 글자 13px** 를 겹친 최소 내용 폭 vCenter 941 · 분류 927 · 보고 그대로 934 · 미분류 695 · 어플라이언스 622 · 분해 295(여유 10 · 24 · 17 · 256 · 329 · 23px).
  글자 13px 없이 917 · 906 · 914 · 681 · 622 · 290 · 데모 값 여유 102 · 71 · 73 · 315 · 352 · 48px. 400 · 360 은 표 안 스크롤만(페이지 넘침 0).
  측정은 **`scripts/ui-fit/realOsTables.cjs`**(막대 보임 · 데모 / 현실 모양(FQDN 이름 · 못 읽음 · 부분 읽기 · 실제 커널) / 극단값 / 극단값 + 최소 글자 13px · 9개 폭 × 사이드바 두 상태(접혔는지 확인) · 빌드가 소스보다 오래면 멈춤 ·
  **낱말 가운데 줄바꿈**(글 조각의 낱말이 두 줄에 걸침 — 구분 글자 뒤 · 여는 괄호 앞은 허용) — 1280 이상 표 넘침 · 페이지 넘침 · 데모 · 현실 모양 값의 낱말 갈림이면 종료 코드 1).
  **설명 줄 갈림**(수 칸 둘째 줄이 두 줄 이상 — 높이로 셈)도 데모 · 현실 모양 값이면 실패다(v3.66.1 — 그 전에는 세기만 했다). 카드의 표가 10장 미만이거나 핵심 표(머리글 vCenter · 종류 · 보고된 이름 · 제품)가 없거나,
  real · extreme 인데 응답을 한 번도 바꿔 끼우지 못했거나, `UI_FIT_EXPECT_FONTS`(CI: Inter · WenQuanYi Zen Hei)가 실제 그려진 글꼴(Chromium `CSS.getPlatformFontsForNode`)에 없거나,
  `UI_FIT_MODES` 가 비었거나 모르는 모드면 멈춘다(반증 8회차 (C)). CI 작업 `ui-fit` 은 apt 를 세 번까지 다시 하고, 실패하면 화면 · 서버 로그를 산출물(ui-fit-failure · 7일)로 올린다.
  실제 Windows 글꼴 · 막대 두께는 재지 않는다. 칸을 더하거나 최소 폭을 키우면 이것으로 다시 잰다.
  시험 `web/src/views/tools/realOsTableFit.test.jsx` — 카드 본문 전체를 데이터로 그려 래퍼 · 그려진 최소 폭 · 스타일 키 · 값(글자 크기 · 여백) · 클래스 허용 목록 · 머리글 길이 · 모든 행의 최소 폭 합 상한 ·
  행 단위 값 · 수 칸 정렬 열쇠가 보이는 수와 같은지(빈 칸은 빈 열쇠) · 판 열쇠 · 표 밖 KPI · 격자 상수 · 이상한 모양의 응답을 본다(변이 108종 — 예산 안 +20px 1종 외 모두 잡힘).
  ⚠ 반증 기록: 1차(85e43af5)는 Playwright 기본값(`--hide-scrollbars`)으로 재서 '1280 맞음' 이라 했다가 Windows 막대 15px · 네 자리 수로 다시 넘쳤다(→ 막대를 보이게 잰다) ·
  2차(7025cb55 · deb6a8cf)는 표를 컴포넌트로 떼면서 서버 시험(realOs354 · audit2575)을 다시 돌리지 않아 3건을 깨뜨렸고 판이 anywhere 로 숫자 가운데서 갈렸다 ·
  3차(45d853a4 · e07967a4)는 판을 break-word 로 바꾸며 점 없는 긴 판이 표를 다시 넓혔고, 분해 칸 자리를 실측 상수(342)로 박아 실제 최소(318)를 놓쳤으며, 시험이 상수 · 표 하나 · 첫 행 · 'nowrap' 글자만 봐 변이 31종을 놓쳤다
  → 수가 든 글의 줄바꿈 자리를 한 곳(`breakChunks`)에서 정하고, 자리는 레이아웃 상수에서 계산하고, 시험은 본문 전체를 허용 목록으로 보는 구조로 다시 짰다 ·
  4차(ecc65a2e)는 8자 상한이 커널 낱말('lowlaten' ⏎ 'cy')을 자르고 넓은 글자 마디가 칸을 넓혔으며 정렬 열쇠 · 표 밖 값 · 글자 크기 변이를 시험이 놓쳤다 → 폭 단위 상한 · 고정폭 12 · 시험 보강 ·
  5차(4cfd30af)는 현실 데이터에서 FQDN 이름 · '못 읽음 N' 이 낱말 가운데 · 값과 설명 사이에서 갈렸다(넘침은 0) → NameText · 두 줄 수 칸 · 측정 스크립트에 낱말 갈림 검사 · 시험에 표별 머리글 목록 · 빈 칸 열쇠 ·
  6차(ac23f7eb)는 현실 데이터 결함 0 — 1280 · 1366 에서 '못 읽음' ⏎ 'N' 셋째 줄만 남아 Tools 칸 최소 폭 80 · 시험에 '못 읽음' · '버전 모름' 빈 열쇠 필수 · 분해 값 NameText · 스크립트에 현실 모양 데이터셋 ·
  7차(a1402565)는 현실 데이터 결함 0 — 80 으로는 두 자리부터 여전히 갈려(1.3px 모자람 실측) 92 로 · 스크립트에 설명 줄 갈림 검사(반증 에이전트의 줄 수 측정과 같은 방식).
  8차(69c649a0 · v3.66.1)는 현실 데이터 결함 0 · 판정 통합(toolsParts · managedParts)은 옛 판과 9,702조합 대조 차이 0 — 남긴 것: 네 자리 이상 '못 읽음' 수(1,234)는 1280 펼침에서 설명이 두 줄(넘침 0) ·
  DejaVu 글꼴 + 극단값 + 13px 는 1280 에서 vCenter 표 +2px(현실 데이터는 맞음) · 1280 펼침에서 FQDN 이름이 세 줄(구분 글자 뒤에서만) · 측정 스크립트 빈틈 5가지는 위 실패 조건으로 막았다.
- **2회차 점검 반영**: 같은 보고 · 설정값 · 판정 입력은 한 번만 판정한다(집계 시간이 변경 전의 4.5배가 됐다 — C2-1 · ASCII 소문자 빠른 길) · 함대 최신 마이너는 정식판 일반 VM 2대 이상 · 표보다 1 이하로 앞선 값 ·
  활성 지원(새 마이너 출시)이 끝난 주 버전은 받지 않음(activeEnd) · 행 대표 판정은 가장 많은 에디션 갈래 · 일반 VM 이 모두 연장 커널이면 연장 커널 · 시험판 VM 은 판정 보류 ·
  시각 미상 보고는 '7일 넘음' 과 따로(ageUnknown) · 버전 상한 동률은 오래된 버전을 남긴다 · 에디션 낱말은 아는 것만 짧은 기한(모르면 보류) · SAC 전용 빌드는 이름 연도보다 빌드.
- **3회차 반증 반영**: 행 대표 판정은 시험판 표식을 끈다(첫 VM 이 베타면 행의 기한이 사라졌다 — R1) · **LTSC 와 같은 빌드의 Windows 10/11**(1809 · 21H2 · 24H2 …)은
  open-vm-tools 이름 표에 'LTSC' 글자가 없어 이름만으로 가를 수 없다 — Enterprise · IoT · 에디션 모름이면 일반 채널과 LTSC 판정이 갈릴 때 보류(ltscCandidate — R2) ·
  closed(활성 지원 끝 → 표의 최신 마이너가 마지막)는 **표를 만든 날** 기준(LIFECYCLE_AS_OF — 날짜만 지나 판정이 바뀌지 않게 · R3) · 판정 기억 열쇠는 JSON 배열(R4).
  4회차: LTSC 후보는 에디션이 Enterprise · IoT · 모름일 때만(LTSC 에 Education · Pro 판이 없다 — 에이전트 지식 · 원문 미확인) · 보류 설명에 LTSC 쪽 유료 연장 · IoT 끝까지 ·
  대표가 보류가 아닌 행에 보류된 VM 이 있으면 그 수를 설명에 덧붙인다.
  5회차(회귀 — 열쇠와 판정 입력이 어긋남): **판정 기억 열쇠는 `osLifecycle.js lifeInputKey` 하나**(판정이 읽는 `id.<칸>` 전부 — 시험 I8 이 소스의 읽기와 대조) ·
  기억 있는 집계 = VM 마다 직접 판정(시험 I8 이 순서를 20번 섞어 비교). 집계 쪽에서 열쇠를 따로 만들지 말 것. 보고 판정 기억도 같다 — `osIdentity.js identityInputKey`(시험 I9).
  시험판 VM 은 '기준 없음' 이 아니라 상태 `prerelease`('시험판' — 판정 보류 카드에 함께)로 센다(시험 축 2회차 O-2).
  6 · 7회차 → **구조 재설계: '행 대표 판정' 을 없앴다.** 상태가 섞인 행을 대표 하나로 설명하면 대표를 고르는 방식(가상 에디션 · 다수 묶음)마다 설명이 배지와 어긋나는
  새 경우가 나왔다(B2-N1 · N2 · D2-N3 · R1 · Q2 · T1 · U1 · U2 — 모두 같은 뿌리). 행은 ① 기준 표 사실(`lifecycleFacts` — 표준 끝 · 연장 단계 · 에디션별 끝 · 등급 · 최신 마이너,
  같은 종류 · 버전이면 VM 과 무관) ② VM 마다 판정한 설명을 (상태, 설명)별 대수로(`notes` — 일반 VM 만 · 상한 6) 싣는다. 시험 I8 이 '설명의 대수 ≤ 그 상태의 VM 수' 를 순서를 섞어 본다.
- 남긴 것(다음 단계): Summary OS 합계 · Guest OS 목록 화면을 판정 코어 기준으로(시안 ①②④ · 4단계) · VM 성격 수동 지정 · SQLite 최신 표(3단계) · 게스트 조회 보완(5단계) ·
  **옛 분류기 두 벌(`routes/api/shared.js osFamily` — 설정값 기준 Summary · `inventory/osDetect.js classifyOs` — 게스트 조회)을 판정 코어로 합치기**(설계 §4 — 4 · 5단계에서 그 화면 · 수집을 바꿀 때. 지금은 세 벌이다 — 5축 점검 E-5).
  회귀 `server/test/realOs362.test.js`.

### (v3.69.0 추가) 실제 설치 OS 3단계 — 저장(os-inventory.db) · 기록기 · 게스트 조회 결과 이전(설계 `docs/design/real-os/README.md` §4 '저장' · §7 3단계)

- **파일 하나 · 표 넷**(`inventory/osDb.js`): `vm_os_latest`(Tools 보고 VM 별 최신 1행 — 키 (vCenter, VM 열쇠)) · `vm_os_change`(OS 가 바뀐 때만) · `vm_os_guest`(게스트 조회 결과) · `os_meta`.
  VM 열쇠는 `osKeyOf` 하나 — instanceUuid, 없으면 `vm:<vmId>`(uuid 칸이 'vm:' 로 시작하면 uuid 로 보지 않는다 — 다른 VM 의 열쇠를 흉내 내지 못하게).
  ⚠ **판정(종류 · 버전 · 지원 상태)은 저장하지 않는다** — 원문 칸만 두고 읽을 때 판정 코어(`osIdentity.js`)가 한다(시험 S19 가 최신 표 DDL 에 판정 칸이 생기면 막는다).
  DB 를 동기(`DatabaseSync` · `createRequire('node:sqlite')`)로 여는 이유: 게스트 조회 저장소 API 와 종료 직전 저장(`registerExitFlush`)이 동기다. 잠금이면 래치하지 않고 30초 뒤 다시(createLockRetry · busy_timeout 3초 — 다른 동기 SQLite 모듈과 같은 성질).
- **기록기**(`inventory/osRecorder.js` · 60초 틱 · 재진입 가드 · 중앙 전용 — 엣지가 올린 `vm.gos` 도 중앙 스냅샷에서 기록 · vCenter 가 0 이어도 돌아 상태를 남긴다): 수집 결과만 읽는다(vCenter 왕복 0).
  - **관측 시각(`vm.gos.at`)이 앞으로 간 VM 만** 쓴다(DB upsert 도 `WHERE excluded.observed_at > vm_os_latest.observed_at`). 원문이 같으면 `REWRITE_MIN_MS`(3시간) 안의 새 관측은 쓰지 않는다
    (엣지 시계가 앞서 push 마다 관측 시각이 바뀌어도 VM 당 하루 8번 — 30분이면 7천 VM 에 하루 33만 행이었다 · 그만큼 '마지막 확인 시각' 이 최대 3시간 늦다).
  - 보고를 읽은 것(parse 'ok' · 'partial' + 읽은 칸 객체)만. 보고 없음 · 읽기 거부 · 형식 못 읽음 · 옛 엣지 원문은 **기록을 건드리지 않는다**(마지막 값 유지).
  - **OS 변경 = 확실히 판정된 새 관측이 기준점과 다르다**(반증 2회차 재설계). 최신 행에 **기준점**(`conf_detail` — 마지막으로 확실히 판정된 보고의 **원문 칸**, 판정 결과가 아니다)을 둔다.
    확실한 판정(`confidentId`)이 아닌 것: 이름 없는 보고 · 제품 이름 없는 Windows(서버 · 클라이언트를 못 가른다) · 버전 모름 · 마이너 단위 종류(Rocky · RHEL · Alma · Oracle · Ubuntu)인데 마이너 없음 ·
    판정 코어가 모르는 종류인데 주 버전 모름. 이런 관측은 행(원문)은 갱신하되 **기준점 · 처음 본 시각을 바꾸지 않는다** — 다음 확실한 관측이 기준점과 비교되므로 끼어든 관측이 변경을 지우지 못한다.
    다름(`differentOs`): 종류 · 버전 행 · (모르는 종류는 보고된 이름 · 주 · 부) · 에디션(둘 다 알 때만). 처음으로 확실히 판정된 관측은 변경이 아니고 그때가 '처음 본 시각' 이다.
    이력의 `prev_at` 은 바뀌기 전 OS 를 마지막으로 **확실히** 본 시각(기준점 `conf_at`) — 그 사이의 확실하지 않은 관측 시각이 아니다(반증 3회차 Q4a).
    ✅ (v3.71.0 반영 — `osActual.pickVmOs` liveUnsure · newerUnsure 표지 · 4단계 절) **4단계 화면이 정할 것**(반증 3회차 C2): 원문 행이 확실하지 않으면 원문 판정 · `since_at` · 이력이 서로 다른 OS 를 말할 수 있다 — 화면은 기준점(`conf_detail`)을 판정해 보이고
    원문이 확실하지 않으면 '보고 형식 불완전 — 마지막 확실한 판정' 표시를 붙인다(4단계 계획 메모). 실측 40개 모양은 모두 확실한 판정이었다(반증 3회차 — 엇갈림은 실측 밖 모양에서만).
    ⚠ 1회차 수정('판단할 수 없으면 같다' 를 앞뒤 관측끼리 비교)은 일부만 읽은 보고 · 이름 없는 보고가 **한 번만 끼어도** 9.4 → 9.5 · 2019 → 2022 를 영구히 놓쳤다(반증 2회차 N1 · N1f · N1g) — 앞뒤 관측끼리 비교하지 말 것.
    ⚠ 포인트 · 빌드를 판정에 넣지 말 것 — Windows 보고 이름에 누적 업데이트 번호가 있어('Build 17763.1879' — 실측) 매달 'OS 변경' 이 쌓인다(시험 S2 · S5). Ubuntu 22.04.4 → 22.04.5 도 같은 버전 행.
    한계: 실측 Windows 서버 보고 이름에는 에디션이 없어 서버 에디션 변경(Standard → Datacenter)은 보고에 에디션이 있을 때만 잡힌다.
  - ⚠ **메모리 사본(mem · byVm)은 COMMIT 뒤에만 바꾼다** — 트랜잭션이 실패하면(디스크 가득 · 잠금) 사본을 버리고 다음 틱이 DB 에서 다시 채운다(반증 1회차 A-1 · 5축 F2:
    안에서 바꾸면 되돌림 뒤 메모리만 앞서 그 VM 을 다음 관측까지 건너뛰고 변경 이력이 영구히 사라졌다 — 디스크 가득 30틱에 3,000대 중 1,892대). 적재도 지역 변수에 채운 뒤 대입(F8).
  - 열쇠 이어받기: 'vm:<vmId>' 로 기록된 VM 이 uuid 를 얻으면 **관측을 기다리지 않고** 행과 변경 이력을 새 열쇠로 옮긴다(반증 C3a — 기다리면 그 사이 정리가 지웠다 · 5축 F7).
    옛 열쇠가 다른 uuid 면 이어받지 않는다(moref 재사용 — 다른 VM · 5축 F3). moref 가 바뀐 같은 VM(같은 uuid)은 vm_id 를 바로 고친다.
    반대로 uuid 를 **잠시** 못 읽는 VM('vm:' 열쇠 — 접근 불가 · 보고는 캐시에서 붙음)은 그 vmId 의 uuid 행에 쓴다(반증 2회차 N2 — 두 번째 행이 생겨 4단계 합계가 이중으로 셀 뻔했다).
    **같은 VM 이라는 근거가 있을 때만**(`sameVmEvidence`): 보고 시각이 이미 기록한 관측보다 늦지 않거나(접근 불가 VM 의 보고는 vmcfg 캐시에서 그대로 붙는다 — 이름이 .vmx 경로 등으로
    바뀌어도 · 반증 4회차 이름 전제) 이름이 같다. moref 를 재사용한 새 VM(새 보고 · 다른 이름)이 지워진 VM 의 행을 덮지 않게(반증 3회차 A1 — 거짓 'Rocky → Windows' 변경이 생겼다).
    ⚠ 보고 시각 근거는 vmcfg 가 그 VM 의 OS 를 다시 묻기 전(기본 6시간)이고 그 관측을 썼을 때만 성립한다 — 그 밖은 이름에 기댄다(반증 5회차 C1). 그래서 **쓰기(alias)만** 근거를 보고,
    **정리는 근거 없이 지우지 않는다** — 그 vmId 의 VM 이 uuid 를 지금 못 읽으면 행을 남기고, 그 VM 이 다른 uuid 를 말하게 되면 지운다(반증 5회차 E1: 접근 불가가 길고 이름이 바뀌면 행이 지워져
    처음 본 시각이 다시 시작됐다). 남는 틈: moref 재사용 + **같은 이름** + uuid 못 읽음 + 새 보고가 겹치면 덮는다(드묾).
  - ⚠ **수집기 캐시(vmcfg)는 moref 로만 키를 잡는다** — 같은 주소로 vCenter 를 재구축하면 옛 VM 의 구성 · 장치 · Tools 보고가 새 VM 에 붙어(최대 갱신 주기 동안) 기록기가 거짓 'OS 변경' 을 대량으로
    굳혔다(반증 5회차 E4 — 200대 중 160행). 이제 수집기가 VM 에 캐시를 붙일 때 `vmcfg/cache.js checkRefUuid` 로 항목에 적힌 instanceUuid 와 비교해 다르면 그 moref 의 항목을 버린다(다음 주기에 다시 읽는다 · uuid 를 못 읽으면 판단하지 않는다).
    그 uuid 를 지금 다른 VM 이 말하면 쓰지 않는다. 같은 vmId 의 행이 둘이면 재시작 때 관측이 더 새로운 쪽을 가리킨다.
  - 같은 vCenter 에 같은 열쇠가 두 VM 이면 둘 다 쓰지 않는다(`dupKeys`).
  - 쓰기는 500행마다 트랜잭션 하나 + 시간 기준 양보. 6천 VM 첫 기록 61~75ms · 다음 틱 6ms · 이벤트 루프 최대 정지 29~34ms(이 컨테이너 실측 — 시험 S18 은 몇 배 여유로 묶는다).
  - 긴급중단(`samplingUnreadReasons` 의 'stopped' — 샘플러 한 벌)이면 보류하고 상태에 `emergencyStop`.
  - **정리**: 틱 10번마다(기동 첫 틱 제외). 범위는 `osStore.pruneScopeOf` 한 벌(등록에서 지운 vCenter · 온전히 읽은 vCenter, 등록부를 못 읽으면 vCenter 단위 정리 없음 · 첫 병합 전이면 VM 단위 정리 없음).
    ⚠ **'있음' 은 열쇠 또는 vmId** — 행의 vmId 가 스냅샷에 있고 그 VM 의 uuid 를 지금 못 읽으면('vm:' 열쇠) 지우지 않는다. REST 로 받은 vCenter(`collectSource`/`collectMethod` 'rest' —
    VM 에 uuid · 보고가 없다)는 온전히 읽은 것으로 보지 않는다(반증 A-2 · 5축 F1: 열쇠만 보면 REST 폴백 vCenter 의 행이 전부 지워졌다). vmId 가 같아도 다른 uuid 면 옛 행은 지운다.
    등록부 id 읽기 `registryVcIds` 도 osScanner 에서 osStore 로 옮겨 한 벌. 변경 이력은 3년 · 하루 한 번 청크 삭제.
  - **읽기도 쓰기와 같은 행 규칙**(`osRowKeyOf` — `osLatestOf` · `osChangesOf` 가 쓴다 · 반증 6회차 C1): uuid 를 지금 못 읽는 VM 은 그 vmId 의 uuid 행(근거가 있을 때). ⚠ 4단계 화면은 `vm_os_latest` 를
    그대로 세지 말고 **스냅샷 VM 마다 이 열쇠로 행을 붙여** 센다 — 표에는 지워진 VM 의 남은 행(uuid 를 못 읽는 새 VM 이 그 moref 를 받은 동안) · 잠시 생긴 'vm:' 두 번째 행이 있을 수 있다.
  - 상태 `osRecorderStatus` 는 `health/services.js CENTRAL_ONLY_SPEC`('collect.osRecord') · 엣지 스윕 제외 목록(`edgeSweep2574` — 중앙 전용)에 있다.
- **게스트 조회 저장소**(`inventory/osStore.js`): API · 레코드 모양 그대로, 원본만 `vm_os_guest` 로 — 바뀐 행만 2초 묶음 트랜잭션.
  - **`os-inventory.json` 은 DB 의 내보내기본으로 계속 쓴다**(바뀐 뒤 30초 · 종료 직전 · DB 에 아직 안 쓴 것이 있으면 기다린다) — 포탈 백업(CONFIG_DIR JSON)에 최신 결과가 실리고,
    이전 판으로 되돌려도 그 판이 최신 값을 읽는다(5축 F6 · 반증 A-3: 들여온 시점에 멈춘 JSON 을 되돌린 판이 읽고 쓰면 다시 올렸을 때 옛 OS 로 돌아갔다).
  - **들여오기**: JSON 이 우리가 마지막으로 내보내거나 들여온 뒤 바뀌었을 때만(v3.76.1 부터 내용 해시 `os_meta.json_hash` — 아래 · 그 전 판은 수정 시각 `json_mtime`) · 그 시각(`json_imported_at`) **이후에 바뀐 레코드만**(DB 에서 지운 행이 되살아나지 않게) ·
    칸 묶음별 병합(v3.76.1 R5 부터 `mergeStored` — 묶음마다 쓰기 순서 표지가 나중인 쪽 · 그 전 판은 `mergeGuest` 의 관측 시각(OS 칸 okAt · 시도 칸 at) · 불일치는 다시 판정 · 아래). 첫 들여오기(기록 없음)는 전부.
    읽기 오류는 '들여옴' 으로 적지 않고(107회차 '읽기 오류 ≠ 손상') **그 원본을 읽기 전에는 어떤 쓰기도 덮지 않는다** — 내보내기(다시 들여와 본다 · 5축 2회차 N4 — 3.66 이 남긴 결과가 사라졌다) ·
    DB 실패 폴백 · JSON 모드 저장(반증 4회차 S2 · S5 — `writeJson` 이 막는다 · JSON 모드는 읽기 때 다시 읽어 칸 묶음별로 합친다). 같은 경고는 한 번만.
    깨진 파일은 보존본(`.corrupt.<시각>`)으로 옮긴다(5축 F5). 우리가 쓰지 않은 JSON(다른 판 · 백업 복원 · 손상)을 처리했으면 DB 로 돈 뒤 다시 내보낸다(N5). 내보내기는 쌓인 저장을 먼저 쓴다(N8 — 조회가 이어지면 계속 미뤄졌다). 백업에서 옛 JSON 을 복원하면 그 레코드는 '이후에 바뀐 것' 이 아니라 들여오지 않는다(DB 를 잃은 새 설치는 전부 들여온다).
  - ⚠ (v3.76.1) **'이후에 바뀐' 은 시각만으로 가르지 않는다 — 쓰기 순서 표지 `{ wt, sq }`**(쓴 시각 · 프로세스 수명 동안 늘기만 하는 순번 — `osStore.stampNow`).
    시각만 엄격 비교(`rec.at > json_imported_at`)하던 때는 내보내기와 JSON 모드 쓰기가 **같은 밀리초**에 떨어지면 그 레코드를 '이미 DB 에 있음' 으로 건너뛰어 잃었다
    (main CI 의 S27 이 가끔 실패한 원인 — 시계를 고정하면 20/20 재현 · `realOsStamp3761` ①②). 이제 레코드마다 표지를 DB 칸(`vm_os_guest.wt · sq`)과 JSON 칸(`wt` · `sq`)에 두고,
    내보내기 표지(`os_meta.json_imported_at` · `json_export_sq` — `markExported`)보다 **사전순으로 나중인 것**만 들여온다. 엣지 받기의 병합(`mergeGuest`)도 시각이 같을 때만 나중에 쓴 쪽을 고른다
    (OS 칸은 okAt 이 둘 다 있을 때만 — 옛 레코드의 OS 를 지우지 않게 · 저장소끼리의 병합은 R5 부터 표지만 — 아래 `mergeStored`). 표지는 API · 엣지 push 레코드 모양에 싣지 않는다(별도 Map — 시험 ⑥).
    표지가 없는 옛 레코드(옛 판 JSON · 옛 DB 행)는 `(at, 0)` — 예전 규칙과 같다(④ · ⑤). 엣지 레코드(`ingestEdgeGuest`)는 **중앙이 쓴 시각**을 표지로 — 엣지 시도 시각(at)이 내보내기보다 앞서
    JSON 모드에서 받은 엣지 결과가 DB 로 돌아가지 못하던 기존 결함도 함께 닫혔다(③ · ⑧).
    ⚠ 순수 세대 번호(순번만)로 가르지 말 것 — 다른 서버의 백업 · 옛 판 JSON 은 다른 계보의 번호라 레코드마다 계보 표지 없이는 비교할 수 없다. 시각이 먼저, 순번은 같은 밀리초 안에서만.
    `_resetOsStore` 는 순번(`sqNext`)과 바닥(`floorWt`)을 함께 0 으로 되돌린다 — 재시작 흉내(새 프로세스의 순번은 1 부터다). 그래도 판정이 성립하는 것은 바닥 덕이다 — 새 프로세스는
    적재한 표지 · 행 · 레코드 +1ms(JSON 모드는 파일 수정 시각 +1초도)부터 쓰므로 앞 프로세스의 어느 표지와도 같은 ms 가 되지 않는다. 그래서 재시작을 끼운 시험에서는 순번이 아니라 쓴 시각이 가른다 —
    순번이 가르는 것은 한 프로세스 안의 같은 ms 다(시험 ②). **정정**: 앞 기록은 '`sqNext` 는 되돌리지 않는다' 고 적었다 — 4회차 수정에서 되돌리자 ⑩(읽지 못한 원본으로 JSON 모드를 시작해
    그 사이 쓴 실패 기록이, 다시 읽힌 원본의 같은 ms · 더 큰 순번 레코드에 묻힘)이 실패했다. 운영으로는 '시계가 뒤로 간 채 읽지 못한 원본으로 시작' 에 해당한다 — 읽지 못한 · 깨진 · 파일이 아닌 원본도
    수정 시각으로 바닥을 올려(`raiseFloorFromMtime`) 닫았다.
    같은 밀리초에 기대는 시험을 찾는 법: `Date.now` 를 50ms 단위로 내리는 preload(`--import coarse.mjs`)로 관련 시험을 돌린다(2026-12-03 실측 — 14개 파일 통과).
    ⚠ 그 preload 는 **파일 시스템 시계**를 건드리지 않는다 — 파일 단위 관문(수정 시각)도 같은 순간 문제를 가졌다(아래 반증 F1 · G1 — 그래서 관문을 파일 **내용**(sha256)으로 바꿨다).
  - (v3.76.1 반증 1 · 2회차 — 1회차 수정(파일 동일성 관문 · 폴백 뒤 곧바로 내보내기 · 디스크 가득 재시도)이 2회차에서 새 결함을 만들어 **구조를 다시 설계**):
    - **들여오기 관문은 파일 내용(sha256 · `os_meta.json_hash`)이다**(반증 F1 · G1 · 3회차 H1 · H5). '파일이 바뀌었나' 는 수정 시각으로도(거친 파일 시스템 시계 — 커널 6.13 전 틱 4ms 등 ·
      벽시계가 뒤로 감에서 같은 눈금 · 4ms 흉내로 S27 흐름 300회 중 20회 · main 27회), inode · 크기로도(ext4 는 원자 쓰기 두 번이면 inode 를 되돌려 쓴다 — 실측 795225↔795226 · 40회 중 38~39회)
      가를 수 없었다. 내용이 마지막으로 내보내거나 들여온 그대로면 **파싱도 쓰기도 하지 않는다**(그때 적은 표지가 그 레코드를 모두 덮는다 — 표지는 늘기만 한다). 다르면 **레코드마다**
      내보내기 표지 · 삭제 표지로 가르고(표지 비교는 원본 JSON 값에서 먼저 — 걸러질 레코드를 판정 코어에 넣지 않게), **들여온 것이 있을 때만** 행 · 내용 · 표지를 한 트랜잭션으로 쓴다.
      없으면 다시 내보내기만 예약한다(그 내보내기가 내용 · 표지를 적는다).
      ⚠ 2회차 재설계(관문 없음)는 들여올 것이 없어도 기동마다 표지를 다시 써, 쓰기만 실패하는 거의 가득 찬 디스크(tmpfs 36 · 32KB)에서 **DB 를 열고도 JSON 모드로 떨어졌다**(H1 — main 대비 퇴행 · 시험 ⑰).
      그리고 기동 첫 읽기가 3만 VM(12.5MB)에서 약 +120ms 느려졌다(H5 — 반증 실측 main 338 · 1회차 357 · 관문 없음 479ms 중앙값). **정정**: 2회차 기록은 '관문이 있던 판과 같은 수준(약 500ms 둘 다)' 이라 적었는데
      반증 실측이 이를 뒤집었다(측정 조건이 달랐다 — 근거 없는 동등 주장이었다). 내용 해시는 12.9MB 에서 약 10ms(같은 기계 — 읽기 2.5ms · sha256 9.6ms · 파싱만 31ms 실측). 관문을 넣은 판의 기동 첫 읽기(3만 VM · 우리가 쓴 파일 그대로 · 같은 기계에서 main 과 번갈아 2회 · 7회 중앙값): 새 판 309 · 310ms, main 291 · 309ms(12.5 · 11.7MB) — 잡음 범위 안.
    - **내보내기 표지는 DB 저장이 성공할 때도 정한다**(`setMark` · `flushNow` — 반증 3회차 H2 · R5 까지 이름 `absorbMark`). 폴백이 JSON 에 쓴 레코드는 그 순간 모두 DB 에 있다(메모리의 모든 레코드를 썼다) —
      그 뒤 정리하고 비정상 종료해도 다음 기동이 되살리지 않는다. 값은 지금 시각이 아니라 **DB 가 흡수한 디스크 파일의 가장 큰 레코드 표지**(`fileMax` — 마지막으로 쓴 · 다 들여온 그 파일 ·
      손상으로 치운 파일은 없음)이고, R6 부터 **그 값으로 정한다**(늘기만 하게 두지 않는다 — 아래 반증 5회차 L1). **정정**(R5): 3회차 수정은 지금 표지(`stampNow`)까지 올렸다 — DB 를 못 연 다음 프로세스는 그 파일의 레코드 +1 로만 바닥을 알아, 시계가 뒤로 간 뒤 JSON 모드로 쓴 것을
      그 다음 기동이 '이미 있음' 으로 걸렀다(반증 4회차 · 시험 ㉘ 의 VM Y — main 은 내보낸 시각까지라 들여왔다). 표지는 `os_meta` 라 **표지 칸 없이 연 옛 파일**(`stamped` false)에서도 된다(2회차의 삭제 표지는 그 표를 못 만들어 되살렸다 · 시험 ⑱).
      ⚠ 1회차의 '돌아오면 곧바로 내보내기' 는 그 내보내기가 실패하면(JSON 만 디스크 가득 · 다른 볼륨) 막지 못했고, 실패가 이어지면 2초 묶음마다 전체를 직렬화해 다시 썼으며(3만 VM 60초에 2.9초),
      30초 타이머와 겹치면 파일을 두 번 썼다 — 파일 쓰기의 성패에 기대지 말 것(시험 ⑭).
    - **삭제 표지(`vm_os_guest_gone`)는 읽지 못한 파일이 있는 동안만 남긴다**(`delGuest` — `importPending`) — **정정(R7)**: 이제 **늘** 남긴다(아래 반증 6회차 N2 — 미룬 동안 지운 것은 `pd`). 그 동안은 표지를 올릴 수 없다(그 파일에 아직 DB 에 없는 레코드가 있다 —
      올리면 잃는다) — 그 사이 지운 VM 이 다시 읽힌 파일에서 되살아나지 않게 '언제 지웠나' 를 남기고, 그 파일을 다 들여오면 비운다(R6 `clearPendingRows` — 들여옴 · 같은 내용 · 파일 없음 · 손상 · R5 는 JSON 을 다시 내보낼 때, 그 전에는 표지 이하를 지웠다 ·
      평소에는 비어 있다 · 시험 ⑳ · main 은 이 경우 곧바로 되살렸다).
      (R5 — R6 에서 아래 반증 5회차 L5 의 '미룬 표시' 로 바꿨다) **이 프로세스가 남긴 삭제 표지는 표지 비교 없이 이긴다**(`ownGone` — 미룬 동안 그 파일은 아무도 쓰지 않았다: `writeJson` 이 막고 기록자는 하나). 반증 5회차(직접 점검 · 시험 ㉜)에서 R5 가
      시계가 뒤로 간 뒤 복사 · 복원한 파일(수정 시각이 레코드보다 앞섬 — 바닥이 그 파일 레코드 아래)을 읽지 못한 동안 지운 VM 을 다시 읽힌 그 파일에서 되살렸다(다음 정리까지 · 재현 후 수정).
      그 결정으로 거른 레코드가 있으면 들여오기가 내용 · 표지를 적는다(쓰기 실패 뒤 중단해도 다음 기동이 되살리지 않게 · ㉜ 넷째 경우). 다음 프로세스가 들여오면 표지로 가른다(그 프로세스의 바닥 —
      그 순간 수정 시각 — 이 지킨다 · ㉜ 둘째 경우). ⚠ 남긴 것: 수정 시각이 레코드보다 앞선 복원 파일을 읽지 못한 채 쓰고 · 지운 프로세스가 끝나고 **다음 프로세스가** 그 파일을
      들여오면, 그 쓰기 · 지우기가 파일의 앞선 기록에 진다(재현 — ㉜ 둘째 경우를 복원 파일로 바꾸면 실패 · main 도 시각으로 가려 같은 결과를 잃는다(코드 근거)). '이 프로세스' 표시가 메모리에만 있기 때문이다 —
      닫으려면 읽지 못한 동안의 쓰기 · 지우기를 DB 에 표시하고 그 파일을 다 들여올 때 비우는 설계가 필요하다 → **R6 에서 그 설계로 닫았다**(아래 L5 · 시험 ㉜ 의 새 경우 넷).
    - **표지는 늘기만 한다 — 관측 시각은 벽시계 그대로**(`stampNow` 의 바닥 `floorWt` — 반증 3회차 H3 · 4회차 K1 · K2 로 재설계 R5). 벽시계가 뒤로 가면(NTP 정정) 새로 쓴 레코드의 표지가
      내보내기 표지보다 작아 '이미 있음' 으로 걸러졌다(main 과 같음). 바닥은 적재한 내보내기 표지 · DB 행 · 파일 레코드 · 삭제 표지의 **+1ms**(새 프로세스의 순번은 이어지지 않는다),
      JSON 모드는 DB 표지를 읽을 수 없어 파일 레코드 +1ms · 파일 수정 시각 +1초다 — 읽지 못하거나 깨진 원본은 레코드를 모르므로 수정 시각 +1초만(시험 ⑩ ㉕). 바닥 근거의
      상한은 표지 범위(`STAMP_LIM` = 8.64e15 — 읽기 · 바닥 · 새 표지 모두 이하)뿐이다. **정정**(R6): R5 는 지금 + 하루까지만 받았다(`STAMP_AHEAD_MAX`) — 반증 5회차 L1 이 그 상한이 바닥을
      미래 레코드 **아래**에 멈춰 그 뒤 쓴 것을 다음 들여오기가 '이미 있음' 으로 거른다는 것을 재현했다(시계 +48시간 · +1년 · 다른 기계의 미래 레코드 — 시험 ㊳). 표지는 순서만이라 앞서 있어도 해가 없다(관측 시각은 벽시계 그대로).
      DB 의 내보내기 표지 · 삭제 표지는 **DB 를 열 때마다 파일 상태와 무관하게** 바닥에 넣는다(`raiseFloorFromMeta` — `loadFromDb` 첫 줄 · R5 전에는 들여오기 안에서, 파일이 있고 읽힐 때만 올렸다).
      내보내기 표지 위의 행을 정리로 다 지웠으면 행만으로는 표지에 못 미친다(시험 ㉙ — 같은 ms 순번 경계 포함). 옛 판 행(표지 칸 없음)은 시도 시각이 그 행의 바닥이다(`guestMaxWt` 의 `COALESCE(wt, at)` · 시험 ㊱).
      **정정**(R5): 3회차 수정은 시도 · 성공 · 오류 시각(at · okAt · errorAt)에도 이 바닥을 썼고 앞 기록은 그 영향을 '화면의 시각이 정정 폭만큼 앞서 보일 수 있다' 로 적었다 — 반증 4회차 K1 이
      그것을 뒤집었다: 미래 값 하나(다른 기계의 파일 · 미래 수정 시각 · 큰 at)가 그 뒤 **모든** 조회 시각을 미래로 밀었다(화면 · 재조회 선정 · 엣지 반영 · 이력 — 재시작해도 그대로 · 재현 수 시간 ~ 1년).
      이제 관측 시각은 `Date.now()` 그대로(범위 밖 값은 `tnum` 이 버린다)이고 순서는 표지만 가른다(시험 ㉖).
      **순서 표지는 칸 묶음마다 둘**: 시도 묶음(이름 · 위치 · 설정값 · 오류 · at · errorAt)은 레코드 표지(`wt · sq`), OS 묶음(os · osId · osVersion · family · kernel · okAt)은 OS 표지
      (DB `ok_wt · ok_sq` · JSON `owt · osq` · 메모리 `ostamps` — OS 를 마지막으로 정한 쓰기 · 실패가 남긴 OS 는 그 OS 를 정한 쓰기 그대로). 저장소끼리의 병합(들여오기 · DB 로 옮기기 · 다시 읽기)은
      `mergeStored` — 묶음마다 표지가 나중인 쪽(표지 없는 쪽이 진다 · 둘 다 없으면 앞쪽). 관측끼리 견주는 엣지 받기만 `mergeGuest`(관측 시각 · 같으면 표지). 옛 레코드는 시도 `(at, 0)` · OS `(okAt, 0)`.
      **이 프로세스가 쓴 것이 이긴다**(`ownAtt` · `ownOs` — CONFIG_DIR 의 기록자는 하나): DB 로 옮길 때(`switchToDb`)는 바닥을 DB 행의 가장 큰 표지(`raiseFloorFromRows` — 병합이 견주는 것은 행이다 ·
      내보내기 표지 · 삭제 표지는 이어지는 `loadFromDb`) 위로 올려 JSON 모드에서 바꾼 레코드의 표지를 다시 매긴 뒤 DB 행과 묶음별로 합쳐 바로 쓴다 · 미룬 들여오기(`importOsJson`)와 JSON 모드 다시 읽기(`retryJsonRead`)는
      파일 쪽이 나중으로 보이면 이 프로세스가 쓴 레코드의 표지를 그 파일 위로 다시 매긴다(다시 매긴 표지는 행에 남아 재시작 뒤에도 그 파일에 지지 않는다).
      **정정**: 앞 기록은 '같은 프로세스에서 옮기면 잃지 않는다' 고 적었다 — 반증 4회차 K2 가 그것을 뒤집었다(옛 표지로 합치면 시계가 10초만 뒤로 가도 같은 프로세스의 옮기기가 방금 쓴 결과를
      DB 의 앞선 행에 잃었다 · main 도 잃는다 — 시험 ㉗ 이 10초 · 60초 · 1시간을 고정).
    - (v3.76.1 반증 5회차 — **R6**: 5회차가 L1~L5 를 재현해 미룬 들여오기의 '이 프로세스' 표시를 메모리에서 DB 로 옮기는 구조로 다시 설계):
      - **L1 미래에 멈춘 표지**: 위 바닥 · 내보내기 표지 절의 정정 둘. 내보내기 표지가 늘기만 하면 맨 위 레코드를 지운 뒤 시계가 뒤로 갈 때, 그 파일만 아는 JSON 모드 프로세스의 바닥(파일 최대 +1)이
        DB 의 표지 아래라 그 프로세스가 쓴 것을 다음 기동이 걸렀다(시험 ㊴). 이제 표지 = '디스크 파일 중 DB 가 흡수한 가장 큰 표지' 라 JSON 모드의 바닥이 늘 그 위다.
      - **L2 커밋 뒤 상태**: 들여오기의 상태(미룸 · 미룬 표시 · `foreignSeen` · `fileMax`)는 트랜잭션이 **커밋된 뒤에만** 바꾼다 — 먼저 바꾸면 트랜잭션이 실패한 뒤 내보내기가 아직 들여오지 못한 원본을 덮었다(시험 ㊵ — 1 · 2 · 3번 실패 · 내보내기 실패).
      - **L3 옮긴 직후 들여오기**: DB 로 옮긴 뒤 들여오기는 이번에 옮긴 VM(`dirty ∪ removed`)을 건너뛴다(`skip` — 그 행이 그 파일의 레코드보다 나중이다 · 시험 ㊶ 이 행 조회 수를 고정).
        옮기기 한 번(VM 3만 · r23 · 2026-12-04 같은 기계 3회씩): main 894~950ms · R5 1317~1421ms · R6 953~1143ms — R5 보다 빠르지만 main 보다 약 5~20% 느리다(옮길 때 병합 · 다시 매기기).
      - **L5 미룬 동안 쓴 것을 DB 에**: 파일을 읽지 못한 동안(`importPending`) 이 프로세스가 쓴 VM 은 행 칸 `pa`(시도 묶음) · `po`(OS 묶음)에 표시하고, 그 미룸이 시작된 파일의 식별
        (`dev:ino:size:mtimeNs` · 모르면 '?' — **정정 R7**: `size:mtimeNs` · 아래 반증 6회차)을 `os_meta.pend_file` 에 처음 한 번 적는다(표시와 같은 트랜잭션 — `notePending`). 들여오기는 그 식별이 '?' 가 아니고 이 프로세스의 미룸이 시작된 그 파일이거나
        지금 파일과 같으면 **믿는다**(`trustPending`) — 믿으면 표시된 묶음은 파일 레코드를 이기고(표지를 다시 매김) 삭제 표지는 늘 거른다. 못 믿으면(다른 파일 · '?') R5 처럼 표지로 가른다.
        끝(들여옴 · 같은 내용 · 파일 없음 · 손상 · 들여올 것 없음)에 표시 · 삭제 표지 · 식별을 지운다(들여온 것이 있으면 같은 트랜잭션). R5 의 메모리 표시(`ownGone`)는 다음 프로세스에 이어지지 않아
        복원 파일을 다음 프로세스가 들여오면 미룬 동안의 쓰기 · 지우기가 졌다(재현 — 시험 ㉜ 새 경우 넷 · 미룬 채 다시 기동해도). 식별이 다른 파일을 믿지 않는 경우는 시험 ㊷(중간에 JSON 모드로 쓴 프로세스가 이긴다) · ㊹(못 믿을 때는 수정 시각 바닥).
      - **미룬 채 DB 로 옮기기**: JSON 모드에서 파일을 읽지 못한 채로도 DB 로 옮긴다(읽지 못한 파일은 덮지 않는다 · 그동안 쓴 것은 미룬 표시와 함께 DB 로). main · R5 는 그 파일이 읽힐 때까지
        옮기지 못해(쓰기가 막혀 던졌다) 그동안의 결과가 메모리에만 갇혔다(시험 ㊸).
      - **L4 두 프로세스**: 지원 밖(위 남긴 것).
      - 남긴 것(R6): ① 표지가 한도(`STAMP_LIM`)에 닿으면 쓴 시각이 모두 같아 순번만 가르고, 새 프로세스의 순번은 1 부터라 앞 프로세스의 같은 한도 표지보다 앞선다(그 한도는 서기 275760년 — 손상 · 조작한 파일 값으로만 닿는다).
        ② 미룬 표시를 못 믿는 경우(식별 '?' — 상태를 읽지 못함 · 미룬 동안 파일이 바뀜 · 복사 · 복원으로 수정 시각이 바뀜)는 R5 와 같다(표지로 가르고 수정 시각 바닥이 지킨다). 같은 크기 · 같은 수정 시각으로
        제자리에서 다시 쓴 다른 내용은 같은 식별이라 믿는다 — 두 번째 기록자(지원 밖)나 바깥 편집에서만 생긴다.
        ③ 내보내기 표지를 정하기(낮출 수 있음)로 바꿔, 옛 백업 파일을 복원해 들여온 뒤 그보다 새 파일을 다시 복원하면 그 사이 정리로 지운 VM 이 다음 정리까지 되살아날 수 있다(파일 두 번 교체 · 일시적).
    - (v3.76.1 반증 6회차 — **R7**: 6회차가 N1 · N2 · N3(a · c · d)을 재현했다. R6 의 '남긴 것' ① ③ 과 '미룬 표시' 의 경계가 실제로 결과를 잃는 경로였다):
      - **정정(R6 기록)**: ① '표지가 한도에 닿으면 … 손상 · 조작한 파일 값으로만 닿는다' 를 남긴 것으로 두었으나, 한 번 닿은 뒤 **새 프로세스의 쓰기가 모두 그 레코드에 졌다**(N1 — 재현 r25).
        ③ '내보내기 표지를 정하기로 바꿔 … 일시적' 은 파일을 두 번 바꾸지 않아도 생겼다 — 맨 위 표지의 VM 을 지우면 `setMark` 가 표지를 내리고, 그 전에 떠 둔 사본(cp · cp -p)을 되돌리면
        삭제 표지가 이미 비워져 지운 VM 이 되살아났다(N2 — 재현 r26). 미룬 표시는 '?' 로 시작한 미룸을 **같은 프로세스 안에서도** 믿지 못했고(N3-a · r27), 기동 들여오기의 트랜잭션이 실패하면
        JSON 모드로 떨어져 그 파일의 옛 값 · 지운 VM 을 보였고(N3-c · r30), 미룸을 끝낼 때 표시를 지우지 못해 남은 옛 식별이 그 뒤 다른 파일로 시작한 미룸의 쓰기까지 믿지 못하게 했다(N3-d · r32).
      - **N1 한도 뒤 순번**(**R8 보강**: 한도에서는 순번이 시계 — 아래 S4): 바닥의 근거가 한도(`STAMP_LIM`)를 넘으면 쓴 시각은 한도에 두고 **순번을 그 근거의 순번까지 따라 올린다**(`raiseFloor(w, sq)` — 근거: 적재한 내보내기 표지(`json_export_sq`) ·
        DB 행 · 삭제 표지의 한도 위 가장 큰 순번(`guestMaxSqAt` · `guestMaxOkSqAt` · `goneMaxSqAt`) · 파일 레코드). 순번이 2^52(`SQ_FOLLOW`)를 넘으면 따라가지 않는다(다음 순번이 안전한 정수를 넘지 않게 — 조작한 값만).
      - **N2 삭제 표지 상시**(**R8 보강**: 지우는 저장은 파일을 먼저 쓴다 — 아래 S3): 지우는 저장마다 삭제 표지를 남기고(`delGuest`), 미룬 동안 지운 것은 `pd` 칸에 적는다. 미룸을 끝낼 때는 `pd` 만 내린다(`gonePendClear` — 표지는 남아 그보다 앞서 쓰인 사본을 계속 거른다).
        평소 표지는 **400일**(`TOMB_KEEP_MS`) 보관하고 지우는 저장에서 그보다 오래된 것을 지운다(`goneExpire` — `pd` 는 지우지 않는다). `pd` 는 그 미룸을 믿으면 표지 비교 없이 이기고, 못 믿으면 표지로 가른다.
      - **N3-a · N3-d 미룸 계보**: 미룬 동안 쓰는 트랜잭션(`notePending`)이 DB 의 미룬 표시와 이 프로세스의 미룸을 잇는다 — 이미 이었으면(`pendMine`) 시작 때 '?' 였던 식별을 첫 상태 읽기 성공 때(`pendId`) 알게 된 식별로 고치고,
        DB 의 식별이 같은 파일이면 앞 프로세스의 표시(`prevAtt` · `prevOs` — DB 를 열 때 따로 읽는다)를 이어 믿고, 없거나 · 다른 파일 · '?' 면 앞 표시(`pa` · `po` · `pd`)를 내리고 제 식별을 새로 적는다.
        믿음(`trustPending`): 이 프로세스의 미룸이면 늘, 앞 프로세스의 것이면 그 식별이 '?' 가 아니고 이 미룸의 시작 파일이거나 지금 파일과 같을 때.
        **파일 식별 = `size:mtimeNs`**(장치 · inode 를 뺐다 — 다시 마운트(NFS · overlay · LVM 스냅숏)하면 바뀌어 같은 파일을 못 믿었다 · 시험 58).
      - **N3-c 기동 들여오기 실패 = 얹고 다시 쓴다**: 들여오기 트랜잭션이 실패하면(디스크 가득 · 잠금) 계산한 병합(`puts` — 실패 오류에 `osImport` 로 붙인다)을 **메모리에 얹고**(`loadFromDb` — 표지 · OS 표지 · 바닥 포함)
        저장이 다시 쓴다(`adoptRedo` → `dirty`). 그 저장이 성공하면 그 파일을 흡수했다고 적고(`markFile`) 미룬 표시를 지운다. 얹은 것뿐(그 뒤 바뀐 것 없음 — `redoOnly`)이면 저장 실패 폴백이 **파일을 다시 쓰지 않는다**
        (그 내용은 이미 그 파일에 있다 · 재시도마다 통째로 쓰지 않게). 폴백이 파일을 다시 쓰면 얹은 옛 파일의 해시 · 표지를 적지 않는다(`stale` — 표지는 새 파일의 것 · 시험 59). 얹을 때 이 프로세스가 미루고 있었으면
        미룸을 끝낸다(그 파일을 다 읽었다). 내보내기는 얹은 것이 DB 에 쓰이기 전에는 파일을 쓰지 않는다(그 전에 내보내 적으면 다음 기동이 그 파일을 흡수했다고 본다). 들여오기 트랜잭션이 아닌 실패(DB 읽기)는
        예전대로 기동 → JSON 모드 · 옮기기 → 간격을 두고 다시. **S28 정정**: '옮기기(들여오기)가 실패하면 JSON 으로 돈다' 를 고정하던 시험을 ① 기동(얹기 — 결과 3000 이 보이고, 저장이 실패해도 파일을 다시 쓰지 않고, 트리거를 지우면 3000 행) ·
        ② JSON 모드 옮기기(옮기기 트랜잭션 실패 → 간격 재시도)로 나눴다 — 간격 규칙은 ② 가 그대로 지킨다.
      - **저장 재시도 간격**: 저장(`flushNow`)이 잇달아 실패하면 DB 를 다시 시도하는 간격을 10 · 20 · 40 · 80초로 늘린다(`persistFails` · 전용 타이머 `rt` — 성공하면 0). 얹은 VM 3만을 디스크 가득 동안 10초마다 다시 쓰면
        한 번에 약 250ms(6천 약 55ms — 2026-12-04 이 컨테이너 · 변이 실행과 겹친 상한값) 이벤트 루프를 멈췄다. **간격 안에 새로 바뀐 것은 DB 를 건너뛰고 폴백 JSON 에 곧바로(묶음 2초) 쓴다**(**정정 R8**: 10초에 한 번까지 — 아래 반증 7회차 S1 · `fallbackJson` —
        반증 7회차 R36: 간격만 늘린 첫 판(f65a03f6)은 새 결과가 최대 80초 동안 메모리에만 있어 비정상 종료에 잃었다 · main 은 10초). 지난 폴백 뒤 바뀐 것이 없으면(`fbGen`) · 얹은 것뿐이면 폴백을 다시 쓰지 않는다.
        DB 다시 시도는 `rt` 가 울릴 때만 — 묶음 · 내보내기(30초) 타이머는 폴백만 하고(예전에는 내보내기가 30초마다 DB 를 다시 해 간격이 30초에서 멈췄다), 종료 직전 저장은 늘 DB 를 시도한다.
        간격을 벽시계로 가르지 않는다(둘째 판 — 시계가 한 시간 뒤로 가면 다시 시도가 한 시간 밀렸다). 시험 61(간격 · 성공 뒤 초기화 · 벽시계 역행) · 62(시도 시각 2 · 12 · 32 · 72 · 152 · 232초) · 65(간격 안 새 결과 → 폴백 · 비정상 종료 뒤 남음 · 바뀐 것 없으면 다시 안 씀) —
        변이 9종(간격 고정 · 성공 뒤 초기화 없음 · 내보내기가 늘 저장 · 간격 판정 없음 · 간격 안 폴백 없음 · 폴백 세대 검사 없음 · 고정 10초 · 벽시계 판정 · 성공이 실패 수 안 비움) 모두 잡힘.
      - **OS 칸 표지도 바닥의 근거**: 파일(`fileTop` — `owt` · `osq` · 없으면 `okAt`) · DB 적재 · 옮길 때 DB 행(`guestMaxOk`). 시도 칸 표지보다 앞선 OS 칸 표지(손상 · 손으로 고친 값)가 있으면 이 프로세스가 읽은 OS 가 졌다(시험 57).
      - 남긴 것(R7): ① 프로세스 사이에 파일 식별이 바뀐 경우(touch · 다시 복사 — 앞 미룸을 믿지 못해 표지로 가른다 · r27 · r29 NEXT+TOUCH) ② 비정상 종료 뒤 상태 읽기가 계속 실패해 '?' 가 남은 경우(r27 stat NEXT=1)
        ③ 미룬 프로세스와 다음 DB 프로세스 사이에 JSON 모드 프로세스가 파일을 다시 쓴 경우(r28 BACKDATE=1 — 식별이 바뀌어 표지로 가른다) ④ 한도에서 순번이 2^52 를 넘는 레코드(조작한 값)
        ⑤ 400일 넘은 사본은 다음 정리까지 지운 VM 을 되살릴 수 있다 ⑥ 기동 들여오기 실패 뒤 DB 쓰기가 계속 실패하면 결과는 메모리에만 있다(다음 기동이 같은 파일을 다시 들여온다 — 시험 60 · 읽기 오류 미룸과 같음)
        ⑦ 기록자 둘(L4)은 지원하지 않는다.
    - (v3.76.1 반증 7회차 — **R8**: 7회차가 S1~S6 을 재현했다(중간 1 · 낮음 5). 이번 회차 안의 지적 R35 · R36 은 7d17049a · 38152862 가 고쳤다(재실행 확인)):
      - **정정(R7 기록)**: 위 '저장 재시도 간격' 의 '간격 안에 새로 바뀐 것은 폴백 JSON 에 곧바로(묶음 2초) 쓴다' 는 **묶음마다 VM 3만(12MB)을 통째로 다시 썼다** — 120초 동안 1초마다 새 결과면
        60회 · 8.7초(main 12회 · 1.2초 — S1 · r40). 'N1 한도 뒤 순번' 은 JSON 모드가 파일의 최대 순번만 알아 내보낸 뒤 DB 에만 쓴 행(한도 · 더 큰 순번)에 그 뒤 쓴 것이 졌다(S4 · r33).
        'N2 삭제 표지 상시' 는 지운 뒤 내보내기(30초) 전에 비정상 종료하면 다음 JSON 모드 프로세스의 바닥이 DB 에만 있는 삭제 표지를 몰라, 시계가 15초 뒤로 간 채 다시 조회한 결과를 다음 기동이 걸렀다(S3 · r34 — R6 · main 은 지켰다).
      - **S1 폴백 쓰기 간격**: 폴백 JSON 은 `FALLBACK_GAP`(10초)에 한 번까지 쓴다(`fallbackJson` — 쓴 뒤 그 간격 동안 부르면 `fbWant` 만 세우고 간격 끝(`ft`)에 한 번). 실제 쓰기는 `fallbackWrite`(세대 · 얹은 것뿐 검사).
        새 결과가 디스크에 닿기까지 늦어도 간격 + 묶음(약 12초 — R36 의 80초가 아니다). 저장 성공 · 재시작이 간격을 지운다. **종료 직전 저장은 기다리지 않는다**(`now` — 시험 76). 시험 75(120초 동안 1초마다 → 14회 이하 · 마지막 결과가 12초 안에 파일에).
      - **S2 미룬 옮기기는 건너뛰지 않는다**: 옮기기의 들여오기 `skip`(L3)은 미룬 동안 쓰지 않는다 — 이 프로세스는 그 파일을 읽지 못했으니 그 레코드의 다른 칸 묶음(앞 프로세스의 OS 성공)이 이 쓰기보다 나중일 수 있고,
        미룬 표시(`pa` · `po`)가 이 쓰기의 묶음을 이기게 한다. 건너뛰자 그 파일의 OS 를 잃고 `json_hash` 가 그 파일로 적혀 다시 읽지도 않았다(r37 · 시험 70). 미룬 옮기기는 행 조회가 그만큼 는다(미룬 경우만).
      - **S3 지우는 저장은 파일을 먼저 쓴다**: 지우는 저장(`removed` · 미룸 아님)은 트랜잭션 **전에** JSON 을 쓰고(`pre` — 성공하면 `fbGen`), 트랜잭션 안에서 그 파일을 흡수했다고 적는다(`markFile`). 그 파일에는 지운 VM 이 없고
        수정 시각이 삭제 표지 뒤라 다음 JSON 모드 프로세스의 바닥(수정 시각 + 1초)이 삭제 표지 위다. 트랜잭션이 실패하면 그 파일이 곧 폴백이다(행은 그대로 — 다음 정리가 다시 지운다). 내보내기는 생략한다(`'marked'` — 방금 쓰고 적었다).
        비용: 지우는 저장마다 한 번 쓰는 대신 그 뒤 30초 내보내기를 건너뛴다(정리가 잦으면 그 뒤 바뀐 것의 내보내기가 따로 한 번 — 최대 두 배 · **정정 R9**: 다른 저장이 걸어 둔 내보내기가 돌았다 — 아래 T3). 시험 71(지운 뒤 내보내기 전 종료 · JSON 모드 · 시계 15초 역행 · 다시 기동 · 옮기기) · ⑭ 정정(지우는 저장의 쓰기 1회).
      - **S4 한도에서는 순번이 시계**: 쓴 순서가 한도에 멈췄으면 새 표지의 순번을 지금(ms)보다 작게 주지 않는다(`stampNow` — `SQ_FOLLOW` 이하). 한도 밖과 같이 벽시계가 프로세스 사이를 가른다
        (시계가 뒤로 가면 한도 밖과 같은 남은 위험). 시험 72(내보낸 뒤 DB 에만 쓴 행 1 · 6개).
      - **S5 미룬 동안은 늘린 간격을 쓰지 않는다**: 간격 창 조건에 `!importPending` — 미룬 동안은 폴백이 없으므로(읽지 못한 원본을 덮지 않는다) 저장마다 DB 를 시도한다. 디스크가 풀린 뒤에도 최대 80초 동안 메모리에만 있었다(r39 · 시험 73).
      - **S6 내보내기의 미룬 들여오기 실패도 얹는다**: 그 트랜잭션이 실패하면 기동과 같이 `loadFromDb(x, null, redo)` 로 얹고(다시 들여오지 않는다) 저장이 늘린 간격으로 다시 쓴다. 예전에는 미룸을 풀지 않고 30초마다 통째로 다시 들여왔다
        (6천 VM 10분 20회 · 한 번 약 210ms · 3만 약 1초 추정 — r38). **㊵ 정정**: '들여오기가 실패하면 미룸을 풀지 않는다'(반증 5회차 L2)는 얹기 전의 규칙이다 — 이제 메모리가 그 파일을 다 담으므로 미룸을 풀어도 원본을 덮지 않는다(얹은 것뿐이면 폴백도 쓰지 않는다). 시험 74(10분 시도 12회 이하 · 풀린 뒤 저장 · 표시 정리).
      - **변이 생존 보강(R7 코드 · 변이 10 · 11회차)**: 68(얹은 VM 을 저장 실패 동안 다시 조회 · 엣지에서 받음 — `redoOnly` 에서 빼야 폴백이 쓴다 · R16 · R16b) · 69(JSON 모드에서 옮길 때 들여오기 트랜잭션 실패 → 얹은 것을 저장 · 그 저장이 흡수 해시를 적는다 · R19 · R9) ·
        77(옛 판의 내보내기 표지 — 내보낸 시각 · 순번 없음 — 가 지금보다 앞서도 DB 를 열 때 그 위로 바닥 · Q3).
      - 반증 7회차가 반증하지 못한 것(코드 근거 · 재실행): 얹은 뒤 저장 전 종료 · 얹은 뒤 폴백 다시 씀(stale) · 얹을 때 미룸 · 미룸과 얹기의 동시(불가) · stale 누락 · 표지가 내려가는 경로 · 얹은 동안 지움 · 엣지 받기 · 내보내기 경로 들여오기 손실 · gen 누락 · 종료 직전 저장.
      - 남긴 것(R8): 위 R7 ①~③ ⑤~⑦ 그대로. R7 ④(한도 순번 2^52)는 순번이 시계가 되어도 남는다(조작한 값만). 새로: ⑧ 삭제 표지의 쓴 순서가 벽시계보다 앞선 상태(그 프로세스의 바닥이 DB 에만 있는 근거로 올라 있었다)에서 지우고 곧바로
        비정상 종료하면 S3 의 수정 시각 바닥이 그 표지 아래일 수 있다(시계 역행 둘이 겹친 경우 — 재현하지 않은 추정) ⑨ 폴백 쓰기 간격 동안(최대 약 12초) 새 결과는 메모리에만 있다(main 과 같은 10초 간격).
    - (v3.76.1 반증 8회차 — **R9**: 8회차가 S1~S6 고침을 재현으로 확인했고(r33~r45) 새로 T1 · T2(낮음) · T3(성능 정정)를 재현했다):
      - **정정(R8 기록)**: ① 위 S3 의 '비용: 지우는 저장마다 한 번 쓰는 대신 그 뒤 30초 내보내기를 건너뛴다' 는 정확하지 않았다 — `'marked'` 는 내보내기를 새로 걸지 않을 뿐
        다른 저장이 걸어 둔 내보내기(`et`)는 그대로 돌았다(r46 · VM 3만 · 1초마다 새 결과 · 120초: 5초마다 지우면 27회 · 2,867ms 대 R7 3회 · 365ms). ② 남긴 것 ⑧ 을 '시계 역행 둘이 겹친 경우(추정)' 로 적었으나
        **시계가 뒤로 가지 않아도** 재현됐다(T1 — 바닥 근거가 지운 레코드 하나에만 있었을 때 · r42 · r47 — R7 도 같다 · main 대비 퇴행). ③ S4 '한도에서는 순번이 시계' 에 파일 수정 시각 바닥이 빠져 있었다(T2).
      - **T1 파일의 바닥 칸**: JSON 파일의 **첫 레코드에** `ff: "<쓴 순서>:<순번>"`(그 파일을 쓴 프로세스가 준 · 아는 가장 큰 표지 = `floorWt` · `sqNext`)을 싣는다(R10 — 처음(R9)은 빈 이름 키 `""` 였다 · 아래 U1). JSON 모드 바닥(`raiseFloorFromFile`) ·
        들여오기 바닥(`floorAfter(fileTop)`)이 그것도 본다(`floorOf` — 40자 이하 · `^\d{1,16}:\d{1,16}$` · 안전한 정수만). 지운 레코드의 표지는 파일에 남지 않으므로 그것이 바닥 근거의 전부였으면(미래 · 한도 표지)
        DB 를 못 연 다음 프로세스의 바닥이 DB 에만 있는 삭제 표지 아래였다. **내보내기 표지는 레코드 표지만으로**(`fmax` · `fileMax` — 바닥 칸을 넣지 않는다: 옛 판이 쓴 파일의 레코드(표지 없음 · 시도 시각)를 앞선 표지 아래로 거르지 않게).
        호환: v3.69 이상은 모르는 칸을 버린다(`recOfJson`). v3.68.0 이하(`e7e6de94^` 의 osStore — 키 · 레코드를 검증 없이 맵에 넣는다)는 레코드를 그대로 두어 결과 응답 JSON 에 실릴 수 있으나(표지 칸 wt · sq 와 같다) 화면은 쓰지 않고, 그 VM 을 다시 조회하면 새 레코드로 덮여 사라진다. 옛 판이 그 파일을 다시 쓰면 바닥 칸은 사라진다(그때는 R8 과 같은 수정 시각 바닥).
        **레코드가 하나도 없으면 실을 곳이 없다** — R11 의 옆 파일이 맡는다(아래 U2 · 처음 '남긴 것 ⑫' 로 적었다가 정정).
        시험 79(미래 1시간 · 한도 + 순번 1e15 — 파일 수정 시각으로는 덮지 못하는 순번 · `ff` 를 단 레코드는 정확히 하나 · 모든 키가 레코드 객체 · 변이 T1a · T1b · T1c).
      - **U1(반증 9회차 — R9 가 만든 퇴행 · 재현)**: R9 의 빈 이름 키 `""` 를 **v3.68.0 이하가 VM 으로 읽었다** — 그 판의 JSON 저장소(`osInventory`)는 키를 검증 없이 맵에 넣어
        요약 수 · 목록에 가짜 행이 섰다(그 판으로 내리거나 R9 판 백업을 그 판에 복원할 때). R9 기록의 '빈 이름은 VM 이 아니다 — main · v3.76.0 도 같은 검사' 는 **v3.69 이상에만 맞았다**(정정).
        R10: 바닥을 첫 레코드의 모르는 칸 `ff` 로 옮겼다. S30 · S33 · 59 의 키 세기는 원래 단정으로 되돌렸다(R9 의 '바닥 칸을 빼고 센다' 정정을 취소 — 레코드가 아닌 키가 없다) · 옛 판 흉내(④)는 `ff` 도 지운다.
      - **T2 한도의 시각 바닥**: 파일 수정 시각 + 1초를 `floorMs` 에도 적고 한도에서는 순번이 `max(지금, floorMs)` 를 따른다(`stampNow`) — 한도 밖에서 수정 시각이 쓴 순서 바닥인 것과 같게.
        내보낸 직후(1초 안) DB 에만 쓴 행이 있고 다음 프로세스가 시계가 뒤로 간 채 쓴 것이 그 행에 졌다(r42). 시험 80(변이 T2a · T2b).
      - **T3 걸려 있던 내보내기도 지운다**: `'marked'` 를 돌려줄 때 `et` 도 지운다(먼저 쓴 파일이 메모리 전부를 담았다 — 같은 동기 호출 안). 시험 81(앞서 걸린 내보내기 · 지움이 쌓인 채 울린 내보내기 — 쓰기 1회 · 변이 T3a · S3e).
      - **변이 13회차(R8 코드 · 50건 = 11회차 생존 42 + 12회차 나머지 — 잡힘 13 · 생존 37)** 보강: 82(내보내기의 미룬 들여오기가 실패해 얹었으면 그것을 저장하기 전에 파일을 써 흡수했다고 적지 않는다 — 그 사이 종료하면 잃었다 · **R17 — 실제 손실**) ·
        83(저장이 다시 성공하면 폴백 간격도 끝 — 곧이어 실패하면 곧바로 폴백 · F4) · 84(미룬 동안 연속 실패에도 다시 시도 타이머는 하나 · B10) · 85(지우는 저장의 트랜잭션 실패 — 먼저 쓴 파일이 곧 폴백 · S3c / 옮기며 얹은 오류를 상태에 남김 · R24) ·
        86(한도 + 시계 2분 역행 뒤 DB 로 다시 기동 — 삭제 표지 순번 위로 바닥 · N1e) · 87(조작한 순번이 2^52 를 넘으면 따라가지 않는다 — 안전한 정수 · N1b). 79 · 80 · 81 은 e622ae68(R8)에서 실패하고 82~87 은 R8 에서도 통과한다(변이 잡이).
      - **등가로 판정한 생존(근거)**: P15b · P15c(미룸 끝이 `pendMine` · 앞 표시를 남김 — DB 모드는 미룸이 끝나면 다시 미루지 않는다: `importOsJson` 은 기동 · 옮기기 · 미룬 동안의 내보내기에서만 돈다) ·
        N2f(삭제 표지 덮어쓰기가 `pd` 유지 — `pd` 는 미룸 끝에 모두 내리고 그 뒤 같은 VM 을 다시 지울 때 남은 `pd` 가 없다) · P26(남은 것 판정이 메모리 표시 무시 — 메모리 표시 ⊆ DB 표시 · 결과 상태 같음) ·
        B8(성공이 다시 시도 타이머를 남김 — 미룬 동안만 생기고 빈 트랜잭션 한 번) · N1d(DB 를 열 때 내보내기 표지 순번 무시 — 그 표지 이하의 레코드는 모두 행이거나 지운 것이라 `loadFromDb` 의 행 최대 표지 · 삭제 표지가 덮는다 · 변이를 걸고 표지를 찍어 확인).
        그 밖의 생존(Q62 · Q50b · Q51 · L1a · P12~P14 · P24 · P25 · P38 · T2 · P6 · P3d · Q21 · P7 · R10 · R12~R15 · R22 · R23)은 앞 회차 판정 그대로(R22 는 시험 전용 `_resetOsStore`).
      - **변이 14회차(R9 코드 · 20건)**: 잡힘 14(T1a · T1b · T1c · T2a · T2b · T3a · R17 · S3e · S3c · F4 · B10 · R24 · N1e · N1b) · 생존 6(위 등가).
      - **정정(시험)**: 87 을 처음 쓸 때 `Number.isSafeInteger(Number(r.sq))` 로 검사해 — 변이가 쓰지 못한 순번(NULL)을 0 으로 읽어 통과했다(**'Number(null) === 0' 함정 재발**). 칸 값 그대로 검사한다.
        바닥 칸(R9 의 `""` 키)을 넣자 S30 · S33 · 59 가 실패한 채로 돈 첫 변이 14회차 실행은 무효로 버리고 다시 돌렸다.
      - (최종 전량 변이 · 반증 9회차: 채움)
      - 남긴 것(R9): 위 R8 ⑨ 그대로 · ⑧ 은 바닥 칸이 덮는다(파일을 쓸 수 있을 때). 새로: ⑩ 지우는 저장의 먼저 쓰기가 실패하고(디스크 가득) 트랜잭션은 성공한 뒤 30초 안에 종료 · 다음 프로세스가 JSON 모드 · 시계 역행이면
        다시 조회한 결과를 잃는다(r41 writefail — R8 · R7 과 같음 · S3 보호는 파일을 쓸 수 있을 때만) ⑪ 옛 판이 그 사이 파일을 다시 쓰면 바닥 칸이 사라진다(수정 시각 바닥만 — R8 과 같음)
        ⑫ 레코드가 하나도 없는 파일(모든 VM 을 지운 뒤)에는 바닥 칸을 실을 곳이 없다(수정 시각 바닥만 — R8 과 같음).
        **정정(반증 10회차)**: ⑫ 는 'R8 과 같은 남긴 것' 이 아니었다 — R9 는 빈 이름 키로 그 경우를 지켰고 main 은 표지가 없어 거르지 않으니 **R10 의 퇴행**이었다(U2 · 아래 R11).
        ⑩ · ⑪ · ⑫ 는 R11 의 옆 파일이 닫는다(⑩ 은 옆 파일을 쓸 수 있을 때 — 큰 JSON 만 못 쓰는 디스크 가득).
    - (v3.76.1 반증 9 · 10회차 — **R10 · R11**: 바닥을 싣는 자리를 두 번 옮겼다 — 부분 수정이 잇달아 새 결함을 만들어(U1 · U2) 구조를 다시 정했다):
      - **R10**(U1 — 위 T1 절): 빈 이름 키 → 첫 레코드 칸 `ff`.
      - **U2(반증 10회차 · 재현 r51)**: R10 은 레코드가 없는 파일에 바닥을 실을 곳이 없었다 — 미래 · 한도 표지 VM 을 들여온 뒤 모든 VM 을 지우고(지우는 저장이 빈 `{}` 를 먼저 쓴다)
        DB 를 못 연 다음 프로세스가 그 VM 을 다시 조회하면 다음 기동이 그 결과를 걸렀다(시계 역행 없이 · 미래 · 한도 둘 다 · main · R9 는 지킴).
      - **R11 바닥 옆 파일**: JSON 맵 안에는 v3.68.0 이하를 깨지 않으면서 레코드 0건에도 남는 자리가 없다 — 맵 **밖** `os-inventory.json.floor`(`<쓴 순서>:<순번>` 한 줄)에 싣는다.
        `writeJson` 이 JSON 보다 **먼저** 쓰고(그 사이 종료하면 옆 파일이 앞선다 — 바닥은 올리기만 한다) · 쓰기 실패는 JSON 을 막지 않는다(경고는 성공할 때까지 한 번 · 결과가 바닥보다 중요하다).
        `readJson` 이 맨 앞에서 읽는다(파일 없음 · 읽기 오류 · 깨짐 · 레코드 0건 모두 — 64바이트만 · `floorOf` · `floorAfter`). 값은 이 프로세스가 준 가장 큰 표지(`floorWt:sqNext` — `stampNow` 는 `++sqNext`)라
        읽는 쪽이 그 뒤로 올린다. DB 를 열 때도 읽는다(R12 · 아래 V1 — 처음에는 '읽지 않아도 된다' 로 적었다가 정정).
        첫 레코드 칸 `ff` 는 옆 파일을 쓰지 못했을 때의 대비로 둔다. 백업 대상이 아니다(.json 이 아니다 — 되돌린 옛 JSON 옆에도 이 기계가 아는 바닥이 남는다).
        덤으로 닫힌다: 옛 판이 JSON 을 다시 써 `ff` 가 사라진 뒤(⑪ — 옛 판은 옆 파일을 모른다) · 지우는 저장의 큰 JSON 만 못 쓴 디스크 가득(⑩ — 작은 옆 파일은 먼저 써진다).
        시험 88(레코드 0건 · 미래 · 한도 · 빈 파일마저 없음) · 89(옛 판이 다시 씀) · 90(옆 파일 자리에 폴더 — JSON 은 쓴다 · 경고 한 번 · 풀리면 다시 쓴다) · 91(지우는 저장의 JSON 만 ENOSPC).
        A/B: 88 · 89 · 91 의 결과 단정은 b2c9cb62(R10)에서 실패하고 R11 에서 통과한다(88 은 옆 파일 단정을 끄고도 결과 단정이 실패).
      - **반증 11회차(R11 코드 · 재현 r57 · r58) → R12**:
        - **V1 DB 를 열 때도 옆 파일을 읽는다**(`loadFromDb` — `raiseFloorFromMeta` 다음): 바닥 근거가 옆 파일에만 있을 수 있다 — 시계가 앞선 JSON 모드 프로세스(DB 를 못 열었다)가 쓰고 모두 지운 빈 파일이면
          레코드 · `ff` 가 없고 DB 의 행 · 삭제 표지 · 내보내기 표지에도 그 근거가 없다. 그 뒤 DB 로 기동해 다시 조회한 결과가, 그 앞선 때 떠 둔 사본을 되돌린 들여오기에 졌다(r57). 시험 92.
          **정정**: R11 을 적을 때 'DB 모드 들여오기는 읽지 않는다(DB 의 행 · 삭제 표지 · 내보내기 표지와 파일 레코드가 덮는다 — 옆 파일의 값은 그것들에서 왔다)' 고 했으나 틀렸다 — JSON 모드 프로세스가 쓴 옆 파일의 값은 DB 에서 오지 않는다.
        - **V2 일반 파일만 막힘 없이 연다**(`readRegular` — `O_RDONLY|O_NONBLOCK` + `fstat` 일반 파일 검사 · 옆 파일은 64바이트만 · 선례 `sshaccess/inbox.js`): 옆 파일 자리에 FIFO 가 있으면 R11 의 `readFileSync` 가
          쓰는 쪽을 기다리며 기동(이벤트 루프)이 멈췄다(r58). JSON 본 파일 읽기(`readJsonBuf`)도 같은 함수로 바꿨다 — JSON 자리의 FIFO 는 main 부터 같은 멈춤이었다(이제 일반 파일이 아니면 읽기 오류 → 미룸 · 덮지 않음).
          시험 93(자식 프로세스 · 20초 시한 · `mkfifo` 가 없으면 건너뜀). 시험 흉내: 경로 `readFileSync` 를 가로채던 시험(realOs369 S30 · S33 · 읽기 오류 · realOsStamp3761 ⑳ · 파일 없음 · 55)은
          `fs.openSync` 도 가로챈다(`jsonReadFails(code)` · `failJsonOpen`) — 빠지면 그 시험들이 읽기 실패 경로를 타지 않고 엉뚱하게 통과하거나 실패한다.
        - A/B: 92 · 93 은 9bd45214(R11)에서 실패하고 R12 에서 통과한다.
        - **R11 변이 생존(옆 파일이 대비를 가림)**: 옆 파일이 있으면 그것이 수정 시각 바닥 · 첫 레코드 칸 · 내보내기 표지를 가려 Q12 · Q29 · Q30 · Q50 · T1b · T1c 가 살아남았다(R10 코드에서는 ㊻ · ㊺ · ㉛ · 79 가 잡았다).
          ㉛ · ㊺ · ㊻ · 79 를 '옆 파일 있음 · 없음(그 자리에 폴더 — `blockSide`)' 둘로 돈다 — 옆 파일을 쓰지 못한 설치 · 옆 파일 없이 복원한 JSON · v3.76.0 이하가 쓴 파일에서 대비가 혼자서도 지키는지 본다.
          94(`ff` 는 첫 레코드에만 — T1f: 레코드마다 실으면 VM 5,850 에 약 150KB) · ⑯ (다)(errcode 없이 글만 있는 디스크 오류도 래치하지 않는다 — N8c).
          처음 R11 부분 변이에서 Q30 은 'R6 저장소 경로 시간' 시험(4배 VM → 시간 비율)이 잡은 것으로 나왔으나 병렬 부하에서 흔들리는 시간 시험이라 생존으로 본다.
        - 등가 · 방어로 판정한 생존: N10(열기 성공이 `_spaceAt` 을 지우지 않음 — 운영에서 연결은 한 번 열리면 프로세스 끝까지 유지되고 `_resetOsDb` 는 시험 전용이라 그 값을 다시 보지 않는다) ·
          T1e(`ff` 형식 검사 없음 — 그래도 `wnum` · `num` 이 안전한 정수만 받고, 느슨한 해석이 받는 값은 형식 검사를 지나는 16자리 수로도 만들 수 있다 · 바닥은 올리기만 한다) ·
          V2e(옆 파일 읽기 상한 없음 — 결과는 같고(40자를 넘으면 버린다) 큰 파일에서 메모리 · 시간만 다르다).
        - **반증 12회차(R12 코드 · r59 — 확정 1 · 의미 변화 1)**:
          - **D1 옆 파일이 DB 모드 시험까지 가렸다**(V1 의 부작용 · 운영 동작은 그대로): DB 를 열 때도 옆 파일을 읽자 시험의 DB 기동이 앞 단계 JSON 쓰기가 남긴 옆 파일로 바닥을 먼저 얻어,
            들여오기 다시 매기기 · 미룬 표시 믿음(`pendMine`) · 파일 레코드 바닥 · 삭제 표지 메타 바닥이 빠져도 ㉜ ㊼ 54 56 58 60 66 ㊽ 86 이 녹색이었다(반증 변이 9종 — R11 에서는 잡혔다 ·
            전량 변이에서도 P1 · P11 · N1e 등이 새로 살아남았다). 시험마다 '옆 파일 없음' 을 붙이는 대신 **파일 전체를 한 번 더** 돈다 — `realOsStamp3761NoSide.test.js` · `realOs369NoSide.test.js` 가
            원래 파일을 `?noside` 를 붙여 다시 불러 `fresh()` 가 옆 파일 자리를 막는다(옆 파일이 있어야 성립하는 88 · 89 · 91 · 92 · 93 은 그 판에서 뺀다 · 55 의 옆 파일 지우기는 폴더도 지우게 ·
            처음에는 환경 변수 `OS_TEST_NO_SIDE` 로 넘겼다가 13회차 F2 로 바꿨다).
          - **D2 JSON 자리가 일반 파일이 아니면**(장치를 가리키는 링크 등) R11 은 읽은 내용을 손상으로 보고 그 자리를 덮었고 R12 는 읽기 오류로 미룬다(덮지 않는다 — 폴더와 같은 갈래 · 원본 보존).
            결함은 아니나 경고가 'ENOTREG'(errno 가 아니다)만 보였다 — 이제 'ENOTREG — 일반 파일이 아님: 이름 있는 파이프'(문자 장치 · 블록 장치)처럼 싣는다(시험 93 이 문구를 단정 ·
            소켓은 열기가 ENXIO 라 여기 오지 않는다 — 13회차 F3 로 표기를 뺐다).
          - 반증하지 못한 것(근거 r59): `readRegular` 와 경로 `readFileSync` 의 같음(일반 파일 링크 · 권한 · `O_NONBLOCK` 은 일반 파일에 효과 없음 · 큰 파일 · 원자적 쓰기 중 읽기) · 흉내 61곳이 모두 `openSync` 에서 발화 ·
            `loadFromDb` 바닥 순서(모두 올리기만) · 옆 파일 값이 DB 보다 앞선 경우(쓴 순서는 단조 · 한도는 순번이 시계) · 이전 회차 재현 r27~r57 다시 실행.
          - 남긴 것(관찰 · 추정): 옆 파일을 읽지 못하는데(권한) 쓰기(rename)는 되면 더 낮은 값으로 덮을 수 있다(root 라 재현하지 못한 추정 · 레코드 0건 파일에서만 의미) · 옆 파일 쓰기 실패는 경고 한 번뿐(상태 응답에 없음) ·
            미래 · 한도 표지의 삭제 표지는 400일 만료에 걸리지 않는다(기존 부류 — 옆 파일이 새 원천일 뿐). 저장소를 처음부터 다시 만들 때(JSON · DB 를 지울 때) 옆 파일도 지운다 — `docs/CONFIG-FILES.md` 에 적었다.
        - **반증 13회차(D1 · D2 반영분 · r61 — 동작 결함 없음 · 보고 함정 2 · 문구 1)**: 12회차 반증 변이 9종(+ 5종)은 옆 파일 없음 판이 모두 잡는다.
          - **F1 옆 파일 없음 판의 실패가 원래 시험 이름 · 위치로만 보였다**(시험을 정의한 곳이 원래 파일) — CI 로그를 보고 원래 파일만 다시 돌리면 통과해 '가끔 실패' 로 오판한다.
            그 판의 시험 이름 뒤에 ` [옆 파일 없음]` 을 붙인다(`test` 를 감싼다 — 처음에는 앞에 붙였다가 14회차 G1 로 뒤로 옮겼다).
          - **F2 격리를 끄면(`--experimental-test-isolation=none`) 그 판이 조용히 0건**이었다 — 원래 모듈이 이미 평가돼 `await import` 가 다시 평가하지 않는다(369 + 369NoSide 41건 대 기본 80건).
            판을 환경 변수 대신 **import 주소의 `?noside`** 로 넘긴다(별개 모듈로 평가 · 값이 원래 판으로 새지 않는다). `npm test` · CI 는 격리를 끄지 않아 당시에도 해당은 없었다.
          - F3 소켓 표기 삭제(위 D2). 관찰: D2 의 종류 표시는 DB 모드 경고('가 파일이 아니라 들여오지 않았습니다')에는 없다(그 경로는 `isFile` 게이트 · 예전 그대로).
        - **최종 전량 변이(R12 코드 · 257건 = 247 + 반증 12회차 9 + 문구 1)**: 잡힘 223 · 생존 34 — 모두 등가 · 방어(앞 회차 판정 31 + 위 N10 · T1e · V2e).
          247건은 옛 시험 묶음(9 파일)으로 돌렸고 생존 45건과 새 10건만 새 묶음(+ 옆 파일 없음 판 2 파일)으로 다시 돌렸다 — 시험을 더하면 잡힌 것은 그대로다.
          시간 시험(R6 저장소 경로 시간 — 4배 VM 대 시간 비율)만 잡은 것은 생존으로 센다(T1 · P14 · P25 — 부하로 흔들린다). 옆 파일이 가려 R12 에서 새로 살아남았던 11건(P1 · P11 · P11h · P11i · P32 · P34b · P5b · M3 · N1e · Q45b · Q45d)은 새 묶음이 잡는다.
          재실행 중 R14(등가) 를 S28 이 한 번 잡았으나 다시 돌리면 생존이었다 — 수정 없는 코드 120회 · R14 변이 60회(6갈래 동시) 재실행에서 S28 실패 0. S28 의 읽기 200번 시간 단정(500ms 상한 · 실측 약 21ms — main 부터)이
          고부하(변이 5갈래 + 반증 8스레드)에서 넘은 것으로 추정한다(실패 문구를 남기지 못해 확정하지 못했다).
        - **반증 14회차(최종 코드 · r62 — 결함 없음 · 보고 함정 1)**: **G1** 옆 파일 없음 판의 표지를 이름 앞에 붙이면 `--test-name-pattern` 을 `^` 로 고정해 다시 돌릴 때
          그 판만 빠져 거짓 녹색이 된다 — 표지를 이름 뒤로 옮겼다(` [옆 파일 없음]`).
        - **전량 검증에서 드러난 별건 — 데모 정리 시험의 실제 시각 의존**(`demoPurge3760` ⑪ · v3.76.0 부터 · main 4bc0ae32 에서도 재현): 기준 시각을 정시로만 내린 뒤
          `+1시간` · `+2시간` 호출을 같은 날(현지 날짜)로 가정해 현지 22 · 23시대에 실패했다(가짜 시계 — Date 만 미는 모듈로 21시 통과 · 22 · 23시 실패 재현). 제품 결함이 아니라 시험 결함이다.
          그날 현지 10시로 고정하고 전제를 단정으로 넣었다 — UTC · 서울 · 뉴욕 × 6시각(자정 직전 · 직후 · 시간대 전환 날 포함) 18회 전부 통과.
        - **반증 15회차(위 수정 · G1 — r63)**: ⑪ 수정 · 표지 이동은 반증하지 못했다(147조합 — 시간대 13개(반 시간 · 45분 단위 · 남반구 서머타임 · +14 · -11) × 평일 7시각 ·
          전환 +1일 · +60일 — ⑪ 은 전부 통과 · 수정 전후 ⑪ 이 X4b · Y3 변이 7종을 똑같이 잡는다). **H1(확정 · main 부터)** 같은 파일 ⑧ 이 `NOW - k*DAY` 로 4일을 만들어
          서머타임이 끝난 25시간짜리 날을 지나면 같은 날을 두 번 만들었다 — 현지 23시대(반 시간 단위 시간대는 0시대)에 실패(UTC · 서울에서는 생기지 않는다).
          데모 과거분(`mock/demo/snaphist.js`)과 같은 달력(`getDate() - k`)으로 바꿨다 — 실패 7조합 포함 같은 147조합 스윕 전부 통과(파일 11건 모두).
    - **안전한 정수만**(`num` — 반증 F3): 파일의 2^53 넘는 at · wt · sq 가 INTEGER 칸에 들어가면 다음 읽기가 ERR_OUT_OF_RANGE 로 던져 DB 모드가 영구히 막혔다(at 은 main 부터 · 시험 ⑮).
      객체가 아닌 레코드는 표지 비교 전에 건너뛴다.
    - **디스크 가득 · 입출력 오류는 래치하지 않는다**(`osDb` — 반증 F4 · G5): SQLite 는 디스크 가득을 SQLITE_FULL(13)로도, 공유 메모리 파일을 늘리다 SQLITE_IOERR(10 — 4874 IOERR_SHMSIZE ·
      남은 공간 16KB 이하 실측)로도 알린다 — 둘 다 코드(확장 코드의 아래 8비트)로 가르고 1분 뒤 다시 연다(예전에는 둘 다 래치 — 재시작 전까지 Tools 보고 기록까지 멈췄다).
      옛 판 파일에 표지 칸 · 삭제 표지 표를 **더하지 못하면 표지 없이 연다**(`_x.stamped` false — 예전 규칙 · 같은 인자 19개를 받아 표지 둘은 버리는 문장) · 1분마다 다시 더해 보고 되면 새 연결 객체로 바꾼다
      (1회차는 열지 않고 재시도만 해 main 이 열던 옛 파일을 새 판만 못 열었다 · 시험 ⑯).
    - 남긴 것(타협): **F5** 내보내기가 레코드마다 표지를 붙인 사본을 만든다 — 3만 VM 에서 약 +20~45ms(64~114ms · 11.1 → 12.0MB) · 6천 VM 약 +2~3ms(바뀐 뒤 30초마다 · 종료 직전 · 동기).
      글자로 이어 붙이는 대안은 뚜렷이 낫지 않았다(반증 실측). **F7** 옛 판이 고친 행은 표지를 건드리지 않아 `at > wt` 가 된다 — 지금 규칙에는 무해하나 'wt ≥ at' 을 전제하는 코드를 넣지 말 것.
      순번(sq)이 운영에서 실제로 가르는 경로는 찾지 못했다(반증 — 진짜 재시작은 같은 ms 를 공유하지 않는다) — 운영 효과는 엣지 표지(③ · ⑧) · 내용 관문 · 저장 표지 · 단조 시각이고, 순번은 같은 ms 결정성 장치다.
      JSON 모드(DB 를 못 연 동안)의 정리는 메모리에만 남아(지우기는 DB 로 옮길 때 쓴다) 그 사이 재시작하면 그 정리를 잃는다 — 다음 정리 주기가 다시 지운다(반증 3회차 H4 · main 과 같음 ·
      곁 파일로 남기는 안은 쓰지 않았다). 표지 칸 없이 연 옛 파일(삭제 표지 표 없음)에서 읽지 못한 파일이 있는 동안 지운 행은 다시 읽힐 때 되살아날 수 있다(main 과 같음).
      JSON 모드 바닥은 파일 수정 시각 · 레코드에 기댄다 — 직전 프로세스가 내보낸 뒤 같은 VM 을 다시 조회했고(그 결과는 DB 에만) · 벽시계가 그보다 더 뒤로 갔고 · 기동 때 DB 를 못 열어
      JSON 모드로 그 VM 을 다시 쓴 것을 · DB 로 옮기기 전에 비정상 종료하면 다음 기동이 그 쓰기를 DB 의 앞선 행에 잃는다(시험 ㉘ 의 VM X — main 과 같음 · 내보낸 뒤 다시 조회하지 않은 VM 은
      들여온다: ㉘ 의 VM Y · R5 전 판은 잃었다). 파일을 복사 · 복원해 수정 시각이 그 내보내기보다 앞선 때도 같은 틈이다(같은 프로세스의 옮기기는 다시 매겨 잃지 않는다 · 시험 ㉔).
      (정정 R6: '하루 넘게 뒤로 간 시계는 상한 때문에 바닥이 따라가지 않는다' 는 상한을 없애 닫았다 — L1.) 다시 매기기는 '기록자는 하나' 를 전제한다 — 두 포탈이 같은 CONFIG_DIR 을 쓰는 구성은
      지원하지 않고, 그렇게 쓰면 나중에 옮기거나 다시 읽은 쪽이 이긴다(**정정**: 앞 기록은 '코드 근거 — 재현하지 않았다' 였다 — 반증 5회차 L4 가 재현했다. 지원 밖으로 둔다). 옛 판이 쓰던 `json_mtime` 은 더 쓰지 않는다 —
      옛 판으로 되돌리면 그 판의 관문이 '파일이 바뀌었다' 로 보고 내보내기 표지 뒤의 레코드만 들여온다(안전한 쪽). 읽기 오류 뒤 미룬 들여오기는 같은 파일을 두 번 파싱할 수 있다(드문 경로).
- 시험 `server/test/realOs369.test.js`(S1~S36 · S14b · S14c · S24b · S24c) · `server/test/realOsStamp3761.test.js`(쓰기 순서 표지 ①~⑯ — 표지 없는 판에서 ④(옛 규칙 유지 확인)를 뺀 ①~⑩ 9개 실패 · 반증 1회차 수정 전 판에서 ⑬~⑯ · 재설계 전 판(1회차 수정)에서 ⑬ ⑭ ⑯ 실패 확인 · 변이: 표지 22종 중 19종 · 재설계 19종 중 18종 잡힘, 생존 4종(정리 때 표지 안 지움 · 들여온 행 표지 고르기 2 · 다시 쓴 VM 의 메모리 삭제 표지 — 저장 때 비운다)은 동등 · 반증 3회차 수정(⑰~㉕ — 내용 관문 · 저장 표지 · 늘기만 하는 표지)은 **수정 전 판(6439c0b5)에서 ⑬ ⑰ ⑱ ⑲ ㉑ ㉒ ㉔ ㉕ 실패 · 뒤 통과**(⑳ ㉓ 은 새로 좁힌 규칙 · 새 경로를 지키는 시험이라 옛 판도 통과) · 변이 35종 중 32종 잡힘 — 생존 3종: 들여오기의 파일 레코드 바닥(곧바로 이어지는 `loadFromDb` 가 같은 레코드가 든 DB 행으로 바닥을 올리고 첫 저장의 표지가 그 위다 — 동등) · 삭제 표지 늘 씀(읽지 못한 파일이 없으면 같은 트랜잭션의 `raiseMark` 가 곧 정리 — 동등) · 파일이 아닌 원본의 수정 시각 바닥(그것의 수정 시각은 레코드와 무관해 아무것도 지키지 않았다 — 생존을 보고 **지웠다**).) 1차 변이 26종 중 23종 잡힘(생존 3종은 동등 변이) · 재설계 뒤 2차 변이 26종 중 25종 잡힘(생존 1종 '제품 이름 없는 Windows 도 확실' 은 동등 — 그 판정은 주 버전도 없다). 반증 1회차 · 5축 1회차 결함마다 회귀 시험(S14 · S14b · S14c · S20~S27)을 두었고
  **고치기 전 코드에서 11개 모두 실패 · 고친 뒤 통과**, 반증 2회차 재설계 시험(S24 · S24b · S24c · S28)은 **재설계 전 코드에서 4개 모두 실패 · 뒤 통과**, 3회차 S29 · 4회차 S32 · S33 · 5회차 S34 · S35 도 이전 판에서 실패를 확인했다.
  DB 는 표에 없는 칸을 열 때 보강한다(`ensureColumns` — CREATE TABLE IF NOT EXISTS 는 옛 표를 고치지 않는다).
- 남긴 것(타협): 4단계 화면이 이 표를 읽기 전까지 **화면에 보이는 변화는 없다**(서비스 점검 행 · 포탈 DB 목록만) · VM 이 vCenter 를 옮기면(키가 vCenter 포함) 새 VM 으로 보고 이력이 이어지지 않는다 ·
  잠금 중 쓰기는 busy_timeout 3초까지 이벤트 루프를 멈춘다(코드베이스 공통) · (정정 v3.76.1: '시계가 뒤로 간 채 DB 저장 실패 · 종료가 겹치면 그 기록은 다음 기동이 들여오지 않는다' 는 닫았다 — 표지가 늘기만 한다(관측 시각은 벽시계 그대로) · 위 반증 3 · 4회차 · 시험 ⑲ ㉗ ·
  남은 한 경우(내보낸 뒤 다시 조회 · 시계 뒤로 · DB 못 엶 · 옮기기 전 중단 — 시험 ㉘ VM X)는 main 과 같다) ·
  정리 직후 DB 저장 실패 · 종료 또는 이전 판에서 지운 행은 다음 기동에 DB 에서 되살아나 다음 정리까지 남는다(들여오기는 '지우기' 를 모른다 · 일시적) ·
  REST 로만 받는 vCenter 에서 지워진 VM 의 행은 REST 가 이어지는 동안 남는다 · 연도 · SAC 표식이 없는 Windows 서버 보고는 늘 확실하지 않아 기준점이 생기지 않는다(실측 밖) ·
  vCenter 재구축(moref 대량 재매김)과 uuid 못 읽음이 겹치면 그 VM 들의 행이 정리돼 처음 본 시각이 다시 시작된다 · 이름까지 바뀐 채 uuid 를 잠시 못 읽으면 두 번째 행이 잠시 생긴다(그 VM 이 **꺼져 있으면** 앞 행의 기준점을 잇지 못해 켜질 때까지 '확인 안 됨' — 틀린 OS 는 아니다 · 디버깅 4회차 F4-7) ·
  수동 어플라이언스 지정 표는 그 기능(릴리스 E)에서 더한다(정정 v3.80.0: os-inventory.db 의 표가 아니라 JSON 설정 파일 `vm-nature-manual.json` 이다 — 포탈 백업은 *.json · *.env 만 담는다 · v3.80.0 절). 반증 1~4회차 기록: 1회차 현실 결함 5 · 2회차(1회차 수정이 만든) 3 → **구조 재설계**(기준점) · 3회차 현실 결함 0 · 4회차 현실 결함 0(확인 못 한 전제 하나 — 접근 불가 VM 이름 — 는 보고 시각 근거로 기대지 않게 했다) · 5회차 현실 결함 0(정리를 근거 없이 지우지 않는 쪽으로 · 수집기 캐시 uuid 확인) · 6회차 현실 결함 0(읽기도 쓰기와 같은 행 규칙).

### (v3.71.0 추가) 실제 설치 OS 4단계 — Summary 실제 설치 OS 합계 · Guest OS 실제 OS VM 목록 · 설정값 종류 이름 한 벌(설계 `docs/design/real-os/README.md` §7 4단계 · 시안 Main · VmList · Narrow — 컨펌 2026-12-01)

- **판정 한 벌**: 합계(`inventory/osActual.js buildOsActual` → `/api/summary/os-actual`)와 VM 목록(`buildOsActualVms` → `/api/tools/guest-os/actual-vms`)은 같은 원문 고르기(`pickVmOs`) ·
  같은 지원 상태(`osProbe.buildClassify` · `makeLifeOf`) · 같은 보고 없음 사유(`noDetailReason`)를 쓴다. 칩 수 = Summary 카드 수가 **어떤 필터에서도** 성립해야 한다.
- **원문 고르기**(VM 마다): 살아 있는 확실한 보고 → 저장소 기준점(`conf_detail`) → 살아 있는 불확실 보고 → 저장소 원문(불확실) → 확인 안 됨(사유별). REST 로 받은 vCenter 의 보고는 쓰지 않는다(`inventory/vcSource.restCollected` 한 벌).
  기준점을 쓴 이유가 '지금 보고가 있지만 형식이 불완전' 이면 `liveUnsure`, 살아 있는 보고는 없고 더 새 저장 원문이 불완전하면 그것까지 `newerUnsure` — 출처 줄은 '지금 보고 없음' 과
  '보고 형식 불완전' 을 나눠 세고 목록은 '보고 형식 불완전 — 마지막 확실한 판정 날짜' 로 보인다(반증 C · 5축 M3 — 예전에는 지금 보고가 있는 VM 을 '지금 보고 없음' 으로 셌다).
- **함대 최신 마이너는 사용자 범위 전체로**(반증 B · 5축 M2): 라우트가 요청 필터 전의 범위 VM(`fleetVms` · `fleetVcenters`)을 넘기고 `buildClassify(…, { fleetEntries })` 가 그것으로 makeLifeOf 를 만든다.
  고른 법인 · 성격 · 전원 필터가 같은 VM 의 '최신 마이너 아님' 판정을 바꾸지 않는다. 주지 않으면 전원 · 종류 · 성격 필터 **전**의 vms 전체.
- **합이 맞아야 한다**: 상한(종류 40 · 분류 못 한 이름 50)으로 잘린 것은 `classify.omitted`(종류 · 이름 수 · VM · 자원 · 상태 · 설정값과 다름 합)로 싣고 '그 밖의 종류' 행에 더한다 — 표의 행 합 = 합계,
  접힌 종류의 지원 상태 · 설정값과 다름도 그 행에(합계 행 = 보이는 칸의 합 · `totalConfigDiff`). 못 읽은 자원은 0 으로 더하지 않고 '미상 N'(좁은 카드 줄에도).
- **미래 시각 보고는 나이를 모른다**(`at <= now` — 점검 카드 29회차 규칙과 같다).
- **표 정렬**: STable 의 정렬 글 읽기(`sortableText.cellText`)는 행 자식 중 `<td>` 만 칸으로 센다 — 칸을 컴포넌트(`<AllocTd/>`)로 두면 칸 번호가 밀려 수 칸 정렬이 엉뚱한 칸으로 정렬한다(반증 E · 5축 M1).
  **표 안의 칸은 `<td>` 를 돌려주는 함수로** 만들 것(`allocTd`). 펼침 단추가 있는 첫 칸은 `data-sort` 로 이름을 준다(▸/▾ 가 정렬 글에 섞이지 않게).
- **성능**(5축 M6): 같은 스냅샷에서는 원문 고르기를 한 번만(`pickMemoFor(snap)` — 스냅샷 WeakMap · 열쇠 = REST 표지 + vm.id) · 저장소는 `osRecorder.osLatestBatch`(vCenter 당 20회를 넘으면 그 vCenter 행을 한 번에).
  계열 이름(`routes/api/shared.js osFamily`)은 설정값 글자별로 기억(상한 2,000).
- **설정값 종류 이름 한 벌**: `osIdentity.configFamilyName` / `configKindName`(OS_KINDS 이름 · '기타 Linux' · '기타 Windows' · '기타' · 못 읽음 '미상') — Summary 설정값 기준 표 · 원그래프 · 막대 · Guest OS 계열 보기 ·
  '확인 안 됨' 행의 설정값 참고가 모두 이 이름(웹이 따로 매핑하지 않는다 — 'windows-other' 원문 키가 보였다). 긴 이름이 막대그래프 축에서 범례와 겹치지 않게 축 높이를 가장 긴 이름에 맞추고 24자를 넘으면 줄인다(`summaryAllocText.axisHeightOf` · `axisLabel`).
- **화면**: 날짜는 `dayStamp`(로컬 — UTC 날짜는 KST 아침 9시 전 관측을 하루 앞으로 보였다 · `dayStamp.test` 스윕이 막는다) · 지원 상태 정렬은 심한 순(`LIFE_ORDER` 순번) ·
  VM 목록 이름 입력은 300ms 디바운스 + 다시 부르는 동안 직전 응답 유지(글자마다 화면 전체가 로딩으로 내려가 입력칸 · 포커스가 사라졌다) · '확인 안 된 사유 보기' 링크는 `adminToolAllowed('real-os')` 일 때만 ·
  Summary 카드는 받은 합계가 있으면 일시 오류를 배너로만 · Guest OS 도구의 '실제 설치 OS' 보기는 설정값 기준 집계를 부르지 않는다(`useTool(null)`).
- **반증 2회차 · 5축 2회차 교훈**: ① 훅이 돌려주는 상태는 **지금 조건의 것만**(`views/tools/shared.jsx toolStateFor` — 조건 열쇠로 비교). 쓰지 않는 요청을 끄려고 `useTool(null)` 을 넣자
  보기를 바꾼 첫 렌더(효과 전)에 null 경로의 `{loading:false}` 가 그대로 나가 `data.items` 를 읽어 화면이 깨졌다(내 수정이 만든 결함 — 구조로 고쳤다). ② 기억 열쇠는 vCenter + id, id 없는 VM ·
  저장소 읽기 실패(rowErr) · 저장소를 못 여는 중(latestOf 없음)의 결과는 기억하지 않는다. ③ 함대에 모르는 vCenter(데모 표지를 모름)의 VM 을 넣지 않는다. ④ 출처 줄과 목록 표지는 같은 갈래
  (지금 보고 형식 불완전 = liveUnsure · 지금 보고 없음 + 그 뒤 보고 형식 불완전 · 확실하지 않은 판정). ⑤ 좁은 카드의 '이름 수 단위' 는 한 묶음(nowrap) — 수와 단위만 붙이면 한글 낱말 가운데('디스 / 크')에서 줄이 바뀐다.
  ⑥ 막대그래프 축 글자는 -45° · 14자 — 평행한 기울인 글자 띠의 간격은 글자 높이 ÷ sin 각도라 -20° 는 좁은 카드에서 이웃과 닿았다(메인 Chromium 측정: 1280 ~ 1920 · 400, 첫 막대가 긴 이름일 때도 겹침 0 · 잘림 0).
- **반증 3회차**: ① 출처 줄의 '마지막 확실한 판정' 은 `source.storedSure`(기준점)만 — 불확실한 저장 원문을 함께 세면 한 VM 이 '확실한 판정' 과 '확실하지 않은 판정' 에 두 번 세였다.
  ② 저장소(os-inventory.db)를 못 여는 동안은 응답에 `storeUnavailable`(화면 문구) — 기준점에 기대던 VM 이 조용히 '확인 안 됨' 으로 옮겨 가지 않게. 이 응답은 `__noStore`(반증 4회차 — ETag 가 열쇠 해시라 회복 뒤에도 같은 스냅샷 동안 표지가 남았다) · 문구는 일시 · 영구를 단정하지 않는다. ③ 넘겨받은 vCenter 목록에 없는 VM 은 합계 · 목록 둘 다 세지 않는다.
  ④ 막대그래프는 종류가 9개 이상이면 축 글자를 세운다(-90°). ⑤ Guest OS 목록은 범위를 바꾸면 다시 그려 칩 · 종류 · 성격 · 이름 거르기가 처음으로 돌아간다(직전 범위의 목록을 들고 있지 않게 — 의도).
- 범위: 두 API 모두 사용자 범위를 요청 필터보다 먼저(`applyFilters` · `scopedVcenterIds`) · 범위 밖 vcenterId 는 빈 목록 · 응답 캐시 `extraKey: scopeKey(…)`. 반증 1회차가 범위 계정 실제 요청으로 확인했다.
- 시험: `realOs371`(A1~A8 · B1~B3 · C1 · R1~R8) · 웹 `summaryOsActual.test.jsx` · `guestOsActual.test.jsx` — 반증 1회차 14건 · 5축 1회차 반영, 변이 20/20(생존 1종은 시험 보강 뒤 잡힘).
- **남긴 것**: VM 목록은 정렬이 전량 기준이어야 해서 서버 상한(1만)을 화면 상한(300)으로 줄이지 않았다(7천 VM 응답 약 3MB · gzip 약 117KB — 5축 M5 실측). 쓰지 않는 칸(reported · statusNote)만 뺐다.
  막대그래프 종류가 15개 이상이고 카드가 약 320px 이하이면 세운 축 글자가 서로 맞닿는다(글자는 읽힌다 — 메인 Chromium 판독 · 글자를 건너뛰어 숨기지 않았다).
  모든 사용자가 Summary 에서 실제 OS 분류 · '확인 안 된 사유' 수를 본다(예전에는 관리자 점검 카드에서만) — 시안 컨펌대로이고 수만이라 가림 대상이 아니다(security-api.md 관리자 판본 대상이 아님).

### (v3.73.0 추가) 실제 설치 OS 5단계 — 게스트 조회는 Tools 로 확인되지 않은 VM 만 · 게스트 결과도 판정 코어 한 벌 · 엣지 로컬 실행(설계 `docs/design/real-os/README.md` §4 ② · §7 5단계)

- **좁히기**: `inventory/osScanner.js pickTargets` 는 `toolsCoversVm`(= `osActual.pickVmOs` 의 **확실한** Tools 판정 — 살아 있는 보고 또는 저장소 기준점 · REST vCenter 의 보고는 쓰지 않는다)인 VM 을
  게스트 조회 대상에서 빼고 그 수를 센다(`lastToolsCovered` — 상태 · 화면 · 즉시 실행 응답 `toolsCovered` · 데모 경로도 같은 `pickTargets`). 확실하지 않은 Tools 보고 · 게스트 결과만 있는 VM 은 계속 조회한다.
  설정 저장(`mergeSettings` — `saveOsScanSettings` · `applyCentralOsScan` 공용)이 마지막 실행 기록(lastToolsCovered 포함)을 지우지 않는다.
- **게스트 결과도 판정 코어로**(옛 `osDetect.classifyOs` 글자 포함 검사 삭제): `osIdentity.detailOfGuest`(PRETTY_NAME · VERSION_ID · uname 의 'Linux ' 머리를 뗀 커널 / Windows 캡션 · BuildNumber — 없으면 버전 세 번째 마디) →
  `identifyGuest` · `guestKindName`. `osStore.computeMismatch` = `configDiffers(identifyGuest, configKindOf) === true`(Summary '설정값과 다름' 과 같은 판정) — 옛 글자 비교는 'Ubuntu Linux (64-bit)' 의 **64 를 주 버전으로 읽어**
  Ubuntu · Rocky · Alma VM 전부를 불일치로 셌다(실측 재현 — 회귀 realOs373 D2). `guestOsChanged`: 둘 다 확실하면 `differentOs`, 아니면 확실한 근거만(종류가 둘 다 있고 다름 · Windows 빌드(패치 아님)가 둘 다 있고 다름 — ver 폴백의 2019 → 2022 를 놓치지 않게).
- **읽을 때 맞춘다**(`osStore.normalized` — recOfRow · recOfJson · upsertOs · ingestEdgeGuest): 저장된 family(옛 'Rocky') · mismatch(옛 판정)를 지금 판정 코어로. Tools 로 확인된 VM 은 다시 조회하지 않으므로
  옛 값이 저장소에 영영 남는다 — 저장 칸을 믿지 말 것.
- **보완 출처**(Summary 합계 · VM 목록): `pickVmOs(…, { guestOf })` 순서 = Tools 확실(살아 있는) > Tools 기준점 · **게스트 확실** 가운데 **나중에 본 것**(__VER__ — 앞에서는 기준점이 늘 먼저라, Tools 보고가 끊긴 VM 의 새 게스트 결과를 무시했다) > Tools 불확실(살아 있는 · 저장 원문) > 게스트 불확실. `osStore.guestOsOf` 는
  OS 를 읽은 결과만 · 같은 vCenter · 저장 열쇠와 지금 열쇠가 둘 다 instanceUuid 인데 다르면(moref 재사용 · 재구축) 붙이지 않는다(한쪽이 uuid 를 모르면 막지 않는다 — osKeyOf 와 같은 너그러움).
  출처 수 `source.guest` · 막대 '게스트 조회' · 목록 '게스트 조회 날짜'(확실하지 않으면 '판정 불완전').
- **엣지 로컬 실행**(루트 CLAUDE.md '백업은 법인 로컬' 과 같은 원칙 — 게스트 작업 왕복을 WAN 에 태우지 않는다):
  ① 중앙 `GET /api/central/os-scan-config` — 켜기 · 주기 · 회당 수 · 재조회 · 동시 수. 범위(scope)가 **다른 엣지의 vCenter** 면 그 엣지에는 꺼짐 + scope 'all'(다른 법인 id 를 싣지 않는다). 설정 파일을 못 읽으면 503(기본값(꺼짐)을 내려보내지 않는다).
  ② 엣지 `agent/osScanConfigPull.js`(10분) — 보낸 칸만 · 같은 값은 쓰지 않음 · 503 은 직전 유지 · `OSSCAN_LOCAL=1` 은 받지 않음.
  ③ 엣지 osScanner 가 자기 vCenter 를 로컬에서 조회(게스트 계정은 기존 GPU 게스트 설정 pull 사본) → `agent/osScanPush.js` — 2분마다 보고 **레코드 세대(osStoreGen)가 바뀌었거나 1시간이 지났으면 전체** ·
     gzip · 300개 · 700KB 청크 · 청크 0 에 엣지 상태(수 · 짧은 글자 · 판) · 이름 · 위치 · 설정값 칸은 싣지 않는다 · 413 · 404 · 실패는 `last` 에(무음 실패 금지) · **0건이어도 상태 청크 하나**.
  ④ 중앙 `POST /api/central/os-scan`(BIG_JSON) → `central/osScanEdge.js`: 정제(아는 칸 · 상한 · 글자 칸에 수 거부 · 시도 시각 없는 결과 버림 · **미래 시각은 수신 시각으로** 자르고 센다) ·
     소유(등록부 site + **그 vCenter 의 인벤토리를 올리는 엣지**(중앙 인벤토리 소유 — 토큰 종류와 무관) + 데모 vCenter 아님(스냅샷 표지) — 거부 vCenter 는 사유(site · owner · mock)와 함께 응답 · 상태에) · **중앙 스냅샷에 그 vCenter 의 VM 으로 있어야**(다른 vCenter 의 VM id 를 자기 것이라 주장하면 거부 · 센다) ·
     병합은 `osStore.ingestEdgeGuest`(칸 묶음별 — OS 는 okAt, 시도는 at · 새것이 없으면 'same' · 이름 · 위치 · 설정값은 중앙 스냅샷 값 · OS 변경 이력) · 정리(pruneMissing)는 5분에 한 번(중앙에 직접 조회 vCenter 가 없으면 중앙 스캔 경로의 정리가 돌지 않는다).
     교체가 아니라 병합이라 청크 하나가 실패해도 '부분 목록' 이 되지 않는다(못 간 레코드는 다음 push).
  ⑤ 엣지 상태는 중앙 메모리(엣지가 1시간마다 다시 보낸다) — `/admin/os-scan` 의 `edges` · `edgesMissing`(위임 vCenter 의 인벤토리를 올리는 엣지 중 결과를 보낸 적 없는 엣지 · 소유 엣지가 없는 위임 vCenter — 원인은 단정하지 않는다) — **범위 계정에는 null**(엣지 이름 · vCenter id).
     엣지 로그 표 `push.osScan` · `pull.osScan` · 진입 함수 스윕 IMP-06 등재.
- **점검 중 찾은 기존 결함**: 범위 계정의 '지금 스캔' 응답 `summary` 가 전 법인 `osSummary()` 였다(스캔 수 · 계열 분포) → 범위로 다시 센다(회귀 audit2599c).
- **5축 점검(D) 반영**: ① 데이터 흐름 분류에 `central:/os-scan(-config)` 를 넣는다(`dataflow/build.js` — 빠지면 dataFlow2587 · archCheck2614 가 빨갛다 · **새 중앙 경로는 분류 표에도**).
  ② 좁히기 뒤 Tools 로 확인된 VM 은 다시 조회하지 않으므로 저장된 설정값 · 이름이 낡는다 — 결과 · 요약은 **지금 스냅샷의 VM 칸으로 맞춰** 불일치를 다시 본다(`osStore.withLiveMeta` · `getOsResults({ snap })` · `osSummary(keep, snap)` — 판정은 입력별 기억).
  ③ 데모 vCenter 거부는 스냅샷의 vCenter(이름 · mock 표지)로 — `isMockVcenter({ id })` 는 이름이 없어 늘 거짓이었다(curuser 수신에도 같은 꼴이 남아 있다 — 기존 결함 · 이 단계 범위 밖).
  ④ 다른 엣지가 인벤토리를 올리는 vCenter 는 **토큰 종류와 무관하게** 거부(공유 토큰 엣지가 남의 위임 vCenter 결과를 덮었다). ⚠ 반증 2회차 A1 정정: 처음에는 등록부 `remoteAgent` 로 봤는데 **등록부는 그 칸을 저장하지 않는다**(`vcenter/registry.js normalize`) — 시험이 vcenters.json 에 그 칸을 손으로 써서 놓쳤다. 소유는 중앙 인벤토리 캐시(`listInventory` — TOFU · 관리자 지정) 하나로 본다.
  ⑤ 시계가 앞선 엣지의 같은 결과(자르기 전 원본이 같음)는 다시 쓰지 않는다(원본 열쇠는 중앙 메모리 · 상한 2만). ⑥ 요청 상한(5,000)을 넘은 레코드는 세어 응답 · 상태에(`overLimit`).
  ⑦ 엣지는 중앙이 반영하지 않은 수(스냅샷에 없는 VM · 시각 자름 · 상한 초과)를 자기 상태(`last.central`)와 콘솔에 남긴다. ⑧ 화면의 '수신 없음' 기준은 엣지가 알려 준 전체 전송 주기 × 3(기본 3시간보다 길 때).
  ⑨ 좁히기의 REST 판정도 `vcSource.restCollected` 한 벌 · vCenter 는 Map 으로 한 번.
- **반증(D) 반영**: ① 지금 보고(또는 그 뒤 저장 보고)가 확실하지 않아 옛 기준점을 쓴 VM 은 Tools 로 '덮인' 것이 아니다(`toolsCoversVm` 이 `newerUnsure` 를 본다 — 제자리 업그레이드 뒤 옛 기준점이 게스트 조회를 영구히 막았다).
  ② 판정 코어가 모르는 배포판은 '설정값과 다름' 을 **단정하지 않는다**(비교 못 함으로 센다). 1회차에 '이름 있는 Linux + 특정 배포판 설정값 = 다름' 을 넣었다가 2회차 반증으로 되돌렸다 —
  RHCOS(RHEL 설정) · SLED(SUSE 15 설정) · OEL5 redhat-release · 이름이 'Linux' 뿐인 보고가 거짓 '다름' 이 됐다. 분류 못 한 이름에도 '설정값과 다름 · 비교 못 함' 수를 센다(합계 표 = 목록 칩) ·
  종류 이름에 'v3.19' 같은 판 표기를 섞지 않는다('V10'(Kylin)은 2단계 결정대로 남긴다).
  ③ 엣지 상태의 수에 상한(넘으면 모름) · 거부 vCenter id 는 64자 · 300자 넘는 VM id 는 잘라 받지 않고 버림 · 엣지 목록 상한은 가장 오래 소식 없는 엣지부터 밀어냄 ·
  엣지 자기 설정 파일을 못 읽으면 pull 상태가 그 사실을 말함 · 엣지 줄은 아무 곳에서나 줄바꿈(긴 URL 오류가 400px 에서 페이지를 넘겼다).
  ④ push 를 끄면(`AGENT_PUSH_OSSCAN=false`) 설정 pull 도 꺼진다 — 그때 지금 설정이 **중앙 배포값**(`centralManaged`)이면 기동 때 주기 조회를 끈다(`releaseCentralOsScan` — 2회차 B5:
  결과를 보고하지 않는 엣지가 마지막 중앙 설정으로 게스트에 계속 로그인했고 중앙은 끌 수 없었다). 그 엣지에서 직접 저장한 값은 로컬 설정이라 건드리지 않는다.
  ⑤ (2회차) 지금 · 그 뒤 보고가 불확실해(__VER__ 부터는 보고가 **끊긴** VM 도) 옛 기준점을 쓰는 VM 은 게스트 조회 결과가 **기준점보다 새롭고 확실하면** 그것을 쓴다(조회는 하고 화면은 옛 기준점이던 어긋남 — B1 의 나머지 절반) ·
  시계가 앞선 엣지의 원본 기억 열쇠는 정제한 수만(원본 글자 → 메모리 누적) · 그 기록이 지금 있을 때만 건너뛴다(정리 뒤 되살림) · 정제에서 버린 수(`invalid`)를 센다.
  ⑥ (3회차) 스캔 기록 쓰기도 `centralManaged` 를 싣는다(`rawSettings` — 지워지면 push 를 끈 엣지가 거둬들이지 못했다) · 거부 사유 표는 청크를 거듭해도 50개 ·
  보고 없는 엣지에 꺼 두었거나 점검 중인 위임 vCenter 는 넣지 않는다 · 게스트 출처 문구는 'Tools 로 확인되지 않음'(불완전한 보고 대신 더 새 게스트 결과를 쓴 VM 도 있다) ·
  소유 엣지 안내는 실제 경로(POST /api/admin/central/inventory/owner — 화면 메뉴는 없음)로.
  남긴 것(문서화): DB 를 못 쓰는 JSON 모드에서는 재시작 뒤 VM 열쇠가 비어 `guestOsOf` 의 uuid 대조가 꺼진다(한쪽이 uuid 를 모르면 막지 않는 규칙의 범위).
- 시험: `realOs373`(D1~D9 — 판정 · 불일치 · 읽을 때 맞춤 · 원문 순서 · 출처 수 · guestOsOf · toolsCoversVm · 데모 스캔 · 분류 못 한 이름의 비교 못 함 셈) · `realOs373edge`(E1~E12 — **실제 centralRouter** 수신 · 설정 배포 · 가짜 중앙으로 pull/push 진입 함수 호출 · 보고 없는 엣지) ·
  변이 1부 14/14 · 엣지 경로 15/15(생존 3종은 시험 보강 뒤 잡힘) · 5축 반영 8/8 · 반증 반영 9/9(생존 1종은 시험 보강 뒤 잡힘) · 반증 2회차 반영 8/8(생존 1종은 시험 보강 뒤 잡힘) · 반증 3회차 반영 3/3.
- **남긴 것**: 엣지 상태는 메모리라 중앙 재시작 뒤 최대 1시간 '보고 없는 엣지' 로 보인다(문구가 그 가능성을 말한다). 엣지 판이 낮으면 그 법인 VM 은 Tools 보고가 없을 때 '확인 안 됨' 으로 남는다(중앙은 site vCenter 에 로그인하지 않는다 — 바꾸지 않는다).


### (v3.80.0 추가) 실제 OS · VM 성격 수동 지정(설계 `docs/design/real-os-nature/README.md` · 시안 컨펌 2026-12-06 '모두 제안대로' — 결정 ①~⑥)

- **판정 한 벌**: `inventory/vmNature.js decideNature` · `natureOfVm` — 자동 판정(제품 정보 `vm.gos.vapp` · 저장소 `vapp_*`) + 수동 지정(앞선다 · 양방향 — 결정 ①).
  Summary 합계(`osActual.buildOsActual`) · VM 목록(`buildOsActualVms`) · 점검 카드(`osProbe.buildOsProbe`)가 이것만 부른다 — 예전에는 두 곳이 따로 `!!vapp` 를 봤다.
  `pickVmOs` 의 `appliance` 는 **자동 판정만**이다(그 결과는 스냅샷 기억 `pickMemoFor` 에 들어간다 — 지정은 저장 즉시 바뀌므로 섞지 않는다). 새 소비처도 `natureOfVm` 을 쓸 것.
- **열쇠** = vCenter id + instanceUuid(결정 ⑤). REST 로 받는 vCenter · 'vm:' 자리표시 · 모양이 다른 값은 지정할 수 없다(`natureUuidOf` · 목록 줄 `noKey` · 쓰기 400 'no-key').
- **저장**: `CONFIG_DIR/vm-nature-manual.json`(결정 ④) — os-inventory.db 에 두지 않는다(수집 데이터라 백업 밖 · 지정은 다시 모을 수 없는 사람의 결정).
  읽기 · 세대 · 쓰기는 `util/watchedJsonFile.js` 하나 — 스냅샷 보류(`vmhygiene/holds.js`)에서 떼어 냈고 보류도 이것을 쓴다(r3770o ~ s 의 규칙: 못 읽음은 직전 목록 · 쓰기 503 ·
  밖에서 고친 파일도 세대 · 막 바뀐 파일은 stat 서명을 믿지 않음 · 목록과 세대는 같은 읽기). 규칙을 고치면 이 파일 하나만 고친다. 같은 열쇠가 두 번이면 앞의 것.
- **판(rev)** = 쓰기마다 오르는 번호(항목의 `rev` · 파일 머리 `lastRev`) — **시각이 아니다**. 새 판은 `issueRev` — 지금 · 이 프로세스가 낸 마지막 판 · 파일의 `lastRev` · 대상 VM 의 지금 판보다 크게
  (같은 밀리초 지우고 다시 지정 · 재시작 뒤 벽시계가 뒤로 감 — ABA). 판이 없는 항목(손으로 적은 파일)은 max(지정 시각, 다시 확인한 시각)을 판으로 본다(`vmNature.natureRevOf`) ·
  판은 2^52 미만만 받는다(손으로 적은 거대한 값에 +1 을 거듭해도 같은 수가 되지 않게 — `natureRevNum`). `at` · `reviewedAt` 은 늘 **실제 시각**(화면 날짜 · 기한 · OS 바뀜의 기준 = `natureBaseOf`).
  (정정 — 1 · 2회차는 판 = max(at, reviewedAt) 로 한 칸이었다. 2회차에 파일 `lastRev` 를 판에 더하면서 '손으로 먼 미래를 적었으면 하루 뒤까지만 믿는다' 고 시한을 둬
  새 지정의 시각이 최대 24시간 미래로 적히고 그 창의 OS 주 버전 변경을 '다시 확인' 으로 잡지 못했다 — 반증 E 2회차 N3 재현. 시한으로 땜질하지 않고 판과 시각을 나눴다 · 시험 F10.)
  **목록 전체의 최댓값을 보지 않는다** — 손으로 고친 파일에 미래 시각이 하나 있으면 모든 새 지정이 그 미래로 밀렸다(시험 N2c — 구현 중 찾은 결함).
- **쓰기**(`routes/api/guestOsNature.js`): 관리자(`requireRole('admin')`) + `tools` · VM 마다 조회 밖 404 → 쓰기 밖 403(`resolveTargets`) — **하나라도 걸리면 아무것도 바꾸지 않는다** ·
  대상 모양만 범위 판정 전(165회차) · 판이 다르면 409 'nature-changed' · 못 읽음 503 'natureUnreadable' · 엣지 포탈 409 'central-only'(설계 §6 — 기록기와 같은 `osOnEdge`) ·
  사유 필수(되돌리기 제외 — 지웠던 지정의 사유가 감사에) · 감사는 VM 마다 한 줄(`os.nature` · `logAuditMany`). 핸들러 안 범위 판정이라 `archScan ROUTE_GATE_ALLOW` 에 사유와 함께 적었다.
- **응답 캐시**: `/tools/guest-os/actual-vms` 열쇠 = 범위 서명 | 관리자 판본 + 쓰기 범위 서명(줄의 `ro` · 지정자 · 사유가 계정마다 다르다) · `genKey` 지정 세대. `/summary/os-actual` 도 `genKey`.
- **기한 없음 + '다시 확인'**(결정 ③): 성격은 사실 기록이라 기한이 지나 저절로 풀리면 같은 경고가 되살아나 재지정만 반복된다(사용자 결정 2026-12-06).
  루트 규칙 '보류에는 반드시 시한' 의 예외는 **이 지정 하나**다 — 새 '억제 · 보류' 기능에 일반화하지 말 것. 대신 낡았을 수 있는 지정을 알린다(`inventory/natureView.js`):
  지정 · 확인 뒤 OS **종류 · 주 버전**이 바뀜(`vm_os_change` 판정 열쇠 — 마이너 · 서비스 팩 · 패치는 아님) · 1년 넘음. 저장소를 못 열면 '바뀌지 않음' 으로 말하지 않는다(`osChangeUnread`).
- **정리 대상은 표시만**: 자동 판정과 같아짐 · VM 없음(**다 읽은 vCenter** — 기록기 정리와 같은 `osStore.pruneScopeOf` · REST 제외) · vCenter 가 등록에서 빠짐. 자동으로 지우지 않는다.
  다 읽지 못한 vCenter 에서 VM 이 안 보이면 '확인 못 함'(`present: null`).
- **점검 JSON 판 18**: `natureManual`(수만 — 이름 · 사유 · 지정자는 싣지 않는다). 점검 카드의 수는 **지금 들어온 Tools 보고 VM 만**이라 Summary(저장 판정 · 게스트 조회 포함)와 다를 수 있다(모집단이 다르다 — 결함 아님).
- **웹**: 쓰기 결과 판정은 `web/src/writeOutcome.js` 한 벌(스냅샷 보류 `snapText.holdOutcome · holdWrite` 도 이것을 쓴다 — 코드 글자만 다르다) ·
  **미리 보기는 서버가 계산한다**(`POST /tools/guest-os/nature/preview` — 지금 지정 · 바꾼 지정으로 `buildOsActual` 을 두 번 · 읽기성 POST · 관리자 · 조회 밖 404).
  (정정 — 1회차는 웹 `naturePreview` 가 고른 줄만 세고 규칙 문서에 '서버 합계와 대조한다' 고 적었다. 다른 VM 의 '최신 마이너 아님' 판정 변화(함대 최신 마이너는 어플라이언스를 뺀 VM 으로 정한다)를
  놓쳐 미리 보기 0 · 실제 +3 이었다 — 5축 M2 · 반증 E A5 재현. 웹이 판정을 흉내 내지 않게 서버 한 벌로 옮겼다 · 웹은 전후 차이를 글로만 만든다 `previewText`) ·
  조사는 '(으)로' 를 쓰지 않는다(`NATURE_TO`) · 배지는 낱말 중간에서 끊지 않는다 · '수동 지정' 보기에서도 칩 수는 새로 받는다(`limit: 1` — 저장 직후 칩이 옛 수였다 · Chromium 확인).
- **2회차(5축 점검 · 반증 E 반영)**:
  ① VM 목록의 **성격 필터가 아무것도 거르지 않았다** — 판정 결과에 `nat` 이름을 붙여 필터 값(`nat`)을 가렸다(서버 eslint 에 no-shadow 가 없다 · 시험 S3 는 수만 봐서 놓쳤다) → 이름 `nv` · 시험 F1 이 목록 줄 집합 · 칩 수 = Summary 를 단언한다.
  ② 지정 파일 **못 읽음 · 손상**을 Summary · VM 목록 · 점검 카드 · 지정 목록이 싣고 화면이 배너로 알린다(`natureUnreadable` · `natureCorrupt` — 조용히 세지 않는다) ·
     세대 조각 `natureGenKey` 에 못 읽음 · 손상을 넣어 상태 전이가 응답 캐시에 남지 않게 · 손상 보존은 원본을 **옮기므로** '없음' 으로 풀지 않고 저장 · 정상 읽기에서만 푼다(`watchedJsonFile.corrupt`).
     (정정 — 그 표지는 메모리 값이라 **재시작하면 사라졌다**(자동 업그레이드마다 재시작 — 반증 E 2회차 N2 재현). 3회차: '없음' 인데 옆에 `<이름>.corrupt.*` 보존 파일이 있으면 손상으로 본다.)
  ③ '수동 지정' 칩 수 = **지정 수**(`natureTotal` — VM 이 인벤토리에서 사라진 지정도) · 있으면 늘 보인다(VM 이 모두 사라지면 칩이 숨어 지정 목록에 갈 길이 없었다) · 지정 목록에서 바꾸면 칩 수도 다시 받는다.
  ④ 화면이 본 VM 과 지금 그 VM id 의 VM 이 다르면 409(목록 줄에 고유 ID — 관리자 판본만 · moref 재사용) · 같은 vCenter 에 고유 ID 가 겹친 VM 은 지정을 붙이지 않고(`natureDupKeys` — 세 집계)
     지정할 수도 없다(400 'dup-key') · 상한(3,000)을 넘는 파일은 쓰기를 거절한다(409 'nature-over-limit' — 잘린 목록으로 쓰면 넘친 지정이 지워졌다) ·
     판은 파일의 `lastRev` 보다도 크게(재시작 뒤 벽시계가 뒤로 가도 지운 지정의 판과 겹치지 않게) · 고유 ID 를 이번에 못 읽은 VM 은 '없음' 이 아니라 '확인 못 함'(`uuidUnread`).
  ⑤ 지정 목록 응답 캐시(`memoJson` — 범위 · 관리자 판본 + 쓰기 범위 · 엣지 · `natureGenKey`) · 기한은 API 값(`reviewAfterDays` — 화면에 '1년' 을 박지 않는다) ·
     다시 받기가 실패해도 저장 잠금을 푼다 · 받지 않은 거절 중 403 · 503 · 고유 ID 400 은 목록만 다시 받는다 · 누르는 곳 44px · 문구(조사 · '제품 정보로 판정' 으로 통일).
- **3 · 4회차(5축 2회차 · 반증 2회차 반영)**:
  ① 미리 보기 POST 는 감사 제외(`AUDIT_SKIP` — 저장 0 · 성격을 고를 때마다 부른다).
  ② 지정 목록도 겹친 고유 ID 를 '정상' 이라 하지 않는다(`why: dupKey` · 확인 못 함) · VM 목록 줄은 `noKey` 와 `dupKey` 를 나눈다(이유 글이 다르다) ·
     겹친 지정의 **지우기 · 다시 확인은 받는다**(VM 이 아니라 지정(열쇠)에 하는 쓰기 — 지정한 뒤 겹치면 화면에서 치울 길이 없었다 · 반증 E 2회차 N1 · `allowDup`). 새 지정만 400 'dup-key'.
  ③ 손상 표지가 재시작에도 남는다(위 정정) · 처음부터 못 읽었는지는 서버가 안다(`natureNeverRead` — 웹이 '한 번도 읽지 못했으면' 으로 추정해 말하지 않는다).
     **기동 뒤 한 번도 못 읽으면 지정 수를 모른다** — Summary `natureReview` · `support.manual`, VM 목록 `natureTotal`, 점검 카드 `natureManual`, 지정 목록 `total` 을 싣지 않고(null)
     화면은 '—' · 빈 목록 글은 '없음' 이 아니라 '못 읽음'(3회차 Chromium 에서 0 · '수동 지정이 없습니다' 를 봤다 — '못 읽은 값은 0 이 아니다').
  ④ Summary 어플라이언스 칸 아래 줄 '수동 지정 N건 · 다시 확인 M건(지정하거나 확인한 지 1년 넘음)' + '지정 목록' 링크(`#/tools/guestos/manual` — 주소로 여는 보기 · 칩 ↔ 주소 · 뒤로가기) —
     결정 ③ 의 통제를 첫 화면에도. 메모리의 지정 시각만 센다(15초 폴링 경로에 DB 조회 없음 · O(지정 수)). 'OS 가 바뀜' 은 지정 목록에만.
  ⑤ 판과 지정 시각을 나눴다(위 정정 · 반증 E 2회차 N3). 다시 확인 시각은 지금 — 벽시계가 지정 시각보다 뒤면 지정 시각(확인이 지정보다 앞서면 `normNature` 가 버린다).
  ⑥ 미리 보기는 고른 줄의 판도 열쇠로 다시 계산한다(409 · 403 뒤 목록을 다시 받아 남의 지정이 반영된 경우) · 미리 보기가 4xx 면 '저장은 할 수 있습니다' 를 말하지 않는다 ·
     '고유 ID 못 읽음 · 겹침' 사유가 있는 지정에 'vCenter 를 다 읽지 못해' 를 덧붙이지 않는다(그 이유가 아니다 — 2회차 시험이 틀린 글을 고정했다).
- **5회차(반증 E 3회차 반영 — 낮음 · 드묾 4건)**:
  ① 판 상한(2^52)에 닿으면 **거절**한다(409 'nature-rev-exhausted') — 2^52 를 내면 다시 읽을 때 판으로 받지 않아 시각 판으로 떨어지고 ABA 가 다시 통과했다(손으로 고친 lastRev · rev · at 에서만).
     시각(at · reviewedAt)도 상한 아래만 받는다(판 없는 항목은 시각이 판).
  ② 목록 · 표지는 **한 읽기**(`natureState` — map · unreadable · neverRead · corrupt · corruptFile · overLimit)와 표지 한 벌(`natureFlagsOf`). 따로 물으면 그 사이 30초 재읽기가 끼어
     '표지 없음 + 빈 목록으로 센 수' 가 한 응답에 나갔다. 라우트에 `natureFileState` 를 다시 부르지 말 것(시험 F11 이 소스로 막는다).
  ③ 손상 표지는 파일이 없을 때 **읽을 때마다** 옆의 보존 파일로 판정 — 지우면 풀린다(오래된 보존 파일 하나가 표지를 영원히 켰다) · 응답에 가장 새 보존 파일 `{ name, at }` →
     배너가 이름 · 날짜를 보인다(지울 파일을 알게). 이 확인은 `makeWatchedJsonFile({ corruptSibling: true })` — 지정 파일만 켠다(보류는 폴더를 훑지 않는다).
  ④ Summary 의 지정 수 = 칩(`natureTotal`)과 같은 집합(범위 안 전부 · 요청이 vCenter 를 좁히면 그 vCenter 만 — 등록에서 빠진 vCenter 의 지정이 빠져 링크를 따라간 목록과 수가 달랐다) ·
     지정 목록의 파일 상태 배너는 숫자 칸 **위**(400px 에서 '—' 칸 넷이 이유보다 먼저 보였다).
- **6회차(반증 E 4회차 반영 — 낮음 5건)**:
  ① Summary 의 '좁힘' 은 **요청 쿼리로** 본다 — 고른 vCenter(`vcenterPickOf` — 빠진 vCenter 를 고른 것도) · 지역 · 이름 필터면 맞는 지금 있는 vCenter 만. vCenter 수 비교는 '지금 있는 vCenter 전부' 를 고른 요청을 좁히지 않은 것으로 봤다.
  ② 보존 파일은 보존이 만드는 이름(`<이름>.corrupt.<ms>` — `atomicWrite.corruptBackupPath`)의 **일반 파일만**(관리자가 만든 '…corrupt-archive' 폴더 · 줄바꿈 · 태그가 든 이름을 표지로 보지 않는다) ·
     배너 날짜는 이름의 ms(보존한 시각 — 수정 시각은 손상된 내용이 마지막으로 쓰인 날이라 몇 달 앞일 수 있다).
  ③ 읽을 수 없는 항목(모양 · 시각 상한 밖) · 같은 VM 을 두 번 적은 항목은 판정에서 빼되 **표지(`natureDropped` · 목록 `dropped`)를 달고 쓰기를 거절**(409 'nature-dropped-items') —
     저장하면 그 항목이 파일에서 지워졌다(손으로 적은 항목의 조용한 소실 · 상한 넘침과 같은 규칙).
  ④ 상한 넘침 · 읽을 수 없는 항목 배너는 **네 화면 한 벌**(`natureFileIssueText` — Summary · 점검 카드 · VM 목록 · 지정 목록). Summary · 점검 카드는 표지를 받고도 그리지 않았다.
     점검 JSON(판 18)에 `natureCorruptFile` · `natureOverLimit` · `natureDropped` 칸이 붙는다(판 18 은 이 릴리스에서 처음 나가므로 번호를 올리지 않는다).
- **7회차(반증 E 5회차 반영 — 손으로 고친 파일에서만 생기는 낮음 2건)**:
  ① 열쇠 칸(vcenterId · uuid)은 **자르지 않는다** — 넘으면 읽을 수 없는 항목(쓰기 거절). 잘라 맞추면 다른 VM 의 열쇠가 됐다(64자 넘는 uuid).
     값을 버리거나 자른 항목(긴 글 · 지정보다 앞선 확인 시각 · 모르는 칸 · 받지 않은 rev · 일반 VM 의 제품 이름)은 `natureAltered` · 목록 `altered` 로 세어 알린다 —
     쓰기는 막지 않는다(부가 칸뿐 · 다음 저장 때 파일도 그렇게 바뀐다고 배너가 말한다). 포탈이 쓴 항목은 바꿔 읽지 않는다(거짓 표지 없음 — 시험 F13).
  ② 보존 파일 이름의 ms 가 2000년 ~ 지금(+1일) 밖이면 보존 파일이 아니다(1970 · 2255 로 보이고 미래 이름이 진짜 보존 파일을 가렸다) — 8회차에 정정(날짜만 비운다).
- **8회차(반증 E 6회차 반영 — 낮음 3건)**: 다시 확인 항목도 지정과 같은 정규화(`normNature`)를 거쳐 쓴다(확인자 이름을 자르지 않아 128자 넘는 AD 계정이면 다음 읽기에 '고쳐 읽음' 거짓 표지) ·
  항목 문제 경고는 상태가 바뀔 때만 콘솔에(30초 재확인마다 같은 줄) · 보존 파일 이름의 ms 가 범위 밖이어도 **표지는 켜고 날짜만 비운다**(보존 때 시계가 1970 · 하루 넘게 빠름이어도 진짜 보존 파일이다 —
  7회차의 '범위 밖은 보존 파일이 아니다' 를 정정) · 범위 안의 보존 파일이 있으면 그것을 고른다.
  9회차(반증 E 7회차 V-1): 경고 열쇠는 파일 없음 · 손상에서 되돌리고 문제 항목의 자리를 넣는다(같은 문제로 돌아오거나 수는 같고 다른 항목이면 다시 알린다).
  변이 2/2 — 처음 0/2: 시험이 단계마다 `_resetNaturesForTest` 를 불러 경고 열쇠까지 비워 아무것도 보지 않았다(초기화 없이 파일 변경으로 다시 읽게 고쳤다).
- 시험: `vmNature380`(N1 ~ N5b · N2b · N2c · F1 ~ F13 — 판정 · 저장 · 세 집계 · 라우트 · 지정 목록 · 2 ~ 8회차 반영) · 웹 `guestOsNature.test.jsx`(쓰기 판정 · 본문 · 미리 보기 글 · 칩 · 그림 · 배너 글 · Summary 줄) ·
  변이 1회차 31/31 · 2회차 19/19 · 3회차 20/20(처음 19/20 — '다시 확인함' 한 지정의 기한 기준을 시험이 덮지 않아 보강) · 4회차 18/18 ·
  5회차 11/12(살아남은 1건은 동치 변이 — `neverRead` 의 '못 읽음일 때만' 조건: natureState 가 늘 먼저 읽으므로 읽은 적 없음 ⇒ 못 읽음) ·
  6회차 11/12(살아남은 1건은 동치 변이 — 배너 수의 numOrNull ↔ Number: 비교가 '> 0' 이라 '' · null 이 0 이 돼도 그리지 않는다) · 7회차 11/11 · 8회차 5/5(처음 4/5 — 다음 쓰기가 다시 정규화해 다시 확인의 결함을 가린 시험 순서를 고쳤다) ·
  보류 시험 9개 파일 그대로 통과(반증 E 가 옛 holds.js 와 새 holds.js 에 같은 조작열을 넣어 출력이 같음을 확인 · writeOutcome 판정도 같음).
- **남긴 것(타협)**: 저장 뒤 목록 다시 받기 약 1.8초(5,991대 목록 약 3MB를 받아 그리는 시간 — 서버 응답은 65ms · 기존 목록과 같은 비용) ·
  미리 보기 요청 하나가 `buildOsActual` 을 두 번 돈다(6천 VM 에 약 100~200ms 동기 · 관리자가 고를 때만 · 250ms 뒤 한 번 — 조각 양보 없음) ·
  지정 목록의 OS 바뀜 · 마지막으로 본 날은 응답 캐시 동안(같은 스냅샷 · 최대 12초) 늦게 보일 수 있다 · 기동 때 지정 파일을 못 읽으면 빈 목록으로 판정한다(표지로 알리고 수는 '—') ·
  Summary 의 '다시 확인' 수는 '1년 넘음' 만이다 — 'OS 가 바뀜' 은 지정 목록에서만 센다(15초 폴링 경로에 이력 조회를 더하지 않으려고. 정정 — 2회차까지 이 줄은 'Summary 에 다시 확인 수 · 링크를 넣지 않았다' 였다 · 3회차에 넣었다) ·
  지정 목록은 지정마다 OS 변경 이력을 묻는다(`osChangesByKey` — 지정 수만큼 · 마운트 1회 + 버튼이라 그대로 둠. 이 목록을 주기 조회로 바꾸면 한 번에 묻는 질의로 바꿀 것) ·
  관리자 판본 VM 목록 줄에 고유 ID(`uuid`)를 실어 응답이 커졌다(줄마다 약 46바이트 — 5,991대 목록 약 3MB 기준 약 9%, 계산값 · 실측 아님) ·
  엣지 포탈 화면에는 지정이 반영되지 않는다(설계 §6) · 제품 단위 규칙 없음(결정 ⑥) · 옛 웹 번들(고유 ID 를 보내지 않음)은 moref 재사용 대조를 받지 못한다(같은 포탈이 웹을 내보내므로 새로 고칠 때까지만) ·
  기동 뒤 지정 파일을 한 번도 못 읽으면 Summary 의 지원 상태 · 어플라이언스 수는 **자동 판정만으로** 그린다(배너로 알리고 수동 지정 수만 '—' — 숫자 전체를 숨기면 설정 파일 하나로 Summary OS 칸 전체가 빈다 · 반증 E 3회차 R-4 판단) ·
  (정정 — 5회차에 '손상 배너의 날짜는 보존 파일의 수정 시각' 이라고 남겼던 것은 6회차에 이름의 ms(보존한 시각)로 바꿨다) ·
  **별건(이 릴리스 밖 · 다음 점검 후보)**: `routes/api/shared.js parseVcenterIds` 가 고른 id 수를 스냅샷 vCenter 수로 자른다 — 고른 목록에 등록에서 빠진 vCenter 가 앞에 있으면
  지금 있는 vCenter 하나가 조용히 빠진다(반증 E 5회차 T-2 재현 · 이번 변경 전부터 · 여러 라우트 공용이라 이 릴리스에서 고치지 않았다) ·
  좁힌 Summary(지역 · 이름 · 허브 범위)의 '지정 목록' 링크는 그 범위를 넘기지 않는다(칩 · 지정 목록에는 그 필터가 없다 — 수가 다르게 보일 수 있다).
- **디버깅(v3.86.2 · 2026-12-08 사용자 '디버깅' — 방식 '전체' · 코드 · 시험 표지는 v3.86.1: 다른 세션이 v3.86.1 을 먼저 내 번호만 올렸다)**: 목 서버 셋(관리자 · 인증 켬 + 범위 관리자 · 쓰기 제한 관리자 · 운영자 · viewer · 데모 · 법인 엣지)과
  Chromium 1440 · 400 세 라운드 · API 경계값(25가지) · 동시 쓰기로 돌렸다. 찾아 고친 것:
  ① '모두 선택'(5,991대 — 상한 500 넘음)에서도 미리 보기를 보내 400 을 받고 같은 안내가 두 번 보였다 → 상한을 넘으면 부르지 않는다(안내 하나 · 앞 가운뎃점 없음).
  ② 지정 칸을 연 채 다른 사람이 바꾸면(409) 위 알림과 칸 안 오류가 비슷한 말로 두 번 → 목록을 다시 받는 결과(판이 바뀜 · 대상 없음 · 결과 모름)는 위 알림 하나(결과 모름은 원인을 덧붙임) ·
     받지 않은 거절(400 · 403 · 503)만 칸 안에.
  ③ API 로 사유 250자 · 제품 이름 150자를 보내면 200 으로 받고 200 · 100자로 **잘라** 저장했다(감사 기록도 잘림) → 400 field(화면은 입력 칸 상한이 있어 이 경로로 가지 않는다).
  ④ 법인 엣지 포탈: 고르기가 없는데 이유가 어디에도 없고, 지정 목록이 '줄을 골라 지정합니다' 라고 안내했다 → VM 목록(`natureEdge`) · 지정 목록(`central:false`)에 엣지 안내 ·
     빈 목록 글은 '중앙 포탈에서 지정합니다'. 지정할 수 없는 계정(운영자 · 데모)의 빈 목록 글에서도 고르는 법을 빼고 '수동 지정이 없습니다.' 만.
  결함 아님(확인): 범위 관리자는 자기 vCenter 지정만 · 쓰기 제한 계정은 쓰기 밖 vCenter 줄 · 지정이 잠김 · 운영자 · 데모는 고르기 · 사유 · 지정자 칸 없음 · viewer 는 도구 권한 안내 ·
  CSV(BOM · 머리 · 수식 가드)는 `data.csv` 권한만 · 상태 칩(다시 확인 · 정리 대상) · Summary 줄 · 링크 · 동시 쓰기(하나 200 · 하나 409) · VM 고유 ID 는 `/api/vms` 에서도 운영자에게 보이는 값이라 지정 목록에 실려도 새 노출이 아니다.
  관찰(이 기능 밖 · 고치지 않음): 데모 계정의 '실제 OS 확인' 점검 카드는 권한 안내가 정상으로 나오지만 'JSON 내려받기' 단추가 눌리는 모양이다.
  ⑤ (반증 X-1) 409 알림이 남은 채 같은 칸에서 다시 저장하다 받지 않은 거절(400)이 나면 두 글이 함께 보였다 → 저장을 누르면 위 알림을 비운다(`NaturePanel onSubmit`).
  반증 1회(①~⑤ 막힘 · 화면 입력 칸 maxLength 와 서버가 같은 UTF-16 단위로 센다 — 이모지 · 결합 문자 · 전각 공백까지 확인 · 엣지 여부는 프로세스 동안 바뀌지 않아 응답 캐시에 섞이지 않는다).
  시험 `vmNature380` G1 · 웹 `guestOsNatureDbg.test.jsx`(훅 흉내 — 미리 보기 효과 · 저장 결과 · 엣지 · 빈 목록 글 · 알림 비우기) · 변이 10/10 + 2/2.
- **디버깅 반복(__VER__ · 2026-12-23 사용자 '버그 안나올때까지 디버깅' — 방식 '전체 · 반복')**: 회차마다 렌즈 6(관리자 화면 · 권한 · 범위 · 파일 · 엣지 · API 동시성 · 코드 읽기 · 화면 통합)이
  목 서버(인증 켬 · 5계정 · 엣지)와 Chromium 1440 · 400 으로 찾고, 렌즈마다 반증 1인이 재현해 확정 · 기각하고, 비평가가 다음 회차 시나리오를 낸다. 확정 0 인 회차까지 돈다.
  **1회차**(찾음 31 · 확정 30 · 기각 1 — 시스템 VM 자동 판정 표시는 설계 README 대로) — 기능 결함 26건을 고쳤다:
  ① Summary '다시 확인 N건(1년 넘음)' 과 지정 목록 '다시 확인' 수가 달랐다(목록은 정리 대상이 먼저) → Summary 도 지정 목록과 **같은 판정**(`natureView.naturePresenceOf` · `natureVmIndex` —
     자동 판정과 같음은 `buildOsActual` `natureSameOut`)으로 정리 대상을 빼고 센다(글은 시안 그대로 — 처음엔 글을 '1년 넘은 지정 N건' 으로 바꿨다가 시안 임의 변경이라 되돌렸다 · 정정).
     (정정 — 2회차: 지정 목록 두 칸을 '판정을 바꾼 지정만' 으로 고친 것도 시안 임의 변경이었다. 시안 ② 는 성격별 **전체**(12 + 5 = 전체 17)라 되돌렸다 — 차이는 Summary 배너가 말한다.)
  ② 감사 줄 날짜가 UTC(KST 00~09시 지정이 전날) → `util/dayKey.js`. ③ 감사 대상 이름이 지정 때 이름 → 지금 인벤토리 이름 + '지정 때 이름 X' · 다시 확인이 VM id · 이름을 새로 적는다.
  ④ 사유 · 제품 이름이 0폭 문자 · 결합 문자 · 제어 문자만이어도 200 → `util/visibleText.js`(웹 `web/src/visibleText.js` — 시험 G1 이 같은 입력으로 대조) 400 field · 화면도 잠그고 이유를 말한다.
  ⑤ 판 전제 0 · 소수 · 2^52 이상을 '다른 사람이 바꿨습니다' 409 로 답했다 → `natureRevNum` 으로 400. ⑥ 손으로 적은 큰 판에 한 번 쓴 뒤 파일을 바로잡아도 재시작 전까지 '판 상한' 409 →
  다시 읽을 때 마지막 발급 판을 파일의 최대 판으로 내린다(내리기만). ⑦ 범위 관리자에게 범위 밖 항목 문제의 **수**와 '파일을 고치세요' 가 나갔다 → `natureFlagsOf(st, allowed)`(범위 안 수만 ·
  저장을 막는 범위 밖 문제는 `natureIssueElsewhere` 표지) · 저장 거절 사유도 수 없이 '전체 범위 관리자에게 알리세요'. ⑧ 법인 엣지가 로컬 지정 파일을 판정에 쓰면서 배너는 '반영되지 않음' →
  엣지에서는 빈 목록 + `natureEdgeIgnored`(수) 배너. ⑨ 제자리에서 천천히 쓰는 파일(반쯤 쓴 글)을 손상으로 **옮겼다** → 막 바뀐 파일(서명 창 안)의 파싱 실패는 못 읽음으로만(옮기지 않음 ·
  쓰기 거절) · 창이 지나도 깨져 있으면 그때 보존(`watchedJsonFile` `racyParse` — 지정만 켠다) · 파일 시각이 Date.now 보다 1ms 안쪽 미래(ns 정밀도)인 것도 '막 바뀜'(창 0 이면 없음).
  ⑩ 보존 파일이 심볼릭 링크면 표지가 꺼졌다 → 링크도 보존 파일(폴더는 아님). ⑪ **정정**: v3.80 은 '쓰기 · 정상 읽기는 표지를 푼다 · 새로 저장하면 풀린다' 고 적었다 — 손상 위에 저장하면
  200 으로 끝나고 표지가 지워져 앞의 지정이 사라진 사실이 어디에도 남지 않았다. 이제 **보존 파일이 남아 있는 동안** 표지가 켜져 있고(정상 읽기 · 저장 뒤에도) 글은 '확인한 뒤 지우면 사라진다'.
  ⑫ Windows 10 · 11 기능 업데이트(21H2 → 22H2)를 주 버전 바뀜으로 읽어 해마다 '다시 확인' · 서버 '2012' ↔ '2012 R2' · 옛 윈도 '8' ↔ '8.1' 은 같게 읽었다 → `natureView.labelMajor` 가
  `OS_KINDS.unit` 으로(feature: LTSC · LTSB 채널만 · release · 옛 윈도: 판 이름 전체). ⑬ Summary · 점검 카드 '수동 지정 수' 가 자동 판정과 같은 지정까지 세어 '제품 정보로 판정 N' 이 줄고
  '제품 정보가 있지만 넣음' 이 거짓 → 판정을 바꾼 지정만(`!nat.same`). ⑭ VM id 재사용(409)이 '다른 사람이 바꿨습니다' 로 보였다 → 코드 `nature-vm-changed`(서버 사유 그대로 · 목록 다시 받기).
  화면: ⑮ 고른 종류가 다른 조건 때문에 선택지에서 빠지면 '종류 전체' 로 보이는데 걸러졌다 → '<종류> (0)' 선택지 유지. ⑯ 되돌리기 단추 수가 지정 없는 줄까지 · 잠긴 이유 없음.
  ⑰ 지정 목록 409 · 404 글이 서버 원문(고른 나머지도 안 바뀐 사실 · 목록을 다시 받은 사실 없음) → VM 목록 지정 칸과 같은 글 한 벌. ⑱ 상태 정렬이 영문 키 순 → 심각도 순.
  ⑲ 400px 지정 칸 두 입력의 격자 'span 2' 가 0px 숨은 열 → 줄바꿈 묶음. ⑳ 시스템 VM 을 일반 VM 으로 지정하면 지정한 성격이 안 보였다 → '일반 VM 으로 지정'.
  ㉑ 저장이 403 으로 거절되고 목록을 다시 받아 고른 줄이 모두 잠기면 칸이 닫히며 사유가 사라졌다(무음) → `onRefused` 로 위 알림(칸이 열려 있으면 칸 안에만).
  ㉒ 고를 수 없는 계정에게도 '고른 것 다시 확인함' 으로 하라고 안내 → 쓸 수 있을 때만. ㉓ 지정 3천 건을 한 번에 그려 1~2초 멈춤 → 300줄 + 모두 보기.
  ㉔ Summary · 점검 카드는 못 읽음 · 손상 가운데 하나만 그렸다 → `natureFileBanners` 한 벌(네 화면). ㉕ 닫히지 않은 RTL 제어 문자가 든 VM 이름이 지정 칸의 수 글을 뒤집었다 → 이름마다 `<bdi>` · 수는 다른 요소.
  시험 `vmNature380` G1 ~ G10(+ F3 · F6 기대 변경) · 웹 `guestOsNatureDbg.test.jsx` R1 · 변이 40/40.
  **2회차**(찾음 40 · 확정 37 — 그중 1회차 수정이 만든 회귀 9 · 기각 2 · 보류 1) — 회귀가 있어 부분 수정을 멈추고 두 곳을 **구조로** 다시 잡았다:
  (가) 엣지 — 1회차 ⑧ 은 목록만 비우고 감시기는 그대로 돌려 쓰지도 않는 파일의 못 읽음 · 손상(보존 이동) · 항목 문제 배너가 '고치세요 · 다시 지정하세요' 를 말했다 →
     엣지에서는 지정 파일을 **판정 경로에 올리지 않는다**(`natureState` 첫 줄 · `edgeFileInfo` 는 있음 · 건수만 읽고 옮기지 않는다 · 표지는 `natureEdgeIgnored` · `natureEdgeFileUnreadable` 뿐).
  (나) 웹 쓰기 결과 — 결과 글 · 다시 받기가 컴포넌트마다 따로라 저장 중 보기 · 범위를 바꾸면 거절 사유가 사라지고, 다시 받는 동안 옛 판으로 보내 본인 첫 요청 때문에 '다른 사람이 바꿨습니다' →
     `web/src/views/tools/natureWrites.js` 한 벌(판 version 이 두 목록의 조회 열쇠 · 알림은 어느 보기에서든 목록 위 · 새 쓰기 · 칸 열기 · 취소 · 선택 풀기 · 도구를 떠날 때 비움). 두 목록은 이 판의 응답이 오기 전 고르기 · 저장을 잠근다.
  서버: 판 회복은 이 프로세스가 낸 보통 판(2^51 아래) 밑으로 내리지 않는다(1회차 ⑥ 의 ABA 회귀) · 겹친 고유 ID 의 다시 확인 · 되돌리기는 적힌 VM id · 이름 그대로(1회차 ③ 의 회귀) ·
  Ubuntu 는 yy.mm 이 한 판(1회차 ⑫ 보완) · 글자 방향 제어 문자 거절(`visibleText.hasControlChar`) · 손으로 고친 파일에서는 지우고 '고쳐 읽음' · 앞 BOM 허용 · 쓰기 실패는 503 `natureWriteFailed`(결과 모름이 아니다) ·
  저장소(os-inventory.db) 조회가 던지면 그 줄만 '확인 못 함' + `storeUnavailable`(목록 500 이 아니다 · Summary · VM 목록도 `storeReadErrors` 로 같은 표지 · 점검 카드는 4회차에) · 저장소 못 읽음이면 '정상' 이라 하지 않는다 ·
  지정 뒤 변경은 `osChangesSinceByKey`(오래된 순 · 50줄 상한 없음) · 게스트 조회 이력 열쇠('계열|osId|버전')는 `natureView.changeLabels` 가 판정 코어로 다시 읽는다 · 데모로 채운 vCenter · 첫 병합 전 · 미래 시각은
  '확인 못 함'(`futureAt` — 시각은 바로잡지 않는다: v3.80 3·4회차 ⑤ 그대로) · 꺼진 어플라이언스의 저장된 제품 정보는 원문 출처와 관계없이(`osActual.pickVmOs`) · 포탈 DB 화면에 지정 · 보류 파일 설명.
  웹: '보이는 VM / 지정 모두 선택' 은 표가 그린 줄만(STable `onOrder`) · 한 번에 바꿀 수(batchMax)를 넘으면 잠금 · 지정자 칸 줄바꿈 · 제품 · 지정자 · 사유 `<bdi>` · '모두 보기' 44px · 미리 보기 keep-all.
  **시안 맞춤**(사용자 결정 2026-12-23 '시안대로 + 차이 한 줄' · '제안 해석대로'): v3.80 구현이 시안과 다르던 15군데를 시안대로 고쳤다 — Summary 배너 · '자동 판정 N · 수동 지정 M'(링크) · 종류 행 '· 수동 N' ·
  지정 칸 머리 '— 지금 판정' · 미리 보기 문장 · '(선택)' · 성격 필터 '수동 지정만' · 400px 짧은 글(480px 아래) · 안내 글 · 지정 목록 셋째 줄 '지원 종료를 경고에서 뺌' · '— 제품 정보가 생김' · 칸 수 성격별 전체 ·
  점검 카드 '점검 JSON 에는 …' 줄과 JSON 판 19 `natureRev`. 승인받은 해석: 배너의 '그 밖 N건은 판정에 영향 없음(…)' 한 줄(시안에 없음) · 종류 표는 지금 구조(어플라이언스가 배지)라 '왼쪽에' 대신 '지원 상태 수에 포함' ·
  Summary 머리는 '· 수동 지정을 반영한 수' 를 더함 · 점검 카드의 '세 화면의 수가 어긋나지 않습니다' 는 사실과 달라(Tools 보고 VM 만 센다) 넣지 않음 · 400px 표는 가로로 민다.
  시험 `vmNature380` H1 ~ H13 · 웹 `guestOsNatureDbg` D2 · R2 · 시안대로 · 변이 34/34(정정 — 커밋 글과 앞 판의 이 줄은 33 이라 적었다). 남긴 한계: 제자리에서 쓰다 2초 넘게 멈춘 파일은 '창이 지나도 깨짐' 으로 보존된다(나머지 글은 보존 파일에 이어 쓰인다 — 되돌리면 돌아온다).
  별건(이 기능 밖 · 고치지 않음 — 다음 점검 후보): 저장 중 401(세션 만료)이면 말없이 로그인 화면으로(App.jsx `setUnauthorizedHandler` — 모든 화면 공통) ·
  백업이 심볼릭 링크 · 읽기 권한 없는 `vm-nature-manual.json` 을 말없이 건너뜀(`backup/service.js isCollectable`) · `atomicWriteFileSync` 는 링크를 일반 파일로 바꾼다(링크 대상은 그대로) ·
  스냅샷 보류(`vmhygiene/holds.js`)는 같은 감시기를 쓰지만 `racyParse` 를 켜지 않았다(쓰는 중 파일을 손상으로 옮길 위험이 남아 있다 — 보류 시험이 stat · 세대 수를 고정해 두어 따로 다룬다).
  **3회차**(찾음 46 · 확정 44 — 그중 2회차 수정이 만든 회귀가 여럿 · 기각 1 · 보류 1, 비평가 시나리오 4 는 모두 재현) — 네 곳을 **구조로** 다시 잡았다:
  (가) **제품 정보는 셋이다** — 있음 · 읽었는데 없음(null) · **모름**(undefined). 못 읽음(읽기 거부 `vappUnreadable` · 저장소 못 읽음 · 읽은 적 없음)을 '없음' 으로 읽어 '일반 VM 으로 지정' 이
     '정리 대상 — 지워도 판정이 같습니다' 로 보였고, 그대로 지우면 다시 읽힐 때 지원 종료 경고에서 조용히 빠졌다. 판정 코어 `vmNature.decideNature` 가 `auto: null`(모름)을 돌려주고 화면은 '제품 정보 확인 못 함' ·
     `vm_os_latest.vapp_name` 빈 글자(`VAPP_UNREAD`) = 읽은 적 없음 · 못 읽은 관측은 저장된 제품을 지우지 않는다(`latestUpsertKeepVapp`) · vCenter 가 '없음' 이라 답한 VM 은 저장값을 쓰지 않는다.
  (나) **지정 하나의 상태는 함수 하나**(`natureView.natureStateOf` — 지정 목록 · Summary '다시 확인' 이 함께) · 못 쓰는 까닭을 따로 말한다(REST 로 읽는 vCenter · 고유 ID 못 읽음 · 겹침 · 데모로 보이는 vCenter ·
     등록에서 빠진 vCenter). Summary 배너는 지정마다 하나씩 센 칸 `natureReview.effect`(합 = 전체)만 읽는다 — 경고에 있던 적 없는 VM 을 '뺐다' 고 하지 않고, 적용하지 못한 지정 · 고른 조건 밖을 '영향 없음' 이라 하지 않는다.
  (다) **OS 가 바뀌었나는 지정할 때 본 OS 와 견준다**(항목에 `seenOs` · `seenOsSrc` · `seenAuto` — 지정 · 다시 확인할 때 적는다). 이력만으로는 출처 전환(게스트 조회 → Tools) · 늦게 닿은 관측 · 오래 열어 둔 목록 · 저장소 유실에서
     '정상' 이었다. 언제인지 아는 만큼만 말한다(`osChange.kind` — after '지정한 뒤' · around '지정 무렵' · differs '지정할 때 본 OS 와 다름' · 다시 확인한 지정은 '마지막으로 확인한 …'). 올렸다 되돌린 VM 은 바뀜이 아니다.
     화면이 보이던 OS 는 저장 전제다 — 요청 `expectOs`('종류|버전|')가 지금과 다르면 409 `nature-os-changed`(아무것도 바꾸지 않음 · 목록을 다시 받는다).
  (라) **진행 중인 쓰기도 한 벌**(`natureWrites` `begin` · `finish` · `pending` — 로그인 이름마다). 두 화면 어디서 눌렀든 잠그고 까닭을 말한다 · 두 번 보내지 않는다 · 내려간 칸은 새로 고른 줄을 지우지 않는다.
     알림은 **누른 단추 바로 아래**(지정 칸 안 · VM 목록 단추 줄 · 지정 목록 단추 줄)에 그리고 처음 보는 알림만 화면 안으로 데려온다(고정 머리줄 · 상태바 높이만큼 여백). 2회차가 목록 맨 위로 옮겨 400px 에서 화면 밖이었다.
  VM id 재사용(비평가): 게스트 조회 결과에 그 결과를 낸 VM 의 고유 ID 를 묶는다 — `osStore.upsertOs` 가 다른 VM 이면 옛 결과를 잇지 않고, 스캔 도중 · 엣지 올림(`os-scan` 레코드의 새 칸 `uuid` — 아는 필드 · 64자 상한)도 같은 대조.
     모르는 쪽이 있으면 막지 않는다(옛 엣지 · JSON 모드 재시작).
  서버: 보존하지 못한 손상 파일은 `corruptInPlace` — 그 자리에 있다고 말하고 옛 보존 파일 이름을 말하지 않으며 저장을 막는다(원본을 덮지 않게) · 손상 뒤 새로 한 지정이 있으면(`corruptNow` — 범위 계정에는 범위 안의 수 · 4회차: 범위 계정에는 늘 '두 파일은 모든 범위의 지정을 함께 담는다' 도) '되돌리면 돌아온다' 가 아니라 '덮인다' ·
     상한(3,000건)에 닿은 범위 관리자에게 전체 수를 말하지 않는다 · 점검 JSON 의 판은 범위 안 지정의 가장 큰 판(`natureScopeRev` — 전체 파일의 마지막 판이 범위 밖 저장 시각을 알렸다) ·
     저장소 조회가 한 번 던지면 그 vCenter 의 나머지가 '저장 행 없음' 으로 굳던 것(성공 뒤에만 기억) · 겹친 고유 ID 의 이름은 지정에 적힌 이름 · 손으로 적은 글(제어 문자 · 보이지 않는 글자 · 글자가 아닌 값)은 `cleanLine` 한 벌로 고쳐 읽고
     그 수를 말한다 · 미리 보기는 VM 마다 견준 나감 `out` · 들어감 `in`(칸의 차이로 세면 3대가 빠지고 3대가 들어간 것이 '그대로' 였다).
  화면: 고르기를 잠그는 것은 **진행 중인 쓰기뿐** — 지정 칸을 연 동안에도 줄을 고르고 뺀다(시안 ① · ④ — v3.80 은 칸을 여는 동안 잠가, 고른 VM 이 새 목록에서 빠지면 칸은 없는데 모든 체크박스가 잠긴 채였다) ·
     고른 VM 이 새 목록에 없으면 칸을 닫고 비운다 · 마지막 줄까지 빼면 스스로 닫은 것(지난 거절 알림도 비움) · 연 채 단추를 다시 누르면 고른 성격으로 초점만 옮긴다 · 저장이 막힌 파일 상태면 단추를 잠그고 까닭(`natureSaveBlock`) · '목록 다시 받기'(이 화면은 스스로 다시 받지 않는다) ·
     칩 수는 가장 나중에 받은 응답 · 되돌리기 확인 줄은 결과가 무엇이든 닫는다 · 붙여 넣은 탭 · 방향 제어 문자는 적는 동안 걷어 낸다(`typedLine` — 저장 때의 `cleanLine` 과 같은 글이 된다 · 시험이 대조) ·
     지정 목록은 1440px 표 자리(1,141px · 스크롤 막대 보임)에 들어간다(사유 160 · 상태 170 · 배지 짧은 글 · 날짜마다만 nowrap) · 조사 '이/가' 는 수에 맞춘다 ·
     시안 값 그대로: 고른 줄 옅은 파랑 · 지정 칸 여백 16/간격 14(400px 12/12) · 400px 단추 줄('N대 선택' 왼쪽 · 취소 1 : 지정 2) · 점검 카드 어플라이언스 칸 파란 테두리 · '· 수동 N' 은 배지와 한 덩어리.
  시험 `vmNatureDbg3`(24) · `osGuestVmReuse`(10) · `vmNature380` · 웹 `guestOsNature` · `guestOsNatureDbg` R3 · 변이 서버 87/88(남은 하나는 같은 뜻) · 웹 115/115.
  화면 회귀 시험 `scripts/ui-fit/osNature.cjs`(CI ui-fit 작업) — 세 회차에서 되풀이된 화면 결함(표 넘침 · 알림이 화면 밖 · 잠금이 풀리거나 안 풀림 · 단추 글이 낱말 가운데서 갈림 · 한 줄의 단추가 어긋남)을
     실제 Chromium 1440 · 400 으로 본다(응답은 스크립트가 만든다 · 13가지). 고른 칩(`.login-btn`)은 위 여백 4px · 테두리 없음이라 누를 때마다 줄이 2px 씩 밀렸다 → 칩은 `GuestOsNature CHIP` 하나로(테두리 자리를 같게).
  교훈: 앞 회차의 '전량 시험' 을 다음 커밋까지 미루지 말 것 — 2회차 커밋 뒤 `revRecoverySweep11b`(판 회복 스윕의 등록부)가 `natureManual.js` 를 몰라 실패하고 있었다(3회차에 등재).
  **4회차**(찾음 54 · 겹친 3 을 빼면 51 — 확정 45 · 기각 6. 반증이 더 찾은 9 는 모두 재현 — 8 을 고쳤고, 첫 수집 전 Summary 의 다른 카드가 0 인 것은 포탈 공통이라 실제 설치 OS 카드만 고쳤다) — 렌즈에 '시안 대조'(아트보드 네 장의 글 · 색 · 자리 400항목을 하나씩) · '빠진 시나리오' · '다른 기능에 미친 영향' 을 더했다.
     (번호: F1 화면 · F2 서버 · F3 시안 · F4 엣지 · 저장소 · F5 다른 기능 · F6 빠진 시나리오)
  (가) **시안과 다르던 것**(17건 — 판정 · 권한이 틀린 것은 없음 · 대부분 v3.71 부터): 지원 상태 이름은 `realOsProbeText.LIFE_SHORT` 한 벌(칩 · 배지 · 미리 보기 · 지정 목록 · Summary — 긴 '표준 지원 종료 · 유료 연장 별도' 는 점검 카드만) ·
     배지 옆 날짜는 달까지이고 **'까지' 는 아직 지원 중인 것에만**(끝난 것은 '2024-06' · 최신 마이너 아님 · 연장 커널 · 에디션 모름은 날짜 없음 — 그 상태의 날짜가 아니다) · 전원 점에 이름(`powerName` role=img) ·
     제품 글은 이름 · 판(`productText` 한 벌 — 제조사는 이름이 없을 때만: 'VMware Inc. VMware vCenter Server …' 로 겹쳤다) · 종류 이름은 낱말 사이에서만 끊고 버전은 한 덩어리(`realOsCells.OsText` — 'SUSE Linux Enterpr' ⏎ 'ise Server' · '8.' ⏎ '10') ·
     커널 · 빌드는 고정폭 흐린 글(`MONO` — `.mono` 클래스는 이 화면에 규칙이 없다) · Summary 경고 칸의 글은 '가장 많은 것 하나 · 그 밖 N'(적힌 수의 합 = 칸의 수 — 여섯까지 늘어놓고 나머지를 말하지 않아 실측 분포에서 951 ↔ 940) ·
     되돌리기 · 다시 확인 결과는 '대' 가 아니라 '건' · 400px 의 빈 지정 목록은 그 폭에 있는 단추 이름을 부른다(`pickButtonText`).
     표 폭 — `th` 의 `width` 는 **바라는 폭**, `td` 의 `minWidth` 는 **바닥**이다(자동 배치가 남는 폭을 `width` 없는 칸에 나눈다): VM 목록은 1440(자리 1,141px)에서 시안의 줄 수로, 1280(981px)에서도 밀리지 않는다(최소 926 + 고르기 칸 53).
  (나) **빈 목록은 '0대' 가 아니다**(F6-1 — 재시작 직후 몇 분 · 못 읽은 vCenter): 저장이 '찾을 수 없는 대상' 404 로 거절되고, 다시 받은 빈 목록 때문에 고른 VM · 지정 칸 · 적던 사유가 모두 사라졌다 →
     서버: 목록 응답에 `initial`(첫 수집 전) · `unreadVcs`(아직 · 지금 읽지 못한 vCenter), 저장 · 미리 보기는 409 `nature-vc-unread`(못 읽은 vCenter 인가는 `natureView.natureVcUnread` 하나 — 목록 · 거절이 함께).
     웹: 수는 '—' · '첫 수집 중' 안내 + '목록 다시 받기' · 고른 줄은 `heldOf` 가 붙들고 **보이지 않는다는 사실을 이름으로** 말한다. ⚠ 이 코드는 `NATURE_REFRESH_CODES` 에 넣지 않는다(빈 목록을 다시 받을 뿐이다).
  (다) **고른 VM 의 열쇠는 vCenter · VM id · 고유 ID**(`rowKey` — F1-1): 같은 VM id 를 다른 VM 이 받으면 고른 표시 · 적은 사유 · 제품 이름이 그 VM 으로 옮겨 가 저장됐다. 고른 것은 `{map, lost}` 한 벌이고 새 목록에 맞추는 것은 `syncPicks` 하나 —
     빠진 VM 은 **이름으로** 말한다. '보이는 VM 모두 선택' 은 보이는 줄만 더하고 뺀다(안 보이는 고른 것은 그대로 — `unseenPicks`).
     결과 알림의 '목록을 다시 받았습니다' 는 실제로 받은 뒤에만(`noticeTail` — F1-2) · 미리 보기는 목록을 다시 받을 때마다 다시 셈하고 줄이 바뀌면 옛 수를 지운다(F1-3) · 칩 수를 못 받으면 '—' 와 까닭(F1-5) ·
     누르는 단추는 `components/lockedButton.js`(aria-disabled — `disabled` 는 초점을 문서로 떨어뜨린다) · 사라진 단추의 초점은 `rackFocus.useFocusRescue` 로(F1-6 — 랙 화면과 한 벌).
  (라) **등록부를 못 읽은 것은 '0개' 가 아니다**(F2-1 · F4-1 · EXTRA-1 · 2 · 4 · 5): vCenter 등록부(vcenters.json)가 깨지면 몇 초 안에 `vcenters.json.corrupt.<ms>` 로 옮겨지고 그 뒤로는 '파일 없음 = 등록 0개' 로 읽혔다(재현) —
     10분 정리가 저장된 OS 행을 모두 지우고(되돌려도 꺼진 VM 의 기준점은 돌아오지 않는다) · 모든 지정이 '정리 대상 — vCenter 가 등록에서 빠짐' · 응답속도 점검 대상 삭제 · 엣지에 맡긴 VM 백업 정지 · 배포 · 중계 목록 비움.
     → **판정은 `config.js vcenterRegistryUnknown(cfg)` 하나**(null = 읽었음 · `read-error` · `parse-error` · `corrupt-only`). **지우기 · 멈추기 · 보내기를 정하는 곳은 `loadVcenterConfig()` 의 빈 목록을 바로 쓰지 말고 이 함수부터 물을 것**(21곳이 쓴다 ·
     회귀 `vcRegistryUnknownDbg4`). 새 목록이 저장되면 그것이 등록부다(v2.612 규약 — 마지막 목록을 되살리지 않는다: `vcRegistryAudit118`). 주 폴러(`store.js`)는 일부러 그대로 0개로 본다: 주기를 건너뛰면 엣지가 옛 목록을 계속 올려 중앙이 새것으로 읽는다.
  (마) 판정 · 저장소: 접근할 수 없는 VM 의 비어 온 답(`missingSet` 에 `config.version` · 구성 자체가 안 옴)은 제품 '없음' 이 아니라 **모름**이고 그 VM 의 앞 값을 지우지 않는다(F4-2 · F5-1 — `vcenter/soapParse.js MISSING_MAX` 16: 앞 몇 개만 남겨 두면 그 이름이 잘릴 수 있다) ·
     앞 판이 적은 `vapp_name` NULL 은 지금 읽기가 거부된 VM 에서는 모름(F4-3 · F5-2) · Tools 기준점보다 나중에 본 확실한 게스트 결과를 쓴다(F4-4 — 보고가 끊긴 VM) ·
     Windows LTSC 와 같은 빌드의 기능 업데이트 이름은 짝(`osIdentity.WIN_LTSC_TWIN` — 출처가 바뀌어도 'OS 가 바뀜' 이 아니다 · F4-5) · 모르는 종류라도 글자까지 같으면 같은 OS, 종류를 견줄 수 없으면 '견줄 수 없음' 이라 말한다(`apart` — F4-12) ·
     고유 ID 를 못 읽은 재등록 VM 은 이름이 같으면 '없음' 이 아니라 '확인 못 함'(F4-6 — 이름이 다른 VM 까지 미루지 않는다: 그러면 정말 지워진 VM 이 정리 대상에 영영 뜨지 않는다) · 이미 다른 VM 에 붙은 지정은 옛 VM id 로 다시 붙이지 않는다(F4-8) ·
     '마지막으로 본 날' 은 이월한 명단 · 다른 VM 이 받은 id 를 빼고 본다(`vmtrack/db.js` `snaps.carried` · `lastSeenInRoster` — F4-13) · 정리 대상 줄은 마지막 이름으로(F6-5) · 점검 카드도 저장소를 못 읽으면 말한다(F5-3).
  (바) **시계가 앞섰다 돌아온 뒤**(F4-14 · R4b EXTRA-1): 저장된 시각이 지금보다 한 시간 넘게 미래면 그 시각까지 새 관측을 버리지 않는다(`osDb.OBS_FUTURE_SLACK_MS`). 기다리는 창은 `util/jsonFileRead.js inRetryWindow(now, retryAt, retryMs)` 로 —
     `now < retryAt` 한쪽만 보면 시계가 돌아온 뒤 그 차이만큼 다시 읽지 않는다(캐시 여섯 곳 · 새로 생기는 한쪽 비교는 `leftover128` A0 가 막는다).
  (사) 엣지: 결과에 실린 고유 ID 를 저장 열쇠로 쓴다(중앙이 아직 그 VM 의 고유 ID 를 못 읽었을 때 — F4-10) · 엣지는 지금 VM 의 것이 아닌 결과를 보내지 않는다(`osStore.guestRecordsAll(snap)` — F5-4 · R4b EXTRA-2. 저장소에서 지우면 옛 판 엣지가 다시 보낸 결과가 새 VM 에 붙는다) ·
     엣지 재배포는 설정 파일을 제자리에서 덮어쓰지 않는다(`agent/deploy.js replaceConfigFile` — 임시 파일 0600 → `mv` · 못 읽은 파일 위에는 쓰지 않는다 · EXTRA-3: 800ms 회선에서 12번 가운데 2번 반쯤 쓴 파일을 도는 엣지가 읽어 손상으로 옮겼다).
  (아) 안내 · 감사: 지정 파일이 두 번 깨지면 안내가 새 보존 파일을 가리킨다(`natureGenKey` 에 보존 파일 시각 — F2-2) · 범위 계정에는 늘 '두 파일은 모든 범위의 지정을 함께 담는다'(F2-3 — 범위 밖에 새 지정이 있는지는 말하지 않는다: 말하면 그 존재가 샌다) ·
     감사 줄에 앞 지정의 제품 이름 · 지정 때 이름 · VM 고유 ID(같은 이름의 VM 을 가른다 — F1-4 · F6-4) · 찾기(Ctrl+K)에 '성격 · 어플라이언스' 같은 다른 이름(F6-6) · `docs/CONFIG-FILES.md` 에 지정 · 보류 파일(F5-5 · F6-8 — 생성기가 감시 파일 상수도 읽는다).
     기각: 200자 넘는 붙여 넣기는 브라우저 입력 칸의 상한(포탈 공통 · F6-3) · 위협 탐지 EOL 목록은 이 기능의 범위 밖(F6-7) · 읽은 제품 정보를 보고 없는 VM 에도 저장하자는 제안은 못 읽음을 '없음' 으로 굳힌다(F4-11) · 그 밖 F4-7 · F4-9 · F6-9.
  시험 `vmNatureDbg4`(18) · `vmNatureDbg4Os`(10) · `vmNatureDbg4Store`(12) · `vcRegistryUnknownDbg4`(16) · `edgeDeployRegistryDbg4`(5) · 웹 `guestOsNatureDbg` R4 · `guestOsNature` · `bmUsageText` · 화면 `osNature.cjs` 27가지 · 변이 __MUT4__.
  교훈: **같은 식을 곳곳에 적어 두면 한 곳만 고쳐진다** — 등록부 '못 읽음' 식이 여섯 곳에 갈라져 있었고(읽기 오류만 보는 곳 · 파일 유무만 보는 곳), 앞 회차들은 그때그때 그 자리만 고쳤다. 고칠 때 같은 원인의 자리를 **전수로** 센 뒤(파일 68개) 하나로 모은다 ·
     시험이 고르는 응답이 늘 '정상' 이면 재시작 직후 · 조회 실패 화면은 한 번도 그려지지 않는다(화면 시험에 빈 응답 · 실패 응답을 따로 둔다).
### (v3.65.0 추가) 호스트 · VM NIC MAC 비관리자 가림(사용자 2026-12-02 "그 세 곳도 MAC 가려줘" — 범위 'CVP 세 곳 + 호스트 · VM 상세 NIC 표')

- 판정은 `server/src/inventory/nicMacMask.js` 하나(라우트마다 복제 금지) · 관리자 판본 = `isAdminReq`(isAdminDetailUser). 가린 NIC 은 `{ mac: null, macHidden: true }` — **값이 없던 NIC 은 그대로**('가림' 과 '못 읽음' 을 섞지 않는다).
- 칸: 호스트 `nics[].mac` · VM `dev.nics[].mac`(vNIC) · `dns.nics[].mac`(게스트 NIC) · iDRAC 패널 `info.network[].mac` · `info.nics[].ports[].mac`.
- 경로: `/hosts/:id`(hostChecks.js) · `/hosts` · `/vms`(inventory.js — **memoJson 캐시 열쇠에 판본 `mac a|h`** · 빠지면 관리자 판본이 비관리자에게 캐시로 샌다) · `/vm/:id/hardware`(admin/collectorsDc.js) ·
  `/idrac/host-power`(vmMetrics.js maskHostPower) · CVP 쪽 `/hosts/:id/net-uplinks` · `/vms/:id/endpoint-locations` 는 `docs/rules/cvp.md` v3.65.
- 웹: MAC 칸 글자는 `web/src/nicMacText.js nicMacCell` 하나('(가림)' · 제목 'MAC 은 관리자에게만 보입니다') — 호스트 상세 NIC 표 · VM 상세 어댑터 표(`objTabs.vmNicRows` 가 macHidden 을 넘긴다) · VM 네트워크 위치(행 열쇠는 MAC 이 없으면 어댑터 이름 + 순번).
- 회귀 `server/test/macMask365.test.js` ④ ⑤ · 웹 `nicMacText.test.js`. 남은 곳: 내보내기(hostExport · VM 엑셀) · IP관리 · IP 스캔 · VM DNS 도구 · 서버 분석 화면 — 사용자 결정 범위 밖.

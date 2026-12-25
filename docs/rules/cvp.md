# 규칙 — Arista CVP 수집·장애·GBIC·Overview

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: server/src/cvp/ · web/src/views/tools/Cvp*·cvp*

## 목차

- (원래 4378행) Arista CloudVision(CVP) 수집(v2.608) — 조회 경로는 전부 추정이고, 화면이 그 사실을 말한다
- (원래 4396행) CVP 개선(v2.640) — 장애 전이는 중앙만 판정하고, 원문 표본·파서 시험이 '추정 경로' 를 좁히는 도구다
- (원래 4414행) CVP 텔레메트리의 빈 응답은 '읽음 0개' 가 아니다 — 실장비(CVP 2023.1.1)로 확인했다
- (원래 4441행) CVP Overview·법인 구분(v2.645)
- (원래 4445행) CVP GBIC 광신호(v2.646)
- (원래 4449행) CVP GBIC — 링크가 내려간 것을 '확인한' 포트는 광량·Tx·바이어스를 판정하지 않는다. 온도·전압은 판정한다
- (원래 4455행) CVP 서버 버전 칩(v2.656)
- (원래 4630행) CVP Overview EOS 버전 패널은 버전 순(최신 먼저)이다
- (원래 4634행) CVP 장비 목록 EOS 버전 칩 · 필터 연동 KPI(v2.652)
- (원래 4639행) CVP 인터페이스 세부 정보(v2.649) — 설명은 설정 노드에서 부품 주기에 읽고, `null`(못 읽음)과 `''`(설명 없음)을 구분한다
- (원래 4688행) CVP 슬롯 전원(`ecb › LinecardN`)은 PSU 가 아니다 — 빈 슬롯/카드 전원 이상을 근거로 가른다
- (v2.922) 포트 드롭 열(in_drop/out_drop — 추정 경로) · 베어메탈 NIC 매핑·대조는 hostMatch 하나
- (v2.935) EndpointLocation(MAC → 지금 배운 포트) — 404 는 본문으로 가르고, likelihood 가 낮은 위치 · 스위치 사이 포트는 업링크가 아니다
- (v3.37) 포트 구성도 — 판정은 서버 cvp/portmap.js 하나 · 배치표는 사진으로 확인한 모델만 · 못 읽은 설명은 예비가 아니다
- (v3.46 · 표지 v3.42) 버그 점검 4회차 — 일부 목록은 저장할 때 '모름' 으로 · 무거운 조회는 heavyGate(합류 · 시작 횟수 · 공평한 차례) · 토폴로지 이름 색인 · 위치 찾기 상한 · 결정 대기 D-1~D-9
- (v3.52 · 표지 v3.47) 결정 6건 구현(MAC 포트 ID 가림 · GBIC 일 기록 120일 · 포트 처음 본 날 · 양쪽 설명 링크 · 장비 Rx 임계 먼저 · 읽기 순서) + 버그 점검 5회차
- (v3.53) MLAG 상태로 피어 · 층 확정(D-8) · 호스트 업링크 이름 겹침 시 LLDP 근거 제외
- (v3.62 · 실제 릴리스 v3.63.0) ⑪ 트래픽 흐름(sFlow · IPFIX 수신 · 작업 스레드 · 노드별 송신원 · 넓히는 저장 OTP) · ⑭ 경로 추적(L3 새 수집 · 종류별 전송 · 법인 · VRF 주인 고르기)
- (v3.88) 통신 경로 점검(net-path) — 흐름 · 경로 추적 · 포트 표본을 잇는다 · 원천 기능 권한 그대로 · 포트 기간 합은 조용히 자르지 않는다

## 본문

- ⚠⚠ **Arista CloudVision(CVP) 수집(v2.608) — 조회 경로는 전부 추정이고, 화면이 그 사실을 말한다**
  (`server/src/cvp/`{registry,settings,client,parse,db,store,poller,push,collectRequests}.js + `agent/cvpConfigPull.js` + `central/cvpEdge.js` +
  `routes/api/cvp.js` + 웹 `views/tools/CvpTool.jsx`·`cvpText.js`, 사용자 요청 "arista CVP 에서 네트워크 스위치 정보 가져오는 기능 … CVP 도 Edge 에
  연결되어 있어 … 데이터 용량이 많으니까 별도의 DB". 선택: 엣지 수집 → 엣지 DB → 변경분 gzip·청크 push → 중앙 DB + 중앙 직접 · 토큰·ID/비밀번호 둘 다 ·
  전체 검증. 설계·용량 계산·후보 경로는 `docs/CVP.md`. 회귀 `test/cvp2608{a,b}.test.js` — b 는 목 CVP 로 **pollCvpOnce → 엣지 DB → pushCvpNow → 실제
  centralRouter → 중앙 DB** 를 실제 호출한다):
  - ⚠⚠ **실장비 CVP 를 본 적이 없다** — Resource API·`/cvpservice/*`·텔레메트리 REST(`/api/v1/rest/{serial}/Sysdb/...`) 경로와 필드명, 로그인 응답
    (쿠키/sessionId) 모두 추정이다. 그래서 항목마다 **후보 체인**이고 성공 조건은 '2xx' 가 아니라 **파서가 원하는 것을 읽었다**(v2.545 규약).
    `usedPaths`·`missing`·`seenFields` 를 화면이 그대로 보여 준다 — 첫 실수집에서 이 값을 보고 후보를 좁힐 것(기본값으로 굳히지 말 것).
  - **DB 는 행 수를 먼저 계산했다**: 원시 `port_sample` 은 **링크가 올라온 포트만**·기본 **7일**(200대 × 64포트 30일이면 약 11GB) + `port_daily`(평균·최대, 730일)
    + 최신 전용 표 `device_latest`·`port_latest`(GROUP BY MAX 금지). 전체 RIB 는 수집하지 않는다(BGP 는 피어 요약·prefix 수만).
  - **push 는 구성이 바뀐 장비만 레코드를 보내고 나머지는 수집 시각만(touch)** — 매번 전량이면 5분마다 530KB. 0건이어도 상태 push · 소유 검사는 토큰 종류와
    무관(남의 cvp_id·중앙 직접 등록은 `rejected`). `cvp-data` 는 BIG_JSON 등록.
  - `ports.down` 은 **관리상 켜져 있는데 링크가 내려간 포트만**이다(쓰지 않는 포트를 장애로 세지 않는다). 파트 상태는 partfault 와 같은 5종이고 못 읽으면 `null`
    (빈 배열과 다르다). 텔레메트리 403 은 인증 정지 대상이 아니다.
  - 서버 `truncated` 는 **개수 객체**다 — 진리값으로 읽으면 0 뿐인데 '(잘림)' 으로 뜬다(v2.608 Chromium 판독에서 발견. `cvpText.isTruncated`).
  - CVP 는 vCenter 귀속이 없어 범위 계정 403 · 관리 주소는 비-admin 에 가림 · 기본 꺼짐 · 등록·설정은 admin.

- ⚠⚠ **CVP 개선(v2.640) — 장애 전이는 중앙만 판정하고, 원문 표본·파서 시험이 '추정 경로' 를 좁히는 도구다**
  (`cvp/{faults,faultScan,faultNotify,preview}.js` + `client.js samples` + 라우트 5개 + 웹 `CvpTool.jsx`·`cvpText.js`, 사용자 요청 "CVP 개선해줘" —
  선택 4축 전부 · 전체 검증. 상세 `docs/CVP.md` §7. 회귀 `test/cvpFaults2640`·`cvpPreview2640`·`cvpImprove2640`(실제 api 라우터) + 웹 `cvpText.test.js`):
  - **판정은 중앙 전용**(`faultScan.js` — 엣지가 판정하면 같은 부품이 두 번 열린다: partfault v2.548 F3). 장비 접속 0(DB 최신값만), 적재 뒤 디바운스
    15초(`CVP_FAULT_SCAN_DEBOUNCE_MS`), 진행 중 프라미스 공유. `health/services.js CENTRAL_ONLY_SPEC` 에 `collect.cvpFaults` 로 등재했고
    `edgeSweep2574 EXCLUDED` 에 사유를 적었다(엣지 로그 표 대상이 아니다).
  - **닫는 6규칙은 partfault 그대로**(`faults.js` 머리말) — `unknown` 은 열지도 닫지도 않고 · `absent` 는 `removed` · 장비 실패·낡음·스트리밍 아님·
    관측 누락은 보류(`HOLD_REASON` 6종 — 웹 `HOLD_KEYS` 와 1:1, 테스트 대조). 포트 장애는 **admin up + oper down** 뿐(쓰지 않는 포트를 장애로 세지 않는다).
    알림은 `faultAlerts` **기본 꺼짐**(파트당 1건·순차·상한 밝힘). 수동 닫기는 adminOnly + 사유 필수 + 감사 로그.
  - ⚠ **`INSERT` 열 목록과 `.run` 인자 순서를 대조할 것** — `cvp_fault_event` 의 `device_name`·`fault_key` 가 바뀌어 저장돼 **비-admin 이벤트에 BGP 피어 IP 가
    새고** 라우트 테스트 ③ 이 잡았다(에이전트 생성 코드). 준비문 열 목록을 바꾸면 모든 `.run` 호출부를 같이 볼 것.
  - **원문 표본은 admin 에게만**(`stripSamples` → `samplesHidden:true`) — 관리 IP·피어 IP 가 들어 있다. 종류마다 첫 성공 응답 4,096자 / 마지막 실패 2,048바이트.
    파서 시험(`POST /tools/cvp/parse-preview`)은 왕복 0·저장 0·adminOnly·1MB 상한 — 인식 필드 0 이면 `ok:false` + `keys`(응답에 있던 필드).
  - BGP 피어 IP 가림은 **장비 상세·장애 목록·이벤트 세 응답 전부**(`maskPeers` + faults 라우트의 `(주소 가림)`) — 한 곳만 가리면 우회로다(v2.596 규약).
  - ⚠ **처리량 차트 눈금은 PAD 30 에 들어가지 않는다** — `'50.0 Kbps'` 가 `Kbps` 만 보이고 숫자가 잘렸다(Chromium 판독, 수치로는 안 잡혔다).
    `viewBox` 를 모드별로 왼쪽으로 늘린다(`XL`) — 기하(pad)는 그대로. **y축 라벨이 길어지는 모드를 추가하면 같은 자리를 볼 것.**
  - CSV 응답의 BOM 은 `Response.text()` 가 벗긴다 — 테스트는 `arrayBuffer` 원시 바이트로 본다.
  - ⚠ 정직 기록: 실장비 CVP 는 여전히 없다 — 목 CVP + Chromium(admin·operator × 1440/400) 검증이다.
- ⚠⚠ **CVP 텔레메트리의 빈 응답은 '읽음 0개' 가 아니다 — 실장비(CVP 2023.1.1)로 확인했다**(v2.641, `cvp/{client,parse,db,push}.js` +
  `cvp/bulk.js` + 웹 `CvpTool.jsx`·`cvpMoreText.js`, 사용자 요청 "기능 개선해줘"(실장비 캡처 5장) · "포트 사용량도 보는 기능" · "CVP 를 CSV
  import/export … 비밀번호·토큰도 포함". 선택 4축 전부 · 전체 검증. 상세 `docs/CVP.md` §8. 회귀 `test/cvp2641.test.js`·`cvpBulk2641.test.js` +
  웹 `cvpMoreText.test.js`·`cvpBulkText.test.js`):
  - **증상**: v2.608 후보 경로가 전부 HTTP 200 + `{"notifications":[]}` 였고 파서가 그것을 '읽었고 0개' 로 세 173대가 초록 `0/0`·'피어 없음' 이었다.
    notifications 형식에서 개체 0개는 **null(못 읽음)** 이다(`parse.notRead`). 새 파서도 이 규칙을 따를 것.
  - ⚠ **v2.642 정정 — 실장비 포인터는 `{"ptr":[조각…]}` 배열이다**(원문 표본 캡처로 확인). v2.641 은 `_ptr` 문자열만 알아 포인터를 한 번도
    따라가지 못했다(포트·BGP·CPU 전부 '읽지 못함'). 값은 `{"int":…}` 타입 래퍼·키는 객체일 수 있고·같은 경로가 여러 notification 으로 나뉜다.
    `/Kernel/proc/stat` 은 PID 별이라 CPU 후보에서 뺐다. 상세 `docs/CVP.md` §9 · 회귀 `test/cvp2642.test.js`. **추정 형식으로 파서를 만들었으면
    실장비 원문 표본을 받는 즉시 그 형식을 픽스처로 옮길 것.**
  - ⚠ **v2.643 — 파트 이름은 포인터 경로 전체, 추종 깊이는 종류별**(사용자 신고 "장애 파트 안나오는거"): 배열 포인터의 자식을 컨테이너 이름
    하나로 묶어 PSU 두 개가 한 부품으로 합쳐졌다(한쪽 ok 가 다른 쪽 장애를 덮는다) → 이름 = 키 전체를 ` › `(`PART_PATH_SEP`)로 이은 것.
    ⚠ 이름이 바뀌면 열린 장애의 키도 바뀐다(이번 캡처에는 열린 장애가 없었다). 추종은 `FOLLOW_DEPTH_BY_KIND`(포트·카운터·메모리 1, 나머지 2) —
    깊이 제한으로 따라가지 않은 포인터는 '확인하지 못한 경로' 로 세지 않는다(예전엔 장비당 상한·시간 예산을 전부 여기 썼다). 이벤트는
    `deviceRefs` 로 서비스태그 대신 **호스트네임**을 싣고 누르면 장비 상세가 열린다(색인에 없는 id 는 그대로 — 이름을 지어내지 않는다).
  - ⚠ **v2.644 — 카운터는 와일드카드 후보, BGP 는 깊이 3**(실장비 캡처: 카운터 세 후보 80대 전부 빈 응답 · BGP 는 VRF 아래가 또 포인터).
    `/Smash/counters/ethIntf/*/current/counter` 의 `*` 은 부모 포인터 키로 펼친다(`expandWildcard` · 최대 6). BGP 피어 값에 상태가 없으면
    피어로는 세되 상태는 모름. **플랫폼마다 다른 이름을 후보에 굳히지 말 것** — 와일드카드와 탐색 표본이 그 역할이다. 상세 `docs/CVP.md` §11.
  - **컬렉션은 `_ptr` 포인터다**(사용자 Telemetry Browser 캡처로 `intfStatus` 확인) — `followPtrs` 가 따라간다. 개체 이름은 **포인터 키**
    (응답 경로 꼬리는 'Ethernet3/1' 에서 잘린다). v2.608 의 `vrfBgpPeerInfoStatusEntryTable`·`/Smash/counters/ethIntf` 는 **이 장비에 없는
    경로**였다 — 경로를 추정할 때는 경로 탐색 표본(`probes`)으로 확인하기 전에 '있다' 고 적지 말 것.
  - **원문 표본은 빈 응답보다 '못 읽은 본문' 을 남긴다**(v2.640 은 빈 응답을 첫 성공으로 잡아 정작 필요한 본문이 없었다). 후보가 여럿이면 뒤 404 가
    앞 403 사유를 덮지 않는다.
  - CPU·메모리 값은 push 레코드 해시에 넣지 않는다(`devSamples` 가 싣는다) — 넣으면 매 주기 전 장비 레코드가 다시 간다.
  - CVP 서버 CSV 비밀 포함 내보내기는 iDRAC 스캔 대역·배포 대상과 같은 **설정 소유자 + 감사 로그** 경로다. 새 경로는 `/tools/cvp/bulk/*`
    (기존 `/tools/cvp/servers/:id/test` 가 `import` 를 id 로 잡으므로 분리했다).
  - ⚠ 정직 기록: 하위 필드 이름(포트 상태·카운터·BGP 새 표·부품·CPU)은 여전히 추정이다. 실장비 CVP 가 없어 목 CVP + Chromium 으로 검증했다.
- **CVP Overview·법인 구분(v2.645)** — `cvp/overview.js`(순수) + `GET /tools/cvp/overview` + 웹 `CvpOverview.jsx`·`cvpOverviewText.js`, 상세 `docs/CVP.md` §12:
  확인 불가(오래됨·스트리밍 아님·못 읽음)는 정상에도 이상에도 넣지 않는다 · **법인 = CVP 서버의 DataCenter**(장비 단위가 아니다 — 화면이 말한다) ·
  트래픽 합은 마지막 수집 **순간값** 합이고 스위치 간 링크는 양쪽에서 세어진다(측정 못 한 포트는 빼고 개수를 밝힌다) · 이벤트 `corpCounts` 는
  **법인 필터 전** 기준(고른 칩만 남으면 해제할 수 없다) · 장비 법인·모델 칩은 스토리지와 같은 `DeviceFacetBar` · 벤더 지원 상태는 지어내지 않는다.
- **CVP GBIC 광신호(v2.646)** — `parse.judgeOptics`·`xcvrDom`·`mergeXcvrDom` + `GET /tools/cvp/optics` + 웹 `CvpOptics.jsx`, 상세 `docs/CVP.md` §13:
  트랜시버 노드는 장착 여부만 준다(건강 아님 — 정상으로 칠하지 않는다) · DOM 은 xcvr 만 추종 깊이 3 + `dom` 이름 포인터만(추정 경로) ·
  **링크가 올라온 포트만** 수신 광량을 판정(바닥이 정상인 미사용 포트를 장애로 세지 않는다) · 장비 임계 먼저, 없으면 CVP 설정 `xcvrRxWarnDbm`/`xcvrRxFaultDbm` ·
  `show interfaces transceiver` 는 스위치 CLI 라 CVP REST 로 실행할 수 없다(스위치 계정이 필요 — 도입하지 않음). CVP 등록·설정은 'CVP 설정' 탭에만 있다.
- ⚠⚠ **CVP GBIC — 링크가 내려간 것을 '확인한' 포트는 광량·Tx·바이어스를 판정하지 않는다. 온도·전압은 판정한다**(v2.656, `cvp/parse.js`
  `xcvrDom.envState`·`judgeOptics` + `cvp/faults.js NO_LINK`·`partObservation closeAs` + `faultNotify.js`, 회귀 `server/test/cvpNoLink2656.test.js` — 변이 2/2):
  링크가 없으면 상대가 빛을 보내지 않고 레이저도 꺼진다(Tx·바이어스 LowAlarm 이 정상) — v2.521 SAN 광량 규약의 CVP 판. **포트 상태를 모르면
  (목록 없음·그 포트 없음) 예전 판정 그대로**다. 판정할 지표가 없으면 state unknown 이고, 전이 쪽이 `optic.portKnown && linked===false` 인 xcvr 의
  unknown 만 관측 ok + `closeAs:'no-link'` 로 바꿔 **열린 장애를 '판정 대상 아님' 으로 닫는다**(고쳐졌다는 뜻이 아님 — 알림 제목 'CVP 장애 판정 제외').
  ⚠ 판정은 엣지(`client.js judgeOptics`)이므로 엣지 위임 CVP 는 엣지 업그레이드가 필요하다. 닫힘 쪽은 중앙이 하므로 구버전 엣지 보고로도 동작한다.
- **CVP 서버 버전 칩(v2.656)** — `cvpOverviewText.cvpServerVersionMap/Of/Chips` + `DeviceFacetBar` 넷째 줄(`ver2*`, 없으면 예전 그대로):
  장비의 EOS 버전과 **다른 축**이다(장비를 관리하는 CVP 서버의 getCvpInfo 버전 — 서버 상태 `cvpVersion` 을 cvpId 로 붙인다). 칩 개수는 다른 축만
  적용한 집합 · 한 종류뿐이면 줄을 만들지 않는다 · 못 읽으면 '(CVP 버전 미상)'.
- **CVP Overview EOS 버전 패널은 버전 순(최신 먼저)이다**(v2.657, `cvpOverviewText.versionList`·`cmpEosVersion` — 재사용 Collator numeric): 예전 '갈린 버전 먼저 → 대수' 순은
  사용자 요청으로 바꿨다. '버전 갈림' 은 태그로만 남는다 · 상한 12 · 넘치면 생략 개수를 적는다.
- **CVP 장비 목록 EOS 버전 칩 · 필터 연동 KPI(v2.652)** — 사용자 요청 "CVP 버전별로 보는 기능, 모델 아래 버전 표시" + "아래 조건 필터 걸면 위 숫자 변경":
  `deviceFacets.facetState` 에 선택 셋째 축(`verSel`·`verOf`·`verLabel`, 없으면 예전 두 축 그대로 — 스토리지 화면 무변경)과 `DeviceFacetBar` 셋째 줄을 더했다
  (검색창은 마지막 줄 끝 규약 유지). 버전 = 장비의 **EOS 버전**(`cvpOverviewText.eosVersionOf`) — CVP 서버 자신의 버전이 아니다. KPI 는 필터가 걸리면
  `cvpText.totalsFromDevices`(서버 `cvpTotals` 와 같은 규칙 — 못 읽은 장비는 따로)로 다시 세고 `filterKpiNote` 가 기준 대수·목록 상한 절단·
  '열린 장애(전이)' 는 전체 기준임을 말한다(장비 목록에 전이 기록이 없어 거를 수 없다 — 지어내지 않는다).
- **CVP 인터페이스 세부 정보(v2.649) — 설명은 설정 노드에서 부품 주기에 읽고, `null`(못 읽음)과 `''`(설명 없음)을 구분한다**
  (`cvp/parse.js parseIntfConfig·intfDetailOf·xcvrTypeText` · `poller.js fillDescs` · 웹 `CvpInterfaces.jsx`·`cvpIntfText.js`, 상세 `docs/CVP.md` §16):
  DB 는 설명·세부 열이 NULL 이면 직전 값을 유지(COALESCE)한다 — '' 로 채우면 설명을 지운 것이 된다. `pick` 은 빈 문자열을 건너뛰므로 설명은 키를 직접 찾는다.
  도넛은 읽은 값만 세고 못 읽은 것은 회색 칸이다. ⚠ 설정 노드 경로와 duplex·MAC·MTU·mediaType 필드 이름은 실장비 미확인 추정이다.
- ⚠ **CVP 슬롯 전원(`ecb › LinecardN`)은 PSU 가 아니다 — 빈 슬롯/카드 전원 이상을 근거로 가른다**(v2.648, `cvp/parse.js judgeSlotPower`·
  `client.js slotEvidence`, 상세 `docs/CVP.md` §15): kind 는 psu 그대로(faultKey 불변 — 바꾸면 열린 장애가 영원히 보류), 표시만 '슬롯 전원(카드)'.
  그 슬롯의 링크 up 포트가 있으면 장애 → 주의, 다른 슬라이스는 있는데 그 번호만 없고 센서·트랜시버도 없으면 빈 슬롯(absent — removed 로 닫힘),
  근거가 모자라면 상태를 바꾸지 않는다. ⚠ ecb 의 뜻·'slice 번호 = 라인카드 슬롯' 은 실장비 미확인 추정이다.

  · v2.769(점검 R4-D5-2): 비-admin 응답의 BGP 라벨은 피어를 통째 '(주소 가림)' 으로 바꾸고 VRF 만 남긴다(`maskBgpLabel` — IPv6 정규식으로 피어를 찾지 않는다). `maskErrText` 는 IPv6('::' 축약·콜론 7개)도 상한 있는 선형 정규식으로 가린다 — 세 응답(overview·device·faults) 전부.
- **호스트 업링크 매칭(v2.920 — 설계 `docs/design/san-cvp-traffic/README.md` §4.2, A 단계)** — 판정은 `cvp/hostMatch.js`(순수 `matchUplinks`) 하나, 조회는
  `cvp/db.js portsByDesc`(설명 LIKE 로 넉넉히 뽑고 토큰 경계는 순수 모듈이 판정), 라우트 `routes/api/hostSan.js GET /hosts/:id/net-uplinks`, 화면
  `HostNetCvp.jsx`·`hostNetText.js`(네트워크 카드 NIC 표의 CVP 열 3개 + 업링크 블록). 회귀 `server/test/sanAttrib2920.test.js` ④ · 웹 `hostNetText.test.js`.
  ⚠ **이름이 통째로 주소인 호스트(2026-12-23 — 재현)**: 첫 점 앞(‘192’)으로 줄인 단서가 `to 192.0.2.99` 같은 남의 포트를 업링크로 붙였고, `10.…` 은 2자라 자기 포트도 못 찾았다. 짧은 이름은 `portmap.js shortOf` 하나(주소는 줄이지 않는다),
  설명 대조는 그 주소 **전체**일 때만(`descHasAddress` — 더 긴 주소 · 번호의 일부 · 범위의 끝 · ‘10/0/0/1’ 같은 자리는 아니다 · 범위는 **앞 세 마디가 같은 주소로 이은 것만**(‘2026.12.23 - 192.0.2.10’ · ‘192.0.2.10 - 25.6T’ · 대역이 다른 두 끝을 적은 설명은 자기 포트다 — 넓게 보면 자기 포트를 잃는다. 대신 두 대역에 걸친 범위의 끝은 맞은 것으로 본다) · 끝자리만 적은 범위(‘-20’ · ‘ ~ 20’)는 세 자리까지의 수이고 뒤에 숫자 · 소수점이 이어지지 않을 때만(‘-2026.12.23’ · ‘-25.6T’ · 다른 대역의 주소는 아니다. ‘-10G’ 는 구별되지 않아 뺀다) · 세 자리 수가 없는 주소의 ‘10-0-0-1’ 표기는 자리 번호와 구별되지 않아 보지 않는다 · IPv6 는 적힌 글자 그대로만이라 줄여 쓴 꼴이 다르면 못 찾는다).
  조회(`db.js portsByDesc`)도 주소 단서는 숫자로 이어진 것을 뺀다 — LIKE 만으로는 앞자리가 같은 포트가 상한 200 을 채워 자기 포트가 밀려났다(반증이 재현). 판정이 받는 표기는 조회도 뽑아야 한다(‘192-0-2-10’ 을 판정만 받아 두 화면이 달랐다). 회귀 `hostMatchAddr3126.test.js`(변이 26/26 · 범위 규칙을 두 번 고친 뒤 5/5 · 8/8).
  - **근거 없는 매칭을 만들지 않는다**: 근거 우선순위 LLDP(확정) → MAC 테이블(높음) → **포트 설명 일치(보통 — 지금 가능한 유일한 근거)** → 미매칭. 포탈 CVP 수집은
    LLDP·MAC 테이블·discards 를 아직 읽지 않으므로(위 항목들) 매칭은 전부 '보통' 이고 화면이 그렇게 말한다. 설명의 호스트 이름은 **토큰 경계**로 본다(`esx01` ⊄ `esx010`),
    MAC 은 콜론·하이픈·점·붙임 표기 전부. `vmnic0` 글자만으로는 호스트를 특정하지 않는다(어느 호스트나 vmnic0 이 있다). 같은 MAC 이 포트 3개 이상이면 '충돌' 로 표시만.
  - 방향은 스위치 포트 기준 **In = 서버 송신 · Out = 서버 수신** — 응답 `direction` 과 화면 띠·열 이름이 말한다. 값 없음은 '—'(0 금지).
    ✅ v2.923 정정: '드롭은 수집 전' 이었던 이 줄 — 드롭은 v2.922(3a)가 수집하고 v2.923(B-①)이 화면에 싣는다(아래 항목).
  - 범위 계정은 그 호스트 법인의 CVP 서버 행만(`rowOwnerOf` + `datacenterId`), 범위 검사(404)가 도구 키 검사(403)보다 먼저다(존재 은닉).
- ⚠ **v2.922(리눅스 성능 3a) — 포트 드롭 열 · 베어메탈 서버 NIC ↔ 포트 매핑은 hostMatch 하나**(`cvp/{parse,db,poller,push,hostMatch}.js` · `central/cvpEdge.js` · 회귀 `server/test/bmPerf2921Cvp.test.js`):
  - `parseCounters` 후보에 `inDiscards/outDiscards`(필드 이름 **추정** — Arista 공식 경로 미확인) → `portDelta` 의 `inDrop/outDrop`(못 읽으면 null · 리셋 null). `port_latest/port_sample` 에 `in_drop/out_drop`,
    `port_daily` 에 `in_drop_sum/out_drop_sum/in_drop_n/out_drop_n` — **ALTER 로 더한다**(`addPortDropCols` · 멱등 · 기존 행 null). 엣지 push 표본 행은 12칸(뒤 두 칸 드롭) — 구버전 엣지의 10칸 행은 드롭 null.
    해시 키(push RATE_KEYS)·adopt 병합·portSeries·portsByDesc 에도 넣었다. ⚠ 정정(반증 D3): 31140f2a 는 **중앙 정제(sanitizeCvpBody)가 표본 행을 10칸으로 잘라**
    드롭이 중앙에서 사라졌고(이 문장이 ‘정제에도 넣었다’ 고 잘못 적었다), 표본 적재(rateFromSample)가 장비 레코드의 드롭을 null 로 덮었다 — 지금은 12칸 행만 12칸으로 두고(구 엣지 10칸은
    10칸), 10칸 표본은 port_latest 드롭을 덮지 않는다(rateFromSampleNoDrop). 회귀는 **실제 수신 라우트**(POST /api/central/cvp-data)로 `bmPerf2921CvpRecv.test.js`.
  - 베어메탈 성능 화면의 포트 후보는 **v2.920 `hostMatch.matchUplinks` 를 재사용**한다(판정 두 벌 금지). 넓힌 것: `host.aliases`(서비스 태그) · 리눅스 NIC 이름(eno1·bond0 — 이름 단서와 함께일 때만 NIC 지목).
    ⚠ 고친 결함: `descHasName` 이 구분자 있는 이름(`bm-kr1-db01` · `esx-01`)을 설명 토큰 하나와 비교해 **영원히 매칭하지 못했다** → 이름도 나눠 연속 토큰열로 비교(경계 규칙 유지).
    ⚠ 반증 D7 보강(v2.922): 토큰열만 보면 ‘esx-01’ 이 ‘esx-01-b’·‘kr-esx-01’ 에 맞는 새 거짓 양성이 생겼다 → **하이픈·밑줄로 붙은 앞·뒤 토큰이 있으면 다른 호스트**로 본다
    (뒤는 NIC·역할 접미사 `JOIN_OK_RE` — vmnicN·ethN·enoN·mgmt·uplink 등 — 만 허용, 앞은 연결어 `JOIN_PREFIX_OK_RE` — to·link·srv 등 — 만 허용 · 앞 연장은 후보로도 남기지 않는다) ·
    여러 토큰 이름은 영숫자 3자 이상. 반증 36표본: 거짓 음성 0 · 거짓 양성 1(2자 이름 ‘10’ — hostMatchTerms 가 단서로 쓰지 않아 업링크 매칭에는 닿지 않음 — 2026-12-23 주소 규칙으로 0).
    **v2.920 대비 행동 변화**(릴리스 노트): 구분자 있는 호스트 이름이 이제 매칭된다 · ‘esx01-b’·‘kr-esx01’ 처럼 붙어 이어진 다른 이름은 더 이상 매칭되지 않는다(예전엔 토큰 ‘esx01’ 이 있어 맞았다).
  - PROFILES §10 매핑 출처: ① 수동 매핑 — v2.922 신규(`bmusage/portMap.js`) ② 포트 설명 매칭 — v2.920 hostMatch(가상화 호스트) 를 베어메탈로 확장 ③ LLDP · ④ MAC — **미구현**(경로 미확인).
- **v2.923(SAN·CVP 설계 B-①) — 포트 드롭을 화면에 싣는다**(수집·저장·push·정제는 위 v2.922 3a 항목 그대로 — 같은 일을 두 벌로 만들지 않았다):
  CVP 도구 장비 상세 포트 표·포트 사용량 표 ‘드롭(수/송)’ 열(`portUsage` 행에 `inDrop/outDrop`) · 호스트 상세 네트워크 카드 CVP 업링크 블록 KPI ‘업링크 에러/드롭 · 최근 24시간’ +
  포트별 24시간 합. 24시간 합은 `db.portWindowSums`(원시 표본을 JS 로 더함 — 집계 함수 두 개를 한 문장에 쓰지 않는다)이고 **값이 있는 표본만** 더해 표본 수(`dropN/samples`)를
  같이 준다 — 드롭 수집 전·구버전 엣지 10칸 표본은 빠진다(부분 합을 전체 합처럼 말하지 않는다). 데모 합성 포트·백필 행에도 드롭. 회귀 `server/test/cvpDropUi2923.test.js` · 웹 `hostNetText.test.js`.
- **v2.924(SAN·CVP 설계 B-②) — LLDP 이웃 · MAC 테이블(FDB) → 호스트 업링크 매칭 ‘확정 · 높음’**(`cvp/{client,parse,db,poller,push,hostMatch}.js` · `central/cvpEdge.js cleanL2` ·
  `routes/central.js` · `routes/api/hostSan.js` · 웹 `hostNetText.l2Text` · 데모 `mock/demo/cvp.js demoL2` · 회귀 `server/test/cvpL2924.test.js`):
  - **경로·필드는 추정**(LLDP `/Sysdb/l2discovery/lldp/status/local/1/portStatus` · FDB `/Smash/bridging/status/smashFdbStatus` — docs/CVP.md 표). 부품 주기(30분)에만 읽고
    `CVP_L2=false` 로 끈다. 경로 탐색 표본에 두 경로를 더했다. LLDP 는 링크가 올라온 포트만 따라가고 개체 이름은 포인터 경로 전체(포트 › remoteSystem › 번호 — 첫 조각이 로컬 포트).
  - ⚠ **FDB 는 `entitiesOf` 로 읽지 않는다** — 항목 키가 `{fid, addr}` 복합 객체라 `updKey`(첫 스칼라 = VLAN)로 이름을 지으면 같은 VLAN 의 MAC 이 한 개체로 합쳐진다.
    update 마다 값 + 키 객체를 함께 펼친다. 포트당 MAC 이 `FDB_PORT_MAX`(512)를 넘는 포트(스위치 사이 트렁크)는 버리고 `portsOverCap` 으로 밝힌다. 장비당 `FDB_MAX` 4096 · LLDP 512.
  - 저장은 **장비마다 최신 한 벌**(`l2_fdb`·`l2_lldp`·`l2_meta` — 배열이면 교체 · 같은 내용 해시면 다시 쓰지 않음 · null(못 읽음)은 실패 시각만 · undefined 는 그대로).
    장비 정리(pruneDevices)가 L2 행도 지운다. 엣지 이름 변형 모으기(adopt)는 L2 를 옮기지 않고 변형 행을 지운다(두 시각의 목록이 섞이지 않게 — 다시 보낸다).
  - **엣지 push 는 바뀐 장비만**(메타 해시 · 전량 갱신 주기) 별도 배열 `l2` 로 보낸다. **중앙이 `saved.l2` 를 수로 답할 때만** 보낸 것으로 친다 — 구버전 중앙은 필드를 버리고
    그 칸이 없으므로 `L2_UNSUPPORTED_HOLD_MS`(6시간) 동안 L2 를 싣지 않는다(매 주기 큰 본문을 헛보내지 않게). 새 중앙은 L2 가 없어도 `saved.l2 = 0` 을 준다.
  - 매칭 근거 순위 **LLDP(확정) > MAC(높음 — 물리 NIC MAC 학습) > VM MAC(높음 — 그 포트 학습의 절반 이상이 이 호스트 VM vNIC, 2개 이상 또는 학습 1개뿐) > 포트 설명(보통)**.
    포트 학습 수를 모르면 VM MAC 비율을 판정하지 않는다(트렁크일 수 있다). 한 포트가 여러 근거면 가장 강한 하나 + also. 판정 코어는 `hostMatch.matchL2 · mergeUplinks` 하나 —
    베어메탈 성능 화면(PROFILES §10 ‘③ LLDP · ④ MAC — 미구현’)도 같은 함수를 쓰면 된다(두 벌 금지). ⚠ ESXi 는 표준 vSwitch 에서 LLDP 를 보내지 않는다(분산 스위치에서 켜야 한다).
  - ⚠ **반증 1인(v2.924) 확정분 — 되돌리지 말 것**(재현 스크립트로 확인 · 회귀 `cvpL2924.test.js`):
    · H-1 MAC 근거는 그 포트 학습의 **절반 이상이 이 호스트 것**(NIC MAC + VM MAC)일 때만 · 그 포트의 **LLDP 이웃이 다른 장비면 버림** · Vxlan·Vlan·Loopback·Management 는 보지 않음 —
      vmk0(=vmnic0 MAC)을 MLAG peer 가 peer-link 에서 배워 스위치 사이 포트가 '높음' 업링크로 잡히고 호스트 송수신 합에 들어갔다(작은 법인은 포트당 512 상한 아래).
    · M-1 매칭은 **그 호스트 법인의 CVP + 법인 미지정 CVP** 만(전체 범위 계정도) · LLDP 이름은 양쪽 다 도메인이 있으면 전체 이름 일치 — 다른 법인의 같은 짧은 이름이 '확정' 으로 붙었다.
    · M-2 LLDP 추종 요청 상한 3배(`FOLLOW_REQ_MAX_BY_KIND`) · 잘리면 **부분 읽기**(`lldpPartial` — 읽은 포트만 바꾼다).
    · M-3 종류마다 읽은 시각(`fdbAt`·`lldpAt` — push·중앙 저장 모두) · 업링크마다 근거 나이(`l2At`) · 3시간 넘으면 ‘오래됨’ · 수집 현황에 마지막 읽기 실패 수.
    · L-1 push 가 장비마다 양보 · L-2/L-6 큰 L2 삭제는 COMMIT 밖 조각(chunkedDelete) · 중앙은 장비 레코드로 보고한 장비의 L2 만(`requireDevice`) · 고아 L2 는 prune 이 지운다.
    · L-3 NIC MAC 과 VM MAC 을 따로 조회(상한 때문에 NIC 행이 빠졌다) · L-4 FDB 알림 시각 순 · 같은 키 마지막 값 · deletes(배열·맵) · L-7 `saved` 가 없는 답(noDelegation)은 구버전 중앙으로 보지 않는다 · 보류는 `_last.l2HeldUntil`.
    · L-9 이웃 섀시 MAC 이 NIC MAC 이면 LLDP 일치(IP 로 알린 이웃) · NIC 목록이 없어도 portId 가 vmnicN 이면 그 이름.
    · 남긴 것(정직): L-5 vMotion·유지보수 직후 30분 FDB 와 지금 VM 목록이 어긋나 VM MAC 근거가 옮겨 간 쪽 호스트에 잠깐 붙을 수 있다(근거 나이로만 드러난다) ·
      L-8 FDB 응답이 본문 상한(BODY_MAX_BYTES 8MB)을 넘으면 그 장비는 매 주기 못 읽는다(사유가 남는다).
- **v2.925(SAN·CVP 설계 B-③) — ESXi vmnic 드롭·에러와 같은 1시간 스위치 드롭을 나란히 · ‘어느 쪽 드롭’ 판정**(`vcenter/nicPerf.js`(순수) · `soapClient.js fetchHostNicStats` ·
  `GET /hosts/:id/nic-stats`(`routes/api/vmMetrics.js`) · `cvp/db.js portWindowSums recentMs` · net-uplinks `hour` · 웹 `HostNicCounters.jsx`·`hostNicText.js` · 회귀 `server/test/esxiNic2925.test.js` · 웹 `hostNicText.test.js`):
  - ESXi 쪽은 **주기 수집이 아니다** — 호스트 상세 ‘네트워크’ 카드의 버튼으로만 vCenter QueryPerf 를 instance ‘*’ 로 한 번(로그인 1회 · `net.{droppedRx,droppedTx,errorsRx,errorsTx,packetsRx,packetsTx}.summation`
    · 실시간 20초 × 180 = 최근 1시간). 게이트는 형제 `/hosts/:id/metrics` 와 같다(inv.hosts · 범위 밖 404 · 인증 정지 vCenter 는 로그인하지 않음). 같은 호스트 동시 요청은 진행 중인 조회 하나를 함께 쓴다(캐시는 아니다).
  - 집계 계열(instance '')·이름이 이상한 인스턴스는 버리고 vmnic 은 64개 상한. vCenter 결측(-1)은 0 으로 세지 않는다 — 값이 있는 표본만 더하고 결측이 섞이면 `partial`(화면 ‘(일부)’).
    카탈로그에 없는 카운터는 `missingCounters` + 그 칸 null. ⚠ ‘실시간은 통계 레벨과 무관’ 은 VMware 문서 기준이고 실장비로 확인하지 못했다(계열이 비면 ‘—’ 와 안내).
  - 스위치 쪽은 net-uplinks 의 `hour`(같은 원시 표본에서 최근 1시간 — `portWindowSums({ recentMs })`, `day` 모양은 그대로). 판정은 **방향 짝**:
    서버 수신 = 스위치 Out 드롭 ↔ ESXi droppedRx · 서버 송신 = 스위치 In 드롭 ↔ ESXi droppedTx. 양쪽 값이 다 있을 때만 ‘ESXi 쪽 · 스위치 쪽 · 양쪽 · 드롭 없음’,
    결측이 섞인 0 · 매칭 포트 없음/둘 이상은 ‘판정 보류’(한쪽에만 드롭이 보이면 그쪽 드롭만 말한다). 판정 코어는 웹 `hostNicText.sideVerdict` 하나.
  - 데모는 `synthNicStats`(인벤토리 NIC 이 없으면 가상 스위치 업링크 이름) — 몇몇 호스트의 한 NIC 에만 수신 드롭.

- **CVP EndpointLocation(v2.935 — 설계 `docs/design/san-cvp-traffic/README.md` §10, 회귀 `test/cvpEndpoint2935.test.js` · `cvpEpReview2935.test.js`)**
  - 경로 · 필드는 공개 proto 기준 **추정**(`GET /api/resources/endpointlocation/v1/EndpointLocation?key.searchTerm=<MAC>` · 2021.1+ · 단건). 파서는 관용 — JSON 이 아니면 parsed:false(위치 없음과 구분).
  - 404 는 본문으로 가른다(`endpoint.js notFoundKind`): 구체적 not found = 위치 없음, ‘Not Found’ 한 마디는 **답한 MAC 없이 8번 이어질 때만** 미지원(pNIC MAC 몇 개가 안 배워졌다고 CVP 전체를
    미지원으로 적지 않는다). 연결 실패 · 401 · 403 이 3번 이어지면 그만 묻는다. 인증 정지 CVP 는 버튼으로도 로그인하지 않는다(`cvpAuthGuard`).
  - 대상 고르기(`pickEndpointMacs`)는 셋 다 **오래전에 물은 것부터** · 호스트 몫 절반 — 스냅샷 순서로 고르면 같은 앞부분만 계속 묻는다(반증 M-1 재현).
    **엣지에서는 법인 필터를 건너뛴다** — 법인 할당표(datacenters.json)는 중앙에만 있다(반증 H-1 — 엣지에서 묻는 MAC 이 0개였다).
  - 업링크 근거(`hostMatch.matchEndpoint`): MAC 마다 가장 높은 likelihood 위치만 · 물리 아닌 인터페이스 · LLDP 이웃이 다른 장비인 포트 제외(B-② H-1 과 같은 방어).
    VM 위치 판정은 net-uplinks 와 같은 호스트 업링크(LLDP 이름 규칙 + 위 규칙)로 하고, 위치 모르는 업링크 NIC 이 있거나 LAG 면 **판정 보류**(거짓 불일치 금지).
  - 엣지 push 커서는 `ep_meta.seq`(쓸 때마다 늘어나는 순번) — 물어본 시각(at)으로 자르면 같은 at 경계 · 늦게 커밋된 작은 at 을 건너뛴다. 엣지 이름은 대소문자를 가리지 않는다(큐 · DB owners).
  - 라우트: 범위 밖 404 → 도구 키 cvp 403 → 역할(admin · operator — `toolActorOf`, 인증 꺼짐도 익명 역할) → **쓰기 범위 밖 403**. 범위 계정 + 법인 미지정 vCenter = CVP 0대.
    비-admin 의 오류 사유는 `maskErrText` 로 가린다. DB 를 못 읽으면 ‘아직 안 물음’ 이 아니라 ‘읽지 못함’. 주기 숫자 · 켜짐은 API 값(partsEveryMs · scan).
  - v2.940(회귀 `test/sanCvpRest2940.test.js` ①②): 반증 L-10 — 엣지 시각이 수신 시각으로 잘리면 원본을 `ep_meta.edge_at` 에 따로 두고 VM 위치 카드가 '엣지 시계 +n분' 을 보인다.
    주기 요약(`endpoints`)은 엣지 상태 정제(`cleanStatus`)가 아는 필드만 받아 넘기고(예전에는 버렸다) CVP 도구 서버 표 '위치 조회(주기)' 열이 보여 준다(못 읽은 수는 '—').
  - v2.966(회귀 `test/cvpEpStartup2966.test.js` · 변이 3/3): 위치 조회 시각(`poller._epAt`)은 **부품 주기(`_partsAt`)와 따로** 센다. 예전에는 부품 주기에 묶여 기동 직후 첫 주기
    (vCenter 첫 수집 전 — 인벤토리가 빔)에 묻는 MAC 이 0개인데도 그 주기를 '했다' 로 쳐서 다음 부품 주기(기본 30분)까지 위치 칸이 비었다. 이제 인벤토리가 비면(`inventoryReady`)
    묻지도 소모하지도 않고, 부품 단계가 예산을 다 써 건너뛴 주기(`stopped:'budget'`)도 소모하지 않는다(다음 폴링은 부품 주기가 아니라 예산이 남는다 — 이 분기는 데모로 재현이 안 돼 테스트 밖).
    인증 · 연결 멈춤은 소모한다(매 폴링 재시도로 두드리지 않게).

- **전체 점검 25회차(`cvpIpamFullAudit25`)**: 설정 파일을 못 읽으면 ~~보존 정리 보류~~ → **27회차 정정: 설정 상한(원시 90일 · 일 롤업 3650일)으로만 정리**(`poller.prunePerSettings` — 기본 원시 7일 · 일 롤업 730일로 지우던 것 · 전면 보류는 디스크가 끝없이 찼다) ·
  확정은 두 보존을 최대값으로 · GET `loadError` · PUT 409(화면은 `requireChanged` — 27회차 D-2) · 27회차 D-6: 수정의 중복 검사는 **주소 · 담당을 바꿀 때만** · 메시지에 상대 서버 이름 ·
  등록부 저장 · 삭제 · pull 반영은 쓰기 성공 뒤에 메모리 교체 · 수정에도 주소 + 담당 중복 검사 · 엣지 상태 authStopped 시각은 수신 시각으로(tsClamp).

- **CVP 포트 구성도(v3.37 — 설계 `docs/design/cvp-port-map/README.md`, 회귀 `server/test/cvpPortMap337.test.js` · 웹 `cvpPortMapText.test.js`)**
  - 판정 코어는 **서버 `cvp/portmap.js` 하나**(배치표 · 분류 · 연결 근거). 웹 `cvpPortMapText.js` 는 색 · 칸 묶기 · 문장만 — 분류를 웹에서 다시 하지 않는다.
    트랜시버 → 포트 매핑(`xcvrMapOf` · `intfOfPartName`)만 웹 `cvpIntfText.js` 와 두 벌이고, 테스트 ④ 가 같은 입력으로 대조한다.
  - **배치표(`FACEPLATES`)는 사진으로 확인한 모델만** 넣는다(공개 NetBox devicetype-library 의 Arista 전면 · 후면 사진 판독). 확인 못 한 모델을 짐작으로 넣지 말 것 —
    없는 모델은 번호 규칙(`source:'rule'`)으로 그리고 화면이 '번호 규칙(실물 배치 아님)' 이라고 말한다. 7504N 은 섀시만 확인 — 카드 안은 번호 규칙(`cardRule`)이고 슬롯 번호 매김도 추정.
  - 분류: admin down → 꺼짐 · oper up → 사용 · oper 모름 → 확인 불가 · 링크 없음 + **설명 null(못 읽음) → 확인 불가(예비로 세지 않는다)** · 설명 있음 → 확인 필요 ·
    설명 '' → 예비(배치표의 RJ45 칸 = 구리 · 트랜시버 꽂힘/빈 케이지 · 트랜시버 목록 못 읽음이나 목록에 없음 = 'GBIC 모름'). 관리 포트는 그리되 개수에서 뺀다.
  - 연결 근거는 **링크가 올라온 포트만**: 설명 낱말 ↔ LLDP sysName(도메인 뗀 이름 포함) 일치 · 불일치(지금 붙은 상대 = LLDP 를 표시) · LLDP 만 · 설명만 · 근거 없음.
    장비의 LLDP 를 읽은 적이 없으면(`l2_meta.lldp_at` null) 일치/불일치를 판정하지 않고 `lldpUnread` 로 '설명만(LLDP 못 읽음)' 이라고 말한다 — 이웃 없음으로 단정하지 말 것.
    설명에서 이름 뽑기 · 낱말 나누기는 200자로 먼저 자르고 문자 하나 구분자로 나눈다(선형 — 테스트 ⑤).
  - 라우트 `GET /tools/cvp/portmap`(장비 1대) · `/tools/cvp/portmap/summary`(전 스위치 · LLDP 없이 분류만)는 형제 CVP 라우트와 같은 게이트(tools + `fullScopeOnly` — 범위 계정 403).
    비-admin 은 설명 · LLDP 문자열을 `maskErrText` 로 가리고 LLDP chassisId(MAC)는 누구에게도 싣지 않는다. 장비 · 엣지 왕복 0 — 엣지 수신 계약은 바꾸지 않았다.
  - 화면: 전역 `tbody td { white-space: nowrap }` 때문에 긴 칸이 표를 넓힌다 — 설명 · LLDP · 장비 칸은 `whiteSpace:'normal'` + `minWidth` 를 함께 준다(Chromium 판독에서 찾은 넘침).

- **CVP 네트워크 기능 2차(v3.38 — 설계 `docs/design/cvp-network-features/README.md` §9, 회귀 `server/test/cvpNet338.test.js` · 웹 `cvpNetText.test.js`)**
  - 판정 코어는 서버 순수 모듈 하나씩: `cvp/linkq.js`(④ ⑩) · `cvp/portplan.js`(⑤ ⑨) · `cvp/opticstrend.js`(⑮) · `cvp/topology.js`(⑥ ⑦ — `switchIndex` · `uplinkPortsOf` 는 위치 찾기 · 예측도 같이 쓴다) ·
    `cvp/locate.js`(①) · `cvp/snapdiff.js`(⑬) · 직선 추세는 `cvp/trend.js` 하나. 웹 `cvpNetText.js` 는 문장 · 색 · 배치만 — 판정을 웹에서 다시 하지 않는다.
  - 라우트는 `routes/api/cvpNet.js`(형제 cvp.js 와 같은 게이트 — tools + `fullScopeOnly`, 범위 계정 403). 스냅샷 찍기 · 지우기는 `requireRole('admin','operator')` + 감사 로그.
    비-admin 은 설명 · LLDP 문자열을 `maskErrText`, 비교의 BGP 피어 주소는 '(주소 가림)'(maskPeers 와 같은 등급). 장비 · 엣지 왕복 0 — v3.38 에서는 **엣지 수신 계약을 바꾸지 않았다**(중앙이 받던 장비 레코드 · 표본으로 계산 — ⚠ v3.41 는 info 에 mlagStatus · cfgReadAt 를 더했다: 아래 v3.41 항목).
  - 일 기록 표(`cvp.db`): `port_lastlink`(포트별 마지막 링크 날 — **최신 전용 표**, port_daily GROUP BY MAX 로 만들지 않는다) · `dev_linkhist`(장비 기록 시작 날) · `port_flap_daily` ·
    `dev_port_daily` · `xcvr_daily`. 쓰기는 기존 적재 경로 안(`insertSample` · `saveDevices` 트랜잭션)에서 upsert(스칼라 MIN/MAX). **옛 레코드(ts ≤ 저장된 ts)는 플랩 · 포트 수 · 광량을 쓰지 않는다**(순서 뒤바뀜을 플랩으로 세지 않게 — 테스트 ⑦).
    플랩 = 직전 oper 'up' → 지금 down/nolink + 관리상 켜짐. 광량 일 최저는 `optic.linked === true` 만 · -60 ~ +15 dBm 밖은 못 읽은 값. 일 기록 3종은 일 롤업과 같은 보존일로 정리, 최신 표 2종은 `pruneDevices` 가 장비와 함께 지운다.
  - v3.38 이전 기록의 마지막 링크 날은 `backfillLastLink`(장비마다 트랜잭션 + 양보 · `cvp_kv` 표지로 한 번)가 옮긴다 — 회수 조회가 기다리지 않고 시작만 하고 `backfilling` 을 밝힌다.
  - 요청 경로 조회는 **날 하나씩**(`day` 단독 인덱스) + `createYielder` — 오류 합 · 플랩 · 포트 수 · 광량. 업링크 사용률은 포트마다 PK 범위 + 양보(상한 2,000 포트).
  - '못 읽은 값' 규칙: 오류 카운터를 기간 안에 한 번도 못 읽은 포트는 '판정 못 함'(0 이 아니다) · 기록 시작 뒤 한 번도 링크가 없던 포트는 일수로 세지 않는다(never) ·
    장비 기록이 없으면 회수 후보 아님 · 예측은 기록 90일(GBIC 14일) 미만이면 '기록 부족', 목표 쪽으로 늘지 않으면 '예측 없음' · 양끝 비교에서 한쪽 null 은 '비교 못 함' · 스냅샷의 못 읽은 묶음은 null(빈 배열과 다르다).
  - 토폴로지 이름 맞추기: 전체 이름(소문자) 우선, 짧은 이름(첫 점 앞)은 **하나뿐일 때만**(다른 법인 동명 장비를 잇지 않는다). 층은 자동 추정(서버 이웃 있음 = leaf · 스위치 이웃 2+ = spine).
  - 위치 찾기: IP → MAC 은 vCenter 인벤토리로만(스위치 ARP 표는 수집하지 않는다 — 화면이 밝힌다). 답 = 이웃이 CVP 스위치가 아닌 포트, LLDP 로 못 가르는 포트(채널)는 배운 MAC 64개 이상이면 업링크로 본다(basis 'macs' — 추정).
  - 스냅샷: 장비마다 gzip JSON 한 행 · 50대씩 트랜잭션 · 반쪽 스냅샷은 지운다 · 최근 30개 · 180일(`SNAP_MAX` · `SNAP_RETENTION_DAYS`) · 동시 1건(409). 한쪽이 한 CVP 만 찍었으면 비교도 그 CVP 만(나머지를 사라짐 · 새로 생김으로 지어내지 않는다).
  - 데모: `mock/demo/cvp.js demoFabricLinks`(leaf ↔ spine 양쪽 LLDP · 일곱 번째 leaf 설명 불일치 · 아홉 번째 MTU 불일치) · `demoNetHistory`(`db.importNetHistory` — 지금은 데모 시드만 쓴다). 이름 · 수치는 가상.
  - 남긴 것(다음 차수): ② 설정 백업 — 새 수집(엣지 계약 변경)이라 v3.38 · v3.41 모두 하지 않았다. ~~③ 버전 준수 · ⑧ MLAG/채널 이중화~~ → **v3.41 에 구현**(아래 항목). ⑪ 트래픽 흐름 · ⑭ 경로 추적은 예약 작업(아직 등록하지 않음).
- **빈 칸 점검 · ③ 버전 준수 · ⑧ 이중화(v3.41 — 사용자 실장비 캡처: DCS-7280SR-48C6 · EOS 4.27.4M 포트 표의 속도 · VLAN · LAG · 수신 · 송신 · 오류가 전부 '—', 회귀 `server/test/cvpRedundancy339.test.js` · 웹 `cvpNetText.test.js`)**
  - **VLAN · 채널 소속은 인터페이스 상태 노드(intfStatus)에 없다**(추정 — parseInterfaces 의 pick(vlan · lag)은 실장비에서 늘 비었던 것으로 본다. 데모만 값을 채웠다). 부품 주기에 따로 읽는다:
    `switchport`(…/bridging/switchIntfConfig/switchIntfConfig) · `lagMember`(…/lag/input/config/cli/phyIntf 외) · `mlag`(…/Sysdb/mlag/status) — **경로 · 필드 이름 모두 실장비 미확인 추정**, 경로 탐색 표본(PROBE_PATHS)에 5곳을 더했다.
  - 새 장비별 종류는 **`kinds`(종류별 상태 표 ks)에 반드시 등록**한다 — 빠지면 readKind 가 던져 그 장비의 카운터 · BGP · 부품 · LLDP 까지 부품 주기마다 잃는다(v3.41 개발 중 통합 테스트 ② 가 잡은 결함 · 변이로 고정).
  - 채널 소속이 포인터(`lag: {ptr:[…,'Port-Channel10']}`)로 오면 entitiesOf 가 필드로 세지 않는다 — `rawLagScan` 이 알림을 한 번 더 훑는다. **컬렉션의 포트별 포인터는 소속 값이 아니다**(세면 빈 맵으로 '읽음' 이 되어 포인터를 따라가지 않는다 — 변이로 고정).
  - 부품 주기 사이에는 수집기 메모리의 직전 값(`_l2cfg` — 키 = CVP id + 장비 시리얼)을 `L2CFG_TTL_MS`(부품 주기 3배) 안에서만 쓴다. 재시작 뒤 첫 부품 주기 전은 비어 있다(모름).
    '채널 없음' 과 '소속 못 읽음' 은 둘 다 lag '' 라 **info.cfgReadAt(VLAN · 채널을 읽은 시각)** 로 가른다.
  - 엣지 → 중앙 info 에 `mlagStatus`(칸 여섯 + at) · `cfgReadAt` 를 더했다 — `db.INFO_KEYS` 와 `central/cvpEdge.cleanInfo` 를 **같이** 고친다(아는 칸만 · 문자열 64자 · 시각은 수신 시각으로 자름 — 변이로 고정).
  - 속도: 'speed' · 'bandwidth' · 'speedEnum' 에 값이 없으면 이름에 speed · linkmode 가 든 필드에서 **단위가 붙은 값만**(자동 협상 · 광고 · 지원 칸 제외). 단위 없는 수는 추정하지 않는다.
  - 장비 상세 › 포트의 **'모든 포트가 비어 있는 칸 — 이유'** 는 웹 `cvpNetText.emptyColumnNotes` 하나(근거 = 그 CVP 의 usedPaths · missing · seenFields — 장비별이 아니다). 단정하지 않는다.
  - ③ 버전 준수(`cvp/compliance.js` · `GET /tools/cvp/compliance`): **새 수집 없음** — v2.641 CVP 단위 항목(인벤토리 준수 코드 · bugexposure · lifecycle)을 그대로. 포탈은 판정하지 않고 상태만 나눈다 —
    '0000' 만 준수로 읽고 다른 코드는 그대로 보인다(뜻을 지어내지 않는다) · 읽었는데 값이 없으면 '공지 없음' · 못 읽었으면 '못 읽음' · 종료일은 소프트웨어 · 하드웨어 중 이른 날, 180일 안 = 곧.
  - **수명주기 날짜는 epoch ms 숫자다**(parse.tsOf · cleanInfo) — 읽기는 `compliance.lifeMs` 하나. Overview 의 '지원 종료 지남' 은 v3.38 까지 `Date.parse(숫자)` = NaN 으로 **한 번도 세지 못했다**(v3.41 수정 · 테스트 ④).
  - ⑧ 이중화(`cvp/redundancy.js` · `GET /tools/cvp/redundancy`): 채널 = 관리상 켜진 멤버 중 링크 올라온 수(전부 ok · 일부 degraded · 0 down · 모르는 멤버 섞임 unknown · 전부 꺼짐 off).
    MLAG = active + connected + 피어 링크 up 이면 ok · disabled = 안 씀 · 상태 못 읽음 = unread(인벤토리 'MLAG 켜짐' 은 함께만). **장애로 열지 않는다**(화면만 — 시안 §6-5 기본값).
  - 반증 1인(v3.41) 반영: 포인터 추종이 잘리면 **부분 맵**(직전 완전한 맵 유지 · 없으면 맵에 없는 포트를 비우지 않고 cfgReadAt.lagPartial) · MLAG ok 는 협상 · 피어 링크를 **둘 다 읽고** 정상일 때만 ·
    내려간 멤버가 확인되면 모르는 멤버가 섞여도 이중화 상실 · 기억 시간 = 부품 주기 × 3 · MLAG 는 포트 목록 없이도 · 엣지 정제 `SAMPLE_KINDS_MAX` 32 · `cleanProbes` 는 `PROBE_MAX`(예전 28 고정이 새 경로 표본을 버렸다) ·
    빈 mlagStatus 는 싣지 않음 · 채널 표에 포트 개체가 있으면 소속 칸 없는 포트 = 채널 없음(연속 실패 차단 방지) · 'flags' 가 lag 에 맞지 않게 칸 이름 전체 일치 · hwEndOfLife 는 지원 종료 판정에서 뺌(뜻 미확인) · 비관리자 MLAG 문자열 가림.
  - 남긴 것: ② 설정 백업(다음 차수 · 보관 결정 = 비밀 줄을 가린 판을 중앙에). 속도 · 처리량 빈 칸은 실장비 '읽은 경로' 원문 표본을 받아야 원인을 확정한다(이번 보강은 추정 후보). MLAG 는 운영 상태인데 부품 주기(30분)로 읽는다(반증 E3 — 화면이 읽은 시각을 보인다).
- **버그 점검(실제 릴리스 v3.46.0 — 코드 · 테스트 표지는 v3.42: main 이 v3.45 까지 먼저 나가 번호만 올렸다 · 사용자 요청 '버그 안 나올 때까지' · 5축(판정 · DB/수집/엣지 · 보안 · 성능 · 웹) × 반증 1인 × 4회차 · 회귀 `server/test/cvpBugRound342.test.js` · `cvpPushPartial342.test.js` · 웹 `cvpBugRound342.test.jsx`)**
  - **채널 소속 '' 는 DB 에서 NULL 이 된다**(`txt('')`) — 새 화면 라우트는 장비 `info.cfgReadAt.lag`(lagPartial 아님)가 있을 때만 NULL 을 '' 로 읽는다(VLAN 도 같은 규칙). '' 를 그대로 저장하면 안 된다 — 파서가 소속 필드가 없을 때도 '' 를 준다(못 읽음이 '소속 없음' 으로 둔갑).
  - **포트 목록을 못 읽은 장비(portsRead=false)의 옛 port_latest 행은 새 화면에 싣지 않는다**(`cdb.portRowsOf` — 장비별 PK 조회 + 양보 · 몇 대인지 `portsUnread`). 스트리밍이 끊긴 장비는 마지막 포트가 무기한 남는다.
  - **일부 목록(`portsPartial` — 포인터 추종 · 파서 · 엣지 상한에 잘림)은 옛 포트 행을 지우지 않고 포트 수(고갈 예측)도 적지 않는다**. 빠진 옛 행은 **저장할 때** oper 'unknown' · 처리량 NULL 로 적는다(`markPortsStale` — ts 는 마지막으로 본 때 그대로 · **rate_ts = 모름이 된 시각**) · 모름이 된 지 `PARTIAL_STALE_KEEP_MS`(7일)가 지나면 지운다(`delPortsStaleOld` — 보류에는 시한 · 시한 삭제가 표시보다 먼저: 반대면 오래 조용하던 장비의 행이 표시 직후 지워진다). 밀린 표본은 '모름' 행의 처리량을 다시 채우지 않는다(`rateFromSample` 가드). 읽는 쪽은 아무것도 보정하지 않는다 — 2회차의 '읽을 때 보정'(staleOperFix)은 읽기 경로 4곳이 빠지고 엣지 · 중앙 기록이 어긋나 3회차에 걷어냈다. 엣지 push 레코드에는 옛 행을 싣지 않고(`deviceRecordsFor` — 장비 ts 보다 오래된 포트 행) 표지(info.portsPartial · INFO_KEYS · 엣지 정제)만 보낸다 — 중앙이 같은 saveDevices 로 자기 옛 행을 스스로 표시한다. 전후 비교는 'unknown' 을 값으로 보지 않고(`snapdiff.linkWord`) 한쪽만 모르면 '비교 못 함(portState)'. 플랩: 빠지기 직전에 올라와 있던 포트는 기억해 두었다가(`_staleWasUp` — 프로세스 메모리) 다시 보였을 때 내려가 있으면 플랩으로 센다(재시작하면 그 사이 한 번을 못 셀 뿐이다). 본문에는 일부 목록 표지(`pp`)를 실어 양쪽 다 일부여도 '비교 못 함(portState)'. 4회차: 기억은 **그때 모름으로 적은 바로 그 행**에만 쓴다(기억 = 포트 키 → 모름으로 적은 시각 · 행의 rate_ts 와 같을 때만 참 — 행이 지워지는 경로를 일일이 따라가 기억을 지우지 않는다) · 장비가 **원래 '모름' 으로 보고하던 포트**는 목록에서 빠진 때 rate_ts 를 찍어 그때부터 시한을 센다(`stampNativeUnknown` — 시한 삭제보다 먼저) · 한쪽이 일부 목록이면 전후 비교가 포트 '사라짐' · '생김' 을 세지 않는다.
  - 추세 창은 **날짜**(최근 N일)로 자르고 마지막 기록이 오래되면 `stale`(값을 '지금' 으로 쓰지 않는다 · lastAt · GBIC 는 lastRx — 임계 이하면 위험 쪽). 예측 지평선은 응답 `horizonDays`(화면에 '1년' 을 박지 않는다).
  - 토폴로지: 이름 색인은 **같은 CVP 전체 → 같은 CVP 짧은 이름 → 전역 전체 → 전역 짧은** 순서 · 단계 안 여럿이면 스트리밍 중인 하나 · 못 고르면 `AMBIG`(링크도 '기타 이웃' 도 아니다 · 업링크로는 센다). IP 이름은 통째로(`shortOf`).
    관리 포트(`ma*`)는 **양쪽 끝 모두** 링크 · 업링크 · 층에서 뺀다. 층 = 스파인 후보는 전체 스위치 이웃 수, 리프 판정만 MLAG 피어를 뺀다(피어 = 직접 연결 + 나머지 이웃 공유 ≥ 큰 쪽의 절반 + **서로 유일한 최고 후보**(점수 = 공유 비율 먼저 · 같으면 공유 수 — 공유 수만 보면 스파인 MLAG 쌍이 있을 때 리프 ↔ 스파인이 진짜 피어와 동점) — 동점이면 쌍을 정하지 않는다: 장비 키 순서가 층을 바꾸면 안 된다). 4대 대칭 구성은 모양만으로 가를 수 없다(결정 필요 D-8 — MLAG 상태로 확정하는 것이 다음 작업). 화면의 이웃 수는 피어 포함.
    양끝 비교의 '설명이 가리키는 상대' 는 설명 어디에든 상대 이름이 있으면 같음(`portmap.descMentions` — 포트 구성도 연결 근거와 같은 판정) · 없으면 **다른 알려진 스위치**를 가리킬 때만 다름(MLAG-PEER-1 · ISL-1 류 · 자기 이름 제외). 이름 색인은 도메인까지 쓴 이름을 도메인이 다른 FQDN 장비의 짧은 이름으로 맞추지 않는다. 짧은 이름 함수는 `portmap.shortOf` 하나. 양쪽 설명 링크는 합치지 않는다(상대 포트 짝을 지어내게 된다 — 결정 필요 D-6). 4회차: 짧은 이름 후보는 **한쪽이 다른 쪽의 라벨 단위 접두**일 때만('leaf1.dc1' ↔ 'leaf1.dc1.corp.com' 은 같고 'spine1.kr.corp' ↔ 'spine1.us.corp' 는 다르다 — '장비 이름에 도메인이 없을 때만' 은 이름 자체에 점이 든 장비를 스위치 아님으로 만들었다) · 설명 링크의 상대는 **첫 장비 이름꼴 낱말**이고, 그 낱말이 자기 자신일 때만('leaf1:Et49 <-> spine1:Et1') 다음 낱말로 넘어간다(`portmap.deviceNamesFromDesc`) — 낱말 전부에서 스위치를 찾았더니(4회차 첫 수정) 서버 포트 설명에 **언급만 된** 스위치('esx01 vmnic2 (moved from leaf2 Et10)')로 거짓 선을 긋고 그 선이 층 추정까지 뒤집었다(수정 검토 F1 — 추정 선은 층 · 피어 추정에도 들어간다).
  - QSFP: 트랜시버 이름이 칸(Ethernet49)이고 포트가 레인(Ethernet49/1)이면 레인으로 링크를 본다 — 레인 행이 모두 올라왔거나 **첫 레인(/1)만 올라왔고 속도가 40G 이상 · 모름**(단일 포트 모드 — /2~/4 는 비활성 레인)이면 링크 있음 · 그 밖에 일부만이면 `lanesPartial`(Rx 판정 안 함 — 링크 없음도 아니고 재고는 링크 있음 · 장애 닫힘 NO_LINK 아님). 새 optic 필드는 엣지 정제 화이트리스트에도.
  - 무거운 CVP 조회 8개(링크 품질 · 회수 · 예측 · GBIC 추세 · 토폴로지 · 이중화 · 전후 비교 · 전 스위치 여유)는 `cvp/heavyGate.js heavyJson` — **같은 키(라우트 · 관리자 판본 여부 · 값)는 계산 하나를 함께 기다린다** · 줄(lane)마다 동시 2건(무거운 줄 · 가벼운 줄 = 위치 찾기) · 줄 16 · **동시에 기다리는 수로는 거절하지 않는다**(3회차의 '계정당 3' 은 줄이 비어도 4번째를 거절해 공용 계정 · 인증 꺼짐에서 정상 사용이 막혔고, 4회차에 걷어냈다) — 대신 계정마다 **새 계산을 시작하는 횟수**(`START_BURST` 건을 모아 쓰고 `START_REFILL_MS` 마다 1건 회복 · 합류는 세지 않는다 · 계정 이름이 없으면 4배 — 한 계정이 '보내고 바로 끊기' 를 되풀이하면 끊긴 계산의 첫 구간만으로 자리가 내내 찼다) · 차례는 **계정 간 공평하게**(돌고 있는 계산이 적은 계정 것부터 · 한 계정은 줄의 절반까지 — 계정 이름이 없으면 따지지 않는다) · **계산을 시작하지 못하고** 빠진 요청(줄에서 취소 · 시작 직전 떠남)은 시작 횟수를 돌려받는다(자리가 찬 동안 탭을 넘기면 돈 계산이 0건인데 429 가 났다) · 시각이 뒤로 가면 회복 기준을 지금으로 당긴다 · 계산은 **다음 매크로태스크에서** 시작하고 시작 직전에 떠났는지 본다(양보 없이 끝나는 짧은 계산 12건이 마이크로태스크로 한 덩어리가 됐다) · 긴 키 값은 자르지 않고 해시(앞 200자가 같은 다른 요청이 같은 본문을 받았다) · 기다리는 요청이 없으면 줄에서는 바로 빼고 돌던 계산은 **확인 지점(`hx.check()` · DB 조회의 `stop`)에서 멈춘다**(멈추기로 한 순간 합류 표에서 지운다 — 떠난 요청은 조용히 끝낸다) · 자리는 계산 finally 에서 · 줄이 차면 **429 + Retry-After**(503 은 웹이 '업그레이드 중' 으로 바꾸고 자동으로 두 번 더 보낸다) · 형식 검증(400 · 404)은 그 앞에. 계산 함수는 응답 객체에 손대지 않고 `{ status?, body }` 를 돌려준다(여러 요청이 같은 결과를 받는다 — 요청별 값을 계산 안에서 쓰지 말 것 · 키에 넣을 것). 위치 찾기는 가벼운 줄(lane 'light')로 — 줄 밖이면 동시 12건이 정지 0.7초를 쌓는다 · **답에 나온 장비의 LLDP · 채널만** 읽는다(전 장비 LLDP 를 검색마다 읽지 않는다). 답 장비가 `LOCATE_DEVS_MAX` 를 넘으면 **상한 안 장비의 행만** 판정해 싣고(LLDP · 채널 · MAC 수를 같은 집합으로 — `fdbPortTotals(…, { max })`) 뺀 대수를 `devicesOmitted` 로 밝힌다(상한 밖 장비의 업링크가 근거 없는 '가장자리' 로 나왔다). 웹은 `cvpHeavy.js fetchHeavy`(자동 재시도 없음 · 긴 시한 — 위치 찾기는 `fetchJson(…, { retries: 0 })`)로 부르고 effect 정리에서 취소한다(버린 요청이 줄을 차지하지 않게). 2회차 판(전역 한 줄 · 미들웨어 · 503)은 가벼운 조회가 기다리고(0.4 → 4.5초) 같은 조회가 합류하지 않아 3회차에 다시 만들었다. 요청 경로 큰 조회: LLDP 는 장비 단위 `.all` + 양보(커서를 연 채 양보하면 saveL2 교체 때 옛 행 + 새 행이 섞인다) · 일 표는 **rowid 쪽 단위**(`eachDay` — 커서를 연 채 양보하면 WAL 체크포인트가 밀려 첫 COMMIT 이 91~181ms 멈춘다 · 날 하나를 한 번에 읽으면 조각이 86~184ms).
  - 비관리자 MLAG 문자열 가림은 장비 목록 · 상세(`publicInfo`) · 이중화 모두. `maskErrText` IPv4 끝 조건은 `(?!\d|\.\d)`(문장 끝 마침표).
  - 스냅샷: 삭제는 머리 행을 먼저 done=2 로 · 저장은 `done=0` 일 때만 완료(경쟁 → `SNAP_GONE` 409) · 읽은 뒤 머리 재확인 · 깨진 행은 '비교 못 함'(범위로 거른다) · 범위가 다른 스냅샷끼리 비교 400 · 범위 입력이 글자가 아니면 400.
  - 엣지 push: 여러 청크 가운데 **뒤 청크만 실패**하면 앞 청크의 레코드는 중앙에 이미 들어갔다 — 그 push 에 실었던 장비의 '보낸 해시'(레코드 `_sent` · L2 `_l2Sent` 둘 다 — 이벤트 · 표본 · EndpointLocation 은 커서라 틈이 없다)를 지워 다음 주기에 해시와 상관없이 다시 보낸다(안 그러면 상태가 예전에 보낸 것과 같아졌을 때 touch 만 가서 중앙이 전량 갱신 주기까지 실패한 push 의 상태로 남는다 · 회귀는 실제 `pushCvpNow`).
  - 엣지 이름 변형 모으기는 v3.38 표를 **합친다**(기록 시작 날 MIN · 플랩 합 · 사용 최대 MAX · GBIC 최저 MIN) — 버리면 기록 시작 날이 '오늘' 이 된다. 링크 날 기억은 ROLLBACK · 장비 정리 · 모으기 뒤 비운다.
  - 결정 필요로 남긴 것(사용자): ~~D-1 · D-3 · D-5 · D-6 · D-7/N1 · D-9~~ → **v3.47(릴리스 v3.52.0)에 사용자 선택대로 구현**(아래 '결정 6건 구현' 항목). ~~D-8~~ → v3.53 'MLAG 상태로 피어 · 층 확정' 항목.
    알려진 한계: QSFP 단일 포트 판정은 속도 기준(실장비 미확인) · 플랩 기억은 프로세스 메모리 · 층 추정은 모양만으로 못 가르는 구성이 남는다(D-8 — MLAG 상태로 확정이 다음 작업) · 4회차에도 0건이 아니었다(확정 43 → 36 → 27 → 10 · 상 0 · 중 1) · 4회차 수정 검토도 6건(중 1 · 하 5)을 찾았다 — **수정 검토는 매 회차 결함을 찾았다(13 · 14 · 6)**: 이 영역의 위험한 수정(동시 상한 · 보존 삭제 · 엣지 push · 층 추정에 들어가는 링크)은 반증 1인을 거친 뒤에 내보낸다 · 위치 찾기 답 장비가 상한을 넘으면 잘리는 순서가 정해져 있지 않다(스위치 1,000대 초과 — 운영 규모 밖).
    보수적으로 정해 둔 것: D-2 위치 찾기 — LLDP 이웃이 ESXi(이름 일치)인 포트(+ 그 포트 채널)는 MAC 64개 이상이어도 가장자리 · D-4 버그 기록 없음 = 회색 '기록 없음'(초록 '노출 없음' 아님).
- **결정 6건 구현(실제 릴리스 v3.52.0 — 코드 · 테스트 표지는 v3.47: main 이 v3.51 까지 먼저 나가 번호만 올렸다 · 사용자 선택 2026-11-26 · 회귀 `server/test/cvpDecisions347.test.js` · 변이 18/18)** — 4회차까지 '결정 필요' 로 남긴 것:
  - D-1 **LLDP 포트 ID 가 MAC 모양이면 비-admin 에 가린다**(`routes/api/cvp.js maskMacText` — 콜론 · 하이픈 6마디 · 점 3마디 · 맨 12자리, 앞뒤로 마디가 더 붙은 8바이트 식별자는 MAC 이 아니다).
    경로: 포트 구성도 `lldp.portId` · 토폴로지 링크 aPort/bPort(상대가 포트 ID 를 MAC 으로 알리는 스위치) · 전후 비교 LLDP 변경 문자열(주소 가림 뒤에). 새 응답 경로가 LLDP 포트 ID 를 실으면 같은 함수를 지날 것.
    **LLDP 에서 온 글자는 `maskLldpText` 하나(주소 + MAC)** — 5회차 A3-F1 · F2: 화면마다 따로 걸어 포트 구성도 · 토폴로지가 IP 모양 포트 ID 를, 포트 구성도가 MAC 모양 시스템 이름을 원문으로 냈다.
    MAC 표기는 콜론(앞자리 0 생략 포함) · 하이픈 2자리 · 점 4자리 · 하이픈 4자리(4-4-4) · 맨 12자리. 전후 비교에서 가린 부분만 바뀌면 '(가린 값이 바뀜)' 을 붙인다(5회차 A5-F2 — 전 · 후가 같은 글자였다).
    **호스트 상세 업링크 근거(hostSan net-uplinks)는 그 호스트 NIC MAC 만 그대로**(`maskForeignMacs` — 같은 화면 NIC 표가 보인다). 짧은 이름이 겹친 다른 호스트의 LLDP 행이 근거로 붙으면 그 MAC 은 가린다(5회차 A3-F3 —
    CVP 범위가 법인 단위라 범위 밖 호스트 NIC MAC 이 나갔다. 귀속 자체가 틀리는 것은 v2.924 부터의 매칭 문제 · 범위를 vCenter 로 좁히는 것은 '법인 1:N' 코드 정리 — 사용자 결정). ~~위치 찾기의 VM · 호스트 MAC 은 검색 대상이라 보인다.~~ → **v3.64 에 바꿨다**(사용자 2026-12-02 '위치 찾기도 MAC 가리게 맞춰줘' — 아래 v3.62 항목 끝).
  - D-3 **GBIC 일 최저 Rx(xcvr_daily) 보존 `XCVR_KEEP_DAYS`(120일)** — 읽는 곳은 GBIC 추세 하나(최근 TREND_DAYS + 7일). 일 롤업 보존이 더 짧으면 그쪽. 새로 xcvr_daily 를 읽는 곳을 만들면 창 ≤ 보존일(테스트가 라우트 소스의 xcvrSeries 호출을 대조).
  - D-5 **회수 '기록 시작 뒤 사용 없음' 의 기준 = 포트를 처음 본 날**(`port_firstseen` · `markPortFirst`). 예전에는 장비 기록 시작일부터 세어 나중에 단 포트(새 카드 · 브레이크아웃)가 단 날 바로 후보가 됐다.
    직전 목록에 있던 포트(업그레이드 전부터 있던 포트)는 **seed=1** — 날짜를 굳히지 않고 장비 기록 시작일을 따른다(`lastLinkAll` 이 portFirst 에서 뺀다 · 5회차 A1-1 · A2-F1: 첫 저장 순간의 시작일로 굳혔더니
    그 뒤 백필 · 이름 모으기가 시작일을 앞당겨도 따라가지 않아 예전 후보가 '아직 판단 못 함' 으로 빠졌다). 직전 목록에 없던 포트 · 장비 첫 레코드는 그날(seed 0) · 관리 포트는 적지 않는다.
    모으기 · 가져오기는 first_day MIN · seed MAX. 기억은 **장비 단위**(Map 장비 → 적힌 포트 — 장비를 처음 만질 때 DB 에서 한 번 읽는다 · 포트 행을 지운 장비만 버린다 — 5회차 A4-F1: 포트 단위 기억은 재시작 뒤 첫 주기에 전 포트를 다시 적고
    포트 하나가 사라지면 함대 전체를 비웠다). 한계: 엣지 이름 대소문자 변경과 업그레이드가 겹치면 그 엣지 포트는 업그레이드 날부터 센다(후보가 늦게 나옴 — 거짓 후보는 아님) ·
    포트가 한 주기라도 온전한 목록에서 빠지면(카드 재기동) 다시 나타난 날부터 센다(결정 문구 그대로).
    포트 행이 지워지면(온전한 목록에서 사라짐 · 일부 목록의 시한 삭제) 그 행도 지운다 — 다시 나타나면 그날부터. 장비 정리 · 이름 변형 모으기도 같이.
    링크 기록이 없고 지켜본 날이 기준보다 짧은 포트는 `counts.young`(화면 '아직 판단 못 함') — 후보도 '쓰는 포트' 도 아니다.
  - D-6 **두 스위치가 서로를 포트 설명으로 가리키면 한 줄로 합친다 — 양쪽에 그런 포트가 하나씩일 때만**(`topology.mergeDescPairs` · descPair). 사용자는 권고(두 줄 유지)와 다르게 합치기를 골랐다.
    여럿이면 어느 포트끼리인지 코드가 알 수 없어 짝을 지어내므로 따로 둔다. 설명에 **상대 포트가 적혀 있는데** 짝 포트와 다르면 합치지 않는다(`portmap.descPortsOf` · 자기 포트 이름은 빼고 — 5회차 A1-2).
    합친 줄도 추정이라 양끝 비교를 하지 않는다(LLDP 가 끝을 확인한 링크만).
  - D-7 **GBIC 추세 · 링크 품질의 Rx 기준은 장비가 준 낮은 쪽 임계(LowWarn · LowAlarm)가 먼저, 없으면 포탈 임계**(`opticstrend.rxLimitsOf` 하나 · 실시간 `judgeOptics` 와 같은 순서).
    예전에는 정상 Rx 가 -18dBm 인 장거리 광모듈이 실시간 '정상' · 추세 '이미 장애' · 링크 품질 '교체' 로 화면마다 달랐다. 임계는 `optic.devWarnDbm` · `devFaultDbm`(링크 상태와 무관하게 싣는다 — 추세는 링크가 내려간 날에도 그 광모듈의 기준을 안다) ·
    엣지 정제 화이트리스트에도(-60 ~ +15 dBm 밖은 버림). 장비 임계가 한쪽만 있으면 없는 쪽은 포탈 값과 섞지 않는다 — **장애 임계만 있으면 장애 임계 도달로 예측**(target 'fault' — 5회차 A1-3: 주의 예측만 보면 하강 중인 광모듈이 늘 '안정').
    뒤집혀 오면(LowWarn < LowAlarm) 실시간 judgeVal 과 같게 장애 = LowAlarm 하나(5회차 A1-4). 실시간도 같은 순서: 장비가 **높은 쪽 임계만** 주면 낮은 쪽은 포탈 기준(basis 'portal' — 5회차 A1-6, 예전에는 '정상').
    링크 품질 '교체' 는 실시간이 광량을 판정한 칸의 Rx 만 쓴다(부품을 읽을 때 링크 없던 칸 · 레인 일부 칸 제외 — 5회차 A1-5). 화면은 행마다 기준을 쓰고 안내에 장비 임계 수를 밝힌다.
  - D-9 **부품 주기 읽기 순서: 부품 → LLDP · MAC 테이블 → VLAN · 채널 · MLAG**(`client.js`) — 예산이 모자라면 직전 값을 부품 주기 3배 동안 쓰는 VLAN · 채널 · MLAG 가 먼저 굶는다.
  - **버그 점검 5회차(v3.52 · 표지 v3.47 — 5축 × 반증 1인 · 회귀 `server/test/cvpBugRound5347.test.js` · 변이 22/22)**: 확정 12건(중 1 · 하 11 — 위 결정 항목에 반영). 그 밖에:
    링크 품질 · 회수 판정은 요청 경로에서 양보하는 비동기판(`rankLinksAsync` · `reclaimCandidatesAsync` — 제너레이터 하나를 동기 · 비동기가 같이 쓴다; 1,500대에서 한 덩어리 35~140ms · 87~98ms 였다).
    남은 한계(1,500대 규모 실측): `listDeviceRows` 129~175ms · `buildTopology` 245~341ms 한 덩어리(구조를 바꿔야 해서 남김).
    5회차 수정 검토(반증 1인)도 7건(모두 하)을 찾았다 — 처음 본 날 합치기는 **이른 쪽 행의 seed**(모으기 경쟁) · 설명 포트 대조는 물리 포트만('Eth1' = 'Et1') ·
    실시간 Rx 낮은 쪽도 `rxLimitsOf` 하나(높은 쪽은 rxHigh — 2,600 조합 어긋남 0) · 업링크 설명에도 남의 MAC 가림 · 십진수만인 4-4-4 는 MAC 아님 · 양보판은 hx.check 로 멈춘다.
    회차별 확정: 43 → 36 → 27 → 10 → 12(5회차는 결정 구현이라는 새 코드를 함께 봤다). 수정 검토(반증)는 매 회차 결함을 찾았다(13 · 14 · 6 · 7) — 이 영역의 위험한 수정은 반증 1인을 거친 뒤에 내보낸다.
    줄 중간에 주석을 끼워 넣다 같은 줄 뒤의 응답 필드가 주석이 된 실수가 한 번 있었다(기존 net-uplinks 테스트가 잡았다) — 한 줄짜리 객체를 고칠 때는 주석을 윗줄로.
- **MLAG 상태로 피어 · 층 확정(v3.53 — D-8 · 사용자 선택 2026-11-26 '표준' · 회귀 `server/test/cvpMlag353.test.js` · 변이 13/13 + 반증 반영 8/9 · 반증 1인 확정 10건(상 2 · 중 5 · 하 3) 반영)**
  - **피어 확정**(`topology.mlagPairs`): 둘 다 MLAG state 'active' · 도메인이 같고(둘 다 있을 때) · LLDP 로 직접 연결된 포트가 그 장비의 **피어 링크 채널 멤버**(포트 행 lag 와 mlagStatus.peerLink 를 `normPort` 로 — 한쪽 끝이면 된다) · 한 장비에 후보가 하나일 때만.
    **도메인 ID 만으로 쌍을 정하지 않는다** — 쌍마다 같은 값('mlag')을 다시 쓰는 일이 흔하다. MLAG 를 'disabled' 로 알린 장비는 모양 추정 피어에서도 빼고, 확정 쌍 장비와는 모양 추정으로 짝짓지 않는다
    (첫 구현에서 '확정 쌍이 아니면' 조건을 peerOf 로 걸어 모양 추정 쌍이 한쪽에만 적혔다 — 기존 ①⑧⑭ 테스트가 잡았다).
  - **층**(`topology.mlagLayerOf`) — **예전 판정이 위아래로 뒤집힌 모양만 바로잡는다**: 확정 쌍 P 가 예전 판정에서 스파인이고, 그 이웃 N(LLDP 링크 — 설명 링크 제외)이 모두
    MLAG 를 '끔' 으로 알렸고(상태를 읽었다) · 모양 추정 피어 없음 · 서버 이웃 없음 · 예전 판정이 스파인 아님 · **P 의 두 장비 모두와** 이어졌고 · 그 링크 양 끝 포트가 모두 채널 밖('' — 소속을 읽었다)
    → P = 리프 · N = 스파인(라우팅 업링크의 리프 MLAG 쌍). 스파인 4 + 리프 MLAG 쌍 · 4대 대칭이 바르게 나온다.
    **채널을 '위층' 근거로 쓰지 않는다**(반증 F2 · F3 — 첫 구현의 '전부 채널이면 쌍이 위층' 이 로컬 LACP 업링크 리프-스파인 · 3단 코어를 뒤집고 '확정' 표지까지 달았다:
    MLAG 쌍은 아래로 채널을 내주기도 위로 이중 업링크를 올리기도 하고, 장비 하나의 LACP 묶음도 채널이다).
    층 추정용 짝은 확정 쌍 + **예전 모양 추정 그대로**(반증 F6 — 'disabled' 장비를 층용 짝에서도 뺐더니 3,000 구성 중 429 가 바뀌었다) · 'disabled' 는 화면 피어 표시(mlagPeer)에서만 뺀다.
    MLAG 상태 글자 규칙은 이중화와 같은 `redundancy.mlagRoleOf` 하나. 장비별 링크 색인(반증 F1: 쌍마다 전체 링크를 훑어 1,500대에서 +131~414ms → 다시 설계 뒤 +5~12ms).
    MLAG 정보가 없거나 전부 'disabled' 인 무작위 구성은 예전과 층이 같다(반증 재현 5,000 · 3,000 구성).
    남은 한계: **양쪽 다 MLAG 쌍** · 채널 소속 · 이웃 MLAG 상태를 못 읽은 장비 · 채널 업링크 리프-스파인이 모양만으로 뒤집히는 경우(이 규칙으로는 고치지 않는다) · 데모 데이터(리프 쌍 사이 LLDP 링크가 없어 확정 쌍 0).
    노드에 `mlagBy: 'status'` · `layerBy: 'mlag'` — 화면 툴팁이 근거를 밝힌다(`cvpNetText.topoNodeBasis`).
  - **호스트 업링크 이름 겹침**(사용자 결정 '이름 겹치면 LLDP 근거 제외' · `hostMatch.matchL2({ shortAmbiguous })`): 이 호스트가 볼 CVP 범위(같은 법인 — 법인 미지정 CVP 가 있거나 호스트 법인을 모르면 스냅샷 전체)에
    짧은 이름이 같은 다른 호스트가 있으면 LLDP 이웃 이름을 **짧은 이름으로만** 맞춘 행은 근거가 아니다(전체 이름 일치 · 섀시 MAC 일치는 그대로). CVP 범위 판정(법인 단위) 자체는 그대로.
    법인을 모르는 vCenter 의 호스트도 센다(반증 F8) · 짧은 이름은 `portmap.shortOf`(IP 이름은 통째로 — 반증 F9: 첫 옥텟으로 잘라 다른 IP 끼리 거짓 안내) ·
    응답 `lldpNameAmbiguous`(화면 안내)는 **그 계정이 볼 수 있는 호스트와 겹칠 때만**(반증 F10 — 범위 밖 같은 이름 호스트의 존재가 1비트 샜다; 근거 제외는 범위와 무관하게 한다).

- **설정 백업 · 변경 비교(v3.60 — 설계 `docs/design/cvp-config-backup/README.md` · 사용자 2026-11-29 "구현해줘": 범위 전부 · 지문 키 '중앙이 내려 줌' · '하루 한 번 메일 요약' · 검증 '표준 + 위험 부분 반증' · 회귀 `server/test/cvpCfgBackup360.test.js` · 웹 `cvpCfgText.test.js`)**
  - 모듈 `server/src/cvp/cfgbak/{core,store,settings,key,fetch,worker,mail}.js` · 중앙 수신 `central/cvpCfgEdge.js` + `POST /api/central/cvp-cfg` · 배포 `GET /api/central/cvp-config` 의 `cfgBackup` 칸 · 라우트 `routes/api/cvpCfg.js` · 웹 `CvpCfgBackup.jsx` · `CvpCfgSettings.jsx` · `cvpCfgText.js`.
  - **원문은 어디에도 남기지 않는다**: 받은 글은 worker 안에서 곧바로 `core.maskConfig` 로 가리고 놓는다 — 디스크 · 로그 · 상태 · 응답 · 메일 · 감사 · 오류 문구(fetch 실패 본문 앞부분 포함)에 원문이 가지 않는다. 진단은 상태 코드 · 응답 모양(맨 위 칸 이름 · 길이)만.
  - **가림 판정은 `core.maskLine` 하나**(엣지 · 중앙 · 미리보기 공용). 기본 낱말(끌 수 없음) + 관리자가 더한 낱말(정규식 아님 — 낱말) · 'snmp-server host' 커뮤니티(이름 없는 자리) · 'snmp-server user' auth/priv · '이름=값'(TerminAttr -cvauth=) · PEM 본문.
    **멱등이어야 한다** — 중앙이 엣지 판을 한 번 더 돌린다(규칙이 옛것인 엣지 대비). 가린 줄은 자르지 않는다(표지가 잘리면 다시 돌릴 때 글이 바뀐다) · 잘린 줄 꼬리표('…')는 떼고 본다. 모르는 형식은 가리는 쪽.
    중앙이 새로 가린 줄은 지문이 없다(비교할 수 없음) · 판에 `central_masked` 로 남기고 콘솔에 적는다.
  - **지문**: HMAC(키 = 중앙 하나 · `cvp-cfgbak-key.json` 봉인 · SECRET_FILES + 파일 한정 필드 `key`) — **파일이 없을 때만 만든다**(손상 · 읽기 오류 · 복호 실패는 만들지 않는다 — 만들면 재시작마다 세대가 바뀌어 비밀 줄 비교가 끊긴다. 손상 파일은 옮기지 않는다).
    엣지는 cvp-config pull 로 받아 **메모리에만**(세대 대조 — 맞지 않으면 버림). 키는 **설정 백업이 켜져 있고 위임 CVP 가 있는 엣지에만** 싣는다. 대가(사용자 선택): 중앙이 키와 지문을 함께 가진다.
    **세대가 다르거나 지문이 없으면 '비교할 수 없음'(unk) — '바뀜'(~)으로 세지 않는다.** 글이 같고 세대만 바뀐 판은 `rekey`(변경 흐름 · 메일에서 뺀다).
  - **비교**(`core.diffLines`): 공통 앞뒤를 떼고 Myers(남은 크기 `DIFF_MID_MAX` · 편집 거리 `DIFF_D_MAX` 상한 — 넘으면 구획별 집합 비교 `approx`). 규칙이 바뀐 뒤에는 앞 판을 지금 규칙으로 다시 가려 비교(`remaskForCompare` — 새로 가린 줄은 변경 아님).
    머리 주석('! Command:' · '! device:' · '! Time:' …)은 앞 20줄에서만 뺀다.
  - **저장**(`cvp-cfgbak.db`): 바뀐 판만 · 같으면 확인 시각만 · 최신 판은 `cfg_state.latest_id`(GROUP BY MAX 금지) · dev_key '' = CVP 단위 줄(읽은 경로 · 경로 없음 사유) · 보존 정리는 기준 · 최신 판을 남긴다 · 엣지는 중앙이 받은 판을 장비마다 3개만.
  - **엣지 계약**: 엣지 push 는 `saved.cfg.ids`(받은 엣지 판 번호 — **항상 배열**)가 있어야 '보냄' · 없으면 구버전 중앙 → 6시간 보류. 중앙은 src_id 로 같은 판을 두 번 만들지 않는다. 위임 밖 CVP · 모르는 오류 종류 · 지문 모양 · 미래 시각은 정제.
    0건이어도 한 시간에 한 번 상태를 보낸다(edgelog `push.cvpCfg` · `collect.cvpCfg`). '지금 받기' 는 중앙 직접 = 바로, 위임 = 요청 큐(pull 의 `cfgBackup.now` — 30분 시한).
  - **수집**: 하루 한 번(`runAt` · 받는 노드 현지 시각 — 오늘 받은 적 없고 시각이 지났으면) · CVP 동시 2 · 장비 하나씩(쉼) · CVP 당 시한(`cvpBudgetMs` · 세션을 실제로 끊는다) · 인증 정지는 CVP 수집과 같은 기록(정지 중이면 시도 안 함 · 401/403 이면 정지).
    **경로 후보 3개 모두 실장비 미확인**(`fetch.CFG_CANDIDATES` — ② configstatus.v1 만 모델 문서로 확인) — 배포 뒤 '조회 경로를 찾지 못했습니다' 가 나올 수 있다. ② 의 uri 는 같은 CVP 상대 경로만 한 번 따라간다.
  - **화면 · 권한**: 관리자 판본(`isAdminDetailUser`) + 전체 범위 + tools · 쓰기 = 조회 ∧ 쓰기 전체 · **낱말 빼기 = 소유자 등급 + 본인 OTP**(저장 PUT 은 더하기만 — 빠진 낱말은 `removedIgnored` 로 밝힌다) · 미리보기는 읽기성 POST(저장 · 감사에 싣지 않음) ·
    내려받기 · 찾기 CSV · 기준 지정 · 지금 받기 · 설정은 감사. 찾기는 heavyGate(글자 그대로 3~120자 · 정규식 아님). 받지 못한 장비는 '같음' 도 '없음' 도 아니다('알 수 없음').
  - **메일**(`cvp-config` 종류 · 중앙만 · 기본 꺼짐): 설정 줄은 싣지 않는다(수 · 바뀐 구획 · 받지 못한 장비) · 바뀐 것이 없으면 보내지 않는다 · 데모 판 제외.
  - 데모: `mock/demo/cvpCfg.js` 합성 글을 같은 가림 · 저장 경로로(지난 30일 변경 7종 · 기준 없는 장비 · 받지 못한 장비 — 주기 실행도 그 장비는 받지 못한 채로 둔다). 저장 설정이 꺼진 채 데모 때문에 도는 주기는 데모 CVP 만.
  - **반증 1인 확정 12건(중 7 · 하 5 · 상 0) 반영 — 회귀 `cvpCfgBackup360` 반증 C1~C12 · 변이 42건 중 40 잡힘(남은 2 = 비동기 풀기와 겹치는 양보 · 예산 0 조기 반환 — 같은 동작)**:
    C1 · C3 '이름=값' 의 **값 안** 비밀(-cvopt=cv2.auth=key,X) · URL 사용자 정보(scheme://user:pass@) · 플래그 + 값(-cvauth key,X · --password X · -u user:pass) · 머리글(X-Api-Key: · Authorization:) ·
    C2 'authentication text' · IPsec 'spi <번호> <알고리즘>' 뒤 · SNMP v3 auth/priv 는 알고리즘 이름을 가리지 않고 값을 가린다 · 'community' 는 기본 낱말에서 빼고 snmp-server 줄 모양으로만(set community · send-community 과다 가림 해소) ·
    C4 **읽을 때 지금 규칙으로 다시 가린다**(판 보기 · 내려받기 · 비교 양쪽 · 변경 흐름의 줄과 구획 머리 · 찾기 — 낱말을 더한 뒤 예전 판에 값이 보였다; 기준 대비 비교 기억 키에 규칙 판 포함) ·
    C5 같은 엣지 판 번호인데 글이 다르면(엣지 DB 재설치) 옛 판의 번호를 떼고 새 판으로 받는다 · 중앙 최신 판의 확인 시각은 **엣지 최신 판과 같은 글(latestSha)일 때만** 올린다 ·
    C6 엣지는 등록부 몫 CVP 의 판만 보내고(위임 빠진 CVP 의 로컬 판 · 상태는 pull 이 `dropCvpRows`), 중앙이 하나도 받지 않으면 1시간 쉰다 ·
    C7 중앙 수신은 비동기 풀기(판 상한 = 글자 상한 × 2 바이트) + **요청당 풀기 예산 96MB**(넘으면 'budget' — 다음 push) + 판 사이 양보 ·
    C8 CVP 단위 실패(인증 정지 · 연결 · 시한)는 **시도하지 못한 장비 줄에도** 적는다 · 실패 기록 없이 이틀 넘게 성공이 없으면(켜져 있을 때) '받지 못함'(stale — 메일 포함) ·
    C9 머리 주석은 **맨 앞 주석 덩어리 안에서만** 뺀다(앞 20줄 규칙은 중앙 재가림에서 줄 · 지문을 밀었다) · C10 '지금 받기' 대기열은 엣지 이름 대소문자 무시 ·
    C11 집합 비교도 같은 줄을 B 의 실제 자리와 짝지어 비밀 값 바뀜을 센다 · C12 키 없이 받은 같은 글은 새 판이 아니다 · 엣지는 지문 키를 받을 때까지 받을 시각 뒤 6시간 기다린다 ·
    E3 엣지 보존 정리는 미전송 판을 지우지 않는다. 남긴 추정: listStates 2만 행 상한 · 퇴역 장비 cfg_state 정리 없음 · PEM BEGIN/END 줄 자체는 줄 규칙을 거치지 않음.
- ⚠⚠ **(v3.62) ⑪ 트래픽 흐름 · ⑭ 경로 추적 — 사용자 "11, 14 구현해줘"(시안 없이 · 5축 점검 + 반증 1인 → 점검 반영 ①~④ · 변이 검증)**
  — **실제 릴리스 v3.63.0**(코드 · 테스트 · 문서의 표지는 v3.62 — 다른 세션이 v3.62.0 을 먼저 내 번호만 올렸다).
  (⑪ `server/src/cvp/flow/`{pkt,sflow,ipfix,agg,settings,sources,restoreRule,receiverCore,receiverThread,receiver,store,worker,ifname}.js · `central/cvpFlowEdge.js` · `routes/api/cvpFlow.js` ·
  ⑭ `server/src/cvp/l3/`{parse,store,push}.js · `cvp/pathTrace.js` · `central/cvpL3Edge.js` · `routes/api/cvpPath.js` · 웹 `CvpFlow.jsx` · `CvpFlowSettings.jsx` · `CvpPath.jsx` · `cvpFlowText.js` ·
  회귀 `cvpFlowDecode362` · `cvpFlow362` · `cvpPath362` · `cvpRoutes362` · 웹 `cvpFlowText.test.js`)
  - **UDP 해석 · 소켓 · 집계는 작업 스레드**(receiverThread — resourceLimits 512MB · 죽으면 30초 → 10분 늦춰 다시 띄움 · 본체에는 닫힌 구간 · 상태만). 본체 이벤트 루프에서 해석하지 말 것(위조 데이터그램 하나로 포탈 전체가 7초 멈췄다 — 재현).
    해석기 상한: IPFIX 템플릿 필드 256 · 길이 0 필드 거절 · **읽은 레코드**(빈 · 옵션 포함) 2048 에서 멈춤 · 송신원별 템플릿 256 · sFlow 비율 · 프레임 상한. 허용 대조 → 송신원 · 노드 데이터그램 상한 → 처리 시간 예산(송신원 100ms/s · 노드 500ms/s) 순서.
  - **켜짐 ∧ 이 노드에 CVP 가 있을 때만 포트를 연다** · 덮은 시간은 받는 중(켜짐 ∧ CVP ∧ listening)인 시간만 · 덮지 않은 구간은 쓰지 않는다 · 같은 구간을 두 번 닫으면 저장소가 합친다.
  - **'못 읽음' 은 0 이 아니다**: 구간이 하나도 없으면 합계 null(타일 '—') · 비율 모르는 표본(보정 전 바이트 — 합계와 비교 불가) · 설정 비율(가정)로 보정한 양(assumed) · 해석기가 버린 레코드(dropped) · 못 읽은 데이터그램(bad) · 수신 상한(throttled) · 키 상한 넘침(overflow)을 **따로 센다**.
    구간이 둘 이상이면 순위 · 줄마다 양은 하한(approx) — '합계는 정확' 이라 쓰지 말 것. 경계 숫자(하루 묶음 · 보관)는 화면에 박지 않는다(API 값).
  - **노드 표식**: 흐름 조회의 노드는 'a:<엣지 이름>'('a:' = 중앙 직접) — 빈 값은 질의에서 빠져 '전부' 가 됐다(fetchJson 이 '' 를 버린다). 둘 이상의 노드를 합칠 때는 노드별 키(법인끼리 같은 사설 주소를 한 줄로 합치지 않는다) · 이름은 그 법인 vCenter 로만.
  - **송신원은 {src, node} 항목**('*' 모든 노드 · '' 중앙 직접 · 엣지 이름 — 대소문자 무시): 중앙은 엣지 pull 에 '*' + 그 엣지 몫만 싣고, 수신기는 자기 몫만 받는다(예전 전역 목록은 사설 대역이 겹치는 다른 법인 엣지에도 퍼졌다 — 보안 F7).
    더하기 = 소유자 등급 + 본인 OTP(등록부에 있는 엣지 이름만) · 저장은 **좁히기만**(다른 노드로 옮기기도 넓히기) · 복원은 (노드, 송신원) 교집합.
  - **넓히는 저장 = 소유자 등급 + OTP**(`widensFlow` — 켜기 · 켜진 채 포트를 새로 열거나 바꾸기 · 받을 주소 바꾸기 — UDP 포트를 중앙과 위임 CVP 가 있는 모든 엣지가 함께 연다). 끄기 · 포트 끄기 · 보관 · 상한 · 비율은 관리자 쓰기.
    화면 `widensForm` 은 OTP 칸을 보일지만 정하고 판정은 서버 하나다. 엣지 화면 저장은 다음 pull 이 덮으므로 `CVP_SETTINGS_LOCAL=1` 이 아니면 저장을 열지 않는다.
  - 중앙 시간 구간 기본 30일(7일 넘는 조회는 하루 묶음 — 실측 시간 구간 하나 약 200행 · 36KB) · 중앙은 시간 보관보다 오래된 구간을 받지 않는다(하루 묶음을 일부 값으로 덮지 않게 — 'old' 는 영구 거절로 엣지에 알린다).
  - **L3(⑭) 저장 · 전송**: 장비마다 최신 한 벌 · 종류(ips · routes · arp)별 읽은 시각 · 실패 시각 · 개수 · **해시**. 엣지는 **바뀐 종류만** 싣고(ARP 만 바뀌어도 경로 표 전체를 다시 보내 413 이 났다),
    내용이 그대로면 6시간마다(또는 시각만 바뀌면 바로) **beat** — 중앙은 엣지 해시를 저장해 두고 beat 해시가 다르거나 줄이 없으면 **need**(엣지는 pushed_state 를 비워 다음에 통째로). 처음 · need 뒤에는 beat 가 아니라 통째로(못 읽기만 한 장비도 — beat ↔ need 되풀이 방지).
    묶음은 바이트 예산(JSON 6MB)으로 자르고, 중앙이 답하지 않은 장비는 장비별 1시간 쉰다(다른 장비를 멈추지 않는다). 중앙은 **그 엣지가 장비 레코드로 보고한 장비만**(`cdb.deviceKeySet` — 못 읽으면 받지 않는다 · 보안 F6) · 적재 뒤 종류마다 중앙 해시 = 엣지 해시일 때만 ack.
    중앙 줄은 7일 소식(전송 · beat)이 없으면 지운다 — 내용이 그대로인 장비의 줄이 7일 뒤 사라지던 것(정확성 H1)이 beat 의 이유다.
  - **L3 읽기는 기본 수집 뒤 두 번째 풀**(장비 풀 안 맨 뒤에 두면 앞 장비의 L3 가 뒤 장비의 인터페이스 · 카운터 예산을 먹었다 — 성능 #9) · VRF 이름 '.' '..' 거절 · VRF 쪽 잘림도 센다 · 0.0.0.0 다음 홉은 주소가 아니다.
  - **경로 계산(pathTrace 하나 · 웹은 그리기만)**: 같은 대역이 확인된 L2 만 '이어짐' — 주소 · 대역(SVI)을 모르면 L2 로 그리되 'net-unknown' 으로 **일부만 확인**(게이트웨이 · CVP 밖 방화벽을 건너뛰었을 수 있다 — 반증 P2) ·
    끝 포트 후보가 다른 장비의 다른 MAC 으로 갈리면 'end-ambiguous'(IP 질의는 ARP 가 아는 그 IP 의 MAC 가장자리만 — 반증 P3) ·
    다음 홉 주인은 **LLDP 이웃 → 같은 범위(엣지 = agent · 중앙 직접 = CVP) → 그 밖**, 같은 등급이면 같은 VRF(VXLAN 은 무시), 그다음 장비 키 순(DB 행 순서에 결과가 달리지 않게) · 모호 · 다른 범위는 notes(반증 P4) ·
    대역 주인도 끝 장비와 같은 범위 먼저 · 가까운 게이트웨이는 BFS 한 번 · 주소 색인은 접두 길이별 표(33번 찾기)를 L3 DB 세대로 기억 · ECMP 는 갈래를 펼친다(그림 4 · 셈 64).
  - **비관리자 판본**: 흐름 순위 키 · 이름 없는 주소 · 받을 주소 · 버린 송신원 · 더한 송신원 · 소켓 오류 글의 주소 / 경로 표 접두 · 다음 홉 · MAC · notes 의 IPv4 · **MAC 모양 장비 키('(이름 없는 장비)')** · 내부 장비 키(ages[].dev 제거).
    ~~남은 결정: ① 위치 찾기는 비관리자에게 subjects 의 IP · MAC 을 주고 ⑭ 는 MAC 을 가린다~~ → **v3.64 결정(사용자 2026-12-02 '위치 찾기도 MAC 가리게 맞춰줘')**:
    위치 찾기도 비관리자 판본에서 MAC 을 가린다(`routes/api/cvpNet.js maskLocateMacs` — 찾은 MAC · 대상 NIC MAC · 가장자리 · 지나는 곳 · 개수와 질의 글자는 그대로 · `macHidden`).
    가림은 **라우트 응답에만**(locateCompute 는 ⑭ 가 ARP 대조에 실제 MAC 으로 쓴다) · 판본이 달라지므로 **합류 키에 관리자 여부**(예전 `heavyKey('locate', false, …)` 고정 — 동시 요청이 남의 판본에 합류할 수 있었다) ·
    가림 글자는 ⑭ 와 하나(`MAC_MASK` — cvpPath 가 가져다 쓴다). IP 는 이번 범위가 아니다(⑭ 도 끝 IP 를 보인다). 회귀 `cvpLocateMask364`(관리자 · 비관리자 동시 요청 포함).
    반증 LM1: 시리얼 없는 장비(vEOS 등)는 장비 키 = 시스템 MAC 이고 이름이 없으면 그 키가 이름 칸에도 들어가 가린 답에 스위치 MAC 이 남았다 →
    비관리자 판본은 MAC 모양 이름 = '(이름 없는 장비)'(`NAMELESS`) · MAC 모양 키 = 불투명 토큰(`maskedIdToken`) + `keyMasked`(화면은 그 줄의 장비 상세 열기를 막는다) ·
    ⑭ 끝 장비 이름도 같게(`endHost`). 반증 NL1 · NL2 · NL3 로 판정을 하나로 모았다: **MAC 모양 = `routes/api/cvp.js isMacString`**(LLDP 가림과 같은 표기 — 4-4-4 하이픈 · 대문자 · 콜론 앞자리 생략,
    십진수 4-4-4 는 아님) · **이름 없는 장비 = `cvpNet.js nameFromMacKey`**(키가 MAC 모양 ∧ (이름 없음 ∨ 이름 = 키 ∨ `macHex` 로 맞춘 같은 MAC)) — 위치 찾기 · ⑭ 끝 · 홉 · 자료 시각 · 경로 표 상태가 모두 이 하나.
    이름이 MAC 모양이어도 키와 다르면 장비가 정한 이름이라 가리지 않는다(키의 MAC 은 새지 않는다). 회귀 `cvpLocateMask364` 9건 · 변이 19건(생존 1건은 시험 보강 뒤 잡힘) · 반증 5회(마지막 새 결함 0).
    ⚠ 이것은 **화면 · 응답 등급을 ⑭ 와 맞춘 것이지 비관리자가 MAC 을 못 보게 막는 경계가 아니다**(반증 확인): `/tools/cvp/devices` 의 장비 키 원문(시리얼 없는 장비는 MAC — v3.64 전부터) ·
    VM 상세 `/vms/:id/endpoint-locations` · 호스트 상세 `/hosts/:id/net-uplinks` 의 NIC MAC 은 조회 범위 안 비관리자에게 그대로다(VM · 호스트 상세와 같은 등급이라는 기존 설계). 경계로 만들려면 그 경로들도 함께 정해야 한다 — 사용자 결정.
    → **v3.65 결정(사용자 2026-12-02 "그 세 곳도 MAC 가려줘" — 범위 'CVP 세 곳 + 호스트 · VM 상세 NIC 표' · 전체 검증)**: 위 세 곳과 호스트 · VM NIC 표를 비관리자 판본에서 가린다.
    - **최종 구조 — 색인 없이 모양으로**(`cvp/keyMask.js` 하나 · 반증 3차 뒤 다시 설계): 비관리자 CVP 응답의 **MAC 모양 글자는 전부** 가린다(v3.47 LLDP · v3.64 위치 찾기 · ⑭ · 포트 MAC 가림과 같은 등급 —
      비관리자는 MAC 을 보지 않는다). 키 칸(key · deviceKey · device_key · devKey · dev_key) 값 전체가 MAC → 토큰(`maskedIdToken` · 토큰 → 키 되돌림 표 — 메모리 10만 · 재시작 뒤 옛 토큰은 '없는 장비') ·
      서버 내부 합성 키 마디(`\0` 사이 · 공백 없음 — 반증 5차로 '/' · '|' 는 뺐다) → 토큰 · 그 밖 MAC 모양 → `MAC_HIDDEN`('(MAC 가림)' — `util/macShape.js` 하나, maskMacText 와 같은 글자) ·
      키가 가려진 객체의 이름 칸(hostname · name · deviceName · devName)이 비었거나 그 키와 같은 MAC → `NAMELESS`('(이름 없는 장비)' — `cvp/keyMask.js` 하나, cvpNet 은 다시 내보냄) ·
      **장비가 정한 MAC 모양 이름도 비관리자에게는 '(MAC 가림)'**(v3.64 NL1 의 '그대로 둠' 을 바꿨다 — 남기면 그 MAC 이 무엇인지 판정할 수 없다 · 관리자는 원문).
    - **적용 지점**: CVP 라우트 전부 = 공통 처리 한 곳(`routes/api/cvpKeyMask.js` — `routes/api.js` 에서 `api.use('/tools/cvp', …)` 를 **CVP 라우트 등록보다 먼저** · CVP 라우트가 `/tools/cvp` 밖에 생기면 시험 실패) ·
      CVP 밖에서 키가 나가는 곳 — 호스트 업링크 · VM 위치(`hostSan.js sendKeyMasked`) · 전력 합 `/tools/power-total` 스위치 항목 · 베어메탈 포트 대조(`bmPortsView` — 반증 R3) · 통합 검색(`mkRow hide` — MAC 모양 키 · 이름) ·
      장비 목록 · CSV 검색어(`searchKeyOf` · `searchNameOf` — 비관리자는 MAC 모양 키 · 이름과 맞춰 보지 않는다). CSV(`devices.csv`)는 `data.csv` 권한이 관리자 전용(이름 칸 가림은 이중 방어).
    - **요청 쪽**: **키 칸만** 토큰 → 원래 키(목록에서 받은 토큰으로 상세 · 포트 구성도 · 계열이 열린다 — 위치 찾기의 '열기 막음' 은 풀었다) · MAC 모양 원문 → 모르는 토큰(없는 장비와 같은 상태 · 사유) ·
      키 칸이 아닌 칸(q · a · b · id)은 손대지 않는다(반증 R1 — 모든 칸을 되돌리면 위치 찾기 `q=<토큰>` 이 원래 키로 바뀌어 입력 되돌림 `query.value` 로 원문이 돌아왔다).
      위치 찾기의 입력 되돌림(`query`)은 가리지 않는다(사용자가 넣은 글자 — 가리면 그 자체가 단서) · 경로 추적 MAC 끝 이름은 모양 가림으로 어느 MAC 이든 같은 글자(R2 · `endLabel` 은 이중 방어).
    - **보내기**: res.json 을 감싸 큰 배열은 시간 기준 양보(`maskDeviceKeysAsync` · createYielder 10ms — 3만 행 · 9MB 실측 동기 68ms → 최대 정지 약 20ms) · 바뀐 곳만 복사(재구성 49ms 절약) ·
      첫 json 때의 상태 코드를 기억(R5) · 비동기 중 두 번째 json 은 버린다.
    - **경과(반증 7회 — 같은 에이전트 · 1~3차는 색인 구조)**: 처음 설계는 '본 적 있는 MAC 키 색인(device_latest)' 으로 그 키만 가렸다. 1차 R1(토큰 되돌림으로 원문 — 높음) · R2(입력 되돌림 단서) · R3(베어메탈 포트 대조 누락) ·
      R4(이벤트에만 나오는 ID) · R5(상태 코드) → 반영 중 색인 원천을 넓히려고 기록 표(mac_key_seen)를 더했고, 2차 S1(저장 0.7초) · S2(상한 없음 · 앞 5만 개만 읽어 진짜 키가 밀려남) →
      출처 · 엣지별 상한으로 다시 짰더니 3차 T1(브랜치 판 옛 표 구조로 장비 저장 실패) · T2(상한이 정상 키로 차 목록 밖 키를 영구히 놓침) · T3(밀어내기 순서 · 상한 넘는 장비의 매 주기 재삽입).
      **회차마다 색인이 새 빈틈을 만들어 색인을 버렸다** — 모양 가림은 '어느 MAC 이 장비 키인가' 를 몰라도 되므로 위 결함들의 원인(색인 밖 · 상한 · 이관 · 경합)이 없다.
      브랜치 판(2096c3b7b ~ c0102541f)이 만든 `mac_key_seen` 표 · 표지는 열 때 지운다(T1 — `macMask365b`).
    - **반증 4차(최종 구조 — 1~3차 결함 재현 0 · 오라클 0)**: U1 다른 글자와 붙은 MAC('leaf-001c…' · 'host001c…' · '…-eth1' · 'spine-00:1c:…')을 놓쳤다(표시용 MAC_TOKEN 의 \b · '16진+구분자' 제외 —
      WWN 을 거르는 조건) → **가림 전용 판정 `MAC_MASK_TOKEN` · `looksMacMask` · `hasMac`**(util/macShape.js — 앞뒤가 16진이 아니면 잡고 같은 구분자로 마디가 더 이어질 때만 뺀다 ·
      십진 4-4-4 도 가림 — VMware OUI '0050-5612-3456' 이 그 꼴이라 전화 꼴 '1588-1234-5678' 오탐을 받아들였다) · 키 칸에 MAC 이 들어 있으면 값 통째로 토큰(이름으로 대신한 키 'vEOS-001c…' 도 상세가 열린다) ·
      U2 2만 자 뒤 원문 → 길이 상한 없음(정규식 선형) · U3 깊이 60 넘는 곳 원문 → 글자로 풀어 가림(deepFallback) · 검색 · 통합 검색도 hasMac(MAC 이 '든' 이름).
      U4(공백 든 합성 id 의 마디가 '(MAC 가림)' 으로 같아짐)는 남긴 위험 — 엣지 이름은 `[A-Za-z0-9._-]` · EOS 포트 이름에 공백 없음. 3만 행 실측 동기 85ms · 비동기 103ms(최대 정지 10.9ms — 빠른 거르기 MAC_PRE + 첫 하나 exec).
    - **반증 5차**: V1 [보통 · 오라클 재현] 경로 추적에 'x/<MAC>' 을 넣으면 끝 이름(입력 되돌림)의 '/' 합성 마디가 장비 키와 **같은 토큰**이 되어 '이 MAC 이 장비 키인가' 를 맞춰 볼 수 있었다
      (4차 보고의 '오라클 0' 정정 — 구분자 입력을 시험하지 않았다). → **합성 마디 토큰은 '\0' 로 이은 서버 내부 식별자에만**('/' · '|' 가 든 글자는 데이터와 무관하게 MAC 만 '(MAC 가림)') ·
      **비관리자 요청의 '\0' 을 지운다**(`stripNul` — 응답의 '\0' 합성은 서버 것만) · 경로 추적 끝 이름은 MAC 이 든 글자면 MASK(`endLabel`). 원리: 가림 결과가 '사용자 입력' 과 '데이터' 에 함께
      달라지면 오라클이다 — 입력 되돌림은 데이터와 무관하게, 데이터 칸은 입력과 무관하게. 전력 합 항목 id 'cvpId/key' 는 키 부분을 키 칸 규칙(토큰)으로(이름 없는 장비 둘 충돌 방지).
      V4 11자 콜론 MAC('a:b:c:d:e:f') → 길이 하한 11 · V2 UUID 끝 마디는 MAC 이 아니다(12자리 줄 앞이 '16진 4개 + 하이픈' 이면 뺀다 — 'cafe-001c…' 같은 꼴은 남는다) ·
      V3 깊이: 글자로 풀어 가리면 수 칸이 깨져 통째로 null → 깊이 상한 1000 · 넘는 부분은 싣지 않음. 웹 작업 전후 비교: 이름이 비면 키 마디가 토큰일 때 '(이름 없는 장비)'.
      남긴 오탐(표시만): 12자리 십진 글자('snap-202412011530') · 십진 4-4-4 전화 꼴 · base64 속 12자 16진. 기능이 깨지는 조건은 사용자가 정한 id(엣지 이름 · 법인 id)에 그런 줄이 있을 때 — 실제 값에서 보지 못함.
    - **반증 6차**: X1(5차 반영이 만든 회귀 — 재현) UUID 예외를 '16진 4개 + 하이픈' 으로 넓게 잡아 'face-001c…' · 'rack-1234-001c…' 의 MAC 이 다시 원문 → **UUID 앞 네 마디 전체(8-4-4-4-)일 때만** 뺀다
      (UUID v1 끝 마디의 노드 MAC 은 UUID 로 보고 남긴다 — 남긴 위험) · X2 MAC 모양 시리얼 — 통합 검색 serials 원문 · 장비 목록 검색 건수로 한 글자씩 복원(재현) → 시리얼도 키 · 이름과 같게
      (`searchSerialOf` · 통합 검색 hide · `_snAddr` · sn 모드 · publicRow serials) · X3(추정) 장비가 보낸 글자의 '\0' 을 서버 합성 식별자로 오인 → **서버 식별자 모양일 때만**
      마디 토큰(`serverIdTokens` — 마디 3~4 · 앞 두 마디 엣지 이름 · CVP id 글자 · MAC 은 셋째 마디에만). 남긴 위험: 장비가 정확히 그 모양으로 NUL 을 보내는 경우(EOS 설정 글자에 NUL 불가 ·
      LLDP 글자는 maskLldpText 가 먼저 MAC 을 지운다).
    - **반증 7차: 새 결함 0**(원문 · 오라클 · 기능 회귀 재현 0 — X1 · X2 · X3 해소 확인 · 전수 훑기 · 토큰 열기 · 구분자/일반 입력 오라클 재실행). 시험 공백 K2(4마디 합성의 넷째 마디 MAC)를 시험으로 고정.
      참고: 위치 찾기 행의 `k`(5마디)는 MAC 이 '(MAC 가림)' 으로 바뀌어 같은 포트 여러 행이 같은 k — 웹은 k 를 쓰지 않는다(React key 에 순번).
    - **호스트 업링크 · VM 위치**(`routes/api/hostSan.js`): 근거 · 설명 · 이벤트의 MAC 을 **전부** 가린다(v3.47 의 '이 호스트 NIC MAC 은 남김' 은 NIC 표가 MAC 을 보이던 때의 규칙 — 폐기) ·
      VM 위치 rows[].mac = null + `macHidden`. 호스트 · VM NIC 표는 `docs/rules/vcenter.md` 'v3.65 NIC MAC 가림'.
    - 회귀 `test/macMask365.test.js`(순수 · 실제 라우터 · 호스트 · VM · CVP 밖 · 반증 R1~R5 · 덮는 범위) · `macMask365b`(브랜치 판 표 지움) · 웹 `nicMacText.test.js` · v3.64 `cvpLocateMask364` ②(NL1 → 모양 가림으로 갱신).
      변이: 첫 구조 32 + 반증 반영 17 + 재설계 7 + 최종 구조 24(동치 2 — 보낸 뒤 두 번째 json 은 headersSent 가 막음 · 모양 가림 뒤 endLabel) + 4차 반영 10 + 5차 반영 8 + 6차 반영 9.
    - **남은 곳(이번 범위 밖 — 사용자 결정 범위)**: IP관리(IPMS · 원장 MAC) · IP 스캔 · VM DNS 도구 · 내보내기(호스트 · VM 엑셀) · 서버 분석(iDRAC 인벤토리 NIC) · CVP 설정 백업 메일 요약의 장비 이름(받는 사람은 관리자가 정한다).
  - 변이 검증: 반증 2차 반영 11건 · 3차 반영 6건 모두 잡힘. 34건(점검 반영 ④ 분) 중 33 잡힘 — 남은 1 = 주소 색인 exact 목록 정렬 제거(호출부 pickOwner 가 다시 정렬하는 동치 변이 · 방어로 둔다). 살아남았던 3건(이웃 등급 · VRF 우선 · 송신원 이름 대소문자)은 그 경우를 가르는 시험을 더해 잡았다.
  - **반증 2차(같은 반증 에이전트 — 확정 8건 반영 · 회귀 같은 4파일)**: N1 인터페이스만 있는 경로(정적 · 다음 홉 칸을 못 읽은 경로)를 '직접 연결' 로 보던 것 → **경로 종류가 connected · attached · receive · local 일 때만**
    직접 연결 · 그 밖은 그 인터페이스의 LLDP 이웃이 CVP 장비면 잇고 아니면 'outside'(그 포트) · W1 복원이 OTP 없이 수신을 켜고 포트를 열던 것 → 켜기는 지금도 켜져 있을 때만 · 포트 · 받을 주소는 지금 값(경고) ·
    L1 처음 · need 뒤 전송에 실리지 않은 종류가 중앙에 옛 값으로 남아 need 가 끝없이 되풀이되던 것 → **통째 교체(full)** — 중앙이 실리지 않은 종류를 비운다 ·
    S1 보류를 메모리에서 상한(LIMIT) 뒤에 걸러 다른 장비를 0대로 보던 것 → **DB 칸 hold_until** 을 SQL 에서 거른다 · 모두 거절인 라운드도 남은 장비가 있으면 다음 라운드 ·
    F5 · F5' 서버 현지 시간대로 하루를 자르던 것(시간대 변경 시 중복 · 빠짐 · 서머타임 23시간 날 하루 행 지움) → **포탈 날짜 코어 `util/dayKey.js`(PORTAL_TZ_OFFSET_MIN · 기본 한국 시각)** 하나 —
    오프셋을 바꾸면 겹친 옛 하루 행을 지우고 그 날들을 다시 묶는다(시간 행이 이미 지워진 날은 일부로) · W2 받을 주소가 엣지로 내려가 엣지가 포트를 못 열던 것 → 내려보내지 않는다(이 포탈만) ·
    N2 같은 스위치 다른 포트의 두 NIC 를 모호로 세지 않던 것 → 다른 MAC 이 다른 장비 **또는 같은 장비의 다른 포트**면 모호 · W3 화면 받을 주소 검사 · 넓히는 저장 판정을 서버 규칙(0.0.0.0 · :: · IPv4 정규형)과 같게.
  - **반증 3차 · 4차(같은 에이전트)**: 2차 반영이 만든 결함 — F5'' 날짜 오프셋을 바꾸면 '겹친 옛 하루 행 지우고 이웃 날 다시 묶기' 가 연쇄로 번져 시간 행이 없는 옛날의 하루 행을 0 으로 바꿈 →
    하루 행을 지우지 않게 바꿨더니 F5''' 바꾼 무렵 하루~이틀이 영구히 빔. 회차마다 날짜 경계 쪽 수정이 새 결함을 만들어 **원인을 없앴다**: 흐름 하루 묶음의 날짜 경계는
    **흐름 DB 를 처음 만들 때의 값으로 고정**(flow_meta day_offset_min · agg.setFlowDayOffset — 이후 PORTAL_TZ_OFFSET_MIN 이 바뀌어도 흐름 하루 행 경계는 그대로 · 경고 1줄 ·
    바꾸려면 흐름 DB 를 지운다). 겹침 건너뛰기 · 경계를 넘는 하루 행 앞에서 시간 행으로 읽기(cutAtCrossing)는 방어로 남겼다(고정 뒤에는 생기지 않는다).
    W1' 복원이 좁히는 수신 값(포트 끔 · 와일드카드 → 특정 주소)까지 지금 값으로 두던 것 → 좁히는 값은 백업을 따른다 · N1' 포트 채널로 나가는 경로 → 멤버 포트의 LLDP 링크로(`cdb.lagMembers` → lagOf) ·
    못 이으면 '논리 인터페이스' 사유 · N1'' 멤버가 두 이웃(MLAG 스파인 쌍)으로 가면 둘 다 갈래로 · 화면: 인증이 꺼진 포탈은 OTP 를 묻지 않는다(설정 응답 otpRequired).
  - 남긴 위험 · 결정(보고): F3' 허용 송신원 주소를 위조한 sFlow 데이터그램 하나가 표본 256개 × 비율 상한으로 큰 양을 주장할 수 있다(장비 · 구간 합계 상한은 인터페이스 속도를 몰라 두지 않았다) ·
    U1' IPFIX 옵션 비율을 관찰 도메인마다 하나로 둔다(Arista 가 트래커마다 도메인을 가르는지 미확인 — 섞이면 전수 샘플러 레코드가 부풀려진다) ·
    P6 경로 표가 오래됐거나 마지막 읽기가 실패해도 status 는 그대로 두고 notes · 자료 시각 표에만 밝힌다.
  - ⚠ 실장비로 확인하지 못했다: CVP 경로 표 · ARP · 인터페이스 IP 경로(후보) · IPFIX 설정 문구(EOS 판본마다 다름 — 문구 머리에 밝힘).
- ⚠⚠ **(v3.88) 통신 경로 점검(`net-path`) — 사용자 "VM, 베어메탈 서버가 어디와 통신하고 패킷드랍이나 로스가 어느 구간에서 발생하는지"(시안 `docs/design/net-path` → "구현해줘" · 범위 '1차 + 법인 현황')**
  (`server/src/netpath/core.js` 순수 판정 · `routes/api/netPath.js` · `web/src/views/tools/NetPathTool.jsx` · `netPathText.js` · 시험 `server/test/netPath388.test.js` · `web/.../netPathText.test.js`)
  - **새 수집 없음**: 통신 상대 = ⑪ 흐름 대화(`fstore.rangeConvFor` — 끝이 정확히 그 주소 · 와일드카드 주입 거부) · 경로 = ⑭ 계산 **하나**(`cvpPath.js pathCompute` 로 꺼냈다 — 화면 둘이 다른 경로를 그리지 않게) ·
    홉 포트 = `port_sample` 기간 합 · 법인 현황 = `port_daily` 드롭 포트 → `l2_fdb` MAC → vCenter VM · 호스트 NIC. 앞 구간은 게스트 NIC 스캔 기록 · `HostNicCounters`(버튼) · 베어메탈 NIC 표.
  - **원천 기능 권한을 그대로**(가림 · 권한은 그 값이 실리는 응답 경로 전부에): 흐름 · 경로 · 포트 · 법인 현황 = `issueFor(user,'cvp')` · 베어메탈 = `'bm-usage'` · 게스트 NIC 이슈 = 관리자(원천이 adminOnly).
    **heavyKey 에 판정 비트**(`accessBits` — `c?b?g?`) — 빠지면 같은 조회 합류로 권한이 다른 사용자가 한 결과를 나눠 받는다(v2.932 A1-01 과 같은 함정). 상대 · 베어메탈 고르기는 불투명 토큰만(원문 주소 거부).
  - **포트 기간 합은 조용히 자르지 않는다**: `portWindowSums` 는 가장 최근 표본부터(`ORDER BY ts DESC`) 상한 + 1 행을 읽어 닿으면 `truncated` · 경로는 상한 = 창 ÷ `LIMITS.intervalMs.min` + 60(7일 · 1분 주기도 안 잘린다 — `PORT_WINDOW_LIMIT_MAX` 안) ·
    원시 표본 보관일(`rawRetentionDays`)보다 긴 창은 `retentionClipped` · `span:true` 면 실제로 더한 표본의 `oldestTs` 를 주고 창 시작보다 창의 10% 넘게 늦으면 `lateStart`(화면 '0(기간 일부)' · 경로 판정 '읽은 범위에서 모두 0' 호박색).
    `fdbByPorts` 의 포트 상한(`FDB_PORTS_MAX`) 밖은 map 에 넣지 않는다 → 그 포트는 `macState:'skipped'`(빈 목록 = '배운 MAC 없음' 과 섞지 않는다 · 같은 작업 점검 반영으로 `macsUnread` 를 대체).
  - **점검 · 반증 반영(같은 작업 — 상세 `docs/design/net-path/README.md` 12.1)**: 판정 코어 하나(`netpath/core.js`) — 한 칸이라도(받음 · 보냄 × 드롭 · 오류) 기간 내내 값이 없는 포트는 `novalue` + `missing`(0 이 아니다 — 2회차에 `half` 를 대체) ·
    MAC 표 상태 `macState`(skipped · never · over · ok — 장비마다 `l2_meta` 로) · 같은 법인 vCenter 서버만 붙이고 걸러진 MAC 은 `otherMacs` · 채널이면 멤버 · 멤버면 채널과 형제를 같이 읽는다 ·
    경로 끝 후보는 법인으로 좁힌다(`pathCompute` `endCorps` — ⑭ 는 인자 없음 · 응답 무변경) · 게스트 NIC 은 '직전 값과 비교했나'(`compared` · 저장소 `pts`) ·
    **비관리자 판본은 `maskNetPathBody`** — 공통 MAC 가림(`maskDeviceKeysAsync`)을 쓰되 `ref` · 토큰 모양 글자를 먼저 빼 두었다 돌려놓는다(그냥 쓰면 `masked-` 토큰의 16진 12자를 MAC 으로 보고 지운다 — 고르기가 깨진다).
    베어메탈 고르기는 토큰만(원문 `ref` 는 있는지 없는지 오라클 — 반증 재현) · 이름이 그 서버 주소면 가린다.
  - **2회차 구조 재설계(같은 작업 — 상세 `docs/design/net-path/README.md` 12.2)**: 부분 수정이 새 결함을 만들어 판정의 모양을 바꿨다 —
    **법인은 3상태**(`corpRel` 같음 · 다름 · **모름** — 법인 미지정 CVP · vCenter 를 다른 법인으로 자르지 않는다 · `narrowByCorp` 는 다름만 뺀다) ·
    경로 끝 B 는 엄격하지 않다(다른 법인뿐이면 남기고 `otherCorp.kept` — 법인 사이 통신) · `otherCorp = {places, servers, corps, kept}` ·
    포트 못 읽음은 **칸 단위**(`missing`) · 링크가 내려간 멤버는 `down`(못 읽음이 아니다) · 표본 간격은 노드 주기 → `medStep`(중앙값) → 평균 · `sparse` ·
    MAC 표는 포트 + 채널 항목을 **합쳐** 한 상태(`over` 하나라도 → over · `macPartial` · `macStale`) · MAC 이 많은 가장자리는 `transit` ·
    비관리자 판본은 글자 전체가 주소면 가리고 자리표 표식은 부를 때마다 새것 · 베어메탈 이름은 원천 `perfAddressMatcher` 판정기.
    화면은 서버 칸 글자를 `macStateText` 하나로 정한다(화면이 판정을 덧붙이지 않는다). 시험 `netPath388b.test.js` · `netPathRender.test.jsx`.
  - **3회차 반영 + 덮음 재설계 A(v3.88 — 상세 `docs/design/net-path/README.md` 12.3)**: 포트 덮음은 표본 행의 **실제 덮은 시간 `port_sample.span_ms`**
    (portDelta `spanMs` · 엣지 push 13번째 칸 · 중앙 정제 `parse.sampleSpanMs` — 새 엣지 칸은 정제 화이트리스트에 함께) — '표본 수 × 설정 주기' 로 되돌리지 말 것(실제 간격 = 주기 + 실행 시간).
    옛 행만 [주기, 주기 × 3] 추정 + `coverEstimated`. 끝 좁히기는 `narrowEnd`(서버 먼저 · 위치는 서버 MAC 으로 묶음) · 'down' 제외는 묶음 멤버만 · oper 는 창 안 포트 행만 ·
    MAC 표 오래됨 문턱은 엣지 행에 전량 갱신 주기를 더한다(`macStaleAfterMs`) · 한 호스트 VM 이면 지나는 곳이 아니다(`singleHostOf`). 시험 `netPathCover388` · `netPath388c`.
  - **4회차 반영(v3.88 — 상세 README 12.4)**: 링크 상태는 '지금' 기준(`operFreshMs`) · 'down'(판정 제외)은 **살아 있는 묶음의 멤버만** · 표본이 있어도 지금 내려가면 `linkDown` ·
    경로 판정 `linkdown` · `lateEnd` · 옛 행 추정은 이웃 간격 중앙값 × 3 · 엣지 span 은 저장 간격으로 자른다 · ARP 우회는 처음 서버와 합쳐 한 번만 좁힌다.
    **CVP 공통 가림**: `cvp/keyMask.js maskKeyString` 이 스위치 이름 칸(hostname · deviceName · devName · device · aName · bName)의 '이름이 곧 주소' 를 가린다(공통 가림을 타는 응답 —
    /tools/cvp 전부 · 호스트 SAN · 베어메탈 포트 대조 · 전력 합계는 name 칸을 따로) · 장비 검색 대조에서도 뺀다. VM · ESXi 이름은 인벤토리에서 조회 계정이 보는 값이라 CVP 에서는 가리지 않는다.
    5회차(README 12.5): 다른 법인 서버뿐이면 그 서버 법인(집) 위치 · 창 밖 앞 행으로 가장 오래된 표본 간격도 자른다 · 옛 행 바닥값 없음.
    **끝 위치는 '후보 전부 판정'(README 12.6 · 사용자 선택)**: 경로 기점은 근거 순위로만 고르고(링크 상태로 고르지 말 것 — 지금 위치를 옛 위치로 바꿔 장애를 가렸다) ·
    같은 MAC 의 다른 위치는 `alts` 로 전부 판정한다 · 끝 이름은 법인 맞는 주인 · 여럿이면 `subjectAmbiguous` · 다른 법인에도 있으면 `subjectOthers`.
    **7회차(README 12.7)**: 후보 판정이 경로 판정 state 를 덮어쓰지 말 것(`applyAltVerdict` 를 걷어 냈다 — 원래 판정 문장이 사라지고 두 끝 경고가 모든 판정에 반복됐다).
    후보는 **끝마다 한 번** `altSummary`(`altlive` = 기점 내려감 + 살아 있는 후보) · 판정에는 그 판정이 센 포트에 끝 기점이 있을 때만 `altEndsFor` → `withAltEnds`(`altWarn` 표지) ·
    경로 위 포트와 같은 후보는 `onPath`(세지 않는다) · '기점 내려감' 도 후보와 같은 포트 묶음 판정(8회차 H2) · 내려간 묶음의 멤버는 `sameLink`(링크 수 한 번 — 9회차 I1) ·
    옛 행 추정 간격에 지금 설정 주기를 **바닥으로도 상한으로도 쓰지 말 것**(바닥 → E5 · 상한 → 8회차 H1 = D6 재발 — 고르게 빠진 옛 행은 타협 · 추정 표지).
  - **흐름 설명의 '이름이 곧 주소' 가림(같은 작업 · 갈라진 과제)**: ⑪ 비관리자 판본은 잇지 못한 주소만 가리고 이름은 그대로 실었다 — IP 로 등록한 ESXi(이름 = 관리 주소) ·
    주소로 이름 붙인 VM · 장비는 이름 칸으로 주소가 나갔다. 이제 `cvpFlow.js nameView` 가 대화 끝 이름 · 인터페이스 장비 · 수신 점검 장비 · 설정 문구(응답 이름 · 머리 줄)를 가린다(종류는 남긴다).
    판정은 `auth/addressMask.js isWholeAddress` **하나**(글자 전체가 주소일 때만 · 64자 상한 — netPath 의 사본을 걷어 공유) · 시험이 두 라우트에 `isIP(` 직접 호출이 없음을 고정.
    ~~남은 것: CVP 장비 목록 hostname 은 이름이 주소여도 그대로~~ → **4회차에 고쳤다**(CVP 공통 가림 — 위 줄 · 점검 B4-4: 흐름 가림이 같은 화면에서 무력했다).
    시험 `cvpFlowNameMask388.test.js`(라우트를 실제로 돈다 · 변이 11/11).
  - **SQLite LIKE 는 ASCII 대소문자를 무시한다**: 흐름 대화 키 LIKE 뒤의 끝 정확 대조 줄이 그 보정이다(대문자 IPv6). 처음 주석이 '경계를 막는다' 고 적었던 것을 정정 · 시험이 대문자 IPv6 로 고정.
  - 변이 검증: 첫 판 34건(동등 1) · '기간 일부' 11건(동등 2 — oldestTs 가 없거나 빈 글자면 0 이 되어 창 시작보다 이르므로 결과가 같다).
- **v3.136 GBIC 추세 — 이미 주의 임계 아래인 행('already')에도 장애 임계 도달 예상 · 30일 변화**(시안 대조 B18 · `docs/design/cvp-network-features` ⑮): 예전에는 'already' 면 예측 기울기가 null 이라 두 칸이 비었다.
  `opticstrend.trendRow` 가 'already' 행의 기울기 · 도달 예상을 **같은 점으로 계산한 장애 임계 예측(ff)** 에서 가져오고(`faultState` — eta · far · flat · short), 정렬(`trendFinish etaOf`)도 그 행은 `faultEta` 로 본다.
  점이 부족하면(short) 30일 변화 · 예상 모두 null — 0 이 아니다(numOrNull 규칙). 'already' 가 아닌 행은 응답 모양이 그대로다(faultState 없음).
  장비가 주의 임계만 준 광모듈(faultDbm null)은 장애 예측이 목표 없이 'flat' 으로 끝난다 — `faultState: 'nolimit'`(반증 M2: 첫 판은 내려가는 중인데 '더 내려가지 않음' 이라고 썼다 · 기울기는 잰 값 그대로).
  화면 글(`cvpNetText.opticTrendText`)은 **시안 ⑮ 그대로 짧게** — '장애 임계까지 약 3주 · 약 12개월 · 곧' · '장애 임계까지 1년 넘게' · '더 내려가지 않음'. 날짜를 붙인 첫 판은 1440 에서 표가 넘쳐(1226 / 1103)
  가장 위험한 행의 예상이 가로 스크롤 뒤로 잘렸다(반증 M1). 임계 값 · 날짜는 칸 제목(`opticTrendTitle`). 측정 `scripts/ui-fit/screenLayouts.cjs` ⑥(이 상태를 끼운 응답 · 1440 · 1920).
  반증 2회차 L-f: 같은 칸의 도달 예상 행은 예전 '2027-01-13 무렵(약 19일)' 그대로라 '약 3주' 와 단위가 섞였다 — 시안 ⑮ 대로 '주의 임계까지 약 4주' · '장애 임계까지 약 2주' 로 맞추고 날짜는 칸 제목.
  (시안 대조 1회차가 이 차이를 놓쳤다.) '1년 넘게'(API 예측 범위) · '내려가지 않음 — 예측 없음'(v3.47 관찰) · '기록 부족(N/M일)' 은 시안 글과 다르지만 그대로 둔다.
  반증 2회차 L-e: 정렬 값은 `opticTrendSortKey` — 이미 장애 0 · 이미 주의는 장애 도달 날(다섯 자리) · 그 밖의 이미 주의 1e6 · 도달 예상은 시각(ms) · 없음 ''(이미 주의 행이 모두 1 이었다).
  남은 것: 이 표는 STable minWidth 1000 이라 1280(사이드바 펼침 · 상자 943)에서는 수정 전부터 넘친다(기준 판 1007 / 943 — 이번 범위 밖).
  시험 `server/test/cvpOpticAlready3133.test.js` · 웹 `tools/cvpOpticAlready3133.test.js`(변이 — 되돌리면 실패 확인).


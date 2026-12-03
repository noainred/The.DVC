# 규칙 — 데모(mock) 모드·데모 계정

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: server/src/mock/ · auth/demoGuest.js

## 목차

- v3.75.0 — 하위 탭까지 빈 화면 채우기(랙 · 집중 모니터링 · 서버 정보 · SAN 플로우 · 스냅샷 이력 · 정기 보고 · 게스트 조사 · 위키/게시판/이슈 · 비용 단가 · 엣지 토큰 기록 · 백업 실행 · IP 스캔) · 데모 값은 실제 알림 채널로 보내지 않는다
- v3.31.0 — 서비스 인벤토리 데모(빈 저장소에만) · 목 IP 충돌·중복은 시연용 몇 건만 · vCenter 없는 데이터센터 베어메탈은 인근 vCenter 귀속
- v3.26.0 — 기본 데모가 시연 규모(데이터센터 30 · vCenter 20 · ESXi 650 · 베어메탈 550 · VM 약 6,000)다 · 이미 시드된 설치본은 '데모 장비뿐일 때만' 보충
- (원래 5533행) v2.715 — SAN 사용량: 목업 데모 장비는 수식 값 · 1분 넘는 조회는 조회 엔진만 재시작
- (원래 5541행) v2.716 — mock 모드 내장 데모 계정은 '설정 뺀 조회 전부 + 안전한 실행만'. 판정은 `server/src/auth/demoGuest.js` 하나
- (원래 5548행) v2.716 데모 데이터 보완 1회차
- (원래 5552행) v2.717 데모 데이터 보완 2회차
- (원래 5554행) v2.718 데모 데이터 보완 3회차
- (원래 5667행) v2.708 — 데모(mock) 모드는 '특수 기능 전체가 동작' 이 목표다 — 규칙은 `server/src/mock/demo/flags.js` 머리말

## 본문

- ⚠ **v3.75.0 — 하위 탭까지 빈 화면 채우기**(사용자 요청 "전체 소스에서 빠진 목업 추가해줘" · 선택 'A+B+C + 하위 탭까지 조사' · 추가분 '①②③ 모두' · 표준 검증.
  회귀 `server/test/demoFill3750.test.js` 9건 — 변이 31건(1차 10 · 2차 21) 전부 잡는다):
  · 공통 규칙(새 시드를 만들 때 그대로): **mock 에서만 · 대상 파일이 정말 없을 때만**(`util/fileMissing.js` — 메모리가 비어도 파일이 있으면 사람이 비운 것이다) · **제품의 쓰기 함수로**
    (랙 `rack/db.js add*` · 위키/게시판/이슈 생성 함수 · 스냅샷 `record.dayRecord → db.commitDay` · 포탈 백업 VM `portalVms.notePortalRun` · IP 스캔 `mergeScanResults`) · id/이름은 `mock-`(작성자 `demo-`) ·
    접속 0 · live 로 바꾸면 무동작(사람이 쓰는 저장소의 데모 글 · 작업은 남는다 — 사람이 지운다). 시드는 `mock/demo/idrac.js mockIdracDemoTick` 에서 부른다.
  · ⚠⚠ **데모 값은 실제 알림 채널(메일 · 채팅 · 알림함)로 보내지 않는다** — 알림을 낼 수 있는 새 데모 경로마다 가드가 있다: 이슈 이벤트(`issues/notify.js isDemoNotifyEvent` — mock + `demo-` 사람) ·
    IP 변화(`ipam/changeNotify.js planBatch` — mock + `mock-` 엣지면 켜진 규칙도 `notify:'demo'` '기록만') · 스캔 보고 끊김(`alerts.js scanStaleTargets` — `mock-` 엣지는 **모드와 무관하게** 뺀다).
    **알림을 내는 저장소에 데모를 넣으면 그 소비처의 가드를 먼저 만든다.**
  · 엣지 토큰(`mock/demo/edgetoken.js`): 개별 토큰 항목은 **난수의 해시만**(`agentTokens.seedDemoAgentTokens` · 데모 엣지 수집 토큰 평문으로는 인증되지 않는다 — 시험이 대조) · 적용 기록은 합성(지문도 합성) ·
    마지막 사용 시각은 `demo:true` 항목만 틱이 올린다(사람 토큰은 그대로).
  · 백업 실행(`mock/demo/backupRun.js`): 사람이 등록한 B&R 이 없는 vCenter 만 데모 서버(`mock-vbr`) + 배지와 같은 대조 · **미리보기까지만** — 실행 · 복원 · 잡에서 빼기 · 백업 삭제 · 복원 지점 조회는
    409 `DEMO_NO_SEND`(`backupRun.js planFor` · `backupManage.js busyIssue · points`). 포탈 백업 VM 목록은 `portalVmsDemoSeedable()`(mock · 읽기 오류 없음 · 파일 없음 · 빈 목록)일 때만 —
    ⚠ 처음 판은 이 확인 없이 실행 기록 파일만 보고 목록에 데모를 덧붙였다(시험 작성 중 자체 발견 · 수정).
  · IP 스캔(`mock/demo/ipscan.js`): 데모 엣지 5곳 × (목 vCenter /24 최대 2 + 관리망 `10.<옥텟>.251.0/24` 장비 10대). VM 대역은 MAC 이 없다(다른 서브넷 — 충돌 의심에 안 든다).
    이 포탈(`__local__`) 스캔은 켜지 않는다(실제 TCP 접속). 시드는 스캔 파일 다섯이 **모두** 없을 때 한 번(`scanStore.seedDemoScan`) — 결과는 과거 시각 순서로 병합하고 **기준선은 병합 뒤**
    (먼저 잡으면 첫 병합이 전부 '새 미등록 IP' 가 된다) · 변화 기록은 결과와 맞춰 직접 넣는다(`changeLog.seedDemoChanges` — 지금 이름 · MAC = 기록의 '바뀐 뒤') · 알림 결과는 실제 기본값인 '기록만'(off).
    그 뒤 틱은 주기가 지난 데모 엣지를 중앙 `/ip-scan-result` 와 같은 함수로 보고한다 — **사람이 바꾼 설정을 따른다**(꺼짐 · 대역 없음이면 보고 안 함 · 대역 밖 IP 버림).
    ⚠ 목 스냅샷에는 **같은 IP 를 가진 VM 이 일부러 있다**(v3.31.0 충돌 · 중복 시연) — 두 응답을 다 넣으면 병합마다 이름이 번갈아 '호스트명 변경' 이 쌓인다. 스캔 응답은 IP 하나에 하나만(`usedIp`).
    시험 ⑨ 가 '시드 · 같은 상태의 틱이 낸 스캔 변화 이벤트 = 0' 으로 고정한다(이 단언이 위 결함을 잡았다).
  · 그 밖: 랙 원장(데이터센터가 하나도 없을 때 · 서버 시리얼 = 데모 iDRAC 서비스 태그 · 약 4% 는 미배치 시연) · 집중 모니터링 계속 수집 하나(정의 파일 ENOENT) · 서버 정보 합성 결과 · SAN 플로우 ·
    스냅샷 이력 과거분(이력 DB 가 비었을 때 · 날마다 트랜잭션 + 양보) · 정기 보고 회차 · 게스트 조사 작업(`mock-gscan-` · 비밀 없음 · 실행은 접속 없이 발견 수만 · live 에서는 스케줄러가 건너뛴다) ·
    위키/게시판/이슈 샘플(`atTime` 으로 작성 시각만 과거 — 끝나면 `Date.now` 복구) · 비용 단가(단가 파일이 없을 때 mock 에서만 계산에 쓰고 파일은 쓰지 않는다 — 화면이 '데모 단가' 로 밝힌다) ·
    Ping 데모 시드 건너뛰기 판정은 데모 엣지 대상(`edge_mock-`)을 사람 대상으로 세지 않는다(`seed.js pingSeedSkip`).
  · 일부러 비워 둔 것(관찰 · 결함 아님): 용량 어드바이저는 지어내지 않는다 · 법인 없는 베어메탈 2대 · 이력 없는 스토리지 3대 · '준비 중' 도구.

- ⚠ **v3.31.0 — 서비스 인벤토리 데모 · 목 IP 정리 · vCenter 없는 데이터센터 베어메탈 귀속**(사용자 요청 "IP 관리 충돌·중복 목업 데이터도 고쳐줘 · 서비스 인벤토리 목업 데이터 만들어줘, 중요한 기능이야" ·
  선택 '시연용 몇 건만' · '인근 vCenter 법인에 귀속' · 표준 검증. 회귀 `server/test/demoSvcInv3310.test.js` — 이름 규칙 겹침 변이를 넣으면 ③ 이 실패한다):
  · 서비스 인벤토리 데모는 `mock/demo/svcinv.js ensureSvcInvDemo` — 라우트 `svcInventory.js loadState` 첫머리에서 부른다(동기 · mock · 저장소가 손상이 아니고 법인·전역·고정이 **모두 비었을 때만** · 목 vCenter 만 · 한 번).
    VM 키는 라우트의 `vmKeyOf` 를 주입받는다(키 규칙 복제 금지). 소속은 데모가 지어 넣지 않고 제품 판정(`resolve.js`)이 정한다: 전역 15 · 법인 20 · vCenter 폴더 규칙(목 VM_FOLDERS) ·
    태그 별칭(전역 카테고리 Owner-Team) · 베어메탈 이름 규칙('-역할' 포함 — **다른 서비스끼리 서로 포함하지 않게** 골랐다: '-db' 는 '-mesdb'·'-hanadb' 에 안 걸리고 '-log0' 은 '-login' 에 안 걸린다.
    겹치면 ruleOverlap 검토 큐가 수백 건 쌓인다) · 고정 18건(드리프트 6 · '고정 유지' 3 · 불필요한 고정 3 · 미지정 수동 연결 6). 실측: VM 5,630 중 5,542 배정(폴더 4,991 · 태그 533 · 고정 18) ·
    베어메탈 548 전부 이름 규칙 · 미지정은 'Discovered virtual machine' 폴더의 Owner-Team 태그 없는 VM 88대 + 법인 없는 앱 서버 2대(일부러 남긴 미지정 큐 시연).
  · 목 VM IP(`generator.js mkIp/mkIps`): 주 IP 셋째 옥텟을 idx/253 으로(예전 254 로 나누고 253 으로 나머지 — 사이트 VM 253대 초과 때 겹쳤다 · idx < 253 은 같은 주소) · 보조 IP 에 사이트 옥텟
    (예전 172.16·192.168 이 20개 vCenter 에 같아 충돌 2,720). 시연용 겹침만 일부러: 사이트 순번 %4==1 의 VM 42 가 다음 사이트 VM 3 주소를(충돌), %4==2 의 VM 77 이 VM 76 주소를(중복) 하나 더 갖는다 —
    꺼진 VM 은 빠져 화면은 충돌 8 · 중복 8(주소 4개씩 × 2행).
  · vCenter 없는 데이터센터 10곳 베어메탈은 `BM_ONLY_SITES.parentVc`(인근 vCenter)로 iDRAC 등록부 vcenterId 를 갖는다(DataCenter 는 dc-<slug> 그대로 — 전산실 온도 · 스토리지 · PDU 는 그 데이터센터).
    서비스 인벤토리 · 법인별 서버 사용량 · 베어메탈 사용률의 법인 축이 vCenter 라서다. v3.26.0 으로 귀속 없이 시드된 설치본은 `linkDemoServerDatacenters` 가 사양의 vcenterId 로 채운다.
- ⚠⚠ **v3.26.0 — 기본 데모가 시연 규모다: 데이터센터(법인) 30곳 = vCenter 20곳 + vCenter 없는 10곳 · ESXi 650 · 베어메탈 550(물리 서버 1,200) · VM 약 6,000**
  (사용자 요청 "30개 데이터 · 물리 서버 1,200대 중 650대 가상화 · 나머지 베어메탈 · 스토리지·네트워크·모니터링 전부" · 선택 '기본 데모를 교체' · 'DC 30 · vCenter 20' · 'VM 약 6,000'.
  회귀 `server/test/demoScale3260.test.js`):
  · 사이트 표는 `mock/generator.js` 하나 — `BASE_SITES`(vCenter 20, `hosts` 합 650 · `bm` 합 310) + `BM_ONLY_SITES`(vCenter 없는 법인 10, `bm` 합 240).
    앞 11개 vCenter 의 id·이름·도시는 v2.914 까지와 같다(스토리지 사양·데모 엣지·이미 시드된 설치본이 그 id 에 묶여 있다). **호스트 수를 17의 배수로 두지 말 것**
    (VM 배치 `v % hosts` × 템플릿 `idx % 17` — 첫 호스트 VM 이 전부 템플릿이 되어 GPU VM 0대 호스트가 생긴다. 도쿄 34대에서 gpuTable2653 ⑨ 가 잡았다).
  · 베어메탈 550대는 `mock/demo/idrac.js demoBareMetalSpecs` — 역할 순환(법인 종류별: 일반·공장 MES·AI/HPC·DR·물류)으로 Dell 모델을 고른다. v2.708 의 id(`db01`·앞 4곳 `gpu01`·앞 2곳 귀속 없는 `app01`)는 그대로다.
    vCenter 없는 법인의 서버는 `vcenterId` 없이 `datacenterId: dc-<slug>` — 법인별 서버 수량은 '법인 · vCenter 미지정' 행으로, 베어메탈 사용률은 '법인 귀속 없음'(데모의 includeUnassigned)으로 잡힌다(사용률의 법인 축은 vCenter 다).
  · 데모 법인(`pdu.js demoCorps`)은 vCenter 없는 법인 10곳을 mock 모드에서 늘 보장한다(지운 법인은 `ensureDatacenter` 삭제 표시가 막는다) · 예전 상한 12곳 → 60 · 법인 코드는 `withCodes` 로 고유(예전 Dubai·Dublin 둘 다 DUB).
    CVP 는 법인 5곳마다 1대(2~6) · 스토리지 44대(30곳 전부) · Isilon 디렉터리 사용량 대상 6 · Monitoring 대상은 vCenter 전부 + vCenter 없는 법인 · SAN 스위치는 vCenter 마다(약 160대).
  · ⚠ **보충(top-up)**: 시드는 예전처럼 '비어 있을 때' 가 기본이고, **등록부가 데모(`mock-`) 항목뿐이고 지금 규모의 절반 미만일 때만** 없는 id 를 덧붙인다(iDRAC ESXi·베어메탈 · 스토리지 · bmstor · PDU(법인 기준) · CVP · SAN · svcmon · isidu).
    v2.914 이전 규모로 시드된 데모 설치본이 업그레이드만으로 시연 규모가 되게 하려는 것이다. 사람이 등록한 항목이 하나라도 있으면 아무것도 하지 않는다. 등록부 저장은 한 번에 묶는다(iDRAC `addServer` 를 550번 부르면 매번 전체 파일을 다시 쓴다).
  · ⚠ **목업 ESXi 하드웨어는 전부 Dell**(`generator.js HW`) — Overview '물리 서버' 카드는 iDRAC 등록 서버를 센다. 예전 섞음(Dell 3/8)이면 ESXi 650 중 238대만 잡혀 1,200 이 아니라 788 이었다(화면 확인).
    비-Dell 장비는 '미지원 서버' 데모가 따로 보인다. 화면 값은 1,202(= 1,200 + 데모 엣지가 보고한 원격 서버 2대로 추정).
  · 데모 iDRAC 서버의 법인은 `idrac.js linkDemoServerDatacenters` 가 vCenter 의 법인 할당으로 채운다(mock- 만 · 법인이 비어 있을 때만) — 비어 있으면 전산실 온도가 vCenter id 행과 법인 행을 섞었다.
    iDRAC 추이 백필은 **법인 할당·연결이 끝난 뒤에** 돈다(먼저 돌면 그룹 키가 vCenter id 로 적재된다).
  · 첫 기동 비용(실측, 이 컨테이너, iDRAC 1,200대): 백필이 약 3~4분 돈다 · 그동안 이벤트 루프 최대 약 2.6초 멈춤(예전 규모 0 — 788대 때 4.2초였던 것을 iDRAC 전력 5천 표본 묶음·추이 매 시점 양보·센서 12시점 양보·
    인벤토리 100대마다 양보로 줄였다) · 데이터 폴더 약 2.0GB(예전 400MB — iDRAC 추이 260만 행이 가장 크다). 서버 300대 넘으면 추이 백필의 최근 24시간은 15분 간격.
    백필이 끝난 뒤·재기동은 1초 넘는 멈춤 0 · `/api/summary`·`/api/overview`·`/api/hosts` 약 20~30ms. 기동 직후 1분 안에는 PDU(첫 수집 45초 뒤)·Monitoring 이 비어 보이는 것이 정상이다.
  · 이 규모에서 남는 것(제품 축 — 데모로 덮지 않았다): Overview 법인별 현황·Bareos·SAN 은 vCenter 단위라 20곳.
    ✅ v3.31.0 에 고쳤다(정정): '법인 귀속 없음 242'(vCenter 없는 법인 베어메탈 → 인근 vCenter 귀속 — 이제 앱 서버 2대만) · IP 관리 충돌 2,720 · 중복 270(목 IP 공식 — 아래 v3.31.0 항목).
  · 생성기 핫패스: VM 마다 `hosts.find` 하던 호스트 찾기와 데이터스토어마다 전 VM 을 훑던 마운트 역산을 색인으로 바꿨다(같은 출력 — 대조 확인). 스냅샷 1회 약 100~150ms.
- ⚠⚠ **v2.715 — SAN 사용량: 목업 데모 장비는 수식 값 · 1분 넘는 조회는 조회 엔진만 재시작**(`sanswitch/demoPerfSynth.js` + `perfDb.js heavyQuery` 감시 +
  웹 `SanSwitchV2Parts.jsx` 대기 안내, 사용자 지시 "mock 모드 SAN 모니터링이 멈춘다 · 랜덤 숫자로 채우기 · 1분 넘으면 재시작해 전체 서비스 복원". 회귀 `server/test/sanDemoPerf2715.test.js`·`stall2713.test.js` — 변이 검증):
  · 수식 경로는 **mock 모드 + 장비 전부 `mock-san-`** 일 때만이다(`isDemoPerfQuery`). 사람이 등록한 장비가 하나라도 섞이면 예전처럼 DB 를 읽는다. 응답 모양은 실제 집계와
    같아야 한다(화면·trafficTotal 이 그대로 쓴다) — 집계 응답에 필드를 더하면 합성 쪽도 더할 것. 데모 장비 표본은 적재하지 않는다(포트 정보만) — `latestSampleTs` 는 데모 장비에 '지금' 을 준다.
  · 감시(`SANSW_PERF_QUERY_MAX_MS`, 기본 60초·하한 10초): 넘긴 조회는 `query-restarted` 로 실패, 취소 세대를 올려 진행 중 집계가 다음 양보 지점에서 멈추고, 기억한 결과를 버리고,
    DB 핸들을 다시 연다. **포탈 프로세스를 재시작하지 않는다** — 집계가 양보하며 돌아 다른 화면은 살아 있고, 프로세스 재시작은 모든 세션·폴러를 끊는다. 감시는 양보 지점이 있어야
    동작한다(동기 SQL 한 문장 안에서는 끊지 못한다 — v2.693 조각화가 전제다). 상태는 `perfQueryStats().restarts`.
  · 화면은 이 조회만 90초·재시도 0(`usePolling` 넷째 인자 `{timeoutMs, retries}` — 기본은 예전 그대로) · 대기 안내는 빨간 깜빡임(`.san2-loading-alert`, 움직임 줄이기면 정지).
- ⚠⚠ **v2.716 — mock 모드 내장 데모 계정은 '설정 뺀 조회 전부 + 안전한 실행만'. 판정은 `server/src/auth/demoGuest.js` 하나**
  (사용자 요청 "guest/demo 계정은 설정 제외한 모든 기능 가능하게" · 선택 '조회 전부 + 안전한 실행만' · '내장 데모 계정만'. 회귀 `server/test/demoGuest2716.test.js`(실제 authMiddleware · mock/live) + 웹 `demoGuest2716.test.js`):
  · 대상은 저장 레코드에 `demo:true` 인 로컬 계정 + `DATA_SOURCE=mock` 일 때만이다. 요청 문맥 역할은 `admin` + `demoGuest:true`(superAdmin·설정 소유자 아님) — live 면 예전 viewer.
  · ⚠⚠ **거부는 라우트 게이트보다 먼저 `authMiddleware` 안에서** 한다: 조회는 `READ_DENY` 접두(설정·계정·감사·백업·비밀·호스트 접근·업그레이드·원격) 밖만, 쓰기는 읽기성 POST(`auditSkipped`)와
    `SAFE_ACTIONS`(데모 데이터만 다시 만드는 수집·점검)만. **실제 호스트·네트워크에 닿는 실행(연결 테스트·배포·스캔·업그레이드·종료·방화벽·원격 명령)을 SAFE_ACTIONS 에 넣지 말 것.**
    새 설정 화면의 API 접두를 만들면 `READ_DENY` 에도 넣을 것(안 넣으면 데모 계정이 그 설정을 읽는다). WS SSH/RDP 게이트웨이는 미들웨어를 타지 않아 따로 거부한다.
  · 화면: 업그레이드 탭 `noDemoGuest` · 설정 탭은 소유자 조건으로 이미 숨는다 · 역할 칸은 '데모 계정'(admin 으로 보이지 않게).
- ⚠ **v2.716 데모 데이터 보완 1회차**(`mock/demo/svcmon.js` + `svcmon/poller.js` · `mock/generator.js` · `mock/serviceTag.js`, 회귀 `server/test/demoData2716.test.js` — 변이 4/4):
  · Monitoring(svcmon) 데모 대상은 배치 태그 `mock-demo` 로 식별하고(대상 id 는 서버가 발급) **폴러가 runBatch 에 넘기지 않고 합성 결과**를 쓴다. 응답에 '(데모)' 를 붙인다. 사람이 등록한 대상은 mock 에서도 실제 점검.
  · 목업 ESXi 호스트 `serviceTag` = `mockServiceTag(vcenterId|name)` — iDRAC 데모 시드와 **같은 규칙**이어야 한다(다르면 v2.682 R3D-04 가 같은 장비를 '다른 장비' 로 본다). 규칙은 잎 모듈 `mock/serviceTag.js` 하나.
  · 목업 VM 의 판정용 분포를 다른 판정 집합과 겹치게 두지 말 것 — 'Tools 업그레이드 필요' 가 템플릿(idx%17)과 같은 VM 에 걸려 리포트에서 언제나 0이었다.
- **v2.717 데모 데이터 보완 2회차**: VM 복제 데모 잡(`mock/demo/vmclone.js` — 잡이 비어 있을 때만 · 스케줄러 틱이 부른다 · 시드 직후 `isDue` 거짓이어야 한다,
  마지막 실행 기록이 '지금' 이라 곧바로 실행되지 않는다) · 데모 엣지 베어메탈(`mock/demo/edgeSeed.js` 가 틱마다 `setEdgeFleet` — 실제 /fleet push 와 같은 모양, watts 없음).
- **v2.718 데모 데이터 보완 3회차**: vmperf(VM 할당·사용) 과거 90일 백필(`mock/demo/vmperf.js` — 샘플러가 적재 직후 부르고 기다리지 않는다 · 그 vCenter 첫 표본이 최근 2일 이내일 때만 ·
  240시간마다 양보). 3회차 점검 결과 400px 160화면·서브탭 75개 넘침·오류 0. 데모로 채우지 않은 것: 네트워크 모니터·게스트 조사(실제 접속) · svcmon 엣지 배정 · 설정 등록부(사람이 정함).
- ⚠⚠ **v2.708 — 데모(mock) 모드는 '특수 기능 전체가 동작' 이 목표다 — 규칙은 `server/src/mock/demo/flags.js` 머리말**(사용자 요청 "특수기능 포함 모든 메뉴의 데모모드 동작"):
  · 데모 모듈 `server/src/mock/demo/`{storage,sanswitch,pdu,cvp,users,idrac,baremetal,edge,edgeSeed}.js. mock 모드에서만 · 등록부가 비어 있을 때만 `mock-` 항목 시드 ·
    장비·엣지에 접속하지 않는다(SAN 은 FOS CLI 모양 텍스트를 진짜 파서에 넣는다) · 기본 꺼짐 기능은 `demoOn(saved)` 로 켜진 것처럼(**설정 파일은 바꾸지 않는다**) ·
    live 폴러는 `mock-` 항목을 건너뛴다. 합성 수집은 **mock 모드 + `mock-` id** 에만 — 사람이 등록한 장비는 mock 모드에서도 예전처럼 수집한다(DATA_SOURCE 기본값이 mock 이라 테스트가 깨졌다).
  · ⚠⚠ **데모 데이터로 실제 알림 채널에 보내지 않는다** — 파트 장애(source 'demo')·CVP 장애·베어메탈 임계·로그인 실패 브루트포스. 새 데모 경로가 알림을 낼 수 있으면 같은 가드를 둘 것.
  · ⚠ `flags.js` 는 `runtime-settings.js` 에서 직접 판정한다 — `mock/seed.js` 를 거치면 seed → 데모 → flags 순환이 생긴다(arch2579 SCC 상한).
  · 데모 이력은 처음 한 번 백필(스토리지 400일·SAN 7일·PDU 30일·CVP 7일·iDRAC 14일·bm-usage 45일 등)하고 다시 쌓지 않는다. sensorStore 는 인메모리라 재시작마다 24시간 백필.
  · 남은 것: 준비 중 3기능(디스크 추가·백업·대용량 배포)은 화면이 없다 · serveranalysis '미지원 서버'·Isilon 영역 상세·REST 수집 SAN 은 데모 없음 · 실장비 미확인(전부 합성).
  · 함께 고친 제품 판정: 실제 OS 확인이 Windows Server 연도와 커널 버전(10.0.x)을 비교해 **모든 Windows VM 을 불일치**로 냈다(`inventory/osStore.js computeMismatch`).
  · **v2.709 2차 점검**(107개 재조사): Isilon OneFS 영역은 `demoIsilonAreas` 가 실제 수집기와 같은 모양으로 만들어 **DB 에도 저장**한다(예전 요약 2줄만) ·
    미지원 서버는 `ensureUnsupportedDemo`(저장소가 비어 있고 **법인 할당이 끝난 뒤에만**) · 데모 vCenter 의 법인 할당은 `pdu.js assignDemoCorps`
    (**mock vCenter 이고 할당이 없을 때만** — 수집 엣지의 DataCenter 우선. ⚠ 데모 엣지 등록이 'Seoul' 같은 DataCenter 를 자동으로 만들므로 'DataCenter 목록이
    비어 있을 때만' 이라는 v2.708 조건은 한 번도 참이 아니었다) · 데모 엣지는 파트 장애 보고(장비 0대)를 틱마다 싣는다 · 화면이 저장 설정으로 '꺼짐' 을
    말하는 곳(bm-usage `emptyDiag`·corp-usage `collectOn`)은 데모를 먼저 본다. ⚠ 조사 스크립트는 **기동 직후 몇 분 동안 빈 화면이 정상**이다(첫 수집 전) — 원인을 단정하기 전에 API 로 다시 볼 것.
  · **v2.710 3차 점검**(상단 탭 11 · 설정 51 · 특수 기능 100 전수 — 오류·4xx·넘침 0): ⚠⚠ **제품 결함 하나를 찾았다** — `/tools/report/capacity` 가
    async `forecastCapacity` 를 `await` 없이 펼쳐 v2.537 부터 **모든 모드에서** 리포트가 비었다(`config`·`datastores` 없이 `{listLimit…}` 만).
    **async 로 바꾼 함수는 호출부 전수를 grep 할 것** — 일회성 스윕(`export async function` 이름 × `await` 없는 `= 이름(`)으로 저장소 전체에서 이 한 곳뿐이었다.
    데모 보강: 로그 폴러 첫 수집 91일(`MOCK_FIRST_DAYS` — 가용성 90일 보기) · iDRAC 스캔 로그(`seedIdracScanLogIfEmpty` — 과거 시각은 이 경로만, 비었을 때만) ·
    VM DNS 변경 이력(`mock/demo/vmdns.js` — 바뀐 뒤 = 지금 값, 첫 관측을 변경 이전으로 당긴다) · 태그 정책(파일 없음 + mock → `demo:true` 정책, 저장하면 그 값) ·
    용량 리포트 합성 추세(`withDemoForecast` — 실제 추세가 0개일 때만, R² null). ⚠ 합성 함수에서도 `Number(null) === 0` 을 밟았다(자체 테스트가 잡았다 — `numOrNull`).
  · **v2.711 4차 점검**(400px 162 화면 + 서브탭·IP관리 70 경로): ⚠ **rAF 로 그리는 캔버스는 '화면에서 떨어진 캔버스' 를 그리지 않는다** —
    React 효과 정리는 커밋 뒤에 돌아 그 사이 한 프레임이 폭 0 캔버스로 그려져 `createRadialGradient` 가 non-finite 로 던졌다(중계 토폴로지 graph → 다른 탭.
    `cv.isConnected` + 크기 > 0 + 노드 좌표 유한 검사, 웹 `relayTopoCanvas2711.test.js`). **새 캔버스 화면도 같은 가드.**
    데모 보강: 백업 스냅샷 이벤트(`mock/demo/backup.js` — 최근 8일·켜진 VM 약 60%, 미보호 리포트가 보호로 읽는다) · RMA 점검 상태(`edgeSeed.demoRmaTestResults` —
    빈 스케줄에만 4개 등록 · `ingestResult(…, {alert:false})`) · 목 생성기 사용률 프로필(`vm.idx % 37 === 5` 유휴 · `% 41 === 7` 과부하 — 라이트사이징 세 탭).


# 아키텍처 — 코드 지도와 데이터 흐름

> **소스를 처음 여는 사람**을 위한 문서입니다. 어디에 무엇이 있고, 데이터가 어디서 와서
> 어디로 가는지만 다룹니다.
> 설치는 [INSTALL.md](INSTALL.md), 설정 화면은 [SETTINGS.md](SETTINGS.md),
> API 는 [API.md](API.md)·[API-PUBLIC.md](API-PUBLIC.md),
> **"왜 이렇게 만들었는가"** 와 되돌리면 안 되는 규칙은 루트 `CLAUDE.md`·`server/CLAUDE.md` 에 있습니다.

---

## 1. 한 장 요약

### 시스템 구성도 — 어디서 돌고 무엇으로 통신하나

[![시스템 구성도 — 중앙 포탈, 법인의 엣지 포탈, 장비와 연동 서비스 사이의 연결과 포트](diagrams/system-map.svg)](diagrams/system-map.svg)

- 화살표는 **연결을 시작하는 쪽**에서 나갑니다. 포트는 코드의 기본값이며 설정에서 바꿀 수 있습니다.
- **점선**: 엣지에 맡기지 않은 대상은 중앙이 같은 포트로 직접 접속합니다. **등록 기본값이 이쪽**입니다.
  맡기는 방법은 대상마다 다릅니다 — 스토리지·SAN·PDU·CVP·Veeam·Bareos 는 담당 엣지를 고르고, vCenter 는 그 엣지에 등록한 뒤 중앙에서 수집 방식을 ‘사이트 위임’ 으로 바꾸고,
  iDRAC 은 스캔 대역마다 정하고, OME 는 그 엣지 화면에서 등록합니다.
- 법인 하나에 데이터센터와 서비스가 여럿일 수 있고, 서비스마다 vCenter 1대와 Bareos 1대가 있습니다. 법인마다 엣지 수도 다릅니다.
- Bareos·Veeam 백업은 법인 안에서 돌고 데이터도 거기 남습니다. Veeam 서버와 vCenter 사이는 제품끼리의 통신이라 포탈 코드에는 없습니다.
- NSX·Horizon 은 엣지에 맡기는 기능이 없어 등록한 포탈(보통 중앙)이 접속합니다. NSX 는 HAProxy 를 거치게(TCP 20000+) 등록할 수도 있습니다.
- CVP·LLM·OS 보안 점검은 기본이 꺼짐입니다. OS 보안 판정 서비스는 v3.78 이상의 `install.sh` 를 실행한 서버에만 있고, 자동 업그레이드만 받은 서버에는 없습니다.

### 서비스 구성도 — 코드 모듈이 어떻게 이어지나

[![서비스 구성도 — 포탈 화면, API, 수집 모듈, 엣지 연계, 운영 작업의 호출 관계](diagrams/service-map.svg)](diagrams/service-map.svg)

- 화살표는 **부르는 쪽 → 불리는 쪽**입니다. 점선은 브라우저와 서버, 중앙과 엣지 사이의 통신입니다(장비로 가는 선은 실선).
- 화면은 대부분 장비에 묻지 않고 저장된 값을 읽습니다. VM·호스트 목록은 `store.js` 의 스냅샷을, 스토리지·iDRAC·이벤트·IP 화면은 각 모듈의 저장값을 읽습니다. 성능 그래프(vCenter)·OneFS 메뉴(스토리지)처럼 바로 묻는 조회는 일부뿐입니다.
- 엣지·외부 포탈의 호출(`/api/central`·`/api/v1`)은 로그인 세션 대신 토큰·API 키로 확인합니다.
- **위임 작업 큐**: 엣지가 맡은 Bareos·Veeam·VM 복제·비밀번호 변경은 중앙이 직접 실행하지 않습니다. 중앙이 쌓아 두면 엣지가 가져가 실행합니다. 그림에는 대표로 Bareos 만 이었습니다.
  예외가 둘 있습니다 — VM 복제의 정기 실행은 엣지가 받아 둔 정의로 스스로 돌리고(중앙과 끊겨도 계속), Bareos 완전 설치는 중앙이 SSH 로 진행합니다.
- **작업 끝까지 대기**: 자동 업그레이드는 비밀번호 변경·OS 보안 점검·VM 복제와 포탈이 처리 중인 Bareos·Veeam 요청이 끝나기를 기다립니다(상한 있음). Bareos·Veeam 서버에서 도는 백업 자체는 기다리지 않습니다.
- 모듈 전체는 3-2 절의 표에 있습니다. 그림에는 흐름의 중심만 넣었습니다.

> 그림을 고칠 때는 `scripts/arch-diagram.mjs` 의 배열을 고치고 `node scripts/arch-diagram.mjs` 를 실행합니다(SVG 를 직접 고치지 않습니다).

**핵심 성질 넷**

1. **중앙과 엣지는 같은 바이너리**입니다. 역할은 환경변수(`CENTRAL_URL`·`COLLECTOR_TOKEN` 등)로 갈립니다.
2. **설정과 작업은 엣지가 당겨 갑니다.** 설정 배포는 "엣지가 주기적으로 당겨 간다(pull)" 이고,
   작업은 **잡 큐**(중앙이 쌓고 엣지가 인출)입니다. 중앙이 엣지로 여는 연결도 있습니다 —
   60초 수집(`collector/puller.js`)·업그레이드 번들(`collector/upgradePush.js`)·즉시 조회와 명령(`central/edgePull.js` 등)은
   엣지의 `/api/collector/*` 로, 엣지 설치는 SSH 로 갑니다. 이 길이 막히면 60초 수집·즉시 조회·설치가 멈춥니다.
   업그레이드는 `EDGE_MODE=all` 이거나 자동 업그레이드를 켠 엣지만 계속됩니다 — 중앙의 `/dl` 을 1시간마다 확인해 스스로 받습니다.
3. **조회 화면은 저장된 값을 읽습니다.** 장비 왕복은 주로 폴러가 하고, 성능 그래프 등 일부 조회만 바로 부릅니다.
4. **읽지 못한 값은 `null`** 입니다. 0 으로 채우지 않는 것이 전 기능의 규약입니다.

---

## 2. 규모 (v2.562 실측)

| | 파일 | 줄 |
|---|---:|---:|
| 서버 `server/src` | 636 | 107,571 |
| 웹 `web/src` | 376 | 76,675 |
| 서버 테스트 `server/test` | — | 2,673건 통과 |
| 웹 테스트(vitest) | — | 1,370건 통과 |

| 항목 | 수 |
|---|---:|
| API 엔드포인트 | **820** (GET 426 · POST 261 · PUT 85 · DELETE 46 · PATCH 2) |
| 라우트 파일 | 81 |
| 주기 실행 모듈(폴러·워커) | **80** |
| SQLite DB 파일 | **20종** |
| 설정·상태 파일 | 130여 개([CONFIG-FILES.md](CONFIG-FILES.md)) |
| 환경변수 | 329개([ENV.md](ENV.md)) |

---

## 3. 서버 코드 지도 (`server/src`)

### 3-1. 진입점과 공용 코어

| 경로 | 책임 |
|---|---|
| `index.js` | express 조립 · 라우터 마운트 · 폴러 기동(스태거) · WS 업그레이드 라우팅 |
| `config.js` | 환경변수 → 설정 객체(**핵심 키**). 도메인 전용 키는 각 모듈이 직접 읽습니다 — 전체 목록과 정의 위치는 [ENV.md](ENV.md) |
| `store.js` | **vCenter 인벤토리 메모리 스냅샷** + 폴링 루프. 조회 API 는 거의 전부 이것을 읽습니다 |
| `audit.js` `alerts.js` `logbuffer.js` | 감사 로그 · 알림 발송 · 콘솔 링버퍼(1,000줄 — `addLogTap` 으로 줄을 받아 가는 구독자가 있다: `loganalysis/live.js`) |

### 3-2. 도메인 모듈 (생성 — `scripts/arch-doc.mjs`)

> 이 표는 **생성물**입니다(v2.613). `node scripts/arch-doc.mjs` 가 `server/src` 의 디렉터리를 전부 훑어 만들고
> CI 가 `--check` 로 최신 여부를 봅니다 — 손으로 고치지 마세요(다음 실행에 덮입니다). 예전 손 목록은 v2.583 이후
> 새 디렉터리 42개(`commmap`·`dataflow`·`devflow`·`cvp`·`portalcheck` …)를 싣지 못했습니다.

<!-- arch-doc:modules:start -->
| 디렉터리 | 파일 | 줄 | 대표 파일(밖에서 import 수) | 머리말 첫 줄 |
|---|---:|---:|---|---|
| `agent/` | 64 | 10,493 | `agent/envTimeout.js` (27) | 호환 재수출(v2.613 DEPS2613-01) — 본체는 `util/envTimeout.js` 로 옮겼다. |
| `assetmail/` | 6 | 2,607 | `assetmail/build.js` (2) | assetmail/build.js — 법인(DataCenter) 하나의 엑셀 파일들을 만든다(인프라 자산 주간 메일). |
| `attach/` | 1 | 333 | `attach/store.js` (3) | attach/store.js — 위키 문서 · 이슈 첨부 파일(v2.889 · 시안 ⑨⑩ '첨부' · C-4). |
| `auth/` | 16 | 4,870 | `auth/scope.js` (120) | 사용자 데이터 범위(scope) 해석 — "이 사용자가 볼 수 있는 vCenter"를 계산한다. |
| `availability/` | 1 | 205 | `availability/analyze.js` (2) | availability/analyze.js — 특수 기능 'VM 가용성(SLA)'(도구 키 `vm-availability`, v2.707 — C6) 판정(순수). |
| `backup/` | 6 | 2,035 | `backup/settings.js` (4) | 백업 설정 + 스케줄러 + 변경 감시. |
| `bareos/` | 59 | 15,664 | `bareos/settings.js` (15) | bareos/settings.js — Bareos 연동 설정(v2.820 · v2.823 법인별 Director). 파일: CONFIG_DIR/bareos.json (0600 · 원자적 쓰기 · 비밀 봉인). |
| `bmcheck/` | 9 | 1,281 | `bmcheck/fw.js` (3) | bmcheck/fw.js — 물리서버 **펌웨어 기준선 대조**의 판정 코어(v3.45 · 설계 docs/design/bm-feature-proposals ②). 순수 — 파일 · 네트워크 없음. |
| `bmfolders/` | 7 | 1,053 | `bmfolders/build.js` (4) | bmfolders/build.js — 물리서버 폴더 판정 · 집계(순수 — DB · 네트워크 · 저장소를 읽지 않는다. v2.984). |
| `bmstor/` | 16 | 3,864 | `bmstor/registry.js` (31) | bmstor/registry.js — 베어메탈 스토리지 서버 목록 + 설정(v2.340). |
| `bmusage/` | 113 | 26,954 | `bmusage/poller.js` (21) | bmusage/poller.js — 베어메탈 사용률 주기 수집(v2.550). |
| `bulletin/` | 1 | 873 | `bulletin/store.js` (5) | bulletin/store.js — 접속 공지(팝업)와 게시판 글 저장소(v2.722). |
| `capacity/` | 4 | 860 | `capacity/sampler.js` (4) | Capacity Advisor 샘플러 — 운영 중인 포탈 프로세스 안에서 30초마다 자기 호스트를 실측한다 |
| `central/` | 86 | 16,217 | `central/inventory.js` (23) | 사이트 위임 수집 — 중앙(OC2) 측 인벤토리 캐시. |
| `clustercfg/` | 4 | 584 | `clustercfg/analyze.js` (13) | clustercfg/analyze.js — 특수 기능 '클러스터 HA·DRS 점검'(도구 키 `cluster-check`, v2.701) 판정(순수). |
| `collectWorker/` | 13 | 1,922 | `collectWorker/sideRows.js` (7) | collectWorker/sideRows.js — 작업자가 수집한 vCenter 의 '구성 캐시 상태 줄' 보관(포탈 쪽 · 순수 — 다른 모듈을 불러오지 않는다). |
| `collector/` | 13 | 2,692 | `collector/registry.js` (96) | Collector registry — the list of remote collector agents (one per datacenter) |
| `commmap/` | 3 | 563 | `commmap/demoMask.js` (3) | commmap/demoMask.js — 통신 지도·데이터 흐름 지도·3단 지도의 **데모 계정 판본** 입력 가림(v2.768 점검 R3-C2-2). |
| `contention/` | 4 | 530 | `contention/cache.js` (5) | CPU 경합·디스크 지연 캐시(v2.706 C2·C3) — vCenter 별 · moref 별 최근 5분 창 요약. 인메모리다. |
| `corelicense/` | 1 | 289 | `corelicense/analyze.js` (13) | corelicense/analyze.js — 특수 기능 '코어 라이선스 산정'(도구 키 `core-license`, v2.703 — A13) 판정(순수). |
| `corpusage/` | 1 | 342 | `corpusage/build.js` (3) | corpusage/build.js — 법인별 서버 CPU·메모리 사용량 합계(순수, v2.625). |
| `cost/` | 2 | 243 | `cost/analyze.js` (1) | cost/analyze.js — 특수 기능 '비용 배분(쇼백)'(도구 키 `cost-showback`, v2.707 — C11) 계산(순수). |
| `curuser/` | 12 | 1,961 | `curuser/aggregate.js` (4) | curuser/aggregate.js — '현재 사용자' 집계(v2.520, 순수 모듈). |
| `cvp/` | 59 | 15,735 | `cvp/registry.js` (19) | cvp/registry.js — Arista CloudVision(CVP) 서버 등록부(v2.608). |
| `datacenter/` | 1 | 404 | `datacenter/store.js` (87) | DataCenter(법인) 레지스트리 — vCenter의 '상위 개념'. |
| `dataflow/` | 1 | 400 | `dataflow/build.js` (3) | dataflow/build.js — '데이터 흐름 지도' 의 판정(v2.587, 순수 함수). |
| `devflow/` | 1 | 209 | `devflow/build.js` (1) | devflow/build.js — 특수기능 '3단 지도(장비 → 엣지 → 메인)' 조립기(v2.588, 순수). |
| `dirusage/` | 5 | 1,149 | `dirusage/db.js` (3) | dirusage/db.js — 폴더 사용량 스캔 이력 DB (`dirusage.db`, v2.454). |
| `diskbad/` | 17 | 3,647 | `diskbad/jobs.js` (4) | diskbad/jobs.js — **중앙**의 점검 작업(전체 · 법인 · 서버 1대)과 6시간 자동 점검(v3.8.0). |
| `dscfg/` | 4 | 410 | `dscfg/collect.js` (8) | 데이터스토어 운영 속성 갱신(v2.700 — A17). 인벤토리 수집 한 주기 안에서 오래된 DS 부터 상한만큼. |
| `edgelog/` | 4 | 588 | `edgelog/spec.js` (6) | edgelog/spec.js — 엣지 포탈의 **진행상태**를 어디서 읽는지 적은 표(순수 데이터, v2.549). |
| `edgemove/` | 1 | 198 | `edgemove/index.js` (2) | edgemove/index.js — 담당 엣지 이관(결정 D7 · 2026-12-19 사용자 '법인별 엣지 수는 유동적' · 카드 답 '엣지 이관 화면 하나'). |
| `fieldcheck/` | 1 | 156 | `fieldcheck/judge.js` (1) | fieldcheck/judge.js — 법인별 실환경 확인(v2.938 · 사용자 요청 '개선 포인트 8번은 법인별로 적용'). |
| `focusmon/` | 48 | 12,185 | `focusmon/service.js` (9) | focusmon/service.js — 이 노드의 집중 모니터링을 묶는다(v2.976): 키 · 중앙 직접 수집기 · 1초/10초 틱 · 수집 시작/끝 · 엣지 깨우기. |
| `gpu/` | 18 | 4,521 | `gpu/settings.js` (14) | GPU 게스트 수집 설정 — 어떤 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS 계정으로 |
| `guest/` | 2 | 302 | `guest/acctManual.js` (3) | 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 관리자가 누르는 게스트 로그온 두 길 — GPU **게스트 테스트**(`POST /admin/gpu-guest/test`)와 |
| `guestdisk/` | 5 | 1,472 | `guestdisk/settings.js` (6) | guestdisk/settings.js — 게스트 디스크 회수 리포트 설정 (`guest-disk.json`, v2.459). |
| `guestpart/` | 5 | 1,426 | `guestpart/notify.js` (2) | guestpart/notify.js — 게스트 파티션 사용률 메일 발송·일정·기록(v2.749). 규칙은 아이실론 디렉터리 사용량과 같은 코어를 쓴다 |
| `health/` | 3 | 895 | `health/services.js` (2) | 다빈치 서비스 점검 — 포탈 내부 서비스/수집기의 상태를 한 번에 집계한다(빠르고 비차단). |
| `horizon/` | 12 | 2,721 | `horizon/horizon.js` (4) | Horizon Connection Server 연동 — 등록부 · 공용 로그인 세션 · 연결 테스트 · 라이선스 만료일 조회. |
| `hostaccess/` | 4 | 819 | `hostaccess/service.js` (2) | hostaccess/service.js — 호스트 접근 제어 실행 계층(v2.485): 상태 조회 · 계획 · 적용(런타임) · 확정 · 되돌림. |
| `hostcfg/` | 6 | 1,180 | `hostcfg/cache.js` (5) | 호스트 구성 캐시(v2.699) — vCenter 별 · 호스트 moref 별. 인메모리(재시작하면 비고 몇 주기에 걸쳐 다시 찬다 — |
| `hyperv/` | 8 | 961 | `hyperv/view.js` (6) | hyperv/view.js — Hyper-V 등록 × 스냅샷을 합친 **한 가지 조회**(v3.133). 화면 라우트 · 서비스 인벤토리 · 가상화 호스트 분류가 모두 이 함수를 쓴다 |
| `idrac/` | 52 | 11,306 | `idrac/registry.js` (44) | iDRAC registry — the managed list of Dell servers whose power draw we collect |
| `insights/` | 29 | 12,031 | `insights/analysisServers.js` (22) | 서버 분석 공용 — iDRAC 등록부(중앙) + 위임 법인의 원격 인벤토리 병합·법인 귀속·필터(v2.579 에 |
| `intro/` | 5 | 1,967 | `intro/support.js` (0) | GENERATED from dc-runtime/src/*.ts — do not edit. Rebuild with `cd dc-runtime && bun run build`. |
| `invarchive/` | 6 | 1,435 | `invarchive/service.js` (4) | invarchive/service.js — 인벤토리 보관(설정 · 60초 틱 · 일 세대 · 보존 · 엣지가 올린 실시간 칸 받기 · 상태). 규칙은 rules.js(순수), 파일은 store.js. |
| `inventory/` | 25 | 6,638 | `inventory/osScanner.js` (6) | 실제 OS 인벤토리 스캐너 — 주기적으로 'DB에 없는(또는 오래된) VM'을 찾아 게스트에서 실제 OS를 읽어 저장. |
| `ipam/` | 49 | 9,580 | `ipam/scanStore.js` (14) | IP 스캔 설정(에이전트별) + 결과 저장소. |
| `isidu/` | 22 | 4,895 | `isidu/digestRules.js` (11) | isidu/digestRules.js — 아이실론 디렉터리 사용량 **종합 메일**의 순수 규칙(v2.742). 파일·타이머·메일 발송 없음. |
| `issues/` | 17 | 5,074 | `issues/store.js` (8) | issues/store.js — 이슈 트래커 저장소(v2.864). 포탈 공용 이슈(장애·작업·요청·개선)를 등록하고 담당자에게 할당해 끝날 때까지 추적한다. |
| `keyvault/` | 23 | 5,523 | `keyvault/index.js` (1) | keyvault/index.js — 키볼트의 화면용 상태(설정 › 보안 › 키볼트 · **비밀 없음**). 설계 docs/design/key-vault. |
| `linkcheck/` | 12 | 3,078 | `linkcheck/settings.js` (6) | linkcheck/settings.js — 통신 점검 설정(v2.552). 파일: `CONFIG_DIR/linkcheck-settings.json` |
| `llm/` | 6 | 831 | `llm/config.js` (4) | Local LLM (Ollama) settings for natural-language search. Stored in |
| `localCollector/` | 1 | 182 | `localCollector/assign.js` (2) | localCollector/assign.js — 로컬 수집 프로세스(설계 `docs/design/cpu-stability` R3-B — 사용자 선택 2026-12-16). |
| `loganalysis/` | 8 | 2,126 | `loganalysis/index.js` (2) | loganalysis/index.js — 설정 › 로그 › 로그 분석 파사드(v2.583). |
| `logs/` | 6 | 2,189 | `logs/db.js` (19) | vCenter 이벤트 로그 장기 보관 DB. vCenter는 이벤트를 단기간만 보관하므로, 포탈이 주기적으로 |
| `mail/` | 3 | 562 | `mail/settings.js` (29) | mail/settings.js — 포탈 공용 메일(SMTP) 설정 (`mail.json`, v2.454). |
| `metrics/` | 8 | 2,333 | `metrics/unreadVcenters.js` (22) | metrics/unreadVcenters.js — '지금 값' 으로 쓰지 않는 vCenter 와 그 사유(순수 leaf — import 0). |
| `migration/` | 1 | 140 | `migration/analyze.js` (1) | migration/analyze.js — 특수 기능 'VM 이전 준비도'(도구 키 `migration-readiness`, v2.707 — C7) 판정(순수). |
| `mock/` | 44 | 11,057 | `mock/demo/flags.js` (103) | mock/demo/flags.js — 데모(DATA_SOURCE=mock) 모드 공용 판정(v2.708). |
| `net/` | 4 | 791 | `net/captureHistory.js` (5) | 네트워크 캡처 이력 저장소 — 캡처 결과의 메타·요약·진단을 CONFIG_DIR/capture-history.json에 |
| `netpath/` | 1 | 534 | `netpath/core.js` (2) | netpath/core.js — 통신 경로 점검(net-path) 판정 코어(순수 · v3.88 — 사용자 2026-11-26 "VM, 베어메탈 서버가 어디와 통신하고 패킷드랍이나 로스가 |
| `nsx/` | 6 | 1,142 | `nsx/store.js` (10) | In-memory NSX aggregator + poller. Mirrors the vCenter store design: each |
| `onefs/` | 7 | 1,617 | `onefs/edgeOps.js` (3) | onefs/edgeOps.js — 아이실론 OneFS 내장 메뉴의 **법인 엣지 대행 큐**(중앙 · 인메모리 — v3.89.0 · 선례 bareos/edgeOps.js). |
| `ossec/` | 20 | 6,954 | `ossec/acctGate.js` (11) | ossec/acctGate.js — **게스트 계정 판정 코어**(공용 — OS 보안 점검 실행기 · OS 판별 `inventory/osScanner.js` · 게스트 조사 `security/guestScanScheduler.js` · |
| `overview/` | 1 | 170 | `overview/trend.js` (1) | overview/trend.js — 경영 보기 Overview 핵심 지표 추이(v2.670, 순수 모듈). |
| `partfault/` | 17 | 4,044 | `partfault/db.js` (10) | partfault/db.js — 파트 장애 이력 DB(v2.547, 스키마 v2 는 v2.548). 파일 `part-faults.db`. |
| `pdu/` | 12 | 2,228 | `pdu/poller.js` (7) | pdu/poller.js — PDU 주기 수집. |
| `perf/` | 10 | 1,827 | `perf/monitor.js` (14) | perf/monitor.js — 서버 성능 측정기(v2.498). 요청 지연·이벤트 루프 정체·진행 중 요청을 **상시 O(1)** |
| `periodic/` | 16 | 4,770 | `periodic/providers.js` (3) | periodic/providers.js — 라우트 안에만 있는 조립(백업 Summary · 미보호 VM · VM DNS)을 정기 점검 리더가 **그대로** 쓰게 하는 등록부. |
| `ping/` | 5 | 1,425 | `ping/store.js` (5) | Ping 모니터링 대상 레지스트리 — CONFIG_DIR/ping-targets.json. |
| `portalcheck/` | 8 | 2,660 | `portalcheck/archScan.js` (2) | portalcheck/archScan.js — 특수 기능 › 포탈 점검 › **아키텍처 점검**(v2.614) 판정 코어. |
| `power/` | 1 | 181 | `power/total.js` (3) | power/total.js — 전체 소비 전력 합산(v2.664, **순수 모듈** — 테스트로 고정). |
| `provision/` | 7 | 1,460 | `provision/jobs.js` (2) | VM provisioning job engine. Holds deployment jobs in memory and runs them |
| `proxy/` | 14 | 3,771 | `proxy/sshExec.js` (55) | Small SSH helper built on ssh2: connect, run commands, and upload files via |
| `publicapi/` | 7 | 1,737 | `publicapi/time.js` (7) | 공개 API 의 **시각 표기 단일 소유자** (v2.562) — 순수 모듈. |
| `pwrotate/` | 34 | 8,982 | `pwrotate/idracLink.js` (4) | pwrotate/idracLink.js — 일괄 변경 **원장**과 **iDRAC 등록부**(idrac/registry.js)를 잇는 자리. 값은 이 프로세스 안에서 견주기만 한다(응답 · 로그 · 이력에 싣지 않는다). |
| `rack/` | 8 | 4,038 | `rack/db.js` (5) | rack/db.js — 랙 실장도 **원장**(중앙 한 곳 · 2026-11-20 사용자 결정 '원장 위치는 중앙에 한곳'). |
| `relaycheck/` | 5 | 568 | `relaycheck/poller.js` (5) | relaycheck/poller.js — HAProxy 경로 주기 점검(v2.429). CLAUDE.md 폴러 규약: 재진입 가드 + 동시 점검 제한 + 대상당 타임아웃 + |
| `relaytopo/` | 4 | 795 | `relaytopo/store.js` (4) | relaytopo/store.js — 중계 토폴로지(Main – Edge DVC – IRS) 저장(v2.431, 사용자 요구 '첨부한 표처럼 Main-Edge1-Edge2 구조의 |
| `reports/` | 8 | 1,050 | `reports/compliance.js` (7) | 버전/패치 준수 리포트 — VMware Tools 상태·VM 하드웨어 버전·ESXi 버전 분포를 스냅샷만으로 |
| `rma/` | 14 | 2,919 | `rma/jobs.js` (8) | RMA 원격 명령 잡 큐(중앙, 인메모리) — claim→ack 2단계 확인응답(captureJobs.js 패턴 이식) |
| `routes/` | 209 | 68,648 | `routes/bmEvents.js` (1) | routes/bmEvents.js — 물리서버 장애 바로 받기(v3.52 · ⑬) — 장비(iDRAC)가 보내는 Redfish 이벤트를 받는다. **사용자 인증이 없다**(index.js 가 authMiddleware 없이 단다). |
| `sanswitch/` | 52 | 11,904 | `sanswitch/registry.js` (15) | sanswitch/registry.js — SAN 스위치 등록부(v2.410). |
| `search/` | 4 | 1,068 | `search/deepSearch.js` (3) | 심층 검색 — 다조건으로 VM을 검색한다. 1차는 스냅샷 기반(즉시): 게이트웨이·IP/서브넷·OS·전원· |
| `secfeed/` | 6 | 1,792 | `secfeed/service.js` (3) | secfeed/service.js — 포탈(중앙)의 보안 자료 꾸러미 **받기 · 가져오기 · 앞 판으로 · 보류 · 상태**(v3.79 · 설계 docs/design/secfeed-bundle/README.md §4-4). |
| `security/` | 22 | 6,505 | `security/secretVault.js` (51) | secretVault.js — 설정 파일 자격증명(비밀번호·SSH 키·토큰)의 저장 방식(평문/암호화) 중앙 모듈(v2.296). |
| `servercmd/` | 2 | 437 | `servercmd/presets.js` (1) | servercmd/presets.js — 기능 ‘서버 명령 실행’ 의 **프리셋 목록 · 값 검사 · 명령 만들기 · 출력 다듬기**(순수 · 의존 없음 · v3.30 · 설계 docs/design/server-cmd ② · D2 · D3 · D11… |
| `serverinfo/` | 4 | 476 | `serverinfo/service.js` (1) | serverinfo/service.js — 기능 ‘서버 정보’(설계 docs/design/server-access §4.1 안 C — 별도 기능 · 공통 코어를 불러 쓴다 · §4.5 · D3). |
| `servicemap/` | 5 | 1,320 | `servicemap/store.js` (6) | servicemap/store.js — 서비스 인벤토리 저장소(v2.887, docs/design/service-map/README.md 시안 A 3차 + 4차 검토). |
| `settingsStatus/` | 2 | 288 | `settingsStatus/sources.js` (3) | 설정 메뉴 상태 배지 — 사실 수집(v2.916). 판정은 grade.js 하나. |
| `snaphist/` | 6 | 1,203 | `snaphist/db.js` (2) | snaphist/db.js — VM 별 스냅샷 이력 DB(v3.26.0 — 사용자 ‘VM 별 스냅샷 이력 DB 추가’ · 설계 docs/design/snapshots §5). |
| `sshaccess/` | 16 | 3,641 | `sshaccess/loginMark.js` (9) | sshaccess/loginMark.js — ‘로그인은 됐다’ 표시(점검 1회차 R2 · T4 · 2회차 상태 Q1(b)). |
| `storage/` | 76 | 17,216 | `storage/registry.js` (29) | storage/registry.js — 스토리지 장비 등록부(v2.302). |
| `storpath/` | 4 | 393 | `storpath/cache.js` (3) | ESXi 경로 카운터 캐시(v2.935 C-①) — vCenter 별 · 호스트 moref 별 최근 표본 요약(storpath/parse.js summarizeHostPaths). 인메모리다. |
| `svcmon/` | 22 | 8,722 | `svcmon/store.js` (16) | 성능점검 대상/폴더 저장소 — `CONFIG_DIR/svcmon.json` 전용 파일(포탈 코어와 분리). |
| `svcstatus/` | 9 | 1,738 | `svcstatus/service.js` (4) | svcstatus/service.js — 대상 계획(등록부 읽기) · 화면 행 · 엣지 설정/보고를 묶는 입출력 층(v3.54 — 중앙 전용). |
| `svctree/` | 10 | 1,889 | `svctree/backup.js` (1) | svctree/backup.js — VM 한 대가 **어느 솔루션으로 백업되는가**(순수). 시안 docs/design/svc-inventory-vcenter-tree/README.md 14절(2026-12-23 컨펌). |
| `system/` | 2 | 336 | `system/nfsMounts.js` (4) | system/nfsMounts.js — Edge 노드 NFS 마운트 관리(v2.299). |
| `tags/` | 4 | 534 | `tags/analyze.js` (6) | tags/analyze.js — 특수 기능 '태그·사용자 지정 속성 점검'(도구 키 `vm-tags`, v2.703 — A15) 판정(순수). |
| `toolcats/` | 2 | 384 | `toolcats/settings.js` (3) | toolcats/settings.js — 특수 기능 카테고리 설정 (`tool-categories.json`, v2.455). |
| `tools/` | 19 | 3,471 | `tools/powerOffPoller.js` (3) | tools/powerOffPoller.js — 전원 꺼짐 점검기(v2.484). 설정 주기(기본 6시간)마다 스냅샷의 꺼진 VM 을 |
| `upgrade/` | 23 | 4,832 | `upgrade/manager.js` (8) | Orchestrates the auto-upgrade feature for the running portal: tracks the last |
| `usage/` | 4 | 937 | `usage/settings.js` (2) | usage/settings.js — 기능 사용 추적 설정(v2.913). 파일 `usage-settings.json`(CONFIG_DIR, 비밀 없음). |
| `usermenu/` | 1 | 386 | `usermenu/store.js` (1) | usermenu/store.js — 계정별 좌측 메뉴(내 메뉴)와 슈퍼 관리자 배포 메뉴 저장소(v2.726, `user-menus.json`). |
| `util/` | 118 | 12,894 | `util/numOrNull.js` (375) | `numOrNull` — '읽지 못한 수치' 를 0 으로 둔갑시키지 않는 단일 판정 (v2.561). |
| `vcenter/` | 32 | 8,916 | `vcenter/registry.js` (43) | vCenter registry — read/write the managed list of vCenters in |
| `vcinfo/` | 2 | 811 | `vcinfo/collect.js` (8) | vCenter 알람 · 최근 작업 · 권한 목록 갱신(v2.898). 인벤토리 수집 한 주기 안에서(soapClient runAux) vCenter 마다 종류별 주기로 한 번. |
| `veeam/` | 51 | 9,838 | `veeam/backupStatus.js` (12) | veeam/backupStatus.js — '백업' 메뉴(백업 서머리 · 백업 세부내용, v2.779 — 사용자 요청 "1개 vcenter 를 선택하면 VM 백업 전체 현황 · |
| `vmcfg/` | 3 | 604 | `vmcfg/cache.js` (5) | VM 구성 속성 캐시(B10, v2.697) — vCenter 별 · VM moref 별. 인메모리(재시작하면 비고 몇 주기에 걸쳐 다시 찬다 — |
| `vmchanges/` | 2 | 337 | `vmchanges/eventDetail.js` (11) | VM 이동 이력(A7)·구성 변경(A8) — 이벤트 본문에서 화면이 쓰는 몇 필드만 뽑는다(v2.702, 순수). |
| `vmclone/` | 16 | 3,568 | `vmclone/store.js` (8) | vmclone/store.js — VM 복제(백업식) 잡 저장소(v2.299). |
| `vmdns/` | 5 | 1,319 | `vmdns/poller.js` (3) | vmdns/poller.js — VM DNS 서버 설정 **변경 이력** 적재(v2.696). 10분마다 인벤토리 스냅샷만 읽는다 — vCenter·게스트 왕복 0. |
| `vmhygiene/` | 4 | 610 | `vmhygiene/analyze.js` (7) | vmhygiene/analyze.js — 특수 기능 'VM 구성 점검'(도구 키 `vm-hygiene`, v2.698) 판정(순수). |
| `vmlife/` | 1 | 88 | `vmlife/analyze.js` (1) | vmlife/analyze.js — 특수 기능 'VM 생성·삭제 이력'(도구 키 `vm-lifecycle`, v2.706 — C5) 판정(순수). |
| `vmpower/` | 4 | 930 | `vmpower/watcher.js` (2) | vmpower/watcher.js — VM 전원 구간 관측기(v3.39.0). 10분마다 수집 결과(store 스냅샷)의 전원 상태를 읽어 바뀐 VM 만 기록한다. |
| `vmseries/` | 9 | 1,402 | `vmseries/settings.js` (4) | vmseries/settings.js — 실시간 스파이크 수집 설정(v2.510). env 기본값 + CONFIG_DIR/vmseries.json 오버레이. |
| `vmtrack/` | 5 | 1,892 | `vmtrack/db.js` (9) | vmtrack/db.js — VM 수량 추이 전용 시계열 DB(v2.345, 사용자 요구: "별도의 DB 를 만들어서 트래킹"). |
| `wiki/` | 4 | 1,313 | `wiki/store.js` (7) | wiki/store.js — 위키(컨플루언스 같은 문서 공간) 저장소(v2.881 · 시안 docs/design/wiki-issues ①~⑤ · ⑫). |
| `winrm/` | 3 | 580 | `winrm/client.js` (3) | winrm/client.js — WinRM HTTPS(5986) + NTLMv2 로 PowerShell 하나를 돌리고 출력을 받는다(서버 접속 3단계 · 설계 docs/design/server-access ④). |
| `xferspeed/` | 7 | 2,006 | `xferspeed/schedule.js` (7) | xferspeed/schedule.js — 전송 속도 측정의 **실행 일정**(순수 — 파일·타이머 없음, v2.735). |

디렉터리 122개 · 파일 1943개 · 465,651줄. 대표 파일은 `index.js` 가 있으면 그것, 없으면 그 디렉터리 밖에서 가장 많이 import 되는 파일이고, 설명은 그 파일 머리말의 첫 줄을 그대로 옮긴 것이다(따라서 머리말이 곧 문서다 — 첫 줄을 잘 쓸 것).
<!-- arch-doc:modules:end -->

### 3-3. 라우트 그룹 → 게이트

| 마운트 | 엔드포인트 | 인증 |
|---|---:|---|
| `/api` | 321 | 세션 + OTP 등록 완료. `/tools/*` 는 사용자별 도구 권한 게이트 |
| `/api/admin` | 303 | 세션 + 감사. 대부분 admin, 비밀을 다루면 **설정 소유자** 추가 |
| `/api/svcmon` | 56 | 세션 + `requirePerm('svcmon')` |
| `/api/central` | 49 | **중앙 토큰**(엣지→중앙). 사용자 세션 없음 |
| `/api/remote` | 19 | 세션 + `remote.access` |
| `/api/insights` | 16 | 세션 + `insights` |
| `/api/ping` | 14 | 세션 |
| `/api/v1` | 10 | **API 키**(외부 포탈). 조회 전용 |
| `/api/collector` | 9 | **수집 토큰**(중앙→엣지). 사용자 세션 없음 |
| `/api/auth` | 9 | 공개(로그인 전) |
| `/api/upgrade` | 8 | 세션 + admin |
| `/api/capacity` | 3 | 세션 + admin(라우터가 스스로) |
| `/dl` | 2 | **공개**(업그레이드 소스) |
| `/metrics` | 1 | 선택 토큰 |

전체 목록은 [API.md](API.md).

---

## 4. 데이터 흐름

### 4-1. vCenter 인벤토리 (모든 조회 화면의 뿌리)

```
store.refresh()  ──▶ vcenter/soapClient  ──▶ 28개 vCenter 동시 수집(상한 8)
      │                                        · per-vCenter 타임아웃
      │                                        · 느린 1개가 전체를 막지 않음
      ▼
withRollups()  ─ vCenter별 1회 그룹핑 ─▶  store.snapshot (메모리)
      │
      ├─▶ /api/summary · /api/vms · /api/hosts …  (ETag/304)
      ├─▶ ipam 레저 동기화(워커 스레드 — 메인 루프 블로킹 방지)
      └─▶ 엣지라면 agent/inventoryPush → 중앙 /api/central/inventory
```

- **폴링 주기**는 `POLL_INTERVAL_MS`(기본 30초). 재진입 가드가 있어 이전 주기가 안 끝나면
  이번 틱을 건너뜁니다.
- **응답 캐시**: `util/snapCache.js` LRU(vCenter 수보다 커야 합니다) + 본문 SHA-1 약한 ETag →
  변동 없으면 **304(본문 0바이트)**.

### 4-2. 중앙 ↔ 엣지 (여섯 방향)

| 방향 | 경로 | 인증 | 누가 시작하나 |
|---|---|---|---|
| 엣지 → 중앙 **push** | `POST /api/central/*` (49개) | 중앙 토큰 | 엣지 워커(주기) |
| 엣지 → 중앙 **설정 pull** | `GET /api/central/*-config` | 중앙 토큰 | 엣지(주기) |
| 중앙 → 엣지 **수집·즉시 조회/명령·번들** | `/api/collector/*` (GET·POST) | 수집 토큰 | 중앙(60초 수집 · 화면 조작 · 업그레이드) |
| 중앙 → 엣지 **잡 큐** | `/api/central/*-jobs` → `*-result` | 중앙 토큰 | 중앙이 쌓고 **엣지가 인출** |
| 엣지 ↔ 엣지 | 통신 점검만 | 수집 토큰 | 엣지 워커 |
| 중앙 → vCenter/장비 | 직접 | 장비 자격증명 | 중앙 폴러(위임 안 된 것만) |

**왜 pull 인가**: 엣지는 NAT·폐쇄망 뒤에 있습니다. 중앙이 접속하려면 방화벽을 열어야 하고,
엣지 수만큼 인바운드 규칙이 필요합니다. 그래서 **설정은 엣지가 당겨 가고**, 즉시성이
필요한 작업은 **잡 큐**로 만들었습니다(엣지가 인출 → 실행 → 결과 회신).

**잡 큐의 2단계 확인응답(claim → ack)**: 인출 즉시 큐에서 지우면 엣지가 인출 직후 재시작했을
때 요청이 영영 사라집니다(사용자는 버튼을 눌렀는데 아무 일도 안 일어난 것으로 보입니다).
그래서 인출은 `claim`(기한 있음)이고 완료 회신이 와야 `ack` 합니다. 기한이 지나면 재수확합니다.
⚠ 예외는 **RMA(원격 명령)** 로, 재시도하면 서비스 재시작이 두 번 실행되므로 **재인출하지
않고 오류로 종결**합니다.

**push 의 3대 규약**(하나라도 빠지면 데이터가 조용히 사라집니다)

1. **gzip + 청크** — 요청당 700KB 단위.
2. **중앙에 `BIG_JSON` 등록** — `express.json` 기본 1MB 는 **압축 해제 후 길이** 기준이라
   gzip 만으로는 413 이 해결되지 않습니다. 413 은 재시도 대상이 아니라 **그 법인 데이터의
   조용한 전량 소실**입니다.
3. **0건이어도 상태를 보낸다** — 보낼 것이 없다고 조기 반환하면 중앙은 '보고가 없다' 와
   '보고할 것이 없다' 를 구분할 수 없어 화면이 "기다리면 됩니다" 라는 거짓을 말합니다.

### 4-3. 시계열 (SQLite 20종)

| DB | 무엇 | 크기 특징 |
|---|---|---|
| `host-temp.db` · `idrac-power.db` | ESXi 호스트 온도 · iDRAC 전력 | **가장 큽니다**(수십 GB) |
| `storage-history.db` | 스토리지 용량 — 원시 90일 + **일 롤업 5년** | 2단 보존 |
| `bm-usage.db` | 베어메탈 사용률 — 지표를 **열로** 둠 | 행 단위로 두면 9배 |
| `link-check.db` | 통신 점검 — 표본 + 상세(실패·변화만) + 일 롤업 | 3단 |
| `part-faults.db` | 부품 장애 — **전이만** 적재 | 전량이면 연 10억 행 |
| `vm-track.db` | VM 수량·DS 사용량 — **변경분만** | |
| `ipam.db` | IP 대장 — **외부 프로그램이 직접 읽습니다** | ⚠ WAL 전환 금지 |
| 그 외 | `capacity` `curuser` `dirusage` `guest-disk` `horizon-sessions` `pdu` `ping-monitor` `rma-history` `rma-tests` `san-health` `sanswitch-perf` `vcenter-logs` | |

**공통 규약**

- `WAL + synchronous=NORMAL + busy_timeout=3000` (단건 insert 5ms → 0.01ms 실측).
  **`ipam.db` 만 예외** — 외부 리더 호환 때문에 저널 기본값 유지.
- 파일 권한 **0600**, 열자마자 `chmodSync`.
- **prune 스로틀**: 매 샘플 DELETE 스캔 금지 — N틱마다 1회이고 `(++tick % N) === 0` 형태여야
  합니다(`% N === 1` 은 **기동 첫 틱에 즉시 참**이라 보존기간을 줄이고 재시작하면 차액을
  한 번에 지웁니다).
- **`ts` 단독 인덱스** — `DELETE WHERE ts<?` 는 복합 인덱스로는 탈 수 없습니다.
- ⚠ **aggregate 를 한 쿼리에 둘 이상 쓰지 마세요.** 518만 행 실측: `MIN(ts)` 단독 0.01ms,
  `MIN(ts), MAX(ts)` **377ms**(인덱스 전체 스캔). '최신 1건씩' 은 `GROUP BY + MAX(ts)`(702ms)
  대신 **최신값 전용 테이블**(0.53ms)로 만듭니다.

### 4-4. 주기 실행(폴러·워커) 80개

전부 같은 네 가지 규약을 따릅니다. **새 폴러를 만들면 이 넷을 반드시 갖추세요.**

1. **재진입 가드** — 이전 주기가 간격을 넘기면 이번 틱을 건너뜁니다. 같은 작업의
   **수동 실행 API 도 같은 가드를 공유**합니다(연타가 장비 부하를 곱하지 않게).
2. **동시성 상한** — 28개 vCenter·수백 장비를 한꺼번에 치면 CPU 가 순간 100% 가 됩니다.
3. **장비당 시한이 세션을 실제로 끊는다** — `Promise.race` 로 결과만 포기하면 SSH 세션이
   남은 명령을 끝까지 돌려(최대 ~8.5분) 동시성 상한이 실효를 잃습니다.
4. **주기는 중앙 배포값** — 모듈 로드 시 `const INTERVAL = env` 로 굳히면 중앙에서 바꿔도
   **엣지를 재시작해야** 먹습니다. `startAdaptiveTimer` 로 매 틱 재조회·재무장합니다.

**인증 실패(401/403)는 주기 수집을 멈춥니다**(`util/authGuard.js`). 틀린 비밀번호를 5분마다
반복하면 **계정이 잠깁니다.** 멈추는 것은 자격증명 거부뿐이고(타임아웃으로 멈추면 일시 장애가
수집을 영구 정지시킵니다), 자격증명이 바뀌면 자동 재개하며 **수동 실행은 막지 않습니다.**

### 4-5. 요청 추적과 로그 분석 (v2.583)

**요청 ID — '불러오는 중…' 을 누가 지연시키는가**

```
브라우저 api.js ── X-Request-Id: <ID> ──▶ index.js 요청 계측 미들웨어
  (perfClient.js 가 ID 생성)                 · 형식 검사(perf/requestId.js sanitizeRid) — 안 맞으면 서버가 새로 만든다
                                              · 응답 헤더 X-Request-Id 로 되돌려 준다
                                              · perf/monitor.js 진행 중 목록·최근 완료 기록·느린 요청·hang 기록에 ID
                                              · 라이브 로그 줄 끝에 `#<ID>`
화면(Loading·GlobalProgress → components/TaskWho.jsx)
  └ 오래 기다리는 요청만 GET /api/perf/req-status?ids= (5초에 1번)
       → monitor.requestStatus: processing(서버 처리 중) / done(이미 응답) / unknown(서버에 기록 없음)
```

- ID 는 **식별용이지 권한 근거가 아닙니다** — 상태 조회는 그 요청을 보낸 계정만(관리자는 전부) 봅니다.
- `unknown` 은 '서버에 도달하지 않음 · 서버 재시작 · 최근 완료 기록에서 밀려남' 을 구분할 수 없어 **단정하지 않습니다.**
- 같은 ID 를 설정 › 로그 › 서버 성능 측정의 '요청 ID 찾기' 와 진단·로그의 라이브 로그에서 찾을 수 있습니다.

**로그 분석 — `loganalysis/`**

```
logbuffer.js ── addLogTap ──▶ loganalysis/live.js  시간 버킷 누적(최대 7일) → log-analysis-stats.json(10분·종료 시)
링버퍼 1,000줄 / journalctl -u <PORTAL_SYSTEMD_UNIT> / 붙여넣기 / 엣지 로그 보관분(central/edgeLogStore)
        └──────────────▶ parse.js → engine.js(rules.js 규칙 · template.js 문장 틀) → 보고서
                                  └─▶ GET·POST /api/admin/log-analysis* (adminOnly + 전체 범위)
```

- 원천 5가지를 **같은 엔진**으로 분석합니다(누적 · 최근 로그 · 서비스 저널 · 붙여넣기 · 엣지 로그).
- 저널은 셸을 거치지 않고 고정 인자로 읽으며, 서비스 계정이 `systemd-journal` 그룹이 아니면 읽지 못한다는 사실을 화면이 말합니다.
- 붙여넣기 경로(`/api/admin/log-analysis/paste`)는 `BIG_JSON` 에 등록돼 있습니다(8MB 한도).

---

## 5. 인증·인가 (네 층)

```
① 세션 토큰   authMiddleware → resolveTokenUser (tokenVersion·최신 역할 반영)
② OTP 등록    requireEnrolled — 강제 등록 미완료 세션 차단
③ 역할·권한   requireRole / requirePerm  (auth/permissions.js 매트릭스)
④ 데이터 범위 scopedVcenterIds — 사용자의 vCenter 집합과 교집합
```

- **`null` 은 '제한 없음'** 입니다. 빈 집합으로 읽으면 전체 범위 계정이 아무것도 못 봅니다.
- **범위 밖 단건은 403 이 아니라 404**(존재 은닉). 조회는 되지만 **쓰기 범위** 밖이면 403.
- **기계 인증은 별도 층**입니다 — 수집 토큰 / 중앙 토큰(엣지별 개별 토큰은 해시만 보관) /
  공개 API 키. 세션과 섞지 않습니다.

비밀은 `security/secretVault.js` 가 봉인하고(`SECRET_FILES` 25종 — v2.583 기준, 목록이 진실의 원천), 파일은 **원자적 쓰기 +
손상 시 `.corrupt.<ts>` 보존** 입니다. 로드 catch 가 조용히 빈 값을 돌려주면 **다음 저장이
온전했던 원본을 덮어씁니다.**

되돌리면 안 되는 보안 규칙 전체는 `server/CLAUDE.md` 에 있습니다.

---

## 6. 웹 (`web/src`)

| | |
|---|---|
| 스택 | React 18 + Vite · 해시 라우팅 · `styles.css` 변수 |
| 규모 | 376 파일 · 76,675줄 |
| 셸 | **기본 셸(App) + 관제 콘솔(`console/`)**. V4·V5·V6(`version_4~6/`)는 v2.760 에 지웠습니다(사용자 요청). 셸을 더 만들지 않습니다 — 과거 두 벌이 58~87% 동일해 같은 버그를 두 곳에 고쳐야 했습니다 |
| 데이터 | `usePolling` (기본 15초, 304 지원). 무거운 API 는 **폴링 금지**(버튼 실행) |
| 표 | 전부 공용 `STable`(헤더 클릭 정렬) |

**프론트 회귀 방지 4대 규칙**

1. **훅은 조기 return 위에** — 뒤에 추가하면 렌더 간 훅 개수가 달라져 React #310 으로
   화면 전체가 크래시합니다(실제 사고).
2. **403 은 오류로 표시하지 않습니다** — 정책대로 동작한 접근 제어입니다. 공용 `ErrorBox` 가
   `AccessDenied` 로 자동 전환합니다.
3. **판정·문구는 순수 모듈에** — 웹 테스트가 node 환경(DOM 없음)이라 컴포넌트 렌더 테스트가
   불가합니다. 그래서 `*Text.js` 순수 모듈 + vitest 로 고정합니다.
4. **긴 설명은 배너·각주에 한 번만** — 행마다 반복하면 같은 문단이 화면을 덮습니다.

---

## 7. 문서가 자기 자신을 지키는 방법

이 저장소는 문서 네 개를 **소스에서 생성**합니다. 개수는 릴리스마다 바뀌므로 여기 적지 않습니다 — 각 생성 문서의 머리말이 최신 값입니다.

| 문서 | 생성기 | 항목 |
|---|---|---|
| [ENV.md](ENV.md) | `scripts/env-doc.mjs` | `server/src` 가 읽는 환경변수 |
| [CONFIG-FILES.md](CONFIG-FILES.md) | `scripts/config-doc.mjs` | 설정·데이터 파일 |
| [API.md](API.md) | `scripts/api-doc.mjs` | 엔드포인트 |
| `web/public/THIRD-PARTY-NOTICES.txt` | `scripts/third-party-notices.mjs` | 번들·패키지에 실리는 오픈소스 고지(v2.576) |

⚠ **왜 생성인가**: 손으로 적은 목록은 조용히 낡습니다. 실제로 겪은 사고가 있습니다 —
정규식이 못 잡는 형태가 생겨 **환경변수 28개와 가장 큰 DB 2개가 문서에서 사라졌는데,
생성은 성공했으므로 CI 도 통과**했습니다. 그래서 지금 생성기들은 **못 읽은 것이 있으면
문서를 쓰지 않고 종료코드 1** 로 실패하고, 스캐너가 인식해야 할 형태는 회귀 테스트가
고정합니다(`server/test/docsGen2452.test.js` · `apiDoc2563.test.js`).

CI 는 `--check` 로 문서가 최신인지 검사합니다(경고만 — 릴리스를 막지는 않습니다). **라우트·환경변수·설정 파일·의존성을
바꾸면 생성기를 다시 돌리세요.**

---

## 8. 더 읽을 것

| 문서 | 언제 |
|---|---|
| `CLAUDE.md`(루트) | **"왜 이렇게 만들었나"** · 되돌리면 안 되는 규칙 · 실제 사고 기록 |
| `server/CLAUDE.md` | 보안 불변조건 전부(TLS·RBAC·토큰·scope·OTP·WS) |
| [NETWORK-COMMS-FIREWALL.md](NETWORK-COMMS-FIREWALL.md) | 통신 경로 82종 · 방화벽 오픈 |
| [EDGE-SETUP.md](EDGE-SETUP.md) | 엣지 구성 실무 |
| [SVCMON-ARCHITECTURE.md](SVCMON-ARCHITECTURE.md) | 1만 대 규모 점검의 용량 산정 |
| [ARCH-HEAVY-JOB-ISOLATION.md](ARCH-HEAVY-JOB-ISOLATION.md) | 무거운 작업 격리 |

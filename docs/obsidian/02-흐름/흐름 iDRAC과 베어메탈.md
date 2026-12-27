---
tags: [the-dvc, 흐름, idrac]
확인한 버전: 3.140.0
근거:
  - server/src/idrac/poller.js
  - server/src/idrac/redfish.js
  - server/src/idrac/scanPoller.js
  - server/src/idrac/scan.js
  - server/src/idrac/scanRanges.js
  - server/src/idrac/eventSub.js
  - server/src/idrac/sensorStore.js
  - server/src/idrac/physicalBoard.js
  - server/src/insights/fleetInventory.js
  - server/src/bmusage/poller.js
  - server/src/bmusage/settings.js
  - server/src/bmusage/targets.js
  - server/src/bmusage/usage.js
  - server/src/bmusage/monthStore.js
  - server/src/bmusage/slots.js
  - server/src/bmusage/collectors/osSsh.js
  - server/src/bmusage/collectors/idracEnterprise.js
  - server/src/partfault/poller.js
  - server/src/partfault/scan.js
  - server/src/partfault/transition.js
  - server/src/partfault/classify.js
  - server/src/partfault/hooks.js
  - server/src/util/authGuard.js
  - server/src/config.js
---
# 흐름 iDRAC과 베어메탈

물리 서버의 전력 · 온도 · 부품 정보를 iDRAC(서버에 박혀 있는 관리 칩)에서 읽고, 그 결과를 전력 · 온도 화면, 부품 장애, 베어메탈(가상화하지 않은 물리 서버) 사용률에 나눠 쓰는 흐름입니다.
같은 iDRAC 계정을 여러 수집기가 함께 쓰므로, **계정 잠금을 막는 장치**가 이 흐름의 중심입니다.

```mermaid
flowchart LR
  SCAN["대역 스캔 (6시간)"] --> REG["등록부 idrac.json"]
  REG --> POLL["iDRAC 폴러 (1분)"]
  BMC["iDRAC · iLO · OME"] --> POLL
  BMC -. "이벤트" .-> EVT["장애 바로 받기"]
  EVT --> POLL
  POLL --> PWR["전력 DB"]
  POLL --> SEN["센서 24시간 (메모리)"]
  POLL --> INV["인벤토리 (30분)"]
  INV --> PF["부품 장애 판정"]
  INV --> FLEET["가상화 · 베어메탈 분류"]
  FLEET --> BMU["베어메탈 사용률 (5분)"]
  BMU --> MON["기간별 DB 파일 (월 · 연)"]
```

## 1. 서버를 찾아 등록합니다

- 등록부는 설정 폴더의 `idrac.json` 입니다. 직접 등록하거나, 법인별로 적어 둔 IP 대역을 스캔해 자동으로 등록합니다.
- 스캔은 등록한 대역 항목(법인 아래에 서비스별로 여럿 둘 수 있습니다) 하나씩 **차례대로** 돕니다. 한 대역 안에서 이미 32개를 동시에 두드리므로, 대역끼리도 나란히 돌리면 소켓이 폭증하기 때문입니다.
- 스캔 결과가 잠깐 0건이어도 기존 등록을 지우지 않습니다. 일시적인 끊김으로 대량 삭제가 나는 것을 막습니다.
- 중앙에서 닿지 않는 사설망은 그 법인의 엣지가 스캔하고 현지에 등록합니다. 자세한 통신은 [[흐름 중앙과 엣지 통신]] 에 있습니다.

## 2. 1분마다 읽습니다

폴러(주기 수집기)는 `server/src/idrac/poller.js` 의 `pollOnce` 입니다. 서버 하나를 읽는 순서는 이렇습니다.

1. **전력** — Redfish(서버 관리 표준 API)의 `Chassis/<id>/Power` 를 읽습니다.
2. **온도 · 팬 · CPU 사용률** — `fetchSensors` 가 읽어 메모리의 24시간 고리에 넣습니다. 전력 읽기가 실패해도 온도는 따로 읽습니다. 예전에는 전력 실패가 온도까지 비웠습니다.
3. **인벤토리(부품 목록)** — 잘 바뀌지 않으므로 30분이 지난 서버만 다시 읽습니다.
4. **센서 전체 목록** — 전압 · 전류까지 담긴 컬렉션입니다. 요청 수가 많아 역시 30분 간격입니다.

OME(OpenManage Enterprise, Dell 통합 관리 서버)는 등록 하나에 장비 여럿이 딸려 오므로 장비마다 표본을 만듭니다.

표본 시각은 주기 시작 시각이 아니라 **그 서버를 실제로 읽은 시각**입니다. 주기 시작 시각으로 찍었을 때, 주기가 길어진 현장에서 표본 전부가 ‘오래됨’ 으로 보여 전산실 온도가 통째로 빈 일이 있었습니다.

전력은 한 주기가 끝난 뒤 한 번에 저장합니다. 섀시 일부의 전력 조회가 실패한 **부분 합은 저장하지 않습니다**. 그대로 두면 오류 없이 틀린 값이 그려지기 때문입니다.

### 로그인 방법은 세 단계입니다

`redfish.js` 의 `rawGet` 은 Basic → Digest → 세션 토큰 순서로 시도하고, 통한 방법을 20분 동안 기억합니다.
웹 화면 로그인은 되는데 Basic 만 막아 둔 iDRAC 이 있어서입니다. 세션 만들기가 5xx · 시간 초과로 실패한 것은 ‘비밀번호 거부’ 로 보지 않습니다.

## 3. 장애 바로 받기(기본 꺼짐)

켜면 iDRAC 이 장애 이벤트를 포탈로 보냅니다. 포탈은 이벤트 글자를 믿지 않고, ‘지금 다시 보라’ 는 신호로만 씁니다. 이벤트를 보낸 서버만 바로 다시 읽어 판정합니다.
이벤트 읽기는 정규 주기와 서로 기다리지 않고, 같은 서버가 겹칠 때만 피합니다. 전용 자리 1개를 따로 두어, 정규 수집이 바빠도 이벤트가 밀리지 않습니다.

## 4. 부품 장애로 이어집니다

인벤토리가 하나라도 갱신되면 부품 장애 점검을 깨웁니다(15초 동안 모아 한 번). 점검은 **장비에 새로 접속하지 않고** 이미 읽어 둔 것만 봅니다.
중앙은 직접 수집한 장비와 엣지 보고를 합쳐 한 번에 판정하고, 상태가 **바뀐 것만** DB 에 남깁니다. 전부 남기면 행이 감당할 수 없게 늘어납니다.

가장 조심하는 것은 ‘닫는 판정’ 입니다.

- 이번 수집이 실패했으면 아무 장애도 닫지 않습니다.
- 상태를 못 읽은 부품(`unknown`)은 열지도 닫지도 않습니다.
- 목록에서 사라진 부품은 ‘고쳐짐’ 이 아니라 ‘안 보임’ 으로 둡니다.

## 5. 베어메탈 사용률

대상은 서버 분석의 ‘Baremetal’ 과 같은 집합입니다(`fleetInventory.js` 의 `classifyFleet`). iDRAC 서버가 실제 ESXi 호스트와 짝이 맞으면 가상화, 아니면 베어메탈로 봅니다. 사람이 붙인 태그가 이 자동 판정보다 먼저입니다.

읽는 길은 둘입니다.

| 길 | 읽는 것 | 조건 |
|---|---|---|
| iDRAC 텔레메트리 | CPU · 메모리 · IO 집계. 전수 모드(기본 켜짐)면 네트워크 · HBA 통계도 | iDRAC 주소와 계정, 텔레메트리 라이선스 |
| 서버 OS 에 SSH | CPU · 메모리 · 디스크 · 네트워크 · HBA 전부 | 그 서버의 OS 계정 |

- 수집은 **기본 꺼짐**이고 법인 단위로 켭니다.
- Linux 는 명령 한 번으로 `/proc` · `/sys` 를 모두 받아 나눕니다. 항목마다 따로 물으면 왕복이 서버 수의 몇 배가 됩니다.
- 누적 카운터는 앞 표본과 비교해 비율로 바꿉니다. 첫 표본과 카운터 되돌아감은 0 이 아니라 ‘값 없음’ 입니다.
- 텔레메트리 라이선스가 없는(Enterprise) 서버는 센서 조회와 iDRAC SSH 로 대신 읽을 수 있습니다. 장비 부담이 커서 관리자가 동의한 뒤에만 돕니다. 전력 · 온도를 ‘CPU 사용률 대신’ 으로 쓰지는 않습니다.
- 엣지가 맡은 서버는 중앙이 찌르지 않습니다. 두 곳에서 접속하면 iDRAC 세션이 두 배가 됩니다.

저장은 보존 기간이 같은 것끼리 파일을 나눕니다. 기간이 지난 파일은 통째로 지웁니다. 큰 표에서 줄을 지우는 작업을 피하기 위한 구조입니다.

## 상수 · 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| iDRAC 폴 주기 | 60초 (`IDRAC_POLL_INTERVAL_MS`) | `server/src/config.js` |
| 동시 조회 | 16대 (`IDRAC_POLL_CONCURRENCY`) + 이벤트 전용 1 | `config.js` · `idrac/poller.js` |
| 요청 하나의 시한 | 15초 (`IDRAC_TIMEOUT_MS`) | `config.js` |
| 인벤토리 · 센서 컬렉션 | 30분 | `idrac/poller.js` |
| 센서 고리 | 1,440표본 · 서버당 센서 64개 | `idrac/sensorStore.js` |
| 전력 보존 | 90일 (`IDRAC_RETENTION_DAYS`) | `config.js` |
| 대역 스캔 | 6시간, 대역 안 동시 32 | `config.js` · `idrac/scan.js` |
| 이벤트 묶기 | 30초 · 묶음 동시 3 · 본문 64KB | `idrac/eventSub.js` |
| 부품 장애 주기 | 10분 (`PARTFAULT_POLL_MS`) | `partfault/poller.js` |
| 베어메탈 사용률 주기 | 5분 (설정 1분~6시간) | `bmusage/settings.js` |
| 베어메탈 동시 수집 | 32대 (`BMUSAGE_CONCURRENCY`) | `bmusage/poller.js` |
| 장비 시한 / OS 예산 / iDRAC 대체 예산 | 60초 / 50초 / 45초 | `bmusage/poller.js` · `bmusage/collectors/` |
| 5분 원시 · 1시간 · 1일 보존 | 30일 · 365일 · 5년 | `bmusage/settings.js` |
| 장치별 5분 · 1시간 보존 | 14일 · 90일 | `bmusage/settings.js` |

## 실패하면

- **비밀번호가 틀림(401 · 403)** — 그 서버의 주기 수집을 멈추고 `idrac-auth-stops.json` 에 적습니다. 비밀번호나 주소를 고치면 다시 시작합니다. 사람이 누르는 ‘지금 수집’ 은 막지 않습니다.
- **시간 초과 · 끊김** — 멈추지 않습니다. 잠깐의 장애가 수집을 영구히 세우면 안 되기 때문입니다.
- **주기가 간격을 넘김** — 다음 틱을 건너뜁니다. 베어메탈 쪽은 주기 × 3(최소 15분)을 넘기면 끝나지 않는 주기로 보고 가드를 풀어 새로 시작합니다.
- **폴 대상에서 빠진 서버** — ‘비밀번호 미저장’ · ‘비활성’ 같은 이유를 `notPolled` 에 남깁니다.
- **DB 를 못 씀** — 화면은 살아 있고 이력만 비게 됩니다.

## 되돌리면 안 되는 것

- **인증 실패 정지를 없애지 말 것.** 예전에는 비밀번호가 틀린 서버 한 대가 1분에 실패 로그인 6번을 만들었습니다. iDRAC 계정이 잠기면 같은 계정을 쓰는 다른 수집까지 멈춥니다.
- **세션 예산은 장비 시한보다 작아야 합니다.** 같거나 크면 바깥 시한이 먼저 끊어 그때까지 모은 값이 통째로 버려집니다. 지금은 코드가 5초 여유를 강제합니다.
- **빈 상태 값을 정상으로 세지 말 것.** 전원 장치 상태를 하나도 못 읽었는데 ‘정상’ 이 되는 롤업이 실제로 있었고, 그래서 부품 단위로 다시 판정합니다.
- **베어메탈 동시 수를 다시 4로 낮추지 말 것.** 1,000대 법인에서 한 주기가 20분을 넘겨, 5분 주기가 지켜지지 않았습니다(코드 주석의 계산값).
- **읽는 사이 지워진 등록은 이어서 로그인하지 않습니다.** 다른 법인으로 옮긴 서버에 옛 계정으로 접속하지 않게 하는 확인입니다.

## 관련

- 화면: {{기능:physical-servers}} · {{기능:serveranalysis}} · {{기능:fleet}} · {{기능:bm-usage}} · {{기능:bm-folders}} · {{기능:part-faults}} · {{기능:disk-bad}}
- 모듈: {{모듈:idrac}} · {{모듈:bmusage}} · {{모듈:partfault}} · {{모듈:bmfolders}} · {{모듈:bmcheck}}
- 규칙 · 시안: {{규칙:idrac-server}} · {{시안:physical-server}} · {{시안:linux-bm-perf}} · {{시안:bm-feature-proposals}}
- 다른 흐름: [[흐름 GPU와 전력과 온도]] · [[흐름 서버 집중 모니터링]] · [[흐름 시계열 저장과 정리]] · [[흐름 알람과 메일과 정기 보고]]

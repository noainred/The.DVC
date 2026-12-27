---
tags: [the-dvc, 흐름, san]
확인한 버전: 3.140.0
근거:
  - server/src/sanswitch/types.js
  - server/src/sanswitch/registry.js
  - server/src/sanswitch/poller.js
  - server/src/sanswitch/collectors/fosSsh.js
  - server/src/sanswitch/collectors/fosRest.js
  - server/src/sanswitch/rates.js
  - server/src/sanswitch/store.js
  - server/src/sanswitch/push.js
  - server/src/sanswitch/perfPoller.js
  - server/src/sanswitch/perfSettings.js
  - server/src/sanswitch/perfDb.js
  - server/src/sanswitch/perfRollup.js
  - server/src/sanswitch/perfPush.js
  - server/src/sanswitch/zoning.js
  - server/src/sanswitch/attribution.js
  - server/src/sanswitch/healthCheck.js
  - server/src/sanswitch/errBaseline.js
  - server/src/sanswitch/storagePerfCheck.js
  - server/src/sanswitch/storagePerfNotify.js
  - server/src/sanswitch/flowCmd.js
  - server/src/sanswitch/flowJobs.js
  - server/src/sanswitch/testRuns.js
  - server/src/sanswitch/CLAUDE.md
---
# 흐름 SAN 스위치

서버와 스토리지를 잇는 SAN(스토리지 전용 네트워크) 스위치에서 포트 상태 · 오류 · 조닝(누가 누구와 통신할 수 있는지 정한 규칙) · 사용량을 읽습니다.
구성을 읽는 수집과 사용량을 재는 수집이 **따로** 돌고, 그 결과로 월간 점검 · 스토리지 성능 · 호스트별 트래픽을 만듭니다.

```mermaid
flowchart TD
  SW["Brocade 스위치 (Fabric OS)"]
  SW -->|"5분 - 구성 읽기"| P1["수집 폴러"]
  SW -->|"5분 - 8초 받아쓰기"| P2["사용량 폴러"]
  P1 --> SNAP["최신 스냅샷 파일"]
  P2 --> PDB["사용량 DB (원본 90일)"]
  PDB --> R["15분 · 1시간 집계"]
  SNAP --> ZONE["조닝 그림"]
  SNAP --> HC["월간 점검"]
  R --> PERF["SAN 스토리지 성능"]
  SNAP --> ATT["호스트별 트래픽 나누기"]
  R --> ATT
```

## 1. 대상과 등록

- 대상은 Brocade 계열입니다. 모델별 코드가 없습니다. 모델이 달라도 같은 Fabric OS(스위치 운영체제)를 쓰고, 모델 이름과 포트 수는 장비가 알려 준 값을 그대로 쓰기 때문입니다.
- 등록은 중앙에서 하고 맡을 엣지를 정합니다. 엣지는 5분마다 자기 몫을 받아 갑니다. 주소가 바뀌면 저장된 비밀번호를 이어 쓰지 않습니다.
- 읽는 길은 두 가지입니다. **SSH 명령**은 모든 버전에서 되고, **REST** 는 Fabric OS 8.2.1 이상에서만 됩니다. REST 는 동시 접속 수가 적어 끝나면 반드시 로그아웃합니다.

## 2. 구성 수집

`poller.js` 가 5분마다 4대씩 나란히 읽습니다. SSH 는 접속 하나로 여러 명령을 차례로 실행합니다.

1. 접속하면 먼저 그 스위치에 **어떤 명령이 있는지** 묻습니다(6시간 기억). 예전에는 명령 위치를 추측했는데, 실제 장비에는 그 명령이 아예 없었습니다.
2. `switchshow`(포트 상태)를 맨 앞에서 읽습니다. 이것이 없으면 나머지가 뜻이 없습니다.
3. 느린 점검용 명령은 맨 뒤에 둡니다. 시간이 모자라면 뒤에서부터 빠지고, 빠진 항목과 이유를 기록합니다.

처리량은 스위치가 주는 **누적 카운터 두 번의 차이**로 계산합니다. 첫 수집은 0 이 아니라 ‘값 없음’ 입니다. 카운터가 줄었으면(재부팅 · 초기화) 이것도 ‘값 없음’ 입니다.

스냅샷은 `sanswitch-latest.json` 한 파일에 둡니다. 데모 162대에서 13.7MB 였고, 한 번에 쓰면 포탈 전체가 멈칫했습니다. 그래서 장비 단위로 나눠 비동기로 씁니다.

## 3. 사용량 수집

`perfPoller.js` 는 `portperfshow` 를 8초 동안 받아써서 마지막 표를 저장합니다. 접속을 수 초 붙잡는 성격이라 구성 수집과 섞지 않습니다.
**이 수집은 설정에서 켜야 돕니다.**

- DB 에는 스위치가 준 단위(바이트/초) 그대로 둡니다. 미리 환산하면 나중에 단위를 되짚을 수 없습니다.
- 15분 · 1시간 집계는 평균이 아니라 **개수와 합**을 남깁니다. 그래야 여러 칸을 합쳐도 원본 평균과 같습니다.
- 엣지가 읽은 표본은 마지막으로 올린 곳 다음부터만 중앙으로 보냅니다. 위치를 파일에 적어 두어 재시작해도 이어집니다.

## 4. 그 값으로 만드는 것

| 기능 | 하는 일 | 지키는 것 |
|---|---|---|
| 조닝 그림 | `cfgshow` 를 읽어 호스트와 스토리지 관계를 그림으로 | 이름 규칙에 기대지 않고 연결 모양으로 양쪽을 가립니다 |
| 월간 점검 | 전원 · 팬 · 광량 · 오류 · 로그 점검표 | ‘확인하지 못함’ 을 ‘정상’ 에 넣지 않고 따로 셉니다 |
| 스토리지 성능 | 어레이 · 디렉터별 처리량과 점검 판정 | 임계값은 벤더 문서 값만, 못 찾은 것은 판정하지 않습니다 |
| 호스트별 트래픽 | 포트 바이트를 스토리지별로 나누기 | ‘확정 · 실측 비율 · 추정 · 나눌 수 없음’ 을 구분해 보입니다 |
| 플로우 모니터 | 호스트-스토리지 쌍의 흐름을 스위치에 만들어 측정 | 포탈이 만든 `dvc_` 이름만 지웁니다 |

포트 오류는 켜진 뒤로 쌓인 값입니다. ‘이번 달에 새로 생긴 오류’ 를 보려고 기준선을 **포탈 안에** 저장합니다. 스위치의 카운터를 지우는 명령은 쓰지 않습니다. 다른 팀이 잡아 둔 기준까지 지우기 때문입니다.

성능 알림은 상태가 **바뀐 순간만** 법인 단위로 보냅니다.

## 5. 연결 시험과 플로우는 엣지가 대신합니다

엣지가 맡은 스위치의 연결 시험과 플로우 작업은 중앙 대기열에 넣어 두면, 엣지가 설정을 받을 때 함께 가져가 현지에서 실행하고 결과를 돌려줍니다.
플로우는 스위치 설정을 바꾸는 일이라, 엣지는 중앙이 보낸 명령 글자를 쓰지 않습니다. 동작과 값만 받아 다시 검사하고 직접 만듭니다.

## 상수 · 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| 구성 수집 | 5분 (`SANSW_POLL_MS`, 하한 1분) · 동시 4 | `sanswitch/poller.js` |
| 중앙으로 올리기 · 설정 받기 | 5분 · 5분 | `sanswitch/push.js` · `agent/sanSwitchConfigPull.js` |
| 장비 시한 · 세션 예산 · 여유 | 120초 · 100초 · 15초 | `sanswitch/collectors/fosSsh.js` |
| 명령 하나 | 45초 (`SANSW_CLI_TIMEOUT_MS`) | `fosSsh.js` |
| 사용량 수집 | 5분 (1분~6시간) · 받아쓰기 8초(3~60초) · 동시 2 | `sanswitch/perfSettings.js` · `perfPoller.js` |
| 원본 · 1시간 집계 · 15분 집계 보관 | 90일 · 730일 · 31일 | `perfSettings.js` · `perfDb.js` |
| 광량 주의 · 이상 | -9 dBm · -12 dBm | `sanswitch/healthCheck.js` |
| 장비 하나를 올릴 때 상한 | 900KB, 넘으면 문제 포트만 | `sanswitch/push.js` |
| 플로우 카운터 읽기 | 15분(하한 5분) | `sanswitch/flowJobs.js` |
| 연결 시험 대기 | 가져갈 때까지 10분 · 결과 5분 | `sanswitch/testRuns.js` |

## 실패하면

- **인증 실패** — 주기 수집을 멈추고, 값을 고치면 다시 시작합니다. 플로우 작업도 같은 정지 기록을 봅니다.
- **시간 예산 초과** — 읽은 것까지 저장하고, 못 읽은 항목에는 ‘이번 주기에는 실행하지 않았습니다’ 를 적습니다.
- **사용량이 비어 있음** — 화면이 이유를 가려서 말합니다(꺼짐 · 첫 수집 · 엣지 미보고 등). 한 문구로 뭉치지 않습니다.
- **한쪽 팹(경로)만 읽힘** — 합계를 그리지 않습니다. 반쪽 합은 사용량이 줄어든 것처럼 보입니다.
- **플로우 결과를 모름** — ‘실패’ 가 아니라 ‘모름’ 으로 둡니다.

## 되돌리면 안 되는 것

- **세션 예산을 장비 시한 이상으로 올리지 말 것.** 바깥 시한이 먼저 끊으면 이미 받은 `switchshow` 까지 버려지고 직전 정상 값도 덮입니다.
- **서버 쪽 포트와 스토리지 쪽 포트를 함께 더하지 말 것.** 같은 데이터가 양쪽 포트를 지나므로 두 배가 됩니다. 합계는 스토리지 포트만 셉니다.
- **연결 시험 응답에 장비 정보(비밀번호)를 싣지 말 것.** 엣지에 내려가는 작업에만 들어갑니다. 결과는 그 작업을 맡은 엣지만 돌려줄 수 있습니다.
- **스냅샷 파일을 한 덩어리로 만들어 쓰지 말 것.** 글자로 합치고 바꾸는 순간이 파일 크기만큼 포탈을 멈춥니다.
- **`SANSW_PUSH_PORTS=problem` 을 없애지 말 것.** 회선이 좁은 법인이 ‘문제 포트만’ 올리는 예전 방식으로 돌아가는 유일한 길입니다.

플로우 명령의 문법과 한도, PowerStore · Unity 포트 이름 해석은 코드 주석이 ‘실장비로 확인하지 못했다’ 고 적고 있습니다.

## 관련

- 화면: {{기능:san-switch}} · {{기능:san-storage}} · {{기능:san-flow}} · {{기능:hba}} · {{기능:storage-paths}}
- 모듈: {{모듈:sanswitch}} · {{모듈:storage}}
- 규칙 · 시안: {{규칙:sanswitch}} · {{시안:san-storage-perf}} · {{시안:san-cvp-traffic}} · {{시안:bm-san-compare}}
- 문서: {{문서:OPS-SAN-STORAGE.md}}
- 다른 흐름: [[흐름 스토리지 수집]] · [[흐름 Arista CVP]] · [[흐름 중앙과 엣지 통신]] · [[흐름 시계열 저장과 정리]]

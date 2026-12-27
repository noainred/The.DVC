---
tags: [the-dvc, 흐름, vcenter]
확인한 버전: 3.140.0
근거:
  - server/src/store.js
  - server/src/config.js
  - server/src/vcenter/restClient.js
  - server/src/vcenter/soapClient.js
  - server/src/vcenter/soapParse.js
  - server/src/vcenter/updateSession.js
  - server/src/vcenter/registry.js
  - server/src/util/soapParsePool.js
  - server/src/util/pool.js
  - server/src/util/authGuard.js
  - server/src/svctree/follow.js
  - docs/rules/vcenter.md
---
# 흐름 vCenter 수집

포탈은 30초마다 등록된 vCenter 를 돌며 VM · 호스트 · 스토리지 · 네트워크 · 알람을 읽습니다. 읽은 것은 메모리에 한 장의 스냅샷으로 만들고, 화면은 모두 이 스냅샷을 봅니다.

## 그림

```mermaid
sequenceDiagram
  participant T as 타이머 30초
  participant S as store.js
  participant V as vCenter
  participant M as 메모리 스냅샷
  participant D as 디스크
  T->>S: 주기 시작
  S->>S: 앞 주기가 아직이면 건너뜀
  S->>S: 이번에 읽을 곳 고르기
  par 동시에 최대 8곳
    S->>V: 로그인
    S->>V: 목록을 1,000개씩 받기
    V-->>S: VM · 호스트 · 스토리지
    S->>V: 남은 시간에 부가 정보
    S->>V: 로그아웃
  end
  S->>S: 못 읽은 곳은 마지막 정상 값
  S->>M: 새 스냅샷으로 바꿈
  S->>D: IP 원장이 바뀌었으면 저장
```

## 단계별로

**1. 시작 전 확인.** 앞 주기가 아직 끝나지 않았으면 이번 차례를 건너뜁니다. 겹쳐 돌면 느린 곳이 있을 때 일이 계속 쌓입니다. 긴급중단이 걸려 있으면 vCenter 로 나가지 않습니다. 등록부 파일을 못 읽었으면 마지막으로 읽은 목록으로 계속 돕니다. 그것도 없으면(기동 때부터 못 읽음) 이번 주기를 쉽니다. 못 읽은 것을 '등록된 곳이 없음' 으로 보면 화면이 통째로 빕니다.

**2. 이번에 읽을 곳 고르기.** 다음은 뺍니다.

- 끈 곳 · 점검 중인 곳
- 엣지에 맡긴 곳(위임 수집). 엣지가 올린 것을 씁니다
- 비밀번호가 거부되어 멈춘 곳
- vCenter 마다 따로 정한 주기가 아직 안 된 곳

**3. 읽기.** vCenter 의 SOAP API(vim25)를 먼저 씁니다. 로그인한 뒤 아홉 가지 개체를 한꺼번에 받습니다. 호스트 · VM · 데이터스토어 · 클러스터 · 네트워크 · 분산 포트그룹 · 폴더 · 자원 풀 · 데이터센터입니다. 응답은 XML 이고 크면 별도 워커 스레드가 풉니다.

**4. 부가 정보.** 기본 목록을 다 받고 시간이 남으면 더 읽습니다. VM 구성 · 호스트 구성 · CPU 경합 · 저장 경로 · 태그 · 알람 작업 등입니다. 저마다 쓸 수 있는 시간이 정해져 있고, 시간이 모자라면 이번에는 건너뛰었다고 표시합니다. 이것 때문에 기본 목록이 늦어지지 않습니다.

**5. 다른 길 (REST).** SOAP 를 쓸 수 없는 vCenter 만 REST 로 읽습니다. REST 는 CPU · 메모리 사용률과 알람을 주지 않으므로 그 칸은 '모름' 입니다. 로그인이 거부된 경우에는 REST 로 가지 않습니다. 틀린 비밀번호를 한 번 더 보내는 셈이기 때문입니다.

**6. 합치기.** 이번에 읽은 것, 엣지가 올린 것, 못 읽은 곳의 마지막 정상 값을 한 장으로 합칩니다. iDRAC 전력을 덧붙이고, 알람 음소거를 적용한 뒤 새 스냅샷으로 바꿉니다.

**7. 뒤처리.** IP 원장(`ipam.db`)을 맞춥니다. 입력이 같으면 쓰지 않고, 그래도 10분에 한 번은 전부 확인합니다. 서비스 인벤토리가 폴더 이름의 변화를 따라가게 합니다.

## 포탈이 스스로 만드는 알람

vCenter 가 주는 알람과 별도로 다음을 계산합니다.

| 상황 | 심각도 |
|---|---|
| 호스트 연결 끊김 | critical |
| 호스트 점검 모드 | info |
| 호스트 CPU 90% 초과 · 메모리 92% 초과 | warning |
| 데이터스토어 접근 불가 | warning |
| 데이터스토어 90% 초과 · 95% 초과 | warning · critical |

## 상수와 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| 수집 주기 | 30초, 최소 5초 | `server/src/config.js` |
| 동시에 읽는 곳 | 8 | `server/src/store.js` |
| 요청 하나의 시한 | 30초 (1초 ~ 10분에서 고름) | `server/src/vcenter/soapParse.js` |
| vCenter 하나의 전체 시한 | 90초와 요청 시한의 세 배 가운데 긴 쪽 | `server/src/store.js` |
| 한 번에 받는 개체 | 1,000개 | `server/src/config.js` |
| 마지막 정상 값을 쓰는 기간 | 6시간 | `server/src/store.js` |
| 엣지 자료가 오래된 것으로 바뀌는 때 | 5분 | `server/src/store.js` |
| 부가 정보에 남겨 두는 시간 | 끝에 15초, 최소 3초 | `server/src/vcenter/soapClient.js` |
| VM 구성 다시 읽기 | 30분, 한 주기에 1,000대 | `server/src/config.js` |
| 호스트 구성 | 6시간, 한 주기에 40대 | `server/src/config.js` |
| CPU 경합 | 15분 | `server/src/config.js` |
| 태그 | 6시간 | `server/src/config.js` |
| XML 을 워커로 보내는 크기 | 262,144자 | `server/src/util/soapParsePool.js` |

부가 정보를 한 번에 다 읽지 않고 주기마다 조금씩 돌려 읽는 까닭은, 먼 법인에서 수천 대를 한꺼번에 물으면 시한을 넘기기 때문입니다.

## 바뀐 것만 받는 길 (실험)

`VC_WAIT_UPDATES=true` 이면 vCenter 와 세션을 이어 두고 바뀐 것만 받습니다. 기본은 꺼져 있습니다. 코드 주석에 **실제 장비로 확인하지 못했다**고 적혀 있습니다. 켜도 6시간마다 처음부터 다시 받고, 실패하면 전체 조회로 돌아갑니다.

## 실패하면 어떻게 되나

| 상황 | 결과 |
|---|---|
| 응답이 없음 · 시한 초과 | 연결을 실제로 끊습니다. 마지막 정상 값을 '오래됨' 으로 보여 줍니다 |
| 비밀번호 거부 | 그 vCenter 의 주기 수집을 멈추고 화면에 까닭을 보입니다. 비밀번호를 고치면 저절로 다시 시작합니다 |
| 6시간 넘게 못 읽음 | 마지막 정상 값도 내립니다 |
| 부가 정보만 실패 | 기본 목록은 그대로 두고 그 칸만 '모름' 입니다 |
| 수집 작업자가 죽음 | vCenter 장애로 적지 않습니다. 5분까지는 직전 값을 두고 곧 다시 합니다 |

vCenter 의 상태는 다섯 가지입니다. 연결됨 · 닿지 않음 · 첫 수집 전 · 점검 중 · 꺼 둠.

## 되돌리면 안 되는 것 (과거 사고)

- **실패했다고 자료를 버리지 않습니다** (v2.279). 예전에는 한 번 실패하면 그 vCenter 의 VM 수백 대가 사라졌습니다. IP 대장이 통째로 다시 쓰이고, 알람이 '해소' 되었다가 다시 울렸습니다.
- **vCenter 마다 전체 시한을 둡니다** (v2.287). 요청 하나의 시한만 있으면 왕복이 쌓여 몇 분이 되고, 느린 한 곳이 나머지 27곳의 새 자료까지 막았습니다.
- **시한이 지나면 정말 끊습니다** (v2.590). 결과만 포기하면 버린 수집이 뒤에서 계속 돌아 vCenter 에 세션이 쌓입니다.
- **틀린 비밀번호로 다시 로그인하지 않습니다** (v2.590). 30초마다 되풀이하면 회사 계정이 잠깁니다.
- **첫 수집 전에는 '첫 수집 중' 이라고 말합니다** (v2.675). 예전에는 '0개 법인 정상' 이라는 틀린 말이 나왔습니다.

## 관련

- [[흐름 수집 워커와 프로세스 분리]] · [[흐름 화면이 그려지기까지]] · [[흐름 중앙과 엣지 통신]] · [[흐름 서비스 인벤토리]]
- [[흐름 IP 관리와 스캔]] · [[흐름 iDRAC과 베어메탈]] · [[흐름 시계열 저장과 정리]]
- 코드: {{모듈:vcenter}} · {{모듈:contention}} · {{모듈:vmcfg}} · {{소스:server/src/store.js}} · {{소스:server/src/vcenter/soapClient.js}}
- 규칙: {{규칙:vcenter}} · {{규칙:perf-db}}
- 화면: {{기능:vcversion}} · {{기능:contention}} · {{기능:vm-hygiene}} · {{기능:host-hygiene}}

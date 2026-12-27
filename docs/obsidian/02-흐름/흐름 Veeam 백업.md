---
tags: [the-dvc, 흐름, 백업]
확인한 버전: 3.140.0
근거:
  - server/src/veeam/client.js
  - server/src/veeam/poller.js
  - server/src/veeam/push.js
  - server/src/veeam/registry.js
  - server/src/veeam/backupStatus.js
  - server/src/veeam/snapCollector.js
  - server/src/veeam/snapDb.js
  - server/src/veeam/historyDb.js
  - server/src/veeam/licenseWatch.js
  - server/src/veeam/staleAlert.js
  - server/src/veeam/em/poller.js
  - server/src/veeam/run/CLAUDE.md
  - server/src/veeam/run/exec.js
  - server/src/veeam/run/dispatch.js
  - server/src/veeam/run/plan.js
  - server/src/veeam/run/edgeOps.js
  - server/src/veeam/run/runs.js
  - server/src/veeam/run/settings.js
  - server/src/agent/veeamRunWorker.js
  - server/src/routes/api/backupRun.js
  - docs/VEEAM-BACKUP-RUN.md
  - server/src/veeam/parse.js
---
# 흐름 Veeam 백업

Veeam(빔 — 상용 백업 소프트웨어)이 이미 하고 있는 백업을 **읽어서 VM 마다 보여 주고**, 필요하면 포탈에서 고른 VM 을 백업하라고 **Veeam 에 요청하는** 흐름입니다. 저장과 보존은 모두 Veeam 이 합니다.

```mermaid
flowchart TD
  subgraph 읽기
    B["B&R 서버<br/>REST 9419"] --> P["veeam/poller<br/>10분마다"]
    E["Enterprise Manager"] --> EP["em/poller<br/>15분마다"]
    V["vCenter 이벤트"] --> SC["snapCollector<br/>Veeam 계정만"]
  end
  P --> M["matchToVcenter<br/>VM 대조"]
  EP --> M
  SC --> UI
  M --> UI["Backup Summary · Detail<br/>VM 배지"]
  subgraph 실행
    U["사람이 VM 선택<br/>OTP"] --> PL["plan<br/>보낼 수 있나"]
    PL --> X["exec<br/>요청 보내기"]
    X --> R["runs<br/>20초마다 추적"]
  end
  M --> PL
  X --> B
```

## 읽는 길 세 개

**1. B&R 서버.** Veeam Backup & Replication 의 REST API 에서 작업 · 백업 개체 · 복원 지점 · 진행 중 세션을 읽습니다. 기본 10분마다, 동시에 4대까지 봅니다. 이 클라이언트(`veeam/client.js`)는 **읽기만** 합니다. 백업을 시작하는 요청을 여기에 넣지 않는 것이 규칙입니다.

**2. Enterprise Manager(EM).** 여러 B&R 을 묶는 관리 서버입니다. 중앙이 기본 15분마다 직접 읽습니다. 저장소 용량을 하루 단위로 쌓아 소진 시점을 예측하는 재료로 씁니다.

**3. vCenter 이벤트.** Veeam 은 백업할 때 VM 스냅샷을 만들므로, vCenter 이벤트에 흔적이 남습니다. Veeam 연결이 없는 법인도 이 흔적으로 '최근 백업을 시도했는가' 를 알 수 있습니다. 처음에는 일반 로그 수집에 기댔는데, 현장에서 로그 수집이 13일 뒤처지자 백업 시도도 멈춘 것처럼 보였습니다. 그래서 Veeam 계정의 이벤트만 따로 읽는 가벼운 수집기를 두었습니다({{버전:2.765.0}}).

법인 엣지가 담당하는 서버는 엣지가 읽어 중앙에 올립니다. 올릴 서버가 0대여도 상태는 올립니다. 아무 소식이 없으면 '꺼진 것' 과 '할 일이 없는 것' 을 구분할 수 없기 때문입니다.

## VM 과 맞추기

Veeam 이 말하는 VM 과 포탈의 VM 을 짝짓는 판정은 `veeam/parse.js` 의 `matchToVcenter` 하나입니다. VM 고유 번호(moref)를 vCenter 이름과 함께 보고, 이름으로 맞추는 것은 같은 vCenter 안에서만 합니다. 이름만으로 맞추면 다른 법인의 같은 이름 VM 이 '보호됨' 으로 보입니다.

## 포탈에서 백업 실행

관리자가 VM 을 고르고 OTP 로 본인을 확인하면 보냅니다. 방식은 둘입니다.

- **빠른 백업(Quick Backup)** — 그 VM 이 들어 있는 기존 작업의 설정으로 그 VM 만 증분 백업합니다. 전체 복원 지점이 있어야 합니다.
- **포탈 전용 작업** — vCenter 마다 기본 접두사 `PORTAL-`(설정에서 바꿀 수 있습니다)로 시작하는 작업을 만들고 VM 을 넣어 시작합니다. 작업 설명에 포탈 표지가 있는 것만 포탈이 고칩니다. 사람이 만든 작업은 건드리지 않습니다.

보내기 전에 VM 마다 상태를 판정합니다(`run/plan.js`): 보호됨 · 다른 서버 · 복원 지점 없음 · 미보호 · 확인 불가 · 연결 서버 없음 · 에이전트 백업 포함. **확인 불가면 어느 방식으로도 보내지 않습니다.**

보낸 뒤에는 세션 번호로 20초마다 상태를 묻습니다. 24시간이 지나도 끝을 모르면 '확인 불가' 로 닫습니다.

담당 엣지가 있는 서버에는 엣지가 5초마다 작업을 가져가 현지에서 보냅니다. 작업에는 비밀번호가 없습니다. 엣지는 중앙이 이미 배정해 둔 자기 등록부 사본으로 로그인합니다.

포탈로 백업한 VM 은 관리 창에서 복원 지점 보기 · 새 VM 으로 복원 · 작업에서 빼기 · 백업 삭제를 할 수 있습니다. **복원은 새 VM 으로만** 합니다. 원래 VM 을 덮어쓰는 코드는 없습니다.

## 상수 · 상한 · 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| B&R 수집 주기 | 기본 10분 · 최소 2분 | `veeam/poller.js` `pollMs` |
| 서버당 시한 · 동시 수 | 240초 · 4 | `veeam/poller.js` |
| EM 수집 주기 · 동시 수 | 기본 15분 · 2 | `veeam/em/poller.js` |
| 등록 서버 수 · 기본 포트 | 200 · 9419 | `veeam/registry.js` |
| 백업 개체 · 복원 지점 상한 | 3만 건 · 5만 건 | `veeam/client.js` |
| 스냅샷 이벤트 보관 | 31일 | `veeam/snapDb.js` `RETENTION_MS` |
| 라이선스 · 용량 이력 보관 | 400일 | `veeam/historyDb.js` `KEEP_DAYS` |
| 라이선스 알림 단계 | 90일 · 30일 · 7일 전 · 만료 | `veeam/licenseWatch.js` |
| 백업 안 된 VM 메일 | 기본 꺼짐 · 08:30 · 3일 기준 | `veeam/staleAlert.js` |
| 한 번에 백업하는 VM | 200대 | `routes/api/backupRun.js` `MAX_BACKUP_VMS` |
| 세션 추적 · 결과 시한 | 20초 · 24시간 | `veeam/run/runs.js` |
| 엣지 인출 시한 | 120초 | `veeam/run/edgeOps.js` `PICKUP_MS` |
| 포탈 작업 보존 | 복원 지점 7개(기본) | `veeam/run/settings.js` |

## 실패하면 어떻게 되나

| 상황 | 처리 |
|---|---|
| 로그인 거부 | 그 서버의 주기 수집을 멈춥니다. 백업 실행도 같은 기록을 보고 멈춥니다(같은 계정이라 반복하면 잠깁니다) |
| 수집이 시한을 넘김 | 부분 결과를 성공으로 치지 않습니다. 직전의 완전한 결과를 유지합니다 |
| 백업 요청이 전송 오류 · 시한 · 5xx | **결과 모름**. Veeam 이 이미 시작했을 수 있으므로 다시 보내지 않습니다 |
| Veeam 이 요청 형식을 모른다고 답함(400 · 404 · 405 · 415 · 422) | 다음 후보 형식으로 시도합니다 |
| Veeam 이 분명히 거절(401 · 403 · 409 · 429) | 실패로 적습니다. 시작되지 않은 것이 확실합니다 |
| 같은 서버에 진행 중인 요청이 있음 | 새 요청은 409 입니다 |
| 포탈이 재시작 | 보내던 VM 은 확인 불가로 닫고, 세션을 받은 VM 은 추적을 잇습니다 |

## 확인된 것과 추정인 것

이 연동은 문서만으로 만든 부분이 있어, 코드와 문서가 확인 여부를 따로 적어 둡니다({{문서:VEEAM-BACKUP-RUN.md}}).

- **현장 확인**: 포탈 전용 작업 만들기 · 작업 시작 · 세션 상태 읽기.
- **추정**: 빠른 백업의 경로와 본문(후보 3개를 차례로 시도) · 복원 지점 목록과 새 VM 복원 · 백업 삭제 API.
- **확인 못 함**: 필요한 Veeam 계정의 최소 역할.

## 되돌리면 안 되는 것

- **미보호로 단정하지 않습니다.** 그 vCenter 를 맡는 B&R 결과가 전부 있고 신선할 때만 '없다' 고 말합니다.
- **재시작 복구는 실행 기록을 처음 읽을 때만** 합니다. 뒤늦은 타이머에서 하면 그사이 시작한 실행을 닫아 이중 실행을 막던 잠금이 풀립니다.
- **포탈 작업 이름 형식을 바꾸지 않습니다.** 이름에 vCenter id 의 해시가 들어 있고, 형식을 바꾸면 이미 만든 작업을 못 찾습니다.
- **2xx 를 받은 뒤의 오류는 실패가 아닙니다.** 본문 읽기가 끊겨도 요청은 이미 받아들여졌습니다.
- **목록이 잘렸으면 삭제하지 않습니다.** 다 못 읽은 목록으로 '지울 것이 없다' 고 말하지 않습니다.

첫 도입은 {{버전:2.751.0}}, 백업 실행은 {{버전:2.818.0}} 입니다.

## 관련

- 기능: {{기능:backup-summary}} · {{기능:backup-detail}} · {{기능:backup-em}} · {{기능:backup-run}} · {{기능:unprotected-vms}}
- 모듈: {{모듈:veeam}} · {{모듈:veeam/run}} · {{모듈:veeam/em}}
- [[흐름 Bareos 백업]] · [[흐름 VM 복제]] · [[흐름 vCenter 수집]] · [[흐름 중앙과 엣지 통신]] · [[흐름 알람과 메일과 정기 보고]]

---
tags: [the-dvc, 흐름, 백업]
확인한 버전: 3.140.0
근거:
  - server/src/bareos/CLAUDE.md
  - server/src/bareos/console.js
  - server/src/bareos/ops.js
  - server/src/bareos/poller.js
  - server/src/bareos/groupRunner.js
  - server/src/bareos/groupSchedule.js
  - server/src/bareos/groupHold.js
  - server/src/bareos/groupRetention.js
  - server/src/bareos/groups.js
  - server/src/bareos/edgeOps.js
  - server/src/bareos/restore.js
  - server/src/bareos/rehearsal.js
  - server/src/bareos/drRunner.js
  - server/src/bareos/health.js
  - server/src/bareos/notify.js
  - server/src/bareos/digest.js
  - server/src/bareos/settings.js
  - server/src/bareos/inflight.js
  - server/src/bareos/install/job.js
  - server/src/agent/bareosOpWorker.js
  - docs/BAREOS-VMWARE-ROCKY9-INSTALL.md
---
# 흐름 Bareos 백업

Bareos(바레오스 — 공개 백업 소프트웨어)로 VM 을 통째로 백업하고 되살리는 흐름입니다. 포탈은 **명령만 보내고 결과를 읽습니다**. 백업 데이터는 법인 밖으로 나가지 않습니다.

```mermaid
flowchart LR
  subgraph 중앙
    G["백업 그룹 예약<br/>groupRunner"] --> Q["대행 큐<br/>edgeOps"]
    L["원장<br/>bareos-jobs.json"]
  end
  subgraph 법인
    W["엣지 워커<br/>bareosOpWorker"] --> D["Director<br/>9101 콘솔"]
    D --> F["FD<br/>VMware 플러그인"]
    F --> S["SD<br/>볼륨 파일"]
    VC["vCenter · ESXi"] --> F
  end
  Q -->|"5초마다 인출"| W
  W -->|"결과만 회신"| L
  L --> M["실패 메일 · 일일 요약"]
```

## 등장하는 것

| 이름 | 하는 일 |
|---|---|
| Director(디렉터) | 잡(백업 작업)을 관리하고 지시합니다. 카탈로그(백업 이력 DB)를 가집니다 |
| FD(파일 데몬) | vCenter 와 ESXi 에서 디스크를 읽습니다. VMware 플러그인이 여기 붙습니다 |
| SD(스토리지 데몬) | 읽은 데이터를 볼륨 파일로 저장합니다 |
| 포탈 원장 | 어느 VM 을 어느 Director 의 어느 잡으로 백업하는지 적은 표입니다 |

서비스 하나는 vCenter 하나와 Bareos 하나를 가집니다. A 서비스의 Bareos 는 A 서비스의 vCenter 만 백업합니다.

## 단계별로 보면

**1. 연결.** 포탈은 Director 콘솔 포트(9101)에 TLS-PSK(미리 나눈 비밀번호로 여는 암호 통신)로 붙고 JSON 모드로 말합니다. Director 마다 '중앙이 직접' 또는 '법인 엣지가 대신' 을 고릅니다. 엣지가 대신하면 중앙은 그 Director 에 세션을 열지 않습니다.

**2. 설치.** 두 길이 있습니다. 이미 있는 Bareos 를 등록해 '자동 설정' 으로 포탈용 리소스를 넣거나, 법인 엣지 노드에 '완전 설치' 를 돌립니다. 완전 설치의 0~3단계는 엣지 노드 **안에서** 돌기 때문에 화면을 닫거나 중앙이 재시작해도 계속됩니다. 4~7단계(Director 리소스 · FD 플러그인 · 엣지 경유 접속 확인 · 매핑)는 중앙이 이어서 합니다.

**3. 등록.** VM 을 고르면 Director 에 VM 마다 잡을 하나씩 만듭니다. 잡에는 vCenter 비밀번호가 들어가지 않습니다. FD 서버 안의 설정 파일(INI) 경로만 가리킵니다.

**4. 예약 실행.** VM 을 묶은 '백업 그룹' 에 요일과 시각을 정하면 포탈이 30초마다 원장을 훑어 때가 된 그룹을 실행합니다. 회차는 **보내기 전에** 파일에 적습니다. 보낸 뒤 포탈이 죽어도 같은 회차를 두 번 보내지 않기 위해서입니다.

**5. 결과 읽기.** 폴러가 60초마다 진행 중인 잡의 상태만 묻습니다. 할 일이 없으면 접속하지 않습니다. 10번에 한 번은 Director 의 잡 목록 전체와 대조해, 사라진 잡이나 다시 켜진 잡을 찾습니다.

**6. 보관 정리.** 보관 개수를 정한 그룹은 실행이 끝나면 VM 마다 최근 N개의 성공한 백업을 남기고 더 오래된 이력을 카탈로그에서 지웁니다. 볼륨의 실제 데이터는 그 볼륨이 재활용될 때 비워집니다.

**7. 알림.** 1분마다 원장을 보고 오류 · 경고로 끝난 백업과 오류로 끝난 복원을 메일로 보냅니다. 첫 오류 줄과 그 해석을 함께 싣습니다. 하루 한 번 요약 메일도 나갑니다.

## 왜 포탈이 예약을 하나

Bareos 에는 이미 만든 잡의 스케줄을 콘솔 명령으로 바꾸는 길이 없습니다. 그룹의 이름 · 스케줄 · 스토리지를 나중에 고칠 수 있게 하려고, 그룹 잡은 스케줄 없이 만들고 시각이 되면 포탈이 실행 명령을 보냅니다. 대가도 있습니다. 포탈이 꺼져 있던 회차는 놓칩니다. 다시 켜지면 6시간 안의 마지막 회차 하나만 따라잡습니다.

시각의 기준은 둘 중에서 고릅니다. `server` 는 포탈 서버의 현지 시각, `portal` 은 포탈 기준 시간대(기본 한국)입니다. 서버가 UTC 로 돌면 `server` 의 02:00 은 한국 11:00 입니다. 그래서 화면이 두 시각을 함께 보여 줍니다.

## 복원

복원 방법은 셋입니다: 원래 VM 덮어쓰기 · 새 VM 으로 · VMDK 파일로만.

- **덮어쓰기**는 VM 이름을 다시 입력해야 하고, VM 이 꺼져 있고 스냅샷이 0개여야 합니다. 전원이나 스냅샷 수를 **못 읽었으면 거부**합니다. 못 읽은 값을 0 으로 보면 살아 있는 VM 을 덮을 수 있습니다.
- **새 VM** 은 언제나 꺼진 채로 만듭니다. 원래 VM 과 고정 IP 가 부딪히지 않게 하려는 것입니다.
- 복원은 백업 번호(jobid) 목록으로만 합니다. '가장 최근 것' 을 고르는 Bareos 명령은 여러 VM 이 같은 FileSet 을 쓰기 때문에 다른 VM 의 백업을 섞습니다.
- 다른 vCenter 로 복원하는 것은 Bareos 플러그인이 지원하지 않습니다.

여러 대를 한 번에 되살리는 **묶음 복원**(한 번에 50대까지), 백업이 정말 켜지는지 새 VM 으로 확인하는 **복원 검증**(기본 꺼짐), vCenter 를 다시 설치한 뒤 단계별로 되살리는 **재해 복구 순서**가 있습니다. 재해 복구는 한 단계에 실패나 '결과 모름' 이 있으면 멈추고 사람을 기다립니다. 기반이 실패했는데 DB 를 올리지 않기 위해서입니다.

## 상수 · 상한 · 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| 결과 폴링 주기 | 기본 60초 · 30초~1시간 | `bareos/settings.js` |
| 전체 대조 | 10번째 폴링마다 | `bareos/poller.js` `RECONCILE_EVERY` |
| 동시에 보는 Director | 8 | `bareos/poller.js` `DIRECTOR_CONCURRENCY` |
| 그룹 예약 틱 | 30초 | `bareos/groupRunner.js` `TICK_MS` |
| 놓친 회차 따라잡기 | 6시간 | `bareos/groupSchedule.js` `CATCHUP_MS` |
| 그룹 수 · 그룹 안 VM | 500 · 200 | `bareos/groups.js` |
| 세션 하나에 보내는 잡 | 50 | `bareos/ops.js` `RUN_JOBS_MAX` |
| 보관 개수 | 1~365 · 한 번에 지우는 이력 최대 200 | `bareos/groupRetention.js` |
| 엣지 인출 주기 · 동시 실행 | 5초 · 3 | `agent/bareosOpWorker.js` |
| 엣지가 가져가야 하는 시한 | 120초 | `bareos/edgeOps.js` `PICKUP_MS` |
| 사전 점검 | 매일 20:00 · 디스크 여유 15% 경고 · 5% 불가 | `bareos/health.js` |
| 일일 요약 | 매일 08:30 · 실패하면 30분 뒤, 하루 3번까지 | `bareos/digest.js` |
| 복원 검증 | 기본 꺼짐 · 토요일 03:17 · 법인마다 3대 | `bareos/rehearsal.js` |

## 실패하면 어떻게 되나

| 상황 | 처리 |
|---|---|
| Director 인증 실패 | 그 Director 의 주기 조회만 멈춥니다. 설정을 고치거나 수동 조회가 성공하면 풀립니다 |
| 엣지가 작업을 안 가져감 | '보내지 않음' 으로 닫습니다 |
| 엣지가 가져간 뒤 회신이 없음 | **결과 모름** 으로 닫고 다시 보내지 않습니다. 실제로 돌았을 수 있기 때문입니다 |
| 그룹 · 원장 파일을 못 읽음 | 회차를 잡지 않고 보류합니다. 보류하다 시한을 넘기면 사유를 'held' 로 남깁니다 |
| 설정 단계 실패 | 그 단계에서 바꾼 파일만 되돌리고 원인과 고치는 방법을 기록합니다 |
| 메일을 보내지 못함 | 커서를 옮기지 않고 다음 틱에 다시 시도합니다 |
| 포탈이 업그레이드하려 함 | 재시작하면 결과를 잃는 작업이 끝날 때까지 적용을 미룹니다(`inflight.js`) |

## 되돌리면 안 되는 것

- **저장된 vCenter 비밀번호를 FD 로 보내는 길을 만들지 않습니다.** 관리자가 그 자리에서 입력한 값만 전달하고 저장하지 않습니다.
- **자동 설정은 포탈 표지가 있는 파일만 덮어씁니다.** 표지 없는 파일이 하나라도 있으면 아무것도 쓰지 않습니다.
- **보관 정리는 체인을 끊지 않습니다.** 남길 백업이 증분이면 그 앞의 성공한 전체 백업까지 남깁니다. 그 전체 백업을 못 찾으면 아무것도 지우지 않습니다.
- **복원 명령에 `select` 를 넣지 않습니다.** 넣으면 Bareos 22~25 가 백업 번호를 무시하고 'No FileSet found for client' 로 거부합니다(현장 확인 · {{버전:2.827.1}}).
- **Rocky 9 에는 pyVmomi 8.x 만 씁니다.** 9.x 는 Python 3.10 이상을 요구해 플러그인이 시작하지 못합니다(현장 확인).

## 문서와 다른 점

{{문서:BAREOS-VMWARE-ROCKY9-INSTALL.md}} 의 1장과 5장은 'Director 는 한국에 1대' 구성을 설명합니다. 지금 코드는 **vCenter(서비스)마다 그 법인 안의 Director 하나**를 묶는 것이 규칙이고({{버전:2.823.0}} 부터 법인 Director. 이미 vCenter 가 묶인 Director 에 다른 vCenter 를 새로 묶는 저장은 거절합니다), 완전 설치도 법인 엣지 노드 한 대에 Director · FD · SD 를 함께 깝니다. 그 문서의 0.1절이 이 차이를 밝힙니다. 직접 손으로 깔 때만 1장의 배치를 참고하면 됩니다.

첫 도입은 {{버전:2.820.0}}, 엣지 대행은 {{버전:2.824.0}}, 백업 그룹은 {{버전:2.830.0}}, 완전 설치는 {{버전:2.844.0}} 입니다.

## 관련

- 기능: {{기능:bareos-backup}} · {{기능:bareos-summary}} · {{기능:bareos-detail}} · {{기능:backup-summary}}
- 모듈: {{모듈:bareos}} · {{모듈:bareos/install}} · {{모듈:bareos/manage}}
- 시안: {{시안:bareos-backup}} · {{시안:bareos-ui-v2}} · {{시안:bareos-precheck}} · {{시안:bareos-cancel}} · {{시안:bareos-errlog}}
- [[흐름 Veeam 백업]] · [[흐름 VM 복제]] · [[흐름 중앙과 엣지 통신]] · [[흐름 알람과 메일과 정기 보고]]

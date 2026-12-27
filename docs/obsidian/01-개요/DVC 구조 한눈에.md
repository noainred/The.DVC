---
tags: [the-dvc, 개요, 구조]
확인한 버전: 3.140.0
근거:
  - docs/ARCHITECTURE.md
  - docs/NETWORK-COMMS-FIREWALL.md
  - docs/MAINTENANCE-PAGE.md
  - server/src/config.js
  - server/src/index.js
  - server/src/store.js
  - server/src/util/httpsServer.js
  - server/src/cvp/flow/settings.js
  - server/src/cvp/flow/receiver.js
  - server/src/collectWorker/supervisor.js
  - server/src/ossec/service/main.js
  - packaging/offline/vmware-portal.service
  - packaging/offline/local-collector.sh
  - pyportal/app.py
  - pyportal/hub/config.py
  - uagmon/server.js
  - uagmon/lib/store.js
  - server/src/insights/migrateScript.js
---
# DVC 구조 한눈에

포탈은 중앙 한 대와 법인마다 두는 엣지로 되어 있고, 둘은 같은 프로그램입니다. 서비스 허브(pyportal)와 UAG 모니터(uagmon)는 이 저장소에 함께 있지만 따로 도는 프로그램입니다.

## 관계 그림

```mermaid
flowchart TB
  U["브라우저"]
  X["외부 포탈"]
  subgraph 중앙서버["중앙 서버"]
    C["중앙 포탈 · TCP 4000"]
    W["수집 작업자 (선택)"]
    S["보안 서비스 (유닉스 소켓)"]
    DB[("SQLite · JSON 설정")]
  end
  subgraph 법인["법인 현장"]
    E["엣지 포탈 · TCP 4000"]
    V["vCenter · ESXi"]
    H["iDRAC · 스토리지 · 스위치"]
    B["Bareos · Veeam"]
  end
  P["서비스 허브 · TCP 8095"]
  M["UAG 모니터 · TCP 8123"]
  U --> C
  U --> P
  X -->|연동 키| C
  P -.->|서로 바로가기| C
  E -->|push · 설정 받기 · 작업 받기| C
  C -->|엣지 자료 pull| E
  E --> V
  E --> H
  E --> B
  C --- W
  C --- S
  C --- DB
  M -->|관리 API 9443| UAG["Horizon UAG"]
```

## 부분마다 하는 일

**1. 중앙 포탈** — 사용자가 여는 곳입니다. 법인에서 올라온 자료를 합쳐 메모리의 스냅샷(snapshot, 한 시점의 전체 모습)으로 들고, 화면 요청에는 그 스냅샷으로 답합니다. 화면을 연다고 vCenter 를 다시 부르지 않습니다.

**2. 엣지 포탈** — 법인 현장에서 가까운 장비를 읽습니다. `EDGE_MODE=all` · `CENTRAL_URL` · `EDGE_TOKEN` 세 줄이면 수집 · 올려 보내기 · 자동 업그레이드가 모두 켜집니다. 현장이 방화벽 안쪽에 있어 중앙이 먼저 명령을 넣기 어려우므로, 엣지가 주기적으로 물어 가는 방식이 기본입니다. [[흐름 중앙과 엣지 통신]]

**3. 수집 작업자** — vCenter 수집만 따로 떼어 도는 자식 프로세스입니다. 처음에는 꺼져 있습니다. [[흐름 수집 워커와 프로세스 분리]]

**4. 보안 서비스** — OS 보안 점검의 해석 · 판정 · 저장을 맡는 별도 프로세스입니다. 다른 OS 계정으로 돌고, 네트워크 포트가 아니라 유닉스 소켓(같은 서버 안의 통신 파일)으로만 이야기합니다. 무거운 분석이 포탈 화면을 멈추지 않게 하고, 장비 계정을 이 프로세스에 두지 않으려고 나눴습니다. 포탈이 뚫리면 이 서비스의 기록에도 닿을 수 있다는 한계는 코드 머리말에 그대로 적혀 있습니다. [[흐름 OS 보안 점검]]

**5. 웹 화면** — 빌드한 파일(`web/dist`)을 포탈이 직접 내줍니다. 웹 서버를 따로 두지 않습니다. [[흐름 화면이 그려지기까지]]

**6. 서비스 허브 (pyportal)** — 사내 서비스 바로가기 페이지입니다. 파이썬 표준 라이브러리만 씁니다. 포탈과는 주소만 서로 알고(`HUB_PORTAL_URL` · `SERVICE_HUB_URL`), 데이터를 나누지 않습니다. 포탈이 멈춰도 허브는 열립니다. [[흐름 서비스 허브]]

**7. UAG 모니터 (uagmon)** — Horizon 의 외부 접속 게이트웨이를 보는 독립 도구입니다. 서버로도, Windows · macOS 데스크톱 앱으로도 씁니다.

## 포트

들어오는 쪽(이 제품이 여는 포트)입니다.

| 프로그램 | 포트 | 기본 주소 | 바꾸는 곳 |
|---|---|---|---|
| 중앙 · 엣지 포탈 | TCP 4000 | 모든 주소 | `PORT` |
| 포탈 HTTPS (선택) | `TLS_PORT` | 모든 주소 | `TLS_CERT_FILE` · `TLS_KEY_FILE` 이 있을 때 |
| 로컬 수집 프로세스 (선택) | TCP 4100 | 127.0.0.1 | `packaging/offline/local-collector.sh` |
| CVP 트래픽 흐름 수신 (기본 꺼짐) | UDP 6343 · UDP 4739 | 모든 주소 | 화면의 흐름 설정 |
| 서비스 허브 | TCP 8095 | 0.0.0.0 | `HUB_PORT` · `HUB_HOST` |
| UAG 모니터 | TCP 8123 | 127.0.0.1 | `--port` · `--host` |

브라우저 원격 접속(SSH · RDP)도 4000 번 안의 WebSocket 으로 갑니다. 새 포트를 열지 않습니다.

나가는 쪽의 대표 포트는 vCenter · ESXi · iDRAC 443, 서버 SSH 22, Bareos Director 9101, 디렉터리 서버 389 · 636, 메일 25 · 465 · 587 입니다. 전체 표는 {{문서:NETWORK-COMMS-FIREWALL.md}} 에 있습니다. 이 문서의 '들어오는 포트는 4000 하나' 라는 문장은 CVP 트래픽 흐름을 켠 경우를 다루지 않습니다.

## 저장 위치

오프라인 설치를 했을 때의 기본 경로입니다.

| 무엇 | 위치 |
|---|---|
| 프로그램 | `/opt/vmware-portal/app` |
| Node 실행 파일 | `/opt/vmware-portal/runtime/node/bin/node` |
| 설정 · 등록부 (JSON) | `/etc/vmware-portal` (`CONFIG_DIR`) |
| 환경 변수 | `/etc/vmware-portal/portal.env` |
| 데이터베이스 (SQLite) | 기본은 `CONFIG_DIR` 안. 옮길 때는 {{기능:portaldb}} 화면이 만들어 주는 이전 스크립트를 서버에서 root 로 실행하고, 그 스크립트가 `db-location.json` 에 위치를 적습니다 |
| 보안 서비스 자료 | `/var/lib/vmware-portal-sec` |
| 서비스 허브 자료 | `pyportal/data` (`HUB_DATA_DIR`) |
| UAG 모니터 자료 | `uagmon/data` (`--data` · `UAGMON_DATA`) |

systemd(리눅스 서비스 관리자) 단위는 `vmware-portal` 이 본체이고 `vmware-portal-sec` 가 보안 서비스입니다. 본체가 죽으면 2초 뒤 다시 뜹니다.

## 서버 안에서의 순서

요청은 정해진 순서로 문을 지납니다. 순서를 바꾸면 보안 검사가 빠질 수 있습니다.

1. 물음 값 정리 → 보안 머리 → 압축 → 감사 기록 → 요청 수 제한 → 계측 → 큰 본문 읽기
2. `/api/collector` · `/api/central` — 엣지와 중앙이 쓰는 길. 토큰으로 확인합니다
3. `/api/v1` — 외부 포탈이 쓰는 길. 연동 키로 확인합니다. [[흐름 연동 키와 공개 API]]
4. `/api/auth` — 로그인. 그 밖의 `/api` 는 로그인 → OTP 등록 → 권한 → 범위 순으로 확인합니다. [[흐름 로그인과 권한]]
5. 나머지 — 화면 파일

## 실패하면 어떻게 되나

- **엣지가 끊기면** 중앙은 마지막으로 받은 자료를 '오래됨' 으로 보여 줍니다. 위임한 vCenter 는 5분 넘게 새 자료가 없으면 오래됨이 됩니다.
- **HTTPS 설정이 틀리면** 포탈은 켜지지 않습니다. 평문으로 몰래 내려가지 않게 하려는 것입니다.
- **포탈이 다시 시작하는 동안** 이미 열어 둔 화면은 '업데이트 후 재시작 중' 안내로 바뀌었다가 저절로 돌아옵니다. 그 순간 새로 접속한 사람에게는 브라우저 오류가 보입니다. 앞에 리버스 프록시를 두면 안내 페이지로 바꿀 수 있습니다. {{문서:MAINTENANCE-PAGE.md}}
- **서비스 허브는** 따로 돌기 때문에 포탈이 멈춰도 열립니다.

## 되돌리면 안 되는 것

- 중앙과 엣지를 다른 프로그램으로 나누지 않습니다. 같은 코드라서 시험과 업그레이드를 한 번에 합니다.
- 등록부를 못 읽었을 때 빈 목록을 엣지에 내려보내지 않습니다. 엣지가 '장비가 없어졌다' 고 읽어 수집을 멈춥니다. 대신 503 으로 답합니다.
- 없는 화면 파일 요청에 `index.html` 을 돌려주지 않습니다. 브라우저가 그것을 프로그램으로 실행하려다 깨진 적이 있어, 확장자가 있는 없는 파일은 404 입니다.

## 관련

- [[DVC 제품 개요]] · [[DVC 용어]] · [[DVC 운영 환경과 전제]]
- [[흐름 중앙과 엣지 통신]] · [[흐름 자동 업그레이드]] · [[흐름 설정 파일 읽기와 쓰기]]
- 코드: {{모듈:collectWorker}} · {{모듈:ossec}} · {{모듈:cvp/flow}} · {{소스:server/src/index.js}}
- 문서: {{문서:ARCHITECTURE.md}} · {{문서:EDGE-SETUP.md}} · {{문서:SERVICE-HUB.md}} · {{문서:CONFIG-FILES.md}}

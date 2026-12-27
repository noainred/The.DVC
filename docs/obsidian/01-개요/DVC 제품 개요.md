---
tags: [the-dvc, 개요, 제품]
확인한 버전: 3.140.0
근거:
  - README.md
  - server/src/config.js
  - server/src/index.js
  - server/src/store.js
  - server/src/release-notes.json
  - server/src/toolcats/catalog.js
  - web/src/App.jsx
  - web/src/views/specialToolsList.js
  - pyportal/README.md
  - uagmon/README.md
---
# DVC 제품 개요

The.DVC 는 여러 나라에 흩어진 VMware vCenter(가상화 관리 서버)를 한 화면에서 보고 다루는 포탈입니다. 정식 이름은 'VMware Global Monitoring Portal' 이고, 지금은 vCenter 뿐 아니라 물리 서버 · 스토리지 · 네트워크 장비 · 백업 · IP 관리까지 함께 다룹니다.

## 그림

```mermaid
flowchart LR
  subgraph 장비
    A["vCenter · ESXi"]
    B["물리 서버 iDRAC"]
    C["스토리지 · SAN · Arista"]
    D["Bareos · Veeam"]
  end
  E["엣지 포탈 (법인 현장)"]
  F["중앙 포탈"]
  G["브라우저"]
  H["외부 포탈 (연동 키)"]
  A --> E
  B --> E
  C --> E
  D --> E
  E -->|올려 보냄| F
  A -->|직접 수집도 가능| F
  F --> G
  F --> H
```

엣지(edge)는 법인 현장에 두는 수집 서버입니다. 엣지와 중앙은 같은 프로그램이고 켜는 방법만 다릅니다. 자세한 것은 [[DVC 구조 한눈에]] 에 있습니다.

## 무엇으로 되어 있나

| 부분 | 만든 것 | 하는 일 |
|---|---|---|
| 포탈 서버 | Node.js · Express | 장비에서 값을 모으고 화면에 API 로 내줍니다 |
| 포탈 화면 | React · Vite | 브라우저에서 보는 대시보드입니다 |
| 저장소 | Node 내장 SQLite · JSON 파일 | 시간에 따른 값과 설정을 남깁니다 |
| 서비스 허브 | Python 표준 라이브러리 | 사내 서비스 바로가기 페이지입니다. 별도 프로그램입니다. [[흐름 서비스 허브]] |
| UAG 모니터 | Node 내장 모듈 | Horizon UAG(외부 접속 게이트웨이)를 보는 독립 도구입니다. [[흐름 Horizon과 UAG]] |

외부 데이터베이스 서버가 필요 없습니다. 인터넷이 막힌 현장에 압축 파일 하나로 설치하려고 그렇게 했습니다.

## 화면은 어떻게 나뉘나

위쪽 메뉴(`web/src/App.jsx` 의 `TABS`)는 다음과 같습니다.

- 보는 화면: Overview · Summary · Platform · Monitoring · VM호스트 · 가상머신 · 스토리지 · 네트워크 · IP관리 · 알람
- 함께 쓰는 화면: 게시판 · 이슈 · 위키. [[흐름 이슈와 위키]]
- 나머지 기능 모음: 특수 기능
- 관리: 설정 · 업그레이드

특수 기능에는 도구가 139개 있습니다. 처음 상태의 분류는 아홉 가지이고, 한 도구가 여러 분류에 들어갈 수 있습니다. 관리자가 분류를 바꿀 수 있습니다.

| 분류 | 도구 수 | 대표 도구 |
|---|---:|---|
| 서버 | 30 | {{기능:physical-servers}} · {{기능:rack}} · {{기능:focus-mon}} · {{기능:gpu}} |
| 네트워크 | 22 | {{기능:cvp}} · {{기능:san-switch}} · {{기능:ipam}} · {{기능:link-check}} |
| 스토리지 | 21 | {{기능:storage-mon}} · {{기능:storage-growth}} · {{기능:isilon-onefs}} |
| 가상화 | 27 | {{기능:svc-inventory}} · {{기능:vm-clone}} · {{기능:snapshots}} · {{기능:vm-changes}} |
| 용량·최적화 | 14 | {{기능:capacity-forecast}} · {{기능:rightsizing}} · {{기능:orphanvmdk}} |
| 보안·계정 | 12 | {{기능:os-security}} · {{기능:credentials}} · {{기능:license-expiry}} |
| 리포트·점검 | 22 | {{기능:periodic-report}} · {{기능:backup-summary}} · {{기능:portal-check}} |
| 검색 | 6 | {{기능:aisearch}} · {{기능:deepsearch}} · {{기능:serial-lookup}} |
| 운영 작업 | 18 | {{기능:pwrotate}} · {{기능:backup-run}} · {{기능:rma}} · {{기능:shutdown}} |

## 데이터는 어디서 오나

`DATA_SOURCE` 한 줄로 정합니다.

| 값 | 뜻 |
|---|---|
| `mock` | 지어낸 예시 데이터로 돕니다. 기본값입니다. 장비가 없어도 화면을 볼 수 있습니다 |
| `live` | 등록한 vCenter 만 실제로 읽습니다. 통합 엣지 모드의 기본값입니다 |
| `auto` | 실제로 읽습니다. 실패한 vCenter 는 마지막 정상 값(기본 6시간까지)을 먼저 보이고, 그것도 없으면 예시 데이터에 같은 id 가 있을 때 그것으로 채웁니다 |

운영에서는 `live` 를 씁니다. 등록한 장비가 없는 것과 못 읽은 것을 화면이 구분해야 하기 때문입니다.

## 읽기만 하는 것과 바꾸는 것

대부분의 화면은 읽기만 합니다. 다음은 실제 장비를 바꾸므로 역할 · 권한 · 범위 검사를 따로 거칩니다.

- VM 만들기 · 사양 늘리기 · 복제. [[흐름 VM 복제]]
- 백업 실행과 복원. [[흐름 Bareos 백업]] · [[흐름 Veeam 백업]]
- 서버 명령 실행과 비밀번호 일괄 변경. [[흐름 서버 명령 실행]] · [[흐름 비밀번호 일괄 변경]]

{{기능:svc-inventory}} 는 이름과 달리 vCenter 를 바꾸지 않습니다. 폴더 이름을 고쳐도 포탈 안에만 남습니다. [[흐름 서비스 인벤토리]]

## 숫자로 보기

| 항목 | 값 | 근거 |
|---|---|---|
| 지금 버전 | 3.140.0 (2026-12-26) | `package.json` · `server/src/release-notes.json` |
| 릴리스 노트에 남은 첫 버전 | 1.2.0 (2026-06-12) | `server/src/release-notes.json` |
| 릴리스 노트 수 | 1,504개 | `server/src/release-notes.json` |
| 특수 기능 도구 | 139개 | `web/src/views/specialToolsList.js` |
| 기본 포트 | 4000 | `server/src/config.js` |
| 기본 수집 주기 | 30초 | `server/src/config.js` |

최근 바뀐 것은 {{버전:3.140.0}} · {{버전:3.139.0}} · {{버전:3.137.0}} 을 보면 됩니다.

## 문제가 생기면 화면이 어떻게 말하나

- vCenter 하나를 못 읽어도 나머지는 그대로 보입니다. 못 읽은 곳은 마지막 정상 값을 '오래됨' 표시와 함께 최대 6시간 보여 줍니다.
- 값을 모르면 0 이 아니라 '—' 로 보입니다. 0 으로 채우면 '정상' 이나 '비어 있음' 으로 잘못 읽히기 때문입니다.
- 포탈을 막 켠 직후에는 '첫 수집 중' 이라고 보입니다. 예전에는 이때 '0개 법인 정상' 이라는 틀린 말이 나온 적이 있습니다.

## 되돌리면 안 되는 것

- 도구의 주소 이름(`#/tools/<이름>` 의 뒷부분)은 바꾸지 않습니다. 권한 파일이 이 이름으로 접근을 정합니다. 바꾸면 권한이 조용히 풀리거나 막힙니다.
- 화면 틀은 기본 틀과 관제 콘솔 둘입니다. V4 · V5 · V6 라는 다른 틀은 v2.747 에 지웠습니다.
- '못 읽은 값' 을 0 으로 바꾸는 편한 코드를 넣지 않습니다. 같은 실수가 열 번 넘게 되풀이됐습니다.

## 관련

- [[DVC 구조 한눈에]] · [[DVC 운영 환경과 전제]] · [[DVC 용어]] · [[DVC 개발 방법과 릴리스]]
- [[흐름 vCenter 수집]] · [[흐름 화면이 그려지기까지]]
- 사용자용 문서: {{문서:GUIDE-BEGINNER.md}} · {{문서:GUIDE-INTERMEDIATE.md}} · {{문서:GUIDE-ADMIN.md}} · {{문서:INSTALL.md}}

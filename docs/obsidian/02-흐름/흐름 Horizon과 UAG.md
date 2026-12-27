---
tags: [the-dvc, 흐름, horizon]
확인한 버전: 3.140.0
근거:
  - server/src/horizon/horizon.js
  - server/src/horizon/sessionPoller.js
  - server/src/horizon/sessionCollect.js
  - server/src/horizon/sessionSettings.js
  - server/src/horizon/sessionDb.js
  - server/src/horizon/appUsage.js
  - server/src/horizon/appUsageReport.js
  - server/src/horizon/featureProbe.js
  - server/src/curuser/poller.js
  - server/src/curuser/collect.js
  - server/src/curuser/guestinfoSource.js
  - server/src/curuser/agentScript.js
  - server/src/curuser/settings.js
  - server/src/curuser/combine.js
  - uagmon/server.js
  - uagmon/lib/uag.js
  - uagmon/lib/store.js
  - uagmon/lib/auth.js
  - uagmon/README.md
  - horizon-uag-monitor/CLAUDE.md
  - docs/rules/horizon-curuser.md
---
# 흐름 Horizon과 UAG

Horizon 은 회사 데스크톱과 앱을 원격으로 쓰게 하는 제품(VDI)이고, UAG 는 그 앞에 서는 접속 관문입니다.
포탈은 **지금 누가 몇 명 쓰는가**와 라이선스 만료일을 읽습니다. UAG 상태는 포탈 본체가 아니라 따로 배포하는 작은 프로그램 두 개가 봅니다.

```mermaid
flowchart TD
  CS["Horizon 연결 서버"] -->|"5분 - 세션 목록 · 기본 꺼짐"| HP["Horizon 세션 폴러"]
  CS -->|"화면을 열 때 - 10분 기억"| LIC["라이선스 만료일"]
  WIN["Windows 서버"] -->|"스스로 적음 (quser)"| VMX["VM 설정값"]
  VMX --> VC["vCenter"]
  VC -->|"10분 · 기본 꺼짐"| CU["현재 사용자 폴러"]
  HP --> U["현재 사용자 화면 (합집합)"]
  CU --> U
  UAG["UAG 관문"] -->|"30초"| M1["UAG Monitor (uagmon)"]
  UAG -->|"443 포트 · 인증서"| M2["Windows 트레이 앱"]
```

## 1. Horizon 등록과 라이선스

연결 서버(Connection Server)는 한 번만 등록합니다. 라이선스 · 세션 · 앱 사용이 모두 같은 등록과 같은 로그인 코드를 씁니다. 등록 화면도 하나입니다.

연결 시험은 **기능별로 가장 작은 조회를 한 번씩** 해 봅니다. 예전에는 라이선스 경로 하나만 되면 ‘세션 수집도 된다’ 고 말했습니다. 실제 7.13.1 서버에서는 로그인만 되고 라이선스 · 세션 경로가 모두 없음(404)이었습니다. 지금은 확인한 기능만 된다고 말합니다.

## 2. 실시간 사용자

5분마다 로그인 → 세션 목록 → 로그아웃을 합니다. 기본은 꺼짐입니다. 매 주기 연결 서버에 로그인하는 일을 관리자가 알고 켜게 하려는 것입니다.

- 사용자 수는 **세션 수가 아니라 서로 다른 계정 수**입니다. 한 사람이 여러 서버에 들어가 있어도 1명입니다.
- 세션 경로가 없는 서버는 6시간 쉽니다. 5분마다 로그인과 실패를 되풀이하지 않으려는 것입니다.
- 한 서버라도 실패한 주기에는 몇 대가 빠졌는지 함께 적습니다. 실패한 서버의 예전 값을 합계에 넣지 않습니다. 그것은 지금 값이 아니기 때문입니다.
- 계정 이름은 최신 목록과 하루 단위 사용 기록에만 둡니다. 시간별 그래프에는 숫자만 쌓습니다.

앱 사용은 ‘어떤 사용자가 어떤 앱을 썼는가’ 를 하루 한 줄로 쌓습니다. 한 팜(앱 서버 묶음)에 앱이 여럿인데 세션이 어느 앱인지 알려 주지 않으면, 지어내지 않고 **‘팜 단위(앱 미구분)’** 로 셉니다. 누적은 최소값입니다. 5분보다 짧게 쓰고 나간 사람은 보이지 않습니다.

## 3. Windows 현재 사용자 — 계정 없이 읽기

Windows 서버에 로그인한 사람도 셉니다. 사용자가 ‘게스트 OS 계정 없이’ 를 조건으로 정했습니다. 그래서 순서가 뒤집혀 있습니다.

1. Windows 서버의 예약 작업이 `quser`(로그인 목록 명령) 결과를 VMware Tools 로 VM 설정값에 적습니다.
2. 포탈은 vCenter 에서 그 값을 **읽기만** 합니다.

서버가 포탈로 나가는 통신도, 포탈이 서버에 로그인하는 일도 없습니다. 게스트는 원문만 싣고 해석은 포탈이 합니다. 해석 규칙이 바뀔 때마다 서버 수백 대에 다시 배포하지 않기 위해서입니다.

이 값은 서버가 스스로 적은 것이라 위조할 수 있습니다. **모니터링용이고 감사 증거가 아닙니다.** 화면에도 그렇게 적혀 있습니다.

‘현재 사용자’ 화면은 Windows 와 Horizon 의 **합집합**을 보입니다. 한쪽을 못 읽었으면 ‘이 수는 하한입니다’ 라고 말합니다. ‘꺼짐’ 과 ‘실패’ 도 구분합니다. 해야 할 일이 다르기 때문입니다.

## 4. UAG 를 보는 두 프로그램

| 이름 | 무엇을 보나 | 어떻게 쓰나 |
|---|---|---|
| UAG Monitor (`uagmon/`) | UAG 관리 화면(9443)의 상태 · 세션 수 | 서버 웹, Windows · macOS 앱 |
| Horizon UAG Monitor (`horizon-uag-monitor/`) | 443 접속 · 인증서 만료 · 응답 속도 | Windows 트레이 상주 |

둘 다 포탈의 DB 와 이어지지 않습니다. 첫째는 30초마다 읽고 최근 2,880점(약 24시간)을 메모리에만 둡니다. 재시작하면 사라집니다. 둘째는 자기 SQLite 에 기본 1년 보관합니다.

UAG Monitor 는 외부 부품 없이 Node 만으로 돕니다. 밖에서 접속하게 열려면 비밀번호를 먼저 정해야 하고, 없으면 시작을 거절합니다. 로그인 실패 5회면 그 주소를 5분 막습니다.

트레이 앱의 알람은 끌 때까지 깜빡이고, 끈 뒤에는 정상을 거쳐 다시 나빠지거나 더 나빠지거나 다른 대상이 나빠질 때만 다시 울립니다. 오래된 점검 결과로는 울리지 않습니다. 앱을 켠 직후 예전 장애로 울리던 것을 막는 장치입니다.

## 상수 · 주기

| 항목 | 값 | 정의된 곳 |
|---|---|---|
| Horizon 세션 수집 | 5분(1분~6시간) · 동시 3대 · 서버당 30초 | `horizon/sessionSettings.js` |
| 한 번에 읽는 세션 상한 | 500개 × 20쪽 = 10,000 | `horizon/sessionSettings.js` |
| 보관 | 추이 180일 · 앱 사용 400일 | `horizon/sessionSettings.js` |
| 라이선스 기억 시간 | 10분 | `horizon/horizon.js` |
| 경로 없는 서버 쉬기 | 6시간 | `horizon/sessionPoller.js` |
| Windows 사용자 수집 | 10분(5분~12시간) · 대상 400대 | `curuser/settings.js` |
| 값이 오래됨 | 발행 주기의 3배 | `curuser/settings.js` |
| UAG Monitor 폴링 · 잠금 | 30초 · 5회 실패에 5분 | `uagmon/lib/store.js` · `uagmon/lib/auth.js` |

## 실패하면

- **인증 실패** — 그 연결 서버의 주기 수집을 멈춥니다. AD(회사 계정 서버) 계정을 잠그지 않으려는 것입니다. 기록 파일은 스토리지와 따로 둡니다. 섞으면 같은 번호의 엉뚱한 장비가 멈춥니다.
- **세션이 10,000개를 넘음** — ‘잘렸음’ 을 표시합니다. 전부 본 것처럼 말하지 않습니다.
- **수집이 없던 날** — 사용자 수를 0 이 아니라 비워 둡니다.
- **Windows 서버 값이 오래됨** — 그 서버의 사용자를 세지 않고 몇 대가 빠졌는지 밝힙니다.

## 되돌리면 안 되는 것

- **게스트 계정으로 로그인하는 방식으로 되돌리지 말 것.** 사용자가 명시적으로 뺀 방법입니다.
- **계정 이름의 도메인을 잘라 맞추지 말 것.** 다른 사람을 한 사람으로 합칠 수 있습니다. 두 표기로 나오면 2명으로 세고, 화면이 그 전제를 적습니다.
- **VM 설정값을 전체 인벤토리 수집에 얹지 말 것.** 필요한 것은 지정한 폴더의 Windows 서버뿐인데, 모든 VM 의 설정값이 매번 따라옵니다.
- **트레이 앱의 폴더 이동 순서를 바꾸지 말 것.** 새 위치 기록이 성공한 뒤에만 옛 파일을 지웁니다.

Horizon 의 세션 · 앱 필드 이름은 공식 문서로 확인하지 못해 후보를 차례로 시도합니다. 코드 머리말에 그 근거와 한계가 적혀 있습니다. 트레이 앱의 화면은 Windows 에서 직접 본 적이 없다고 그 폴더의 `CLAUDE.md` 가 적고 있습니다.

## 관련

- 화면: {{기능:curuser}} · {{기능:license-expiry}} (등록은 설정 › Horizon 연결 서버)
- 모듈: {{모듈:horizon}} · {{모듈:curuser}}
- 규칙: {{규칙:horizon-curuser}}
- 소스: {{소스:uagmon/server.js}} · {{소스:horizon-uag-monitor/CLAUDE.md}}
- 다른 흐름: [[흐름 vCenter 수집]] · [[흐름 서비스 허브]] · [[흐름 시계열 저장과 정리]]

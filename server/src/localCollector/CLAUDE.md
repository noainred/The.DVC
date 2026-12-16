# 로컬 수집 프로세스(`server/src/localCollector/`) 불변조건

> 2026-12-16 설계 `docs/design/cpu-stability` R3-B(사용자 선택 'B 수집 프로세스 분리'). vCenter 수집을 **같은 서버의 두 번째 프로세스**
> (`vmware-portal-collector` — EDGE_MODE=all · LOCAL_COLLECTOR=1 · 127.0.0.1)로 옮긴다. 새 수집 경로가 아니라 검증된 위임 수집(`collectMode: 'site'`)을 루프백으로 쓴다.
> 회귀 `server/test/localCollector2915.test.js`. 되돌리지 말 것.

- **쓰는 곳은 env 하나**(`LOCAL_COLLECTOR_DIR`, 기본 `<CONFIG_DIR>-collector`) — 요청 본문이 경로를 고르지 못한다. 심볼릭 링크 · 디렉터리 아님 ·
  `portal.env` 에 `LOCAL_COLLECTOR=1` 표지 없음이면 쓰지 않는다(설치 스크립트 `packaging/offline/local-collector.sh` 가 만든 곳만).
  수집 프로세스의 `portal.env` 는 root 소유 0640 — 서비스 계정은 읽기만 한다(중앙이 표지를 읽는다 · 쓰지 못한다).
- **넘기기 권한 = 설정 소유자 등급**(`requireSettingsOwner` — 소유자 ∧ 전체 범위). 이 동작은 vCenter 자격증명과 봉인 키를 다른 프로세스 디렉터리에 쓰고
  전 법인 수집 방식을 바꾼다. 조회는 관리자 · 전체 범위. 감사에 남기되 비밀은 싣지 않는다.
- **자격증명은 중앙의 봉인 규칙으로 봉인해 쓴다**(`sealSecretsDeep`) — 중앙이 암호화 정책이면 수집 프로세스 파일도 암호문이다. 풀 수 있게
  `secrets-key` · `secrets-policy.json` · `secrets-policy.trusted.json` 을 같은 내용(0600)으로 맞춘다(같은 서버 · 같은 계정 — 신뢰 경계가 늘지 않는다.
  키는 API · 응답 · 로그로 나가지 않는다). `SECRETS_KEY` env 설치는 설치 스크립트가 같은 줄을 수집 프로세스 portal.env 에 넣는다.
  ⚠ 평문으로 '편하게' 쓰도록 바꾸지 말 것 — 사용자가 켠 암호화 정책을 다른 디렉터리에서 조용히 우회하게 된다.
- **순서**: 넘기기는 '수집 프로세스 파일 먼저 → 중앙 site', 되돌리기는 '중앙 direct 먼저 → 파일에서 뺀다'. 파일 쓰기 · 봉인이 실패하면 중앙 collectMode 를 바꾸지 않는다.
  수집 프로세스 `vcenters.json` 이 손상이면 **덮어쓰지 않고 실패**한다(이 파일은 이 함수가 통째로 관리하지만, 손상본을 빈 값으로 읽고 덮어쓰지 않는다).
- **수집 프로세스 쪽**(config.js `LOCAL_COLLECTOR`): 127.0.0.1 에만 연다 · 자동 업그레이드 끔(앱 디렉터리를 중앙과 같이 쓴다 — 두 프로세스가 같은 디렉터리를 바꾸면 안 된다) ·
  중앙 '수집 서버' 자기등록 안 함 · 앱 디렉터리 버전이 바뀌면(중앙 업그레이드) 같은 '다른 버전' 을 두 번 연속 본 뒤 정상 종료 → systemd 가 새 코드로 띄운다
  (`upgrade/followAppVersion.js` — 읽기 실패는 바뀐 것으로 보지 않는다).
- **단위 파일**: 수집 유닛은 `ReadWritePaths=@CONFIG_DIR@-collector` 하나(앱은 읽기만) · `CPUWeight=50`(다툴 때만 중앙이 먼저). 중앙 유닛은
  `-@CONFIG_DIR@-collector` 를 쓸 수 있어야 한다('-' — 없으면 무시). 두 유닛 모두 `install.sh vp_unit_render`(임시 파일 · rename · 링크 거부)로 쓴다 —
  자리표시는 렌더 함수가 채우는 것만(`@COLLECTOR_DIR@` 같은 새 자리표시를 만들지 말 것).
- **중앙 서버 전용**(v3.91.1 — v3.91.0 결함 수정 · 회귀 `server/test/localCollectorEdge3911.test.js` · 웹 `perfCpuText.test.js` — 고른 변이 48/48 — 그중 17개는 반증 1 · 2 · 3회차가 찾은 '못 잡던 것'):
  위로 올리는 중앙이 있는 노드(법인 엣지 — `config.agent.centralUrl` · 스크립트는 portal.env 의 `CENTRAL_URL`)에서는 **새로 넘기지 못한다**. 넘긴 vCenter 는 스냅샷에서
  collectSource 'site' 가 되고 엣지의 중앙 전송(`agent/inventoryPush.js` · `guestDiskPush.js` · `invLivePush.js` · `fleetPush.js`)은 'site' 를 건너뛴다 — 중앙에서 그 vCenter 가
  조용히 오래됨이 된다(반증이 실제 흐름으로 재현 — POST 0건). 판정 · 거절은 `assign.js setLocalCollectorVcenters` 한 곳(아무것도 바꾸기 전에 409 · 섞인 요청도 통째로 거절).
  **되돌리기만 담긴 요청은 통과**시킨다(부분 되돌리기 포함) — v3.91.0 으로 엣지에서 이미 넘긴 것을 화면에서 풀 수 있어야 한다. 설정 폴더가 없으면 무엇을 넘겼는지 모르므로
  '되돌리기만 됩니다' 라고 하지 않고 `EDGE_REVERT_NO_DIR`(vCenter 등록·관리에서 수집 방식을 바꾸라)로 답한다. 화면의 체크 잠금은 `perfCpuText.js canToggleAssign` 하나(카드에 다시 쓰지 말 것).
  사유 글 · 상태 응답에 중앙 주소를 싣지 않는다. 스크립트가 못 보는 것: systemd drop-in `Environment=` 로 준 CENTRAL_URL(서버 가드는 본다) · 옛 꾸러미(v3.91.0)의 스크립트.
- **설치 스크립트는 `set -euo pipefail` 이다 — 값 읽기가 스크립트를 끝내지 않게**(v3.91.1 · 반증 1회차 재현): `envget` 은 키 줄이 없으면 빈 값으로 **성공**해야 한다.
  v3.91.0 은 `X="$(envget KEY 파일)"` 의 grep 1 이 대입을 실패시켜, portal.env 에 PORT · CENTRAL_TOKEN · SECRETS_KEY · WAN_TLS_CA_FILE 줄이 모두 있지 않으면 `enable` 이
  **메시지 없이 exit 1** 이었다(대부분의 설치에서 켜지지 않았다 — v3.91 때 스크립트를 실제로 돌려 보지 않았다). `status` 의 curl 실패(7 · 28)도 같은 꼴로 '넘긴 vCenter' 전에 끝났다.
  스크립트의 함수는 시험이 떼어 같은 옵션으로 실제로 돌리고(root · systemd 없이), **`enable` 본문은 통째로 실행**한다(systemd 경로만 임시 폴더로 · systemctl 스텁 — root 일 때만 돌고
  CI 는 건너뛴다. 릴리스 전 검증은 root 로 돈다). `envget` 은 줄 머리 · 등호 앞뒤 공백도 읽는다(`CENTRAL_URL = …` 꼴의 엣지를 중앙으로 보지 않게 — 넓게 읽는 쪽이 안전하다). `enable` 의 엣지 거절은 CENTRAL_TOKEN 생성 · 폴더 생성 ·
  포탈 재시작보다 **먼저**다(엣지 portal.env 의 CENTRAL_TOKEN 은 보내는 토큰 순서 `AGENT_CENTRAL_TOKEN || CENTRAL_TOKEN || EDGE_TOKEN` 에서 EDGE_TOKEN 을 가린다 — 반증이 실제 config 로 확인).
  `status` · `disable` 은 엣지에서도 되고 `edge_note` 가 되돌리는 길을 말한다(disable 이 거절할 때도 안내가 먼저).
- **생존 확인은 인증 전 경로로**(v3.91.1 · 반증 2회차 재현): `probeLocalCollector` 와 스크립트 `status` 는 `/api/auth/config`(로그인 화면이 쓰는 경로)를 부른다. v3.91.0 은 `/api/health` 였는데
  그 경로는 로그인 뒤 라우트라(index.js `app.use('/api', authMiddleware, …)`) 인증이 켜진 설치에서는 살아 있는 수집 프로세스가 늘 401 → 화면 '응답 없음' 이었다
  (v3.91 확인을 인증을 끈 구성에서만 했다). 200 이고 포탈의 응답 모양(`authEnabled` 불리언)일 때만 응답함 — 버전 · 수집 수는 그 응답에 없으니 **지어내지 않는다**
  (머리 줄 '응답함' 만 · 수집 수는 이 포탈이 받은 것). 시험은 실제 로그인 전 라우터에 대고 본다. 인증 전 경로를 고르는 이유로 `/api/health` 를 인증 없이 여는 쪽으로 바꾸지 말 것.
- **남은 것(정직 기록 — 이 기능은 다음 단계의 내장 수집 작업자로 대체한다 · `docs/design/multi-process/`)**: 실제 중앙 ↔ 수집 프로세스 사이의 인벤토리 push 수락을 운영 구성(인증 켜짐 ·
  실제 vCenter)에서 끝까지 확인하지 못했다 · 수집 프로세스는 포탈 전체를 한 벌 더 띄우는 것이라 자기 설정 폴더에 `initial-admin-password.txt` 를 만들고 127.0.0.1 에 전체 포탈을 연다(보안 검토 안 함) ·
  실 systemd 의 EnvironmentFile 해석(`KEY = 값` · CRLF)은 추정이다 · 생존 확인은 '포탈의 응답 모양' 만 본다(수집 portal.env 의 PORT 를 손으로 중앙 포트로 바꾸면 거짓 '응답함' ·
  요청 제한 429 · 그 경로의 500 은 '응답 없음') · 수집 파일이 손상일 때 엣지 안내는 '넘긴 목록에 없는' 이라고 말한다(바로 아래에 손상 사유가 따로 보인다) · 엣지 판정 함수가 이 저장소에 12벌이다(`isEdgeNode` 류 — 하나로 모으는 것은 별건).

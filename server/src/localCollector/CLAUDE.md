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

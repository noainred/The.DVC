# Hyper-V 수집(`server/src/hyperv/`) 불변조건 — v2.915

설계 · 시안과 달라진 곳은 `docs/design/hyperv/README.md` §8. 회귀 테스트 `server/test/hyperv2915.test.js`(변이 10건).

- **조회만 한다.** 수집 스크립트(`collect.js HYPERV_SCRIPT`)에는 읽기 cmdlet 만 둔다(`Get-*` · CIM 조회). 상태를 바꾸는 cmdlet 을 넣으면 테스트 ① 이 막는다.
  ⚠ 스크립트는 **실 장비에서 검증하지 않았다**(2026-12-25 — 개발 장비에 PowerShell 없음). 고칠 때는 실 Hyper-V 호스트에서 ‘접속 시험’ 으로 확인할 것.
- **법인 = 등록의 `vcenterId`.** 범위(scope) · 쓰기 권한 · 캐시 키가 전부 이 값으로 기존 경로를 탄다. 조회 라우트는 범위 밖 404, 접속 주소는 관리자 판본(`isAdminDetailUser`)에만.
- **인증 실패는 로그인 횟수를 늘리지 않는다**(AD 계정 잠금): ① 한 등록 안에서 인증 실패가 나면 남은 호스트에 접속하지 않는다 ② 전부 실패면 주기 수집 정지(`authGuard`)
  ③ 일부만 실패(클러스터 부분 성공)면 그 호스트만 다음 주기에 건너뛴다(`skipHosts` — 등록을 저장하면 풀린다). 수동 ‘지금 수집’ · ‘접속 시험’ 만 다시 시도한다. 자동 재시도 금지.
- **접속처가 넓어지면 저장 비밀번호를 승계하지 않는다**(`registry.js hypervAccessMoved` — 새 호스트 주소 · 계정 · 포트). 주소를 빼기만 하면 유지.
  접속 시험이 저장 비밀번호를 쓸 때는 접속처를 저장값으로 고정한다(`routes/admin/hyperv.js`).
- **못 읽은 값은 0 이 아니다**: 꺼진 VM 의 CPU 는 null · 못 읽은 호스트는 합계에서 빠지고 ‘일부만 읽음’ 으로 따로 센다(`shape.js summarize`) ·
  낡은 값(stale)은 지금 사용률로 싣지 않는다(`view.js isLiveState` · `hypervHostUsageMap`).
- **서비스 인벤토리**: 구성원 키 `hv:<등록 id>:<VMId 소문자>`. 지금 온전히 읽지 못한 등록(`state !== 'ok'`)의 고정은 유령이 아니라 판정 보류(`hypervHold` → `hyperv-unread`).
  이 보류를 빼면 호스트 한 대가 꺼진 것만으로 그 VM 들의 고정이 유령으로 풀린다.
- **가상화 호스트**: Hyper-V 호스트는 `insights/fleetInventory.js` 에 의사 호스트로 들어간다(같은 물리 서버의 iDRAC 등록이 베어메탈이 아니라 가상화 호스트로 분류된다).
  그 목록의 소비처(법인별 서버 사용량 · 서비스 인벤토리)는 `view.js hypervHostUsageMap` 을 `hostByKey` 에 보태야 한다 — 빼면 Hyper-V 호스트가 전부 ‘못 읽음’ 으로 세어진다(출처는 `hyperv`).
- **엣지**: 등록 pull(`agent/hypervConfigPull.js`)은 자기 몫만 · 스냅샷 push 는 0건이어도 상태를 올린다. 중앙 수신(`routes/central.js /hyperv-data`)은 인증된 agent 이름으로만 저장하고
  미위임 id · 중앙 직접 등록의 값을 버리며(`onlyDelegated`), 엣지 시각은 수신 시각으로 자른다. 화면은 위임 등록의 값을 **그 엣지 것만** 쓴다(`view.js`).
- `snapStore.js` 는 잎 모듈이다(poller ↔ push 순환 import 를 끊는다 — 여기에 다른 모듈을 import 하지 말 것).

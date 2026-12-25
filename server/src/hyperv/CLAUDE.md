# Hyper-V 수집(`server/src/hyperv/`) 불변조건 — v3.133(릴리스 번호는 v3.135.0 — main 이 v3.133.0 · v3.134.0 을 먼저 냈다. 코드 · 테스트 표지는 v3.133 그대로)

설계 · 시안과 달라진 곳은 `docs/design/hyperv/README.md` §8. 회귀 테스트 `server/test/hyperv3133.test.js`(15건 — 2026-12-25 점검 2회 반영).

- **조회만 한다.** 수집 스크립트(`collect.js HYPERV_SCRIPT`)에는 읽기 cmdlet 만 둔다(`Get-*` · CIM 조회). 상태를 바꾸는 cmdlet 을 넣으면 테스트 ① 이 막는다.
  ⚠ 스크립트는 **실 장비에서 검증하지 않았다**(2026-12-25 — 개발 장비에 PowerShell 없음). 고칠 때는 실 Hyper-V 호스트에서 ‘접속 시험’ 으로 확인할 것.
- **법인 = 등록의 `vcenterId`.** 범위(scope) · 쓰기 권한 · 캐시 키가 전부 이 값으로 기존 경로를 탄다. 조회 라우트는 범위 밖 404, 접속 주소는 관리자 판본(`isAdminDetailUser`)에만.
- **인증 실패는 로그인 횟수를 늘리지 않는다**(AD 계정 잠금): ① 한 등록 안에서 인증 실패가 나면 남은 호스트에 접속하지 않는다 ② 전부 실패면 주기 수집 정지(`authGuard`)
  ③ 일부만 실패(클러스터 부분 성공)면 그 호스트만 다음 주기에 건너뛴다(`skipHosts` — 등록을 저장하면 풀린다). 수동 ‘지금 수집’ · ‘접속 시험’ 만 다시 시도한다. 자동 재시도 금지.
  ④ 건너뛴 호스트의 표지는 `authSkipped` 다 — **`authFailed` 로 싣지 말 것**(남은 호스트가 시한 초과 한 번만 나도 로그인 시도 없이 등록 전체가 인증 정지로 굳는다 — 재현)
  ⑤ 비밀번호가 빈 등록은 접속하지 않는다(빈 비밀번호 로그인도 실패 횟수를 올린다) ⑥ 실패 보관분(`keepStale`)은 옛 `authStopped` 를 물려받지 않는다.
- **접속처가 넓어지면 저장 비밀번호를 승계하지 않는다**(`registry.js hypervAccessMoved` — 새 호스트 주소 · 계정 · 포트). 주소를 빼기만 하면 유지.
  접속 시험이 저장 비밀번호를 쓸 때는 접속처를 저장값으로 고정한다(`routes/admin/hyperv.js`).
- **못 읽은 값은 0 이 아니다**: 꺼진 VM 의 CPU 는 null · 못 읽은 호스트는 합계에서 빠지고 ‘일부만 읽음’ 으로 따로 센다(`shape.js summarize`) ·
  낡은 값(stale)은 지금 사용률로 싣지 않는다(`view.js isLiveState` · `hypervHostUsageMap`).
- **오류 문구에도 접속 주소가 있다**(`connect ECONNREFUSED <주소>:22`): 비관리자 판본은 `view.js maskHostError` 로 가린다(목록 · 단건 · 호스트별). 시한 초과 문구의 명령 전문은 `collect.js hostFailure` 가 뗀다.
- **서비스 인벤토리**: 구성원 키 `hv:<등록 id>:<VMId 소문자>`. 지금 온전히 읽지 못한 등록(`state !== 'ok'`)의 고정은 유령이 아니라 판정 보류(`hypervHold` → `hyperv-unread`).
  이 보류를 빼면 호스트 한 대가 꺼진 것만으로 그 VM 들의 고정이 유령으로 풀린다. 보류 집합은 `view.js hypervHoldIds` 하나 — ok 가 아닌 등록 + 등록에 없는 노드가 있는 등록 +
  VM 상한에서 잘린 등록, 그리고 **등록부를 못 읽었으면 `'*'`(전부 보류)**. 빈 집합을 기본값으로 두지 말 것(읽다 실패한 것이 ‘전부 온전히 읽음’ 이 된다).
- **서비스 트리(`svctree/` — 지금의 서비스 인벤토리 화면)**: Hyper-V VM 은 `forest.js hvDevice` 로 VM 장비가 되어 등록의 법인(vCenter) **맨 위**에 놓이고, 폴더(서비스)에는 사람이 넣는다
  (배치 기록 `data.vms['hv:…']` — `store.js isVmKey` 가 `hv:` 를 받는다). `id` 는 빈 값(vCenter VM 상세 링크 없음) · 사용률 · **전원 상태**는 지금 읽은 등록(live)만(낡은 등록의 VM 은 ‘모름’) · 백업은 분모에서 뺀다(`build.js kHv` — 합계 `k` 의 끝 칸) ·
  없어진 기록의 단정(`vmSure`)은 보류 집합에 없을 때만 — 그리고 vCenter VM 기록의 단정은 **vCenter 가 준 VM**(`!d.hv`)이 있을 때만. 범위 · 합계 · 상태는 그 vCenter 줄을 따른다(vCenter 를 못 읽는 동안에는 그 법인 합계에서 함께 빠진다).
  트리에 싣는 것은 `view.js hypervTreeInput` 하나 — **지금 읽은 등록(ok · partial)의 VM 만**(낡은 값을 정상 합계에 넣지 않는다) · 보류 집합에 든 등록은 `meta.hvUnread`(범위 안 것만)로 따로 세어 화면이 ‘VM 이 빠져 있다’ 고 말한다.
- **조회 단건(`/api/hyperv/:id`)은 `inv.hosts` + `inv.vms` 게이트**(호스트 시리얼 · VM 이름 · IP — vSphere 인벤토리와 같은 권한). 못 읽은 컴퓨터 이름을 접속 주소로 채우지 않는다(`collect.js` — 이름 칸은 비관리자 판본 · 트리에 실린다).
- **등록부 저장 잠금은 읽기 오류일 때만**(`registryWriteRefusal` 409 · 화면 `registryLocked`). 손상은 보존본을 남기고 관리자 저장으로 새 목록을 시작한다(라우트가 손상까지 막으면 셸에서 파일을 손봐야만 풀린다).
- **가상화 호스트**: Hyper-V 호스트는 `insights/fleetInventory.js` 에 의사 호스트로 들어간다(같은 물리 서버의 iDRAC 등록이 베어메탈이 아니라 가상화 호스트로 분류된다).
  `cpuCores` 는 **물리 코어**(`Win32_Processor NumberOfCores` 합 — 논리 프로세서 `lp` 가 아니다: ESXi 와 같은 뜻) · 일부만 읽은 주기에 못 읽은 호스트는 직전 식별값(`host.last`)으로 분류에 남는다.
  그 목록의 소비처(법인별 서버 사용량 · 서비스 인벤토리)는 `view.js hypervHostUsageMap` 을 `hostByKey` 에 보태야 한다 — 빼면 Hyper-V 호스트가 전부 ‘못 읽음’ 으로 세어진다(출처는 `hyperv`).
- **엣지**: 등록 pull(`agent/hypervConfigPull.js`)은 자기 몫만 · 스냅샷 push 는 0건이어도 상태를 올린다. 중앙 수신(`routes/central.js /hyperv-data`)은 인증된 agent 이름으로만 저장하고
  미위임 id · 중앙 직접 등록의 값을 버리며(`onlyDelegated`), 엣지 시각은 수신 시각으로 자른다. 화면은 위임 등록의 값을 **그 엣지 것만** 쓴다(`view.js`).
- `snapStore.js` 는 잎 모듈이다(poller ↔ push 순환 import 를 끊는다 — 여기에 다른 모듈을 import 하지 말 것).

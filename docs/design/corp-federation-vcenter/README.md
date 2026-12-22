# vCenter 법인 전환 시안 (1판 · 2026-12-19)

법인별 분산 관리(결정 D1 ~ D12) 가운데 전환 1순위(D5)인 vCenter 를 어떻게 옮길지에 대한 시안이다. **컨펌 전 — 구현하지 않는다.**

- Claude Design 캔버스: https://claude.ai/artifact/UiH9qiBWG9PQmSRkTAUj8n (5판 — 요약 · 현재 구조 · 제안 구조 · 전환 절차 · 화면과 단계)
- 원본: `gen.py`(판 5개 + canvas.json 을 `./out/project/` 에 만든다 — `mkdir -p out/project && python3 gen.py`) · `heights.json`(판 높이 실측값)

## 조사 근거 (main 7929f855)

- 엣지는 자기 `vcenters.json` 으로 직접 수집해 `POST /api/central/inventory` 로 올린다(설정 pull 경로 없음).
- 중앙은 받은 자료를 `central/inventory.js` 에 보관하지만, 전역 스냅샷에는 **중앙 등록부에 같은 id 가 `collectMode: 'site'` 로 있을 때만** 싣는다(`store.js` 사이트 위임 분기) → 법인과 중앙에 두 번 등록.
- 중앙 등록(`vcenter/registry.js normalize`)은 host · username 이 필수이고, direct → site 로 바꿔도 저장 비밀번호가 남는다 → 결정 D3 와 어긋남.
- `location.region` 은 범위 판정 입력이라 등록부 값이 이긴다(v2.611 `withRegistryRegion`) → 귀속은 엣지가 정할 수 없다.
- 인벤토리 소유는 첫 push 엣지(TOFU) · 관리자 해제/지정(`setInventoryOwner`).
- iDRAC 은 반대 방향이다 — 스캔 대역 · 계정을 중앙이 저장하고(`idrac/scanRanges.js` · `central/assignments.js`) 엣지가 받아 간다.

## 제안 요지

엣지가 비밀을 뺀 등록 요약(판 번호 포함)을 올리고, 중앙은 그 요약으로 '법인 관리' 항목을 만든다(비밀번호 없음). 접속 정보는 법인, 귀속(법인 · 지역 · 데이터센터)은 중앙이 주인이다.
이미 엣지가 수집하는 vCenter 는 표지만 바꿔 전환하고(수집 중단 없음), 중앙 직접 수집 vCenter 는 엣지 수집을 확인한 뒤 전환한다.

## 결정 대기 V1 ~ V8

V1 새 vCenter 표시 방식(추천: 엣지에 법인 · 지역을 미리 정해 두면 자동, 아니면 승인 대기) · V2 중앙 비밀번호(추천: 전환 즉시 지움) · V3 이름 · 위치 주인(추천: 법인) ·
V4 점검중(추천: 양쪽) · V5 법인 삭제 시(추천: 표시 후 중앙 확인) · V6 전환 순서(추천: 엣지 수집분 먼저) · V7 엣지 교체 시 비밀(추천: 새 엣지에서 재입력) · V8 iDRAC(추천: 같은 틀 + 짧은 추가 시안).

## 구현 단계(컨펌 뒤)

1 등록 요약 올리기 + 대조 보기(동작 변화 없음) → 2 '법인 관리' 표지 · 전환 절차 가 → 3 자동 표시 · 승인 대기 · 삭제 표시 → 4 전환 절차 나 → 5 iDRAC.

## 확인하지 못한 것

- 운영 등록부에 비밀번호가 남은 site 항목 수(저장소에서 알 수 없음 — 1단계 대조 보기가 센다).
- 엣지에 iDRAC 대역 · 계정 입력 화면이 있는지 → 코드로 확인함(`docs/design/corp-federation-idrac/README.md` 조사 근거).

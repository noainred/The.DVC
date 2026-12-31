# 법인 › 데이터센터 › 장비 계층 표시(D3) · 용어와 저장 키(D4) — 조사

상태: **시안 1판 전달 · 컨펌 대기**(2026-12-31 · main v3.140.1 · 조사 Opus · 시안 Fable). 구현은 컨펌 뒤에 한다.

시안 캔버스: https://claude.ai/artifact/4xiBjx4pW8KYm8HDQGiVaX (비공개 — 소유자만 열 수 있다). 이 폴더의 `*.dc.html` 7장 · `canvas.json` 이 같은 내용의 레퍼런스이고 `gen.py` 가 생성기다(`OUT=<폴더> python3 gen.py` · 높이는 `heights.json`).
이름 · 수치 · 주소는 전부 그림용 가상값이다. 결정 항목 H1~H10 과 추천은 `Main.dc.html`, 단계 · 범위 밖 · 확인하지 못한 것은 `Plan.dc.html`.
11-13 법인 모델 시안(PR #1039 · `docs/design/corp-model/`)의 귀속 쌍 · 폴더 키 이전 · 범위 규칙을 가져왔고, 용어(서비스 = vCenter)는 뒤에 정해진 서비스 인벤토리 결정과 겹쳐 H5 로 다시 묻는다.
아래 조사 절은 시안 전에 쓴 것이다.

## 1. 요구와 이미 정한 것

- 2026-12-31 사용자: "내 결정이 필요한거 말도 다른건 모두 진행해줘"(직전 보고의 남은 것 = D3 · D4).
- 재검토(12-20) 목록의 원문: D3 '계층(법인›DC›장비) 표시가 관리 화면 밖에 없음' · D4 '용어 법인 = DataCenter 정리 · 저장 키 이전'.
- 확정(12-19): 법인과 데이터센터를 나눈다 · 데이터센터 목록 = 랙 실장도의 사이트(`rack_site`), 새 표를 만들지 않는다.
- 제안서 4판: 데이터센터 = 법인 아래 물리 위치, 장비가 속하는 곳. 서비스 = 위치와 무관하게 장비를 묶는 이름표.
- 뒤에 정해진 것(다른 설계): 서비스 인벤토리에서 서비스 = vCenter 바로 아래 폴더, 같은 이름이면 한 서비스(`svc-inventory-vcenter-tree` 결정 73).
- 루트 CLAUDE.md 규모 규칙: 법인 1 : 데이터센터 N · 데이터센터 1 : 서비스 N · 서비스 1 = vCenter 1 + Bareos 1.

## 2. D3 — 지금 데이터센터 값이 있는 곳과 보이는 곳

| 대상 | 데이터센터 값 | 화면에 보이는 곳 |
|---|---|---|
| vCenter | `datacenters.json siteAssign` · 판정 `effectiveSiteOf` | 설정 › DataCenter(법인) |
| 스토리지 · SAN 스위치 · PDU | `deviceSiteAssign` · 판정 `effectiveDeviceSiteOf` | 설정의 연결 카드(`DeviceSiteCard`) · 등록 창(`DeviceSiteField`) |
| iDRAC 스캔 대역 | 같은 저장소의 `idracrange` | 설정 › iDRAC(`RangePlacePanel`) |
| 랙에 꽂힌 장비 | 랙 원장(사이트 › 전산실 › 랙 › 자리) | 랙 실장도 |
| 물리 서버 한 대 · 베어메탈 · CVP 장비 · 호스트 · VM | **연결 값 없음** — 대역 · 랙 원장 · vCenter 에서 유도할 수는 있다 | 없음 |

- 서버에서 데이터센터 판정을 쓰는 라우트는 `routes/admin/` 의 두 파일(`collectorsDc.js` · `idracScan.js`)뿐이다. 조회 화면의 API 는 이 값을 싣지 않는다.
- 그래서 운영자가 데이터센터를 정해도 목록 · 개요 · 상세 화면은 달라지지 않는다.

### 시안에서 정할 것
1. 어디에 보일지 — 새 화면 하나(법인 › 데이터센터 › 장비 트리)인지, 있는 목록에 열 · 거르기를 더하는지, 둘 다인지.
2. 유도 순서 — 물리 서버의 데이터센터를 랙 원장 · 스캔 대역 · vCenter 중 무엇부터 볼지, 서로 다르면 어떻게 보일지.
3. 정해지지 않은 장비 — '데이터센터 미지정' 으로 따로 센다(0 이나 숨김이 아니다). 랙 원장을 못 읽으면 '미지정' 이 아니라 '모름' 이다.
4. 범위 계정 — 권한에는 데이터센터 축이 없다(`vcenters` · `regions` · `writeVcenters`). 보이는 사이트 이름과 대수를 계정 범위로 가려야 한다.

## 3. D4 — 용어

테스트와 주석을 뺀 `web/src` 의 글자를 센 값(정규식 집계라 화면에 나오지 않는 문자열이 섞일 수 있다).

| 표기 | 파일 | 곳 | 실제 뜻 |
|---|---|---|---|
| 법인(vCenter) | 44 | 66 | vCenter 한 대 — 한 법인에 vCenter 가 여럿이면 틀린 말 |
| vCenter(법인) | 5 | 6 | 위와 같음 |
| DataCenter | 40 | 109 | 대부분 법인 묶음 · vCenter 의 Datacenter 개체를 뜻하는 곳도 있음 |
| 법인(DataCenter) · DataCenter(법인) | 20 · 8 | 32 · 9 | 법인 묶음 |
| 데이터센터 | 45 | 144 | 랙 사이트(물리 위치) · IP 스캔 화면 등은 뜻을 하나씩 확인해야 함 |
| 사이트 | 42 | 108 | 물리 위치 · 엣지 현장 · 웹 사이트가 섞임 |

같은 낱말이 다른 뜻으로 쓰이는 것이 문제라 일괄 치환은 할 수 없다. 자리마다 뜻을 판정해야 한다.

## 4. D4 — 저장 키

- **vCenter 를 키로 쓰면서 필드 이름이 `corps` · `corp` 인 것**: `bm-folders.json` · `bm-folders-assign.json` · `service-map.json` · `service-map-pins.json` · `bmusage` 켬 설정(엣지 배포에도 실림) · `bmusage-tuning.json` · `vm-dns-policy.json`.
- `vm-clone-corp.json` 의 `corps` 는 vCenter 가 아니라 실행 노드 키(`central` · `edge:<이름>`)다.
- `fleet-assign.json` 은 서비스 태그 → vCenter 다.
- 스토리지 · SAN · PDU · CVP · iDRAC 등록부는 이미 법인 id(`datacenterId`)를 쓴다.
- 법인에 vCenter 가 둘 이상이면 물리 전용 서버는 어느 vCenter 인지 정할 수 없어 '법인 미지정' 이 된다(`idrac/serverByCorp.js` ⑤ — vCenter 가 하나일 때만 귀속). 법인 자체는 알고 있다. 이것이 키 이전이 필요한 까닭이다.
- 앞선 조사 `docs/design/corp-model/README.md` 의 C1~C8 · D1~D5 가 이 문제의 목록이다. 그 문서의 줄 번호와 서비스 인벤토리 부분은 v3.120.0 이전 기준이라 시안 전에 다시 맞춰야 한다.

### 위험(시안에서 다룰 것)
- 귀속만 법인으로 바꾸고 폴더 등록의 키를 그대로 두면 등록이 어긋난 것으로 보인다. 둘은 한 판에서 바꿔야 한다.
- 같은 법인의 vCenter 둘에 같은 폴더 경로가 있으면 합쳐진다. 이전 전 사본과 되돌리기가 있어야 한다.
- `bmusage` 켬 설정은 엣지가 받아 가는 값이라 옛 판 엣지와 함께 도는 기간이 있다.
- 범위 계정: 법인 키로 바꾸면 'vCenter 를 일부만 가진 계정' 이 무엇을 보는지 정해야 한다.

## 5. 확인하지 못한 것
운영에서 vCenter 가 둘 이상인 법인의 수 · 데이터센터를 지정한 장비의 비율 · 폴더 등록 건수 · 엣지 판 분포.

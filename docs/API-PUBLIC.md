# 공개 API (`/api/v1`) — 외부 포탈 연동 가이드

> 다른 포탈·대시보드가 **이 포탈의 조회 데이터를 읽어 가는** API 입니다.
> 전 엔드포인트 목록(개수 · 게이트는 그 문서의 '요약' — 소스에서 생성)은 [API.md](API.md), 이 문서는 **외부에 공개된 21개**(조회)와 **쓰기 동작 6개**(§8-1)만 자세히 다룹니다.
> 도입 릴리스: **v2.562.0** · SAN 분류 v2.953 · 2차(자원 목록 · 점검/준수 · 백업 · 전력/GPU 9개) **v3.43.0** · 쓰기 동작 6개 **v3.140.0**
> (2차의 코드 · 테스트 표지는 `v3.42.0` 입니다 — main 이 3.42.0 을 먼저 써서 릴리스 번호만 3.43.0 으로 올렸습니다.)

---

## 1. 무엇이고, 무엇이 아닌가

| | |
|---|---|
| **기본은 조회 전용** | 관리자가 ‘쓰기 동작’ 을 켜지 않은 키로는 **어떤 값도 바꿀 수 없습니다.** 켜도 고른 동작 여섯 안에서만이고, 백업 · 복제 실행은 포탈에서 승인해야 돕니다(§8-1). |
| **허용 목록(거부 기본값)** | 관리자가 키마다 켠 **분류만** 나갑니다. 앞으로 엔드포인트가 늘어도 분류를 켜지 않으면 **자동으로 차단**됩니다. |
| **전용 키** | `CENTRAL_TOKEN`·`COLLECTOR_TOKEN` 과 **다른 자격증명**입니다. 그 토큰들을 여기에 쓰지 마세요(아래 §3). |
| **버전 고정 경로** | `/api/v1` 입니다. 응답 모양을 바꿔야 하면 `/api/v2` 를 새로 냅니다 — v1 은 깨지지 않습니다. |

### 왜 '모든 기능'을 열지 않았나

이 포탈의 `/api/*` 라우트는 **천 개가 넘고**(정확한 수와 조회/변경 분포는 [API.md](API.md) 요약 — 소스에서 생성합니다.
손으로 적은 수는 릴리스마다 낡아 이 문서에는 적지 않습니다), 거기에는 원격 명령 실행 ·
VM 프로비저닝 · 전원 제어 · 호스트 방화벽 변경 · **백업 다운로드(세션 서명키·TOTP 시크릿 사본)**
가 섞여 있습니다. 전부 노출하면 외부 키 하나가 인프라를 조작할 수 있습니다.
그래서 공개한 것은 **관리자가 고른 조회 분류 9종 / 엔드포인트 21개**와 **쓰기 동작 6개**(v3.140.0 — 키마다 따로 켬)뿐입니다.

---

## 2. 빠른 시작

### ① 키 발급 (포탈 관리자)

`설정 › 보안 › 연동 키(외부 포탈 API)` 에서 발급합니다.
권한은 **admin + 설정 소유 계정**입니다.

발급 시 정하는 것:

| 항목 | 뜻 | 비우면 |
|---|---|---|
| 이름 | 어느 포탈이 쓰는 키인지(감사 기록의 식별자) | **필수** — 비우면 발급되지 않습니다 |
| 허용 분류 | §6 의 9종 중 고른 것(예: `인벤토리 지표` / `자원 목록 (이름 · IP)`) | **아무것도 조회 못 합니다**(거부 기본값) |
| vCenter 범위 | 이 키가 볼 수 있는 법인(vCenter) | **전체** — 분류와 방향이 반대이니 주의(§8) |
| 만료일 | 지나면 401 `expired` | **무기한**(화면이 경고합니다) |
| 분당 상한 | 넘기면 429 | 기본 **120회/분** |

> ⚠ **키 값은 발급 직후 한 번만 보입니다.** 서버는 SHA-256 **해시만** 보관하므로 잃으면
> 복구할 수 없고 **재발급**뿐입니다. 발급 화면이 그 사실을 먼저 말합니다.

### ② 첫 호출

```bash
curl -H "X-Api-Key: dvcapi_xxxxxxxx…" https://portal.example/api/v1/
```

`GET /api/v1/` 는 **이 키가 무엇을 쓸 수 있는지** 스스로 확인하는 경로입니다.
분류마다 `allowed: true|false` 가 붙어 나오므로, 연동 첫 단계에서 이것부터 호출하세요.

### ③ 규격 받기

```bash
curl -H "X-Api-Key: dvcapi_…" https://portal.example/api/v1/openapi.json
```

OpenAPI 3.1 문서입니다. **그 키가 쓸 수 있는 경로만** 담깁니다
(전량을 담으면 403 이 날 경로를 '있다' 고 말하게 되므로 그렇게 하지 않습니다).

---

## 3. 인증

```
X-Api-Key: dvcapi_<base64url 43자>
```

`Authorization: Bearer dvcapi_…` 도 됩니다. 단 **접두 `dvcapi_` 가 없으면 이 경로의 키로
보지 않습니다** — 세션 토큰을 실수로 보내도 그 값으로 인증이 시도되지 않게 하기 위함입니다.

| 성질 | 값 |
|---|---|
| 형식 | `dvcapi_` + 난수 32바이트 base64url = **총 50자** |
| 서버 보관 | **SHA-256 해시만**(평문 저장 안 함) · 파일 `api-keys.json`(0600 · 봉인 대상 · git 차단) |
| 검증 | `crypto.timingSafeEqual` 상수시간 비교 |
| 화면 표기 | `sha256:xxxxxxxx(len=50)` **8자 지문**만 — 전체 해시는 어떤 응답에도 나오지 않습니다 |

> ⚠ **`CENTRAL_TOKEN`·`COLLECTOR_TOKEN` 을 재사용하지 마세요.** 그 토큰들은 엣지 수집 데이터
> 열람과 **설정 배포** 권한을 주고, **범위를 좁힐 축이 없습니다.** 외부 포탈에 건네면 조회가
> 아니라 통제 권한을 건네는 것이 됩니다.

> ⚠ 키는 **URL 쿼리스트링에 넣지 마세요.** 프록시 액세스 로그·브라우저 히스토리에 남습니다.
> 이 API 는 쿼리스트링 인증을 받지 않습니다.

---

## 4. 응답 봉투 (고정 계약)

성공 응답은 **항상** 이 6개 키입니다. 바뀌지 않습니다.

```json
{
  "ok": true,
  "apiVersion": "v1",
  "endpoint": "/inventory/summary",
  "generatedAt": 1789727283887,
  "data": { "…": "엔드포인트마다 다름" },
  "meta": { "…": "범위·상한·잘린 개수·주의 문구" }
}
```

| 키 | 뜻 |
|---|---|
| `ok` | 성공이면 항상 `true`. 실패 응답은 `false` + `code`(§9) |
| `apiVersion` | `"v1"` |
| `endpoint` | 요청한 경로(에코) |
| `generatedAt` | **응답을 만든 시각**(epoch ms). 데이터 수집 시각이 아닙니다 — 그것은 `meta.collectedAt` |
| `data` | 객체 또는 배열. **선언된 필드만** 들어 있습니다(§5) |
| `meta` | 범위·상한·주의. 엔드포인트마다 다릅니다 |

### 시각은 전부 **epoch ms 숫자**입니다

`generatedAt`·`collectedAt`·`triggeredAt`·`openedAt`·`lastSeenAt` 모두 밀리초 정수입니다.
ISO 문자열이 섞여 나오지 않습니다.

---

## 5. ⚠ 반드시 알아야 하는 6가지

이 여섯 줄을 모르면 **숫자를 정반대로 읽게 됩니다.**

1. **읽지 못한 수치는 `0` 이 아니라 `null` 입니다.**
   `null` 을 0 으로 읽으면 '사용량 0'·'부하 없음' 같은 **거짓**이 됩니다. 이 포탈은 값을
   읽지 못했을 때 0 으로 채우지 않는 것을 전 기능의 규약으로 삼고 있습니다.
2. **목록은 상한이 있고, 잘리면 밝힙니다.** `meta.truncated: true` + `meta.omitted: <개수>`
   + `meta.limit`(현재 5,000). 조용히 자르지 않습니다.
3. **`meta.scopedToVcenters`** 가 숫자면 그 키의 vCenter 범위로 걸러진 결과이고,
   `null` 이면 범위 제한이 없는 키입니다.
4. **첫 수집이 끝나지 않았으면 빈 배열이 아니라 `503 not-collected`** 입니다.
   '데이터가 없다' 와 '아직 못 모았다' 는 조치가 다르므로 구분합니다. 이 503 은 **vCenter 인벤토리가 원천인 경로**(범위 적용 경로)에만 걸리고,
   스토리지 · SAN · 부품 장애 · 전력은 vCenter 수집과 무관해 그대로 답합니다. 진행 상황은 `GET /inventory/collection` 이 답합니다(`firstCollectionDone`).
   (v3.43.0 정정: v2.675 부터 포탈이 첫 수집 전에 '골격' 상태를 먼저 띄우면서 이 503 이 사실상 사라져 첫 수집 동안 0 · 빈 배열이 나갔습니다 — 다시 503 입니다.)
   첫 수집이 끝난 뒤에도 **새로 등록했거나 엣지 보고를 기다리는 vCenter** 는 `meta.pendingVcenters` · `pendingVcenterIds`(v3.43.0 목록 경로)로 밝힙니다 — 그 vCenter 의 행이 없는 것은 0 개가 아닙니다.
5. **분당 상한을 넘기면 `429`** 이고 `Retry-After` 헤더(초)가 옵니다. 그 시간 뒤에 재시도하세요.
6. **응답은 `Cache-Control: no-store`** 입니다. 키마다 보이는 범위가 다르므로 중간 캐시가
   섞으면 **남의 법인 데이터가 갑니다.** 프록시를 두더라도 이 응답은 캐시하지 마세요.

### 응답 필드는 '선언된 것만' 나갑니다

`data` 의 키 집합은 서버의 선언(`publicapi/allowlist.js` 의 `fields`)과 **정확히 같습니다.**
내부 객체를 그대로 펼쳐 보내지 않습니다.

- 그래서 내부 구현이 바뀌어도 **이 계약은 그대로**입니다.
- 선언에 있는데 원본에 값이 없으면 키가 사라지는 대신 **`null` 로 채웁니다** — 소비자가
  '키 없음' 과 '값 없음' 을 구분하지 않아도 되게 하기 위함입니다.
- 회귀 테스트가 **응답 키 집합 == 선언 필드**를 대조하므로, 내부 필드가 사라지면
  소비자가 아니라 **포탈 쪽 CI 가 먼저** 깨집니다.

---

## 6. 허용 분류 9종

| 키 | 라벨 | 민감도 | 무엇이 들어가나 |
|---|---|---|---|
| `inventory` | 인벤토리 지표 | low | vCenter·호스트·VM·데이터스토어·알람의 **개수와 합계**, 수집 상태. 개별 VM 이름·IP 는 주지 않습니다 |
| `capacity` | 용량 · 사용량 추이 | medium | 데이터스토어 사용률, 스토리지 장비 용량·증가량. **장비명·법인**이 들어갑니다 |
| `faults` | 장애 · 알람 현황 | medium | vCenter 알람, 물리 부품 장애. **장비·엔티티 이름**이 들어갑니다 |
| `san` | SAN 스토리지 성능 | medium | SAN 스위치가 본 **스토리지 어레이별** 처리량 · 회선 사용률 · 편중 · 성능 점검 판정(v2.953). **어레이 이름 · 시리얼 · 법인**이 들어갑니다. vCenter 범위로 나눌 수 없어 범위 지정 키는 403 `needs-full-scope` |
| `objects` | 자원 목록 (이름 · IP) | **high** | 호스트 · VM · 네트워크 · 클러스터의 **개별 목록**(v3.43.0). **이름 · IP · 서비스태그 · 호스트 배치**가 들어가 민감도가 가장 높습니다 |
| `compliance` | 점검 · 준수 | medium | vCenter 라이선스 만료와 VM 스냅샷 나이(v3.43.0). 스냅샷 목록에 **VM 이름 · 호스트 · 클러스터**가 들어갑니다(IP 는 없음). 라이선스 **키 값**과 스냅샷 **이름 · 설명**은 주지 않습니다 |
| `backup` | 백업 현황 | medium | 법인(vCenter)별 백업 정책 · 최근 결과 · RPO 집계(v3.43.0). **VM 이름은 주지 않습니다** |
| `resources` | 전력 · GPU | medium | 전체 소비 전력 합(서버 · 네트워크 · 스토리지)과 GPU 장착 호스트(v3.43.0). GPU 목록에 **호스트 이름 · 클러스터**가 들어갑니다(할당 VM 이름은 없음). 전력은 vCenter 범위로 나눌 수 없어 범위 지정 키는 403 `needs-full-scope` |
| `jobs` | 백업 · VM 복제 잡 목록 | medium | 등록된 백업 대상 · VM 복제 잡의 **번호(id)** 와 **VM 이름** · 켜짐 · 마지막 실행(v3.141.0). 저장 위치 · 계정 · 오류 원문은 없습니다 |

> 포탈 자신의 상태(엣지 주소·내부 IP·버전)는 **공개하지 않습니다.**
>
> ⚠ v3.43.0 의 네 분류는 **기존 분류에 넣지 않고 새로 만들었습니다.** 기존 분류에 넣으면 이미 발급한 키(예: `capacity` 만 켠 키)가
> 관리자 조작 없이 호스트 · VM 이름 · IP 를 보게 되기 때문입니다. 쓰려면 관리자가 키마다 켜야 합니다.
> v3.141.0 의 `jobs` 도 같은 까닭으로 따로 두었습니다 — `backup` 은 ‘VM 이름은 주지 않습니다’ 라고 약속한 분류입니다.

---

## 7. 엔드포인트 21개

아래 예시는 **목 데이터로 실제 호출해 받은 응답**입니다(형식은 실제와 같고 값은 데모입니다).

### 7-1. `GET /inventory/summary` — 전 vCenter 합계

분류 `inventory` · **vCenter 범위 적용** · 단건 객체

| 필드 | 뜻 |
|---|---|
| `vcenters` `hosts` `vms` `datastores` `networks` `clusters` | 개수 |
| `clusters` | 클러스터 묶음 수(v2.743) — 독립 호스트(standalone)는 세지 않고, 호스트에 클러스터 참조(`clusterRef`)를 실은 vCenter 는 같은 이름의 다른 클러스터를 따로 센다(내부 `/summary` 와 같은 함수 `clustercfg/analyze.js clusterCountOf`) |
| `vmsPoweredOn` | 전원 켜진 VM 수 |
| `templates` | 템플릿 수(VM 수에 **포함**되어 있습니다) |
| `cpuCores` `cpuTotalMhz` `cpuUsedMhz` | 호스트 CPU 합계 |
| `memTotalMB` `memUsedMB` | 호스트 메모리 합계 |
| `storageCapacityGB` `storageUsedGB` | 데이터스토어 합계 — **사용량을 읽은 데이터스토어만**(v2.632: 내부 `/summary` 와 같은 기준. 사용량 미상 데이터스토어가 있으면 예전 값과 달라진다) |
| `storageCapacityAllGB` | 사용량 미상 데이터스토어를 포함한 설치 용량(v2.632) |
| `datastoresUsageUnknown` | 사용량을 읽지 못해 위 두 합계에서 뺀 데이터스토어 수(v2.632) |
| `vmVcpu` `vmRamMB` `vmProvisionedGB` | `vmVcpu` · `vmRamMB` 는 VM 에 **할당된** 양(실제 사용량이 아닙니다). `vmProvisionedGB` 는 이름과 달리 VM 이 데이터스토어에서 **차지한** 용량(실수집 `summary.storage.committed` — thin 디스크는 프로비저닝 크기보다 작습니다)의 합이고, 그 값을 읽은 VM 만 더합니다(v2.727 · v3.43.0 문서 정정) |
| `vmVcpuUnknown` `vmRamUnknown` | vCPU 수 · 메모리 크기를 읽지 못해 `vmVcpu` · `vmRamMB` 에서 뺀 VM 수(v3.20.1 — 0 으로 채우지 않습니다). 0 보다 크면 그 합은 **읽은 VM 만의 부분 합(최소값)** 이고, `vms` 와 같으면 하나도 읽지 못한 것이라 합 `0` 은 '할당 없음' 이 아니라 **모름**입니다 |
| `vmStorageUnknown` | 스토리지 용량(`summary.storage.committed`)을 읽지 못해 `vmProvisionedGB` 에서 뺀 VM 수(v2.727 — 0 으로 채우지 않습니다) |

```json
{
  "ok": true, "apiVersion": "v1", "endpoint": "/inventory/summary",
  "generatedAt": 1789727283887,
  "data": {
    "vcenters": 11, "hosts": 186, "vms": 2242, "vmsPoweredOn": 1918,
    "templates": 138, "datastores": 38, "networks": 33, "clusters": 25,
    "cpuCores": 6936, "cpuTotalMhz": 18288800, "cpuUsedMhz": 10231709,
    "memTotalMB": 112197632, "memUsedMB": 69231477,
    "storageCapacityGB": 1157120, "storageUsedGB": 800543, "storageCapacityAllGB": 1157120, "datastoresUsageUnknown": 0,
    "vmVcpu": 11957, "vmRamMB": 44269568, "vmVcpuUnknown": 0, "vmRamUnknown": 0,
    "vmProvisionedGB": 736552, "vmStorageUnknown": 0
  },
  "meta": { "scopedToVcenters": null, "collectedAt": 1789727271549, "notCurrentVcenters": 0, "notCurrentVcenterIds": [] }
}
```

> ⚠ **단위에 주의하세요** — CPU 는 **MHz**, 메모리는 **MB**, 스토리지는 **GB** 입니다.
> 포탈 화면은 GHz·GB·TB 로 보여주므로 같은 수를 다르게 표시합니다(값은 같습니다).
> ⚠ `meta.collectedAt` 은 **스냅샷을 만든 시각**입니다. 봉투의 `generatedAt`(응답 시각)과
> 다른 것이 정상이고, 둘의 차이가 곧 데이터의 나이입니다.
> ⚠ (v2.732) 다만 스냅샷 안의 **엣지 위임 vCenter 값은 그 엣지가 마지막으로 보낸 값**입니다 — 엣지의 보고가 끊기면 합계에
> 낡은 값이 섞입니다. 그런 vCenter 수는 `/inventory/collection` 의 `stale`, 어느 vCenter 인지와 실제 수신 시각은
> `/inventory/vcenters` 의 행 `stale`·`collectedAt` 으로 확인하세요.
> ⚠ (126회차) 이 응답의 `meta.notCurrentVcenters`(개수)·`meta.notCurrentVcenterIds`(범위 안 vCenter id)가 **수집이 멈춘 vCenter**
> (점검중 · 접속 실패 · 엣지 보고 끊김)를 바로 밝힙니다 — 그 vCenter 의 값은 마지막으로 읽은 값이고 합계에 그대로 들어 있습니다.
> 하나라도 있으면 `meta.note` 가 같은 사실을 문장으로 말합니다(없으면 `note` 없음).

### 7-2. `GET /inventory/vcenters` — vCenter 별 개수·상태

분류 `inventory` · **vCenter 범위 적용** · 배열

필드: `id` `name` `status` `version` `hosts` `vms` `datastores` `alarms` `collectedAt` `stale`

```json
{
  "data": [{
    "id": "vc-us-east", "name": "vcenter-us-east-01",
    "status": "connected", "version": "8.0.2",
    "hosts": 24, "vms": 240, "datastores": 5, "alarms": 7,
    "collectedAt": 1791598267492, "stale": false
  }],
  "meta": {
    "scopedToVcenters": null, "count": 11, "truncated": false, "omitted": 0, "limit": 5000,
    "staleCount": 0, "alarmsUnknownCount": 0,
    "note": "stale:true 인 행은 지금 값이 아닙니다 — collectedAt 이 그 값을 받은 시각입니다(점검중이라 그 시각을 모르면 null). alarms:null 은 경보를 조회하지 않은 vCenter(0 건이 아닙니다)."
  }
}
```

`status` 값: `connected` / `pending`(첫 수집 전·중) / `unreachable`(접속 실패) / `maintenance`.

> ⚠⚠ (v2.732) **`collectedAt` 은 그 행의 값을 실제로 받은 시각**입니다.
> 엣지 위임 vCenter 는 **담당 엣지의 보고를 중앙이 받은 시각**(아직 받은 적이 없으면 `null`), 접속 실패로 **마지막 정상 수집 값을
> 이월 중인** vCenter 는 그 정상 수집 시각, 그 밖(중앙 직접 수집 정상)은 스냅샷 시각입니다.
> v2.731 까지는 모든 행이 스냅샷 시각이라, 담당 엣지가 며칠 전에 멈춘 vCenter 도 '방금 수집' 으로 나갔습니다.
> ⚠⚠ **`stale: true` 인 행은 지금 값이 아닙니다.** 엣지 위임 vCenter 는 엣지의 보고가 끊겨도 `status` 가 **엣지가 마지막으로 보낸
> 값 그대로**(대개 `connected`)입니다 — `status` 만 보고 '정상' 으로 판정하지 마세요. 접속 실패 이월은 `status: "unreachable"` 이면서
> `stale: true` 입니다. `meta.staleCount` 가 그 행 수입니다.
> ⚠ (126회차) **점검중(`status: "maintenance"`) 행도 `stale: true` 입니다** — 포탈은 점검중 vCenter 의 수집을 멈추고 직전 값을 기한 없이
> 보여 줍니다. 그 값을 받은 시각을 모르면 `collectedAt` 은 `null` 입니다(예전에는 스냅샷 시각 — '방금 수집' 으로 나갔습니다).
> ⚠ (v2.732) **`alarms: null` 은 경보 0 건이 아닙니다** — 그 vCenter 는 REST 폴백으로 수집돼 경보를 **조회하지 않았습니다.**
> 개수는 `meta.alarmsUnknownCount` 입니다. 합계를 낼 때 0 으로 더하지 말고 빼고 몇 곳을 뺐는지 밝히세요.

> ⚠ **접속처·자격증명은 주지 않습니다.** 이름과 id 까지입니다.

### 7-3. `GET /inventory/collection` — 수집 상태

> 첫 수집 중(포탈 재기동 직후)에도 503 이 아니라 답하는 vCenter 경로입니다(v3.43.0). **`firstCollectionDone: true` 가 되면 다른 vCenter 범위 경로가 열립니다** —
> `pending` 이 0 이 되기를 기다리지 마세요. 첫 수집이 끝난 뒤에도 새로 등록했거나 엣지 보고를 기다리는 vCenter 는 pending 으로 남습니다
> (그 vCenter 는 각 목록 경로의 `meta.pendingVcenters` 가 밝힙니다). 필드 목록에 `firstCollectionDone`(불리언)이 더해졌습니다.

분류 `inventory` · **범위 적용**(v2.599 — 범위를 지정한 키는 그 vCenter 들만 셉니다. 범위 미지정 키는 전체) · 단건 객체

```json
{
  "data": {
    "registered": 11, "connected": 11,
    "pending": 0, "unreachable": 0, "maintenance": 0, "stale": 0,
    "generatedAt": 1791598267492, "source": "mock", "intervalMs": 30000
  },
  "meta": { "scopedToVcenters": null, "note": "pending 은 첫 수집이 끝나지 않은 것이고 unreachable 은 접속 실패입니다 — 조치가 다릅니다. stale 은 담당 엣지의 보고가 끊겨 마지막으로 받은 값을 보여 주는 위임 vCenter 수입니다(상태 개수와 겹칩니다)." }
}
```

> ⚠⚠ (v2.732) **`stale` 은 위 상태 개수와 겹치는 별도 축**입니다 — 담당 엣지의 보고가 기준 시간(기본 5분)을 넘긴 **엣지 위임 vCenter**
> 수이고, 그 vCenter 는 대개 `connected` 로도 함께 세어집니다(`status` 는 엣지가 마지막으로 보낸 값 그대로). 그래서
> `registered = connected + pending + unreachable + maintenance (+ 비활성)` 의 합에 `stale` 을 더하지 마세요.
> 포탈 내부 헤더(`/api/health` 의 `vcentersStale`)와 같은 판정입니다. 중앙 직접 수집 vCenter 의 접속 실패 이월은 `unreachable` 로
> 세고 여기 넣지 않습니다(행 단위로는 `/inventory/vcenters` 의 `stale: true`).

> 범위를 지정한 키에서는 `registered`·`connected`·`pending`·`unreachable`·`maintenance` 가 **그 범위의 vCenter 만**
> 센 값이고, `meta.scopedToVcenters` 에 범위 vCenter 개수가 실립니다(범위 미지정 키는 `null` = 전체).
> v2.598 까지는 범위 키에도 포탈 전체 개수를 줬습니다 — 내부 `/api/health` 와 같은 기준으로 맞췄습니다.

> ⚠⚠ **`pending` 과 `unreachable` 을 합치지 마세요.** `pending` 은 기다리면 채워지고
> `unreachable` 은 **기다려도 안 됩니다.** 상대 포탈에서 "N곳 수집 실패" 로 뭉뚱그리면
> 운영자가 멀쩡한 첫 수집을 장애로 보고합니다.
> `source` 가 `mock` 이면 데모 데이터입니다 — **운영 값이 아닙니다.**

### 7-4. `GET /capacity/datastores` — 데이터스토어 용량

분류 `capacity` · **vCenter 범위 적용** · 배열

필드: `id` `vcenterId` `name` `type` `capacityGB` `usedGB` `freeGB` `usedPct`

```json
{
  "id": "vc-us-east:ashburn-ds-vsan-1", "vcenterId": "vc-us-east",
  "name": "ashburn-ds-vsan-1", "type": "vSAN",
  "capacityGB": 32768, "usedGB": 16920, "freeGB": 15848, "usedPct": 51.6
}
```

> ⚠ `capacityGB` 가 0 이거나 `usedGB` 를 읽지 못하면 **`usedPct` 는 `null`** 입니다
> (0 으로 나눈 값을 지어내지 않습니다). `freeGB` 도 같은 규칙입니다.
> ⚠⚠ (126회차) **수집이 멈춘 vCenter 의 행은 마지막으로 읽은 용량입니다** — 행은 그대로 싣고(지우면 '데이터스토어 없음' 이 됩니다)
> `meta.notCurrentVcenters`(개수)·`meta.notCurrentVcenterIds`(범위 안 vCenter id — 점검중 · 접속 실패 · 엣지 보고 끊김)로 밝힙니다.
> 용량 경보를 걸 때 그 vCenter 의 행은 '지금 값' 으로 쓰지 마세요. 오래 멈춰 인벤토리가 빈 vCenter 는 행이 없습니다 — 0 개가 아니라 모르는 것입니다.

### 7-5. `GET /capacity/storage` — 스토리지 장비 용량

분류 `capacity` · **전체 범위 키만**(범위 지정 키는 403) · 배열

필드: `deviceId` `name` `type` `totalBytes` `usedBytes` `usedPct` `collectedAt` `usedUnknown`

```json
{
  "data": [],
  "meta": {
    "count": 0, "truncated": false, "omitted": 0, "limit": 5000,
    "usedUnknownCount": 0, "capacityUnreadCount": 0,
    "note": "사용량을 읽지 못한 장비는 usedBytes 가 null 로 나갑니다(0 으로 채우지 않습니다)."
  }
}
```

> ⚠⚠ (v2.732) **수집에 실패한 장비·용량을 수집하지 않는 장비(VPLEX 등)는 `totalBytes`·`usedBytes`·`usedPct` 가 모두 `null`
> 이고 `usedUnknown: true`** 입니다. v2.731 까지는 그 장비가 `totalBytes: 0, usedBytes: 0, usedUnknown: false`(= '용량 0 · 사용 0 을
> 읽었다')로 나갔습니다. 판정은 포탈 내부 Overview 스토리지 카드와 같습니다(전체 용량이 양수가 아니거나 수집 실패).
> 그런 장비 수는 `meta.capacityUnreadCount` 이고 `meta.usedUnknownCount` 에 포함됩니다.

> ⚠⚠ **`usedUnknown: true` 인 장비를 '사용량 0' 으로 세지 마세요.** 그 장비는 값을 읽지
> 못한 것이지 비어 있는 것이 아닙니다. 합계를 낼 때 **분모에서 빼고 몇 대를 뺐는지
> 밝히는 것**이 이 포탈의 방식이고, `meta.usedUnknownCount` 가 그 개수입니다.
> ⚠ 범위 지정 키가 403 인 이유는 §8 에 있습니다.
> ⚠ (v2.604) 장비 이름이 **관리 주소(IP·등록 host)와 같으면** 이름을 가려 `"<type> <id> (이름 가림)"` 으로 보냅니다.
> 가린 개수는 `meta.namesHidden` 입니다. `deviceId` 는 그대로이므로 행 매칭에는 `deviceId` 를 쓰세요.

### 7-6. `GET /capacity/storage-growth` — 스토리지 증가량

분류 `capacity` · **전체 범위 키만** · 배열

필드: `deviceId` `name` `usedBytes` `totalBytes` `observedDays` `growth` `growthSpanDays` `unknownUsed` `resolutionBytes` `excludedFromTotals`

`growth` 는 기간별 증가 **바이트**입니다: `{ "1d": 123456, "7d": null, "30d": null }`

`growthSpanDays`(v2.733): 그 증가량의 **실제 비교 구간(일)** 입니다: `{ "1d": 1, "7d": 7, "30d": 365 }`. 요청한 날짜에 수집이 없으면
그 이전 가장 가까운 날과 비교하므로 요청 기간보다 길 수 있습니다. 증가량이 `null` 인 칸은 `null` 입니다.

`excludedFromTotals`(v2.682): 이 장비가 **합계 기준**에서 빠졌는지 — `"retired"`(등록 해제된 장비) · `"stale"`(마지막 관측이
오래된 장비) · `null`(합계에 든다). 빠진 장비도 **행은 그대로** 실립니다(그 장비 기준 증가량은 유효합니다).

```json
{
  "meta": {
    "count": 0, "limit": 5000,
    "periods": ["1d", "7d", "30d"], "periodsDropped": 0,
    "unknownUsedCount": 0, "unknownUsedRows": 0, "countsBasis": "totals",
    "staleCount": 0, "retiredCount": 0,
    "maxSpanDays": { "1d": 1, "7d": 7, "30d": 33 },
    "inexactCount": { "1d": 0, "7d": 0, "30d": 1 },
    "spanNote": "요청한 날짜에 수집이 없으면 더 이른 날과 비교합니다 — growthSpanDays 가 maxSpanDays 를 넘는 칸은 요청 기간보다 긴 구간의 증가이므로 기간 합계에 더하지 마세요(포탈 화면 합계는 뺍니다).",
    "note": "기준선이 없는 기간은 null 입니다 — 관측이 짧은 구간을 추정으로 메우지 않습니다."
  }
}
```

> ⚠⚠ (v2.733) **장비 행의 `growth` 를 그대로 더해 기간 합계를 만들지 마세요.** 요청한 날짜에 수집이 없던 장비는 더 이른 날과
> 비교하므로, 예컨대 1년 전 1회 관측 뒤 수집이 끊겼다가 최근에만 수집된 장비의 `growth["30d"]` 는 **1년치 증가**입니다
> (`growthSpanDays["30d"]: 365`). 포탈 화면의 합계는 실제 구간이 **요청 기간 × 1.1(내림)** — `meta.maxSpanDays` — 를 넘는 칸을
> 합계에서 빼고 그 수를 밝힙니다. `meta.inexactCount` 가 합계 기준(`countsBasis: "totals"`)에서 그렇게 뺀 장비 수입니다(최신 관측이
> 늦은 장비·`excludedFromTotals` 장비는 세지 않습니다). 같은 기준으로 더하려면 `excludedFromTotals === null` 이고
> `growthSpanDays[기간] <= maxSpanDays[기간]` 인 칸만 더하세요. 한계 안이어도 요청보다 긴 구간(예: 30일 요청에 33일)은 그만큼 길게 잰 값입니다.

> ⚠ (v2.682) **meta 의 개수는 '합계 기준'(`countsBasis: "totals"`)** 입니다. `unknownUsedCount` 는 `excludedFromTotals` 가 `null` 인
> 행 중 사용량을 못 읽은 수이고, 행의 `unknownUsed: true` 전체 개수는 `unknownUsedRows` 입니다(둘이 다를 수 있습니다).
> `staleCount`·`retiredCount` 는 각각 `excludedFromTotals` 가 `"stale"`·`"retired"` 인 행 수입니다. `retiredCount` 가 `null` 이면
> 등록부를 읽지 못해 퇴역 판정을 하지 않은 것입니다.

> ⚠⚠ **`growth[기간] === null` 은 '증가 0' 이 아닙니다 — '비교할 기준선이 없다' 입니다.**
> 관측이 10일뿐인 장비의 30일 증가량은 만들어 내지 않습니다. `observedDays` 로 그 장비의
> 관측 일수를 확인하세요.
> ⚠ 증가량이 **음수**로 나올 수 있습니다(실제로 줄어든 것). 0 으로 깎지 않습니다.
> ⚠ (v2.604) **`resolutionBytes` 가 숫자인 장비는 용량을 반올림 표기로만 읽은 것**입니다(예: Isilon SSH 의 `5.0P` →
> 해상도 0.1 PiB). 그 장비의 증가량은 **해상도 단위의 계단**이고, 해상도 미만의 변화는 보이지 않습니다 — 0 을 '변화 없음'
> 으로 읽지 마세요. 정확한 바이트를 읽은 장비는 `null` 입니다. 반올림 장비 수는 `meta.approxCount`. 장비 이름 가림 규칙은 7-5 와 같습니다(`meta.namesHidden`).

### 7-7. `GET /faults/alarms` — vCenter 알람

분류 `faults` · **vCenter 범위 적용** · 배열

필드: `id` `vcenterId` `entity` `entityType` `name` `severity` `triggeredAt` `muted`

```json
{
  "id": "vc-us-east:esxi-useast-17:4", "vcenterId": "vc-us-east",
  "entity": "esxi-useast-17", "entityType": "host",
  "name": null, "severity": "critical", "triggeredAt": null, "muted": false
}
```

> ⚠⚠ **음소거된 알람도 목록에 들어 있습니다**(`muted: true`). 빼지 않는 이유는, 빼면
> '알람 없음' 이라는 거짓이 되기 때문입니다. 상대 포탈에서 음소거를 숨기고 싶으면
> **받아서 직접 거르세요** — `meta.mutedCount` 가 그 개수입니다.
> ⚠ 위 예시에서 `name`·`triggeredAt` 이 `null` 인 것은 **데모 데이터에 그 필드가 없기
> 때문**입니다. 운영 vCenter 에서는 채워집니다(못 읽으면 그대로 `null`).
> ⚠⚠ (v2.732) **경보를 조회하지 않은 vCenter 가 있습니다** — REST 폴백으로 수집된 vCenter 는 경보를 읽지 않으므로 그 vCenter 의 행이
> 없는 것은 '경보 0 건' 이 아닙니다. `meta.alarmsUnknownVcenters`(개수)·`meta.alarmsUnknownVcenterIds`(범위 안 vCenter id 목록)가
> 그 vCenter 를 밝히고, `meta.note` 가 같은 사실을 문장으로 말합니다.
> ⚠ (126회차) **수집이 멈춘 vCenter 의 경보는 마지막으로 읽은 목록입니다**(새 경보 · 해소를 모릅니다) —
> `meta.notCurrentVcenters`·`meta.notCurrentVcenterIds` 가 그 vCenter 를 밝힙니다(7-4 와 같은 판정).

```json
"meta": {
  "scopedToVcenters": null, "count": 58, "truncated": false, "omitted": 0, "limit": 5000,
  "mutedCount": 0, "alarmsUnknownVcenters": 0, "alarmsUnknownVcenterIds": [],
  "notCurrentVcenters": 0, "notCurrentVcenterIds": [],
  "note": "음소거된 알람도 포함하고 muted:true 로 표시합니다 — 목록에서 빼지 않습니다."
}
```

### 7-8. `GET /faults/parts` — 물리 부품 장애

분류 `faults` · 범위 적용 안 함 · 배열

필드: `partKey` `agent` `scope` `deviceKey` `kind` `partId` `state` `openedAt` `lastSeenAt` `reason`

| 필드 | 뜻 |
|---|---|
| `agent` | 어느 법인(엣지)이 보고했는가 |
| `scope` | 장비군(`idrac` / `storage` / `sanswitch`) |
| `deviceKey` | 장비 식별자(서비스태그 → UUID → 로컬 id 순으로 정해집니다) |
| `kind` `partId` | 부품 종류와 그 안의 식별자 |
| `state` | `fault` / `warn` / **`unknown`**(못 읽음) / **`absent`**(빈 슬롯) |
| `reason` | 열려 있는 사유(보류 사유 포함) |
| `openedAt` | 처음 감지된 시각(v2.604 이전에는 필드명 불일치로 **항상 null** 이었습니다 — 고쳤습니다) |

> ⚠ (v2.604) **`deviceKey`·`partKey` 에 iDRAC 관리 IP 가 들어가는 경우 `masked-<12자>` 토큰으로 가립니다**(포탈 내부 비-admin
> 화면과 같은 규칙). 같은 IP 는 같은 토큰이라 목록 안의 매칭은 되지만, **포탈을 재시작하면 토큰이 바뀝니다** — 토큰을
> 장기 보관 키로 쓰지 마세요. 가린 사실은 `meta.addressHidden` 으로 알 수 있습니다.

> ⚠⚠ **`unknown`(확인 불가)과 `absent`(빈 슬롯)를 장애로 세지 마세요.** 실제로 겪은 사례가
> 있습니다 — 정상 장비의 빈 DIMM 슬롯 12칸을 고장으로 세면 **정상 장비에 장애 12건**이 찍힙니다.
> 정상으로도 세지 않습니다. `state` 를 그대로 보고 세 갈래로 나누세요.

---

### 7-9. `GET /san-storage/arrays` — SAN 스토리지 어레이별 성능(v2.953)

분류 `san` · 범위 적용 안 함(범위 지정 키는 403 `needs-full-scope`) · 배열 · `?datacenterId=<법인 id>`(쉼표로 여러 개)로 법인을 고를 수 있습니다

필드: `key` `name` `vendor` `serial` `datacenterId` `datacenterName` `state` `nowBps` `nowAt` `utilPct` `avg24Bps` `peak24Bps` `delta7dPct` `imbalanceGroup` `imbalanceRatio` `directors` `ports` `switches` `storageDeviceId` `capacityPct` `alertsUnresolved` `growth30dBytes` `daysToFull`

| 필드 | 뜻 |
|---|---|
| `key` `name` `vendor` `serial` | 어레이 식별자(스위치 네임서버 심볼릭 이름 기준 · 예 `SYMMETRIX::000197952952`) · 표시 이름(등록 스토리지가 있으면 그 이름) · 벤더(`powermax` / `powerstore` / `unity` / `other`) · 시리얼(없으면 null) |
| `datacenterId` `datacenterName` | 어레이가 물린 스위치의 법인 |
| `state` | 수집 상태 — `ok` / `late`(표본 지연) / `edge-missing`(엣지 미보고) / `none`(표본 없음) / `partial`(부분 합). **`none` · `partial` 은 0 이 아닙니다** |
| `nowBps` `nowAt` | 지금 처리량(B/s) 과 그 칸의 시각 — 수집 주기 안에서 팹 A/B 표본이 다 모인 마지막 칸. 없으면 **null**(0 이 아닙니다) |
| `utilPct` | 회선 사용률 % = 송수신 합 ÷ 연결 포트 속도 합(FC 는 전이중이라 이론상 200% 까지) |
| `avg24Bps` `peak24Bps` `delta7dPct` | 24시간 평균 · 피크(B/s) · 지난 7일 하루 평균 대비 % |
| `imbalanceGroup` `imbalanceRatio` | 디렉터 · 컨트롤러 편중 — 가장 치우친 디렉터 이름과 어레이 평균 대비 배수(없으면 null) |
| `directors` `ports` `switches` | 디렉터 묶음 수(구분 못 한 포트는 빼고) · 포트 수 · 스위치 수 |
| `storageDeviceId` `capacityPct` `alertsUnresolved` | 시리얼로 짝 지은 등록 스토리지 장비의 id · 사용률 % · 미해결 알람 수 — 짝이 없으면 전부 null |
| `growth30dBytes` `daysToFull` | 짝 지은 장비의 30일 증가량(바이트) · 소진 예상 일수(증가 추세일 때만 · 아니면 null) — 스토리지 증가량 화면과 같은 계산 |

`meta`: `intervalMs`(수집 주기) · `computedAt` · `hostsExcluded`(호스트 HBA 로 분류돼 뺀 연결 수) · `unit: "bytesPerSec"` · 상한 `count` `truncated`.

> ⚠ `nowBps` 가 null 인 행을 0 으로 그리지 마세요 — 그 칸에 표본이 없다는 뜻입니다. `state` 를 함께 보세요.

---

### 7-10. `GET /san-storage/check` — SAN 스토리지 성능 점검 판정(v2.953)

분류 `san` · 범위 적용 안 함(범위 지정 키는 403 `needs-full-scope`) · 배열 · `?datacenterId=` 로 법인을 고를 수 있습니다

필드: `key` `name` `datacenterId` `datacenterName` `overall` `uncheckedCount` `items` `arraySideKeys` `arraySideLastSampleAt` `judgedAt`

| 필드 | 뜻 |
|---|---|
| `overall` | 종합 — `ok` / `warn` / `bad` / `unknown`. **`unknown`(확인 불가)은 정상이 아닙니다**(기준 없음 · 표본 없음 · 짝 없음) |
| `uncheckedCount` | 확인 불가 항목 수(정상 판정이어도 0 이 아닐 수 있습니다 — '정상(일부 미확인)') |
| `items` | 항목별 상태 객체 — 스위치 측 `imbalance`(디렉터 편중) `fabric`(팹 비대칭) `portSat`(회선 포화) `collect`(수집 상태) + 어레이 측 `dirBusy` `resp` `queue` `cpu` `compare`. 값은 `ok` / `warn` / `bad` / `unknown` / `na`(해당 없음) |
| `arraySideKeys` `arraySideLastSampleAt` | 어레이가 스스로 보고한 값이 붙은 항목 키 목록과 그 마지막 표본 시각(없으면 빈 배열 · null) |
| `judgedAt` | 판정 시각(epoch ms) |

`meta`: `summary`(정상 · 주의 · 이상 · 확인 불가 수) · `itemLabels`(항목 키 → 한글 라벨) · 상한.

> 기준값은 포탈 관리자가 '성능 점검 › 기준 설정' 에서 정한 것(벤더 문서 기본값 · 비우면 판정 안 함)이고, 응답에는 넣지 않습니다. 판정 함수는 포탈 화면 · 알림 · 월간 보고서와 **같은 하나**입니다.

---

### 7-11. `GET /objects/hosts` — ESXi 호스트 목록(v3.43.0)

분류 `objects` · 범위 적용 · 배열 · `?vcenterId=` 로 vCenter 하나만 고를 수 있습니다(키의 범위 밖이거나 없는 id 는 404 `unknown-vcenter`)

필드: `id` `vcenterId` `name` `cluster` `connectionState` `powerState` `version` `vendor` `model` `cpuModel` `serviceTag` `cpuSockets` `cpuCores` `cpuThreads` `memTotalMB` `cpuUsagePct` `memUsagePct` `vmCount` `usageUnknown` `bootTime`

| 필드 | 뜻 |
|---|---|
| `connectionState` `powerState` | vCenter 가 보고한 값 그대로(`CONNECTED` · `MAINTENANCE` · `DISCONNECTED` · `NOT_RESPONDING` …) |
| `cpuUsagePct` `memUsagePct` | 사용률 %. **끊긴 호스트(DISCONNECTED · NOT_RESPONDING)는 0 이 아니라 null** 입니다(Prometheus `/metrics` 와 같은 판정). 둘 중 하나라도 null 이면 `usageUnknown: true` |
| `serviceTag` `bootTime` | 하드웨어 서비스태그(없으면 null) · 부팅 시각(epoch ms) |

`meta`: 상한(`count` `truncated` `omitted` `limit`) · `usageUnknownCount` · `notCurrentVcenters`(수집이 멈춘 vCenter — 그 행은 마지막으로 읽은 값입니다) · `pendingVcenters`(첫 수집 중 — 행이 아직 없습니다). 이 두 표지는 7-12 ~ 7-17 · 7-19 에도 같습니다.

---

### 7-12. `GET /objects/vms` — VM 목록(v3.43.0, 쪽 나눔)

분류 `objects` · 범위 적용 · 배열 · `?vcenterId=` · **`?offset=` `?limit=`**(정수 · limit 1~5000 · **기본 1000**)

필드: `id` `vcenterId` `name` `instanceUuid` `powerState` `template` `guestOS` `cpuCount` `memMB` `storageGB` `host` `cluster` `ipAddresses` `toolsStatus` `cpuUsagePct` `memUsagePct` `snapshotCount`

| 필드 | 뜻 |
|---|---|
| `storageGB` | VM 이 데이터스토어에서 **차지한** 용량(실수집 `summary.storage.committed` — thin 디스크는 프로비저닝 크기보다 작습니다). **null 이면 읽지 못한 것**(`/inventory/summary` 의 `vmStorageUnknown` 과 같은 판정) |
| `template` | 템플릿 여부. REST 폴백으로 수집한 VM 처럼 **모르면 null**(false 가 아닙니다) |
| `ipAddresses` | 보고된 IP(최대 32개). **null = IP 목록 자체를 읽지 못함 · `[]` = vCenter 가 보고한 IP 가 없음**(전원 꺼짐 · VMware Tools 미실행 VM 도 `[]` 입니다 — 'IP 가 없는 VM' 이라는 뜻이 아닙니다) |
| `instanceUuid` | vCenter 안에서 유일한 VM 식별자(CMDB 대조용 — 없으면 null) |

메모 · 태그 · 폴더 · 구성 세부는 싣지 않습니다(자유 글 · 내부 모양).

쪽 나눔 — 행은 **`id` 순**이고 `meta` 가 다음 쪽을 알려 줍니다(목 데이터 실측):

```json
"meta": { "count": 2, "total": 5991, "offset": 2, "limit": 2, "truncated": true, "omitted": 5987, "nextOffset": 4,
          "snapshotAt": 1795647573882, "scopedToVcenters": null, "vcenterId": null }
```

- `truncated: true` 면 `offset=nextOffset` 으로 다음 쪽을 받습니다. 마지막 쪽은 `nextOffset: null` · `omitted: 0`.
- ⚠ 쪽 사이에 **`snapshotAt` 이 바뀌면**(포탈이 새로 수집함) 순서가 밀릴 수 있습니다 — 처음부터 다시 받으세요.
- 형식이 틀리면(`limit=0` · `limit=abc` · `offset=-1`) 조용히 기본값으로 바꾸지 않고 **400 `bad-query`**(`field` 가 어느 인자인지) 입니다.

---

### 7-13. `GET /objects/networks` — 가상화 네트워크(포트그룹)(v3.43.0)

분류 `objects` · 범위 적용 · 배열 · `?vcenterId=`

필드: `id` `vcenterId` `name` `type` `vlanId` `hostCount` `vmCount` — `vlanId` 는 수(없으면 null).

> ⚠ **운영 수집(vCenter SOAP)은 지금 VLAN · 연결 호스트/VM 수를 읽지 않아 `vlanId` · `hostCount` · `vmCount` 가 null 입니다**(포트그룹마다 참조 배열을 받아야 해 매 주기 응답이 커지므로 측정 전에는 넣지 않았습니다). 값이 들어찬 예시는 목 데이터에만 해당합니다.

---

### 7-14. `GET /objects/clusters` — 클러스터(v3.43.0)

분류 `objects` · 범위 적용 · 배열 · `?vcenterId=` · 특수 기능 '클러스터 HA·DRS 점검' 과 **같은 행**입니다

필드: `vcenterId` `name` `ref` `vcDatacenter` `sameName` `hosts` `hostsDisconnected` `collected` `collectedAt` `haEnabled` `drsEnabled` `drsBehavior` `evcMode` `rulesTotal` `severity` `findings`

| 필드 | 뜻 |
|---|---|
| `ref` `vcDatacenter` `sameName` | 클러스터 moref · vSphere 데이터센터 이름(모르면 null) · 같은 vCenter 의 같은 이름 행 수 — **2 이상이면 이름만으로 구분할 수 없습니다** |
| `collected` `collectedAt` | 클러스터 구성을 읽었는가 · 읽은 시각. **`collected: false` 면 HA · DRS · EVC 는 false 가 아니라 null** |
| `evcMode` | EVC 모드 키. **`''` = EVC 꺼짐 · null = 구성을 못 읽음** |
| `severity` `findings` | 점검 결과 중 가장 높은 등급(없으면 null) · 발견 건수(구성을 못 읽은 클러스터는 0 이 아니라 null) |

`meta.notCollected` = 구성을 아직 못 읽은 클러스터 수.

---

### 7-15. `GET /compliance/licenses` — vCenter 라이선스 만료(v3.43.0)

분류 `compliance` · 범위 적용 · 배열 · `?vcenterId=` · 특수 기능 '라이선스 만료일 확인' 과 **같은 판정 함수**(`corelicense/analyze.js vcenterLicenseRows`)

필드: `vcenterId` `name` `family` `edition` `product` `productVersion` `total` `used` `expires` `status` `daysLeft`

- **라이선스 키 값은 주지 않습니다**(테스트가 응답 본문에 키 문자열이 없음을 고정합니다).
- `expires` 는 날짜(`YYYY-MM-DD` — 무기한이면 null), `daysLeft` 는 남은 일수(무기한이면 null).
- `status`: `expired`(만료) · `expiring`(90일 이내) · `ok` · `perpetual`(무기한). `family`: `VCF` · `VVF` · `NSX` · `Horizon` · `vSAN` · `vCenter` · `Tanzu` · `ESXi(vSphere)` · `기타`.
- `name` 은 라이선스 이름(없으면 에디션). 둘 다 못 읽으면 null 입니다.
- **NSX · Horizon 라이선스는 이 경로에 없습니다.**
- `meta.vcentersUnreadList`: 라이선스를 읽지 못한 vCenter 와 까닭(`why` — `failed` · `unreachable` · `pending` · `maintenance` · `disabled` · `not-read`). 그 vCenter 의 행이 없는 것은 **0 개가 아니라 모르는 것**입니다. 오류 원문은 싣지 않습니다.
- `meta.notCurrentVcenters`: 점검중 · 접속 실패 이월 vCenter 의 라이선스 행은 **마지막으로 읽은 값**입니다.

---

### 7-16. `GET /compliance/snapshots` — 스냅샷이 있는 VM(v3.43.0)

분류 `compliance` · 범위 적용 · 배열 · `?vcenterId=` · 특수 기능 '스냅샷 있는 VM' 과 **같은 판정**(`snaphist/view.js snapshotToolView` · 최대 20초 전 값 — 보류 · 기준 설정 변경은 그 안에 반영)

필드: `vmId` `vcenterId` `vmName` `cluster` `host` `powerState` `template` `snapshotCount` `sizeGB` `oldestAt` `ageDays` `band` `judged` `skip` `overAge` `overCount` `overSize` `consolidationNeeded` `stale`

| 필드 | 뜻 |
|---|---|
| `sizeGB` `oldestAt` `ageDays` | 스냅샷 크기(못 읽으면 null) · 가장 오래된 스냅샷 시각 · 지난 일수 |
| `band` | 나이 구간 — `new`(기준 일수 미만) · `d7`(기준 이상 · 30일 미만) · `d30`(30~90일) · `d90`(90일 이상) · `unk`(생성일 모름) · `skip`(판정 안 함) |
| `judged` `skip` | 판정했는가 · 안 했으면 까닭(`template` · `exception` · `hold` · `no-settings`) |
| `overAge` `overCount` `overSize` | 기준(포탈 'VM 구성 점검' 설정) 초과 여부. **`judged: false` 면 null**이고, 판정했어도 **그 값(생성일 · 크기)을 못 읽었으면 null** 입니다(false = '초과 아님' 으로 읽히지 않게) |

`meta.thresholds`(나이 · 개수 · 크기 기준) · `meta.snapshotUnknownVms` — 스냅샷 개수를 못 읽은 VM 은 행이 없습니다(**스냅샷이 없다는 뜻이 아닙니다**). 스냅샷 이름 · 설명(자유 글)은 싣지 않습니다.

---

### 7-17. `GET /backup/summary` — 법인(vCenter)별 백업 집계(v3.43.0)

분류 `backup` · 범위 적용 · 배열 · `?vcenterId=` · Backup › Summary 의 법인 줄과 **같은 집계**(전원 전체 · 템플릿 · vCLS 제외 · 최대 60초 전 값)

필드: `vcenterId` `name` `inventoryUnknown` `vms` `poweredOn` `backedUp` `policy` `policyUnknown` `unprotected` `unverified` `rpo` `results24h` `success7d` `running` `lastSuccessAt` `nextRunAt` `veeamState` `veeamTruncated` `veeamServers` `veeamFailed` `veeamStale` `bareosUnknown`

| 필드 | 뜻 |
|---|---|
| `inventoryUnknown` | 그 vCenter 의 VM 목록이 없다(첫 수집 중 · 엣지 보고 대기 — VM 이 0대인 vCenter 도 여기에 듭니다: Backup › Summary 와 같은 판정). **true 면 아래 수 · 정책 · RPO · 결과가 전부 null** 입니다 |
| `policy` | 사람이 정한 백업 방식별 VM 수 `{veeam, bareos, ssh, none, check}`(`check` = 확인 필요). **방식 표시를 하나도 못 읽었으면 null**(0 이 아닙니다) |
| `backedUp` | `veeam + bareos + ssh`(`policy` 가 null 이면 null) |
| `unprotected` `unverified` | 백업하기로 했는데 성공한 백업이 한 번도 없다고 확인된 VM · '백업 안 함' 이 아닌데 결과를 모르는 VM |
| `rpo` | `{d1, d3, d7}` 각각 `{ok, miss, unknown}` — 그 기간 안에 성공한 백업이 있는가(백업 안 함 VM 은 세지 않음) |
| `results24h` `success7d` | 최근 24시간에 끝난 마지막 결과 `{ok, warn, fail}` — **Veeam · Bareos 결과를 각각 셉니다**(한 VM 이 둘 다 있으면 두 번) · 최근 7일 `{veeam:{ok,bad}, bareos:{ok,bad}}` |
| `veeamState` `veeamTruncated` | Veeam 쪽을 아는 정도 — `ok`(실패 · 대기 · 낡음 · 잘림 없이 다 읽음) · `partial`(일부만) · `unlinked`(연동 없음 — Veeam '없음' 확정) · 모르는 까닭 `veeam-failed` · `veeam-pending` · `no-inventory` · `registry-unreadable` · `unknown`. **`ok` · `unlinked` 가 아니면 Veeam 몫(results24h · success7d.veeam · running)은 일부이거나 모릅니다.** `veeamTruncated` = Veeam 결과 목록이 상한에서 잘렸다 |
| `lastSuccessAt` `nextRunAt` | 마지막 성공 · 다음 예정(epoch ms · 모르면 null) |
| `veeamServers` `veeamFailed` `veeamStale` `bareosUnknown` | 연동 Veeam 서버 수 · 조회 실패 · 오래된 결과(Veeam 등록부를 못 읽었으면 셋 다 null — `meta.registryUnreadable`) · Bareos 결과를 모르는 법인 |

VM 이름 · 잡 이름은 싣지 않습니다. `meta.marksUnreadable`(백업 방식 표시 파일) · `registryUnreadable`(Veeam 등록부)이 true 면 위의 null 이 그 까닭입니다.

---

### 7-18. `GET /resources/power` — 전체 소비 전력 합(v3.43.0)

분류 `resources` · **범위 적용 안 함(범위 지정 키는 403 `needs-full-scope`)** · 단건 · Overview 카드 · '전체 소비 전력' 과 **같은 합**(최대 20초 전 값)

필드: `totalWatts` `servers` `network` `storage`

- `servers` = `{watts, measured, devices, unread, ome, excludedVcenter}` · `network` = `{watts, measured, partial, devices, unread, stale, outputOnly}` · `storage` = `{watts, measured, partial, devices, unsupported, unread, stale, noTime}`.
- ⚠ **읽은 장비가 하나도 없는 원천의 `watts` 와, 어느 원천도 못 읽었을 때의 `totalWatts` 는 0 이 아니라 null** 입니다(화면은 같은 경우 '—'). 측정한 0 W 는 값입니다.
- `watts` 는 측정 장비(`measured`)와 **일부 PSU 만 읽은 장비(`partial`)의 합**이라 partial 이 있으면 실제보다 작습니다. 못 읽음(`unread`) · 낡음(`stale`) · 시각 없음(`noTime` — 스토리지만, 네트워크는 시각 없음을 낡음으로 셉니다) · 전력 미지원(`unsupported`) 장비는 합에서 빠집니다.
- 서버: `devices` 는 서버 분석에 등록된 대수(OME 콘솔 제외 · 모르면 null)이고 `measured` 에는 OME 로 읽은 장비(`ome`)가 들어가 `devices` 보다 클 수 있습니다. `excludedVcenter` 는 vCenter 추정 전력이라 합에서 뺀 호스트 수입니다.
- `meta.errors` 는 실패한 원천의 **이름만**(`true`) — 오류 원문은 싣지 않습니다. `meta.unit: "watts"`.

---

### 7-19. `GET /resources/gpu` — GPU 장착 호스트(v3.43.0)

분류 `resources` · 범위 적용 · 배열 · `?vcenterId=` · 'GPU 인벤토리' 화면과 **같은 행**

필드: `hostId` `host` `vcenterId` `cluster` `gpuCount` `model` `memGB` `mode` `utilPct` `utilSource` `assignedVms` `allocPct` `memUsedPct` `tempC`

- `utilPct` 가 null 이면 사용률을 읽지 못한 것입니다(`utilSource` = 출처 `esxi` · `guest`). 패스스루 GPU 는 ESXi 가 사용률을 보지 못합니다.
- 할당 VM **이름**은 싣지 않습니다(개수 `assignedVms` 만).

---

### 7-20. `GET /jobs/backup` — 백업 대상 목록(v3.141.0, 쪽 나눔)

분류 `jobs` · 범위 적용 · 배열 · `?vcenterId=` `?offset=` `?limit=`(1~5000 · 기본 1000) · id 순서

포탈이 관리하는 **Bareos 대상**만 있습니다(Veeam 잡은 없습니다). **`id` 가 그대로 `POST /actions/backup-jobs/{id}/run` 의 `{id}`** 입니다(§8-1).

필드: `id` `vcenterId` `vmId` `vmName` `enabled` `demo` `level` `running` `lastRunAt` `lastResult` `lastSuccessAt`

| 필드 | 뜻 |
|---|---|
| `enabled` | 꺼진 대상은 실행을 요청해도 409 `not-runnable` 입니다 |
| `demo` | 시험용 대상 — 실제로 백업되지 않습니다 |
| `running` | 지금 돌거나 Director 에서 순서를 기다리는가. 포탈이 보낸 실행은 끝을 볼 때까지 `true` 입니다(이때 실행 요청은 409 `already-running`). Bareos 스케줄이 돌린 실행은 포탈이 주기적으로 대조해 알아내므로 그만큼 늦게 보입니다(기본 설정에서 약 10분). **`null` 은 모름** — 대조가 오래 끊겼거나(기본 설정에서 30분 — Director 연결 실패 · 포탈 재시작 직후), 직전에 보낸 실행의 결과를 모르거나, 다른 요청(실행 · 취소 · 삭제)이 처리 중일 때 |
| `lastRunAt` `lastResult` | 마지막으로 끝난 실행의 시각과 결과 — `ok` · `warning`(경고와 함께 완료) · `failed` · `canceled`. 지금 도는 실행이 있어도 그 앞에 끝난 실행의 값입니다. Director 와 끊긴 동안에는 끊기기 전 값에 머뭅니다. 둘 다 `null` 이면 끝난 실행 기록이 없습니다 |
| `lastSuccessAt` | 마지막으로 복원 지점이 생긴 시각(`ok` · `warning`) |

---

### 7-21. `GET /jobs/vm-clone` — VM 복제 잡 목록(v3.141.0, 쪽 나눔)

분류 `jobs` · 범위 적용 · 배열 · 인자는 7-20 과 같음 · **`id` 가 그대로 `POST /actions/vm-clone-jobs/{id}/run` 의 `{id}`** 입니다.

필드: `id` `vcenterId` `vmId` `vmName` `enabled` `demo` `destType` `keep` `running` `lastRunAt` `lastResult` `lastSuccessAt` `resultKnown` `reportedAt`

| 필드 | 뜻 |
|---|---|
| `destType` `keep` | 저장 종류 `nfs` · `datastore`(위치 이름은 주지 않습니다) · 보존 개수 |
| `demo` | 데모 모드에서 만든 시험용 잡 — 실제 환경에서는 요청이 접수 · 승인돼도 실행하지 않고 `skipped` 로 남습니다 |
| `running` | 지금 돌거나, 실행 순서를 기다리거나, 담당 엣지로 보내 둔 상태인가(이때 실행 요청은 409 `already-running`). **`null` 은 모름** — 담당 엣지의 보고가 3분 넘게 없거나, 담당 엣지가 정해지지 않은 vCenter(이때는 승인해도 실행하지 못합니다) |
| `lastResult` | `ok` · `failed` · `skipped`(실행하지 않고 건너뜀) · `interrupted`(포탈 재시작으로 중단) |
| `resultKnown` `reportedAt` | 법인 엣지가 돌리는 잡은 엣지가 보고한 만큼만 압니다. **`resultKnown: false` 면 마지막 실행 · 결과의 `null` 은 ‘돈 적 없음’ 이 아니라 모름** 입니다. `reportedAt` 은 엣지가 마지막으로 보고한 시각(포탈이 직접 돌리면 `null`). 실행을 엣지에서 포탈로 옮긴 잡은 옮기기 전 기록이 포탈에 없습니다 |

두 경로 모두 `meta.unregisteredVcenterJobs` 는 등록이 풀린 vCenter 의 잡이라 뺀 수입니다(실행을 요청할 수 없습니다). 목록에 있어도 그 vCenter 가 키의 **쓰기 범위** 밖이면 실행 요청은 403 입니다.
지금 접수될지는 실행 요청에 `?dryRun=1` 을 붙여 확인합니다. Bareos 스케줄이 돌리는 중(`running: true`)이라도 백업 실행 요청은 접수됩니다 — 겹치지 않게 하려면 이 값을 먼저 보세요. 원장을 읽지 못하면 빈 목록이 아니라 503 `registry-unreadable` 입니다.

---

## 8. 범위(scope)와 403

키에 vCenter 범위를 지정하면:

- **범위가 있는 자원**(인벤토리·데이터스토어·알람 · v3.43.0 의 자원 목록 · 라이선스 · 스냅샷 · 백업 · GPU) → 그 vCenter 것만 나오고
  `meta.scopedToVcenters` 에 개수가 찍힙니다.
- **범위가 없는 자원**(`/capacity/storage`·`/capacity/storage-growth`·`/faults/parts`·`/san-storage/*`·`/resources/power`) → **403 `needs-full-scope`**

```json
{
  "ok": false, "error": "needs-full-scope", "code": "needs-full-scope",
  "reason": "이 경로는 vCenter 범위로 나눌 수 없는 자원입니다 — 범위를 지정하지 않은(전체) 키만 조회할 수 있습니다.",
  "endpoint": "/capacity/storage"
}
```

**왜 빈 목록을 주지 않고 거절하나**: 스토리지 장비에는 vCenter 귀속이 없어 범위와 교집합할
수 없습니다. 빈 목록을 주면 **'장비 0대' 라는 거짓**이 되고, 전량을 주면 범위를 어깁니다.
그래서 "할 수 없다" 고 말합니다. 포탈 내부 화면도 같은 이유로 같은 정책입니다.

> ⚠ **키 범위의 vCenter id 오타** — 범위의 id 가 **전부** 등록돼 있지 않으면 403 `scope-empty`(v2.601) 이고,
> **일부만** 없으면 200 + `meta.scopeUnknownVcenters`(없는 id 수) 입니다. (v3.43.0 정정: 이 절은 v2.601 이전의
> '조용히 0건' 동작을 그대로 적고 있었습니다.) 연동 첫 호출에서 `GET /api/v1/inventory/vcenters` 로 **실제 id 를 확인**하세요.
>
> ⚠ **`?vcenterId=` 쿼리**(v3.43.0 목록 경로) — 키의 범위 밖 vCenter 와 없는 id 는 **같은 404 `unknown-vcenter`** 입니다
> (응답이 글자까지 같아 범위 밖 vCenter 가 있는지 알 수 없게 했습니다).

---

## 8-1. 쓰기 동작(v3.140.0)

키마다 **고른 동작만** 열립니다(거부 기본값). 지금까지 발급한 키는 모두 조회 전용이고, 관리자가 켜기 전에는 쓰기 경로가 전부 403 `action-denied` 입니다.

| 동작 | 경로 | 방식 | 대상 범위 |
|---|---|---|---|
| 알람 음소거 걸기 | `POST /actions/alarm-mutes` | 바로(200) | 쓰기 범위의 vCenter · 기한 1~7일(필수 — 지나면 스스로 풀림) |
| 알람 음소거 풀기 | `DELETE /actions/alarm-mutes/{id}` | 바로(200) | 이 키가 건 것만 |
| 이슈 등록 | `POST /actions/issues` | 바로(200) | 쓰기 범위의 vCenter · 작성자는 ‘연동 키: 이름’ |
| Ping 지금 점검 | `POST /actions/ping-check` | 바로(200) | 조회 범위가 전체인 키만 · 포탈 전체에서 1분에 한 번 |
| 백업 지금 실행 | `POST /actions/backup-jobs/{id}/run` | **승인 뒤**(202) | 이미 등록된 잡만 |
| VM 복제 지금 실행 | `POST /actions/vm-clone-jobs/{id}/run` | **승인 뒤**(202) | 이미 등록된 잡만 |

복원 · VM 생성 · 전원 · 긴급중단 · 원격 명령 · 설정 · 계정 · 키 · 백업 대상 등록/삭제는 **열지 않습니다**.

### 켜는 데 필요한 것

설정 › 보안 › 연동 키 › ‘쓰기 동작’. 켜거나 **늘리는** 저장(동작 · 쓰기 범위 · 출처 IP · 만료 연장 · 상한 · 조회 범위를 전체로)에는 설정 소유자의 **본인 OTP** 가 필요하고, 줄이기 · 끄기 · 폐기에는 묻지 않습니다.

| 항목 | 규칙 |
|---|---|
| 쓰기 범위 | 조회 범위 안에서만. **고르지 않으면 아무것도 쓸 수 없습니다**(조회 범위의 ‘비우면 전체’ 와 반대) |
| 만료일 | 필수 · 최대 90일 |
| 출처 IP | 필수 · IPv4 주소 또는 대역(`/8` 이상 좁게) · 최대 20개. 밖에서 오면 403 `source-ip-denied`. **조회에는 걸지 않습니다** |
| 쓰기 분당 상한 | 기본 10 · 최대 60. 조회 상한과 따로 셉니다 |

> ⚠ 포탈 앞에 프록시(로드밸런서)가 있으면 출처 IP 는 포탈이 신뢰하도록 설정된 프록시 기준으로 정해집니다. `GET /actions` 의 `caller.ip` 가 포탈이 본 값이니 등록하기 전에 확인하세요.

### 요청 규약

```bash
curl -X POST https://portal.example/api/v1/actions/alarm-mutes \
  -H "X-Api-Key: dvcapi_…" -H "Content-Type: application/json" \
  -H "Idempotency-Key: 5f0c9f0e-mute-0001" \
  -d '{"vcenterId":"vc-us-east","entityType":"host","message":"Host memory usage 97%","days":3}'
```

1. **`Idempotency-Key`(8~64자)는 모든 쓰기에 필수**입니다. 같은 값 · 같은 내용은 24시간 동안 한 번만 실행하고 첫 결과를 `meta.replayed: true` 로 다시 줍니다. 내용이 다르면 409 `idempotency-conflict`.
   같은 규칙의 음소거는 풀었다 다시 걸어도 `id` 가 같습니다. `id` 를 그대로 `Idempotency-Key` 로 쓰면 두 번째 풀기는 재전송으로 처리돼 풀리지 않으니 요청마다 새 값을 만드세요.
   실행하지 않은 거절(400 · 403 · 404 · 409 · 429)은 기록하지 않으므로 고친 뒤 같은 값으로 다시 보내도 됩니다.
2. **`?dryRun=1`** 은 판정만 합니다(실행 · 접수 없음). `wouldDo`: `execute` · `approval` · `replay` · `refuse`. 오타(`?dryrun=1` · `?dryRun=true` · 두 번 적음)는 400 입니다 — 조용히 실행하지 않습니다. `dryRun` 에도 `Idempotency-Key` 가 필요합니다(그 값이 이미 쓰였는지까지 판정합니다).
3. 본문에 모르는 칸이 있으면 400 `bad-body` 이고 `field` 가 어느 칸인지 밝힙니다. 본문은 `Content-Type: application/json` 이어야 합니다.
4. **500 과 409 `idempotency-unknown` 은 실행됐을 수 있습니다.** 결과를 확인하기 전에 새 값으로 다시 보내지 마세요.
5. `GET /actions` 는 이 키가 할 수 있는 동작 · 쓰기 범위 · 만료 · 포탈이 본 출처 IP 를 돌려줍니다. **출처 IP 는 쓰기 요청에서만** 대조하므로 이 조회가 된다고 쓰기도 되는 것은 아닙니다.

### 승인 뒤 실행하는 동작

```json
{ "ok": true, "apiVersion": "v1", "endpoint": "/actions/backup-jobs/{id}/run", "generatedAt": 1798241781958,
  "action": "backup-jobs.run",
  "request": { "id": "req_5BcdSHyTcQBe", "state": "pending", "expiresAt": 1798328181957 },
  "meta": { "note": "포탈 관리자의 승인을 기다립니다", "replayed": false } }
```

포탈 관리자가 운영 작업 › **연동 요청 승인**(설정 소유자는 설정 › 연동 키 › 승인 대기에서도)에서 승인해야 실행되고, 접수 뒤 **24시간** 안에 답이 없으면 만료됩니다(실행하지 않음). 같은 잡의 대기는 한 건입니다(409 `already-pending`).
승인 순간에 사전 점검을 한 번 더 하므로, 그 사이 키가 폐기 · 축소됐거나 잡이 꺼졌으면 승인해도 돌지 않습니다. 상태는 `GET /actions/requests/{id}` 로 봅니다(이 키가 보낸 것만).
접수 뒤 잡 설정(저장 위치 · 보존 개수 · 백업 레벨 등)이 바뀌면 바로 돌지 않고 승인자에게 바뀐 값을 먼저 보입니다.

> 잡 `id` 는 `GET /jobs/backup` · `GET /jobs/vm-clone` 에서 얻습니다(v3.141.0 — 키에 분류 `jobs` 를 켜야 합니다).

| `state` | 뜻 |
|---|---|
| `pending` | 승인을 기다림 |
| `approved` | 승인돼 실행을 보냄. `resultUnknown: true` 면 결과를 받지 못한 것 — **실패가 아닙니다**(늦은 보고가 7일 안에 오면 `done` · `failed` 로 바뀝니다). 실행을 맡은 법인 엣지가 v3.140.0 보다 낮으면 복제 결과를 구분할 수 없어 하루 뒤 이 상태가 됩니다 |
| `done` · `failed` | 끝남 · 실패(내부 오류 원문은 싣지 않습니다) |
| `rejected` · `expired` | 거절 · 만료 — 실행하지 않음 |

### 쓰기의 오류 코드

| HTTP | `code` | 뜻 |
|---|---|---|
| 400 | `bad-body` · `bad-query` · `idempotency-required` | 본문 · 쿼리 형식 오류, `Idempotency-Key` 없음 |
| 403 | `source-ip-denied` · `action-denied` · `write-scope-denied` | 출처 IP 밖 · 이 키에 없는 동작 · 쓰기 범위 밖 |
| 404 | `unknown-target` | 없는 대상과 조회 범위 밖을 구분하지 않습니다 |
| 409 | `idempotency-conflict` · `idempotency-unknown` · `already-pending` · `already-running` · `not-runnable` · `busy` · `limit` · `conflict` | 위 설명. `limit` 은 키마다 걸어 둘 수 있는 음소거(200개) · 이슈 미처리 상한 |
| 429 | `rate-limited` · `too-soon` | 쓰기 분당 상한 · Ping 점검 1분 간격. `Retry-After` 초 뒤 |
| 503 | `unavailable` | 쓰기 저장소를 열 수 없음 · 포탈이 백업 설정을 읽지 못함 — 실행(접수)하지 않았습니다. 잠시 뒤 재시도 |

거절된 것까지 모든 쓰기 요청이 포탈의 ‘쓰기 기록’(90일)과 감사 로그에 남습니다. 감사 로그의 같은 키 · 같은 사유 거절은 1분에 한 줄로 접고 접은 수를 적습니다. ‘쓰기 기록’ 에서는 분당 상한 초과(429)만 그렇게 접습니다. JSON 으로 읽히지 않는 본문은 키를 확인하기 전에 거절되므로 기록되지 않습니다.
이슈 등록의 `result.persist`(`pending` · `failed`)는 디스크 저장이 아직 확인되지 않았다는 표시이고, 있을 때만 옵니다.

---

## 9. 오류 코드

**사유마다 조치가 다르므로 한 문구로 덮지 않습니다.** `code` 로 분기하세요.

| HTTP | `code` | 뜻 | 조치 |
|---|---|---|---|
| 401 | `missing-key` | `X-Api-Key` 헤더가 없음 | 헤더를 넣으세요 |
| 401 | `unknown-key` | 서버가 모르는 값(오타·삭제된 키) | 값을 확인하거나 재발급 |
| 401 | `revoked` | 폐기된 키 | **같은 값은 다시 살아나지 않습니다** — 새로 발급 |
| 401 | `expired` | 만료 | 관리자가 만료일을 늘리거나 재발급 |
| 403 | `no-groups` | 키에 허용 분류가 **하나도 없음** | 관리자가 분류를 켜야 합니다 |
| 403 | `group-denied` | 그 경로의 분류가 이 키에 없음 | 관리자가 그 분류를 켜야 합니다 |
| 403 | `needs-full-scope` | 범위로 나눌 수 없는 자원(§8) | 범위 없는 키를 쓰거나 그 경로를 포기 |
| 403 | `scope-empty` | 키의 vCenter 범위가 전부 등록되지 않은(삭제된) vCenter 다(v2.601) — 일부만 없으면 200 + `meta.scopeUnknownVcenters` | 설정 › 연동 키에서 범위를 고친다 |
| 400 | `bad-query` | 쿼리 인자 형식 오류(v3.43.0 — `offset` · `limit` 은 정수만, `vcenterId` 는 200자 이하의 값 하나). `field` 가 어느 인자인지 밝힙니다(`offset` · `limit` · `vcenterId`) | 인자를 고쳐 다시 |
| 404 | `unknown-endpoint` | 공개되지 않은 경로 | `GET /api/v1/` 로 목록 확인 |
| 404 | `unknown-vcenter` | `?vcenterId` 가 키의 범위 밖이거나 없는 id(v3.43.0 — 둘을 구분하지 않습니다) | `GET /api/v1/inventory/vcenters` 로 id 확인 |
| 429 | `rate-limited` | 분당 상한 초과 | `Retry-After` 초 뒤 재시도 |
| 503 | `not-collected` | 첫 수집 미완료 | **잠시 뒤 재시도**(장애가 아닙니다) |
| 503 | `unavailable` | 그 기능 모듈을 불러올 수 없음 | 포탈 관리자에게 문의 |
| 503 | `registry-unreadable` | 잡 원장 파일을 읽지 못함(v3.141.0 — `/jobs/*`). **잡이 없다는 뜻이 아닙니다** | 자주 재시도하지 말고 포탈 관리자에게 문의 |
| 500 | `internal` | 포탈 내부 오류(버그). `reason` 은 일반 문구(‘내부 오류 — 요청 id …’)이고 예외 원문은 싣지 않습니다 — 원문은 포탈 서버 로그에만 남습니다 | 응답의 `requestId`(= `X-Request-Id` 헤더)와 시각을 포탈 관리자에게 — 재시도해도 같을 수 있습니다 |

실패 응답 형태(실측):

```json
{ "ok": false, "error": "missing-key", "code": "missing-key",
  "reason": "X-Api-Key 헤더가 없습니다. 설정 › 연동 키에서 발급한 값을 넣으세요." }
```

> ⚠ 같은 인자를 여러 번 주거나(`?vcenterId=a&vcenterId=b`) 객체 모양(`?limit[a]=1`)으로 주면 400 `bad-query` 입니다(v3.43.0) — 마지막 값 · 기본값으로 바꾸지 않습니다. 인자가 1,000개를 넘어 뒤쪽 인자가 해석되지 않은 경우도 400 입니다. 그 경로가 받지 않는 인자는 보지 않습니다.
> ⚠ **`no-groups` 는 401 이 아니라 403 입니다.** 키 자체는 유효하고 인가가 비어 있는
> 상태입니다 — 401 로 처리하면 멀쩡한 키를 재발급하게 됩니다.
> ⚠ **404 는 경로 목록을 알려주지 않습니다**(열거 단서가 되므로). 목록은 카탈로그(`GET /api/v1/`)
> 에서만 나오고, 거기서는 이미 키가 검증된 상태입니다.

---

## 10. 상한 · 응답 헤더

```
Cache-Control: no-store
X-RateLimit-Limit: 120
X-RateLimit-Remaining: 99
```

| 항목 | 값 |
|---|---|
| 분당 상한 | 키마다 설정(기본 **120**). 창은 60초이고 서버 재시작 시 초기화됩니다 |
| 목록 상한 | **5,000행**. 넘치면 `meta.truncated: true` · `meta.omitted` |
| 초과 시 | `429` + `Retry-After: <초>` |

> ⚠ 레이트리밋은 **인메모리**입니다. 남용 방지가 목적이고 과금 정산용이 아닙니다.

---

## 11. 운영 연동 절차 (권장)

1. 관리자가 키를 발급하고 **분류를 최소로** 켭니다(나중에 늘리는 편이 안전합니다).
2. 연동 담당자가 `GET /api/v1/` 로 **쓸 수 있는 것**을 확인합니다.
3. `GET /api/v1/openapi.json` 으로 클라이언트를 생성하거나 스키마를 고정합니다.
4. `GET /api/v1/inventory/vcenters` 로 **실제 vCenter id** 를 확인합니다(범위를 쓸 경우).
5. 폴링 주기는 포탈의 수집 주기(`/inventory/collection` 의 `intervalMs`)**보다 짧게 잡지
   마세요** — 같은 스냅샷을 반복해서 받게 됩니다.
6. 만료일을 두고, 담당자 변경 시 **폐기 후 재발급**합니다(폐기는 즉시 401 이 됩니다).

### 최소 예제 (Node)

```js
const BASE = 'https://portal.example/api/v1';
const KEY = process.env.DVC_API_KEY;              // 소스에 박지 마세요

async function get(path) {
  const res = await fetch(BASE + path, { headers: { 'X-Api-Key': KEY } });
  const body = await res.json();
  if (!res.ok) {
    if (body.code === 'not-collected') return null;     // 장애가 아니라 '아직'
    if (res.status === 429) throw new Error(`상한 초과 — ${res.headers.get('Retry-After')}초 뒤`);
    throw new Error(`${res.status} ${body.code}: ${body.reason}`);
  }
  if (body.meta?.truncated) console.warn(`잘렸습니다: ${body.meta.omitted}건 누락`);
  return body;
}

const sum = await get('/inventory/summary');
// ⚠ null 을 0 으로 바꾸지 마세요 — '읽지 못함' 과 '0' 은 다릅니다.
const usedPct = sum.data.memTotalMB ? (sum.data.memUsedMB / sum.data.memTotalMB) * 100 : null;
```

---

## 12. 자주 하는 실수

| 실수 | 결과 | 바르게 |
|---|---|---|
| `null` 을 `0` 으로 치환 | '사용량 0'·'부하 없음' 이라는 **거짓 지표** | `null` 을 그대로 두고 '확인 불가' 로 표시 |
| `truncated` 무시 | 5,000행에서 잘린 것을 전체로 보고 | `meta.truncated`·`meta.omitted` 확인 |
| `503 not-collected` 를 장애로 알림 | 재시작 직후마다 오경보 | 재시도하고, 계속되면 그때 알림 |
| `pending` 을 `unreachable` 과 합산 | 멀쩡한 첫 수집을 장애로 보고 | 따로 세기 |
| `status: connected` 만 보고 정상 판정 | 담당 엣지가 멈춘 위임 vCenter 의 **며칠 전 값**을 지금 값으로 표시 | 행 `stale`·`collectedAt` 확인 |
| vCenter `alarms: null` 을 0 으로 더함 | 경보를 조회하지 않은 법인을 '경보 없음' 으로 표시 | 합계에서 빼고 `alarmsUnknownCount` 밝히기 |
| `unknown`·`absent` 부품을 장애로 집계 | 정상 장비에 장애 수십 건 | `state` 세 갈래로 분리 |
| 응답을 CDN·프록시에 캐시 | **다른 키의 범위 데이터가 섞임** | `no-store` 존중 |
| 키를 쿼리스트링에 | 액세스 로그에 평문 잔존 | 헤더로만 |
| vCenter 범위에 오타 | 조용히 0건 | `/inventory/vcenters` 로 id 확인 |

---

## 13. 한계 · 확인하지 못한 것

정직하게 적습니다.

- **실제 외부 포탈이 이 API 를 소비하는 것은 아직 확인하지 못했습니다.** v2.562 시점까지
  확인한 것은 목 서버를 상대로 401·403·404·429·200 전 경로를 HTTP 로 돌린 것과,
  `/inventory/summary` 의 집계가 포탈 내부 `/summary` 와 **17항목 전부 일치**한다는 것입니다.
  첫 연동에서 `GET /api/v1/` 과 `openapi.json` 을 상대가 읽는지로 확인하십시오.
- **`/capacity/storage`·`/faults/parts` 의 실데이터 응답은 이 환경에 해당 장비가 없어
  빈 배열로만 확인했습니다.** 필드 계약은 테스트가 고정하지만, 실제 값이 들어찬 응답은
  운영 환경에서 처음 보게 됩니다.
- **레이트리밋은 프로세스 재시작으로 초기화**됩니다(인메모리).
- **v3.43.0 의 9개 경로도 목 데이터로만 확인했습니다**(범위 절단 · 쪽 나눔 · 내부 함수와의 행 수 대조 · 키 값 미노출은
  `server/test/publicApi3420.test.js` 가 고정). 특히 `/backup/summary`(Veeam · Bareos 실연동)와 `/resources/power`(iDRAC · CVP ·
  스토리지 전력)는 목 데이터에 실측 원천이 거의 없어(전력은 측정 장비 0대 — 그래서 `totalWatts: null`) **실제 값이 들어찬 응답은 운영에서 처음 봅니다.**
- 쓰기 동작(v3.140.0)과 잡 목록(v3.141.0)도 **목 데이터로만 확인했습니다** — 실제 vCenter · Bareos · 법인 엣지를 오가는 왕복은 운영에서 처음 봅니다.

---

## 관련 문서

- [API.md](API.md) — 전 엔드포인트 레퍼런스(자동 생성 — 개수는 그 문서 요약)
- [ARCHITECTURE.md](ARCHITECTURE.md) — 코드 지도와 데이터 흐름
- [SETTINGS.md](SETTINGS.md) — 설정 화면 42개 탭(연동 키는 §24)

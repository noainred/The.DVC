# API 레퍼런스 (전 엔드포인트)

> ⚙️ **이 파일은 `scripts/api-doc.mjs` 가 소스에서 생성합니다 — 직접 고치지 마세요.**
> 라우트를 추가·삭제하면 `node scripts/api-doc.mjs` 로 다시 만듭니다.
> 외부 포탈이 쓰는 **공개 API** 는 이 파일이 아니라 [API-PUBLIC.md](API-PUBLIC.md) 를 보세요.

## 이 문서를 읽는 법

- **게이트** 열은 그 경로에 실제로 걸린 인증·인가를 **마운트 수준과 라우터 수준까지 합쳐** 적습니다.
  선언 줄만 보면 보이지 않는 것들입니다(예: `/api/svcmon/*` 의 `requirePerm('svcmon')` 은
  `index.js` 의 마운트에 있고, `/api/capacity/*` 의 `adminOnly` 는 라우터의 `use()` 에 있습니다).
- `authMiddleware`·`requireEnrolled`·`auditMiddleware` 는 `/api/*` 대부분에 공통이라 열에서 생략했습니다.
  **생략은 "없다" 가 아닙니다** — 그룹 설명에 어느 경로가 그것을 타는지 적혀 있습니다.
- **게이트가 `—` 인 것이 곧 무방비라는 뜻은 아닙니다.** 토큰 게이트(`/api/collector`·`/api/central`)는
  라우터 미들웨어가 처리하고, 일부 라우트는 핸들러 안에서 직접 검사합니다(`fullScopeOnly` 같은
  헬퍼가 함수 안에 있는 경우). 정확한 판정은 항상 **파일:줄** 을 열어 확인하세요.
- **범위(scope)**: 조회 라우트는 `auth/scope.js scopedVcenterIds` 로 사용자의 vCenter 범위와
  교집합합니다. 범위 밖 단건은 **403 이 아니라 404**(존재 은닉)이고, 조회는 되지만 쓰기 범위
  밖이면 403 입니다. 자세한 규약은 `server/CLAUDE.md`.

## 요약

| 항목 | 값 |
|---|---|
| 엔드포인트 | **1961개** |
| 마운트 그룹 | 15개 |
| 라우트 파일 | 191개 |
| GET | 1017개 |
| POST | 653개 |
| PUT | 185개 |
| PATCH | 3개 |
| DELETE | 103개 |

| 그룹 | 엔드포인트 | 설명 |
|---|---:|---|
| [`/api/bm-events`](#apibmevents) | 1 | — |
| [`/api/collector`](#apicollector) | 36 | 엣지(수집 서버)가 **자기 데이터를 내주는** 경로. 수집 토큰(`X-Collector-Token`) 게이트이고 사용자 세션을 타지 않는다. |
| [`/api/capacity`](#apicapacity) | 3 | 리소스 적정성 진단. 라우터가 스스로 `adminOnly` 를 건다. |
| [`/api/insights`](#apiinsights) | 19 | FinOps·이상탐지·예측·토폴로지·ChatOps. 마운트에서 `requirePerm('insights')`. |
| [`/api/central`](#apicentral) | 90 | 엣지 → 중앙 **push·pull** 경로. 개별/공유 중앙 토큰 게이트이며 라우터 미들웨어가 토큰↔agent 일치를 강제한다. |
| [`/api/upgrade`](#apiupgrade) | 10 | 자동 업그레이드 제어(번들 수신·적용). |
| [`/api/remote`](#apiremote) | 20 | 원격 접속(HAProxy/SSH/RDP 중계). |
| [`/api/svcmon`](#apisvcmon) | 70 | 성능점검(서비스 모니터링). 마운트에서 `requirePerm('svcmon')` — v2.506 에 추가된 게이트다. |
| [`/api/admin`](#apiadmin) | 494 | 설정·관리. `authMiddleware + requireEnrolled + auditMiddleware` 뒤에 있고 대부분 `adminOnly`, 비밀을 다루는 것은 `requireSettingsOwner` 가 추가된다. |
| [`/api/auth`](#apiauth) | 11 | 로그인·OTP·`/me`. **로그인 전** 호출되므로 `requireEnrolled` 를 타지 않는다(내부 admin 라우트는 스스로 게이트한다). |
| [`/api/ping`](#apiping) | 16 | 네트워크 Ping 모니터링(조회=인증, 대상 관리=관리자). |
| [`/metrics`](#metrics) | 1 | Prometheus/OTel 익스포터(선택 토큰). |
| [`/api/v1`](#apiv1) | 31 | **외부 포탈용 공개 API**(v2.562). 전용 API 키(`X-Api-Key`)로 인증한다. 기본은 조회 전용이고 키마다 고른 쓰기 동작(`/api/v1/actions/*` — `publicapi/allowlist.js` ACTIONS)만 열린다. 상세는 [API-PUBLIC.md](API-PUBLIC.md). |
| [`/api`](#api) | 1157 | 포탈 화면이 쓰는 **주 조회·작업 API**. `authMiddleware + requireEnrolled` 뒤이고, `/tools/*` 는 `toolGate` 가 사용자별 도구 권한을 집행한다. |
| [`/dl`](#dl) | 2 | 중앙 업그레이드 소스(`versions.json` + 번들). **공개**다. |

---

## `/api/bm-events`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| POST | `/in/:secret` | — | [server/src/routes/bmEvents.js:25](../server/src/routes/bmEvents.js#L25) |

## `/api/collector`

엣지(수집 서버)가 **자기 데이터를 내주는** 경로. 수집 토큰(`X-Collector-Token`) 게이트이고 사용자 세션을 타지 않는다.

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/bm-hwlog` | `tokenFirst` | [server/src/routes/collector.js:354](../server/src/routes/collector.js#L354) |
| POST | `/bm-power` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:394](../server/src/routes/collector.js#L394) |
| GET | `/bm-usage` | — | [server/src/routes/collector.js:166](../server/src/routes/collector.js#L166) |
| GET | `/bm-usage/baseline` | `tokenFirst` | [server/src/routes/collector.js:322](../server/src/routes/collector.js#L322) |
| GET | `/bm-usage/capacity` | `tokenFirst` | [server/src/routes/collector.js:468](../server/src/routes/collector.js#L468) |
| GET | `/bm-usage/changes` | `tokenFirst` | [server/src/routes/collector.js:321](../server/src/routes/collector.js#L321) |
| GET | `/bm-usage/compare` | `tokenFirst` | [server/src/routes/collector.js:323](../server/src/routes/collector.js#L323) |
| GET | `/bm-usage/compare-series` | `tokenFirst` | [server/src/routes/collector.js:325](../server/src/routes/collector.js#L325) |
| GET | `/bm-usage/devices` | — | [server/src/routes/collector.js:204](../server/src/routes/collector.js#L204) |
| GET | `/bm-usage/focus` | `tokenFirst` | [server/src/routes/collector.js:301](../server/src/routes/collector.js#L301) |
| POST | `/bm-usage/focus` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:273](../server/src/routes/collector.js#L273) |
| POST | `/bm-usage/focus/stop` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:290](../server/src/routes/collector.js#L290) |
| GET | `/bm-usage/logs` | `tokenFirst` | [server/src/routes/collector.js:453](../server/src/routes/collector.js#L453) |
| GET | `/bm-usage/nics` | — | [server/src/routes/collector.js:205](../server/src/routes/collector.js#L205) |
| POST | `/bm-usage/peer-avg` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:439](../server/src/routes/collector.js#L439) |
| GET | `/bm-usage/snapshot` | `tokenFirst` | [server/src/routes/collector.js:248](../server/src/routes/collector.js#L248) |
| POST | `/bm-usage/snapshot` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:220](../server/src/routes/collector.js#L220) |
| GET | `/bm-usage/snapshots` | `tokenFirst` | [server/src/routes/collector.js:239](../server/src/routes/collector.js#L239) |
| GET | `/bm-usage/top` | `tokenFirst` | [server/src/routes/collector.js:485](../server/src/routes/collector.js#L485) |
| GET | `/bm-usage/top/band` | `tokenFirst` | [server/src/routes/collector.js:497](../server/src/routes/collector.js#L497) |
| GET | `/bm-usage/trend` | — | [server/src/routes/collector.js:203](../server/src/routes/collector.js#L203) |
| POST | `/bmstor-collect` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:646](../server/src/routes/collector.js#L646) |
| POST | `/central-token` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:578](../server/src/routes/collector.js#L578) |
| GET | `/edge-log` | — | [server/src/routes/collector.js:137](../server/src/routes/collector.js#L137) |
| GET | `/export` | — | [server/src/routes/collector.js:66](../server/src/routes/collector.js#L66) |
| POST | `/focus-mon/wake` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:269](../server/src/routes/collector.js#L269) |
| POST | `/idrac-scan` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:593](../server/src/routes/collector.js#L593) |
| POST | `/isidu-run` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:625](../server/src/routes/collector.js#L625) |
| POST | `/isidu-test` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:628](../server/src/routes/collector.js#L628) |
| GET | `/ping` | — | [server/src/routes/collector.js:118](../server/src/routes/collector.js#L118) |
| POST | `/set-password` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:560](../server/src/routes/collector.js#L560) |
| POST | `/storage-run` | `tokenFirst` · `express.json` | [server/src/routes/collector.js:636](../server/src/routes/collector.js#L636) |
| GET | `/token-check` | — | [server/src/routes/collector.js:523](../server/src/routes/collector.js#L523) |
| POST | `/upgrade` | `express.raw` | [server/src/routes/collector.js:670](../server/src/routes/collector.js#L670) |
| GET | `/xfer-test` | — | [server/src/routes/collector.js:545](../server/src/routes/collector.js#L545) |
| POST | `/xfer-test` | — | [server/src/routes/collector.js:551](../server/src/routes/collector.js#L551) |

## `/api/capacity`

리소스 적정성 진단. 라우터가 스스로 `adminOnly` 를 건다.

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditSensitiveReadMiddleware` → `role:admin`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/history` | — | [server/src/routes/capacity.js:71](../server/src/routes/capacity.js#L71) |
| GET | `/host` | — | [server/src/routes/capacity.js:59](../server/src/routes/capacity.js#L59) |
| GET | `/summary` | — | [server/src/routes/capacity.js:39](../server/src/routes/capacity.js#L39) |

## `/api/insights`

FinOps·이상탐지·예측·토폴로지·ChatOps. 마운트에서 `requirePerm('insights')`.

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditRouteOwnedMiddleware` → `requirePerm('insights')`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/anomalies` | — | [server/src/routes/insights.js:587](../server/src/routes/insights.js#L587) |
| POST | `/chatops` | — | [server/src/routes/insights.js:663](../server/src/routes/insights.js#L663) |
| GET | `/finops` | — | [server/src/routes/insights.js:141](../server/src/routes/insights.js#L141) |
| GET | `/finops/config` | — | [server/src/routes/insights.js:164](../server/src/routes/insights.js#L164) |
| PUT | `/finops/config` | 역할 `admin` · `fleetOnly` | [server/src/routes/insights.js:195](../server/src/routes/insights.js#L195) |
| GET | `/fleet` | — | [server/src/routes/insights.js:204](../server/src/routes/insights.js#L204) |
| PUT | `/fleet/assign` | 역할 `admin` · `fleetFullScopeOnly` · `textFields` | [server/src/routes/insights.js:443](../server/src/routes/insights.js#L443) |
| PUT | `/fleet/assign-bulk` | 역할 `admin` · `fleetFullScopeOnly` · `textFields` | [server/src/routes/insights.js:459](../server/src/routes/insights.js#L459) |
| GET | `/fleet/hardware-export` | 권한 `data.csv` · `hwFullScopeOnly` | [server/src/routes/insights.js:371](../server/src/routes/insights.js#L371) |
| GET | `/fleet/hardware-meta` | 권한 `data.csv` · `hwFullScopeOnly` | [server/src/routes/insights.js:348](../server/src/routes/insights.js#L348) |
| PUT | `/fleet/hardware-prefs` | 역할 `admin/operator` · 권한 `data.csv` · `hwFullScopeOnly` | [server/src/routes/insights.js:363](../server/src/routes/insights.js#L363) |
| POST | `/fleet/prune` | 역할 `admin` · `fleetFullScopeOnly` | [server/src/routes/insights.js:509](../server/src/routes/insights.js#L509) |
| PUT | `/fleet/tag` | 역할 `admin` · `fleetFullScopeOnly` · `textFields` | [server/src/routes/insights.js:414](../server/src/routes/insights.js#L414) |
| GET | `/forecast` | — | [server/src/routes/insights.js:608](../server/src/routes/insights.js#L608) |
| GET | `/graph` | — | [server/src/routes/insights.js:641](../server/src/routes/insights.js#L641) |
| GET | `/incidents` | — | [server/src/routes/insights.js:657](../server/src/routes/insights.js#L657) |
| GET | `/power-breakdown` | — | [server/src/routes/insights.js:167](../server/src/routes/insights.js#L167) |
| GET | `/security` | — | [server/src/routes/insights.js:621](../server/src/routes/insights.js#L621) |
| GET | `/topology` | — | [server/src/routes/insights.js:629](../server/src/routes/insights.js#L629) |

## `/api/central`

엣지 → 중앙 **push·pull** 경로. 개별/공유 중앙 토큰 게이트이며 라우터 미들웨어가 토큰↔agent 일치를 강제한다.

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| POST | `/agent-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:308](../server/src/routes/central/opsRoutes.js#L308) |
| GET | `/assignment` | `requireCentral` | [server/src/routes/central.js:733](../server/src/routes/central.js#L733) |
| POST | `/audit-report` | `requireCentral` | [server/src/routes/central.js:897](../server/src/routes/central.js#L897) |
| GET | `/bareos-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:180](../server/src/routes/central/opsRoutes.js#L180) |
| POST | `/bareos-op-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:202](../server/src/routes/central/opsRoutes.js#L202) |
| GET | `/bareos-ops` | `requireCentral` | [server/src/routes/central/opsRoutes.js:192](../server/src/routes/central/opsRoutes.js#L192) |
| GET | `/bm-folders` | `requireCentral` | [server/src/routes/central/storageRoutes.js:302](../server/src/routes/central/storageRoutes.js#L302) |
| GET | `/bm-maint` | `requireCentral` | [server/src/routes/central/storageRoutes.js:285](../server/src/routes/central/storageRoutes.js#L285) |
| GET | `/bm-onboard` | `requireCentral` | [server/src/routes/central/storageRoutes.js:263](../server/src/routes/central/storageRoutes.js#L263) |
| GET | `/bmstor-jobs` | `requireCentral` | [server/src/routes/central/opsRoutes.js:420](../server/src/routes/central/opsRoutes.js#L420) |
| POST | `/bmstor-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:425](../server/src/routes/central/opsRoutes.js#L425) |
| GET | `/bmusage-config` | `requireCentral` | [server/src/routes/central/storageRoutes.js:237](../server/src/routes/central/storageRoutes.js#L237) |
| POST | `/capacity-report` | `requireCentral` | [server/src/routes/central.js:1041](../server/src/routes/central.js#L1041) |
| GET | `/capture-jobs` | `requireCentral` | [server/src/routes/central/opsRoutes.js:371](../server/src/routes/central/opsRoutes.js#L371) |
| POST | `/capture-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:376](../server/src/routes/central/opsRoutes.js#L376) |
| POST | `/curuser` | `requireCentral` | [server/src/routes/central.js:1817](../server/src/routes/central.js#L1817) |
| GET | `/curuser-config` | `requireCentral` | [server/src/routes/central.js:1917](../server/src/routes/central.js#L1917) |
| POST | `/cvp-cfg` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:82](../server/src/routes/central/cvpIsiduRoutes.js#L82) |
| GET | `/cvp-config` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:24](../server/src/routes/central/cvpIsiduRoutes.js#L24) |
| POST | `/cvp-data` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:164](../server/src/routes/central/cvpIsiduRoutes.js#L164) |
| POST | `/cvp-flow` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:108](../server/src/routes/central/cvpIsiduRoutes.js#L108) |
| POST | `/cvp-l3` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:134](../server/src/routes/central/cvpIsiduRoutes.js#L134) |
| POST | `/disk-bad` | `requireCentral` | [server/src/routes/central/storageRoutes.js:165](../server/src/routes/central/storageRoutes.js#L165) |
| GET | `/disk-bad-job` | `requireCentral` | [server/src/routes/central/storageRoutes.js:151](../server/src/routes/central/storageRoutes.js#L151) |
| GET | `/edge-log-jobs` | `requireCentral` | [server/src/routes/central/storageRoutes.js:189](../server/src/routes/central/storageRoutes.js#L189) |
| POST | `/edge-log-result` | `requireCentral` | [server/src/routes/central/storageRoutes.js:196](../server/src/routes/central/storageRoutes.js#L196) |
| POST | `/fleet` | `requireCentral` | [server/src/routes/central.js:1993](../server/src/routes/central.js#L1993) |
| POST | `/focus-mon/sync` | `requireCentral` | [server/src/routes/central.js:880](../server/src/routes/central.js#L880) |
| GET | `/gpu-guest-config` | `requireCentral` | [server/src/routes/central.js:2242](../server/src/routes/central.js#L2242) |
| POST | `/gpu-guest-data` | `requireCentral` | [server/src/routes/central.js:2159](../server/src/routes/central.js#L2159) |
| POST | `/guest-disk` | `requireCentral` | [server/src/routes/central.js:1559](../server/src/routes/central.js#L1559) |
| GET | `/health-probe` | `requireCentral` | [server/src/routes/central/opsRoutes.js:543](../server/src/routes/central/opsRoutes.js#L543) |
| GET | `/hyperv-config` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:106](../server/src/routes/central/pduSanRoutes.js#L106) |
| POST | `/hyperv-data` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:116](../server/src/routes/central/pduSanRoutes.js#L116) |
| POST | `/idrac-range-handover-result` | `requireCentral` | [server/src/routes/central.js:975](../server/src/routes/central.js#L975) |
| POST | `/idrac-range-report` | `requireCentral` | [server/src/routes/central.js:993](../server/src/routes/central.js#L993) |
| POST | `/idrac-range-scan-result` | `requireCentral` | [server/src/routes/central.js:2081](../server/src/routes/central.js#L2081) |
| GET | `/idrac-scan-jobs` | `requireCentral` | [server/src/routes/central.js:2066](../server/src/routes/central.js#L2066) |
| POST | `/idrac-scan-progress` | `requireCentral` | [server/src/routes/central.js:2089](../server/src/routes/central.js#L2089) |
| POST | `/idrac-scan-result` | `requireCentral` | [server/src/routes/central.js:2101](../server/src/routes/central.js#L2101) |
| POST | `/inv-live` | `requireCentral` | [server/src/routes/central.js:1635](../server/src/routes/central.js#L1635) |
| POST | `/inventory` | `requireCentral` | [server/src/routes/central.js:1393](../server/src/routes/central.js#L1393) |
| GET | `/ip-scan-assignment` | `requireCentral` | [server/src/routes/central/opsRoutes.js:449](../server/src/routes/central/opsRoutes.js#L449) |
| POST | `/ip-scan-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:468](../server/src/routes/central/opsRoutes.js#L468) |
| GET | `/isidu-config` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:270](../server/src/routes/central/cvpIsiduRoutes.js#L270) |
| POST | `/isidu-data` | `requireCentral` | [server/src/routes/central/cvpIsiduRoutes.js:292](../server/src/routes/central/cvpIsiduRoutes.js#L292) |
| POST | `/link-check` | `requireCentral` | [server/src/routes/central/opsRoutes.js:557](../server/src/routes/central/opsRoutes.js#L557) |
| GET | `/link-check-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:588](../server/src/routes/central/opsRoutes.js#L588) |
| GET | `/log-queries` | `requireCentral` | [server/src/routes/central/opsRoutes.js:343](../server/src/routes/central/opsRoutes.js#L343) |
| POST | `/log-query-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:351](../server/src/routes/central/opsRoutes.js#L351) |
| POST | `/onefs-op-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:230](../server/src/routes/central/opsRoutes.js#L230) |
| GET | `/onefs-ops` | `requireCentral` | [server/src/routes/central/opsRoutes.js:221](../server/src/routes/central/opsRoutes.js#L221) |
| POST | `/os-scan` | `requireCentral` | [server/src/routes/central.js:1954](../server/src/routes/central.js#L1954) |
| GET | `/os-scan-config` | `requireCentral` | [server/src/routes/central.js:1943](../server/src/routes/central.js#L1943) |
| POST | `/part-faults` | `requireCentral` | [server/src/routes/central/storageRoutes.js:121](../server/src/routes/central/storageRoutes.js#L121) |
| GET | `/partfault-config` | `requireCentral` | [server/src/routes/central/storageRoutes.js:226](../server/src/routes/central/storageRoutes.js#L226) |
| GET | `/pdu-config` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:39](../server/src/routes/central/pduSanRoutes.js#L39) |
| POST | `/pdu-data` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:70](../server/src/routes/central/pduSanRoutes.js#L70) |
| GET | `/ping-jobs` | `requireCentral` | [server/src/routes/central/opsRoutes.js:281](../server/src/routes/central/opsRoutes.js#L281) |
| POST | `/ping-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:289](../server/src/routes/central/opsRoutes.js#L289) |
| GET | `/pwrotate-ops` | `requireCentral` | [server/src/routes/central/opsRoutes.js:252](../server/src/routes/central/opsRoutes.js#L252) |
| POST | `/pwrotate-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:270](../server/src/routes/central/opsRoutes.js#L270) |
| POST | `/pwrotate-start` | `requireCentral` | [server/src/routes/central/opsRoutes.js:259](../server/src/routes/central/opsRoutes.js#L259) |
| POST | `/register-collector` | `requireCentral` | [server/src/routes/central.js:746](../server/src/routes/central.js#L746) |
| POST | `/result` | `requireCentral` | [server/src/routes/central.js:828](../server/src/routes/central.js#L828) |
| POST | `/rma-credential` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:360](../server/src/routes/central/pduSanRoutes.js#L360) |
| POST | `/rma-poll` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:296](../server/src/routes/central/pduSanRoutes.js#L296) |
| POST | `/rma-result` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:383](../server/src/routes/central/pduSanRoutes.js#L383) |
| GET | `/sanswitch-config` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:159](../server/src/routes/central/pduSanRoutes.js#L159) |
| POST | `/sanswitch-data` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:397](../server/src/routes/central/pduSanRoutes.js#L397) |
| POST | `/sanswitch-flow-result` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:265](../server/src/routes/central/pduSanRoutes.js#L265) |
| POST | `/sanswitch-perf` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:194](../server/src/routes/central/pduSanRoutes.js#L194) |
| POST | `/sanswitch-test-result` | `requireCentral` | [server/src/routes/central/pduSanRoutes.js:253](../server/src/routes/central/pduSanRoutes.js#L253) |
| GET | `/storage-config` | `requireCentral` | [server/src/routes/central/storageRoutes.js:91](../server/src/routes/central/storageRoutes.js#L91) |
| POST | `/storage-data` | `requireCentral` | [server/src/routes/central/storageRoutes.js:318](../server/src/routes/central/storageRoutes.js#L318) |
| POST | `/svc-status` | `requireCentral` | [server/src/routes/central/opsRoutes.js:652](../server/src/routes/central/opsRoutes.js#L652) |
| GET | `/svc-status-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:633](../server/src/routes/central/opsRoutes.js#L633) |
| GET | `/svcmon-config` | `requireCentral` | [server/src/routes/central.js:1084](../server/src/routes/central.js#L1084) |
| POST | `/svcmon-config-ack` | `requireCentral` | [server/src/routes/central.js:1101](../server/src/routes/central.js#L1101) |
| POST | `/svcmon-report` | `requireCentral` | [server/src/routes/central.js:852](../server/src/routes/central.js#L852) |
| GET | `/users-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:145](../server/src/routes/central/opsRoutes.js#L145) |
| POST | `/vc-registry-report` | `requireCentral` | [server/src/routes/central.js:920](../server/src/routes/central.js#L920) |
| GET | `/veeam-config` | `requireCentral` | [server/src/routes/central/opsRoutes.js:99](../server/src/routes/central/opsRoutes.js#L99) |
| POST | `/veeam-data` | `requireCentral` | [server/src/routes/central/opsRoutes.js:114](../server/src/routes/central/opsRoutes.js#L114) |
| GET | `/veeam-run-ops` | `requireCentral` | [server/src/routes/central/opsRoutes.js:160](../server/src/routes/central/opsRoutes.js#L160) |
| POST | `/veeam-run-result` | `requireCentral` | [server/src/routes/central/opsRoutes.js:170](../server/src/routes/central/opsRoutes.js#L170) |
| POST | `/vm-clone-report` | `requireCentral` | [server/src/routes/central/opsRoutes.js:407](../server/src/routes/central/opsRoutes.js#L407) |
| GET | `/vm-clone-sync` | `requireCentral` | [server/src/routes/central/opsRoutes.js:391](../server/src/routes/central/opsRoutes.js#L391) |
| POST | `/vmseries` | `requireCentral` | [server/src/routes/central.js:1757](../server/src/routes/central.js#L1757) |
| GET | `/vmseries-config` | `requireCentral` | [server/src/routes/central.js:1978](../server/src/routes/central.js#L1978) |

## `/api/upgrade`

자동 업그레이드 제어(번들 수신·적용).

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| POST | `/apply` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:170](../server/src/routes/upgrade.js#L170) |
| POST | `/bundle` | 역할 `admin` · `fullScopeOnlyWith` · `express.raw` | [server/src/routes/upgrade.js:272](../server/src/routes/upgrade.js#L272) |
| POST | `/check` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:164](../server/src/routes/upgrade.js#L164) |
| GET | `/detect-install` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:189](../server/src/routes/upgrade.js#L189) |
| POST | `/edge-sync` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:262](../server/src/routes/upgrade.js#L262) |
| POST | `/restart` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:178](../server/src/routes/upgrade.js#L178) |
| GET | `/settings` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:184](../server/src/routes/upgrade.js#L184) |
| PUT | `/settings` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:199](../server/src/routes/upgrade.js#L199) |
| PUT | `/signature-override` | 역할 `admin` · `fullScopeOnlyWith` · `requireSettingsOwner` | [server/src/routes/upgrade.js:231](../server/src/routes/upgrade.js#L231) |
| GET | `/status` | 역할 `admin` · `fullScopeOnlyWith` | [server/src/routes/upgrade.js:159](../server/src/routes/upgrade.js#L159) |

## `/api/remote`

원격 접속(HAProxy/SSH/RDP 중계).

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/config` | 역할 `admin` | [server/src/routes/remote.js:210](../server/src/routes/remote.js#L210) |
| PUT | `/config` | 역할 `admin` | [server/src/routes/remote.js:226](../server/src/routes/remote.js#L226) |
| POST | `/deploy` | 역할 `admin` | [server/src/routes/remote.js:429](../server/src/routes/remote.js#L429) |
| POST | `/deploy/test` | 역할 `admin` | [server/src/routes/remote.js:393](../server/src/routes/remote.js#L393) |
| GET | `/mappings` | 권한 `remote.access` | [server/src/routes/remote.js:90](../server/src/routes/remote.js#L90) |
| POST | `/mappings` | 역할 `admin` · `textFields` | [server/src/routes/remote.js:453](../server/src/routes/remote.js#L453) |
| DELETE | `/mappings/:id` | 권한 `remote.access` | [server/src/routes/remote.js:573](../server/src/routes/remote.js#L573) |
| POST | `/mappings/:id/apply` | 역할 `admin` | [server/src/routes/remote.js:559](../server/src/routes/remote.js#L559) |
| POST | `/probe` | 권한 `remote.access` · `textFields` | [server/src/routes/remote.js:143](../server/src/routes/remote.js#L143) |
| GET | `/proxies` | 권한 `remote.access` | [server/src/routes/remote.js:177](../server/src/routes/remote.js#L177) |
| POST | `/proxies` | 역할 `admin` | [server/src/routes/remote.js:302](../server/src/routes/remote.js#L302) |
| DELETE | `/proxies/:id` | 역할 `admin` | [server/src/routes/remote.js:330](../server/src/routes/remote.js#L330) |
| POST | `/proxies/:id/health` | 역할 `admin` | [server/src/routes/remote.js:349](../server/src/routes/remote.js#L349) |
| GET | `/proxies/full` | 역할 `admin` | [server/src/routes/remote.js:235](../server/src/routes/remote.js#L235) |
| POST | `/quick-connect` | 권한 `remote.access` · `textFields` | [server/src/routes/remote.js:504](../server/src/routes/remote.js#L504) |
| POST | `/rdp-ticket` | 권한 `remote.access` | [server/src/routes/remote.js:43](../server/src/routes/remote.js#L43) |
| GET | `/rdp/:id` | 권한 `remote.access` | [server/src/routes/remote.js:596](../server/src/routes/remote.js#L596) |
| GET | `/targets` | 권한 `remote.access` | [server/src/routes/remote.js:193](../server/src/routes/remote.js#L193) |
| POST | `/test` | 역할 `admin` | [server/src/routes/remote.js:373](../server/src/routes/remote.js#L373) |
| POST | `/ws-ticket` | 권한 `remote.access` | [server/src/routes/remote.js:80](../server/src/routes/remote.js#L80) |

## `/api/svcmon`

성능점검(서비스 모니터링). 마운트에서 `requirePerm('svcmon')` — v2.506 에 추가된 게이트다.

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware` → `requirePerm('svcmon')`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/alert-settings` | 역할 `admin/operator` | [server/src/routes/svcmon/settingsSync.js:280](../server/src/routes/svcmon/settingsSync.js#L280) |
| PUT | `/alert-settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:286](../server/src/routes/svcmon/settingsSync.js#L286) |
| GET | `/assign` | 역할 `admin/operator` | [server/src/routes/svcmon/edge.js:32](../server/src/routes/svcmon/edge.js#L32) |
| DELETE | `/assign/:agent` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:112](../server/src/routes/svcmon/edge.js#L112) |
| PUT | `/assign/:agent` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:67](../server/src/routes/svcmon/edge.js#L67) |
| GET | `/batches` | 역할 `admin/operator` | [server/src/routes/svcmon/generate.js:174](../server/src/routes/svcmon/generate.js#L174) |
| DELETE | `/batches/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/generate.js:189](../server/src/routes/svcmon/generate.js#L189) |
| POST | `/batches/:id/rollback` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/generate.js:176](../server/src/routes/svcmon/generate.js#L176) |
| POST | `/config-pull-now` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:120](../server/src/routes/svcmon/edge.js#L120) |
| GET | `/diag` | 역할 `admin/operator` | [server/src/routes/svcmon/overview.js:118](../server/src/routes/svcmon/overview.js#L118) |
| GET | `/edge-state` | — | [server/src/routes/svcmon/edge.js:142](../server/src/routes/svcmon/edge.js#L142) |
| GET | `/edges` | — | [server/src/routes/svcmon/edge.js:129](../server/src/routes/svcmon/edge.js#L129) |
| DELETE | `/edges/:agent` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:173](../server/src/routes/svcmon/edge.js#L173) |
| POST | `/edges/:agent/probe` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:157](../server/src/routes/svcmon/edge.js#L157) |
| POST | `/flush` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/overview.js:146](../server/src/routes/svcmon/overview.js#L146) |
| POST | `/folders` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:27](../server/src/routes/svcmon/tree.js#L27) |
| POST | `/folders/delete` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:61](../server/src/routes/svcmon/tree.js#L61) |
| POST | `/folders/move` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:43](../server/src/routes/svcmon/tree.js#L43) |
| PUT | `/folders/rename` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:35](../server/src/routes/svcmon/tree.js#L35) |
| GET | `/log` | — | [server/src/routes/svcmon/logs.js:44](../server/src/routes/svcmon/logs.js#L44) |
| PUT | `/log` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/logs.js:48](../server/src/routes/svcmon/logs.js#L48) |
| GET | `/log/analyze` | 역할 `admin/operator` | [server/src/routes/svcmon/logs.js:100](../server/src/routes/svcmon/logs.js#L100) |
| GET | `/log/files/:name` | 역할 `admin/operator` | [server/src/routes/svcmon/logs.js:71](../server/src/routes/svcmon/logs.js#L71) |
| POST | `/log/prune` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/logs.js:124](../server/src/routes/svcmon/logs.js#L124) |
| GET | `/log/windows` | — | [server/src/routes/svcmon/logs.js:84](../server/src/routes/svcmon/logs.js#L84) |
| GET | `/overview` | — | [server/src/routes/svcmon/settingsSync.js:261](../server/src/routes/svcmon/settingsSync.js#L261) |
| POST | `/push-now` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:181](../server/src/routes/svcmon/edge.js#L181) |
| POST | `/refresh` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/overview.js:129](../server/src/routes/svcmon/overview.js#L129) |
| PUT | `/reorder/folders` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:56](../server/src/routes/svcmon/tree.js#L56) |
| PUT | `/reorder/targets` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:51](../server/src/routes/svcmon/tree.js#L51) |
| POST | `/settings-sync/ack` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:243](../server/src/routes/svcmon/settingsSync.js#L243) |
| POST | `/settings-sync/apply` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:169](../server/src/routes/svcmon/settingsSync.js#L169) |
| GET | `/settings-sync/catalog` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:126](../server/src/routes/svcmon/settingsSync.js#L126) |
| POST | `/settings-sync/detach/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:251](../server/src/routes/svcmon/settingsSync.js#L251) |
| PUT | `/settings-sync/options` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:226](../server/src/routes/svcmon/settingsSync.js#L226) |
| POST | `/settings-sync/preview` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:160](../server/src/routes/svcmon/settingsSync.js#L160) |
| POST | `/settings-sync/repath` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/svcmon/settingsSync.js:205](../server/src/routes/svcmon/settingsSync.js#L205) |
| POST | `/silence-check` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/edge.js:188](../server/src/routes/svcmon/edge.js#L188) |
| PUT | `/sort` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:71](../server/src/routes/svcmon/tree.js#L71) |
| GET | `/state` | — | [server/src/routes/svcmon/overview.js:52](../server/src/routes/svcmon/overview.js#L52) |
| POST | `/targets` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:77](../server/src/routes/svcmon/tree.js#L77) |
| DELETE | `/targets/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:116](../server/src/routes/svcmon/tree.js#L116) |
| PUT | `/targets/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:104](../server/src/routes/svcmon/tree.js#L104) |
| POST | `/targets/:id/tests` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:124](../server/src/routes/svcmon/tree.js#L124) |
| DELETE | `/targets/:id/tests/:testId` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:146](../server/src/routes/svcmon/tree.js#L146) |
| PUT | `/targets/:id/tests/:testId` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:135](../server/src/routes/svcmon/tree.js#L135) |
| POST | `/targets/:id/tests/:testId/run` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/trial.js:94](../server/src/routes/svcmon/trial.js#L94) |
| POST | `/targets/bulk` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/tree.js:85](../server/src/routes/svcmon/tree.js#L85) |
| GET | `/targets/csv-schema` | 역할 `admin/operator` | [server/src/routes/svcmon/transfer.js:141](../server/src/routes/svcmon/transfer.js#L141) |
| POST | `/targets/enabled` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/trial.js:26](../server/src/routes/svcmon/trial.js#L26) |
| GET | `/targets/export.:format` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/transfer.js:72](../server/src/routes/svcmon/transfer.js#L72) |
| GET | `/targets/export.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/transfer.js:37](../server/src/routes/svcmon/transfer.js#L37) |
| POST | `/targets/generate` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/generate.js:90](../server/src/routes/svcmon/generate.js#L90) |
| GET | `/targets/hostmap-template.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/transfer.js:103](../server/src/routes/svcmon/transfer.js#L103) |
| POST | `/targets/hostmap/export.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/transfer.js:132](../server/src/routes/svcmon/transfer.js#L132) |
| POST | `/targets/hostmap/parse` | 역할 `admin/operator` | [server/src/routes/svcmon/transfer.js:112](../server/src/routes/svcmon/transfer.js#L112) |
| POST | `/targets/import` | 역할 `admin/operator` · `fullScopeOnly` · `csvPermUnlessJson` | [server/src/routes/svcmon/transfer.js:169](../server/src/routes/svcmon/transfer.js#L169) |
| GET | `/targets/sample.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/transfer.js:94](../server/src/routes/svcmon/transfer.js#L94) |
| GET | `/templates` | — | [server/src/routes/svcmon/templates.js:30](../server/src/routes/svcmon/templates.js#L30) |
| POST | `/templates` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:35](../server/src/routes/svcmon/templates.js#L35) |
| DELETE | `/templates/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:68](../server/src/routes/svcmon/templates.js#L68) |
| PUT | `/templates/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:46](../server/src/routes/svcmon/templates.js#L46) |
| POST | `/templates/:id/apply` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:131](../server/src/routes/svcmon/templates.js#L131) |
| POST | `/templates/:id/duplicate` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:58](../server/src/routes/svcmon/templates.js#L58) |
| GET | `/templates/:id/usage` | 역할 `admin/operator` | [server/src/routes/svcmon/templates.js:125](../server/src/routes/svcmon/templates.js#L125) |
| GET | `/templates/export.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/templates.js:81](../server/src/routes/svcmon/templates.js#L81) |
| POST | `/templates/import` | 역할 `admin/operator` · `csvPerm` · `fullScopeOnly` | [server/src/routes/svcmon/templates.js:100](../server/src/routes/svcmon/templates.js#L100) |
| GET | `/templates/sample.csv` | 역할 `admin/operator` · `csvPerm` | [server/src/routes/svcmon/templates.js:89](../server/src/routes/svcmon/templates.js#L89) |
| POST | `/trial` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/trial.js:78](../server/src/routes/svcmon/trial.js#L78) |
| GET | `/trial/:id` | 역할 `admin/operator` · `fullScopeOnly` | [server/src/routes/svcmon/trial.js:107](../server/src/routes/svcmon/trial.js#L107) |

## `/api/admin`

설정·관리. `authMiddleware + requireEnrolled + auditMiddleware` 뒤에 있고 대부분 `adminOnly`, 비밀을 다루는 것은 `requireSettingsOwner` 가 추가된다.

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| POST | `/agent-deploy` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/deployLlm.js:157](../server/src/routes/admin/deployLlm.js#L157) |
| GET | `/agent-deploy/bulk` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:418](../server/src/routes/admin/deployLlm.js#L418) |
| GET | `/agent-deploy/bulk/:runId` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:419](../server/src/routes/admin/deployLlm.js#L419) |
| POST | `/agent-deploy/bulk/:runId/cancel` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:424](../server/src/routes/admin/deployLlm.js#L424) |
| GET | `/agent-deploy/bulk/presets` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:367](../server/src/routes/admin/deployLlm.js#L367) |
| POST | `/agent-deploy/bulk/preview` | 역할 `admin` · `fleetOnly` · `ownerIfAutoCentralToken` | [server/src/routes/admin/deployLlm.js:372](../server/src/routes/admin/deployLlm.js#L372) |
| POST | `/agent-deploy/bulk/run` | 역할 `admin` · `fleetOnly` · `ownerIfAutoCentralToken` | [server/src/routes/admin/deployLlm.js:389](../server/src/routes/admin/deployLlm.js#L389) |
| GET | `/agent-deploy/collector-sync` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:435](../server/src/routes/admin/deployLlm.js#L435) |
| POST | `/agent-deploy/collector-sync` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:510](../server/src/routes/admin/deployLlm.js#L510) |
| POST | `/agent-deploy/collector-sync/probe` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:453](../server/src/routes/admin/deployLlm.js#L453) |
| GET | `/agent-deploy/defaults` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:143](../server/src/routes/admin/deployLlm.js#L143) |
| POST | `/agent-deploy/deploy-all` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:317](../server/src/routes/admin/deployLlm.js#L317) |
| GET | `/agent-deploy/installer` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:141](../server/src/routes/admin/deployLlm.js#L141) |
| GET | `/agent-deploy/targets` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:185](../server/src/routes/admin/deployLlm.js#L185) |
| POST | `/agent-deploy/targets` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:194](../server/src/routes/admin/deployLlm.js#L194) |
| DELETE | `/agent-deploy/targets/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:215](../server/src/routes/admin/deployLlm.js#L215) |
| POST | `/agent-deploy/targets/:id/deploy` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:297](../server/src/routes/admin/deployLlm.js#L297) |
| POST | `/agent-deploy/targets/:id/status` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:308](../server/src/routes/admin/deployLlm.js#L308) |
| GET | `/agent-deploy/targets/export.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:226](../server/src/routes/admin/deployLlm.js#L226) |
| GET | `/agent-deploy/targets/export.txt` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:602](../server/src/routes/admin/deployLlm.js#L602) |
| POST | `/agent-deploy/targets/import` | 역할 `admin` · `csvPerm` · `fleetOnly` · `textFields` | [server/src/routes/admin/deployLlm.js:264](../server/src/routes/admin/deployLlm.js#L264) |
| GET | `/agent-deploy/targets/sample.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:240](../server/src/routes/admin/deployLlm.js#L240) |
| GET | `/agent-deploy/targets/sample.txt` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:615](../server/src/routes/admin/deployLlm.js#L615) |
| POST | `/agent-deploy/test` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:153](../server/src/routes/admin/deployLlm.js#L153) |
| GET | `/alerts` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:227](../server/src/routes/admin/opsSettings.js#L227) |
| PUT | `/alerts` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/opsSettings.js:228](../server/src/routes/admin/opsSettings.js#L228) |
| POST | `/alerts/test` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/opsSettings.js:242](../server/src/routes/admin/opsSettings.js#L242) |
| GET | `/anomaly` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:277](../server/src/routes/admin/opsSettings.js#L277) |
| PUT | `/anomaly` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:278](../server/src/routes/admin/opsSettings.js#L278) |
| GET | `/api-keys` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/apiKeys.js:47](../server/src/routes/admin/apiKeys.js#L47) |
| POST | `/api-keys` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `textFields` | [server/src/routes/admin/apiKeys.js:83](../server/src/routes/admin/apiKeys.js#L83) |
| DELETE | `/api-keys/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/apiKeys.js:130](../server/src/routes/admin/apiKeys.js#L130) |
| PATCH | `/api-keys/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/apiKeys.js:106](../server/src/routes/admin/apiKeys.js#L106) |
| POST | `/api-keys/:id/revoke` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/apiKeys.js:122](../server/src/routes/admin/apiKeys.js#L122) |
| GET | `/api-keys/requests` | 역할 `admin` | [server/src/routes/admin/apiKeys.js:142](../server/src/routes/admin/apiKeys.js#L142) |
| POST | `/api-keys/requests/:id/approve` | 역할 `admin` | [server/src/routes/admin/apiKeys.js:173](../server/src/routes/admin/apiKeys.js#L173) |
| POST | `/api-keys/requests/:id/reject` | 역할 `admin` | [server/src/routes/admin/apiKeys.js:181](../server/src/routes/admin/apiKeys.js#L181) |
| GET | `/assignments` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:200](../server/src/routes/admin/horizonAssign.js#L200) |
| POST | `/assignments` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:227](../server/src/routes/admin/horizonAssign.js#L227) |
| DELETE | `/assignments/:agent` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:245](../server/src/routes/admin/horizonAssign.js#L245) |
| PUT | `/assignments/:agent` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:228](../server/src/routes/admin/horizonAssign.js#L228) |
| POST | `/assignments/fold` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:230](../server/src/routes/admin/horizonAssign.js#L230) |
| POST | `/assignments/import` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:229](../server/src/routes/admin/horizonAssign.js#L229) |
| GET | `/audit` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:160](../server/src/routes/admin/opsSettings.js#L160) |
| GET | `/audit/archive` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:178](../server/src/routes/admin/opsSettings.js#L178) |
| GET | `/audit/archive/:month/download` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:181](../server/src/routes/admin/opsSettings.js#L181) |
| GET | `/audit/corps/:corp` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:196](../server/src/routes/admin/opsSettings.js#L196) |
| GET | `/audit/edges` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:190](../server/src/routes/admin/opsSettings.js#L190) |
| GET | `/audit/edges/:key` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:205](../server/src/routes/admin/opsSettings.js#L205) |
| GET | `/audit/verify` | 역할 `admin` · `auditFullScope` | [server/src/routes/admin/opsSettings.js:171](../server/src/routes/admin/opsSettings.js#L171) |
| DELETE | `/backup/:name` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:214](../server/src/routes/admin/backupNetSec.js#L214) |
| GET | `/backup/download/:name` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:182](../server/src/routes/admin/backupNetSec.js#L182) |
| POST | `/backup/now` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:177](../server/src/routes/admin/backupNetSec.js#L177) |
| POST | `/backup/restore-staged/cancel` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:207](../server/src/routes/admin/backupNetSec.js#L207) |
| POST | `/backup/restore/:name` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:215](../server/src/routes/admin/backupNetSec.js#L215) |
| PUT | `/backup/settings` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:172](../server/src/routes/admin/backupNetSec.js#L172) |
| GET | `/backup/status` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:169](../server/src/routes/admin/backupNetSec.js#L169) |
| GET | `/backup/view/:name` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/backupNetSec.js:195](../server/src/routes/admin/backupNetSec.js#L195) |
| GET | `/bm-advisories` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:35](../server/src/routes/admin/bmAssets.js#L35) |
| GET | `/bm-advisories.csv` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:40](../server/src/routes/admin/bmAssets.js#L40) |
| POST | `/bm-advisories/import` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` · `textFields` | [server/src/routes/admin/bmAssets.js:116](../server/src/routes/admin/bmAssets.js#L116) |
| GET | `/bm-advisories/sample.csv` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:48](../server/src/routes/admin/bmAssets.js#L48) |
| GET | `/bm-assets` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:143](../server/src/routes/admin/bmAssets.js#L143) |
| GET | `/bm-assets.csv` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:150](../server/src/routes/admin/bmAssets.js#L150) |
| POST | `/bm-assets/import` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` · `textFields` | [server/src/routes/admin/bmAssets.js:167](../server/src/routes/admin/bmAssets.js#L167) |
| GET | `/bm-assets/sample.csv` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:159](../server/src/routes/admin/bmAssets.js#L159) |
| GET | `/bm-events` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:77](../server/src/routes/admin/bmAssets.js#L77) |
| PUT | `/bm-events` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/bmAssets.js:85](../server/src/routes/admin/bmAssets.js#L85) |
| POST | `/bm-events/sync` | 역할 `admin` · `fleetOnly` · `textFields` · `syncBodyOk` · `ownOtpGate` | [server/src/routes/admin/bmAssets.js:103](../server/src/routes/admin/bmAssets.js#L103) |
| GET | `/bm-fw-baseline` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:196](../server/src/routes/admin/bmAssets.js#L196) |
| POST | `/bm-fw-baseline` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/bmAssets.js:206](../server/src/routes/admin/bmAssets.js#L206) |
| GET | `/bm-power` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmAssets.js:54](../server/src/routes/admin/bmAssets.js#L54) |
| PUT | `/bm-power` | 역할 `admin` · `fleetOnly` · `textFields` · `powerBodyOk` · `ownOtpGate` | [server/src/routes/admin/bmAssets.js:66](../server/src/routes/admin/bmAssets.js#L66) |
| GET | `/central-token` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/centralTokens.js:27](../server/src/routes/admin/centralTokens.js#L27) |
| PUT | `/central-token` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/centralTokens.js:60](../server/src/routes/admin/centralTokens.js#L60) |
| POST | `/central-token/generate` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/centralTokens.js:51](../server/src/routes/admin/centralTokens.js#L51) |
| GET | `/central/agent-tokens` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:73](../server/src/routes/admin/centralTokens.js#L73) |
| POST | `/central/agent-tokens` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `textFields` | [server/src/routes/admin/centralTokens.js:77](../server/src/routes/admin/centralTokens.js#L77) |
| DELETE | `/central/agent-tokens/:agent` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/centralTokens.js:104](../server/src/routes/admin/centralTokens.js#L104) |
| POST | `/central/agent-tokens/:agent/apply` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/centralTokens.js:85](../server/src/routes/admin/centralTokens.js#L85) |
| GET | `/central/ingest-stats` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:47](../server/src/routes/admin/centralTokens.js#L47) |
| POST | `/central/ingest-stats/reset` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:48](../server/src/routes/admin/centralTokens.js#L48) |
| GET | `/central/inventory` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:29](../server/src/routes/admin/centralTokens.js#L29) |
| POST | `/central/inventory/owner` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/centralTokens.js:34](../server/src/routes/admin/centralTokens.js#L34) |
| GET | `/central/token-apply/jobs` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:95](../server/src/routes/admin/centralTokens.js#L95) |
| GET | `/central/token-apply/jobs/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralTokens.js:99](../server/src/routes/admin/centralTokens.js#L99) |
| POST | `/certs/refresh` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:260](../server/src/routes/admin/opsSettings.js#L260) |
| GET | `/codex-check` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:32](../server/src/routes/admin/statusTools.js#L32) |
| GET | `/codex-check/file` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:35](../server/src/routes/admin/statusTools.js#L35) |
| POST | `/codex-check/write` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:38](../server/src/routes/admin/statusTools.js#L38) |
| GET | `/collect-workers` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/collectWorkers.js:66](../server/src/routes/admin/collectWorkers.js#L66) |
| PUT | `/collect-workers/vcenter` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/collectWorkers.js:71](../server/src/routes/admin/collectWorkers.js#L71) |
| POST | `/collect-workers/vcenter/pin` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/collectWorkers.js:108](../server/src/routes/admin/collectWorkers.js#L108) |
| POST | `/collect-workers/vcenter/rebalance` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/collectWorkers.js:133](../server/src/routes/admin/collectWorkers.js#L133) |
| POST | `/collect-workers/vcenter/resume` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/collectWorkers.js:143](../server/src/routes/admin/collectWorkers.js#L143) |
| GET | `/collectors` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:217](../server/src/routes/admin/collectorsDc.js#L217) |
| POST | `/collectors` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:237](../server/src/routes/admin/collectorsDc.js#L237) |
| DELETE | `/collectors/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:282](../server/src/routes/admin/collectorsDc.js#L282) |
| PUT | `/collectors/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:245](../server/src/routes/admin/collectorsDc.js#L245) |
| PUT | `/collectors/:id/datacenter` | 역할 `admin` · `fullReadWriteScopeOnlyWith` | [server/src/routes/admin/collectorsDc.js:264](../server/src/routes/admin/collectorsDc.js#L264) |
| POST | `/collectors/:id/force-token` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:838](../server/src/routes/admin/collectorsDc.js#L838) |
| GET | `/collectors/export.csv` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:301](../server/src/routes/admin/collectorsDc.js#L301) |
| POST | `/collectors/import` | 역할 `admin` · 권한 `data.csv` · `fleetOnly` · `textFields` | [server/src/routes/admin/collectorsDc.js:330](../server/src/routes/admin/collectorsDc.js#L330) |
| POST | `/collectors/pull` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:732](../server/src/routes/admin/collectorsDc.js#L732) |
| GET | `/collectors/sample.csv` | 역할 `admin` · 권한 `data.csv` | [server/src/routes/admin/collectorsDc.js:316](../server/src/routes/admin/collectorsDc.js#L316) |
| POST | `/collectors/set-password` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `textFields` | [server/src/routes/admin/collectorsDc.js:393](../server/src/routes/admin/collectorsDc.js#L393) |
| POST | `/collectors/test` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/collectorsDc.js:760](../server/src/routes/admin/collectorsDc.js#L760) |
| POST | `/collectors/upgrade` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:739](../server/src/routes/admin/collectorsDc.js#L739) |
| GET | `/data-source` | 역할 `admin` | [server/src/routes/admin/vcenters.js:132](../server/src/routes/admin/vcenters.js#L132) |
| PUT | `/data-source` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:137](../server/src/routes/admin/vcenters.js#L137) |
| GET | `/datacenter-order` | 역할 `admin` | [server/src/routes/admin/collectorsDc.js:630](../server/src/routes/admin/collectorsDc.js#L630) |
| PUT | `/datacenter-order` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:643](../server/src/routes/admin/collectorsDc.js#L643) |
| GET | `/datacenters` | 역할 `admin` | [server/src/routes/admin/collectorsDc.js:473](../server/src/routes/admin/collectorsDc.js#L473) |
| POST | `/datacenters` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/collectorsDc.js:487](../server/src/routes/admin/collectorsDc.js#L487) |
| DELETE | `/datacenters/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:623](../server/src/routes/admin/collectorsDc.js#L623) |
| PUT | `/datacenters/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/collectorsDc.js:616](../server/src/routes/admin/collectorsDc.js#L616) |
| PUT | `/datacenters/assign` | 역할 `admin` · `fullReadWriteScopeOnlyWith` | [server/src/routes/admin/collectorsDc.js:495](../server/src/routes/admin/collectorsDc.js#L495) |
| PUT | `/datacenters/device-site-assign` | 역할 `admin` · `deviceSiteGate` · `siteDetailOnly` | [server/src/routes/admin/collectorsDc.js:594](../server/src/routes/admin/collectorsDc.js#L594) |
| GET | `/datacenters/device-sites` | 역할 `admin` · `deviceSiteGate` · `siteDetailOnly` | [server/src/routes/admin/collectorsDc.js:579](../server/src/routes/admin/collectorsDc.js#L579) |
| PUT | `/datacenters/site-assign` | 역할 `admin` · `siteGate` · `siteDetailOnly` | [server/src/routes/admin/collectorsDc.js:540](../server/src/routes/admin/collectorsDc.js#L540) |
| GET | `/datacenters/sites` | 역할 `admin` · `siteGate` · `siteDetailOnly` | [server/src/routes/admin/collectorsDc.js:525](../server/src/routes/admin/collectorsDc.js#L525) |
| POST | `/deep-search/probe` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:396](../server/src/routes/admin/backupNetSec.js#L396) |
| GET | `/dir-usage` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/dirUsage.js:31](../server/src/routes/admin/dirUsage.js#L31) |
| PUT | `/dir-usage` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/dirUsage.js:48](../server/src/routes/admin/dirUsage.js#L48) |
| GET | `/dir-usage/history/:targetId` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/dirUsage.js:71](../server/src/routes/admin/dirUsage.js#L71) |
| GET | `/dir-usage/preview/:id` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/dirUsage.js:94](../server/src/routes/admin/dirUsage.js#L94) |
| POST | `/dir-usage/run` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/dirUsage.js:63](../server/src/routes/admin/dirUsage.js#L63) |
| GET | `/dir-usage/scan/:id` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/dirUsage.js:79](../server/src/routes/admin/dirUsage.js#L79) |
| GET | `/edge-move` | 역할 `admin` · `edgeMoveGate` · `edgeMoveDetailOnly` | [server/src/routes/admin/edgeMove.js:18](../server/src/routes/admin/edgeMove.js#L18) |
| POST | `/edge-move` | 역할 `admin` · `edgeMoveGate` · `edgeMoveDetailOnly` | [server/src/routes/admin/edgeMove.js:34](../server/src/routes/admin/edgeMove.js#L34) |
| GET | `/edge-move/history` | 역할 `admin` · `edgeMoveGate` · `edgeMoveDetailOnly` | [server/src/routes/admin/edgeMove.js:26](../server/src/routes/admin/edgeMove.js#L26) |
| POST | `/edge-users-bulk` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/gpuGuest.js:342](../server/src/routes/admin/gpuGuest.js#L342) |
| GET | `/edge-users/:agent` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/gpuGuest.js:328](../server/src/routes/admin/gpuGuest.js#L328) |
| POST | `/edge-users/:agent` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `textFields` | [server/src/routes/admin/gpuGuest.js:337](../server/src/routes/admin/gpuGuest.js#L337) |
| DELETE | `/edge-users/:agent/:username` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/gpuGuest.js:348](../server/src/routes/admin/gpuGuest.js#L348) |
| GET | `/edge-users/agents` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/gpuGuest.js:315](../server/src/routes/admin/gpuGuest.js#L315) |
| GET | `/emergency-stop` | 역할 `admin` | [server/src/routes/admin/statusTools.js:52](../server/src/routes/admin/statusTools.js#L52) |
| POST | `/emergency-stop` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:61](../server/src/routes/admin/statusTools.js#L61) |
| GET | `/geocode` | 역할 `admin` | [server/src/routes/admin/nsxImport.js:91](../server/src/routes/admin/nsxImport.js#L91) |
| GET | `/gpu-guest/deploy/:agent` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/gpuGuest.js:297](../server/src/routes/admin/gpuGuest.js#L297) |
| PUT | `/gpu-guest/deploy/:agent` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/gpuGuest.js:301](../server/src/routes/admin/gpuGuest.js#L301) |
| GET | `/gpu-guest/deploy/agents` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/gpuGuest.js:279](../server/src/routes/admin/gpuGuest.js#L279) |
| GET | `/gpu-guest/diag` | 역할 `admin` · `fleetReadOnly` | [server/src/routes/admin/gpuGuest.js:237](../server/src/routes/admin/gpuGuest.js#L237) |
| GET | `/gpu-guest/settings` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:195](../server/src/routes/admin/gpuGuest.js#L195) |
| PUT | `/gpu-guest/settings` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:201](../server/src/routes/admin/gpuGuest.js#L201) |
| POST | `/gpu-guest/test` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:488](../server/src/routes/admin/gpuGuest.js#L488) |
| POST | `/gpu-guest/test-ssh` | 역할 `admin` · `rawIpFleetOnly` · `textFields` | [server/src/routes/admin/gpuGuest.js:703](../server/src/routes/admin/gpuGuest.js#L703) |
| GET | `/gpu-guest/vms` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:244](../server/src/routes/admin/gpuGuest.js#L244) |
| GET | `/gpu-physical` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:354](../server/src/routes/admin/gpuGuest.js#L354) |
| POST | `/gpu-physical` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/gpuGuest.js:358](../server/src/routes/admin/gpuGuest.js#L358) |
| DELETE | `/gpu-physical/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/gpuGuest.js:368](../server/src/routes/admin/gpuGuest.js#L368) |
| PUT | `/gpu-physical/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/gpuGuest.js:363](../server/src/routes/admin/gpuGuest.js#L363) |
| POST | `/gpu-physical/auto-register` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/gpuGuest.js:377](../server/src/routes/admin/gpuGuest.js#L377) |
| POST | `/gpu-physical/bulk-auto-register` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/gpuGuest.js:405](../server/src/routes/admin/gpuGuest.js#L405) |
| POST | `/gpu-physical/poll` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/gpuGuest.js:372](../server/src/routes/admin/gpuGuest.js#L372) |
| POST | `/gpu-physical/test` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/gpuGuest.js:437](../server/src/routes/admin/gpuGuest.js#L437) |
| POST | `/gpu/collect-util` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:168](../server/src/routes/admin/gpuGuest.js#L168) |
| POST | `/guest/add-user` | 역할 `admin` · `textFields` | [server/src/routes/admin/backupNetSec.js:369](../server/src/routes/admin/backupNetSec.js#L369) |
| GET | `/horizon` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:27](../server/src/routes/admin/horizonAssign.js#L27) |
| POST | `/horizon` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/horizonAssign.js:28](../server/src/routes/admin/horizonAssign.js#L28) |
| DELETE | `/horizon/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:33](../server/src/routes/admin/horizonAssign.js#L33) |
| GET | `/horizon/servers/export.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:78](../server/src/routes/admin/horizonAssign.js#L78) |
| GET | `/horizon/servers/export.txt` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:86](../server/src/routes/admin/horizonAssign.js#L86) |
| POST | `/horizon/servers/import` | 역할 `admin` · `csvPerm` · `fleetOnly` · `textFields` | [server/src/routes/admin/horizonAssign.js:152](../server/src/routes/admin/horizonAssign.js#L152) |
| POST | `/horizon/servers/import/test` | 역할 `admin` · `csvPerm` · `fleetOnly` · `textFields` | [server/src/routes/admin/horizonAssign.js:110](../server/src/routes/admin/horizonAssign.js#L110) |
| GET | `/horizon/servers/import/test/:id` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:142](../server/src/routes/admin/horizonAssign.js#L142) |
| GET | `/horizon/servers/sample.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:94](../server/src/routes/admin/horizonAssign.js#L94) |
| GET | `/horizon/servers/sample.txt` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/horizonAssign.js:100](../server/src/routes/admin/horizonAssign.js#L100) |
| POST | `/horizon/test` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/horizonAssign.js:38](../server/src/routes/admin/horizonAssign.js#L38) |
| GET | `/host-access` | 역할 `admin` · `fleetReadOnly` · `requireSettingsOwner` | [server/src/routes/admin/hostAccess.js:34](../server/src/routes/admin/hostAccess.js#L34) |
| POST | `/host-access/apply` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` | [server/src/routes/admin/hostAccess.js:49](../server/src/routes/admin/hostAccess.js#L49) |
| POST | `/host-access/confirm` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` | [server/src/routes/admin/hostAccess.js:55](../server/src/routes/admin/hostAccess.js#L55) |
| PUT | `/host-access/draft` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/hostAccess.js:39](../server/src/routes/admin/hostAccess.js#L39) |
| POST | `/host-access/plan` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/hostAccess.js:46](../server/src/routes/admin/hostAccess.js#L46) |
| POST | `/host-access/revert` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/hostAccess.js:61](../server/src/routes/admin/hostAccess.js#L61) |
| GET | `/hyperv` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:40](../server/src/routes/admin/hyperv.js#L40) |
| POST | `/hyperv` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:56](../server/src/routes/admin/hyperv.js#L56) |
| DELETE | `/hyperv/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:127](../server/src/routes/admin/hyperv.js#L127) |
| POST | `/hyperv/:id/collect` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:118](../server/src/routes/admin/hyperv.js#L118) |
| POST | `/hyperv/collect-all` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:112](../server/src/routes/admin/hyperv.js#L112) |
| POST | `/hyperv/test` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/hyperv.js:83](../server/src/routes/admin/hyperv.js#L83) |
| GET | `/idrac` | 역할 `admin` | [server/src/routes/admin/idracCore.js:227](../server/src/routes/admin/idracCore.js#L227) |
| POST | `/idrac` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracCore.js:289](../server/src/routes/admin/idracCore.js#L289) |
| GET | `/idrac-edge-ranges` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:420](../server/src/routes/admin/idracScan.js#L420) |
| DELETE | `/idrac-edge-ranges/:agent` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:543](../server/src/routes/admin/idracScan.js#L543) |
| POST | `/idrac-edge-ranges/approve` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:478](../server/src/routes/admin/idracScan.js#L478) |
| POST | `/idrac-edge-ranges/cancel` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:533](../server/src/routes/admin/idracScan.js#L533) |
| POST | `/idrac-edge-ranges/convert` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:450](../server/src/routes/admin/idracScan.js#L450) |
| POST | `/idrac-edge-ranges/remove-deleted` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:507](../server/src/routes/admin/idracScan.js#L507) |
| POST | `/idrac-edge-ranges/revert` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:465](../server/src/routes/admin/idracScan.js#L465) |
| POST | `/idrac-edge-ranges/scan` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:517](../server/src/routes/admin/idracScan.js#L517) |
| GET | `/idrac-edge-ranges/scan-requests` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:528](../server/src/routes/admin/idracScan.js#L528) |
| DELETE | `/idrac/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:741](../server/src/routes/admin/idracScan.js#L741) |
| PUT | `/idrac/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:735](../server/src/routes/admin/idracScan.js#L735) |
| GET | `/idrac/:id/gpu-probe` | 역할 `admin` · `liveFleetOnly` | [server/src/routes/admin/idracScan.js:260](../server/src/routes/admin/idracScan.js#L260) |
| GET | `/idrac/:id/inventory` | 역할 `admin` | [server/src/routes/admin/idracScan.js:113](../server/src/routes/admin/idracScan.js#L113) |
| GET | `/idrac/:id/sensors` | 역할 `admin` | [server/src/routes/admin/idracScan.js:170](../server/src/routes/admin/idracScan.js#L170) |
| GET | `/idrac/:id/temp-history` | 역할 `admin` | [server/src/routes/admin/idracScan.js:214](../server/src/routes/admin/idracScan.js#L214) |
| GET | `/idrac/:id/trend` | 역할 `admin` | [server/src/routes/admin/idracTrend.js:871](../server/src/routes/admin/idracTrend.js#L871) |
| GET | `/idrac/:id/trend/hourly` | 역할 `admin` | [server/src/routes/admin/idracTrend.js:832](../server/src/routes/admin/idracTrend.js#L832) |
| GET | `/idrac/:id/vcenter-host` | 역할 `admin` | [server/src/routes/admin/idracScan.js:137](../server/src/routes/admin/idracScan.js#L137) |
| POST | `/idrac/assign-vcenter` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:723](../server/src/routes/admin/idracScan.js#L723) |
| POST | `/idrac/bulk-add` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:292](../server/src/routes/admin/idracScan.js#L292) |
| POST | `/idrac/delete` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:710](../server/src/routes/admin/idracScan.js#L710) |
| POST | `/idrac/expand-ips` | 역할 `admin` · `listOrText` | [server/src/routes/admin/idracScan.js:285](../server/src/routes/admin/idracScan.js#L285) |
| GET | `/idrac/firmware-inventory` | 역할 `admin` | [server/src/routes/admin/idracCore.js:706](../server/src/routes/admin/idracCore.js#L706) |
| GET | `/idrac/gpu-inventory` | 역할 `admin` | [server/src/routes/admin/idracCore.js:742](../server/src/routes/admin/idracCore.js#L742) |
| GET | `/idrac/hardware-servers` | 역할 `admin` | [server/src/routes/admin/idracCore.js:532](../server/src/routes/admin/idracCore.js#L532) |
| GET | `/idrac/hardware-summary` | 역할 `admin` | [server/src/routes/admin/idracCore.js:340](../server/src/routes/admin/idracCore.js#L340) |
| POST | `/idrac/import` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/idracScan.js:274](../server/src/routes/admin/idracScan.js#L274) |
| GET | `/idrac/nic-models` | 역할 `admin` | [server/src/routes/admin/idracCore.js:453](../server/src/routes/admin/idracCore.js#L453) |
| GET | `/idrac/nic-speed` | 역할 `admin` | [server/src/routes/admin/idracCore.js:379](../server/src/routes/admin/idracCore.js#L379) |
| GET | `/idrac/parts-inventory` | 역할 `admin` | [server/src/routes/admin/idracCore.js:803](../server/src/routes/admin/idracCore.js#L803) |
| GET | `/idrac/parts-servers` | 역할 `admin` | [server/src/routes/admin/idracCore.js:822](../server/src/routes/admin/idracCore.js#L822) |
| GET | `/idrac/physical-board` | 역할 `admin` | [server/src/routes/admin/idracCore.js:645](../server/src/routes/admin/idracCore.js#L645) |
| GET | `/idrac/physical-board/detail` | 역할 `admin` | [server/src/routes/admin/idracCore.js:668](../server/src/routes/admin/idracCore.js#L668) |
| POST | `/idrac/poll` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracCore.js:307](../server/src/routes/admin/idracCore.js#L307) |
| POST | `/idrac/power-purge` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracCore.js:326](../server/src/routes/admin/idracCore.js#L326) |
| GET | `/idrac/power-settings` | 역할 `admin` | [server/src/routes/admin/idracCore.js:313](../server/src/routes/admin/idracCore.js#L313) |
| PUT | `/idrac/power-settings` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracCore.js:314](../server/src/routes/admin/idracCore.js#L314) |
| POST | `/idrac/register-scanned` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:364](../server/src/routes/admin/idracScan.js#L364) |
| POST | `/idrac/scan` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:301](../server/src/routes/admin/idracScan.js#L301) |
| GET | `/idrac/scan-agents` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:350](../server/src/routes/admin/idracScan.js#L350) |
| GET | `/idrac/scan-job-log` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:684](../server/src/routes/admin/idracScan.js#L684) |
| POST | `/idrac/scan-job/cancel` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:702](../server/src/routes/admin/idracScan.js#L702) |
| GET | `/idrac/scan-jobs` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:674](../server/src/routes/admin/idracScan.js#L674) |
| GET | `/idrac/scan-log` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:648](../server/src/routes/admin/idracScan.js#L648) |
| GET | `/idrac/scan-ranges` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:384](../server/src/routes/admin/idracScan.js#L384) |
| PUT | `/idrac/scan-ranges` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:394](../server/src/routes/admin/idracScan.js#L394) |
| DELETE | `/idrac/scan-ranges/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:402](../server/src/routes/admin/idracScan.js#L402) |
| GET | `/idrac/scan-ranges/export.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/idracScan.js:557](../server/src/routes/admin/idracScan.js#L557) |
| POST | `/idrac/scan-ranges/import` | 역할 `admin` · `csvPerm` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:578](../server/src/routes/admin/idracScan.js#L578) |
| PUT | `/idrac/scan-ranges/interval` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:662](../server/src/routes/admin/idracScan.js#L662) |
| GET | `/idrac/scan-ranges/sample.csv` | 역할 `admin` · `csvPerm` | [server/src/routes/admin/idracScan.js:572](../server/src/routes/admin/idracScan.js#L572) |
| POST | `/idrac/scan-ranges/scan` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracScan.js:636](../server/src/routes/admin/idracScan.js#L636) |
| GET | `/idrac/scan-ranges/status` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:645](../server/src/routes/admin/idracScan.js#L645) |
| POST | `/idrac/scan-ranges/stop` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:655](../server/src/routes/admin/idracScan.js#L655) |
| GET | `/idrac/scan-result` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/idracScan.js:341](../server/src/routes/admin/idracScan.js#L341) |
| GET | `/idrac/temps` | 역할 `admin` | [server/src/routes/admin/idracCore.js:588](../server/src/routes/admin/idracCore.js#L588) |
| POST | `/idrac/test` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/idracCore.js:299](../server/src/routes/admin/idracCore.js#L299) |
| GET | `/idrac/trend/export.csv` | 역할 `admin` · 권한 `data.csv` | [server/src/routes/admin/idracTrend.js:744](../server/src/routes/admin/idracTrend.js#L744) |
| GET | `/idrac/trend/export.xlsx` | 역할 `admin` · 권한 `data.csv` | [server/src/routes/admin/idracTrend.js:768](../server/src/routes/admin/idracTrend.js#L768) |
| GET | `/idrac/trend/resolve-host` | 역할 `admin` | [server/src/routes/admin/idracTrend.js:721](../server/src/routes/admin/idracTrend.js#L721) |
| GET | `/idrac/trend/servers` | 역할 `admin` | [server/src/routes/admin/idracTrend.js:655](../server/src/routes/admin/idracTrend.js#L655) |
| GET | `/idrac/trend/table` | 역할 `admin` | [server/src/routes/admin/idracTrend.js:662](../server/src/routes/admin/idracTrend.js#L662) |
| GET | `/idrac/unsupported` | 역할 `admin` | [server/src/routes/admin/idracCore.js:567](../server/src/routes/admin/idracCore.js#L567) |
| GET | `/ipam/changes` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:440](../server/src/routes/admin/centralIpam.js#L440) |
| GET | `/ipam/db-info` | 역할 `admin` | [server/src/routes/admin/centralIpam.js:75](../server/src/routes/admin/centralIpam.js#L75) |
| GET | `/ipam/report` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:458](../server/src/routes/admin/centralIpam.js#L458) |
| PUT | `/ipam/report` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:468](../server/src/routes/admin/centralIpam.js#L468) |
| POST | `/ipam/report/preview` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:474](../server/src/routes/admin/centralIpam.js#L474) |
| POST | `/ipam/report/send-now` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:481](../server/src/routes/admin/centralIpam.js#L481) |
| POST | `/ipam/scan/agent/delete` | 역할 `admin` · `fleetOnly` · `scanCfgWritable` · `textFields` | [server/src/routes/admin/centralIpam.js:360](../server/src/routes/admin/centralIpam.js#L360) |
| GET | `/ipam/scan/bm-os-suggest` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmOsSuggest.js:63](../server/src/routes/admin/bmOsSuggest.js#L63) |
| POST | `/ipam/scan/bm-os-suggest/apply` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/bmOsSuggest.js:72](../server/src/routes/admin/bmOsSuggest.js#L72) |
| GET | `/ipam/scan/import` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:247](../server/src/routes/admin/centralIpam.js#L247) |
| GET | `/ipam/scan/log` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:487](../server/src/routes/admin/centralIpam.js#L487) |
| GET | `/ipam/scan/migration` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:411](../server/src/routes/admin/centralIpam.js#L411) |
| POST | `/ipam/scan/migration/dismiss` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:434](../server/src/routes/admin/centralIpam.js#L434) |
| POST | `/ipam/scan/migration/move` | 역할 `admin` · `fleetOnly` · `scanCfgWritable` · `textFields` | [server/src/routes/admin/centralIpam.js:412](../server/src/routes/admin/centralIpam.js#L412) |
| POST | `/ipam/scan/migration/remove` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/centralIpam.js:424](../server/src/routes/admin/centralIpam.js#L424) |
| GET | `/ipam/scan/owners` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:239](../server/src/routes/admin/centralIpam.js#L239) |
| GET | `/ipam/scan/ranges` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:316](../server/src/routes/admin/centralIpam.js#L316) |
| GET | `/ipam/scan/ranges.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:512](../server/src/routes/admin/centralIpam.js#L512) |
| POST | `/ipam/scan/ranges/import` | 역할 `admin` · `csvPerm` · `fleetOnly` · `scanCfgWritable` · `textFields` | [server/src/routes/admin/centralIpam.js:523](../server/src/routes/admin/centralIpam.js#L523) |
| POST | `/ipam/scan/ranges/line` | 역할 `admin` · `fleetOnly` · `scanCfgWritable` · `textFields` | [server/src/routes/admin/centralIpam.js:334](../server/src/routes/admin/centralIpam.js#L334) |
| GET | `/ipam/scan/ranges/sample.csv` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:518](../server/src/routes/admin/centralIpam.js#L518) |
| GET | `/ipam/scan/results` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:499](../server/src/routes/admin/centralIpam.js#L499) |
| POST | `/ipam/scan/run` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:490](../server/src/routes/admin/centralIpam.js#L490) |
| GET | `/ipam/scan/schedule` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:448](../server/src/routes/admin/centralIpam.js#L448) |
| GET | `/ipam/scan/settings` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:138](../server/src/routes/admin/centralIpam.js#L138) |
| PUT | `/ipam/scan/settings` | 역할 `admin` · `fleetOnly` · `scanCfgWritable` · `textFields` · `listOrText` | [server/src/routes/admin/centralIpam.js:170](../server/src/routes/admin/centralIpam.js#L170) |
| GET | `/ipam/scan/status` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:495](../server/src/routes/admin/centralIpam.js#L495) |
| GET | `/ipam/scan/suggest` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:202](../server/src/routes/admin/centralIpam.js#L202) |
| GET | `/ipam/settings` | 역할 `admin` | [server/src/routes/admin/centralIpam.js:105](../server/src/routes/admin/centralIpam.js#L105) |
| PUT | `/ipam/settings` | 역할 `admin` | [server/src/routes/admin/centralIpam.js:111](../server/src/routes/admin/centralIpam.js#L111) |
| PUT | `/ipam/vc-ranges` | 역할 `admin` · `textFields` · `listOrText` | [server/src/routes/admin/centralIpam.js:548](../server/src/routes/admin/centralIpam.js#L548) |
| DELETE | `/ipam/vc-ranges/:vcenterId` | 역할 `admin` | [server/src/routes/admin/centralIpam.js:608](../server/src/routes/admin/centralIpam.js#L608) |
| POST | `/ipam/vc-ranges/import` | 역할 `admin` · `csvPerm` · `textFields` | [server/src/routes/admin/centralIpam.js:629](../server/src/routes/admin/centralIpam.js#L629) |
| GET | `/ipam/vc-ranges/sample.csv` | 역할 `admin` · `csvPerm` | [server/src/routes/admin/centralIpam.js:623](../server/src/routes/admin/centralIpam.js#L623) |
| POST | `/ipam/vc-ranges/scan` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/centralIpam.js:614](../server/src/routes/admin/centralIpam.js#L614) |
| GET | `/ipam/vc-ranges/suggest` | 역할 `admin` | [server/src/routes/admin/centralIpam.js:572](../server/src/routes/admin/centralIpam.js#L572) |
| GET | `/llm-config` | 역할 `admin` | [server/src/routes/admin/deployLlm.js:623](../server/src/routes/admin/deployLlm.js#L623) |
| PUT | `/llm-config` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:624](../server/src/routes/admin/deployLlm.js#L624) |
| POST | `/llm-test` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:631](../server/src/routes/admin/deployLlm.js#L631) |
| GET | `/local-collector` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/localCollector.js:17](../server/src/routes/admin/localCollector.js#L17) |
| PUT | `/local-collector/vcenters` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/localCollector.js:23](../server/src/routes/admin/localCollector.js#L23) |
| GET | `/log-analysis` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/logAnalysis.js:24](../server/src/routes/admin/logAnalysis.js#L24) |
| POST | `/log-analysis/journal` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/admin/logAnalysis.js:47](../server/src/routes/admin/logAnalysis.js#L47) |
| GET | `/log-analysis/meta` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/logAnalysis.js:41](../server/src/routes/admin/logAnalysis.js#L41) |
| POST | `/log-analysis/paste` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/logAnalysis.js:56](../server/src/routes/admin/logAnalysis.js#L56) |
| GET | `/login-history` | 역할 `admin` · `loginHistoryFullScope` | [server/src/routes/admin/opsSettings.js:215](../server/src/routes/admin/opsSettings.js#L215) |
| GET | `/logs` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:94](../server/src/routes/admin/statusTools.js#L94) |
| GET | `/mail` | 역할 `admin` | [server/src/routes/admin/mail.js:61](../server/src/routes/admin/mail.js#L61) |
| PUT | `/mail` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/mail.js:69](../server/src/routes/admin/mail.js#L69) |
| POST | `/mail/test` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/mail.js:103](../server/src/routes/admin/mail.js#L103) |
| GET | `/memtrack` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:212](../server/src/routes/admin/statusTools.js#L212) |
| GET | `/metrics/settings` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:149](../server/src/routes/admin/gpuGuest.js#L149) |
| PUT | `/metrics/settings` | 역할 `admin` | [server/src/routes/admin/gpuGuest.js:153](../server/src/routes/admin/gpuGuest.js#L153) |
| GET | `/net/agents` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:276](../server/src/routes/admin/backupNetSec.js#L276) |
| GET | `/net/capture` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:308](../server/src/routes/admin/backupNetSec.js#L308) |
| POST | `/net/capture` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:283](../server/src/routes/admin/backupNetSec.js#L283) |
| GET | `/net/history` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:325](../server/src/routes/admin/backupNetSec.js#L325) |
| DELETE | `/net/history/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:327](../server/src/routes/admin/backupNetSec.js#L327) |
| GET | `/net/history/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:326](../server/src/routes/admin/backupNetSec.js#L326) |
| GET | `/net/log-issues` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:352](../server/src/routes/admin/backupNetSec.js#L352) |
| GET | `/net/monitors` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:331](../server/src/routes/admin/backupNetSec.js#L331) |
| PUT | `/net/monitors` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:337](../server/src/routes/admin/backupNetSec.js#L337) |
| DELETE | `/net/monitors/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:349](../server/src/routes/admin/backupNetSec.js#L349) |
| POST | `/net/monitors/:id/run` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:350](../server/src/routes/admin/backupNetSec.js#L350) |
| POST | `/net/pcap` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:314](../server/src/routes/admin/backupNetSec.js#L314) |
| GET | `/nfs-mounts` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nfsMounts.js:18](../server/src/routes/admin/nfsMounts.js#L18) |
| POST | `/nfs-mounts` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nfsMounts.js:25](../server/src/routes/admin/nfsMounts.js#L25) |
| DELETE | `/nfs-mounts/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nfsMounts.js:33](../server/src/routes/admin/nfsMounts.js#L33) |
| POST | `/nfs-mounts/:id/mount` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nfsMounts.js:41](../server/src/routes/admin/nfsMounts.js#L41) |
| POST | `/nfs-mounts/:id/umount` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nfsMounts.js:49](../server/src/routes/admin/nfsMounts.js#L49) |
| GET | `/nsx/managers` | 역할 `admin` | [server/src/routes/admin/nsxImport.js:60](../server/src/routes/admin/nsxImport.js#L60) |
| POST | `/nsx/managers` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:71](../server/src/routes/admin/nsxImport.js#L71) |
| DELETE | `/nsx/managers/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:81](../server/src/routes/admin/nsxImport.js#L81) |
| PUT | `/nsx/managers/:id` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:76](../server/src/routes/admin/nsxImport.js#L76) |
| POST | `/nsx/managers/test` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:86](../server/src/routes/admin/nsxImport.js#L86) |
| POST | `/ollama-deploy` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `textFields` | [server/src/routes/admin/deployLlm.js:645](../server/src/routes/admin/deployLlm.js#L645) |
| POST | `/ollama-deploy/test` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:642](../server/src/routes/admin/deployLlm.js#L642) |
| GET | `/os-scan` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:394](../server/src/routes/admin/opsSettings.js#L394) |
| GET | `/os-scan/probe` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:448](../server/src/routes/admin/opsSettings.js#L448) |
| GET | `/os-scan/results` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:429](../server/src/routes/admin/opsSettings.js#L429) |
| GET | `/os-scan/results.csv` | 역할 `admin` · `csvPerm` | [server/src/routes/admin/opsSettings.js:433](../server/src/routes/admin/opsSettings.js#L433) |
| POST | `/os-scan/run` | 역할 `admin` · `textFields` | [server/src/routes/admin/opsSettings.js:405](../server/src/routes/admin/opsSettings.js#L405) |
| PUT | `/os-scan/settings` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:397](../server/src/routes/admin/opsSettings.js#L397) |
| GET | `/packages` | 역할 `admin` | [server/src/routes/admin/deployLlm.js:111](../server/src/routes/admin/deployLlm.js#L111) |
| POST | `/packages/download` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:135](../server/src/routes/admin/deployLlm.js#L135) |
| PUT | `/packages/settings` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:125](../server/src/routes/admin/deployLlm.js#L125) |
| GET | `/perf` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:27](../server/src/routes/admin/perfMonitor.js#L27) |
| POST | `/perf/cpu/profile` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:67](../server/src/routes/admin/perfMonitor.js#L67) |
| DELETE | `/perf/cpu/profiles` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:83](../server/src/routes/admin/perfMonitor.js#L83) |
| GET | `/perf/cpu/profiles/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:76](../server/src/routes/admin/perfMonitor.js#L76) |
| DELETE | `/perf/hangs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:96](../server/src/routes/admin/perfMonitor.js#L96) |
| GET | `/perf/hangs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:90](../server/src/routes/admin/perfMonitor.js#L90) |
| POST | `/perf/measure` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/admin/perfMonitor.js:57](../server/src/routes/admin/perfMonitor.js#L57) |
| PUT | `/perf/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/admin/perfMonitor.js:39](../server/src/routes/admin/perfMonitor.js#L39) |
| GET | `/permissions` | 역할 `admin` | [server/src/routes/admin/users.js:156](../server/src/routes/admin/users.js#L156) |
| PUT | `/permissions` | 역할 `admin` | [server/src/routes/admin/users.js:222](../server/src/routes/admin/users.js#L222) |
| POST | `/permissions/reset` | 역할 `admin` | [server/src/routes/admin/users.js:243](../server/src/routes/admin/users.js#L243) |
| GET | `/portal-db` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:119](../server/src/routes/admin/statusTools.js#L119) |
| GET | `/portal-db/guide` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:123](../server/src/routes/admin/statusTools.js#L123) |
| GET | `/portal-db/health` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:137](../server/src/routes/admin/statusTools.js#L137) |
| GET | `/portal-db/location` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/statusTools.js:156](../server/src/routes/admin/statusTools.js#L156) |
| POST | `/portal-db/location/preflight` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/statusTools.js:172](../server/src/routes/admin/statusTools.js#L172) |
| POST | `/portal-db/location/script` | 역할 `admin` · `fleetOnly` · `textFields` | [server/src/routes/admin/statusTools.js:182](../server/src/routes/admin/statusTools.js#L182) |
| POST | `/provision/jobs` | 역할 `admin` · `textFields` | [server/src/routes/admin/opsSettings.js:454](../server/src/routes/admin/opsSettings.js#L454) |
| DELETE | `/provision/saved/:id` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:500](../server/src/routes/admin/opsSettings.js#L500) |
| PUT | `/provision/saved/:id` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:495](../server/src/routes/admin/opsSettings.js#L495) |
| GET | `/pwrotate/ad` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:622](../server/src/routes/admin/pwrotate.js#L622) |
| DELETE | `/pwrotate/ad/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:633](../server/src/routes/admin/pwrotate.js#L633) |
| PUT | `/pwrotate/ad/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:623](../server/src/routes/admin/pwrotate.js#L623) |
| GET | `/pwrotate/ad/:id/computers` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:646](../server/src/routes/admin/pwrotate.js#L646) |
| POST | `/pwrotate/ad/:id/sync` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:640](../server/src/routes/admin/pwrotate.js#L640) |
| POST | `/pwrotate/campaigns/rejudge` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:526](../server/src/routes/admin/pwrotate.js#L526) |
| GET | `/pwrotate/extra-targets` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:383](../server/src/routes/admin/pwrotate.js#L383) |
| POST | `/pwrotate/extra-targets` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:384](../server/src/routes/admin/pwrotate.js#L384) |
| DELETE | `/pwrotate/extra-targets/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:391](../server/src/routes/admin/pwrotate.js#L391) |
| GET | `/pwrotate/ledger` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:537](../server/src/routes/admin/pwrotate.js#L537) |
| GET | `/pwrotate/ledger/history` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:543](../server/src/routes/admin/pwrotate.js#L543) |
| POST | `/pwrotate/ledger/offsite` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:592](../server/src/routes/admin/pwrotate.js#L592) |
| POST | `/pwrotate/ledger/offsite-test` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:600](../server/src/routes/admin/pwrotate.js#L600) |
| POST | `/pwrotate/ledger/rederive` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:562](../server/src/routes/admin/pwrotate.js#L562) |
| POST | `/pwrotate/ledger/reveal` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:547](../server/src/routes/admin/pwrotate.js#L547) |
| POST | `/pwrotate/marks` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:398](../server/src/routes/admin/pwrotate.js#L398) |
| POST | `/pwrotate/ops` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:407](../server/src/routes/admin/pwrotate.js#L407) |
| GET | `/pwrotate/ops/:id` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:418](../server/src/routes/admin/pwrotate.js#L418) |
| POST | `/pwrotate/ops/:id/approval-cancel` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:473](../server/src/routes/admin/pwrotate.js#L473) |
| POST | `/pwrotate/ops/:id/approve` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:467](../server/src/routes/admin/pwrotate.js#L467) |
| POST | `/pwrotate/ops/:id/close` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:505](../server/src/routes/admin/pwrotate.js#L505) |
| GET | `/pwrotate/ops/:id/close-preview` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:430](../server/src/routes/admin/pwrotate.js#L430) |
| POST | `/pwrotate/ops/:id/plan` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:441](../server/src/routes/admin/pwrotate.js#L441) |
| POST | `/pwrotate/ops/:id/precheck` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:434](../server/src/routes/admin/pwrotate.js#L434) |
| POST | `/pwrotate/ops/:id/resolve` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:498](../server/src/routes/admin/pwrotate.js#L498) |
| POST | `/pwrotate/ops/:id/retry` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:492](../server/src/routes/admin/pwrotate.js#L492) |
| POST | `/pwrotate/ops/:id/stop` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:479](../server/src/routes/admin/pwrotate.js#L479) |
| GET | `/pwrotate/ops/:id/targets` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:424](../server/src/routes/admin/pwrotate.js#L424) |
| POST | `/pwrotate/ops/:id/verify` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:485](../server/src/routes/admin/pwrotate.js#L485) |
| POST | `/pwrotate/ops/:id/wave` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:460](../server/src/routes/admin/pwrotate.js#L460) |
| GET | `/pwrotate/ops/:id/wave-preview` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:451](../server/src/routes/admin/pwrotate.js#L451) |
| GET | `/pwrotate/policy` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:369](../server/src/routes/admin/pwrotate.js#L369) |
| GET | `/pwrotate/policy/export` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `csvPerm` · `pwSafe` | [server/src/routes/admin/pwrotate.js:374](../server/src/routes/admin/pwrotate.js#L374) |
| PUT | `/pwrotate/settings` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:325](../server/src/routes/admin/pwrotate.js#L325) |
| POST | `/pwrotate/settings/approval-cancel` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:355](../server/src/routes/admin/pwrotate.js#L355) |
| POST | `/pwrotate/settings/approve` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `requireOwnOtp` · `pwSafe` | [server/src/routes/admin/pwrotate.js:346](../server/src/routes/admin/pwrotate.js#L346) |
| GET | `/pwrotate/status` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:310](../server/src/routes/admin/pwrotate.js#L310) |
| GET | `/pwrotate/survey` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:610](../server/src/routes/admin/pwrotate.js#L610) |
| GET | `/pwrotate/survey/export` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `csvPerm` · `pwSafe` | [server/src/routes/admin/pwrotate.js:611](../server/src/routes/admin/pwrotate.js#L611) |
| GET | `/pwrotate/targets` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` · `pwSafe` | [server/src/routes/admin/pwrotate.js:363](../server/src/routes/admin/pwrotate.js#L363) |
| POST | `/release-notes` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:661](../server/src/routes/admin/deployLlm.js#L661) |
| DELETE | `/release-notes/:version` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/deployLlm.js:665](../server/src/routes/admin/deployLlm.js#L665) |
| GET | `/report/daily` | 역할 `admin` | [server/src/routes/admin/opsSettings.js:245](../server/src/routes/admin/opsSettings.js#L245) |
| PUT | `/report/daily` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/opsSettings.js:246](../server/src/routes/admin/opsSettings.js#L246) |
| POST | `/report/daily/run` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/opsSettings.js:252](../server/src/routes/admin/opsSettings.js#L252) |
| GET | `/room-temp` | 역할 `admin` | [server/src/routes/admin/idracCore.js:212](../server/src/routes/admin/idracCore.js#L212) |
| GET | `/room-temp/history` | 역할 `admin` | [server/src/routes/admin/idracCore.js:171](../server/src/routes/admin/idracCore.js#L171) |
| GET | `/room-temp/spark` | 역할 `admin` | [server/src/routes/admin/idracCore.js:197](../server/src/routes/admin/idracCore.js#L197) |
| GET | `/secfeed` | `SECFEED_READ_GATES` | [server/src/routes/admin/secfeed.js:64](../server/src/routes/admin/secfeed.js#L64) |
| POST | `/secfeed/check` | `SECFEED_WRITE_GATES` | [server/src/routes/admin/secfeed.js:85](../server/src/routes/admin/secfeed.js#L85) |
| GET | `/secfeed/data` | `SECFEED_READ_GATES` | [server/src/routes/admin/secfeed.js:70](../server/src/routes/admin/secfeed.js#L70) |
| POST | `/secfeed/import` | 권한 `data.csv` · `SECFEED_WRITE_GATES` · `importPrecheck` · `express.raw` | [server/src/routes/admin/secfeed.js:91](../server/src/routes/admin/secfeed.js#L91) |
| POST | `/secfeed/release-hold` | `SECFEED_WRITE_GATES` | [server/src/routes/admin/secfeed.js:110](../server/src/routes/admin/secfeed.js#L110) |
| POST | `/secfeed/rollback` | `SECFEED_WRITE_GATES` | [server/src/routes/admin/secfeed.js:103](../server/src/routes/admin/secfeed.js#L103) |
| PUT | `/secfeed/settings` | `SECFEED_WRITE_GATES` | [server/src/routes/admin/secfeed.js:76](../server/src/routes/admin/secfeed.js#L76) |
| GET | `/secrets/policy` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/opsSettings.js:300](../server/src/routes/admin/opsSettings.js#L300) |
| PUT | `/secrets/policy` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/opsSettings.js:303](../server/src/routes/admin/opsSettings.js#L303) |
| GET | `/security/guest-scans` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:447](../server/src/routes/admin/backupNetSec.js#L447) |
| PUT | `/security/guest-scans` | 역할 `admin` · `textFields` | [server/src/routes/admin/backupNetSec.js:458](../server/src/routes/admin/backupNetSec.js#L458) |
| DELETE | `/security/guest-scans/:id` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:481](../server/src/routes/admin/backupNetSec.js#L481) |
| POST | `/security/guest-scans/:id/run` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:482](../server/src/routes/admin/backupNetSec.js#L482) |
| GET | `/security/login-fails` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:419](../server/src/routes/admin/backupNetSec.js#L419) |
| POST | `/security/login-fails/run` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:437](../server/src/routes/admin/backupNetSec.js#L437) |
| PUT | `/security/login-fails/settings` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:436](../server/src/routes/admin/backupNetSec.js#L436) |
| GET | `/security/login-fails/status` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/backupNetSec.js:435](../server/src/routes/admin/backupNetSec.js#L435) |
| GET | `/security/net-issues` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:440](../server/src/routes/admin/backupNetSec.js#L440) |
| GET | `/security/peer-trust` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/peerTrust.js:78](../server/src/routes/admin/peerTrust.js#L78) |
| POST | `/security/peer-trust/approve` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/peerTrust.js:90](../server/src/routes/admin/peerTrust.js#L90) |
| POST | `/security/peer-trust/approve-observed` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/peerTrust.js:140](../server/src/routes/admin/peerTrust.js#L140) |
| PUT | `/security/peer-trust/policy` | 역할 `admin` · `fleetOnly` · `requireSettingsOwner` | [server/src/routes/admin/peerTrust.js:154](../server/src/routes/admin/peerTrust.js#L154) |
| POST | `/security/peer-trust/reject` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/peerTrust.js:118](../server/src/routes/admin/peerTrust.js#L118) |
| POST | `/security/peer-trust/remove` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/peerTrust.js:130](../server/src/routes/admin/peerTrust.js#L130) |
| GET | `/security/self-check` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/securityCheck.js:22](../server/src/routes/admin/securityCheck.js#L22) |
| GET | `/security/session` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/opsSettings.js:329](../server/src/routes/admin/opsSettings.js#L329) |
| PUT | `/security/session` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/opsSettings.js:335](../server/src/routes/admin/opsSettings.js#L335) |
| GET | `/settings/status` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/settingsStatus.js:27](../server/src/routes/admin/settingsStatus.js#L27) |
| GET | `/status` | 역할 `admin` | [server/src/routes/admin/statusTools.js:220](../server/src/routes/admin/statusTools.js#L220) |
| GET | `/tool-categories` | — | [server/src/routes/admin/toolCategories.js:20](../server/src/routes/admin/toolCategories.js#L20) |
| PUT | `/tool-categories` | 역할 `admin` · `fleetOnly` | [server/src/routes/admin/toolCategories.js:30](../server/src/routes/admin/toolCategories.js#L30) |
| GET | `/tool-categories/preset` | 역할 `admin` | [server/src/routes/admin/toolCategories.js:50](../server/src/routes/admin/toolCategories.js#L50) |
| GET | `/usage/export.csv` | 역할 `admin` · 권한 `data.csv` · `requireSettingsOwner` | [server/src/routes/admin/usage.js:59](../server/src/routes/admin/usage.js#L59) |
| POST | `/usage/purge` | 역할 `admin` · `requireSettingsOwner` · `reauth` | [server/src/routes/admin/usage.js:92](../server/src/routes/admin/usage.js#L92) |
| GET | `/usage/report` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/usage.js:47](../server/src/routes/admin/usage.js#L47) |
| GET | `/usage/settings` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/usage.js:72](../server/src/routes/admin/usage.js#L72) |
| PUT | `/usage/settings` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/usage.js:84](../server/src/routes/admin/usage.js#L84) |
| GET | `/usage/user/:user` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/admin/usage.js:52](../server/src/routes/admin/usage.js#L52) |
| PUT | `/user-tools/:username` | 역할 `admin` | [server/src/routes/admin/users.js:195](../server/src/routes/admin/users.js#L195) |
| GET | `/users` | 역할 `admin` | [server/src/routes/admin/users.js:110](../server/src/routes/admin/users.js#L110) |
| POST | `/users` | 역할 `admin` | [server/src/routes/admin/users.js:120](../server/src/routes/admin/users.js#L120) |
| DELETE | `/users/:username` | 역할 `admin` | [server/src/routes/admin/users.js:145](../server/src/routes/admin/users.js#L145) |
| PATCH | `/users/:username` | 역할 `admin` | [server/src/routes/admin/users.js:132](../server/src/routes/admin/users.js#L132) |
| DELETE | `/users/:username/password` | 역할 `admin` | [server/src/routes/admin/users.js:288](../server/src/routes/admin/users.js#L288) |
| POST | `/users/:username/password` | 역할 `admin` | [server/src/routes/admin/users.js:278](../server/src/routes/admin/users.js#L278) |
| POST | `/users/:username/totp/begin` | 역할 `admin` | [server/src/routes/admin/users.js:304](../server/src/routes/admin/users.js#L304) |
| POST | `/users/:username/totp/confirm` | 역할 `admin` | [server/src/routes/admin/users.js:311](../server/src/routes/admin/users.js#L311) |
| POST | `/users/:username/totp/disable` | 역할 `admin` | [server/src/routes/admin/users.js:323](../server/src/routes/admin/users.js#L323) |
| GET | `/vcenter-edge-registry` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:175](../server/src/routes/admin/vcenters.js#L175) |
| DELETE | `/vcenter-edge-registry/:agent` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:305](../server/src/routes/admin/vcenters.js#L305) |
| POST | `/vcenter-edge-registry/approve` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:269](../server/src/routes/admin/vcenters.js#L269) |
| POST | `/vcenter-edge-registry/convert` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:204](../server/src/routes/admin/vcenters.js#L204) |
| DELETE | `/vcenter-edge-registry/defaults/:agent` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:262](../server/src/routes/admin/vcenters.js#L262) |
| PUT | `/vcenter-edge-registry/defaults/:agent` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:247](../server/src/routes/admin/vcenters.js#L247) |
| POST | `/vcenter-edge-registry/dismiss` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:283](../server/src/routes/admin/vcenters.js#L283) |
| POST | `/vcenter-edge-registry/remove-deleted` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:293](../server/src/routes/admin/vcenters.js#L293) |
| POST | `/vcenter-edge-registry/revert` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:226](../server/src/routes/admin/vcenters.js#L226) |
| GET | `/vcenter-order` | 역할 `admin` | [server/src/routes/admin/vcenters.js:384](../server/src/routes/admin/vcenters.js#L384) |
| PUT | `/vcenter-order` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/vcenters.js:393](../server/src/routes/admin/vcenters.js#L393) |
| GET | `/vcenter/relay-test` | 역할 `admin` | [server/src/routes/admin/statusTools.js:102](../server/src/routes/admin/statusTools.js#L102) |
| GET | `/vcenters` | 역할 `admin` | [server/src/routes/admin/vcenters.js:149](../server/src/routes/admin/vcenters.js#L149) |
| POST | `/vcenters` | 역할 `admin` · `fleetWideOnly` · `textFields` | [server/src/routes/admin/vcenters.js:316](../server/src/routes/admin/vcenters.js#L316) |
| DELETE | `/vcenters/:id` | 역할 `admin` | [server/src/routes/admin/vcenters.js:333](../server/src/routes/admin/vcenters.js#L333) |
| PUT | `/vcenters/:id` | 역할 `admin` | [server/src/routes/admin/vcenters.js:324](../server/src/routes/admin/vcenters.js#L324) |
| POST | `/vcenters/import` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:98](../server/src/routes/admin/nsxImport.js#L98) |
| POST | `/vcenters/import-file` | 역할 `admin` · `csvPerm` · `fleetOnly` | [server/src/routes/admin/nsxImport.js:115](../server/src/routes/admin/nsxImport.js#L115) |
| GET | `/vcenters/import-suggestions` | 역할 `admin` · `csvPerm` | [server/src/routes/admin/nsxImport.js:107](../server/src/routes/admin/nsxImport.js#L107) |
| POST | `/vcenters/test` | 역할 `admin` | [server/src/routes/admin/vcenters.js:345](../server/src/routes/admin/vcenters.js#L345) |
| POST | `/vcenters/test-all` | 역할 `admin` | [server/src/routes/admin/vcenters.js:362](../server/src/routes/admin/vcenters.js#L362) |
| POST | `/vclogs/collect` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:268](../server/src/routes/admin/backupNetSec.js#L268) |
| PUT | `/vclogs/settings` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:248](../server/src/routes/admin/backupNetSec.js#L248) |
| GET | `/vclogs/status` | 역할 `admin` | [server/src/routes/admin/backupNetSec.js:245](../server/src/routes/admin/backupNetSec.js#L245) |
| GET | `/veeam/em` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeamEm.js:77](../server/src/routes/admin/veeamEm.js#L77) |
| POST | `/veeam/em` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeamEm.js:88](../server/src/routes/admin/veeamEm.js#L88) |
| DELETE | `/veeam/em/:id` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeamEm.js:100](../server/src/routes/admin/veeamEm.js#L100) |
| POST | `/veeam/em/:id/collect` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeamEm.js:145](../server/src/routes/admin/veeamEm.js#L145) |
| POST | `/veeam/em/:id/test` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeamEm.js:127](../server/src/routes/admin/veeamEm.js#L127) |
| PUT | `/veeam/em/map` | 역할 `admin` · `fleetWideOnly` · `textFields` | [server/src/routes/admin/veeamEm.js:115](../server/src/routes/admin/veeamEm.js#L115) |
| GET | `/veeam/servers` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:93](../server/src/routes/admin/veeam.js#L93) |
| POST | `/veeam/servers` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:124](../server/src/routes/admin/veeam.js#L124) |
| DELETE | `/veeam/servers/:id` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:144](../server/src/routes/admin/veeam.js#L144) |
| POST | `/veeam/servers/:id/collect` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:182](../server/src/routes/admin/veeam.js#L182) |
| POST | `/veeam/servers/:id/test` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:158](../server/src/routes/admin/veeam.js#L158) |
| GET | `/veeam/servers/export.csv` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:220](../server/src/routes/admin/veeam.js#L220) |
| GET | `/veeam/servers/export.txt` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:225](../server/src/routes/admin/veeam.js#L225) |
| POST | `/veeam/servers/import` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:276](../server/src/routes/admin/veeam.js#L276) |
| POST | `/veeam/servers/import/test` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:235](../server/src/routes/admin/veeam.js#L235) |
| GET | `/veeam/servers/import/test/:id` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:269](../server/src/routes/admin/veeam.js#L269) |
| GET | `/veeam/servers/sample.csv` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:230](../server/src/routes/admin/veeam.js#L230) |
| GET | `/veeam/servers/sample.txt` | 역할 `admin` · 권한 `data.csv` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:231](../server/src/routes/admin/veeam.js#L231) |
| GET | `/veeam/vc-accounts` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:77](../server/src/routes/admin/veeam.js#L77) |
| PUT | `/veeam/vc-accounts` | 역할 `admin` · `fleetWideOnly` | [server/src/routes/admin/veeam.js:78](../server/src/routes/admin/veeam.js#L78) |
| GET | `/vm/:id/hardware` | 권한 `vm.reconfig` | [server/src/routes/admin/collectorsDc.js:655](../server/src/routes/admin/collectorsDc.js#L655) |
| POST | `/vm/:id/reconfig` | 권한 `vm.reconfig` | [server/src/routes/admin/collectorsDc.js:685](../server/src/routes/admin/collectorsDc.js#L685) |

## `/api/auth`

로그인·OTP·`/me`. **로그인 전** 호출되므로 `requireEnrolled` 를 타지 않는다(내부 admin 라우트는 스스로 게이트한다).

**공통 게이트**(마운트·라우터 수준): `auditRouteOwnedMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| POST | `/activity` | — | [server/src/routes/auth.js:338](../server/src/routes/auth.js#L338) |
| GET | `/ad-config` | 역할 `admin` · `authMiddleware` · `requireEnrolled` · `adFleetOnly` | [server/src/routes/auth.js:419](../server/src/routes/auth.js#L419) |
| PUT | `/ad-config` | 역할 `admin` · `authMiddleware` · `requireEnrolled` · `adFleetOnly` · `requireSettingsOwner` | [server/src/routes/auth.js:429](../server/src/routes/auth.js#L429) |
| POST | `/ad-test` | 역할 `admin` · `authMiddleware` · `requireEnrolled` · `adFleetOnly` | [server/src/routes/auth.js:443](../server/src/routes/auth.js#L443) |
| GET | `/config` | — | [server/src/routes/auth.js:37](../server/src/routes/auth.js#L37) |
| POST | `/extend` | `authMiddleware` · `requireEnrolled` | [server/src/routes/auth.js:269](../server/src/routes/auth.js#L269) |
| POST | `/login` | — | [server/src/routes/auth.js:61](../server/src/routes/auth.js#L61) |
| POST | `/logout` | `authMiddleware` | [server/src/routes/auth.js:320](../server/src/routes/auth.js#L320) |
| GET | `/me` | `authMiddleware` | [server/src/routes/auth.js:239](../server/src/routes/auth.js#L239) |
| POST | `/totp/begin` | `authMiddleware` | [server/src/routes/auth.js:368](../server/src/routes/auth.js#L368) |
| POST | `/totp/confirm` | `authMiddleware` | [server/src/routes/auth.js:389](../server/src/routes/auth.js#L389) |

## `/api/ping`

네트워크 Ping 모니터링(조회=인증, 대상 관리=관리자).

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/edge/overview` | — | [server/src/routes/ping.js:272](../server/src/routes/ping.js#L272) |
| POST | `/edge/sync` | 역할 `admin` | [server/src/routes/ping.js:282](../server/src/routes/ping.js#L282) |
| POST | `/poll-now` | 역할 `admin` | [server/src/routes/ping.js:196](../server/src/routes/ping.js#L196) |
| POST | `/seed-vcenters` | 역할 `admin` | [server/src/routes/ping.js:232](../server/src/routes/ping.js#L232) |
| GET | `/series` | — | [server/src/routes/ping.js:103](../server/src/routes/ping.js#L103) |
| GET | `/settings` | — | [server/src/routes/ping.js:219](../server/src/routes/ping.js#L219) |
| PUT | `/settings` | 역할 `admin` | [server/src/routes/ping.js:223](../server/src/routes/ping.js#L223) |
| GET | `/status` | — | [server/src/routes/ping.js:85](../server/src/routes/ping.js#L85) |
| GET | `/targets` | — | [server/src/routes/ping.js:98](../server/src/routes/ping.js#L98) |
| POST | `/targets` | 역할 `admin` | [server/src/routes/ping.js:163](../server/src/routes/ping.js#L163) |
| DELETE | `/targets/:id` | 역할 `admin` | [server/src/routes/ping.js:175](../server/src/routes/ping.js#L175) |
| PUT | `/targets/:id` | 역할 `admin` | [server/src/routes/ping.js:169](../server/src/routes/ping.js#L169) |
| GET | `/vcport/overview` | — | [server/src/routes/ping.js:289](../server/src/routes/ping.js#L289) |
| GET | `/vcport/ports` | — | [server/src/routes/ping.js:303](../server/src/routes/ping.js#L303) |
| PUT | `/vcport/ports` | 역할 `admin` | [server/src/routes/ping.js:317](../server/src/routes/ping.js#L317) |
| POST | `/vcport/sync` | 역할 `admin` | [server/src/routes/ping.js:324](../server/src/routes/ping.js#L324) |

## `/metrics`

Prometheus/OTel 익스포터(선택 토큰).

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/` | — | [server/src/routes/metricsExport.js:31](../server/src/routes/metricsExport.js#L31) |

## `/api/v1`

**외부 포탈용 공개 API**(v2.562). 전용 API 키(`X-Api-Key`)로 인증한다. 기본은 조회 전용이고 키마다 고른 쓰기 동작(`/api/v1/actions/*` — `publicapi/allowlist.js` ACTIONS)만 열린다. 상세는 [API-PUBLIC.md](API-PUBLIC.md).

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/` | — | [server/src/routes/publicApi.js:220](../server/src/routes/publicApi.js#L220) |
| GET | `/actions` | — | [server/src/routes/publicApiActions.js:216](../server/src/routes/publicApiActions.js#L216) |
| POST | `/actions/alarm-mutes` | `door` | [server/src/routes/publicApiActions.js:232](../server/src/routes/publicApiActions.js#L232) |
| DELETE | `/actions/alarm-mutes/:id` | `door` | [server/src/routes/publicApiActions.js:233](../server/src/routes/publicApiActions.js#L233) |
| POST | `/actions/backup-jobs/:id/run` | `door` | [server/src/routes/publicApiActions.js:236](../server/src/routes/publicApiActions.js#L236) |
| POST | `/actions/issues` | `door` | [server/src/routes/publicApiActions.js:234](../server/src/routes/publicApiActions.js#L234) |
| POST | `/actions/ping-check` | `door` | [server/src/routes/publicApiActions.js:235](../server/src/routes/publicApiActions.js#L235) |
| GET | `/actions/requests/:id` | — | [server/src/routes/publicApiActions.js:224](../server/src/routes/publicApiActions.js#L224) |
| POST | `/actions/vm-clone-jobs/:id/run` | `door` | [server/src/routes/publicApiActions.js:237](../server/src/routes/publicApiActions.js#L237) |
| GET | `/backup/summary` | `guarded` | [server/src/routes/publicApi.js:786](../server/src/routes/publicApi.js#L786) |
| GET | `/capacity/datastores` | `guarded` | [server/src/routes/publicApi.js:386](../server/src/routes/publicApi.js#L386) |
| GET | `/capacity/storage` | `guarded` | [server/src/routes/publicApi.js:402](../server/src/routes/publicApi.js#L402) |
| GET | `/capacity/storage-growth` | `guarded` | [server/src/routes/publicApi.js:524](../server/src/routes/publicApi.js#L524) |
| GET | `/compliance/licenses` | `guarded` | [server/src/routes/publicApi.js:760](../server/src/routes/publicApi.js#L760) |
| GET | `/compliance/snapshots` | `guarded` | [server/src/routes/publicApi.js:772](../server/src/routes/publicApi.js#L772) |
| GET | `/faults/alarms` | `guarded` | [server/src/routes/publicApi.js:571](../server/src/routes/publicApi.js#L571) |
| GET | `/faults/parts` | `guarded` | [server/src/routes/publicApi.js:598](../server/src/routes/publicApi.js#L598) |
| GET | `/inventory/collection` | `guarded` | [server/src/routes/publicApi.js:350](../server/src/routes/publicApi.js#L350) |
| GET | `/inventory/summary` | `guarded` | [server/src/routes/publicApi.js:263](../server/src/routes/publicApi.js#L263) |
| GET | `/inventory/vcenters` | `guarded` | [server/src/routes/publicApi.js:324](../server/src/routes/publicApi.js#L324) |
| GET | `/jobs/backup` | `guarded` | [server/src/routes/publicApi.js:832](../server/src/routes/publicApi.js#L832) |
| GET | `/jobs/vm-clone` | `guarded` | [server/src/routes/publicApi.js:836](../server/src/routes/publicApi.js#L836) |
| GET | `/objects/clusters` | `guarded` | [server/src/routes/publicApi.js:747](../server/src/routes/publicApi.js#L747) |
| GET | `/objects/hosts` | `guarded` | [server/src/routes/publicApi.js:713](../server/src/routes/publicApi.js#L713) |
| GET | `/objects/networks` | `guarded` | [server/src/routes/publicApi.js:737](../server/src/routes/publicApi.js#L737) |
| GET | `/objects/vms` | `guarded` | [server/src/routes/publicApi.js:725](../server/src/routes/publicApi.js#L725) |
| GET | `/openapi.json` | — | [server/src/routes/publicApi.js:243](../server/src/routes/publicApi.js#L243) |
| GET | `/resources/gpu` | `guarded` | [server/src/routes/publicApi.js:804](../server/src/routes/publicApi.js#L804) |
| GET | `/resources/power` | `guarded` | [server/src/routes/publicApi.js:798](../server/src/routes/publicApi.js#L798) |
| GET | `/san-storage/arrays` | `guarded` | [server/src/routes/publicApi.js:639](../server/src/routes/publicApi.js#L639) |
| GET | `/san-storage/check` | `guarded` | [server/src/routes/publicApi.js:655](../server/src/routes/publicApi.js#L655) |

## `/api`

포탈 화면이 쓰는 **주 조회·작업 API**. `authMiddleware + requireEnrolled` 뒤이고, `/tools/*` 는 `toolGate` 가 사용자별 도구 권한을 집행한다.

**공통 게이트**(마운트·라우터 수준): `authMiddleware` → `requireEnrolled` → `auditMiddleware`

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/alarm-mutes` | 권한 `inv.alarms` | [server/src/routes/api/inventory.js:747](../server/src/routes/api/inventory.js#L747) |
| POST | `/alarm-mutes` | 역할 `admin/operator` · 권한 `inv.alarms` · `auditMiddleware` | [server/src/routes/api/inventory.js:750](../server/src/routes/api/inventory.js#L750) |
| DELETE | `/alarm-mutes/:id` | 역할 `admin/operator` · 권한 `inv.alarms` · `auditMiddleware` | [server/src/routes/api/inventory.js:758](../server/src/routes/api/inventory.js#L758) |
| GET | `/alarms` | 권한 `inv.alarms` | [server/src/routes/api/inventory.js:730](../server/src/routes/api/inventory.js#L730) |
| GET | `/attach/:kind/:owner` | — | [server/src/routes/api/attach.js:137](../server/src/routes/api/attach.js#L137) |
| POST | `/attach/:kind/:owner` | 역할 `admin/operator` · `uploadPrecheck` · `express.raw` | [server/src/routes/api/attach.js:153](../server/src/routes/api/attach.js#L153) |
| GET | `/attach/admin/archive` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/attach.js:87](../server/src/routes/api/attach.js#L87) |
| PUT | `/attach/admin/settings` | 역할 `admin` · `fleetOnly` · `fullWriteOnly` | [server/src/routes/api/attach.js:78](../server/src/routes/api/attach.js#L78) |
| GET | `/attach/admin/usage` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/attach.js:71](../server/src/routes/api/attach.js#L71) |
| DELETE | `/attach/file/:id` | 역할 `admin/operator` | [server/src/routes/api/attach.js:122](../server/src/routes/api/attach.js#L122) |
| GET | `/attach/file/:id` | — | [server/src/routes/api/attach.js:106](../server/src/routes/api/attach.js#L106) |
| GET | `/board/persist` | — | [server/src/routes/api/bulletin.js:205](../server/src/routes/api/bulletin.js#L205) |
| POST | `/board/persist/retry` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bulletin.js:210](../server/src/routes/api/bulletin.js#L210) |
| GET | `/board/posts` | — | [server/src/routes/api/bulletin.js:141](../server/src/routes/api/bulletin.js#L141) |
| POST | `/board/posts` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:151](../server/src/routes/api/bulletin.js#L151) |
| DELETE | `/board/posts/:id` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:166](../server/src/routes/api/bulletin.js#L166) |
| GET | `/board/posts/:id` | — | [server/src/routes/api/bulletin.js:147](../server/src/routes/api/bulletin.js#L147) |
| PUT | `/board/posts/:id` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:158](../server/src/routes/api/bulletin.js#L158) |
| POST | `/board/posts/:id/comments` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:174](../server/src/routes/api/bulletin.js#L174) |
| DELETE | `/board/posts/:id/comments/:cid` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:195](../server/src/routes/api/bulletin.js#L195) |
| POST | `/board/posts/:id/comments/:cid/like` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:191](../server/src/routes/api/bulletin.js#L191) |
| POST | `/board/posts/:id/like` | 역할 `admin/operator` | [server/src/routes/api/bulletin.js:187](../server/src/routes/api/bulletin.js#L187) |
| GET | `/compare/matrix` | — | [server/src/routes/api/compareMatrix.js:28](../server/src/routes/api/compareMatrix.js#L28) |
| GET | `/datastores` | 권한 `inv.datastores` | [server/src/routes/api/inventory.js:641](../server/src/routes/api/inventory.js#L641) |
| GET | `/datastores/:id/browse` | 권한 `inv.datastores` | [server/src/routes/api/inventory.js:649](../server/src/routes/api/inventory.js#L649) |
| GET | `/health` | — | [server/src/routes/api/overviewNsx.js:154](../server/src/routes/api/overviewNsx.js#L154) |
| GET | `/hosts` | 권한 `inv.hosts` | [server/src/routes/api/inventory.js:412](../server/src/routes/api/inventory.js#L412) |
| GET | `/hosts/:id` | 권한 `inv.hosts` | [server/src/routes/api/hostChecks.js:81](../server/src/routes/api/hostChecks.js#L81) |
| POST | `/hosts/:id/endpoint-locate` | 권한 `inv.hosts` | [server/src/routes/api/hostSan.js:405](../server/src/routes/api/hostSan.js#L405) |
| GET | `/hosts/:id/metrics` | 권한 `inv.hosts` | [server/src/routes/api/vmMetrics.js:204](../server/src/routes/api/vmMetrics.js#L204) |
| GET | `/hosts/:id/net-uplinks` | 권한 `inv.hosts` | [server/src/routes/api/hostSan.js:267](../server/src/routes/api/hostSan.js#L267) |
| GET | `/hosts/:id/nic-stats` | 권한 `inv.hosts` | [server/src/routes/api/vmMetrics.js:234](../server/src/routes/api/vmMetrics.js#L234) |
| GET | `/hosts/:id/san-attribution` | 권한 `inv.hosts` | [server/src/routes/api/hostSan.js:211](../server/src/routes/api/hostSan.js#L211) |
| GET | `/hosts/checks` | 권한 `inv.hosts` | [server/src/routes/api/hostChecks.js:56](../server/src/routes/api/hostChecks.js#L56) |
| GET | `/hosts/corp` | 권한 `inv.hosts` | [server/src/routes/api/hostCorp.js:38](../server/src/routes/api/hostCorp.js#L38) |
| GET | `/hosts/insight` | 권한 `inv.hosts` | [server/src/routes/api/hostInsight.js:26](../server/src/routes/api/hostInsight.js#L26) |
| GET | `/hyperv` | — | [server/src/routes/api/hyperv.js:19](../server/src/routes/api/hyperv.js#L19) |
| GET | `/hyperv/:id` | 권한 `inv.hosts`, `inv.vms` | [server/src/routes/api/hyperv.js:29](../server/src/routes/api/hyperv.js#L29) |
| GET | `/idrac/host-power` | 권한 `inv.hosts` | [server/src/routes/api/vmMetrics.js:321](../server/src/routes/api/vmMetrics.js#L321) |
| GET | `/issues` | — | [server/src/routes/api/issues.js:340](../server/src/routes/api/issues.js#L340) |
| POST | `/issues` | `creators` | [server/src/routes/api/issues.js:445](../server/src/routes/api/issues.js#L445) |
| DELETE | `/issues/:key` | 역할 `admin/operator` | [server/src/routes/api/issues.js:609](../server/src/routes/api/issues.js#L609) |
| GET | `/issues/:key` | — | [server/src/routes/api/issues.js:440](../server/src/routes/api/issues.js#L440) |
| PUT | `/issues/:key` | 역할 `admin/operator` | [server/src/routes/api/issues.js:472](../server/src/routes/api/issues.js#L472) |
| POST | `/issues/:key/assign` | 역할 `admin/operator` | [server/src/routes/api/issues.js:529](../server/src/routes/api/issues.js#L529) |
| POST | `/issues/:key/block` | 역할 `admin/operator` | [server/src/routes/api/issues.js:537](../server/src/routes/api/issues.js#L537) |
| POST | `/issues/:key/comments` | 역할 `admin/operator` | [server/src/routes/api/issues.js:567](../server/src/routes/api/issues.js#L567) |
| DELETE | `/issues/:key/comments/:cid` | 역할 `admin/operator` | [server/src/routes/api/issues.js:601](../server/src/routes/api/issues.js#L601) |
| PUT | `/issues/:key/comments/:cid` | 역할 `admin/operator` | [server/src/routes/api/issues.js:593](../server/src/routes/api/issues.js#L593) |
| POST | `/issues/:key/links` | 역할 `admin/operator` | [server/src/routes/api/issues.js:489](../server/src/routes/api/issues.js#L489) |
| POST | `/issues/:key/links/remove` | 역할 `admin/operator` | [server/src/routes/api/issues.js:497](../server/src/routes/api/issues.js#L497) |
| GET | `/issues/:key/mentionables` | 역할 `admin/operator` | [server/src/routes/api/issues.js:551](../server/src/routes/api/issues.js#L551) |
| POST | `/issues/:key/progress` | 역할 `admin/operator` | [server/src/routes/api/issues.js:521](../server/src/routes/api/issues.js#L521) |
| POST | `/issues/:key/status` | 역할 `admin/operator` | [server/src/routes/api/issues.js:480](../server/src/routes/api/issues.js#L480) |
| POST | `/issues/:key/watch` | 역할 `admin/operator` | [server/src/routes/api/issues.js:546](../server/src/routes/api/issues.js#L546) |
| POST | `/issues/:key/worklog` | 역할 `admin/operator` | [server/src/routes/api/issues.js:507](../server/src/routes/api/issues.js#L507) |
| POST | `/issues/:key/worklog/remove` | 역할 `admin/operator` | [server/src/routes/api/issues.js:514](../server/src/routes/api/issues.js#L514) |
| GET | `/issues/activity` | — | [server/src/routes/api/issues.js:314](../server/src/routes/api/issues.js#L314) |
| GET | `/issues/autocreate` | 역할 `admin` · `issueSettingsFleetOnly` | [server/src/routes/api/issues.js:284](../server/src/routes/api/issues.js#L284) |
| PUT | `/issues/autocreate` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:295](../server/src/routes/api/issues.js#L295) |
| GET | `/issues/autocreate/alerts` | 역할 `admin` · `issueSettingsFleetOnly` | [server/src/routes/api/issues.js:232](../server/src/routes/api/issues.js#L232) |
| PUT | `/issues/autocreate/alerts` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:237](../server/src/routes/api/issues.js#L237) |
| POST | `/issues/autocreate/simulate` | 역할 `admin` · `issueSettingsFleetOnly` · `textFields` | [server/src/routes/api/issues.js:306](../server/src/routes/api/issues.js#L306) |
| POST | `/issues/bulk/assign` | 역할 `admin/operator` | [server/src/routes/api/issues.js:465](../server/src/routes/api/issues.js#L465) |
| POST | `/issues/bulk/edit` | 역할 `admin/operator` | [server/src/routes/api/issues.js:458](../server/src/routes/api/issues.js#L458) |
| GET | `/issues/export.csv` | 권한 `data.csv` | [server/src/routes/api/issues.js:362](../server/src/routes/api/issues.js#L362) |
| GET | `/issues/filters` | — | [server/src/routes/api/issues.js:418](../server/src/routes/api/issues.js#L418) |
| POST | `/issues/filters` | 역할 `admin/operator` | [server/src/routes/api/issues.js:423](../server/src/routes/api/issues.js#L423) |
| DELETE | `/issues/filters/:id` | 역할 `admin/operator` | [server/src/routes/api/issues.js:436](../server/src/routes/api/issues.js#L436) |
| PUT | `/issues/filters/:id` | 역할 `admin/operator` | [server/src/routes/api/issues.js:427](../server/src/routes/api/issues.js#L427) |
| POST | `/issues/filters/:id/subscribe` | 역할 `admin/operator` | [server/src/routes/api/issues.js:432](../server/src/routes/api/issues.js#L432) |
| GET | `/issues/inbox` | — | [server/src/routes/api/issues.js:246](../server/src/routes/api/issues.js#L246) |
| POST | `/issues/inbox/read` | `creators` | [server/src/routes/api/issues.js:257](../server/src/routes/api/issues.js#L257) |
| GET | `/issues/meta` | — | [server/src/routes/api/issues.js:163](../server/src/routes/api/issues.js#L163) |
| GET | `/issues/report` | — | [server/src/routes/api/issues.js:270](../server/src/routes/api/issues.js#L270) |
| GET | `/issues/report.csv` | 권한 `data.csv` | [server/src/routes/api/issues.js:274](../server/src/routes/api/issues.js#L274) |
| GET | `/issues/settings` | 역할 `admin` · `issueSettingsFleetOnly` | [server/src/routes/api/issues.js:217](../server/src/routes/api/issues.js#L217) |
| PUT | `/issues/settings` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:223](../server/src/routes/api/issues.js#L223) |
| GET | `/issues/sprints` | — | [server/src/routes/api/issues.js:376](../server/src/routes/api/issues.js#L376) |
| POST | `/issues/sprints` | 역할 `admin/operator` · `sprintFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:385](../server/src/routes/api/issues.js#L385) |
| PUT | `/issues/sprints/:id` | 역할 `admin/operator` · `sprintFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:393](../server/src/routes/api/issues.js#L393) |
| GET | `/issues/sprints/:id/board` | — | [server/src/routes/api/issues.js:381](../server/src/routes/api/issues.js#L381) |
| POST | `/issues/sprints/:id/close` | 역할 `admin/operator` · `sprintFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:402](../server/src/routes/api/issues.js#L402) |
| GET | `/issues/stats` | — | [server/src/routes/api/issues.js:181](../server/src/routes/api/issues.js#L181) |
| GET | `/issues/suggest` | — | [server/src/routes/api/issues.js:186](../server/src/routes/api/issues.js#L186) |
| GET | `/issues/templates` | `creators` | [server/src/routes/api/issues.js:198](../server/src/routes/api/issues.js#L198) |
| POST | `/issues/templates` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:205](../server/src/routes/api/issues.js#L205) |
| DELETE | `/issues/templates/:id` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:213](../server/src/routes/api/issues.js#L213) |
| PUT | `/issues/templates/:id` | 역할 `admin` · `issueSettingsFleetOnly` · `fullWriteOnly` | [server/src/routes/api/issues.js:209](../server/src/routes/api/issues.js#L209) |
| GET | `/issues/versions` | — | [server/src/routes/api/issues.js:348](../server/src/routes/api/issues.js#L348) |
| GET | `/networks` | 권한 `inv.networks` | [server/src/routes/api/inventory.js:664](../server/src/routes/api/inventory.js#L664) |
| GET | `/notices` | — | [server/src/routes/api/bulletin.js:110](../server/src/routes/api/bulletin.js#L110) |
| POST | `/notices` | 역할 `admin` · `noticeFleetOnly` | [server/src/routes/api/bulletin.js:116](../server/src/routes/api/bulletin.js#L116) |
| DELETE | `/notices/:id` | 역할 `admin` · `noticeFleetOnly` | [server/src/routes/api/bulletin.js:131](../server/src/routes/api/bulletin.js#L131) |
| PUT | `/notices/:id` | 역할 `admin` · `noticeFleetOnly` | [server/src/routes/api/bulletin.js:123](../server/src/routes/api/bulletin.js#L123) |
| GET | `/notices/active` | — | [server/src/routes/api/bulletin.js:106](../server/src/routes/api/bulletin.js#L106) |
| GET | `/nsx` | 권한 `inv.nsx` | [server/src/routes/api/overviewNsx.js:260](../server/src/routes/api/overviewNsx.js#L260) |
| GET | `/nsx/group-members` | 권한 `inv.nsx` | [server/src/routes/api/overviewNsx.js:296](../server/src/routes/api/overviewNsx.js#L296) |
| GET | `/overview` | — | [server/src/routes/api/overviewNsx.js:211](../server/src/routes/api/overviewNsx.js#L211) |
| GET | `/overview/cards` | — | [server/src/routes/api/overviewCards.js:169](../server/src/routes/api/overviewCards.js#L169) |
| GET | `/overview/trend` | — | [server/src/routes/api/overviewCards.js:221](../server/src/routes/api/overviewCards.js#L221) |
| GET | `/perf/client-config` | — | [server/src/routes/api/perfClient.js:117](../server/src/routes/api/perfClient.js#L117) |
| POST | `/perf/client-stall` | — | [server/src/routes/api/perfClient.js:75](../server/src/routes/api/perfClient.js#L75) |
| GET | `/perf/req-status` | — | [server/src/routes/api/perfClient.js:105](../server/src/routes/api/perfClient.js#L105) |
| GET | `/platform/summary` | — | [server/src/routes/api/inventory.js:618](../server/src/routes/api/inventory.js#L618) |
| GET | `/provision/jobs` | — | [server/src/routes/api/provision.js:83](../server/src/routes/api/provision.js#L83) |
| GET | `/provision/jobs/:id` | — | [server/src/routes/api/provision.js:89](../server/src/routes/api/provision.js#L89) |
| GET | `/provision/placement` | 권한 `vm.provision` | [server/src/routes/api/provision.js:42](../server/src/routes/api/provision.js#L42) |
| POST | `/provision/preview` | 권한 `vm.provision` | [server/src/routes/api/provision.js:54](../server/src/routes/api/provision.js#L54) |
| GET | `/provision/saved` | 권한 `vm.provision` | [server/src/routes/api/provision.js:59](../server/src/routes/api/provision.js#L59) |
| GET | `/provision/saved/:id` | 권한 `vm.provision` | [server/src/routes/api/provision.js:66](../server/src/routes/api/provision.js#L66) |
| GET | `/provision/sources` | 권한 `vm.provision` | [server/src/routes/api/provision.js:35](../server/src/routes/api/provision.js#L35) |
| GET | `/release-notes` | — | [server/src/routes/api/searchNotes.js:37](../server/src/routes/api/searchNotes.js#L37) |
| GET | `/release-notes/since` | — | [server/src/routes/api/searchNotes.js:45](../server/src/routes/api/searchNotes.js#L45) |
| GET | `/search/inventory` | — | [server/src/routes/api/invSearch.js:53](../server/src/routes/api/invSearch.js#L53) |
| POST | `/search/nl` | — | [server/src/routes/api/searchNotes.js:15](../server/src/routes/api/searchNotes.js#L15) |
| GET | `/settings/key-vault` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:79](../server/src/routes/api/keyVault.js#L79) |
| POST | `/settings/key-vault/accounts` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:109](../server/src/routes/api/keyVault.js#L109) |
| DELETE | `/settings/key-vault/accounts/:id` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:112](../server/src/routes/api/keyVault.js#L112) |
| GET | `/settings/key-vault/effect` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:82](../server/src/routes/api/keyVault.js#L82) |
| GET | `/settings/key-vault/export` | 역할 `admin` · 권한 `data.csv` · `requireSettingsOwner` | [server/src/routes/api/keyVault.js:87](../server/src/routes/api/keyVault.js#L87) |
| GET | `/settings/key-vault/groups` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:83](../server/src/routes/api/keyVault.js#L83) |
| DELETE | `/settings/key-vault/groups/account` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:120](../server/src/routes/api/keyVault.js#L120) |
| POST | `/settings/key-vault/groups/account` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:117](../server/src/routes/api/keyVault.js#L117) |
| GET | `/settings/key-vault/history` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:86](../server/src/routes/api/keyVault.js#L86) |
| GET | `/settings/key-vault/import` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVaultImport.js:51](../server/src/routes/api/keyVaultImport.js#L51) |
| POST | `/settings/key-vault/import/apply` | 역할 `admin` · 권한 `data.csv` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVaultImport.js:71](../server/src/routes/api/keyVaultImport.js#L71) |
| DELETE | `/settings/key-vault/import/holds/:id` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVaultImport.js:85](../server/src/routes/api/keyVaultImport.js#L85) |
| POST | `/settings/key-vault/import/preview` | 역할 `admin` · 권한 `data.csv` · `requireSettingsOwner` · `textFields` | [server/src/routes/api/keyVaultImport.js:64](../server/src/routes/api/keyVaultImport.js#L64) |
| GET | `/settings/key-vault/import/template` | 역할 `admin` · 권한 `data.csv` · `requireSettingsOwner` | [server/src/routes/api/keyVaultImport.js:56](../server/src/routes/api/keyVaultImport.js#L56) |
| POST | `/settings/key-vault/import/test` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/api/keyVaultImport.js:78](../server/src/routes/api/keyVaultImport.js#L78) |
| POST | `/settings/key-vault/import/test/stop` | 역할 `admin` · `requireSettingsOwner` | [server/src/routes/api/keyVaultImport.js:84](../server/src/routes/api/keyVaultImport.js#L84) |
| POST | `/settings/key-vault/keys/read` | 역할 `admin` · `requireSettingsOwner` · `textFields` | [server/src/routes/api/keyVault.js:106](../server/src/routes/api/keyVault.js#L106) |
| POST | `/settings/key-vault/kinds` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:141](../server/src/routes/api/keyVault.js#L141) |
| POST | `/settings/key-vault/kinds-order` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:150](../server/src/routes/api/keyVault.js#L150) |
| DELETE | `/settings/key-vault/kinds/:key` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:147](../server/src/routes/api/keyVault.js#L147) |
| PUT | `/settings/key-vault/kinds/:key` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:144](../server/src/routes/api/keyVault.js#L144) |
| POST | `/settings/key-vault/members` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:131](../server/src/routes/api/keyVault.js#L131) |
| GET | `/settings/key-vault/orphans` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:84](../server/src/routes/api/keyVault.js#L84) |
| POST | `/settings/key-vault/orphans/delete` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:136](../server/src/routes/api/keyVault.js#L136) |
| GET | `/settings/key-vault/scope` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:80](../server/src/routes/api/keyVault.js#L80) |
| DELETE | `/settings/key-vault/target` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:128](../server/src/routes/api/keyVault.js#L128) |
| GET | `/settings/key-vault/target` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:81](../server/src/routes/api/keyVault.js#L81) |
| PUT | `/settings/key-vault/target` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `judgeFirst` · `reauth` | [server/src/routes/api/keyVault.js:125](../server/src/routes/api/keyVault.js#L125) |
| POST | `/settings/key-vault/test` | 역할 `admin` · `requireSettingsOwner` · `textFields` | [server/src/routes/api/keyVault.js:97](../server/src/routes/api/keyVault.js#L97) |
| GET | `/settings/key-vault/usage` | 역할 `admin` · `requireSettingsOwner` · `vaultRead` | [server/src/routes/api/keyVault.js:85](../server/src/routes/api/keyVault.js#L85) |
| GET | `/settings/ssh-access` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:53](../server/src/routes/api/sshAccess.js#L53) |
| POST | `/settings/ssh-access/accounts` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `textFields` · `pwVaultFirst` · `judgeFirst` · `reauth` | [server/src/routes/api/sshAccess.js:217](../server/src/routes/api/sshAccess.js#L217) |
| DELETE | `/settings/ssh-access/accounts/:id/refused` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:239](../server/src/routes/api/sshAccess.js#L239) |
| DELETE | `/settings/ssh-access/accounts/:id/stop` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:233](../server/src/routes/api/sshAccess.js#L233) |
| POST | `/settings/ssh-access/accounts/:id/verify` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:226](../server/src/routes/api/sshAccess.js#L226) |
| PUT | `/settings/ssh-access/assign` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `judgeFirst` · `reauth` | [server/src/routes/api/sshAccess.js:164](../server/src/routes/api/sshAccess.js#L164) |
| GET | `/settings/ssh-access/changes` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:249](../server/src/routes/api/sshAccess.js#L249) |
| DELETE | `/settings/ssh-access/corps/:corp/stop` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:124](../server/src/routes/api/sshAccess.js#L124) |
| POST | `/settings/ssh-access/corps/:corp/stop` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:118](../server/src/routes/api/sshAccess.js#L118) |
| POST | `/settings/ssh-access/inbox/approve` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `vaultFirst` · `reauth` | [server/src/routes/api/sshAccess.js:131](../server/src/routes/api/sshAccess.js#L131) |
| POST | `/settings/ssh-access/inbox/discard` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:138](../server/src/routes/api/sshAccess.js#L138) |
| POST | `/settings/ssh-access/keys` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `vaultFirst` · `reauth` | [server/src/routes/api/sshAccess.js:75](../server/src/routes/api/sshAccess.js#L75) |
| PUT | `/settings/ssh-access/keys/:id/placement` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:83](../server/src/routes/api/sshAccess.js#L83) |
| POST | `/settings/ssh-access/reload-keystore` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:68](../server/src/routes/api/sshAccess.js#L68) |
| POST | `/settings/ssh-access/reload-state` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:63](../server/src/routes/api/sshAccess.js#L63) |
| POST | `/settings/ssh-access/scan` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:58](../server/src/routes/api/sshAccess.js#L58) |
| POST | `/settings/ssh-access/servers/:id/account` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:184](../server/src/routes/api/sshAccess.js#L184) |
| GET | `/settings/ssh-access/servers/:id/candidates` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:99](../server/src/routes/api/sshAccess.js#L99) |
| DELETE | `/settings/ssh-access/servers/:id/inherit` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:178](../server/src/routes/api/sshAccess.js#L178) |
| POST | `/settings/ssh-access/servers/:id/installed-keys` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:103](../server/src/routes/api/sshAccess.js#L103) |
| POST | `/settings/ssh-access/servers/:id/key` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:92](../server/src/routes/api/sshAccess.js#L92) |
| POST | `/settings/ssh-access/servers/:id/shared-password` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `judgeFirst` · `reauth` | [server/src/routes/api/sshAccess.js:192](../server/src/routes/api/sshAccess.js#L192) |
| POST | `/settings/ssh-access/servers/:id/test` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:111](../server/src/routes/api/sshAccess.js#L111) |
| POST | `/settings/ssh-access/servers/inherit` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `judgeFirst` · `reauth` | [server/src/routes/api/sshAccess.js:170](../server/src/routes/api/sshAccess.js#L170) |
| POST | `/settings/ssh-access/servers/os` | 역할 `admin` · `requireSettingsOwner` · `untrap` · `reauth` | [server/src/routes/api/sshAccess.js:198](../server/src/routes/api/sshAccess.js#L198) |
| GET | `/settings/ssh-access/usage` | 역할 `admin` · `requireSettingsOwner` · `untrap` | [server/src/routes/api/sshAccess.js:246](../server/src/routes/api/sshAccess.js#L246) |
| GET | `/summary` | — | [server/src/routes/api/inventory.js:177](../server/src/routes/api/inventory.js#L177) |
| GET | `/summary/os-actual` | — | [server/src/routes/api/inventory.js:373](../server/src/routes/api/inventory.js#L373) |
| POST | `/tool-usage` | — | [server/src/routes/api/inventory.js:777](../server/src/routes/api/inventory.js#L777) |
| GET | `/tool-usage/top` | — | [server/src/routes/api/inventory.js:773](../server/src/routes/api/inventory.js#L773) |
| GET | `/tools/asset-mail` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/assetMail.js:51](../server/src/routes/api/assetMail.js#L51) |
| PUT | `/tools/asset-mail` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/assetMail.js:72](../server/src/routes/api/assetMail.js#L72) |
| GET | `/tools/asset-mail/contacts.csv` | 역할 `admin` · 권한 `tools`, `data.csv` · `fullScopeOnly` | [server/src/routes/api/assetMail.js:149](../server/src/routes/api/assetMail.js#L149) |
| POST | `/tools/asset-mail/contacts/parse` | 역할 `admin` · 권한 `tools`, `data.csv` · `fullScopeOnly` | [server/src/routes/api/assetMail.js:165](../server/src/routes/api/assetMail.js#L165) |
| POST | `/tools/asset-mail/download` | 역할 `admin` · 권한 `tools`, `data.csv` · `fullScopeOnly` | [server/src/routes/api/assetMail.js:119](../server/src/routes/api/assetMail.js#L119) |
| POST | `/tools/asset-mail/plan` | 역할 `admin` · 권한 `tools` · `fullScopeReadPost` | [server/src/routes/api/assetMail.js:87](../server/src/routes/api/assetMail.js#L87) |
| POST | `/tools/asset-mail/send` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/assetMail.js:99](../server/src/routes/api/assetMail.js#L99) |
| GET | `/tools/asset-mail/status` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/assetMail.js:68](../server/src/routes/api/assetMail.js#L68) |
| POST | `/tools/asset-mail/stop` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/assetMail.js:111](../server/src/routes/api/assetMail.js#L111) |
| GET | `/tools/backup-detail` | 권한 `tools` | [server/src/routes/api/veeam.js:1572](../server/src/routes/api/veeam.js#L1572) |
| GET | `/tools/backup-detail.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/veeam.js:1644](../server/src/routes/api/veeam.js#L1644) |
| PUT | `/tools/backup-detail/marks` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/veeam.js:1587](../server/src/routes/api/veeam.js#L1587) |
| GET | `/tools/backup-em` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/veeam.js:1523](../server/src/routes/api/veeam.js#L1523) |
| GET | `/tools/backup-em/session` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/veeam.js:1532](../server/src/routes/api/veeam.js#L1532) |
| POST | `/tools/backup-run/backup` | 역할 `admin` · 권한 `tools` · `reauth` | [server/src/routes/api/backupRun.js:221](../server/src/routes/api/backupRun.js#L221) |
| POST | `/tools/backup-run/plan` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupRun.js:213](../server/src/routes/api/backupRun.js#L213) |
| GET | `/tools/backup-run/portal-vms` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupManage.js:100](../server/src/routes/api/backupManage.js#L100) |
| GET | `/tools/backup-run/runs` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupRun.js:230](../server/src/routes/api/backupRun.js#L230) |
| GET | `/tools/backup-run/runs/:id` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupRun.js:242](../server/src/routes/api/backupRun.js#L242) |
| POST | `/tools/backup-run/runs/:id/close` | 역할 `admin` · 권한 `tools` · `reauth` | [server/src/routes/api/backupRun.js:253](../server/src/routes/api/backupRun.js#L253) |
| POST | `/tools/backup-run/servers/:id/repos` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/backupRun.js:292](../server/src/routes/api/backupRun.js#L292) |
| GET | `/tools/backup-run/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/backupRun.js:266](../server/src/routes/api/backupRun.js#L266) |
| PUT | `/tools/backup-run/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `reauth` | [server/src/routes/api/backupRun.js:279](../server/src/routes/api/backupRun.js#L279) |
| GET | `/tools/backup-run/vm/:vmId` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupManage.js:121](../server/src/routes/api/backupManage.js#L121) |
| POST | `/tools/backup-run/vm/:vmId/delete-backup` | 역할 `admin` · 권한 `tools` · `reauth` | [server/src/routes/api/backupManage.js:194](../server/src/routes/api/backupManage.js#L194) |
| POST | `/tools/backup-run/vm/:vmId/exclude` | 역할 `admin` · 권한 `tools` · `reauth` | [server/src/routes/api/backupManage.js:175](../server/src/routes/api/backupManage.js#L175) |
| POST | `/tools/backup-run/vm/:vmId/points` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupManage.js:139](../server/src/routes/api/backupManage.js#L139) |
| POST | `/tools/backup-run/vm/:vmId/restore` | 역할 `admin` · 권한 `tools` · `reauth` | [server/src/routes/api/backupManage.js:151](../server/src/routes/api/backupManage.js#L151) |
| GET | `/tools/backup-run/vms` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/backupRun.js:171](../server/src/routes/api/backupRun.js#L171) |
| GET | `/tools/backup-summary` | 권한 `tools` | [server/src/routes/api/veeam.js:1398](../server/src/routes/api/veeam.js#L1398) |
| GET | `/tools/backup-summary.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/veeam.js:1620](../server/src/routes/api/veeam.js#L1620) |
| GET | `/tools/backup-summary/alert` | 권한 `tools` | [server/src/routes/api/veeam.js:1457](../server/src/routes/api/veeam.js#L1457) |
| PUT | `/tools/backup-summary/alert` | 역할 `admin` · 권한 `tools` · `alertFullScope` | [server/src/routes/api/veeam.js:1465](../server/src/routes/api/veeam.js#L1465) |
| POST | `/tools/backup-summary/alert/send` | 역할 `admin` · 권한 `tools` · `alertFullScope` | [server/src/routes/api/veeam.js:1477](../server/src/routes/api/veeam.js#L1477) |
| GET | `/tools/backup-summary/errors` | 권한 `tools` | [server/src/routes/api/veeam.js:1435](../server/src/routes/api/veeam.js#L1435) |
| GET | `/tools/backup-summary/schedule` | 권한 `tools` | [server/src/routes/api/veeam.js:1427](../server/src/routes/api/veeam.js#L1427) |
| GET | `/tools/backup-summary/stale` | 권한 `tools` | [server/src/routes/api/veeam.js:1411](../server/src/routes/api/veeam.js#L1411) |
| GET | `/tools/backup-summary/stale.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/veeam.js:1489](../server/src/routes/api/veeam.js#L1489) |
| GET | `/tools/bareos-backup` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:481](../server/src/routes/api/bareosBackup.js#L481) |
| GET | `/tools/bareos-backup/badges` | 권한 `tools` | [server/src/routes/api/bareosBackup.js:1861](../server/src/routes/api/bareosBackup.js#L1861) |
| GET | `/tools/bareos-backup/digest` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:1819](../server/src/routes/api/bareosBackup.js#L1819) |
| PUT | `/tools/bareos-backup/digest` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:1823](../server/src/routes/api/bareosBackup.js#L1823) |
| POST | `/tools/bareos-backup/digest/send` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:1833](../server/src/routes/api/bareosBackup.js#L1833) |
| GET | `/tools/bareos-backup/dr/check` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1496](../server/src/routes/api/bareosBackup.js#L1496) |
| GET | `/tools/bareos-backup/dr/runs` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1602](../server/src/routes/api/bareosBackup.js#L1602) |
| POST | `/tools/bareos-backup/dr/runs` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1586](../server/src/routes/api/bareosBackup.js#L1586) |
| POST | `/tools/bareos-backup/dr/runs/:id/resume` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1632](../server/src/routes/api/bareosBackup.js#L1632) |
| POST | `/tools/bareos-backup/dr/runs/:id/stop` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1624](../server/src/routes/api/bareosBackup.js#L1624) |
| POST | `/tools/bareos-backup/dr/runs/check` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1578](../server/src/routes/api/bareosBackup.js#L1578) |
| POST | `/tools/bareos-backup/groups` | 역할 `admin` · `textFields` | [server/src/routes/api/bareosGroups.js:284](../server/src/routes/api/bareosGroups.js#L284) |
| DELETE | `/tools/bareos-backup/groups/:id` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:341](../server/src/routes/api/bareosGroups.js#L341) |
| PUT | `/tools/bareos-backup/groups/:id` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:305](../server/src/routes/api/bareosGroups.js#L305) |
| POST | `/tools/bareos-backup/groups/:id/cancel` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:373](../server/src/routes/api/bareosGroups.js#L373) |
| POST | `/tools/bareos-backup/groups/:id/prune-preview` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:357](../server/src/routes/api/bareosGroups.js#L357) |
| POST | `/tools/bareos-backup/groups/:id/run` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:396](../server/src/routes/api/bareosGroups.js#L396) |
| GET | `/tools/bareos-backup/groups/options` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:267](../server/src/routes/api/bareosGroups.js#L267) |
| GET | `/tools/bareos-backup/groups/tree` | 역할 `admin` | [server/src/routes/api/bareosGroups.js:184](../server/src/routes/api/bareosGroups.js#L184) |
| GET | `/tools/bareos-backup/health` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1662](../server/src/routes/api/bareosBackup.js#L1662) |
| POST | `/tools/bareos-backup/health/:vcenterId/thumb-accept` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1707](../server/src/routes/api/bareosBackup.js#L1707) |
| POST | `/tools/bareos-backup/health/run` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1675](../server/src/routes/api/bareosBackup.js#L1675) |
| GET | `/tools/bareos-backup/health/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:1720](../server/src/routes/api/bareosBackup.js#L1720) |
| PUT | `/tools/bareos-backup/health/settings` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:1725](../server/src/routes/api/bareosBackup.js#L1725) |
| POST | `/tools/bareos-backup/jobs` | 역할 `admin` · `textFields` | [server/src/routes/api/bareosBackup.js:952](../server/src/routes/api/bareosBackup.js#L952) |
| DELETE | `/tools/bareos-backup/jobs/:id` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1082](../server/src/routes/api/bareosBackup.js#L1082) |
| PATCH | `/tools/bareos-backup/jobs/:id` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1060](../server/src/routes/api/bareosBackup.js#L1060) |
| POST | `/tools/bareos-backup/jobs/:id/cancel` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1012](../server/src/routes/api/bareosBackup.js#L1012) |
| GET | `/tools/bareos-backup/jobs/:id/history` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1121](../server/src/routes/api/bareosBackup.js#L1121) |
| GET | `/tools/bareos-backup/jobs/:id/log` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1127](../server/src/routes/api/bareosBackup.js#L1127) |
| POST | `/tools/bareos-backup/jobs/:id/restore` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1169](../server/src/routes/api/bareosBackup.js#L1169) |
| GET | `/tools/bareos-backup/jobs/:id/restore-points` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1153](../server/src/routes/api/bareosBackup.js#L1153) |
| POST | `/tools/bareos-backup/jobs/:id/run` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1004](../server/src/routes/api/bareosBackup.js#L1004) |
| POST | `/tools/bareos-backup/jobs/bulk` | 역할 `admin` · `textFields` | [server/src/routes/api/bareosBackup.js:972](../server/src/routes/api/bareosBackup.js#L972) |
| GET | `/tools/bareos-backup/live` | 역할 `admin` | [server/src/routes/api/bareosLive.js:228](../server/src/routes/api/bareosLive.js#L228) |
| POST | `/tools/bareos-backup/logs/bulk` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1294](../server/src/routes/api/bareosBackup.js#L1294) |
| POST | `/tools/bareos-backup/policy/collect` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bareosPolicy.js:122](../server/src/routes/api/bareosPolicy.js#L122) |
| GET | `/tools/bareos-backup/policy/volumes` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bareosPolicy.js:92](../server/src/routes/api/bareosPolicy.js#L92) |
| POST | `/tools/bareos-backup/poll` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1843](../server/src/routes/api/bareosBackup.js#L1843) |
| GET | `/tools/bareos-backup/rehearsal` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1739](../server/src/routes/api/bareosBackup.js#L1739) |
| PUT | `/tools/bareos-backup/rehearsal` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:1779](../server/src/routes/api/bareosBackup.js#L1779) |
| POST | `/tools/bareos-backup/rehearsal/run` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:1792](../server/src/routes/api/bareosBackup.js#L1792) |
| POST | `/tools/bareos-backup/restore-check/bulk` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1387](../server/src/routes/api/bareosBackup.js#L1387) |
| GET | `/tools/bareos-backup/restore-folders` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1245](../server/src/routes/api/bareosBackup.js#L1245) |
| POST | `/tools/bareos-backup/restore-points/bulk` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1252](../server/src/routes/api/bareosBackup.js#L1252) |
| POST | `/tools/bareos-backup/restore/bulk` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:1398](../server/src/routes/api/bareosBackup.js#L1398) |
| GET | `/tools/bareos-backup/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:581](../server/src/routes/api/bareosBackup.js#L581) |
| PUT | `/tools/bareos-backup/settings` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` · `textFields` | [server/src/routes/api/bareosBackup.js:630](../server/src/routes/api/bareosBackup.js#L630) |
| GET | `/tools/bareos-backup/settings/accounts` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosManage.js:240](../server/src/routes/api/bareosManage.js#L240) |
| POST | `/tools/bareos-backup/settings/accounts/bulk` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosManage.js:251](../server/src/routes/api/bareosManage.js#L251) |
| GET | `/tools/bareos-backup/settings/corp` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosManage.js:126](../server/src/routes/api/bareosManage.js#L126) |
| GET | `/tools/bareos-backup/settings/corp/:directorId/config` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosManage.js:145](../server/src/routes/api/bareosManage.js#L145) |
| POST | `/tools/bareos-backup/settings/corp/:directorId/manage` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosManage.js:172](../server/src/routes/api/bareosManage.js#L172) |
| GET | `/tools/bareos-backup/settings/corp/:directorId/missing` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosManage.js:212](../server/src/routes/api/bareosManage.js#L212) |
| POST | `/tools/bareos-backup/settings/corp/:directorId/reregister` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosManage.js:218](../server/src/routes/api/bareosManage.js#L218) |
| POST | `/tools/bareos-backup/settings/corp/:directorId/scan` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosManage.js:155](../server/src/routes/api/bareosManage.js#L155) |
| POST | `/tools/bareos-backup/settings/directors` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:663](../server/src/routes/api/bareosBackup.js#L663) |
| DELETE | `/tools/bareos-backup/settings/directors/:directorId` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:703](../server/src/routes/api/bareosBackup.js#L703) |
| PUT | `/tools/bareos-backup/settings/directors/:directorId` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:683](../server/src/routes/api/bareosBackup.js#L683) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/auto-setup/director` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:858](../server/src/routes/api/bareosBackup.js#L858) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/auto-setup/fd` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:891](../server/src/routes/api/bareosBackup.js#L891) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/auto-setup/fd-plugin` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:877](../server/src/routes/api/bareosBackup.js#L877) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/auto-setup/fd-thumbprint` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:906](../server/src/routes/api/bareosBackup.js#L906) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/auto-setup/preflight` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosBackup.js:843](../server/src/routes/api/bareosBackup.js#L843) |
| GET | `/tools/bareos-backup/settings/directors/:directorId/catalog` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:773](../server/src/routes/api/bareosBackup.js#L773) |
| GET | `/tools/bareos-backup/settings/directors/:directorId/suggest` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:782](../server/src/routes/api/bareosBackup.js#L782) |
| POST | `/tools/bareos-backup/settings/directors/:directorId/test` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosBackup.js:722](../server/src/routes/api/bareosBackup.js#L722) |
| GET | `/tools/bareos-backup/settings/install` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosInstall.js:87](../server/src/routes/api/bareosInstall.js#L87) |
| DELETE | `/tools/bareos-backup/settings/install/bundle/:version` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:143](../server/src/routes/api/bareosInstall.js#L143) |
| POST | `/tools/bareos-backup/settings/install/bundle/fetch` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:106](../server/src/routes/api/bareosInstall.js#L106) |
| POST | `/tools/bareos-backup/settings/install/bundle/rescan` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:116](../server/src/routes/api/bareosInstall.js#L116) |
| PUT | `/tools/bareos-backup/settings/install/bundle/source` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:125](../server/src/routes/api/bareosInstall.js#L125) |
| GET | `/tools/bareos-backup/settings/install/jobs/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bareosInstall.js:199](../server/src/routes/api/bareosInstall.js#L199) |
| POST | `/tools/bareos-backup/settings/install/jobs/:id/fd-ini` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:256](../server/src/routes/api/bareosInstall.js#L256) |
| POST | `/tools/bareos-backup/settings/install/jobs/:id/fd-thumbprint` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:245](../server/src/routes/api/bareosInstall.js#L245) |
| POST | `/tools/bareos-backup/settings/install/jobs/:id/retry` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:207](../server/src/routes/api/bareosInstall.js#L207) |
| POST | `/tools/bareos-backup/settings/install/jobs/:id/rollback` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:231](../server/src/routes/api/bareosInstall.js#L231) |
| POST | `/tools/bareos-backup/settings/install/jobs/:id/stop` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:219](../server/src/routes/api/bareosInstall.js#L219) |
| POST | `/tools/bareos-backup/settings/install/link-target` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:157](../server/src/routes/api/bareosInstall.js#L157) |
| POST | `/tools/bareos-backup/settings/install/precheck` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:175](../server/src/routes/api/bareosInstall.js#L175) |
| POST | `/tools/bareos-backup/settings/install/start` | 역할 `admin` · `fullScopeOnly` · `fullWriteOnly` | [server/src/routes/api/bareosInstall.js:187](../server/src/routes/api/bareosInstall.js#L187) |
| GET | `/tools/bareos-backup/vm-candidates` | 역할 `admin` | [server/src/routes/api/bareosBackup.js:921](../server/src/routes/api/bareosBackup.js#L921) |
| GET | `/tools/bareos-detail` | 권한 `tools` | [server/src/routes/api/bareosViews.js:200](../server/src/routes/api/bareosViews.js#L200) |
| GET | `/tools/bareos-detail.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/bareosViews.js:231](../server/src/routes/api/bareosViews.js#L231) |
| GET | `/tools/bareos-summary` | 권한 `tools` | [server/src/routes/api/bareosViews.js:193](../server/src/routes/api/bareosViews.js#L193) |
| GET | `/tools/bareos-summary.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/bareosViews.js:212](../server/src/routes/api/bareosViews.js#L212) |
| GET | `/tools/bareos-summary/policy` | 권한 `tools` | [server/src/routes/api/bareosPolicy.js:45](../server/src/routes/api/bareosPolicy.js#L45) |
| GET | `/tools/bareos-summary/pools` | 권한 `tools` | [server/src/routes/api/bareosPolicy.js:71](../server/src/routes/api/bareosPolicy.js#L71) |
| GET | `/tools/bm-folders` | 권한 `tools` | [server/src/routes/api/bmFolders.js:566](../server/src/routes/api/bmFolders.js#L566) |
| GET | `/tools/bm-folders.csv` | 권한 `tools`, `data.csv` | [server/src/routes/api/bmFolders.js:1170](../server/src/routes/api/bmFolders.js#L1170) |
| GET | `/tools/bm-folders/case-bundle` | 권한 `tools` | [server/src/routes/api/bmFolders.js:900](../server/src/routes/api/bmFolders.js#L900) |
| GET | `/tools/bm-folders/cases` | 권한 `tools` | [server/src/routes/api/bmFolders.js:750](../server/src/routes/api/bmFolders.js#L750) |
| POST | `/tools/bm-folders/cases` | 권한 `tools` · `textFields` | [server/src/routes/api/bmFolders.js:760](../server/src/routes/api/bmFolders.js#L760) |
| POST | `/tools/bm-folders/cases/delete` | 권한 `tools` · `textFields` | [server/src/routes/api/bmFolders.js:778](../server/src/routes/api/bmFolders.js#L778) |
| GET | `/tools/bm-folders/check` | 권한 `tools` | [server/src/routes/api/bmFolders.js:1010](../server/src/routes/api/bmFolders.js#L1010) |
| POST | `/tools/bm-folders/edge/pull` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmFolders.js:556](../server/src/routes/api/bmFolders.js#L556) |
| GET | `/tools/bm-folders/hw` | 권한 `tools` | [server/src/routes/api/bmFolders.js:702](../server/src/routes/api/bmFolders.js#L702) |
| GET | `/tools/bm-folders/hwlog` | 권한 `tools` | [server/src/routes/api/bmFolders.js:957](../server/src/routes/api/bmFolders.js#L957) |
| POST | `/tools/bm-folders/led` | 권한 `tools` · `textFields` | [server/src/routes/api/bmFolders.js:878](../server/src/routes/api/bmFolders.js#L878) |
| POST | `/tools/bm-folders/op` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmFolders.js:1196](../server/src/routes/api/bmFolders.js#L1196) |
| GET | `/tools/bm-folders/peer` | 권한 `tools` | [server/src/routes/api/bmFolders.js:1050](../server/src/routes/api/bmFolders.js#L1050) |
| POST | `/tools/bm-folders/power` | 권한 `tools` · `textFields` | [server/src/routes/api/bmFolders.js:859](../server/src/routes/api/bmFolders.js#L859) |
| GET | `/tools/bm-folders/power-state` | 권한 `tools` | [server/src/routes/api/bmFolders.js:889](../server/src/routes/api/bmFolders.js#L889) |
| GET | `/tools/bm-folders/search` | 권한 `tools` | [server/src/routes/api/bmFolders.js:669](../server/src/routes/api/bmFolders.js#L669) |
| GET | `/tools/bm-folders/trend` | 권한 `tools` | [server/src/routes/api/bmFolders.js:1135](../server/src/routes/api/bmFolders.js#L1135) |
| GET | `/tools/bm-storage` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:174](../server/src/routes/api/bmstor.js#L174) |
| GET | `/tools/bm-storage/auth-choices` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/bmstor.js:644](../server/src/routes/api/bmstor.js#L644) |
| POST | `/tools/bm-storage/collect` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:799](../server/src/routes/api/bmstor.js#L799) |
| GET | `/tools/bm-storage/compare` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:201](../server/src/routes/api/bmstor.js#L201) |
| GET | `/tools/bm-storage/compare-set` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:434](../server/src/routes/api/bmstor.js#L434) |
| GET | `/tools/bm-storage/export.csv` | 역할 `admin` · `csvPerm` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:685](../server/src/routes/api/bmstor.js#L685) |
| GET | `/tools/bm-storage/history` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:400](../server/src/routes/api/bmstor.js#L400) |
| POST | `/tools/bm-storage/import` | 역할 `admin` · `csvPerm` · `fullScopeOnly` · `textFields` | [server/src/routes/api/bmstor.js:710](../server/src/routes/api/bmstor.js#L710) |
| GET | `/tools/bm-storage/io/series` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:260](../server/src/routes/api/bmstor.js#L260) |
| GET | `/tools/bm-storage/sample.csv` | 역할 `admin` · `csvPerm` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:704](../server/src/routes/api/bmstor.js#L704) |
| POST | `/tools/bm-storage/servers` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/bmstor.js:598](../server/src/routes/api/bmstor.js#L598) |
| DELETE | `/tools/bm-storage/servers/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:666](../server/src/routes/api/bmstor.js#L666) |
| PUT | `/tools/bm-storage/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/bmstor.js:675](../server/src/routes/api/bmstor.js#L675) |
| GET | `/tools/bm-usage` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1018](../server/src/routes/api/bmUsage.js#L1018) |
| GET | `/tools/bm-usage/accounts` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmOnboard.js:128](../server/src/routes/api/bmOnboard.js#L128) |
| POST | `/tools/bm-usage/accounts` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `textFields` · `accountFirst` · `reauth` | [server/src/routes/api/bmOnboard.js:152](../server/src/routes/api/bmOnboard.js#L152) |
| DELETE | `/tools/bm-usage/accounts/:id` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `reauth` | [server/src/routes/api/bmOnboard.js:162](../server/src/routes/api/bmOnboard.js#L162) |
| GET | `/tools/bm-usage/activity` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1287](../server/src/routes/api/bmUsage.js#L1287) |
| GET | `/tools/bm-usage/annotations` | 권한 `tools` | [server/src/routes/api/bmAnnotations.js:192](../server/src/routes/api/bmAnnotations.js#L192) |
| POST | `/tools/bm-usage/annotations` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmAnnotations.js:196](../server/src/routes/api/bmAnnotations.js#L196) |
| DELETE | `/tools/bm-usage/annotations/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmAnnotations.js:198](../server/src/routes/api/bmAnnotations.js#L198) |
| PUT | `/tools/bm-usage/annotations/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmAnnotations.js:197](../server/src/routes/api/bmAnnotations.js#L197) |
| GET | `/tools/bm-usage/capacity` | 권한 `tools` | [server/src/routes/api/bmCapacity.js:112](../server/src/routes/api/bmCapacity.js#L112) |
| GET | `/tools/bm-usage/capacity/:key` | 권한 `tools` | [server/src/routes/api/bmCapacity.js:113](../server/src/routes/api/bmCapacity.js#L113) |
| POST | `/tools/bm-usage/capacity/recompute` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmCapacity.js:114](../server/src/routes/api/bmCapacity.js#L114) |
| POST | `/tools/bm-usage/collect` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1258](../server/src/routes/api/bmUsage.js#L1258) |
| GET | `/tools/bm-usage/collect-health` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmCollectHealth.js:173](../server/src/routes/api/bmCollectHealth.js#L173) |
| GET | `/tools/bm-usage/compare` | 권한 `tools` | [server/src/routes/api/bmCompare.js:267](../server/src/routes/api/bmCompare.js#L267) |
| POST | `/tools/bm-usage/compare/focus` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmCompare.js:268](../server/src/routes/api/bmCompare.js#L268) |
| GET | `/tools/bm-usage/compare/sets` | 권한 `tools` | [server/src/routes/api/bmCompare.js:269](../server/src/routes/api/bmCompare.js#L269) |
| PUT | `/tools/bm-usage/compare/sets` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmCompare.js:270](../server/src/routes/api/bmCompare.js#L270) |
| DELETE | `/tools/bm-usage/compare/sets/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmCompare.js:271](../server/src/routes/api/bmCompare.js#L271) |
| PUT | `/tools/bm-usage/distribute` | 역할 `admin` · `fleetOnly` · `distOwnerOnly` | [server/src/routes/api/bmUsage.js:1498](../server/src/routes/api/bmUsage.js#L1498) |
| PUT | `/tools/bm-usage/distribute/edge` | 역할 `admin` · `fleetOnly` · `distOwnerOnly` | [server/src/routes/api/bmUsage.js:1528](../server/src/routes/api/bmUsage.js#L1528) |
| GET | `/tools/bm-usage/edges` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1345](../server/src/routes/api/bmUsage.js#L1345) |
| POST | `/tools/bm-usage/edges/pull` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1436](../server/src/routes/api/bmUsage.js#L1436) |
| GET | `/tools/bm-usage/faults` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1158](../server/src/routes/api/bmUsage.js#L1158) |
| GET | `/tools/bm-usage/focus` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:301](../server/src/routes/api/bmPerfOps.js#L301) |
| GET | `/tools/bm-usage/history` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1215](../server/src/routes/api/bmUsage.js#L1215) |
| GET | `/tools/bm-usage/idle` | 권한 `tools` | [server/src/routes/api/bmIdle.js:173](../server/src/routes/api/bmIdle.js#L173) |
| POST | `/tools/bm-usage/idle/recompute` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmIdle.js:177](../server/src/routes/api/bmIdle.js#L177) |
| POST | `/tools/bm-usage/idle/review` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmIdle.js:174](../server/src/routes/api/bmIdle.js#L174) |
| GET | `/tools/bm-usage/key-overlaps` | 권한 `tools` | [server/src/routes/api/bmKeyOverlaps.js:146](../server/src/routes/api/bmKeyOverlaps.js#L146) |
| DELETE | `/tools/bm-usage/key-overlaps/decision` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmKeyOverlaps.js:150](../server/src/routes/api/bmKeyOverlaps.js#L150) |
| POST | `/tools/bm-usage/key-overlaps/decision` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmKeyOverlaps.js:149](../server/src/routes/api/bmKeyOverlaps.js#L149) |
| GET | `/tools/bm-usage/logs` | 권한 `tools` | [server/src/routes/api/bmLogs.js:154](../server/src/routes/api/bmLogs.js#L154) |
| GET | `/tools/bm-usage/maintenance` | 권한 `tools` | [server/src/routes/api/bmMaint.js:369](../server/src/routes/api/bmMaint.js#L369) |
| POST | `/tools/bm-usage/maintenance` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:380](../server/src/routes/api/bmMaint.js#L380) |
| DELETE | `/tools/bm-usage/maintenance/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:384](../server/src/routes/api/bmMaint.js#L384) |
| PUT | `/tools/bm-usage/maintenance/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:381](../server/src/routes/api/bmMaint.js#L381) |
| POST | `/tools/bm-usage/maintenance/:id/confirm` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:383](../server/src/routes/api/bmMaint.js#L383) |
| POST | `/tools/bm-usage/maintenance/:id/end` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:382](../server/src/routes/api/bmMaint.js#L382) |
| GET | `/tools/bm-usage/maintenance/occurrences` | 권한 `tools` | [server/src/routes/api/bmMaint.js:373](../server/src/routes/api/bmMaint.js#L373) |
| POST | `/tools/bm-usage/maintenance/preview` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmMaint.js:377](../server/src/routes/api/bmMaint.js#L377) |
| POST | `/tools/bm-usage/onboard/analyze` | 역할 `admin` · 권한 `tools`, `data.csv` · `noDemo` | [server/src/routes/api/bmOnboard.js:233](../server/src/routes/api/bmOnboard.js#L233) |
| POST | `/tools/bm-usage/onboard/apply` | 역할 `admin` · 권한 `tools`, `data.csv` · `noDemo` | [server/src/routes/api/bmOnboard.js:249](../server/src/routes/api/bmOnboard.js#L249) |
| GET | `/tools/bm-usage/onboard/codes` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmOnboard.js:378](../server/src/routes/api/bmOnboard.js#L378) |
| DELETE | `/tools/bm-usage/onboard/edge-rows` | 역할 `admin` · 권한 `tools` · `noDemo` | [server/src/routes/api/bmOnboard.js:303](../server/src/routes/api/bmOnboard.js#L303) |
| GET | `/tools/bm-usage/onboard/edge-rows` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmOnboard.js:280](../server/src/routes/api/bmOnboard.js#L280) |
| GET | `/tools/bm-usage/onboard/missing` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmOnboard.js:319](../server/src/routes/api/bmOnboard.js#L319) |
| GET | `/tools/bm-usage/onboard/template.csv` | 역할 `admin` · 권한 `tools`, `data.csv` | [server/src/routes/api/bmOnboard.js:221](../server/src/routes/api/bmOnboard.js#L221) |
| POST | `/tools/bm-usage/onboard/test` | 역할 `admin` · 권한 `tools` · `noDemo` · `textFields` | [server/src/routes/api/bmOnboard.js:363](../server/src/routes/api/bmOnboard.js#L363) |
| GET | `/tools/bm-usage/perf-rules` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:311](../server/src/routes/api/bmPerfOps.js#L311) |
| PUT | `/tools/bm-usage/perf-rules` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` | [server/src/routes/api/bmPerfOps.js:312](../server/src/routes/api/bmPerfOps.js#L312) |
| POST | `/tools/bm-usage/perf-rules/dry-run` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/bmPerfOps.js:313](../server/src/routes/api/bmPerfOps.js#L313) |
| GET | `/tools/bm-usage/perf/:key` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1131](../server/src/routes/api/bmUsage.js#L1131) |
| GET | `/tools/bm-usage/perf/:key/baseline` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:308](../server/src/routes/api/bmPerfOps.js#L308) |
| GET | `/tools/bm-usage/perf/:key/changes` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:308](../server/src/routes/api/bmPerfOps.js#L308) |
| GET | `/tools/bm-usage/perf/:key/compare` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:308](../server/src/routes/api/bmPerfOps.js#L308) |
| GET | `/tools/bm-usage/perf/:key/devices` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1135](../server/src/routes/api/bmUsage.js#L1135) |
| GET | `/tools/bm-usage/perf/:key/faults` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1154](../server/src/routes/api/bmUsage.js#L1154) |
| GET | `/tools/bm-usage/perf/:key/focus` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:302](../server/src/routes/api/bmPerfOps.js#L302) |
| POST | `/tools/bm-usage/perf/:key/focus` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmPerfOps.js:304](../server/src/routes/api/bmPerfOps.js#L304) |
| GET | `/tools/bm-usage/perf/:key/focus/:id` | 권한 `tools` | [server/src/routes/api/bmPerfOps.js:303](../server/src/routes/api/bmPerfOps.js#L303) |
| POST | `/tools/bm-usage/perf/:key/focus/:id/stop` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmPerfOps.js:305](../server/src/routes/api/bmPerfOps.js#L305) |
| GET | `/tools/bm-usage/perf/:key/history` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1134](../server/src/routes/api/bmUsage.js#L1134) |
| GET | `/tools/bm-usage/perf/:key/logs` | 권한 `tools` | [server/src/routes/api/bmLogs.js:155](../server/src/routes/api/bmLogs.js#L155) |
| GET | `/tools/bm-usage/perf/:key/playbook` | 권한 `tools` | [server/src/routes/api/bmPlaybookSlo.js:199](../server/src/routes/api/bmPlaybookSlo.js#L199) |
| GET | `/tools/bm-usage/perf/:key/ports` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1137](../server/src/routes/api/bmUsage.js#L1137) |
| GET | `/tools/bm-usage/perf/:key/profile` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1149](../server/src/routes/api/bmUsage.js#L1149) |
| GET | `/tools/bm-usage/perf/:key/slo` | 권한 `tools` | [server/src/routes/api/bmPlaybookSlo.js:200](../server/src/routes/api/bmPlaybookSlo.js#L200) |
| POST | `/tools/bm-usage/perf/:key/snapshot` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1162](../server/src/routes/api/bmUsage.js#L1162) |
| GET | `/tools/bm-usage/perf/:key/snapshots` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1170](../server/src/routes/api/bmUsage.js#L1170) |
| GET | `/tools/bm-usage/perf/:key/snapshots/:id` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1171](../server/src/routes/api/bmUsage.js#L1171) |
| GET | `/tools/bm-usage/perf/:key/top` | 권한 `tools` | [server/src/routes/api/bmTop.js:127](../server/src/routes/api/bmTop.js#L127) |
| GET | `/tools/bm-usage/perf/:key/top/band` | 권한 `tools` | [server/src/routes/api/bmTop.js:128](../server/src/routes/api/bmTop.js#L128) |
| GET | `/tools/bm-usage/perf/:key/tuning` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1148](../server/src/routes/api/bmUsage.js#L1148) |
| GET | `/tools/bm-usage/playbooks` | 권한 `tools` | [server/src/routes/api/bmPlaybookSlo.js:198](../server/src/routes/api/bmPlaybookSlo.js#L198) |
| DELETE | `/tools/bm-usage/port-map` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1212](../server/src/routes/api/bmUsage.js#L1212) |
| PUT | `/tools/bm-usage/port-map` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1211](../server/src/routes/api/bmUsage.js#L1211) |
| GET | `/tools/bm-usage/power` | 권한 `tools` | [server/src/routes/api/bmPower.js:137](../server/src/routes/api/bmPower.js#L137) |
| GET | `/tools/bm-usage/profiles` | 권한 `tools` | [server/src/routes/api/bmUsage.js:1150](../server/src/routes/api/bmUsage.js#L1150) |
| PUT | `/tools/bm-usage/purpose` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmUsage.js:1151](../server/src/routes/api/bmUsage.js#L1151) |
| PUT | `/tools/bm-usage/settings` | 역할 `admin` | [server/src/routes/api/bmUsage.js:1575](../server/src/routes/api/bmUsage.js#L1575) |
| GET | `/tools/bm-usage/slo` | 권한 `tools` | [server/src/routes/api/bmPlaybookSlo.js:201](../server/src/routes/api/bmPlaybookSlo.js#L201) |
| PUT | `/tools/bm-usage/slo` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` | [server/src/routes/api/bmPlaybookSlo.js:202](../server/src/routes/api/bmPlaybookSlo.js#L202) |
| GET | `/tools/bm-usage/ssh-keys` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/bmOnboard.js:82](../server/src/routes/api/bmOnboard.js#L82) |
| POST | `/tools/bm-usage/ssh-keys` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `keyVaultFirst` · `reauth` | [server/src/routes/api/bmOnboard.js:89](../server/src/routes/api/bmOnboard.js#L89) |
| DELETE | `/tools/bm-usage/ssh-keys/:id` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `reauth` | [server/src/routes/api/bmOnboard.js:121](../server/src/routes/api/bmOnboard.js#L121) |
| PUT | `/tools/bm-usage/ssh-keys/:id` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `reauth` | [server/src/routes/api/bmOnboard.js:97](../server/src/routes/api/bmOnboard.js#L97) |
| POST | `/tools/bm-usage/ssh-keys/:id/passphrase` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `reauth` | [server/src/routes/api/bmOnboard.js:104](../server/src/routes/api/bmOnboard.js#L104) |
| POST | `/tools/bm-usage/ssh-keys/rotate` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` · `reauth` | [server/src/routes/api/bmOnboard.js:111](../server/src/routes/api/bmOnboard.js#L111) |
| PUT | `/tools/bm-usage/tuning/overrides` | 역할 `admin` · 권한 `tools` · `requireSettingsOwner` | [server/src/routes/api/bmUsage.js:1152](../server/src/routes/api/bmUsage.js#L1152) |
| GET | `/tools/capacity` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:108](../server/src/routes/api/toolsCapacity.js#L108) |
| GET | `/tools/capacity-forecast` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1978](../server/src/routes/api/toolsCapacity.js#L1978) |
| GET | `/tools/capacity/disk-history` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1888](../server/src/routes/api/toolsCapacity.js#L1888) |
| GET | `/tools/cluster-check` | 권한 `tools` | [server/src/routes/api/clusterCheck.js:36](../server/src/routes/api/clusterCheck.js#L36) |
| GET | `/tools/cluster-check.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/clusterCheck.js:62](../server/src/routes/api/clusterCheck.js#L62) |
| GET | `/tools/cluster-check/of` | 권한 `tools` | [server/src/routes/api/clusterCheck.js:49](../server/src/routes/api/clusterCheck.js#L49) |
| GET | `/tools/comm-map` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/commMap.js:115](../server/src/routes/api/commMap.js#L115) |
| GET | `/tools/contention` | 권한 `tools` | [server/src/routes/api/contention.js:34](../server/src/routes/api/contention.js#L34) |
| GET | `/tools/contention.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/contention.js:64](../server/src/routes/api/contention.js#L64) |
| GET | `/tools/core-license` | 권한 `tools` | [server/src/routes/api/coreLicense.js:28](../server/src/routes/api/coreLicense.js#L28) |
| GET | `/tools/core-license.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/coreLicense.js:33](../server/src/routes/api/coreLicense.js#L33) |
| GET | `/tools/corp-usage` | 권한 `tools` | [server/src/routes/api/corpUsage.js:97](../server/src/routes/api/corpUsage.js#L97) |
| GET | `/tools/cost-showback` | 권한 `tools` | [server/src/routes/api/costShowback.js:39](../server/src/routes/api/costShowback.js#L39) |
| GET | `/tools/cost-showback.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/costShowback.js:61](../server/src/routes/api/costShowback.js#L61) |
| GET | `/tools/cost-showback/settings` | 권한 `tools` | [server/src/routes/api/costShowback.js:45](../server/src/routes/api/costShowback.js#L45) |
| PUT | `/tools/cost-showback/settings` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/costShowback.js:50](../server/src/routes/api/costShowback.js#L50) |
| GET | `/tools/credentials` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/credentials.js:29](../server/src/routes/api/credentials.js#L29) |
| POST | `/tools/credentials` | 역할 `admin` · `fullScopeOnly` · `reauth` | [server/src/routes/api/credentials.js:39](../server/src/routes/api/credentials.js#L39) |
| DELETE | `/tools/credentials/:id` | 역할 `admin` · `fullScopeOnly` · `reauth` | [server/src/routes/api/credentials.js:59](../server/src/routes/api/credentials.js#L59) |
| PUT | `/tools/credentials/:id` | 역할 `admin` · `fullScopeOnly` · `reauth` | [server/src/routes/api/credentials.js:49](../server/src/routes/api/credentials.js#L49) |
| POST | `/tools/credentials/:id/test` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/credentials.js:69](../server/src/routes/api/credentials.js#L69) |
| POST | `/tools/credentials/inspect-key` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/credentials.js:34](../server/src/routes/api/credentials.js#L34) |
| GET | `/tools/current-users/combined` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:334](../server/src/routes/api/horizonSessions.js#L334) |
| GET | `/tools/curuser` | 권한 `tools` | [server/src/routes/api/curUser.js:57](../server/src/routes/api/curUser.js#L57) |
| GET | `/tools/curuser/activity` | 권한 `tools` | [server/src/routes/api/curUser.js:123](../server/src/routes/api/curUser.js#L123) |
| GET | `/tools/curuser/agent-script` | 권한 `tools` | [server/src/routes/api/curUser.js:240](../server/src/routes/api/curUser.js#L240) |
| POST | `/tools/curuser/collect` | 역할 `admin` | [server/src/routes/api/curUser.js:138](../server/src/routes/api/curUser.js#L138) |
| GET | `/tools/curuser/history` | 권한 `tools` | [server/src/routes/api/curUser.js:92](../server/src/routes/api/curUser.js#L92) |
| GET | `/tools/curuser/settings` | 권한 `tools` | [server/src/routes/api/curUser.js:149](../server/src/routes/api/curUser.js#L149) |
| PUT | `/tools/curuser/settings` | 역할 `admin` | [server/src/routes/api/curUser.js:191](../server/src/routes/api/curUser.js#L191) |
| GET | `/tools/cvp` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:331](../server/src/routes/api/cvp.js#L331) |
| GET | `/tools/cvp/bulk/servers/export.csv` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:74](../server/src/routes/api/cvpBulk.js#L74) |
| GET | `/tools/cvp/bulk/servers/export.txt` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:90](../server/src/routes/api/cvpBulk.js#L90) |
| POST | `/tools/cvp/bulk/servers/import` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:151](../server/src/routes/api/cvpBulk.js#L151) |
| POST | `/tools/cvp/bulk/servers/import/test` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:112](../server/src/routes/api/cvpBulk.js#L112) |
| GET | `/tools/cvp/bulk/servers/import/test/:id` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:140](../server/src/routes/api/cvpBulk.js#L140) |
| GET | `/tools/cvp/bulk/servers/sample.csv` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:97](../server/src/routes/api/cvpBulk.js#L97) |
| GET | `/tools/cvp/bulk/servers/sample.txt` | 역할 `admin` · 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvpBulk.js:102](../server/src/routes/api/cvpBulk.js#L102) |
| GET | `/tools/cvp/cfgbak` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:157](../server/src/routes/api/cvpCfg.js#L157) |
| POST | `/tools/cvp/cfgbak/base` | 역할 `admin` · 권한 `tools` · `fullWrite` · `adminDetail` | [server/src/routes/api/cvpCfg.js:233](../server/src/routes/api/cvpCfg.js#L233) |
| POST | `/tools/cvp/cfgbak/collect` | 역할 `admin` · 권한 `tools` · `fullWrite` · `adminDetail` | [server/src/routes/api/cvpCfg.js:248](../server/src/routes/api/cvpCfg.js#L248) |
| GET | `/tools/cvp/cfgbak/device` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:168](../server/src/routes/api/cvpCfg.js#L168) |
| GET | `/tools/cvp/cfgbak/feed` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:270](../server/src/routes/api/cvpCfg.js#L270) |
| POST | `/tools/cvp/cfgbak/mail-test` | 역할 `admin` · 권한 `tools` · `fullWrite` · `adminDetail` | [server/src/routes/api/cvpCfg.js:400](../server/src/routes/api/cvpCfg.js#L400) |
| POST | `/tools/cvp/cfgbak/mask-preview` | 역할 `admin` · 권한 `tools` · `fullScopeReadPost` · `adminDetail` | [server/src/routes/api/cvpCfg.js:389](../server/src/routes/api/cvpCfg.js#L389) |
| GET | `/tools/cvp/cfgbak/search` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:347](../server/src/routes/api/cvpCfg.js#L347) |
| GET | `/tools/cvp/cfgbak/search.csv` | 역할 `admin` · 권한 `tools`, `data.csv` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:352](../server/src/routes/api/cvpCfg.js#L352) |
| GET | `/tools/cvp/cfgbak/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:369](../server/src/routes/api/cvpCfg.js#L369) |
| PUT | `/tools/cvp/cfgbak/settings` | 역할 `admin` · 권한 `tools` · `fullWrite` · `adminDetail` | [server/src/routes/api/cvpCfg.js:373](../server/src/routes/api/cvpCfg.js#L373) |
| GET | `/tools/cvp/cfgbak/version` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:211](../server/src/routes/api/cvpCfg.js#L211) |
| GET | `/tools/cvp/cfgbak/version/download` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `adminDetail` | [server/src/routes/api/cvpCfg.js:220](../server/src/routes/api/cvpCfg.js#L220) |
| POST | `/tools/cvp/cfgbak/words/remove` | 역할 `admin` · 권한 `tools` · `fullWrite` · `adminDetail` · `requireSettingsOwner` · `ownOtpGate` | [server/src/routes/api/cvpCfg.js:382](../server/src/routes/api/cvpCfg.js#L382) |
| POST | `/tools/cvp/collect` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:914](../server/src/routes/api/cvp.js#L914) |
| GET | `/tools/cvp/compare` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:492](../server/src/routes/api/cvpNet.js#L492) |
| GET | `/tools/cvp/compliance` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:394](../server/src/routes/api/cvpNet.js#L394) |
| GET | `/tools/cvp/device` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:428](../server/src/routes/api/cvp.js#L428) |
| GET | `/tools/cvp/device-series` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:568](../server/src/routes/api/cvp.js#L568) |
| GET | `/tools/cvp/devices` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:361](../server/src/routes/api/cvp.js#L361) |
| GET | `/tools/cvp/devices.csv` | 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:874](../server/src/routes/api/cvp.js#L874) |
| GET | `/tools/cvp/events` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:585](../server/src/routes/api/cvp.js#L585) |
| GET | `/tools/cvp/faults` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:800](../server/src/routes/api/cvp.js#L800) |
| POST | `/tools/cvp/faults/close` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:840](../server/src/routes/api/cvp.js#L840) |
| POST | `/tools/cvp/faults/scan` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:828](../server/src/routes/api/cvp.js#L828) |
| GET | `/tools/cvp/flow` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpFlow.js:259](../server/src/routes/api/cvpFlow.js#L259) |
| GET | `/tools/cvp/flow/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpFlow.js:453](../server/src/routes/api/cvpFlow.js#L453) |
| PUT | `/tools/cvp/flow/settings` | 역할 `admin` · 권한 `tools` · `fullWrite` · `widenGate` | [server/src/routes/api/cvpFlow.js:468](../server/src/routes/api/cvpFlow.js#L468) |
| GET | `/tools/cvp/flow/snippet` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpFlow.js:389](../server/src/routes/api/cvpFlow.js#L389) |
| POST | `/tools/cvp/flow/sources` | 역할 `admin` · 권한 `tools` · `fullWrite` · `requireSettingsOwner` · `ownOtpGate` | [server/src/routes/api/cvpFlow.js:487](../server/src/routes/api/cvpFlow.js#L487) |
| GET | `/tools/cvp/flow/status` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpFlow.js:346](../server/src/routes/api/cvpFlow.js#L346) |
| GET | `/tools/cvp/linkq` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:211](../server/src/routes/api/cvpNet.js#L211) |
| GET | `/tools/cvp/locate` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:374](../server/src/routes/api/cvpNet.js#L374) |
| GET | `/tools/cvp/optics` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:636](../server/src/routes/api/cvp.js#L636) |
| GET | `/tools/cvp/optics/trend` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:319](../server/src/routes/api/cvpNet.js#L319) |
| GET | `/tools/cvp/overview` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:384](../server/src/routes/api/cvp.js#L384) |
| POST | `/tools/cvp/parse-preview` | 역할 `admin` · 권한 `tools` · `fullScopeReadPost` | [server/src/routes/api/cvp.js:861](../server/src/routes/api/cvp.js#L861) |
| GET | `/tools/cvp/path` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpPath.js:290](../server/src/routes/api/cvpPath.js#L290) |
| GET | `/tools/cvp/path/l3` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpPath.js:305](../server/src/routes/api/cvpPath.js#L305) |
| GET | `/tools/cvp/port-series` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:899](../server/src/routes/api/cvp.js#L899) |
| GET | `/tools/cvp/port-usage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:772](../server/src/routes/api/cvp.js#L772) |
| GET | `/tools/cvp/portmap` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:488](../server/src/routes/api/cvp.js#L488) |
| GET | `/tools/cvp/portmap/summary` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:525](../server/src/routes/api/cvp.js#L525) |
| GET | `/tools/cvp/portplan/forecast` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:264](../server/src/routes/api/cvpNet.js#L264) |
| GET | `/tools/cvp/portplan/reclaim` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:238](../server/src/routes/api/cvpNet.js#L238) |
| GET | `/tools/cvp/power` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:706](../server/src/routes/api/cvp.js#L706) |
| GET | `/tools/cvp/redundancy` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:405](../server/src/routes/api/cvpNet.js#L405) |
| GET | `/tools/cvp/servers` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:937](../server/src/routes/api/cvp.js#L937) |
| POST | `/tools/cvp/servers` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:966](../server/src/routes/api/cvp.js#L966) |
| DELETE | `/tools/cvp/servers/:id` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:969](../server/src/routes/api/cvp.js#L969) |
| PUT | `/tools/cvp/servers/:id` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:967](../server/src/routes/api/cvp.js#L967) |
| POST | `/tools/cvp/servers/:id/test` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:982](../server/src/routes/api/cvp.js#L982) |
| GET | `/tools/cvp/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:1010](../server/src/routes/api/cvp.js#L1010) |
| PUT | `/tools/cvp/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvp.js:1014](../server/src/routes/api/cvp.js#L1014) |
| GET | `/tools/cvp/snapshots` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:445](../server/src/routes/api/cvpNet.js#L445) |
| POST | `/tools/cvp/snapshots` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:453](../server/src/routes/api/cvpNet.js#L453) |
| DELETE | `/tools/cvp/snapshots/:id` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:478](../server/src/routes/api/cvpNet.js#L478) |
| GET | `/tools/cvp/topology` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/cvpNet.js:346](../server/src/routes/api/cvpNet.js#L346) |
| GET | `/tools/data-flow` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/dataFlow.js:63](../server/src/routes/api/dataFlow.js#L63) |
| POST | `/tools/deep-search` | 권한 `tools` | [server/src/routes/api/checksLogs.js:201](../server/src/routes/api/checksLogs.js#L201) |
| GET | `/tools/device-flow` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/deviceFlow.js:32](../server/src/routes/api/deviceFlow.js#L32) |
| GET | `/tools/disk-bad` | 권한 `tools` | [server/src/routes/api/diskBad.js:241](../server/src/routes/api/diskBad.js#L241) |
| GET | `/tools/disk-bad/jobs` | 권한 `tools` | [server/src/routes/api/diskBad.js:272](../server/src/routes/api/diskBad.js#L272) |
| POST | `/tools/disk-bad/jobs/:id/retry` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/diskBad.js:366](../server/src/routes/api/diskBad.js#L366) |
| POST | `/tools/disk-bad/jobs/:id/stop` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/diskBad.js:353](../server/src/routes/api/diskBad.js#L353) |
| POST | `/tools/disk-bad/scan` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/diskBad.js:295](../server/src/routes/api/diskBad.js#L295) |
| GET | `/tools/disk-bad/server/:id` | 권한 `tools` | [server/src/routes/api/diskBad.js:276](../server/src/routes/api/diskBad.js#L276) |
| PUT | `/tools/disk-bad/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/diskBad.js:377](../server/src/routes/api/diskBad.js#L377) |
| GET | `/tools/duplicate-ips` | 권한 `tools` | [server/src/routes/api/vcTools.js:70](../server/src/routes/api/vcTools.js#L70) |
| GET | `/tools/edge-log` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/edgeLog.js:111](../server/src/routes/api/edgeLog.js#L111) |
| GET | `/tools/edge-log-local` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/edgeLog.js:123](../server/src/routes/api/edgeLog.js#L123) |
| GET | `/tools/edge-log/:agent` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/edgeLog.js:172](../server/src/routes/api/edgeLog.js#L172) |
| POST | `/tools/edge-log/fetch` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/edgeLog.js:140](../server/src/routes/api/edgeLog.js#L140) |
| GET | `/tools/esxi` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:461](../server/src/routes/api/hardwareGpu.js#L461) |
| GET | `/tools/esxi-temp` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1559](../server/src/routes/api/toolsCapacity.js#L1559) |
| GET | `/tools/esxi-temp/history` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1696](../server/src/routes/api/toolsCapacity.js#L1696) |
| GET | `/tools/esxi-temp/sensors` | 권한 `tools` | [server/src/routes/api/serverSensors.js:138](../server/src/routes/api/serverSensors.js#L138) |
| GET | `/tools/esxi-temp/sensors/:id` | 권한 `tools` | [server/src/routes/api/serverSensors.js:181](../server/src/routes/api/serverSensors.js#L181) |
| POST | `/tools/esxi-temp/spark` | 권한 `tools` · `textFields` | [server/src/routes/api/toolsCapacity.js:1779](../server/src/routes/api/toolsCapacity.js#L1779) |
| GET | `/tools/focus-mon` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:184](../server/src/routes/api/focusMon.js#L184) |
| GET | `/tools/focus-mon/alerts` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:791](../server/src/routes/api/focusMon.js#L791) |
| POST | `/tools/focus-mon/alerts/preview` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/focusMon.js:845](../server/src/routes/api/focusMon.js#L845) |
| POST | `/tools/focus-mon/alerts/rules` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` · `ruleWrite` | [server/src/routes/api/focusMon.js:841](../server/src/routes/api/focusMon.js#L841) |
| DELETE | `/tools/focus-mon/alerts/rules/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `ruleWrite` | [server/src/routes/api/focusMon.js:843](../server/src/routes/api/focusMon.js#L843) |
| PUT | `/tools/focus-mon/alerts/rules/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `ruleWrite` | [server/src/routes/api/focusMon.js:842](../server/src/routes/api/focusMon.js#L842) |
| GET | `/tools/focus-mon/apps` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:866](../server/src/routes/api/focusMon.js#L866) |
| GET | `/tools/focus-mon/audit` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:131](../server/src/routes/api/focusMonAudit.js#L131) |
| GET | `/tools/focus-mon/audit/:id/runs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:358](../server/src/routes/api/focusMonAudit.js#L358) |
| POST | `/tools/focus-mon/audit/install` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonAudit.js:180](../server/src/routes/api/focusMonAudit.js#L180) |
| PUT | `/tools/focus-mon/audit/install-dir` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonAudit.js:168](../server/src/routes/api/focusMonAudit.js#L168) |
| GET | `/tools/focus-mon/audit/install.sh` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:408](../server/src/routes/api/focusMonAudit.js#L408) |
| GET | `/tools/focus-mon/audit/jobs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:348](../server/src/routes/api/focusMonAudit.js#L348) |
| POST | `/tools/focus-mon/audit/run` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMonAudit.js:420](../server/src/routes/api/focusMonAudit.js#L420) |
| GET | `/tools/focus-mon/audit/run/:runId` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:369](../server/src/routes/api/focusMonAudit.js#L369) |
| GET | `/tools/focus-mon/audit/run/:runId/report.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:393](../server/src/routes/api/focusMonAudit.js#L393) |
| POST | `/tools/focus-mon/audit/uninstall` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonAudit.js:211](../server/src/routes/api/focusMonAudit.js#L211) |
| GET | `/tools/focus-mon/bench` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:68](../server/src/routes/api/focusMonBench.js#L68) |
| GET | `/tools/focus-mon/bench/:id/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:108](../server/src/routes/api/focusMonBench.js#L108) |
| GET | `/tools/focus-mon/bench/:id/runs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:97](../server/src/routes/api/focusMonBench.js#L97) |
| POST | `/tools/focus-mon/bench/install` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonBench.js:186](../server/src/routes/api/focusMonBench.js#L186) |
| GET | `/tools/focus-mon/bench/install-accounts` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:88](../server/src/routes/api/focusMonBench.js#L88) |
| GET | `/tools/focus-mon/bench/install.sh` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:135](../server/src/routes/api/focusMonBench.js#L135) |
| GET | `/tools/focus-mon/bench/jobs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:81](../server/src/routes/api/focusMonBench.js#L81) |
| POST | `/tools/focus-mon/bench/run` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMonBench.js:163](../server/src/routes/api/focusMonBench.js#L163) |
| GET | `/tools/focus-mon/bench/run/:runId/report.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/focusMonBench.js:123](../server/src/routes/api/focusMonBench.js#L123) |
| POST | `/tools/focus-mon/bench/stop` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMonBench.js:174](../server/src/routes/api/focusMonBench.js#L174) |
| GET | `/tools/focus-mon/changes` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:643](../server/src/routes/api/focusMon.js#L643) |
| GET | `/tools/focus-mon/coverage` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:900](../server/src/routes/api/focusMon.js#L900) |
| GET | `/tools/focus-mon/data` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:610](../server/src/routes/api/focusMon.js#L610) |
| POST | `/tools/focus-mon/edges/:agent/wake` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:421](../server/src/routes/api/focusMon.js#L421) |
| POST | `/tools/focus-mon/events` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:658](../server/src/routes/api/focusMon.js#L658) |
| DELETE | `/tools/focus-mon/events/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:674](../server/src/routes/api/focusMon.js#L674) |
| GET | `/tools/focus-mon/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:911](../server/src/routes/api/focusMon.js#L911) |
| POST | `/tools/focus-mon/groups` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:266](../server/src/routes/api/focusMon.js#L266) |
| DELETE | `/tools/focus-mon/groups/:name` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:282](../server/src/routes/api/focusMon.js#L282) |
| PUT | `/tools/focus-mon/groups/:name` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:273](../server/src/routes/api/focusMon.js#L273) |
| PUT | `/tools/focus-mon/groups/:name/writers` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:297](../server/src/routes/api/focusMon.js#L297) |
| POST | `/tools/focus-mon/key` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:513](../server/src/routes/api/focusMon.js#L513) |
| GET | `/tools/focus-mon/load` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:695](../server/src/routes/api/focusMon.js#L695) |
| GET | `/tools/focus-mon/prep` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMonAudit.js:255](../server/src/routes/api/focusMonAudit.js#L255) |
| POST | `/tools/focus-mon/prep` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonAudit.js:320](../server/src/routes/api/focusMonAudit.js#L320) |
| POST | `/tools/focus-mon/prep/undo` | 역할 `admin` · `requireSettingsOwner` · `fullRwOnly` · `demoBlockWrite` · `reauth` | [server/src/routes/api/focusMonAudit.js:295](../server/src/routes/api/focusMonAudit.js#L295) |
| GET | `/tools/focus-mon/proc` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:881](../server/src/routes/api/focusMon.js#L881) |
| GET | `/tools/focus-mon/procs` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:765](../server/src/routes/api/focusMon.js#L765) |
| POST | `/tools/focus-mon/sessions` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:531](../server/src/routes/api/focusMon.js#L531) |
| DELETE | `/tools/focus-mon/sessions/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:594](../server/src/routes/api/focusMon.js#L594) |
| POST | `/tools/focus-mon/sessions/:id/extend` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:585](../server/src/routes/api/focusMon.js#L585) |
| POST | `/tools/focus-mon/sessions/:id/targets` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:554](../server/src/routes/api/focusMon.js#L554) |
| DELETE | `/tools/focus-mon/sessions/:id/targets/:tid` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:570](../server/src/routes/api/focusMon.js#L570) |
| PUT | `/tools/focus-mon/settings` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:521](../server/src/routes/api/focusMon.js#L521) |
| POST | `/tools/focus-mon/targets` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:229](../server/src/routes/api/focusMon.js#L229) |
| DELETE | `/tools/focus-mon/targets/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:250](../server/src/routes/api/focusMon.js#L250) |
| PUT | `/tools/focus-mon/targets/:id` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:237](../server/src/routes/api/focusMon.js#L237) |
| POST | `/tools/focus-mon/targets/:id/retry` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:476](../server/src/routes/api/focusMon.js#L476) |
| POST | `/tools/focus-mon/targets/:id/test` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:435](../server/src/routes/api/focusMon.js#L435) |
| GET | `/tools/focus-mon/targets/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/focusMon.js:357](../server/src/routes/api/focusMon.js#L357) |
| POST | `/tools/focus-mon/targets/group` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:313](../server/src/routes/api/focusMon.js#L313) |
| POST | `/tools/focus-mon/targets/import` | 역할 `admin` · 권한 `data.csv` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:343](../server/src/routes/api/focusMon.js#L343) |
| POST | `/tools/focus-mon/targets/import/preview` | 역할 `admin` · 권한 `data.csv` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:332](../server/src/routes/api/focusMon.js#L332) |
| POST | `/tools/focus-mon/targets/move` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` · `textFields` | [server/src/routes/api/focusMon.js:402](../server/src/routes/api/focusMon.js#L402) |
| POST | `/tools/focus-mon/targets/test-bulk` | 역할 `admin` · `fullRwOnly` · `demoBlockWrite` | [server/src/routes/api/focusMon.js:378](../server/src/routes/api/focusMon.js#L378) |
| GET | `/tools/gpu` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:480](../server/src/routes/api/hardwareGpu.js#L480) |
| GET | `/tools/gpu-alloc` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:534](../server/src/routes/api/hardwareGpu.js#L534) |
| GET | `/tools/gpu-alloc.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:555](../server/src/routes/api/hardwareGpu.js#L555) |
| GET | `/tools/gpu-alloc.xlsx` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:559](../server/src/routes/api/hardwareGpu.js#L559) |
| GET | `/tools/gpu-alloc/diag` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:583](../server/src/routes/api/hardwareGpu.js#L583) |
| GET | `/tools/gpu-alloc/export-meta` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:539](../server/src/routes/api/hardwareGpu.js#L539) |
| GET | `/tools/gpu-alloc/history` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:591](../server/src/routes/api/hardwareGpu.js#L591) |
| GET | `/tools/gpu.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:496](../server/src/routes/api/hardwareGpu.js#L496) |
| GET | `/tools/gpu.json` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:488](../server/src/routes/api/hardwareGpu.js#L488) |
| GET | `/tools/gpu/export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:634](../server/src/routes/api/hardwareGpu.js#L634) |
| GET | `/tools/gpu/export.json` | 권한 `data.csv`, `tools` | [server/src/routes/api/hardwareGpu.js:635](../server/src/routes/api/hardwareGpu.js#L635) |
| GET | `/tools/gpu/history` | 권한 `tools` | [server/src/routes/api/toolsAnalytics.js:176](../server/src/routes/api/toolsAnalytics.js#L176) |
| GET | `/tools/gpu/host` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:675](../server/src/routes/api/hardwareGpu.js#L675) |
| GET | `/tools/gpu/series-meta` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:610](../server/src/routes/api/hardwareGpu.js#L610) |
| GET | `/tools/gpu/vms` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:691](../server/src/routes/api/hardwareGpu.js#L691) |
| GET | `/tools/groups` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:559](../server/src/routes/api/toolsCapacity.js#L559) |
| GET | `/tools/guest-disk` | 권한 `tools` | [server/src/routes/api/toolsGuestDisk.js:42](../server/src/routes/api/toolsGuestDisk.js#L42) |
| GET | `/tools/guest-disk/export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/toolsGuestDisk.js:66](../server/src/routes/api/toolsGuestDisk.js#L66) |
| POST | `/tools/guest-disk/run` | 역할 `admin` | [server/src/routes/api/toolsGuestDisk.js:98](../server/src/routes/api/toolsGuestDisk.js#L98) |
| PUT | `/tools/guest-disk/settings` | 역할 `admin` | [server/src/routes/api/toolsGuestDisk.js:86](../server/src/routes/api/toolsGuestDisk.js#L86) |
| GET | `/tools/guest-disk/status` | 권한 `tools` | [server/src/routes/api/toolsGuestDisk.js:80](../server/src/routes/api/toolsGuestDisk.js#L80) |
| GET | `/tools/guest-disk/vm/:id` | 권한 `tools` | [server/src/routes/api/toolsGuestDisk.js:54](../server/src/routes/api/toolsGuestDisk.js#L54) |
| GET | `/tools/guest-os` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:54](../server/src/routes/api/toolsInfo.js#L54) |
| GET | `/tools/guest-os/actual-vms` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:99](../server/src/routes/api/toolsInfo.js#L99) |
| GET | `/tools/guest-os/nature` | 권한 `tools` | [server/src/routes/api/guestOsNature.js:126](../server/src/routes/api/guestOsNature.js#L126) |
| PUT | `/tools/guest-os/nature` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/guestOsNature.js:183](../server/src/routes/api/guestOsNature.js#L183) |
| POST | `/tools/guest-os/nature/preview` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/guestOsNature.js:157](../server/src/routes/api/guestOsNature.js#L157) |
| POST | `/tools/guest-os/nature/review` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/guestOsNature.js:204](../server/src/routes/api/guestOsNature.js#L204) |
| GET | `/tools/guest-os/vms` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:72](../server/src/routes/api/toolsInfo.js#L72) |
| GET | `/tools/guest-partition` | 권한 `tools` | [server/src/routes/api/toolsGuestPart.js:53](../server/src/routes/api/toolsGuestPart.js#L53) |
| GET | `/tools/guest-partition/export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/toolsGuestPart.js:78](../server/src/routes/api/toolsGuestPart.js#L78) |
| GET | `/tools/guest-partition/mail` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/toolsGuestPart.js:115](../server/src/routes/api/toolsGuestPart.js#L115) |
| POST | `/tools/guest-partition/mail/preview` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/toolsGuestPart.js:122](../server/src/routes/api/toolsGuestPart.js#L122) |
| POST | `/tools/guest-partition/mail/send` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/toolsGuestPart.js:128](../server/src/routes/api/toolsGuestPart.js#L128) |
| POST | `/tools/guest-partition/mail/test` | 역할 `admin` · `fullScopeOnly` · `listOrText` | [server/src/routes/api/toolsGuestPart.js:137](../server/src/routes/api/toolsGuestPart.js#L137) |
| GET | `/tools/guest-partition/settings` | 권한 `tools` | [server/src/routes/api/toolsGuestPart.js:93](../server/src/routes/api/toolsGuestPart.js#L93) |
| PUT | `/tools/guest-partition/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/toolsGuestPart.js:103](../server/src/routes/api/toolsGuestPart.js#L103) |
| GET | `/tools/guest-partition/vcenter/:id` | 권한 `tools` | [server/src/routes/api/toolsGuestPart.js:69](../server/src/routes/api/toolsGuestPart.js#L69) |
| GET | `/tools/hardware` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:429](../server/src/routes/api/hardwareGpu.js#L429) |
| GET | `/tools/hba` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:132](../server/src/routes/api/toolsInfo.js#L132) |
| GET | `/tools/horizon-sessions` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:202](../server/src/routes/api/horizonSessions.js#L202) |
| GET | `/tools/horizon-sessions/activity` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:256](../server/src/routes/api/horizonSessions.js#L256) |
| POST | `/tools/horizon-sessions/collect` | 역할 `admin` | [server/src/routes/api/horizonSessions.js:269](../server/src/routes/api/horizonSessions.js#L269) |
| GET | `/tools/horizon-sessions/history` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:240](../server/src/routes/api/horizonSessions.js#L240) |
| GET | `/tools/horizon-sessions/settings` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:279](../server/src/routes/api/horizonSessions.js#L279) |
| PUT | `/tools/horizon-sessions/settings` | 역할 `admin` | [server/src/routes/api/horizonSessions.js:301](../server/src/routes/api/horizonSessions.js#L301) |
| GET | `/tools/horizon-sessions/usage` | 권한 `tools` | [server/src/routes/api/horizonSessions.js:165](../server/src/routes/api/horizonSessions.js#L165) |
| GET | `/tools/horizon-sessions/usage.csv` | 권한 `data.csv` | [server/src/routes/api/horizonSessions.js:180](../server/src/routes/api/horizonSessions.js#L180) |
| POST | `/tools/host-export.xlsx` | 권한 `data.csv` | [server/src/routes/api/hostExport.js:113](../server/src/routes/api/hostExport.js#L113) |
| GET | `/tools/host-export/status` | 권한 `data.csv` | [server/src/routes/api/hostExport.js:88](../server/src/routes/api/hostExport.js#L88) |
| GET | `/tools/host-hygiene` | 권한 `tools` | [server/src/routes/api/hostHygiene.js:49](../server/src/routes/api/hostHygiene.js#L49) |
| GET | `/tools/host-hygiene.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/hostHygiene.js:100](../server/src/routes/api/hostHygiene.js#L100) |
| GET | `/tools/host-hygiene/reboots` | 권한 `tools` | [server/src/routes/api/hostHygiene.js:73](../server/src/routes/api/hostHygiene.js#L73) |
| GET | `/tools/insights` | 권한 `tools` | [server/src/routes/api/toolsAnalytics.js:39](../server/src/routes/api/toolsAnalytics.js#L39) |
| GET | `/tools/ip-ping` | 권한 `tools` | [server/src/routes/api/hardwareGpu.js:665](../server/src/routes/api/hardwareGpu.js#L665) |
| POST | `/tools/ip-ping` | 권한 `tools` · `textFields` | [server/src/routes/api/hardwareGpu.js:640](../server/src/routes/api/hardwareGpu.js#L640) |
| GET | `/tools/ipam` | 권한 `tools` | [server/src/routes/api/ipamExport.js:167](../server/src/routes/api/ipamExport.js#L167) |
| GET | `/tools/ipam.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:613](../server/src/routes/api/ipamExport.js#L613) |
| GET | `/tools/ipam.xlsx` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:579](../server/src/routes/api/ipamExport.js#L579) |
| GET | `/tools/ipam/annotation` | 권한 `tools` | [server/src/routes/api/ipamExport.js:338](../server/src/routes/api/ipamExport.js#L338) |
| PUT | `/tools/ipam/annotation` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/ipamExport.js:350](../server/src/routes/api/ipamExport.js#L350) |
| POST | `/tools/ipam/bulk` | 역할 `admin/operator` · 권한 `tools` · `listOrText` | [server/src/routes/api/ipamExport.js:425](../server/src/routes/api/ipamExport.js#L425) |
| GET | `/tools/ipam/corps` | 권한 `tools` | [server/src/routes/api/ipamExport.js:188](../server/src/routes/api/ipamExport.js#L188) |
| GET | `/tools/ipam/history` | 권한 `tools` | [server/src/routes/api/ipamExport.js:249](../server/src/routes/api/ipamExport.js#L249) |
| GET | `/tools/ipam/hostnames` | 권한 `tools` | [server/src/routes/api/ipamServer.js:79](../server/src/routes/api/ipamServer.js#L79) |
| GET | `/tools/ipam/insights` | 권한 `tools` | [server/src/routes/api/ipamExport.js:207](../server/src/routes/api/ipamExport.js#L207) |
| DELETE | `/tools/ipam/ip/:ip` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/ipamExport.js:409](../server/src/routes/api/ipamExport.js#L409) |
| GET | `/tools/ipam/ip/:ip` | 권한 `tools` | [server/src/routes/api/ipamExport.js:380](../server/src/routes/api/ipamExport.js#L380) |
| PUT | `/tools/ipam/ip/:ip` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/ipamExport.js:394](../server/src/routes/api/ipamExport.js#L394) |
| GET | `/tools/ipam/manage-meta` | 권한 `tools` | [server/src/routes/api/ipamExport.js:368](../server/src/routes/api/ipamExport.js#L368) |
| GET | `/tools/ipam/manage.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:665](../server/src/routes/api/ipamExport.js#L665) |
| POST | `/tools/ipam/manage/import` | 역할 `admin/operator` · 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:691](../server/src/routes/api/ipamExport.js#L691) |
| GET | `/tools/ipam/manage/sample.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:680](../server/src/routes/api/ipamExport.js#L680) |
| GET | `/tools/ipam/netmap` | 권한 `tools` | [server/src/routes/api/ipamExport.js:295](../server/src/routes/api/ipamExport.js#L295) |
| GET | `/tools/ipam/policies` | 권한 `tools` | [server/src/routes/api/ipamExport.js:459](../server/src/routes/api/ipamExport.js#L459) |
| POST | `/tools/ipam/policies` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/ipamExport.js:492](../server/src/routes/api/ipamExport.js#L492) |
| DELETE | `/tools/ipam/policies/:id` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/ipamExport.js:551](../server/src/routes/api/ipamExport.js#L551) |
| PUT | `/tools/ipam/policies/:id` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/ipamExport.js:516](../server/src/routes/api/ipamExport.js#L516) |
| GET | `/tools/ipam/policies/ip/:ip` | 권한 `tools` | [server/src/routes/api/ipamExport.js:468](../server/src/routes/api/ipamExport.js#L468) |
| GET | `/tools/ipam/policies/preview` | 권한 `tools` | [server/src/routes/api/ipamExport.js:485](../server/src/routes/api/ipamExport.js#L485) |
| GET | `/tools/ipam/scan-report.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:306](../server/src/routes/api/ipamExport.js#L306) |
| GET | `/tools/ipam/server` | 권한 `tools` | [server/src/routes/api/ipamServer.js:68](../server/src/routes/api/ipamServer.js#L68) |
| GET | `/tools/ipam/sheet` | 권한 `tools` | [server/src/routes/api/ipamExport.js:238](../server/src/routes/api/ipamExport.js#L238) |
| PUT | `/tools/ipam/subnet-note` | 역할 `admin/operator` · 권한 `tools` | [server/src/routes/api/ipamExport.js:223](../server/src/routes/api/ipamExport.js#L223) |
| GET | `/tools/ipam/subnets` | 권한 `tools` | [server/src/routes/api/ipamExport.js:217](../server/src/routes/api/ipamExport.js#L217) |
| GET | `/tools/ipam/vc-ranges` | 권한 `tools` | [server/src/routes/api/ipamExport.js:259](../server/src/routes/api/ipamExport.js#L259) |
| GET | `/tools/ipam/vc-ranges.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/ipamExport.js:282](../server/src/routes/api/ipamExport.js#L282) |
| GET | `/tools/isilon-dirusage` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:120](../server/src/routes/api/isilonDirUsage.js#L120) |
| POST | `/tools/isilon-dirusage/bulk` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:247](../server/src/routes/api/isilonDirUsage.js#L247) |
| GET | `/tools/isilon-dirusage/digest` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:374](../server/src/routes/api/isilonDirUsage.js#L374) |
| PUT | `/tools/isilon-dirusage/digest` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:376](../server/src/routes/api/isilonDirUsage.js#L376) |
| POST | `/tools/isilon-dirusage/digest/preview` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:394](../server/src/routes/api/isilonDirUsage.js#L394) |
| POST | `/tools/isilon-dirusage/digest/send-now` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:386](../server/src/routes/api/isilonDirUsage.js#L386) |
| GET | `/tools/isilon-dirusage/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:190](../server/src/routes/api/isilonDirUsage.js#L190) |
| POST | `/tools/isilon-dirusage/key` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:401](../server/src/routes/api/isilonDirUsage.js#L401) |
| POST | `/tools/isilon-dirusage/mail-now` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:345](../server/src/routes/api/isilonDirUsage.js#L345) |
| GET | `/tools/isilon-dirusage/overview` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:146](../server/src/routes/api/isilonDirUsage.js#L146) |
| GET | `/tools/isilon-dirusage/report` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:161](../server/src/routes/api/isilonDirUsage.js#L161) |
| POST | `/tools/isilon-dirusage/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:282](../server/src/routes/api/isilonDirUsage.js#L282) |
| GET | `/tools/isilon-dirusage/settings` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:216](../server/src/routes/api/isilonDirUsage.js#L216) |
| PUT | `/tools/isilon-dirusage/settings` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:231](../server/src/routes/api/isilonDirUsage.js#L231) |
| POST | `/tools/isilon-dirusage/test` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonDirUsage.js:310](../server/src/routes/api/isilonDirUsage.js#L310) |
| GET | `/tools/isilon-dirusage/trend` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:180](../server/src/routes/api/isilonDirUsage.js#L180) |
| GET | `/tools/isilon-dirusage/users` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonDirUsage.js:169](../server/src/routes/api/isilonDirUsage.js#L169) |
| POST | `/tools/isilon-onefs/:id/change` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonOnefs.js:125](../server/src/routes/api/isilonOnefs.js#L125) |
| POST | `/tools/isilon-onefs/:id/preview` | 역할 `admin` · `fullScopeOnly` · `requireSuperAdmin` | [server/src/routes/api/isilonOnefs.js:112](../server/src/routes/api/isilonOnefs.js#L112) |
| GET | `/tools/isilon-onefs/:id/read` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonOnefs.js:99](../server/src/routes/api/isilonOnefs.js#L99) |
| GET | `/tools/isilon-onefs/:id/summary` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonOnefs.js:87](../server/src/routes/api/isilonOnefs.js#L87) |
| GET | `/tools/isilon-onefs/catalog` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonOnefs.js:76](../server/src/routes/api/isilonOnefs.js#L76) |
| GET | `/tools/isilon-onefs/devices` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/isilonOnefs.js:80](../server/src/routes/api/isilonOnefs.js#L80) |
| GET | `/tools/license-expiry` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:229](../server/src/routes/api/toolsInfo.js#L229) |
| GET | `/tools/licenses` | 권한 `tools` | [server/src/routes/api/toolsInfo.js:156](../server/src/routes/api/toolsInfo.js#L156) |
| GET | `/tools/link-check` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:55](../server/src/routes/api/linkCheck.js#L55) |
| GET | `/tools/link-check/daily` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:195](../server/src/routes/api/linkCheck.js#L195) |
| GET | `/tools/link-check/event/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:180](../server/src/routes/api/linkCheck.js#L180) |
| GET | `/tools/link-check/events` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:167](../server/src/routes/api/linkCheck.js#L167) |
| POST | `/tools/link-check/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:205](../server/src/routes/api/linkCheck.js#L205) |
| GET | `/tools/link-check/samples` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:156](../server/src/routes/api/linkCheck.js#L156) |
| GET | `/tools/link-check/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:221](../server/src/routes/api/linkCheck.js#L221) |
| PUT | `/tools/link-check/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:289](../server/src/routes/api/linkCheck.js#L289) |
| GET | `/tools/link-check/targets` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/linkCheck.js:234](../server/src/routes/api/linkCheck.js#L234) |
| GET | `/tools/migration-readiness` | 권한 `tools` | [server/src/routes/api/migrationReadiness.js:34](../server/src/routes/api/migrationReadiness.js#L34) |
| GET | `/tools/migration-readiness.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/migrationReadiness.js:38](../server/src/routes/api/migrationReadiness.js#L38) |
| GET | `/tools/net-path/find` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/netPath.js:357](../server/src/routes/api/netPath.js#L357) |
| GET | `/tools/net-path/fleet` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/netPath.js:662](../server/src/routes/api/netPath.js#L662) |
| GET | `/tools/net-path/path` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/netPath.js:450](../server/src/routes/api/netPath.js#L450) |
| GET | `/tools/net-path/server` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/netPath.js:402](../server/src/routes/api/netPath.js#L402) |
| GET | `/tools/network-check` | 권한 `tools` | [server/src/routes/api/checksLogs.js:258](../server/src/routes/api/checksLogs.js#L258) |
| GET | `/tools/offline-export` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/offlineExport.js:55](../server/src/routes/api/offlineExport.js#L55) |
| DELETE | `/tools/offline-export/gen` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/offlineExport.js:157](../server/src/routes/api/offlineExport.js#L157) |
| PUT | `/tools/offline-export/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/offlineExport.js:146](../server/src/routes/api/offlineExport.js#L146) |
| POST | `/tools/offline-export/zip` | 역할 `admin` · 권한 `tools`, `data.csv` | [server/src/routes/api/offlineExport.js:96](../server/src/routes/api/offlineExport.js#L96) |
| GET | `/tools/orphan-vmdk` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:2045](../server/src/routes/api/toolsCapacity.js#L2045) |
| GET | `/tools/orphan-vmdk/datastores` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:2009](../server/src/routes/api/toolsCapacity.js#L2009) |
| GET | `/tools/os-security` | 권한 `tools` | [server/src/routes/api/osSecurity.js:157](../server/src/routes/api/osSecurity.js#L157) |
| GET | `/tools/os-security/check` | 권한 `tools` | [server/src/routes/api/osSecurity.js:179](../server/src/routes/api/osSecurity.js#L179) |
| GET | `/tools/os-security/checks` | 권한 `tools` | [server/src/routes/api/osSecurity.js:175](../server/src/routes/api/osSecurity.js#L175) |
| POST | `/tools/os-security/run` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/osSecurity.js:279](../server/src/routes/api/osSecurity.js#L279) |
| GET | `/tools/os-security/runs` | 권한 `tools` | [server/src/routes/api/osSecurity.js:201](../server/src/routes/api/osSecurity.js#L201) |
| GET | `/tools/os-security/service` | 권한 `tools` | [server/src/routes/api/osSecurity.js:211](../server/src/routes/api/osSecurity.js#L211) |
| GET | `/tools/os-security/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/osSecurity.js:227](../server/src/routes/api/osSecurity.js#L227) |
| PUT | `/tools/os-security/settings` | 역할 `admin` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/osSecurity.js:249](../server/src/routes/api/osSecurity.js#L249) |
| GET | `/tools/os-security/target` | 권한 `tools` | [server/src/routes/api/osSecurity.js:195](../server/src/routes/api/osSecurity.js#L195) |
| GET | `/tools/os-security/targets` | 권한 `tools` | [server/src/routes/api/osSecurity.js:184](../server/src/routes/api/osSecurity.js#L184) |
| GET | `/tools/part-faults` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:366](../server/src/routes/api/partFaults.js#L366) |
| POST | `/tools/part-faults/ack` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` · `textFields` | [server/src/routes/api/partFaults.js:532](../server/src/routes/api/partFaults.js#L532) |
| POST | `/tools/part-faults/close` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/partFaults.js:514](../server/src/routes/api/partFaults.js#L514) |
| GET | `/tools/part-faults/escalation` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:543](../server/src/routes/api/partFaults.js#L543) |
| PUT | `/tools/part-faults/escalation` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:551](../server/src/routes/api/partFaults.js#L551) |
| POST | `/tools/part-faults/escalation/forget-orphans` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:564](../server/src/routes/api/partFaults.js#L564) |
| GET | `/tools/part-faults/events` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:412](../server/src/routes/api/partFaults.js#L412) |
| GET | `/tools/part-faults/incidents` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:448](../server/src/routes/api/partFaults.js#L448) |
| GET | `/tools/part-faults/reset` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:572](../server/src/routes/api/partFaults.js#L572) |
| POST | `/tools/part-faults/scan` | 역할 `admin/operator` · 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:479](../server/src/routes/api/partFaults.js#L479) |
| PUT | `/tools/part-faults/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:499](../server/src/routes/api/partFaults.js#L499) |
| GET | `/tools/part-faults/status` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/partFaults.js:489](../server/src/routes/api/partFaults.js#L489) |
| GET | `/tools/pdu` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/pdu.js:80](../server/src/routes/api/pdu.js#L80) |
| GET | `/tools/pdu/:id` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/pdu.js:169](../server/src/routes/api/pdu.js#L169) |
| POST | `/tools/pdu/collect-all` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/pdu.js:360](../server/src/routes/api/pdu.js#L360) |
| GET | `/tools/pdu/csv/export` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/pdu.js:207](../server/src/routes/api/pdu.js#L207) |
| POST | `/tools/pdu/csv/import` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` · `textFields` | [server/src/routes/api/pdu.js:244](../server/src/routes/api/pdu.js#L244) |
| GET | `/tools/pdu/csv/sample` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/pdu.js:233](../server/src/routes/api/pdu.js#L233) |
| GET | `/tools/pdu/db-stats` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/pdu.js:161](../server/src/routes/api/pdu.js#L161) |
| POST | `/tools/pdu/devices` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/pdu.js:322](../server/src/routes/api/pdu.js#L322) |
| DELETE | `/tools/pdu/devices/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/pdu.js:329](../server/src/routes/api/pdu.js#L329) |
| POST | `/tools/pdu/devices/:id/collect` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/pdu.js:340](../server/src/routes/api/pdu.js#L340) |
| POST | `/tools/pdu/intervals` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/pdu.js:310](../server/src/routes/api/pdu.js#L310) |
| GET | `/tools/pdu/series/env` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/pdu.js:193](../server/src/routes/api/pdu.js#L193) |
| GET | `/tools/pdu/series/power` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/pdu.js:181](../server/src/routes/api/pdu.js#L181) |
| POST | `/tools/pdu/test` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/pdu.js:279](../server/src/routes/api/pdu.js#L279) |
| POST | `/tools/pdu/thresholds` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/pdu.js:148](../server/src/routes/api/pdu.js#L148) |
| GET | `/tools/periodic-report/catalog` | 권한 `tools` | [server/src/routes/api/periodicReport.js:82](../server/src/routes/api/periodicReport.js#L82) |
| POST | `/tools/periodic-report/preview/:pid/keep` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/periodicReport.js:212](../server/src/routes/api/periodicReport.js#L212) |
| POST | `/tools/periodic-report/run` | 역할 `admin` · `fullRwOnly` · `textFields` | [server/src/routes/api/periodicReport.js:202](../server/src/routes/api/periodicReport.js#L202) |
| GET | `/tools/periodic-report/runs` | 권한 `tools` | [server/src/routes/api/periodicReport.js:87](../server/src/routes/api/periodicReport.js#L87) |
| GET | `/tools/periodic-report/runs/:id` | 권한 `tools` | [server/src/routes/api/periodicReport.js:108](../server/src/routes/api/periodicReport.js#L108) |
| POST | `/tools/periodic-report/runs/:id/deliver` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/periodicReport.js:220](../server/src/routes/api/periodicReport.js#L220) |
| GET | `/tools/periodic-report/runs/:id/export.xlsx` | 권한 `tools`, `data.csv` | [server/src/routes/api/periodicReport.js:138](../server/src/routes/api/periodicReport.js#L138) |
| GET | `/tools/periodic-report/runs/:id/report.html` | 권한 `tools` | [server/src/routes/api/periodicReport.js:122](../server/src/routes/api/periodicReport.js#L122) |
| GET | `/tools/periodic-report/settings` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/periodicReport.js:186](../server/src/routes/api/periodicReport.js#L186) |
| PUT | `/tools/periodic-report/settings` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/periodicReport.js:192](../server/src/routes/api/periodicReport.js#L192) |
| GET | `/tools/periodic-report/status` | 권한 `tools` | [server/src/routes/api/periodicReport.js:73](../server/src/routes/api/periodicReport.js#L73) |
| GET | `/tools/portal-check/arch` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:373](../server/src/routes/api/portalCheck.js#L373) |
| POST | `/tools/portal-check/arch/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:374](../server/src/routes/api/portalCheck.js#L374) |
| GET | `/tools/portal-check/common` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:396](../server/src/routes/api/portalCheck.js#L396) |
| GET | `/tools/portal-check/field` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:452](../server/src/routes/api/portalCheck.js#L452) |
| GET | `/tools/portal-check/inventory` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:414](../server/src/routes/api/portalCheck.js#L414) |
| GET | `/tools/portal-check/tokens` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/portalCheck.js:228](../server/src/routes/api/portalCheck.js#L228) |
| POST | `/tools/portal-check/tokens/edge-pull` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/portalCheck.js:297](../server/src/routes/api/portalCheck.js#L297) |
| POST | `/tools/portal-check/tokens/probe` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/portalCheck.js:261](../server/src/routes/api/portalCheck.js#L261) |
| GET | `/tools/power-total` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/overviewCards.js:248](../server/src/routes/api/overviewCards.js#L248) |
| GET | `/tools/ps-inspect` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:57](../server/src/routes/api/psInspect.js#L57) |
| GET | `/tools/ps-inspect/catalog` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:50](../server/src/routes/api/psInspect.js#L50) |
| GET | `/tools/ps-inspect/devices/:id` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:67](../server/src/routes/api/psInspect.js#L67) |
| GET | `/tools/ps-inspect/report` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:88](../server/src/routes/api/psInspect.js#L88) |
| GET | `/tools/ps-inspect/report.csv` | 권한 `tools`, `data.csv` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:100](../server/src/routes/api/psInspect.js#L100) |
| POST | `/tools/ps-inspect/report/send-now` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/psInspect.js:127](../server/src/routes/api/psInspect.js#L127) |
| POST | `/tools/ps-inspect/run` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/psInspect.js:109](../server/src/routes/api/psInspect.js#L109) |
| PUT | `/tools/ps-inspect/settings` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/psInspect.js:118](../server/src/routes/api/psInspect.js#L118) |
| GET | `/tools/ps-inspect/top-nodes` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/psInspect.js:78](../server/src/routes/api/psInspect.js#L78) |
| GET | `/tools/rack` | 권한 `tools` | [server/src/routes/api/rack.js:944](../server/src/routes/api/rack.js#L944) |
| GET | `/tools/rack/mask-census` | 권한 `tools` | [server/src/routes/api/rack.js:970](../server/src/routes/api/rack.js#L970) |
| GET | `/tools/rack/mask-seen` | 권한 `tools` | [server/src/routes/api/rack.js:992](../server/src/routes/api/rack.js#L992) |
| POST | `/tools/rack/op` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/rack.js:1116](../server/src/routes/api/rack.js#L1116) |
| GET | `/tools/rack/room/:id` | 권한 `tools` | [server/src/routes/api/rack.js:1075](../server/src/routes/api/rack.js#L1075) |
| GET | `/tools/rack/room/:id/xlsx` | 권한 `tools`, `data.csv` | [server/src/routes/api/rack.js:1084](../server/src/routes/api/rack.js#L1084) |
| GET | `/tools/rack/versions` | 권한 `tools` | [server/src/routes/api/rack.js:1026](../server/src/routes/api/rack.js#L1026) |
| GET | `/tools/rack/versions/:vid` | 권한 `tools` | [server/src/routes/api/rack.js:1041](../server/src/routes/api/rack.js#L1041) |
| GET | `/tools/relaycheck` | 권한 `tools` | [server/src/routes/api/relaycheck.js:20](../server/src/routes/api/relaycheck.js#L20) |
| POST | `/tools/relaycheck/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaycheck.js:47](../server/src/routes/api/relaycheck.js#L47) |
| PUT | `/tools/relaycheck/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaycheck.js:40](../server/src/routes/api/relaycheck.js#L40) |
| GET | `/tools/relaytopo` | 권한 `tools` | [server/src/routes/api/relaytopo.js:50](../server/src/routes/api/relaytopo.js#L50) |
| PUT | `/tools/relaytopo` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:81](../server/src/routes/api/relaytopo.js#L81) |
| POST | `/tools/relaytopo/apply/:dc` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:140](../server/src/routes/api/relaytopo.js#L140) |
| GET | `/tools/relaytopo/export` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:111](../server/src/routes/api/relaytopo.js#L111) |
| POST | `/tools/relaytopo/fetch` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:131](../server/src/routes/api/relaytopo.js#L131) |
| POST | `/tools/relaytopo/fetch/:dc` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:135](../server/src/routes/api/relaytopo.js#L135) |
| POST | `/tools/relaytopo/import` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:91](../server/src/routes/api/relaytopo.js#L91) |
| GET | `/tools/relaytopo/render/:dc` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/relaytopo.js:124](../server/src/routes/api/relaytopo.js#L124) |
| POST | `/tools/relaytopo/test-ssh` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/relaytopo.js:149](../server/src/routes/api/relaytopo.js#L149) |
| GET | `/tools/report/alerts` | 권한 `tools` | [server/src/routes/api/reports.js:228](../server/src/routes/api/reports.js#L228) |
| GET | `/tools/report/capacity` | 권한 `tools` | [server/src/routes/api/reports.js:205](../server/src/routes/api/reports.js#L205) |
| GET | `/tools/report/certs` | 권한 `tools` | [server/src/routes/api/reports.js:178](../server/src/routes/api/reports.js#L178) |
| GET | `/tools/report/changes` | 권한 `tools` | [server/src/routes/api/reports.js:252](../server/src/routes/api/reports.js#L252) |
| GET | `/tools/report/compliance` | 권한 `tools` | [server/src/routes/api/reports.js:245](../server/src/routes/api/reports.js#L245) |
| GET | `/tools/report/health` | 권한 `tools` | [server/src/routes/api/reports.js:138](../server/src/routes/api/reports.js#L138) |
| GET | `/tools/report/rightsizing` | 권한 `tools` | [server/src/routes/api/reports.js:183](../server/src/routes/api/reports.js#L183) |
| GET | `/tools/report/snapshot-age` | 권한 `tools` | [server/src/routes/api/reports.js:148](../server/src/routes/api/reports.js#L148) |
| GET | `/tools/report/unprotected` | 권한 `tools` | [server/src/routes/api/reports.js:289](../server/src/routes/api/reports.js#L289) |
| GET | `/tools/report/zombies` | 권한 `tools` | [server/src/routes/api/reports.js:172](../server/src/routes/api/reports.js#L172) |
| GET | `/tools/rightsize` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1372](../server/src/routes/api/toolsCapacity.js#L1372) |
| GET | `/tools/rma` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:60](../server/src/routes/api/rma.js#L60) |
| PUT | `/tools/rma/agents/:agent/access` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:126](../server/src/routes/api/rma.js#L126) |
| PUT | `/tools/rma/agents/:agent/mode` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:208](../server/src/routes/api/rma.js#L208) |
| PUT | `/tools/rma/agents/:agent/password` | 역할 `admin` · `fullScopeOnly` · `ownerOtpThen` | [server/src/routes/api/rma.js:197](../server/src/routes/api/rma.js#L197) |
| PUT | `/tools/rma/agents/:agent/remote` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:136](../server/src/routes/api/rma.js#L136) |
| GET | `/tools/rma/agents/:agent/schedule` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:80](../server/src/routes/api/rma.js#L80) |
| PUT | `/tools/rma/agents/:agent/schedule` | 역할 `admin` · `fullScopeOnly` · `textFields` · `shellScheduleGate` | [server/src/routes/api/rma.js:83](../server/src/routes/api/rma.js#L83) |
| DELETE | `/tools/rma/agents/:agent/schedule/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:96](../server/src/routes/api/rma.js#L96) |
| POST | `/tools/rma/deploy` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` · `textFields` · `ownerOtpThen` | [server/src/routes/api/rma.js:248](../server/src/routes/api/rma.js#L248) |
| POST | `/tools/rma/deploy/list` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/rma.js:240](../server/src/routes/api/rma.js#L240) |
| POST | `/tools/rma/deploy/remove` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` · `textFields` · `ownerOtpThen` | [server/src/routes/api/rma.js:267](../server/src/routes/api/rma.js#L267) |
| GET | `/tools/rma/history` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:191](../server/src/routes/api/rma.js#L191) |
| GET | `/tools/rma/jobs/:reqId` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:187](../server/src/routes/api/rma.js#L187) |
| POST | `/tools/rma/run` | 역할 `admin` · `fullScopeOnly` · `textFields` · `dangerRunGate` | [server/src/routes/api/rma.js:148](../server/src/routes/api/rma.js#L148) |
| PUT | `/tools/rma/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:218](../server/src/routes/api/rma.js#L218) |
| GET | `/tools/rma/tests/history` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:121](../server/src/routes/api/rma.js#L121) |
| GET | `/tools/rma/tests/results` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/rma.js:110](../server/src/routes/api/rma.js#L110) |
| POST | `/tools/rma/tests/validate` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/rma.js:105](../server/src/routes/api/rma.js#L105) |
| GET | `/tools/san-flow` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` | [server/src/routes/api/sanFlow.js:220](../server/src/routes/api/sanFlow.js#L220) |
| POST | `/tools/san-flow/activate` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` · `togglePrecheck` · `reauth` | [server/src/routes/api/sanFlow.js:382](../server/src/routes/api/sanFlow.js#L382) |
| GET | `/tools/san-flow/candidates` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` | [server/src/routes/api/sanFlow.js:285](../server/src/routes/api/sanFlow.js#L285) |
| POST | `/tools/san-flow/check` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` | [server/src/routes/api/sanFlow.js:304](../server/src/routes/api/sanFlow.js#L304) |
| POST | `/tools/san-flow/create` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `reauth` | [server/src/routes/api/sanFlow.js:326](../server/src/routes/api/sanFlow.js#L326) |
| POST | `/tools/san-flow/deactivate` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` · `togglePrecheck` · `reauth` | [server/src/routes/api/sanFlow.js:381](../server/src/routes/api/sanFlow.js#L381) |
| POST | `/tools/san-flow/delete` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` · `reauth` | [server/src/routes/api/sanFlow.js:339](../server/src/routes/api/sanFlow.js#L339) |
| POST | `/tools/san-flow/forget` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` · `reauth` | [server/src/routes/api/sanFlow.js:385](../server/src/routes/api/sanFlow.js#L385) |
| GET | `/tools/san-flow/hosts` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` | [server/src/routes/api/sanFlow.js:266](../server/src/routes/api/sanFlow.js#L266) |
| GET | `/tools/san-flow/job/:id` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` | [server/src/routes/api/sanFlow.js:405](../server/src/routes/api/sanFlow.js#L405) |
| POST | `/tools/san-flow/preview` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` | [server/src/routes/api/sanFlow.js:314](../server/src/routes/api/sanFlow.js#L314) |
| POST | `/tools/san-flow/show` | 역할 `admin` · 권한 `tools` · `fullReadWriteScopeOnlyWith` · `textFields` | [server/src/routes/api/sanFlow.js:394](../server/src/routes/api/sanFlow.js#L394) |
| GET | `/tools/san-storage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:120](../server/src/routes/api/sanStorage.js#L120) |
| GET | `/tools/san-storage/array` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:138](../server/src/routes/api/sanStorage.js#L138) |
| GET | `/tools/san-storage/check` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:213](../server/src/routes/api/sanStorage.js#L213) |
| GET | `/tools/san-storage/check-settings` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:237](../server/src/routes/api/sanStorage.js#L237) |
| PUT | `/tools/san-storage/check-settings` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:241](../server/src/routes/api/sanStorage.js#L241) |
| GET | `/tools/san-storage/check/history` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:225](../server/src/routes/api/sanStorage.js#L225) |
| GET | `/tools/san-storage/mapping` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:292](../server/src/routes/api/sanStorage.js#L292) |
| PUT | `/tools/san-storage/mapping` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:329](../server/src/routes/api/sanStorage.js#L329) |
| GET | `/tools/san-storage/notify` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:250](../server/src/routes/api/sanStorage.js#L250) |
| PUT | `/tools/san-storage/notify-settings` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:254](../server/src/routes/api/sanStorage.js#L254) |
| POST | `/tools/san-storage/notify/run-now` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:261](../server/src/routes/api/sanStorage.js#L261) |
| GET | `/tools/san-storage/port-names.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:337](../server/src/routes/api/sanStorage.js#L337) |
| GET | `/tools/san-storage/report` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:268](../server/src/routes/api/sanStorage.js#L268) |
| PUT | `/tools/san-storage/report-settings` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:272](../server/src/routes/api/sanStorage.js#L272) |
| GET | `/tools/san-storage/report/preview` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanStorage.js:279](../server/src/routes/api/sanStorage.js#L279) |
| POST | `/tools/san-storage/report/send-now` | 역할 `admin` · `fullRwOnly` | [server/src/routes/api/sanStorage.js:286](../server/src/routes/api/sanStorage.js#L286) |
| GET | `/tools/sanswitch` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:200](../server/src/routes/api/sanSwitch.js#L200) |
| GET | `/tools/sanswitch/activity` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1073](../server/src/routes/api/sanSwitch.js#L1073) |
| GET | `/tools/sanswitch/attribution` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/hostSan.js:501](../server/src/routes/api/hostSan.js#L501) |
| POST | `/tools/sanswitch/collect-all` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:1097](../server/src/routes/api/sanSwitch.js#L1097) |
| POST | `/tools/sanswitch/devices` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:353](../server/src/routes/api/sanSwitch.js#L353) |
| DELETE | `/tools/sanswitch/devices/:id` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:363](../server/src/routes/api/sanSwitch.js#L363) |
| POST | `/tools/sanswitch/devices/:id/collect` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:418](../server/src/routes/api/sanSwitch.js#L418) |
| DELETE | `/tools/sanswitch/devices/:id/err-baseline` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:697](../server/src/routes/api/sanSwitch.js#L697) |
| POST | `/tools/sanswitch/devices/:id/err-baseline` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:685](../server/src/routes/api/sanSwitch.js#L685) |
| GET | `/tools/sanswitch/devices/:id/healthcheck` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:577](../server/src/routes/api/sanSwitch.js#L577) |
| GET | `/tools/sanswitch/devices/:id/healthcheck/history` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:618](../server/src/routes/api/sanSwitch.js#L618) |
| GET | `/tools/sanswitch/devices/:id/perf` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:769](../server/src/routes/api/sanSwitch.js#L769) |
| GET | `/tools/sanswitch/devices/:id/perf/storage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:781](../server/src/routes/api/sanSwitch.js#L781) |
| GET | `/tools/sanswitch/devices/:id/port-usage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:858](../server/src/routes/api/sanSwitch.js#L858) |
| GET | `/tools/sanswitch/devices/:id/port-usage.csv` | 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:867](../server/src/routes/api/sanSwitch.js#L867) |
| GET | `/tools/sanswitch/devices/:id/ports` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:261](../server/src/routes/api/sanSwitch.js#L261) |
| GET | `/tools/sanswitch/devices/:id/zoning` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:299](../server/src/routes/api/sanSwitch.js#L299) |
| GET | `/tools/sanswitch/devices/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1180](../server/src/routes/api/sanSwitch.js#L1180) |
| GET | `/tools/sanswitch/devices/export.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1188](../server/src/routes/api/sanSwitch.js#L1188) |
| POST | `/tools/sanswitch/devices/import` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` · `fullRwOnly` · `textFields` | [server/src/routes/api/sanSwitch.js:1277](../server/src/routes/api/sanSwitch.js#L1277) |
| POST | `/tools/sanswitch/devices/import/test` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` · `fullRwOnly` · `textFields` | [server/src/routes/api/sanSwitch.js:1216](../server/src/routes/api/sanSwitch.js#L1216) |
| GET | `/tools/sanswitch/devices/import/test/:id` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1265](../server/src/routes/api/sanSwitch.js#L1265) |
| GET | `/tools/sanswitch/devices/sample.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1196](../server/src/routes/api/sanSwitch.js#L1196) |
| GET | `/tools/sanswitch/devices/sample.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1202](../server/src/routes/api/sanSwitch.js#L1202) |
| GET | `/tools/sanswitch/healthcheck-all` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:635](../server/src/routes/api/sanSwitch.js#L635) |
| GET | `/tools/sanswitch/perf/activity` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:708](../server/src/routes/api/sanSwitch.js#L708) |
| POST | `/tools/sanswitch/perf/collect` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:493](../server/src/routes/api/sanSwitch.js#L493) |
| POST | `/tools/sanswitch/perf/prune` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:475](../server/src/routes/api/sanSwitch.js#L475) |
| GET | `/tools/sanswitch/perf/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:447](../server/src/routes/api/sanSwitch.js#L447) |
| PUT | `/tools/sanswitch/perf/settings` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:459](../server/src/routes/api/sanSwitch.js#L459) |
| GET | `/tools/sanswitch/perf/storage-summary` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:904](../server/src/routes/api/sanSwitch.js#L904) |
| GET | `/tools/sanswitch/perf/traffic-total` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:1016](../server/src/routes/api/sanSwitch.js#L1016) |
| POST | `/tools/sanswitch/poll` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` | [server/src/routes/api/sanSwitch.js:1121](../server/src/routes/api/sanSwitch.js#L1121) |
| POST | `/tools/sanswitch/test` | 역할 `admin` · `fullScopeOnly` · `fullRwOnly` · `textFields` | [server/src/routes/api/sanSwitch.js:381](../server/src/routes/api/sanSwitch.js#L381) |
| GET | `/tools/sanswitch/test/:runId` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/sanSwitch.js:404](../server/src/routes/api/sanSwitch.js#L404) |
| GET | `/tools/secret-scan` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/toolsInfo.js:45](../server/src/routes/api/toolsInfo.js#L45) |
| GET | `/tools/serial-lookup` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/serialLookup.js:73](../server/src/routes/api/serialLookup.js#L73) |
| GET | `/tools/serial-lookup/export.csv` | 권한 `data.csv`, `tools` · `fullScopeOnly` | [server/src/routes/api/serialLookup.js:102](../server/src/routes/api/serialLookup.js#L102) |
| GET | `/tools/server-cmd` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverCmd.js:35](../server/src/routes/api/serverCmd.js#L35) |
| GET | `/tools/server-cmd/output` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverCmd.js:45](../server/src/routes/api/serverCmd.js#L45) |
| GET | `/tools/server-cmd/preview` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverCmd.js:38](../server/src/routes/api/serverCmd.js#L38) |
| POST | `/tools/server-cmd/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverCmd.js:46](../server/src/routes/api/serverCmd.js#L46) |
| GET | `/tools/server-info` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverInfo.js:22](../server/src/routes/api/serverInfo.js#L22) |
| POST | `/tools/server-info/read` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/serverInfo.js:26](../server/src/routes/api/serverInfo.js#L26) |
| GET | `/tools/service-check` | 권한 `tools` | [server/src/routes/api/checksLogs.js:225](../server/src/routes/api/checksLogs.js#L225) |
| POST | `/tools/service-check/settings-files/confirm` | 역할 `admin` · `settingsFleetOnly` | [server/src/routes/api/checksLogs.js:241](../server/src/routes/api/checksLogs.js#L241) |
| GET | `/tools/snapshots` | 권한 `tools` | [server/src/routes/api/vcTools.js:194](../server/src/routes/api/vcTools.js#L194) |
| GET | `/tools/snapshots/creators` | 권한 `tools` | [server/src/routes/api/vcTools.js:235](../server/src/routes/api/vcTools.js#L235) |
| GET | `/tools/snapshots/history` | 권한 `tools` | [server/src/routes/api/vcTools.js:217](../server/src/routes/api/vcTools.js#L217) |
| GET | `/tools/snapshots/history/vm` | 권한 `tools` | [server/src/routes/api/vcTools.js:340](../server/src/routes/api/vcTools.js#L340) |
| GET | `/tools/snapshots/holds` | 권한 `tools` | [server/src/routes/api/vcTools.js:256](../server/src/routes/api/vcTools.js#L256) |
| PUT | `/tools/snapshots/holds` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/vcTools.js:270](../server/src/routes/api/vcTools.js#L270) |
| POST | `/tools/snapshots/holds/release` | 역할 `admin` · 권한 `tools` | [server/src/routes/api/vcTools.js:305](../server/src/routes/api/vcTools.js#L305) |
| GET | `/tools/solutions` | 권한 `tools` | [server/src/routes/api/vcTools.js:106](../server/src/routes/api/vcTools.js#L106) |
| GET | `/tools/storage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:166](../server/src/routes/api/storageMon.js#L166) |
| GET | `/tools/storage-growth` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:1058](../server/src/routes/api/storageMon.js#L1058) |
| GET | `/tools/storage-growth/:id/daily` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:1133](../server/src/routes/api/storageMon.js#L1133) |
| GET | `/tools/storage-growth/settings` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:1145](../server/src/routes/api/storageMon.js#L1145) |
| POST | `/tools/storage-growth/settings` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/storageMon.js:1153](../server/src/routes/api/storageMon.js#L1153) |
| GET | `/tools/storage-paths` | 권한 `tools` | [server/src/routes/api/storagePaths.js:36](../server/src/routes/api/storagePaths.js#L36) |
| GET | `/tools/storage-paths.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/storagePaths.js:55](../server/src/routes/api/storagePaths.js#L55) |
| GET | `/tools/storage-usage` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageUsage.js:35](../server/src/routes/api/storageUsage.js#L35) |
| GET | `/tools/storage-usage/mail` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageUsage.js:78](../server/src/routes/api/storageUsage.js#L78) |
| PUT | `/tools/storage-usage/mail` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/storageUsage.js:87](../server/src/routes/api/storageUsage.js#L87) |
| POST | `/tools/storage-usage/mail/preview` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageUsage.js:104](../server/src/routes/api/storageUsage.js#L104) |
| POST | `/tools/storage-usage/mail/send-now` | 역할 `admin` · `fullScopeOnly` · `requireSettingsOwner` | [server/src/routes/api/storageUsage.js:96](../server/src/routes/api/storageUsage.js#L96) |
| GET | `/tools/storage-usage/xlsx` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageUsage.js:53](../server/src/routes/api/storageUsage.js#L53) |
| GET | `/tools/storage/activity` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:338](../server/src/routes/api/storageMon.js#L338) |
| POST | `/tools/storage/collect-all` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:351](../server/src/routes/api/storageMon.js#L351) |
| GET | `/tools/storage/collect-mail` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:493](../server/src/routes/api/storageMon.js#L493) |
| PUT | `/tools/storage/collect-mail` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:496](../server/src/routes/api/storageMon.js#L496) |
| POST | `/tools/storage/devices` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:286](../server/src/routes/api/storageMon.js#L286) |
| DELETE | `/tools/storage/devices/:id` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:323](../server/src/routes/api/storageMon.js#L323) |
| GET | `/tools/storage/devices/:id/areas` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:756](../server/src/routes/api/storageMon.js#L756) |
| GET | `/tools/storage/devices/:id/areas/json` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:762](../server/src/routes/api/storageMon.js#L762) |
| GET | `/tools/storage/devices/:id/client-dist` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:1004](../server/src/routes/api/storageMon.js#L1004) |
| POST | `/tools/storage/devices/:id/collect` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:391](../server/src/routes/api/storageMon.js#L391) |
| GET | `/tools/storage/devices/:id/history` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:799](../server/src/routes/api/storageMon.js#L799) |
| GET | `/tools/storage/devices/:id/ifaces` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:929](../server/src/routes/api/storageMon.js#L929) |
| GET | `/tools/storage/devices/:id/node-clients` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:967](../server/src/routes/api/storageMon.js#L967) |
| GET | `/tools/storage/devices/:id/node-load` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:831](../server/src/routes/api/storageMon.js#L831) |
| GET | `/tools/storage/devices/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:547](../server/src/routes/api/storageMon.js#L547) |
| GET | `/tools/storage/devices/export.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:571](../server/src/routes/api/storageMon.js#L571) |
| POST | `/tools/storage/devices/import` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` · `textFields` | [server/src/routes/api/storageMon.js:594](../server/src/routes/api/storageMon.js#L594) |
| POST | `/tools/storage/devices/import/test` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` · `textFields` | [server/src/routes/api/storageMon.js:682](../server/src/routes/api/storageMon.js#L682) |
| GET | `/tools/storage/devices/import/test/:id` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:742](../server/src/routes/api/storageMon.js#L742) |
| GET | `/tools/storage/devices/sample.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:562](../server/src/routes/api/storageMon.js#L562) |
| GET | `/tools/storage/devices/sample.txt` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:579](../server/src/routes/api/storageMon.js#L579) |
| GET | `/tools/storage/history` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:1167](../server/src/routes/api/storageMon.js#L1167) |
| GET | `/tools/storage/ifaces` | 권한 `tools` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:910](../server/src/routes/api/storageMon.js#L910) |
| GET | `/tools/storage/intervals` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:424](../server/src/routes/api/storageMon.js#L424) |
| PUT | `/tools/storage/intervals` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/storageMon.js:446](../server/src/routes/api/storageMon.js#L446) |
| POST | `/tools/storage/test` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/storageMon.js:227](../server/src/routes/api/storageMon.js#L227) |
| GET | `/tools/svc-inventory` | 권한 `tools` | [server/src/routes/api/svcInventory.js:871](../server/src/routes/api/svcInventory.js#L871) |
| GET | `/tools/svc-inventory.csv` | 권한 `tools`, `data.csv` | [server/src/routes/api/svcInventory.js:1069](../server/src/routes/api/svcInventory.js#L1069) |
| GET | `/tools/svc-inventory/candidates` | 권한 `tools` | [server/src/routes/api/svcInventory.js:1048](../server/src/routes/api/svcInventory.js#L1048) |
| GET | `/tools/svc-inventory/members` | 권한 `tools` | [server/src/routes/api/svcInventory.js:938](../server/src/routes/api/svcInventory.js#L938) |
| POST | `/tools/svc-inventory/op` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/svcInventory.js:1117](../server/src/routes/api/svcInventory.js#L1117) |
| GET | `/tools/svc-inventory/queues` | 권한 `tools` | [server/src/routes/api/svcInventory.js:990](../server/src/routes/api/svcInventory.js#L990) |
| GET | `/tools/svc-inventory/tree` | 권한 `tools` | [server/src/routes/api/svcTree.js:309](../server/src/routes/api/svcTree.js#L309) |
| GET | `/tools/svc-inventory/tree.csv` | 권한 `tools`, `data.csv` | [server/src/routes/api/svcTree.js:386](../server/src/routes/api/svcTree.js#L386) |
| GET | `/tools/svc-inventory/tree/devices` | 권한 `tools` | [server/src/routes/api/svcTree.js:325](../server/src/routes/api/svcTree.js#L325) |
| GET | `/tools/svc-inventory/tree/find` | 권한 `tools` | [server/src/routes/api/svcTree.js:372](../server/src/routes/api/svcTree.js#L372) |
| GET | `/tools/svc-inventory/tree/links` | 권한 `tools` | [server/src/routes/api/svcTree.js:345](../server/src/routes/api/svcTree.js#L345) |
| GET | `/tools/svc-inventory/tree/links/counts` | 권한 `tools` | [server/src/routes/api/svcTree.js:353](../server/src/routes/api/svcTree.js#L353) |
| POST | `/tools/svc-inventory/tree/op` | 역할 `admin/operator` · 권한 `tools` · `textFields` | [server/src/routes/api/svcTree.js:485](../server/src/routes/api/svcTree.js#L485) |
| GET | `/tools/svc-inventory/tree/own` | 권한 `tools` | [server/src/routes/api/svcTree.js:431](../server/src/routes/api/svcTree.js#L431) |
| GET | `/tools/svc-inventory/tree/search` | 권한 `tools` | [server/src/routes/api/svcTree.js:444](../server/src/routes/api/svcTree.js#L444) |
| GET | `/tools/svc-inventory/tree/settings` | 권한 `tools` | [server/src/routes/api/svcTree.js:415](../server/src/routes/api/svcTree.js#L415) |
| GET | `/tools/svc-status` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:59](../server/src/routes/api/svcStatus.js#L59) |
| POST | `/tools/svc-status/exclude` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:134](../server/src/routes/api/svcStatus.js#L134) |
| POST | `/tools/svc-status/run` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:148](../server/src/routes/api/svcStatus.js#L148) |
| GET | `/tools/svc-status/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:110](../server/src/routes/api/svcStatus.js#L110) |
| PUT | `/tools/svc-status/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:115](../server/src/routes/api/svcStatus.js#L115) |
| GET | `/tools/svc-status/target` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/svcStatus.js:73](../server/src/routes/api/svcStatus.js#L73) |
| GET | `/tools/thin-vms` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1423](../server/src/routes/api/toolsCapacity.js#L1423) |
| GET | `/tools/threats` | 권한 `tools` | [server/src/routes/api/toolsAnalytics.js:105](../server/src/routes/api/toolsAnalytics.js#L105) |
| GET | `/tools/vclogs` | 권한 `tools` | [server/src/routes/api/checksLogs.js:395](../server/src/routes/api/checksLogs.js#L395) |
| GET | `/tools/vclogs/export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/checksLogs.js:426](../server/src/routes/api/checksLogs.js#L426) |
| GET | `/tools/vclogs/federate` | 권한 `tools` | [server/src/routes/api/checksLogs.js:381](../server/src/routes/api/checksLogs.js#L381) |
| POST | `/tools/vclogs/federate` | 권한 `tools` · `textFields` | [server/src/routes/api/checksLogs.js:362](../server/src/routes/api/checksLogs.js#L362) |
| GET | `/tools/vclogs/sources` | 권한 `tools` | [server/src/routes/api/checksLogs.js:333](../server/src/routes/api/checksLogs.js#L333) |
| GET | `/tools/vm-availability` | 권한 `tools` | [server/src/routes/api/vmAvailability.js:97](../server/src/routes/api/vmAvailability.js#L97) |
| GET | `/tools/vm-availability.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmAvailability.js:101](../server/src/routes/api/vmAvailability.js#L101) |
| GET | `/tools/vm-changes` | 권한 `tools` | [server/src/routes/api/vmChanges.js:66](../server/src/routes/api/vmChanges.js#L66) |
| GET | `/tools/vm-changes.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmChanges.js:107](../server/src/routes/api/vmChanges.js#L107) |
| GET | `/tools/vm-changes/of` | 권한 `tools` | [server/src/routes/api/vmChanges.js:84](../server/src/routes/api/vmChanges.js#L84) |
| GET | `/tools/vm-clone` | 역할 `admin` | [server/src/routes/api/vmClone.js:109](../server/src/routes/api/vmClone.js#L109) |
| GET | `/tools/vm-clone/badges` | 권한 `tools` | [server/src/routes/api/vmClone.js:379](../server/src/routes/api/vmClone.js#L379) |
| PUT | `/tools/vm-clone/corps/mounts` | 역할 `admin` · `textFields` | [server/src/routes/api/vmClone.js:329](../server/src/routes/api/vmClone.js#L329) |
| POST | `/tools/vm-clone/jobs` | 역할 `admin` · `textFields` | [server/src/routes/api/vmClone.js:172](../server/src/routes/api/vmClone.js#L172) |
| DELETE | `/tools/vm-clone/jobs/:id` | 역할 `admin` | [server/src/routes/api/vmClone.js:244](../server/src/routes/api/vmClone.js#L244) |
| POST | `/tools/vm-clone/jobs/:id/restore` | 역할 `admin` | [server/src/routes/api/vmClone.js:280](../server/src/routes/api/vmClone.js#L280) |
| POST | `/tools/vm-clone/jobs/:id/run` | 역할 `admin` | [server/src/routes/api/vmClone.js:258](../server/src/routes/api/vmClone.js#L258) |
| POST | `/tools/vm-clone/jobs/:id/verify` | 역할 `admin` | [server/src/routes/api/vmClone.js:266](../server/src/routes/api/vmClone.js#L266) |
| POST | `/tools/vm-clone/nfs-datastores` | 역할 `admin` · `textFields` | [server/src/routes/api/vmClone.js:296](../server/src/routes/api/vmClone.js#L296) |
| DELETE | `/tools/vm-clone/nfs-datastores/:id` | 역할 `admin` | [server/src/routes/api/vmClone.js:365](../server/src/routes/api/vmClone.js#L365) |
| POST | `/tools/vm-clone/nfs-datastores/:id/attach` | 역할 `admin` | [server/src/routes/api/vmClone.js:313](../server/src/routes/api/vmClone.js#L313) |
| POST | `/tools/vm-clone/nfs-datastores/:id/detach` | 역할 `admin` | [server/src/routes/api/vmClone.js:349](../server/src/routes/api/vmClone.js#L349) |
| GET | `/tools/vm-dns` | 권한 `tools` | [server/src/routes/api/vmDns.js:131](../server/src/routes/api/vmDns.js#L131) |
| GET | `/tools/vm-dns.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmDns.js:226](../server/src/routes/api/vmDns.js#L226) |
| GET | `/tools/vm-dns/changes` | 권한 `tools` | [server/src/routes/api/vmDns.js:171](../server/src/routes/api/vmDns.js#L171) |
| GET | `/tools/vm-dns/policy` | 권한 `tools` | [server/src/routes/api/vmDns.js:184](../server/src/routes/api/vmDns.js#L184) |
| PUT | `/tools/vm-dns/policy` | 역할 `admin` · 권한 `tools` · `fleetOnly` | [server/src/routes/api/vmDns.js:197](../server/src/routes/api/vmDns.js#L197) |
| POST | `/tools/vm-dns/probe` | 역할 `admin` · 권한 `tools` · `fleetOnly` | [server/src/routes/api/vmDns.js:214](../server/src/routes/api/vmDns.js#L214) |
| GET | `/tools/vm-dns/server` | 권한 `tools` | [server/src/routes/api/vmDns.js:151](../server/src/routes/api/vmDns.js#L151) |
| GET | `/tools/vm-dns/vm` | 권한 `tools` | [server/src/routes/api/vmDns.js:161](../server/src/routes/api/vmDns.js#L161) |
| GET | `/tools/vm-export` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:164](../server/src/routes/api/vmExport.js#L164) |
| GET | `/tools/vm-export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:158](../server/src/routes/api/vmExport.js#L158) |
| POST | `/tools/vm-export.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:143](../server/src/routes/api/vmExport.js#L143) |
| POST | `/tools/vm-export.xlsx` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:150](../server/src/routes/api/vmExport.js#L150) |
| GET | `/tools/vm-export/catalog` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:119](../server/src/routes/api/vmExport.js#L119) |
| DELETE | `/tools/vm-export/prefs` | 역할 `admin/operator` · 권한 `data.csv`, `tools` · `prefsWrite` | [server/src/routes/api/vmExport.js:191](../server/src/routes/api/vmExport.js#L191) |
| GET | `/tools/vm-export/prefs` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:175](../server/src/routes/api/vmExport.js#L175) |
| PUT | `/tools/vm-export/prefs` | 역할 `admin/operator` · 권한 `data.csv`, `tools` · `prefsWrite` | [server/src/routes/api/vmExport.js:187](../server/src/routes/api/vmExport.js#L187) |
| POST | `/tools/vm-export/preview` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmExport.js:127](../server/src/routes/api/vmExport.js#L127) |
| POST | `/tools/vm-finder` | 권한 `tools` · `textFields` | [server/src/routes/api/toolsCapacity.js:1460](../server/src/routes/api/toolsCapacity.js#L1460) |
| GET | `/tools/vm-hygiene` | 권한 `tools` | [server/src/routes/api/vmHygiene.js:68](../server/src/routes/api/vmHygiene.js#L68) |
| GET | `/tools/vm-hygiene.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmHygiene.js:119](../server/src/routes/api/vmHygiene.js#L119) |
| POST | `/tools/vm-hygiene/notify-now` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/vmHygiene.js:113](../server/src/routes/api/vmHygiene.js#L113) |
| GET | `/tools/vm-hygiene/settings` | 권한 `tools` | [server/src/routes/api/vmHygiene.js:92](../server/src/routes/api/vmHygiene.js#L92) |
| PUT | `/tools/vm-hygiene/settings` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/vmHygiene.js:99](../server/src/routes/api/vmHygiene.js#L99) |
| GET | `/tools/vm-lifecycle` | 권한 `tools` | [server/src/routes/api/vmLifecycle.js:79](../server/src/routes/api/vmLifecycle.js#L79) |
| GET | `/tools/vm-lifecycle.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmLifecycle.js:103](../server/src/routes/api/vmLifecycle.js#L103) |
| GET | `/tools/vm-tags` | 권한 `tools` | [server/src/routes/api/vmTags.js:75](../server/src/routes/api/vmTags.js#L75) |
| GET | `/tools/vm-tags.csv` | 권한 `data.csv`, `tools` | [server/src/routes/api/vmTags.js:112](../server/src/routes/api/vmTags.js#L112) |
| GET | `/tools/vm-tags/of` | 권한 `tools` | [server/src/routes/api/vmTags.js:91](../server/src/routes/api/vmTags.js#L91) |
| GET | `/tools/vm-tags/policy` | 권한 `tools` | [server/src/routes/api/vmTags.js:101](../server/src/routes/api/vmTags.js#L101) |
| PUT | `/tools/vm-tags/policy` | 역할 `admin` · `fleetOnly` | [server/src/routes/api/vmTags.js:105](../server/src/routes/api/vmTags.js#L105) |
| GET | `/tools/vm-track` | 권한 `tools` | [server/src/routes/api/vmtrack.js:22](../server/src/routes/api/vmtrack.js#L22) |
| GET | `/tools/vm-track/changes` | 권한 `tools` | [server/src/routes/api/vmtrack.js:61](../server/src/routes/api/vmtrack.js#L61) |
| GET | `/tools/vm-track/ds-change-log` | 권한 `tools` | [server/src/routes/api/vmtrack.js:141](../server/src/routes/api/vmtrack.js#L141) |
| GET | `/tools/vm-track/ds-changes` | 권한 `tools` | [server/src/routes/api/vmtrack.js:76](../server/src/routes/api/vmtrack.js#L76) |
| GET | `/tools/vm-track/ds-list` | 권한 `tools` | [server/src/routes/api/vmtrack.js:91](../server/src/routes/api/vmtrack.js#L91) |
| GET | `/tools/vm-track/ds-pivot` | 권한 `tools` | [server/src/routes/api/vmtrack.js:159](../server/src/routes/api/vmtrack.js#L159) |
| GET | `/tools/vm-track/ds-series` | 권한 `tools` | [server/src/routes/api/vmtrack.js:104](../server/src/routes/api/vmtrack.js#L104) |
| GET | `/tools/vm-track/ds-series-all` | 권한 `tools` | [server/src/routes/api/vmtrack.js:119](../server/src/routes/api/vmtrack.js#L119) |
| GET | `/tools/vm-track/ds-top` | 권한 `tools` | [server/src/routes/api/vmtrack.js:181](../server/src/routes/api/vmtrack.js#L181) |
| POST | `/tools/vm-track/snapshot` | 역할 `admin` | [server/src/routes/api/vmtrack.js:199](../server/src/routes/api/vmtrack.js#L199) |
| DELETE | `/tools/vmseries/data` | 역할 `admin` | [server/src/routes/api/vmSeries.js:305](../server/src/routes/api/vmSeries.js#L305) |
| GET | `/tools/vmseries/local` | 권한 `tools` | [server/src/routes/api/vmSeries.js:269](../server/src/routes/api/vmSeries.js#L269) |
| POST | `/tools/vmseries/run` | 역할 `admin` | [server/src/routes/api/vmSeries.js:261](../server/src/routes/api/vmSeries.js#L261) |
| GET | `/tools/vmseries/scope-data` | 권한 `tools` | [server/src/routes/api/vmSeries.js:244](../server/src/routes/api/vmSeries.js#L244) |
| GET | `/tools/vmseries/settings` | 권한 `tools` | [server/src/routes/api/vmSeries.js:159](../server/src/routes/api/vmSeries.js#L159) |
| PUT | `/tools/vmseries/settings` | 역할 `admin` | [server/src/routes/api/vmSeries.js:177](../server/src/routes/api/vmSeries.js#L177) |
| GET | `/tools/vmseries/status` | 권한 `tools` | [server/src/routes/api/vmSeries.js:256](../server/src/routes/api/vmSeries.js#L256) |
| GET | `/tools/vmseries/top` | 권한 `tools` | [server/src/routes/api/vmSeries.js:283](../server/src/routes/api/vmSeries.js#L283) |
| GET | `/tools/vmtools` | 권한 `tools` | [server/src/routes/api/vcTools.js:176](../server/src/routes/api/vcTools.js#L176) |
| GET | `/tools/vmware-config` | 권한 `tools` · `csvPermIfDownload` | [server/src/routes/api/checksLogs.js:271](../server/src/routes/api/checksLogs.js#L271) |
| GET | `/tools/waste` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:420](../server/src/routes/api/toolsCapacity.js#L420) |
| GET | `/tools/waste/export` | 권한 `data.csv`, `tools` | [server/src/routes/api/toolsCapacity.js:615](../server/src/routes/api/toolsCapacity.js#L615) |
| GET | `/tools/waste/history` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:833](../server/src/routes/api/toolsCapacity.js#L833) |
| GET | `/tools/waste/off-check` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:802](../server/src/routes/api/toolsCapacity.js#L802) |
| POST | `/tools/waste/off-check/run` | 역할 `admin` | [server/src/routes/api/toolsCapacity.js:817](../server/src/routes/api/toolsCapacity.js#L817) |
| PUT | `/tools/waste/off-check/settings` | 역할 `admin` | [server/src/routes/api/toolsCapacity.js:808](../server/src/routes/api/toolsCapacity.js#L808) |
| GET | `/tools/waste/off-since` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:570](../server/src/routes/api/toolsCapacity.js#L570) |
| GET | `/tools/waste/settings` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1092](../server/src/routes/api/toolsCapacity.js#L1092) |
| PUT | `/tools/waste/settings` | 역할 `admin` | [server/src/routes/api/toolsCapacity.js:1115](../server/src/routes/api/toolsCapacity.js#L1115) |
| DELETE | `/tools/waste/settings/data` | 역할 `admin` | [server/src/routes/api/toolsCapacity.js:1212](../server/src/routes/api/toolsCapacity.js#L1212) |
| POST | `/tools/waste/spark` | 권한 `tools` | [server/src/routes/api/toolsCapacity.js:1261](../server/src/routes/api/toolsCapacity.js#L1261) |
| GET | `/tools/xfer-speed` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:220](../server/src/routes/api/xferSpeed.js#L220) |
| GET | `/tools/xfer-speed/export.csv` | 역할 `admin` · 권한 `data.csv` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:441](../server/src/routes/api/xferSpeed.js#L441) |
| GET | `/tools/xfer-speed/heat` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:246](../server/src/routes/api/xferSpeed.js#L246) |
| GET | `/tools/xfer-speed/history` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:265](../server/src/routes/api/xferSpeed.js#L265) |
| GET | `/tools/xfer-speed/log` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:366](../server/src/routes/api/xferSpeed.js#L366) |
| GET | `/tools/xfer-speed/ping` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:320](../server/src/routes/api/xferSpeed.js#L320) |
| POST | `/tools/xfer-speed/run` | 역할 `admin` · `fullScopeOnly` · `textFields` | [server/src/routes/api/xferSpeed.js:394](../server/src/routes/api/xferSpeed.js#L394) |
| PUT | `/tools/xfer-speed/settings` | 역할 `admin` · `fullScopeOnly` | [server/src/routes/api/xferSpeed.js:419](../server/src/routes/api/xferSpeed.js#L419) |
| GET | `/top` | — | [server/src/routes/api/inventory.js:685](../server/src/routes/api/inventory.js#L685) |
| GET | `/ui-settings` | — | [server/src/routes/api/toolsInfo.js:377](../server/src/routes/api/toolsInfo.js#L377) |
| PUT | `/ui-settings` | 역할 `admin/operator` | [server/src/routes/api/toolsInfo.js:379](../server/src/routes/api/toolsInfo.js#L379) |
| POST | `/usage/track` | — | [server/src/routes/api/usage.js:15](../server/src/routes/api/usage.js#L15) |
| DELETE | `/user-menu` | — | [server/src/routes/api/userMenu.js:90](../server/src/routes/api/userMenu.js#L90) |
| GET | `/user-menu` | — | [server/src/routes/api/userMenu.js:62](../server/src/routes/api/userMenu.js#L62) |
| PUT | `/user-menu` | — | [server/src/routes/api/userMenu.js:82](../server/src/routes/api/userMenu.js#L82) |
| DELETE | `/user-menu/distribute` | 역할 `admin` · `menuFleetOnly` · `requireSuperAdmin` | [server/src/routes/api/userMenu.js:130](../server/src/routes/api/userMenu.js#L130) |
| GET | `/user-menu/distribute` | 역할 `admin` · `menuFleetOnly` · `requireSuperAdmin` | [server/src/routes/api/userMenu.js:107](../server/src/routes/api/userMenu.js#L107) |
| POST | `/user-menu/distribute` | 역할 `admin` · `menuFleetOnly` · `requireSuperAdmin` | [server/src/routes/api/userMenu.js:118](../server/src/routes/api/userMenu.js#L118) |
| POST | `/user-menu/restore-prev` | — | [server/src/routes/api/userMenu.js:98](../server/src/routes/api/userMenu.js#L98) |
| GET | `/vcenter-info/:kind` | — | [server/src/routes/api/vcInfo.js:124](../server/src/routes/api/vcInfo.js#L124) |
| GET | `/vcenters` | — | [server/src/routes/api/vcTools.js:59](../server/src/routes/api/vcTools.js#L59) |
| GET | `/vcenters/:id/usage-history` | — | [server/src/routes/api/toolsCapacity.js:930](../server/src/routes/api/toolsCapacity.js#L930) |
| GET | `/veeam/backup-counts` | — | [server/src/routes/api/veeam.js:408](../server/src/routes/api/veeam.js#L408) |
| GET | `/veeam/badges` | — | [server/src/routes/api/veeam.js:300](../server/src/routes/api/veeam.js#L300) |
| GET | `/veeam/snap-events` | — | [server/src/routes/api/veeam.js:319](../server/src/routes/api/veeam.js#L319) |
| GET | `/veeam/vm-detail` | — | [server/src/routes/api/veeam.js:458](../server/src/routes/api/veeam.js#L458) |
| POST | `/veeam/vm-list.csv` | 권한 `data.csv` | [server/src/routes/api/veeam.js:341](../server/src/routes/api/veeam.js#L341) |
| POST | `/veeam/vm-list.xlsx` | 권한 `data.csv` | [server/src/routes/api/veeam.js:347](../server/src/routes/api/veeam.js#L347) |
| GET | `/veeam/vm-list/catalog` | 권한 `data.csv` | [server/src/routes/api/veeam.js:357](../server/src/routes/api/veeam.js#L357) |
| DELETE | `/veeam/vm-list/prefs` | 역할 `admin/operator` · 권한 `data.csv` · `prefsWrite` | [server/src/routes/api/veeam.js:403](../server/src/routes/api/veeam.js#L403) |
| GET | `/veeam/vm-list/prefs` | 권한 `data.csv` | [server/src/routes/api/veeam.js:391](../server/src/routes/api/veeam.js#L391) |
| PUT | `/veeam/vm-list/prefs` | 역할 `admin/operator` · 권한 `data.csv` · `textFields` · `prefsWrite` | [server/src/routes/api/veeam.js:399](../server/src/routes/api/veeam.js#L399) |
| POST | `/veeam/vm-list/preview` | 권한 `data.csv` | [server/src/routes/api/veeam.js:370](../server/src/routes/api/veeam.js#L370) |
| GET | `/vms` | 권한 `inv.vms` | [server/src/routes/api/inventory.js:478](../server/src/routes/api/inventory.js#L478) |
| GET | `/vms/:id/console` | 권한 `vm.console` | [server/src/routes/api/vmMetrics.js:260](../server/src/routes/api/vmMetrics.js#L260) |
| POST | `/vms/:id/endpoint-locate` | 권한 `inv.vms` | [server/src/routes/api/hostSan.js:421](../server/src/routes/api/hostSan.js#L421) |
| GET | `/vms/:id/endpoint-locations` | 권한 `inv.vms` | [server/src/routes/api/hostSan.js:439](../server/src/routes/api/hostSan.js#L439) |
| GET | `/vms/:id/metrics` | 권한 `inv.vms` | [server/src/routes/api/vmMetrics.js:171](../server/src/routes/api/vmMetrics.js#L171) |
| GET | `/vms/:id/partitions` | 권한 `inv.vms` | [server/src/routes/api/toolsGuestPart.js:46](../server/src/routes/api/toolsGuestPart.js#L46) |
| GET | `/vms/:id/power-history` | 권한 `inv.vms` | [server/src/routes/api/vmPower.js:11](../server/src/routes/api/vmPower.js#L11) |
| GET | `/vms/by-vcenter` | 권한 `inv.vms` | [server/src/routes/api/inventory.js:539](../server/src/routes/api/inventory.js#L539) |
| GET | `/vms/insight` | 권한 `inv.vms` | [server/src/routes/api/inventory.js:563](../server/src/routes/api/inventory.js#L563) |
| GET | `/vms/lookup` | 권한 `inv.vms` | [server/src/routes/api/inventory.js:579](../server/src/routes/api/inventory.js#L579) |
| POST | `/vms/upgrade-tools` | 역할 `admin/operator` · 권한 `tools` · `auditMiddleware` | [server/src/routes/api/toolsInfo.js:326](../server/src/routes/api/toolsInfo.js#L326) |
| POST | `/vms/usage` | 권한 `inv.vms` · `textFields` | [server/src/routes/api/toolsCapacity.js:468](../server/src/routes/api/toolsCapacity.js#L468) |
| GET | `/wiki/backrefs` | — | [server/src/routes/api/wiki.js:207](../server/src/routes/api/wiki.js#L207) |
| GET | `/wiki/broken-links` | — | [server/src/routes/api/wiki.js:319](../server/src/routes/api/wiki.js#L319) |
| GET | `/wiki/home` | — | [server/src/routes/api/wiki.js:185](../server/src/routes/api/wiki.js#L185) |
| GET | `/wiki/meta` | — | [server/src/routes/api/wiki.js:151](../server/src/routes/api/wiki.js#L151) |
| POST | `/wiki/pages` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:223](../server/src/routes/api/wiki.js#L223) |
| DELETE | `/wiki/pages/:id` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:276](../server/src/routes/api/wiki.js#L276) |
| GET | `/wiki/pages/:id` | — | [server/src/routes/api/wiki.js:231](../server/src/routes/api/wiki.js#L231) |
| PUT | `/wiki/pages/:id` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:241](../server/src/routes/api/wiki.js#L241) |
| GET | `/wiki/pages/:id/backlinks` | — | [server/src/routes/api/wiki.js:315](../server/src/routes/api/wiki.js#L315) |
| POST | `/wiki/pages/:id/check` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:260](../server/src/routes/api/wiki.js#L260) |
| POST | `/wiki/pages/:id/comments` | `commenters` | [server/src/routes/api/wiki.js:356](../server/src/routes/api/wiki.js#L356) |
| DELETE | `/wiki/pages/:id/comments/:cid` | `commenters` | [server/src/routes/api/wiki.js:397](../server/src/routes/api/wiki.js#L397) |
| PUT | `/wiki/pages/:id/comments/:cid` | `commenters` | [server/src/routes/api/wiki.js:332](../server/src/routes/api/wiki.js#L332) |
| POST | `/wiki/pages/:id/comments/:cid/issue` | `commenters` | [server/src/routes/api/wiki.js:378](../server/src/routes/api/wiki.js#L378) |
| POST | `/wiki/pages/:id/comments/:cid/resolve` | `commenters` | [server/src/routes/api/wiki.js:390](../server/src/routes/api/wiki.js#L390) |
| GET | `/wiki/pages/:id/diff` | — | [server/src/routes/api/wiki.js:272](../server/src/routes/api/wiki.js#L272) |
| POST | `/wiki/pages/:id/fav` | `commenters` | [server/src/routes/api/wiki.js:405](../server/src/routes/api/wiki.js#L405) |
| GET | `/wiki/pages/:id/mentionables` | `commenters` | [server/src/routes/api/wiki.js:340](../server/src/routes/api/wiki.js#L340) |
| POST | `/wiki/pages/:id/move` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:323](../server/src/routes/api/wiki.js#L323) |
| POST | `/wiki/pages/:id/revert` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:250](../server/src/routes/api/wiki.js#L250) |
| GET | `/wiki/pages/:id/versions/:v` | — | [server/src/routes/api/wiki.js:268](../server/src/routes/api/wiki.js#L268) |
| POST | `/wiki/pages/:id/watch` | `commenters` | [server/src/routes/api/wiki.js:412](../server/src/routes/api/wiki.js#L412) |
| GET | `/wiki/search` | — | [server/src/routes/api/wiki.js:200](../server/src/routes/api/wiki.js#L200) |
| GET | `/wiki/spaces/:id` | — | [server/src/routes/api/wiki.js:219](../server/src/routes/api/wiki.js#L219) |
| PUT | `/wiki/spaces/:id` | 역할 `admin` | [server/src/routes/api/wiki.js:211](../server/src/routes/api/wiki.js#L211) |
| GET | `/wiki/templates` | 역할 `admin` · `templateFleetOnly` | [server/src/routes/api/wiki.js:162](../server/src/routes/api/wiki.js#L162) |
| POST | `/wiki/templates` | 역할 `admin` · `templateFleetOnly` · `templateFullWrite` | [server/src/routes/api/wiki.js:168](../server/src/routes/api/wiki.js#L168) |
| DELETE | `/wiki/templates/:id` | 역할 `admin` · `templateFleetOnly` · `templateFullWrite` | [server/src/routes/api/wiki.js:176](../server/src/routes/api/wiki.js#L176) |
| GET | `/wiki/templates/:id` | — | [server/src/routes/api/wiki.js:180](../server/src/routes/api/wiki.js#L180) |
| PUT | `/wiki/templates/:id` | 역할 `admin` · `templateFleetOnly` · `templateFullWrite` | [server/src/routes/api/wiki.js:172](../server/src/routes/api/wiki.js#L172) |
| GET | `/wiki/trash` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:288](../server/src/routes/api/wiki.js#L288) |
| DELETE | `/wiki/trash/:id` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:301](../server/src/routes/api/wiki.js#L301) |
| POST | `/wiki/trash/:id/restore` | 역할 `admin/operator` | [server/src/routes/api/wiki.js:292](../server/src/routes/api/wiki.js#L292) |
| GET | `/wiki/tree` | — | [server/src/routes/api/wiki.js:196](../server/src/routes/api/wiki.js#L196) |

## `/dl`

중앙 업그레이드 소스(`versions.json` + 번들). **공개**다.

| 메서드 | 경로 | 게이트(공통 제외) | 소스 |
|---|---|---|---|
| GET | `/:file` | — | [server/src/routes/dlsource.js:93](../server/src/routes/dlsource.js#L93) |
| GET | `/versions.json` | — | [server/src/routes/dlsource.js:89](../server/src/routes/dlsource.js#L89) |

---

## 게이트 헬퍼 용어집

표의 게이트 열에 나오는 이름 중 `역할`·`권한` 으로 환원되지 않는 것들입니다.

| 이름 | 붙은 라우트 | 뜻 |
|---|---:|---|
| `fullScopeOnly` | 455 | **전체 범위 계정만**. vCenter 범위를 지정한 계정은 403 — 그 자원에 법인 축이 없어 교집합할 수 없기 때문이다(빈 목록을 주면 '장비 0대' 라는 거짓이 된다). |
| `fleetOnly` | 277 | **전체 범위 계정만**(v2.607 AUTHZ2607-04·07 — 중앙 IPAM 스캔·중앙 인벤토리·감사 로그처럼 전 법인에 걸친 데이터·동작). 범위 제한 계정은 403. |
| `requireSettingsOwner` | 175 | **설정 소유 계정**(`settings-owners.txt`·`SETTINGS_OWNERS`·중앙 배포 admin). admin 이라도 소유자가 아니면 403. 그리고 **소유자이면서 전체 범위(vCenter 제한 없음) 계정만** 통과한다 — 범위가 지정된 소유자는 403(v2.744 AUTHZ-02). 백업 아카이브·중앙 토큰 배달 등 **비밀을 다루는 경로**에 붙는다. |
| `textFields` | 151 | 본문 모양 검사(163회차 — `util/coercionTrap.js`): 이름을 준 칸이 객체 · 배열이면 **400**(code `not-text`) — `String()` · `Number()` · `.trim()` 이 던져 500 이던 자리. 권한 게이트가 아니다(빠진 값 · 글자 · 수 · 불리언은 그대로 통과). |
| `requireCentral` | 90 | **central 게이트**(v2.613 DEPS2613-09) — 공유 `CENTRAL_TOKEN`·엣지별 개별 토큰이 하나도 설정돼 있지 않으면 404, 토큰이 맞지 않으면 403. 51개 `/api/central/*` 라우트가 같은 미들웨어를 쓴다(예전의 인라인 2줄 게이트 쌍을 하나로). |
| `fullRwOnly` | 62 | **조회 · 쓰기 모두 전체 범위인 계정만**(v2.935 — `fullReadWriteScopeOnlyWith` 의 산물 · SAN 스위치 등록 · 수집 · 설정 변경 라우트). 쓰기 범위만 줄인 관리자도 403. |
| `reauth` | 61 | 통합 계정 관리의 재인증 — 로컬 OTP 계정은 OTP, OTP 없는 계정은 설정 소유자만. |
| `pwSafe` | 40 | 핸들러 래퍼(v3.92 — `routes/admin/pwrotate.js`): 핸들러가 던진 오류를 응답으로 바꾼다(내부 오류의 원문은 싣지 않는다). **미들웨어가 아니라 핸들러를 감싼 것**이다 — 권한 판정은 앞의 `adminOnly` · `fleetOnly` · `requireSettingsOwner`(+ `requireOwnOtp`)가 한다. |
| `fullWriteOnly` | 40 | **쓰기 범위도 무제한인 계정만**(v2.823 Bareos 설정 쓰기). 조회는 무제한이어도 수정 가능 vCenter(writeVcenters)가 지정된 계정은 403 — 전 법인 공용 쓰기라 쓰기 범위와 교집합할 수 없다. |
| `untrap` | 40 | 본문 모양 정리(키볼트 — `routes/api/keyVault.js`): 글자로 바꾸는 자리를 속이는 칸(`toString` · `valueOf`)을 걷어낸다. 권한 게이트가 아니다. |
| `csvPerm` | 39 | **CSV 가져오기/내보내기 권한**(`requirePerm('data.csv')` — v2.643). 관리자 이상만(super_admin 항상, admin 은 권한 설정에서 super_admin 이 끌 수 있다). operator·viewer 는 403. |
| `demoBlockWrite` | 36 | **데모(손님) 계정 403**(v2.976 집중 모니터링 쓰기 — `isDemoGuest`). `noDemo` 와 같은 뜻 — 관리자 게이트 뒤에 붙는 쓰기 거절이고 권한을 넓히지 않는다. |
| `fleetWideOnly` | 32 | **전체 범위 계정만**(v2.607 AUTHZ2607-03 — vCenter 등록·데이터 소스 전환·표시 순서). 범위 제한 계정은 403. |
| `tokenFirst` | 25 | **수집 토큰 확인을 본문 해석보다 먼저** 한다(v2.741 — 토큰 없는 요청이 본문 파서·큰 본문 한도에 닿지 않게). 토큰이 없거나 틀리면 403, 수집 토큰 미설정이면 404. |
| `requireOwnOtp` | 24 | **본인 OTP 재인증**(1회용·실패 잠금). 호스트 접근 제어 적용·확정처럼 되돌리기 어려운 동작에 붙는다. |
| `guarded` | 21 | 공개 API 전용 래퍼 — 허용 목록 검사 + 스냅샷 준비 + async throw 안전 처리. 미들웨어가 아니라 핸들러를 감싼 것이다. |
| `judgeFirst` | 18 | **판정 거절을 OTP 앞에서**(v3.24 서버 접속 반증 F9 — 6회차 A2 와 같은 규칙): 서비스를 `dryRun` 으로 한 번 돌려(로그인 · 쓰기 없음) 없는 계정 · OS 불일치 · 도메인 꼴 · 확인 대상 고르기(need-verify) · 낡은 화면(moved) 같은 거절이면 그대로 돌려준다. 통과면 OTP 뒤에서 같은 판정을 다시 한다. |
| `requireSuperAdmin` | 15 | **super_admin 전용**(v2.726 좌측 메뉴 배포·철회 · v2.740 아이실론 디렉터리 사용량 수집 대상 설정 — 조회·저장·일괄 변경·연결 시험·메일·SSH 키). 저장 역할이 super_admin 인 계정만(`req.user.superAdmin`). 역할 admin 은 403 `super-admin-only`(`requiredRole: ['super_admin']`). |
| `fullReadWriteScopeOnlyWith` | 14 | **조회 · 쓰기 모두 전체 범위인 계정만**(v2.935 — `routes/admin/shared.js` · `auth/scope.js isFullReadWriteScope`). 조회 범위 또는 쓰기 범위(writeVcenters)를 지정한 계정은 403 — 스위치 설정을 바꾸는 라우트(SAN 플로우 모니터)가 쓴다. |
| `adminDetail` | 14 | **관리자 판본만**(v3.60 CVP 설정 백업 — `routes/api/cvpCfg.js`): `isAdminDetailUser`(역할 admin · 데모 계정 아님)가 아니면 403. 가린 설정 판이라도 규칙이 놓친 값이 있을 수 있어 관리자에게만 보인다. |
| `express.json` | 13 | 본문 파서(대용량 JSON 한도). ⚠ 게이트가 아니다 — 이 자리에 있는 이유는 **인증보다 먼저 파싱하지 않기 위해** 라우트 단위로 붙였기 때문이다(`util/bigJsonGate.js` 규약). |
| `fleetReadOnly` | 10 | **전체 범위 계정만**(v2.621 SEC-03 — 폴더 사용량 조회. 응답이 RMA 엣지 IP·호스트명·마운트 경로를 싣는다 · v2.622 SEC-03 — GPU 게스트 엣지 배포 설정·엣지 배포 사용자·수집 진단 조회). 범위 제한 계정은 403. |
| `issueSettingsFleetOnly` | 10 | **전체 범위 계정만**(v2.871 — 이슈 설정: 자동 할당 규칙 · 알림 · 사람별 메일 주소. 전 법인 공용 설정이다). 범위 제한 계정은 403 · 핸들러가 관리자 판본(데모 제외)을 한 번 더 본다. |
| `fullScopeOnlyWith` | 10 | **전체 범위 계정만**(사유 문구를 받는 `fullScopeOnly` — v2.628 SEC2628-01 업그레이드 제어·SEC2628-05 리소스 적정성 진단 등). 범위 제한 계정은 403. |
| `vaultRead` | 9 | 키볼트 조회 처리기(`routes/api/keyVault.js` — `vaultRead(이름, 함수)` 가 만드는 마지막 처리기 · 게이트가 아니다): 응답을 `no-store` 로 보내고, 실패하면 원문 대신 이름만 남긴다. |
| `commenters` | 8 | **admin·operator 또는 권한 키 `issues.request`**(v2.881 위키 — 댓글 · 지켜보기. 데모 계정 제외 · 문서의 스페이스가 쓰기 범위 안이어야 한다 — 저장소 `addComment`). |
| `authMiddleware` | 8 | 세션 토큰 검증(`resolveTokenUser`). 대부분의 `/api/*` 는 마운트에서 이미 걸리고, 여기 보이는 것은 **라우터가 따로 건** 경우다(`/api/auth` 안의 admin 라우트 등). |
| `auditFullScope` | 7 | **전체 범위 계정만**(v2.932 점검 C1-04 — 감사 로그 `/admin/audit` · `fullScopeOnlyWith` 의 산물). 범위 제한 관리자는 403 — 본문에 `requiredOwner` 를 싣지 않는다(소유 계정 등록 안내가 틀린 조치가 되지 않게). |
| `fullWrite` | 7 | **조회 · 쓰기 모두 전체 범위**(v3.60 CVP 설정 백업 쓰기 — `fullReadWriteScopeOnlyWith`): 조회 범위나 쓰기 범위(writeVcenters)가 지정된 계정은 403 — 전 법인 공용 설정 · 기준 판 · 지금 받기. |
| `door` | 6 | 공개 API 쓰기 동작의 문(`routes/publicApiActions.js`) — 출처 IP · 허용 동작 · 본문 · 쓰기 범위 · 중복 방지를 차례로 보고 실행하거나 승인 요청으로 접수한다. 미들웨어가 아니라 핸들러를 만드는 함수다. |
| `scanCfgWritable` | 5 | IP 스캔 설정 · 대역 · 에이전트 정리를 쓰기 전에 **스캔 설정 파일을 읽지 못한 동안(읽기 오류 — 원본 그대로)이면 409**(사유 포함 — 원본을 기본값 위의 변경으로 덮지 않게 · 103회차). |
| `listOrText` | 5 | 줄 목록 칸 모양 검사(163회차 — `util/coercionTrap.js`): 글자 또는 배열만 받고, 배열이 아닌 객체면 **400**(code `not-text`). 권한 게이트가 아니다. |
| `SECFEED_WRITE_GATES` | 5 | 보안 자료 꾸러미 바꾸기 게이트(v3.79 — `routes/admin/secfeed.js`): **관리자 + 조회 ∧ 쓰기 전체 + 관리자 판본** — 지금 확인 · 파일로 가져오기 · 앞 판으로 · 보류 풀기 · 설정 저장. 서명 검증을 약하게 하는 길은 없다(신뢰 키는 저장소 파일 하나). |
| `ownOtpGate` | 4 | **본인 OTP**(`routes/api/reauth.js` — `ownOtpGate(작업 이름)` 이 만든다): 인증이 켜진 포탈이면 요청한 계정이 OTP 를 등록했고 본문 `otp` 가 맞아야 통과(아니면 403 · `needEnroll` / `needOtp`). 인증이 꺼진 포탈은 통과. v3.52 물리서버 원격 전원 · 원격 전원 설정에 쓴다. |
| `siteDetailOnly` | 4 | **관리자 판본만**(v3.103 결정 D4 — `isAdminDetailUser`): 데이터센터(랙 사이트) 이름은 랙 화면에서 가림을 거치는 글이라 데모 계정에는 원문을 주지 않는다(403). |
| `express.raw` | 4 | 원시 바디 버퍼(업그레이드 번들 등). ⚠ 게이트가 아니다 — 인증을 이 앞에 두어 미인증 요청이 대용량 바디를 적재하지 못하게 한다. |
| `noDemo` | 4 | **데모(손님) 계정 403**(7b 서버 등록 — `isDemoGuest`). 관리자 게이트 뒤에 붙는 쓰기 거절이고 권한을 넓히지 않는다. |
| `prefsWrite` | 4 | VM 목록 내보내기 내 저장값 쓰기(v2.798) — **데모 손님 403** · 저장 키는 인증된 계정 이름(본문 값 무시) · 손상 파일이면 503 · 감사 로그. |
| `templateFleetOnly` | 4 | **전체 범위 계정만**(v2.889 — 위키 관리자 템플릿: 모든 스페이스의 새 문서 화면에 보이는 전 법인 공용 설정). 범위 제한 계정은 403 · 핸들러가 관리자 판본(데모 제외)을 한 번 더 본다. |
| `requireEnrolled` | 4 | OTP **강제 등록 미완료 세션을 차단**한다(v2.206). 부트스트랩 admin 이 등록 전에 API 를 쓰지 못하게 하는 게이트로, 대부분의 `/api/*` 는 마운트에서 이미 걸린다 — 여기 보이는 것은 `/api/auth` 안의 admin 라우트처럼 **라우터가 따로 건** 경우다. |
| `fleetFullScopeOnly` | 4 | **전체 범위 계정만**(통합 서버 인벤토리 변경 — v2.606 AUTHZ2606-01). 베어메탈은 귀속 전에는 법인 축이 없어 범위로 나눌 수 없고, 귀속을 바꾸는 쓰기가 읽기 범위를 넓히므로 범위 제한 계정은 403. |
| `edgeMoveGate` | 3 | **조회 · 쓰기 모두 전체 범위**(결정 D7 — `fullReadWriteScopeOnlyWith`): 담당 엣지 이관은 전 법인 장비(스토리지 · SAN · PDU · Veeam · CVP)를 한 목록으로 다룬다. |
| `edgeMoveDetailOnly` | 3 | **관리자 판본만**(결정 D7 — `isAdminDetailUser`): 실장비 이름 · 주소 목록이라 데모 계정에는 주지 않는다(403). |
| `fullScopeReadPost` | 3 | **전체 범위 계정만 — 읽기성 POST 예외**(베어메탈 사용률 점검 6회차 A1 · `fullScopeOnlyWith(…, { readPost: true })`): 본문만 파싱하는 진단이라 쓰기 메서드여도 조회 범위로만 본다(쓰기 범위 판정 없음). 지금 cvp parse-preview 하나. |
| `noticeFleetOnly` | 3 | **전체 범위 계정만**(v2.722 — 접속 공지 작성·수정·삭제. 공지는 전 법인 사용자에게 보인다). 범위 제한 계정은 403. |
| `ruleWrite` | 3 | 집중 모니터링 알림 규칙 쓰기 처리기(v3.16.0 ⑯ — `ruleWrite(op)` 가 만드는 마지막 처리기 · 게이트가 아니다): 앞의 `adminOnly` · `fullRwOnly` · `demoBlockWrite` 를 지난 요청만 받고, 규칙 파일을 못 읽으면 **503** · 서버 하나 대상은 보이는 서버만(404) · 감사 로그. |
| `auditMiddleware` | 3 | 상태변경 감사 로그 기록. |
| `creators` | 3 | **admin·operator 또는 권한 키 `issues.request`**(v2.871 — 이슈 생성. 쓰기 역할이 아니면 요청 유형만 — 백로그 · 담당자·상태·관찰자 지정 없음, 저장소 `requestOnly`). viewer 상태변경 예외는 이것과 v2.881 위키 `commenters`(댓글 · 지켜보기) 둘뿐이다. |
| `sprintFleetOnly` | 3 | **전체 범위 계정만**(v2.882 — 이슈 스프린트 만들기 · 고치기 · 끝내기. 스프린트는 공용 + 전 법인 이슈를 담는 전 법인 공용 단위다). 범위 제한 계정은 403 — 이슈 넣기 · 빼기는 이슈의 쓰기 범위로 된다. |
| `ownerOtpThen` | 3 | **설정 소유자 등급 + 본인 OTP 재인증**(`requireSettingsOwner` 뒤 1회용 OTP). 원격 명령 비밀번호 설정 · 해제 · 원격 배포 · 원격 인스턴스 제거처럼 엣지에서 임의 실행 · 권한을 바꾸는 동작에 붙는다(v3.18.8). |
| `menuFleetOnly` | 3 | **전체 범위 계정만**(v2.726 — 좌측 메뉴 배포. 전 사용자 화면을 바꾼다). 범위 제한 계정은 403. |
| `templateFullWrite` | 3 | **쓰기 범위도 무제한인 계정만**(v2.889 — 위키 관리자 템플릿 쓰기). 조회는 무제한이어도 수정 가능 vCenter(writeVcenters)가 지정된 계정은 403(fullWriteOnly 와 같은 판정). |
| `adFleetOnly` | 3 | **전체 범위 계정만**(v2.628 SEC2628-04 — AD 설정 조회·저장·연결 테스트. AD 는 전 사용자 공통 인증 소스다). 범위 제한 계정은 403. |
| `hwFullScopeOnly` | 3 | **전체 범위 계정만**(서버 하드웨어 정보 내보내기 — v2.967). GET /insights/fleet 과 같은 근거: 미귀속 베어메탈 하드웨어가 들어가 범위로 나눌 수 없다. |
| `siteGate` | 2 | **조회 · 쓰기 모두 전체 범위**(v3.103 결정 D4 — `routes/admin/collectorsDc.js` · `fullReadWriteScopeOnlyWith`): vCenter → 데이터센터(랙 사이트) 연결은 법인 할당과 같은 게이트 — 전 법인 판정을 바꾸는 쓰기이고 조회도 전 법인 목록이다. |
| `deviceSiteGate` | 2 | **조회 · 쓰기 모두 전체 범위**(결정 D4 2단계 — `fullReadWriteScopeOnlyWith`): 장비(스토리지 · SAN · PDU) → 데이터센터 연결은 전 법인 장비 목록이다. |
| `ownerIfAutoCentralToken` | 2 | 요청이 `autoCentralToken` 옵션을 쓸 때만 **설정 소유자**를 요구한다(평문 CENTRAL_TOKEN 을 원격 호스트에 기록하는 경로라 백업과 같은 등급). |
| `SECFEED_READ_GATES` | 2 | 보안 자료 꾸러미 조회 게이트(v3.79 — `routes/admin/secfeed.js`): **관리자 + 조회 범위 전체 + 관리자 판본**(`adminOnly` · `fullScopeOnlyWith` · `isAdminDetailUser`). 상태에 사내 미러 주소 · 관리자 계정명 · 신뢰 키 ID 가 실려 데모 계정도 막는다(점검 A4-01 · `auth/demoGuest.js` READ_DENY 와 두 겹). |
| `distOwnerOnly` | 2 | **설정 소유 계정 등급**(재확인 N1 · 2026-11-19 사용자 결정 — 베어메탈 사용률 엣지 배포 켜기 · 끄기 · 제외 · 중앙에서 켜기 · 해제). 이 동작은 엣지의 실효 보존 기간을 중앙 값 ↔ 엣지 로컬 값으로 바꿔 엣지 이력을 지울 수 있고 중앙은 엣지 로컬 보존을 모르므로, 보존 줄이기와 같은 판정(`settingsOwnerGradeDenial`)으로 막는다(403 `distribute-owner` · 판정이 던지면 거부). 앞의 `fleetOnly`(조회 ∧ 쓰기 전체)는 그대로 먼저 본다. |
| `togglePrecheck` | 2 | SAN 플로우 비활성화 · 다시 켜기의 **사전 확인**(v2.940 반증 L-4) — 스위치 · dvc_ 이름 · 포탈 기록 · 지금 상태 · 엣지 버전을 OTP 재인증 **전에** 본다(거부할 요청이 OTP 를 써 버리지 않게). 404 · 400 · 409. |
| `vaultFirst` | 2 | **새 로그인 키 저장 방식 검사**(v3.9.0 SSH 공용 접속 — 키 등록 · 받는 곳 승인). 자격증명 저장 방식이 암호화가 아니면 409 `keys-need-encryption`, 정책을 못 읽으면 503 `SECRETS_POLICY_UNAVAILABLE` — **OTP(`reauth`) 앞에** 두어 거절될 요청이 1회 비밀번호를 쓰지 않게 한다. 판정은 `keyStore.keyVaultIssue` 하나(저장 함수도 다시 본다). |
| `alertFullScope` | 2 | **전체 범위 계정만**(v2.838 Backup › Summary 백업 안 된 VM 일일 메일 저장 · 지금 보내기 — `fullScopeOnlyWith` 의 산물 · 전 법인 자료를 메일로 보낸다). 범위 제한 계정은 403 · 핸들러가 관리자 판본(데모 제외)을 한 번 더 본다. |
| `powerBodyOk` | 1 | 물리서버 원격 전원 · LED 켜기 스위치 저장 본문 검사(v3.52 — `routes/admin/bmAssets.js`): enabled · allowForce 가 참/거짓이 아니면 **400** — 본인 OTP 를 쓰기 **전에** 거절한다(틀린 본문으로 OTP 를 헛쓰지 않게 · 디버깅 1회차 보안 #2). |
| `syncBodyOk` | 1 | 이벤트 구독 걸기 · 지우기 본문 검사 + 진행 중 · 꺼짐 판정(v3.52 — `routes/admin/bmAssets.js` · `idrac/eventSub.js syncPrecheck`): 본인 OTP 를 쓰기 **전에** 400 · 409 로 거절한다(디버깅 1회차 보안 #2). |
| `rawIpFleetOnly` | 1 | **전체 범위 계정만**(v2.621 SEC-02 — 요청 본문 IP 로 직접 SSH 접속하는 테스트. 정규형 IPv4·차단 대역 검사가 뒤따른다). 범위 제한 계정은 403. |
| `liveFleetOnly` | 1 | **전체 범위 계정만**(v2.629 A6-02 — iDRAC 에 실시간 로그인하는 GPU 조사). 범위 제한 계정은 403. |
| `loginHistoryFullScope` | 1 | **전체 범위 계정만**(v2.932 점검 C1-04 — 로그인 기록 `/admin/login-history` · `fullScopeOnlyWith` 의 산물). 범위 제한 관리자는 403 · `requiredOwner` 없음. |
| `importPrecheck` | 1 | 보안 자료 꾸러미 가져오기 본문 사전 검사(v3.79 — `routes/admin/secfeed.js`): 게이트 **뒤에서만** 본문을 읽는다 — Content-Length 없음 **411** · 상한(8MiB + 1KiB) 초과 **413**(읽지 않음) · application/octet-stream 이 아니면 **415**. 본문은 보낸 바이트 그대로(inflate:false — 서명 대조). |
| `uploadPrecheck` | 1 | **첨부 올리기 사전 검사**(v2.904 — 본문을 받기 전에): 데모 계정 403 · 주인(문서 · 이슈)을 볼 수 없으면 404(존재 은닉) · 쓰기 범위 밖이거나 읽기 전용이면 403. 본문(최대 8MB)은 이 검사를 통과한 뒤에만 받는다. |
| `keyVaultFirst` | 1 | `vaultFirst` 와 같은 검사(7b 베어메탈 사용률 SSH 키 등록 라우트 — v3.9.0). OTP 앞. |
| `accountFirst` | 1 | **공통 계정 저장 사전 판정**(베어메탈 사용률 점검 6회차 A2 — OTP 앞): 키 저장소 검사(B-4) + 그 계정을 쓰는 서버가 새로 어긋나는지(바꾼 기본 키의 폴더 밖 · 다른 법인 계정 · 종류) — 대수만 싣는 409 · 등록부를 못 읽으면 503. OTP 를 소모하지 않는다. |
| `settingsFleetOnly` | 1 | **전체 범위 계정만**(v2.633 — 손상 보존본만 남은 중앙 설정 파일을 기본값으로 확정. 그 기본값이 모든 엣지에 배포된다). 범위 제한 계정은 403. |
| `csvPermIfDownload` | 1 | `csvPerm` 과 같되 **download=1(파일 내보내기)일 때만** 요구한다 — 화면 조회(JSON)는 통과(v2.741 AUTHZ-02 — VMware 구성 백업). |
| `widenGate` | 1 | **넓히는 저장이면 소유자 등급 + 본인 OTP**(v3.62 ⑪ — `routes/api/cvpFlow.js`): 흐름 설정 저장이 수신 켜기 · 켜진 채 포트를 새로 열거나 바꾸기 · 받을 주소 바꾸기(`widensFlow` — UDP 포트를 중앙과 위임 엣지가 함께 연다)면 `requireSettingsOwner` → `ownOtpGate`, 끄기 · 보관 · 상한 · 비율 같은 좁히는 저장은 그대로 통과(관리자 쓰기). |
| `shellScheduleGate` | 1 | 원격 명령 점검 스케줄에 **script · ssh 점검을 저장할 때만** 소유자 등급 + 본인 OTP(`ownerOtpThen`) — 스케줄로 셸을 주기 실행해 실행 게이트를 우회하지 못하게(v3.18.8). |
| `dangerRunGate` | 1 | 원격 명령 실행 중 **위험 동작일 때만** 소유자 등급 + 본인 OTP(`ownerOtpThen`) — 자유 명령 · 서비스 제어 · kill · 재부팅 · ssh-exec · tcp/udp-send · 본문 있는 http-request(판정 `commands.js presetDanger`). 읽기 프리셋은 admin + 전체 범위 그대로(v3.18.8). |
| `pwVaultFirst` | 1 | **새 공통 비밀번호 저장 방식 검사**(v3.24 서버 접속 — 공통 계정 저장). 새 비밀번호가 있으면 자격증명 저장 방식이 암호화가 아닐 때 409 `passwords-need-encryption`, 정책을 못 읽으면 503 — **OTP(`reauth`) 앞에** 둔다(`vaultFirst` 와 같은 규칙 · 판정 `keyStore.keyVaultIssue`). |
| `csvPermUnlessJson` | 1 | `csvPerm` 과 같되 **format=json(화면의 표·붙여넣기 등록)은 통과**(v2.643 — 성능점검 대상 등록 마법사). |

---

## 생성 정보

- 생성기: `scripts/api-doc.mjs` · 스캐너 회귀: `server/test/apiDoc2563.test.js`
- ⚠ 스캐너가 마운트 경로를 못 찾은 파일·인자 목록을 못 읽은 라우트·해석 못 한 게이트 별칭이
  하나라도 있으면 **생성이 실패**합니다(문서가 조용히 비지 않게 — `docsGen2452.test.js` 의 교훈).


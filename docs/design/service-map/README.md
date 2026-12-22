# Handoff: 특수 기능 › 서비스 인벤토리 — VM + 베어메탈 통합 (시안 A · 3차)

대상 저장소: `noainred/The.DVC` · 기준 커밋 v2.863.0
대상 화면: 새 도구 `#/tools/svc-inventory`(새 키 — 기존 키는 바꾸지 않는다. 통합 서버 인벤토리 `fleet` 의 탭으로 넣는 대안은 §결정 필요) + 설정 › 서비스 인벤토리(전체 범위 관리자)
부수 범위: VM 수집 속성 `config.instanceUuid` 1개 추가 · `service-map.json` 저장소 · 엣지 fleet push 에 `service`(스캔 엔트리 라벨) · 카탈로그 PRESET 배치

> 상태: **시안(초안) 3차**. 2026-11-03 사용자 요청 "VM 과 베어메탈을 서비스 형태로 분리해 통합 관리" → 1차(서비스 축) → 2차(폴더 트리 · 법인별 관리 · iDRAC 식별 서버 추가)
> → "한번 더 생각해서 제안해줘" 의 재검토 7가지를 반영한 3차 → "3차 제안대로 시안 다시 그려줘".
> **구현됨(v2.887)** — 2026-11-04 사용자 결정 "시안 2 로 가자, 카탈로그 + 매트릭스로 구현 시작해줘"(검증 표준 · 1+2단계 전부 · 독립 도구). 시안과 달라진 점은 §구현(v2.887).

## Overview

VM(vCenter)과 베어메탈(iDRAC/OS)을 **법인 › 폴더 › 서비스** 로 묶어, 서비스별 구성원·전원·CPU/메모리 가중 사용률·열린 부품 장애·백업 결과를 한 화면에서 본다.
**새 수집기를 만들지 않는다.** 이미 있는 스냅샷·캐시를 읽기 시점에 조인하므로 vCenter·iDRAC 왕복이 0 이고, 고RTT 법인에 부담이 없다.

3차의 핵심 판단(2차와 다른 점 — 근거는 §왜 이 방식인가):

1. **VM 자동 소속의 1순위는 vCenter 폴더 경로 규칙**(접두 → 서비스). 태그는 선택.
2. **서비스는 자동 생성하지 않는다.** '매핑 안 된 값' 패널에서 사람이 만들거나 기존 서비스에 연결한다.
3. **(미지정) 은 출처별 묶음**(vCenter 폴더 · 스캔 엔트리)으로 보여 한 번에 연결한다. 한 대씩 고르는 모달은 예외용.
4. **구성원 = VM + 베어메탈.** ESXi 호스트는 그 서비스 VM 이 올라간 집합으로 **파생**한다('영향 호스트', 거꾸로 '호스트 장애 → 영향 서비스').
5. **수동 지정 = 고정(pin)**. 자동 판정과 다르면 **드리프트 큐**에 올라 관리자가 고른다(조용히 이기는 쪽 없음).
6. **VM 키 = instanceUuid**(수집 속성 추가) · **유령 키** 미리보기 → 정리.
7. **서비스 속성 3개**(등급 1/2/3 · 담당자 · 메모)를 지금 넣는다.
8. 전 법인 뷰 **'서비스명으로 묶기'** 토글(읽기 전용 집계) · 이름은 '서비스 인벤토리'.

## 왜 이 방식인가 (조사 근거, 2026-11-03~04)

- 물리 서버 통합 인벤토리는 이미 있다 — `server/src/insights/fleetInventory.js classifyFleet()` 가 iDRAC·OME·엣지·원격 서버와 ESXi 호스트를 서비스태그로 합쳐 분류한다. 'iDRAC 에서 식별된 서버' 는 이 출력 그대로다.
  유령 키 정리(`fleetGhostReport` · `POST /insights/fleet/prune` 미리보기 → 삭제)도 이미 있다.
- 베어메탈 수집 경로 다섯 가지가 돈다 — 전력·부품·온도(`idrac/`), 사용률(`bmusage/`), 로컬 디스크(`bmstor/`), 부품 장애(`partfault/`), IP(`ipam/`). 혼합 합산 규약은 `corpusage/build.js`(사용률 × 용량).
- **VM 폴더 경로는 매 수집(60초)마다 전 VM 에 이미 있다**(`soapClient.js` `folder: folderPath(p.parent)` · `vmPlacement.js`). 별도 권한·세션이 없다.
  반면 vSphere 태그는 별도 REST 세션(401 이면 vAPI 권한·SSO 문제 — `tags/collect.js` 머리말)·6시간 주기·시간 예산에 잘리면 부분 수집이고, 28개 vCenter 에 태그를 붙이는 새 운영 절차가 필요하다. 그래서 폴더가 1순위, 태그는 선택.
- iDRAC 스캔 엔트리에 `service` 라벨이 있고(`idrac/scanRanges.js` — "한 법인에 서비스가 여러 개, 서비스별 대역·계정·에이전트"), 등록 항목에는 `scanRangeId`(v2.742)가 붙는다. 이 현장은 스캔 엔트리가 이미 '서비스별 대역' 이므로 베어메탈의 대량 소속은 **엔트리 단위**가 자연스럽다.
- 스냅샷에 **VM 단위 instanceUuid 가 없다**(`soapClient.js` 131·254·2277 행은 vCenter 자신의 GUID). moref 는 같은 vCenter 안에서만 안정이라, 다른 vCenter 로 옮기거나 재등록하면 고정이 유령 키가 된다 → 수집 속성 1개 추가.
- 트리 저장의 선례 — `svcmon/store.js`(folders + path, `\` 경로, SAFE_PATH `^[^\\]{1,60}(\\[^\\]{1,60}){0,9}$`, 디바운스 배치 저장). 같은 규약을 쓰되 저장소는 분리한다.
- ESXi 호스트는 클러스터에서 여러 서비스의 VM 을 섞어 돌린다 — 호스트에 서비스를 붙이면 2차 목업처럼 '가상화 기반' 같은 인위적 서비스가 생겼다. 파생이 맞다.

## About the Design Files

- `service-map.dc.html` — **최종안(A · 3차)**. 브라우저로 열면 동작하는 HTML 프로토타입(외부 의존 없음, 결정적 목 데이터). 복사 대상이 아니라 재구현 레퍼런스다.
  뷰 5개(서비스별 · 미지정 · 매핑 안 된 값 · 검토 · 소속 규칙), 트리, 서비스 속성 저장, 미지정 묶음 연결(폴더 규칙·엔트리 라벨), 매핑 안 된 값 조치(서비스로 만들기·별칭), 드리프트 되돌리기/유지, 유령 키 정리, ＋폴더·＋서비스·이동·vCenter 폴더 가져오기, 한 대씩 고정 모달, 서비스명 묶기가 **메모리 안에서 실제로 동작**한다(저장 없음).
  하단 `<script>` 의 `autoResolve()`·`resolve()`(판정 코어 — 고정→폴더→스캔→태그→이름→없음, 드리프트), `agg()`(가중 합산 + 파생 호스트), `unmappedValues()`, `renderUn()` 의 묶음 키, `applySort()` 는 그대로 옮겨도 된다.
- `CLAUDE_CODE_PROMPT.md` — 구현 단계에 붙여 넣을 프롬프트.
- Chromium 1440px·400px 로 확인했다(콘솔 오류 0 · 페이지 가로 넘침 0 · 트리 → 표 · 속성 저장 · 미지정 폴더 묶음 연결로 14→5→3 · 매핑 안 된 값 2→0 · 드리프트 3→2 · 유령 키 2→0 · 규칙 25건 · 서비스명 묶기 13행). 스크린샷은 저장소에 두지 않는다(세션 보고에 첨부).

## Fidelity

**High-fidelity.** 색·간격은 `web/src/styles.css :root` 토큰 값 그대로(새 hex 없음). 숫자·법인명·서비스명·폴더명은 **목업**이다. 프로토타입은 **전체 범위 관리자 판본**이다(법인 미지정 서버가 보인다 — 범위 계정에는 보이지 않는다).
구현은 공용 `components/STable.jsx`(`minWidth`·`data-sort`)·`Card`·`Modal` 을 쓴다.

## 데이터 모델

### 구성원 키

| 종류 | 키 | 출처 |
|---|---|---|
| VM | `iu:<vcenterId>:<instanceUuid>` — 수집 속성 `config.instanceUuid` 추가(vSphere API 정의상 **vCenter 안에서만 유일** — 반증 17 — 그래서 vcenterId 를 붙인다). 중앙 정제 `INV_STR_ONLY_KEYS` 에 등재. 없는 구버전 스냅샷은 `vm.id`(`vcenterId:moref`)로 폴백하고 키 등급을 밝힌다. Bareos 조인은 `vm.id` 로 하므로 스냅샷에 둘 다 둔다 | 스냅샷 `vms[]` |
| 베어메탈 | `st:<서비스태그 소문자>`(없으면 `fl:<fleetId sha1 16자>` — 주소 원문을 키에 싣지 않는다. 정정: 예전 이 칸은 'serverId 소문자' 라고 잘못 적었다) | `classifyFleet().bareMetal[]` |
| ESXi 호스트 | 구성원이 아니다 — `vm.host` 로 파생. 부품 장애 조인 키는 호스트 `fleetId` | `classifyFleet().virtualizationHosts[]` |

### 저장소 — `CONFIG_DIR/service-map.json` (비밀 없음 · 원자적 쓰기 · `preserveCorrupt` · mtime+size 무효화 · `bumpFleetRev` · 디바운스 배치 200ms)

```json
{
  "rev": "a1b2c3",
  "corps": {
    "<vcenterId>": {
      "folders": ["업무시스템\\개발"],
      "services": [{ "id": "svc_01HX…", "name": "ERP", "path": "업무시스템", "tier": 1, "owner": "erp-ops@corp.local", "note": "" }],
      "folderRules": [{ "prefix": "/ERP", "serviceId": "svc_01HX…" }],
      "aliases": [{ "kind": "scan", "value": "DB", "serviceId": "svc_01HY…" }, { "kind": "tag", "value": "Payroll", "serviceId": "svc_01HZ…" }],
      "tagEnabled": true
    }
  },
  "globals": [{ "id": "g-db", "name": "DB", "tier": 1, "owner": "hq-dba@corp.local", "note": "" }],
  "pins": { "iu:<vcenterId>:…": { "serviceId": "svc_01HX…", "corp": "<vcenterId>", "by": "admin", "at": 1762128000000, "reviewed": false } },
  "nameRules": [{ "corp": "<vcenterId>|*", "match": "prefix|suffix|contains|glob", "value": "erp-", "serviceId": "svc_01HX…" }]
}
```

4차 반증으로 바뀐 것: ① `folderRules.prefix` 는 **`vmPlacement.folderPath` 모양**(`/ERP/prod` — 선행 슬래시 · `/` 구분. 화면용 `vm.folder` 는 'vm'·'Datacenters' 이름 폴더를 어느 깊이에서든 빼고 루트를 'vm' 으로 적어 규칙 키로 쓸 수 없다. vApp 안 VM 은 null → `placement-unknown`, 고정으로만) ② 태그 카테고리 이름은 전역 `tag-policy.json serviceCategory` 하나이고 법인별로는 켜고 끄기만(`tagEnabled`) ③ `pins` 에 **법인(`corp`)을 기록**한다 — 구성원 법인이 뒤에 바뀌면 그 고정은 무시하고 검토 큐 `pin-corp-mismatch`, 읽지 못한 법인(vCenter unreachable · 엣지 TTL 초과)의 고정은 유령 판정에서 **보류**(반증 5·16) ④ 이름 규칙은 정규식이 아니라 접두/접미/포함/글로브 4종(반증 14 — 중첩 수량자 금지로는 ReDoS 를 못 막는다) ⑤ `globals`(서비스별 축).
저장 모델은 **svcmon 식 하나**(메모리가 진실 · 디바운스 200ms flush · 단조 증가 `rev` · 쓰기 응답은 flush 결과 — 반증 12). mtime+size 재읽기(fleetAssign 식)와 섞지 않는다. pins 는 `service-map-pins.json` 으로 나눠 변경 감시 백업(`CHANGE_WATCH_EXCLUDE`)에서 빼되 복원에는 포함(반증 18 — 한 대씩 고정 20건이 아카이브 20개가 되지 않게).

- 서비스는 **법인 안에서 이름이 유일**(대소문자 무시). 같은 이름이 다른 법인에 있는 것은 정상(법인:vCenter:Bareos 1:1:1).
- 폴더는 `folders`(명시) ∪ 서비스 `path` 접두로 파생. 명시 폴더는 서비스가 없어도 남는다. 폴더 삭제는 아래 서비스가 0 일 때만. 'vCenter 폴더 가져오기' 는 VM 최상위 폴더 이름을 **한 번 복사**(동기화 아님).
- `folderRules` 는 접두 일치(가장 긴 접두가 이긴다). `aliases` 는 스캔 라벨·태그 값 → 서비스. **서비스를 자동으로 만드는 경로는 없다.**
- 서비스 삭제: 그 서비스를 가리키는 `folderRules`·`aliases`·`pins` 를 함께 지운다(구성원은 미지정으로 돌아간다). 삭제 전 영향 대수를 보여 주고 `?force=1`.
- `rev` 는 내용 해시 — 다른 관리자 변경을 조용히 덮지 않는다. 상한: 법인당 서비스 500 · 폴더 500 · 규칙 500 · pins 50,000. 넘치면 400.

### 판정 코어 — `server/src/servicemap/resolve.js resolveService(member, ctx)` (순수, 서버 한 곳)

`auto = autoResolve(member)` → `{ serviceId, src, via, reason, unmapped }`:

1. **vCenter 폴더 규칙**(VM) — `vmPlacement.folderPath`(null 이면 `placement-unknown`)를 길이 256 으로 자른 뒤 그 법인 `folderRules` 와 **`/` 경계** 접두 비교(가장 긴 접두). 걸리면 `src:'folder'`.
   구현 규칙(반증 9): 규칙은 법인별 `Map` 으로 미리 묶고 길이 내림차순 정렬 1회 · `resolve` 결과는 **요청(세대)당 `Map<key,result>` 로 한 번만** 계산해 트리·큐·표가 공유 · 트리 수는 서비스별 집계에서 폴더로 위로 합산. 테스트가 '판정 호출 수 = 구성원 수' 를 고정한다.
2. **iDRAC 스캔 엔트리 라벨**(베어메탈) — 구성원의 `serverId` 로 `loadRegistry()` 를 다시 찾아 `scanRangeId` → 엔트리 `service` 라벨(분류 출력에는 scanRangeId 가 없다 — 반증 3). 엔트리의 법인 축은 **DataCenter**(`datacenterId` — `datacenters.json assign: {vcenterId: datacenterId}`, vCenter id 가 아니다 — 반증 4) 이므로 `datacenterOfVcenter(구성원 법인) === entry.datacenterId` 로 조인하고, 그 DataCenter 에 vCenter 가 둘 이상이면 규칙을 적용하지 않고 `scan-label-ambiguous` 로 센다.
   라벨 = 서비스명 또는 별칭(대소문자 무시 — 반증 20)이면 `src:'scan'`. 라벨이 비어 있으면 `unmapped:{kind:'entry'}`(미지정 묶음), 라벨이 있는데 서비스가 없으면 `unmapped:{kind:'scan', value}`(매핑 안 된 값).
   ⚠ **구성원의 법인 자체**가 비어 있는 경우가 많다(반증 2): 스캔 등록 서버는 `registerScanned(…, vcenterId:'', datacenterId)` 라 `classifyFleet()` 출력의 `vcenterId` 가 빈 값이고, 이 현장 물리 전용 서버 약 500대가 그렇다(`idrac/corpAttribution.js` 머리말). 구성원 입력은 `corpUsage.js:106` 과 같이 **`attributeBareMetalFromSnap(fleet.bareMetal, snap)`** 을 거친 목록으로 한다(DataCenter 에 vCenter 가 하나면 그 법인으로, `vcSource:'corp-rule'`). 둘 이상이면 `no-corp` 사유를 'DataCenter 에 vCenter 가 n개' 로 밝힌다.
   엣지 보고 베어메탈: 엣지 등록부에는 `scanRangeId` 가 있고(`agent/idracScanWorker.js:212`) 라벨은 중앙에만 있다 → 엣지 push 에 **`scanRangeId` 와 iDRAC 주소 호스트 부분**을 더하고(6개 → 8개 필드 · 중앙 화이트리스트 동일) 라벨 조인은 중앙이 한다. pull(수집 서버) 경로는 `collector/remoteInventory.js SERVER_STR_KEYS` 에 `scanRangeId` 를 더하는 중앙 변경만으로 된다. 구버전 엣지는 두 필드가 없어 '엔트리 없음' 묶음.
3. **vSphere 태그(선택)** — 그 법인에 `tagCategory` 가 있을 때만. 폴더 규칙에 안 걸린 VM 에 적용. 태그를 못 읽은 vCenter 는 `unchecked`(미지정 아님).
4. **이름 규칙(선택)** — 길이 128 로 자른 뒤 선형. 저장 시 중첩 수량자 금지.
5. **없음** — `reason` ∈ `no-folder-rule` · `scan-label-empty` · `scan-label-unmapped` · `tag-unmapped` · `host-no-tag` · `no-corp` · `not-registered`.

`resolve(member)`: `pins[key]` 가 있고 그 서비스가 살아 있으면 `src:'pin'`, `drift = auto.serviceId && auto.serviceId !== pin.serviceId`, `reviewed`. 없으면 `auto`.
가리키는 서비스가 지워진 pin 은 무시하고 유령 처리. 엣지 보고 베어메탈은 엣지 push 에 `service`(스캔 엔트리 라벨)를 실어 2번 규칙을 탄다(구버전 엣지는 빈 값 = 라벨 없음).

### 파생 — `build.js buildServiceInventory(snap, ctx)` (순수)

- 묶음 = (법인, 서비스). 폴더 노드 수치는 그 아래 서비스 구성원의 재합산(평균의 평균 금지). 전 법인 '서비스명으로 묶기' 는 같은 이름 구성원을 합쳐 다시 합산(읽기 전용).
- CPU·메모리는 `corpusage/build.js` 규약(사용률 × 용량 ÷ 용량, 지표마다 따로). VM = 스냅샷 quickStats, 베어메탈 = `bmusage latestUsage()`(`srcOf`, `freshMs` 초과는 stale).
- **영향 호스트** = 구성원 VM 의 `host` 집합. 호스트 행에 그 호스트의 사용률(iDRAC 받침 → vCenter 대체)·부품 장애·**함께 떠받치는 다른 서비스**(역조인).
  부품 장애 열은 **구성원 장애와 영향 호스트 장애를 나눠** 보인다(호스트 장애는 서비스 여럿에 공유되어 열 합이 KPI 와 다르다 — 반증 19). `openFaults()` 는 DB 를 못 열면 `[]` 를 주므로 `partFaultDbStatus()` 로 가용 여부를 따로 보고 못 읽으면 null('—')·KPI '장애 모름 n법인'(반증 10). 엣지 보고분은 담당 agent 의 행만.
- 집계는 `corpusage/build.js` 의 `judgeServer`+`addAgg` 를 **그대로 호출**한다(복제 금지 — 반증 15. 프로토타입 `agg` 는 `noCap`·`stale` 을 세지 않는다). 태그는 `tags/analyze.js tagStateOf·tagsPartialOf` 로 `unchecked`/`partialUnchecked`.
- 백업 = 그 법인 Bareos 원장 `jobDigests()` 를 **`(vcenterId, vmId)`** 로 조인(이름이 아니다 — 같은 이름 VM 이 둘일 수 있다. 반증 11). 법인 `directorState().resultsKnown=false` 면 null('—'), 베어메탈은 해당 없음. Veeam 은 후속.
- 베어메탈 전원은 `getInventory(serverId)?.powerState`(없으면 null — 엣지 보고분은 중앙에 없다) 로 채우고 켜짐 분모에서 뺀다(반증 21).
- `unread`·`stale`·`noCap`·`unchecked` 는 합계에 넣지 않고 따로 센다. 분모 0 은 null('—').

### 운영 큐 세 가지 (이 도구의 핵심 가치 — 미지정을 빨리 0 으로)

| 큐 | 무엇 | 조치 |
|---|---|---|
| **(미지정) 출처별 묶음** | 규칙에 없는 vCenter 폴더(VM n 대) · 라벨 없는 스캔 엔트리(베어메탈 n 대) · 수동 등록 iDRAC · 법인 귀속 없음 | 폴더 → `folderRules` 추가 · 엔트리 → 엔트리 라벨 기록(`scanRanges` 저장 — 다음 스캔부터 자동) · 수동 등록 → 한 대씩 고정 · 법인 없음 → fleet 에서 귀속 먼저 |
| **매핑 안 된 값** | 규칙 값은 있는데 서비스가 없음: 스캔 라벨 'DB' · 태그 값 'Payroll' · (폴더는 미지정 묶음과 같은 항목) | '서비스로 만들기'(루트에 생성 + 규칙/별칭) · '기존 서비스에 연결'(별칭) |
| **검토** | 드리프트(고정 ≠ 자동) · 유령 키(고정이 가리키는 서버 없음) | 자동으로 되돌리기(pin 삭제) · 고정 유지(`reviewed`) · 유령 정리(미리보기 → 삭제) |

### 세 질문(DEV-METHOD ③)

- **이 값을 못 읽으면?** — 구성원은 남고 지표만 '—'. 태그를 못 읽은 vCenter 는 `unchecked`. 저장소·등록부를 못 읽으면 빈 트리를 내리지 않고 503(`registryUnreadable`). 스냅샷에 instanceUuid 가 없는 VM 은 moref 키 + 등급 표지.
- **범위 계정이면?** — 트리는 허용 법인 노드만(서버가 자른다). 수치·큐·구성원 전부 `scopedVcenterIds` 교집합 먼저. 쓰기(폴더·서비스·규칙·고정·속성)는 '조회 밖 404 → 쓰기 밖 403' 한 함수(`servicemap/access.js corpWriteAccess`). 법인 귀속 없는 서버·전 법인 설정은 범위 계정에 없다. `memoJson` + `extraKey: scopeKey(...)`.
- **엣지 위임이면?** — 중앙은 엣지가 push 한 fleet·bmusage·part-fault 요약을 조인만 한다. TTL 초과 법인은 지표·장애를 '—' 로 보이고 배너로 말한다. 엣지 push `service` 필드는 엣지 업그레이드가 필요하므로 구버전 엣지 법인은 스캔 규칙이 비어 미지정 묶음이 '엔트리 없음' 으로 보인다 — 소속 규칙 탭이 버전 단위로 밝힌다.

## 권한 (법인별 관리)

| 계정 | 트리·수치·큐 | 묶음 연결·고정·속성 | 폴더·서비스 만들기·이동·삭제 | 태그 카테고리·이름 규칙 |
|---|---|---|---|---|
| 전체 범위 admin | 전 법인 + 법인 미지정 | 전부 | 전부 | 가능(`fullScopeOnly`) |
| 범위 operator(`writeVcenters` 미설정 = **쓰기 범위 = 조회 범위**, `auth/scope.js:33-38` 기본값) | 허용 법인만 | 허용 법인 전부 · 법인 미지정 서버는 보이지 않음 | 허용 법인 전부 | 403 |
| 쓰기 범위를 좁힌 operator(`writeVcenters` 일부) | 조회 범위 | 쓰기 범위 법인만(조회만 되는 법인은 403 · 버튼 잠금 · `ErrorBox`) | 같음 | 403 |
| viewer | 허용 법인만(`requirePerm('insights')`) | 403 | 403 | 403 |

⚠ 4차 반증 6: 3차 표는 '쓰기 범위 없음 → 403' 이었는데 저장소 규약과 반대다(미설정 = 조회 범위에 쓰기 가능 — `server/CLAUDE.md` "이 기본값을 바꾸면 전 계정이 잠긴다").
'조회만' 계정은 viewer 역할 또는 `writeVcenters` 를 다른 vCenter 로 지정한 계정이다. `corpWriteAccess` 는 `inUserScope → 404`, `inUserWriteScope → 403` 두 함수만 쓴다.
응답의 각 법인 노드에 `writable:true|false` 를 실어 화면이 버튼을 잠근다. 비관리자 판본(`isAdminDetailUser` 아님)에는 스캔 엔트리 **대역(CIDR)·iDRAC 주소를 싣지 않는다**(묶음 제목은 '엔트리 #n' — 반증 13).
**범위가 지정된 계정 판본에는 베어메탈 서비스태그를 싣지 않는다**(5차 R7 · 결정 ⑤ — 통합 서버 인벤토리 `/insights/fleet` 이 범위 계정에 403 인 것과 같은 기준. 전체 범위 계정은 역할과 무관하게 보인다):
`serviceTag` 비움 · 베어메탈 키(`st:`·`fl:`)는 프로세스 HMAC 토큰 · 이름이 서비스태그와 같으면 이름도 가림 · 후보 찾기는 서비스태그를 보지 않음 · 쓰기는 토큰을 원래 키로 되돌리고 원문 베어메탈 키는 받지 않는다.
**정정**: 이 줄은 v2.887 부터 '비관리자 판본은 서비스태그를 싣지 않는다' 라고 적었지만 코드는 그렇게 하지 않았다(반증 R7). 결정 ⑤ 에 따라 기준을 '범위 계정' 으로 바로잡았다.

## API

| 메서드 · 경로 | 권한 | 응답(요지) |
|---|---|---|
| `GET /api/tools/svc-inventory` | `requirePerm('insights')` + scope | `{ corps:[{vcenterId,name,writable,folders,services:[{id,name,path,tier,owner,note}],rules:{folder:n,alias:n},unassigned:n}], services:[{corp,id,members:{vm,bm},hosts:n,on,total,cpu,mem,faults,backup,src:{pin,folder,scan,tag,rule},unread,stale,unchecked,drift}], queues:{unassigned:n,unmapped:n,drift:n,ghost:n}, totals, meta:{snapAt,snapPeriodMs,bmAt,bmPeriodMs,tagsAt,tagRefreshMs,faultsAt,edges:[{agent,state,version}]}, unreadable:[] }` |
| `GET …/members?corp=&service=&folder=&merge=name` | 같음 | `{ items:[{key,keyKind,name,kind,corp,serviceId,src,via,reason,drift,on,cpu,mem,msrc,faults,backup,host,ip}], hosts:[{name,fleetId,vmN,cpu,mem,faults,otherServices:[]}], omitted }` 상한 5,000 |
| `GET …/unassigned?corp=` | 같음 | `{ groups:[{kind:'folder'|'entry'|'manual'|'nocorp',corp,value,range,members:[key…],n}] }` |
| `GET …/unmapped?corp=` | 같음 | `{ items:[{kind:'scan'|'tag',corp,value,n}] }` |
| `GET …/review?corp=` | 같음 | `{ drift:[{key,name,pin:{serviceId,by,at},auto:{serviceId,src,via}}], ghosts:[{key,serviceId,by,at,reason}] }` |
| `GET …/candidates?kind=bm|vm&corp=&unassignedOnly=1&q=` | 같음 + 범위 | 한 대씩 고정용 후보(비관리자 판본은 주소 가림 · 범위 계정 판본은 서비스태그 가림·토큰 키 — R7) |
| `GET /api/tools/svc-inventory.csv` | 같음 + `canCsv` | 구성원 표 · `exportBusy` 1건 |
| `PUT /api/admin/svc-inventory/folder-rules` · `…/aliases` · `…/pins` | admin/operator + `corpWriteAccess` | `{ corp, items:[…] }` ≤ 500 · rev 대조 · 감사. pins 는 법인 불일치 409, 법인 귀속 없는 서버는 fleet-assign 선행(실패 시 되돌림 + `partial`) |
| `POST/PATCH/DELETE …/services` · `…/folders` | 같음 | 이름 유일 · 이동은 같은 법인 · 삭제 전 영향 대수(`?force=1`) · 감사 |
| `PUT …/scan-entry-label` | 같음 | `scanRanges.js` 에 **전용 `setScanRangeLabel(id, service, {datacenterId})`** 를 둔다(반증 7): 존재 확인(없으면 404 — `saveScanRanges` 는 모르는 id 에 새 엔트리를 만든다) · `entry.datacenterId === datacenterOfVcenter(corp)` · `service` 외 필드 불변(비밀번호·대역·agent 는 손대지 않으므로 `secretCarry` 가 비밀을 폐기하지 않는다) · 라벨 128자(`saveScanRanges` 와 같은 상한) · 이미 라벨이 있으면 덮지 않음 · 감사 action `svc-inventory.scan-label` |
| `POST …/review/{revert,keep}` · `POST …/ghosts/prune?dry=1` | 같음 | 드리프트 조치 · 유령 미리보기/삭제 · 감사 |
| `PUT …/settings` | admin · `fullScopeOnly` | `{ tagCategory(법인별), nameRules }` · rev 대조 |

캐시: `memoJson` 30초. `extraKey` = `scopeKey | w<writeKeyOf> | a/u(isAdminDetailUser) | f<fleetRev> | sm<serviceMapRev> | sr<scanRangesMtime> | b<bareosRegistryRev>` — 조회 범위만 키에 넣으면 같은 범위의 viewer 와 operator 가 서로의 `writable`·가림 해제 판본을 캐시로 받는다(반증 8). 큰 집계는 전체 범위 결과를 세대 키로 한 번 만들고 범위·역할별 절단만 따로 캐시한다.

## Screens

1100px 이상은 좌 트리(240px) + 우 내용. 400px 은 세로로 쌓인다(트리 접힘 상태 유지, 표는 `STable minWidth` 래퍼, 페이지 가로 넘침 0 — 프로토타입 실측).

1. **안내 카드** — 파생 호스트 · 판정 순서 · 서비스는 사람이 만든다 · 출처별 묶음 · 드리프트 · 법인별 관리. `BoldText` 규약(백틱 금지).
2. **KPI 5장** — 서비스(등급1 n · 법인 n) · 구성원(VM/베어메탈/영향 호스트) · (미지정) · 매핑 안 된 값 · 검토 필요(드리프트·유령·부품 장애·엣지 오래됨). 클릭하면 그 뷰로.
3. **트리** — 전체 법인 › 법인 › 폴더(빈 폴더 표시) › 서비스(등급 배지 · 구성원 수) · 법인마다 ⚠(미지정) · 맨 아래 ❔ 법인 미지정(전체 범위만). 같은 노드 재클릭 = 접힘/펼침.
4. **내용 헤더** — 브레드크럼 + 뷰 세그먼트(**서비스별 · 미지정 n · 매핑 안 된 값 n · 검토 n · 소속 규칙**). 툴바: 검색 · ＋폴더 · ＋서비스(등급·담당자 포함) · vCenter 폴더 가져오기 · 이동 · ⊕ 한 대씩 추가 · CSV. 인라인 폼 4개. 완료 배너.
5. **서비스별** — (서비스 노드면) **속성 카드**(등급 · 담당자 · 메모 · 저장) → **서비스별 표**(`STable minWidth={1040}`: 서비스 · 등급 · 폴더 · 법인 · VM · 베어메탈 · 호스트(파생) · 켜짐 · CPU · 메모리 · 부품 장애 · 백업 24h · 못 읽음 · 소속 근거(고정n·폴더n·스캔n·태그n)).
   담당자는 서비스명 툴팁과 속성 카드에(열을 줄여 1440px 에서 14열이 다 보인다). 전 법인 뷰에 '서비스명으로 묶기' 체크(법인 열이 'n개 법인'). `(미지정)` 행은 amber, 항상 맨 아래. 행 클릭 → 아래 **구성원 표**(이름·키·vCenter 폴더 / 종류 / 소속 근거(드리프트 표지) / 전원 / CPU / 메모리 / 지표 출처 / 부품 장애 / 백업 / 호스트·IP) + **영향 호스트 표**(호스트 / 이 서비스 VM 수 / CPU / 메모리 / 부품 장애 → 영향 서비스 수 / 함께 떠받치는 서비스).
6. **미지정(출처별 묶음)** — 묶음마다 제목(vCenter 폴더 경로 · 스캔 엔트리 대역 · 수동 등록 · 법인 귀속 없음) + 법인 + 대수 + 조치(서비스 select → '이 폴더를 연결' / '이 엔트리를 연결' / '…서비스로 만들기' · 수동 등록은 '한 대씩 고정' · 법인 없음은 fleet 안내) + 구성원 이름 나열.
7. **매핑 안 된 값** — 출처(스캔 라벨 · 태그 값) · 값 · 법인 · 대수 · 어떻게 생겼나 · 조치('서비스로 만들기' · '기존 서비스에 연결…').
8. **검토** — 드리프트 표(구성원 · 고정된 서비스(누가·언제) · 자동 판정(근거 배지) · 근거 · 자동으로 되돌리기/고정 유지) + 유령 키 표(키 · 고정된 서비스 · 마지막 관측 · 왜 · 정리 버튼).
9. **소속 규칙** — 판정 순서 6단(규칙마다 그 규칙으로 소속된 대수) + 규칙 표(법인 · 폴더 접두/별칭 · → 서비스 · 걸린 VM · 종류).
10. **한 대씩 추가 모달** — 탭(iDRAC 식별 서버 · VM) · 법인 · 미소속만 · 검색 · 표(체크 · 이름 · 키 · 출처(폴더/스캔 엔트리 대역/수동/엣지) · 법인 · 현재 소속) · 대상 서비스 · '고정'. 결과 배너에 드리프트 대수.
11. **각주** — 갱신 시각·주기는 전부 `meta` 값(폴더 규칙은 스냅샷 주기로 반영된다는 문구).

## 파일 (구현 시)

- 서버: `src/servicemap/{store.js, tree.js, resolve.js, build.js, queues.js(unassigned·unmapped·review), candidates.js, access.js, settings.js}` · `src/routes/api/svcInventory.js` · `src/routes/admin/svcInventory.js` ·
  `src/vcenter/soapClient.js`(VM 속성 `config.instanceUuid` 1개 + 스냅샷 `vm.instanceUuid`) · `src/idrac/scanRanges.js`(라벨 쓰기 API 재사용) · `src/agent/fleetPush.js` + `src/central/fleet.js`(엣지 `service` 필드 + 정제 화이트리스트) · `src/toolcats/catalog.js` PRESET(서버·가상화·리포트).
- 웹: `views/tools/SvcInventory.jsx` + `views/tools/svcInventory/{Tree,Queues,AddOneModal,InlineForms,AttrCard}.jsx` · `svcInventoryText.js`(src/reason → 문장) · `views/specialToolsList.js`(키 `svc-inventory`, `aka:['서비스 인벤토리','서비스 맵','service inventory','서비스별 서버']`) · `views/admin/SvcInventorySettings.jsx` · `toolAccess.js`·`taskLabel.js`.
- 테스트: `server/test/svcInvResolve.test.js`(폴더 최장 접두 · 스캔 라벨/별칭 · 태그 선택·unchecked · 이름 규칙 · pin 우선 + drift · 지워진 서비스 pin 무시) · `svcInvBuild.test.js`(가중 합산 = corpusage 같은 입력 같은 출력 · 파생 호스트·역조인 · 폴더 합 = 서비스 합 · 분모 0 null) ·
  `svcInvQueues.test.js`(미지정 묶음 키 · 매핑 안 된 값 · 드리프트·유령) · `svcInvTree.test.js`(SAFE_PATH · 파생 폴더 · 빈 폴더 · 삭제 조건 · 이름 유일 · 상한) · `svcInvAccess.test.js`(404→403 · 409 · fleet-assign 선행/되돌림 · scopeKey · 손상 503 · 법인 미지정은 전체 범위만) ·
  `vmInstanceUuid.test.js`(속성 수집·폴백 등급) · 웹 `svcInventoryText.test.js` · `toolCategories` 프리셋 대조.

## 단계

1. **저장소 + 판정 + 큐 + 평면 서비스 목록**(Opus): store/tree/resolve/build/queues/access + 테스트 + API + instanceUuid 속성 + 엣지 `service`. 화면은 서비스별 표 + 미지정 묶음 + 매핑 안 된 값만(폴더 트리 없이 법인별 평면). 이것만으로 목표 대부분.
2. **트리 + 검토 + 영향 호스트 + 한 대씩 모달 + 속성 카드**(Opus 구현 · Sonnet Chromium).
3. **후속**: 담당자·등급 활용(서비스별 알림 라우팅 `alert-channels` · 일일 리포트 서비스 절) · svcmon 대상 자동 생성 · Veeam 조인 · 전력 열.

예상: 1단계 약 2.5시간 · 2단계 약 2시간 + 검증(verify 약 6분 · Chromium 2회 · CI/릴리스 대기). 30분을 넘기므로 착수 전에 방식(전체 검증/표준/빠르게)을 묻는다.

## 결정 필요 (사용자)

1. 도구 위치 — 독립 도구 `svc-inventory` vs 통합 서버 인벤토리(`fleet`) 안의 탭. 시안은 독립 도구.
2. 법인 관리자 권한 — 기존 `writeVcenters`(쓰기 범위)로 볼지, 별도 권한 키를 만들지. 시안은 전자.
3. iDRAC 스캔 엔트리 라벨을 현장에서 채워 쓰는지(비어 있으면 미지정 묶음에서 '이 엔트리를 연결' 로 채워 가면 된다).
4. 전력 열 포함 여부(`power/total.js buildPowerTotal` 조인) — 시안에는 없다.

## 4차 검토(2026-11-04) — 반증 에이전트 + 직접 대조 결과와 반영

"좀더 검토할 것이 있나 한번 더 검토 부탁해" 에 대한 답. 반증 에이전트(별도 세션, 제 결론을 모른 채 코드 대조 — 원문 22건 + 확인 못 함 6건)와 제가 직접 확인한 것을 합쳤다. **높음 5건은 설계를 바꿨고**, 나머지는 위 본문의 해당 자리에 '반증 n' 표지로 넣었다.

| # | 심각도 | 발견(근거) | 반영 |
|---|---|---|---|
| 1 | 높음 | VM `folder` 는 화면용(`/` 구분 · 'vm'·'Datacenters' 이름 폴더를 어느 깊이에서든 제거 · 루트 'vm') — `vm\ERP` 접두는 한 건도 안 걸린다(`soapClient.js:1891-1900`) | 규칙 입력을 `vmPlacement.folderPath`('/ERP/prod', null) 로. **프로토타입 수정**(루트·vApp 묶음 추가) |
| 2 | 높음 | 스캔 등록 베어메탈은 `classifyFleet()` 의 `vcenterId` 가 빈 값(`scanPoller.js:159` vcenterId '') — 현장 약 500대가 '법인 귀속 없음' 큐로 간다 | 구성원 입력을 `attributeBareMetalFromSnap`(DataCenter 에 vCenter 하나면 귀속) 을 거친 목록으로 |
| 3 | 높음 | 엣지 push 에 iDRAC 주소도 `scanRangeId` 도 없고 엣지는 라벨을 모른다(`fleetPush.js:227-230` 6필드 · `idracScanWorker.js:212` 는 scanRangeId 만 저장) | 엣지가 `service` 가 아니라 **`scanRangeId` + 주소**를 push, 라벨 조인은 중앙. pull 경로는 `SERVER_STR_KEYS` 에 키 추가 |
| 4 | 높음 | 스캔 엔트리의 법인 키는 DataCenter(`datacenterId`), vCenter id 가 아니다(`datacenters.json assign`) | `datacenterOfVcenter` 로 조인 · vCenter 둘 이상이면 `scan-label-ambiguous` |
| 5 | 높음 | 유령 키 판정에 '못 읽은 출처' 차단이 없다 — vCenter 7시간 불통이면 그 법인 고정 전부가 유령으로 보이고 '정리' 가 지운다(v2.783 P-B3 와 같은 사고 유형) | pins 에 `corp` 기록 · 읽지 못한 법인의 고정은 **판정 보류**(`fleetGhostReport` blocked 재사용). **프로토타입 수정**(보류 행·'고정한 사람·시각' 열) |
| 6 | 중간 | 권한 표 '쓰기 범위 없음 → 403' 은 `writeScopedVcenterIds` 기본값(미설정 = 조회 범위에 쓰기)과 반대 | 권한 표 수정 |
| 7 | 중간 | `saveScanRanges` 는 모르는 id 에 새 엔트리를 만들고 기존 게이트는 `adminOnly+fleetOnly` | 전용 `setScanRangeLabel` · 404 · DataCenter 검사 · 128자 · 덮어쓰기 금지 · 감사 action |
| 8 | 중간 | `memoJson` 키에 쓰기 범위·관리자 판본·Bareos 리비전이 없어 같은 범위의 다른 계정이 서로의 판본을 받는다 | 캐시 키 확장 |
| 9 | 중간 | 프로토타입을 그대로 옮기면 요청마다 구성원 × 규칙 × 노드 재판정(6,400 × 14,000 비교) | 법인별 규칙 Map · 세대당 판정 1회 · 폴더 합산 · '판정 호출 수 = 구성원 수' 테스트 |
| 10 | 중간 | `openFaults()` 는 DB 를 못 열면 `[]` — 장애 0 과 모름을 구분 못 함 | `partFaultDbStatus()` 로 null('—') · KPI '장애 모름' |
| 11 | 중간 | Bareos 조인은 이름이 아니라 `(vcenterId, vmId)` — 같은 이름 VM 둘이면 오판 · `resultsKnown` 규약 있음 | 조인 키 변경 · null 상태 · 베어메탈 해당 없음 |
| 12 | 중간 | mtime+size 재읽기와 디바운스 배치를 섞으면 쓰기 창에서 변경 유실 · 내용 해시 rev 는 두 요청이 같은 값 | svcmon 식 하나(메모리 진실 · 단조 rev · flush 결과 응답) |
| 13 | 중간 | 범위 계정(viewer 포함)에게 스캔 엔트리 대역(CIDR)이 묶음 제목으로 노출 — 기존엔 `adminOnly+fleetOnly` 에서만 | 비관리자 판본은 '엔트리 #n' · 주소·서비스태그 가림 |
| 14 | 중간 | '중첩 수량자 금지' 는 ReDoS 를 못 막는다(`(a|a)*b`) · 128자 상한도 지수 역추적을 못 막는다 | 이름 규칙을 접두/접미/포함/글로브 4종으로 |
| 15 | 중간 | 프로토타입 `agg` 는 `stale`·`noCap`·`unchecked` 를 세지 않는다(`corpusage addAgg` 와 다름) | 집계는 `judgeServer`+`addAgg` **같은 함수 호출** |
| 16 | 중간 | 고정 뒤 구성원 법인이 바뀌어도 판정이 그대로 따른다(A 서비스에 B 법인 서버) | pins `corp` 기록 · 불일치는 무시 + 검토 큐 `pin-corp-mismatch` |
| 17 | 낮음 | `instanceUuid` 는 vCenter 안에서만 유일(API 정의) · 중앙 정제 화이트리스트 미등재 | 키 `iu:<vcenterId>:<instanceUuid>` · `INV_STR_ONLY_KEYS` 등재 |
| 18 | 낮음 | `service-map.json` 은 CONFIG_DIR `*.json` 이라 백업·복원에 **자동 포함**(3차 README 의 '등록 필요' 는 제 오판) — 다만 pins 쓰기마다 변경 감시 백업이 돈다 | pins 파일 분리 + `CHANGE_WATCH_EXCLUDE` |
| 19 | 낮음 | 파생 호스트 장애가 서비스 행마다 더해져 열 합 > KPI | 구성원 장애 / 호스트 장애(공유) 분리. **프로토타입 수정** |
| 20 | 낮음 | 묶기·별칭·서비스명의 대소문자 규칙이 제각각 | 전부 소문자 비교 한 함수. **프로토타입 수정** |
| 21 | 낮음 | 베어메탈 '전원' 의 근거가 분류 출력에 없다(프로토타입 `on:true` 고정) | `invCache.powerState`, 없으면 null · 분모 제외. **프로토타입 수정**(엣지 보고분 '—') |
| 22 | 낮음 | 엣지 `service` 64자 vs 라벨 128자 불일치 | 3번으로 필드 자체가 사라짐 |
| 23 | 낮음(직접) | KPI '검토 필요' 숫자(드리프트+유령)와 부제(부품 장애 포함) 불일치 | **프로토타입 수정** |
| 24 | 낮음(직접) | 28개 법인을 트리에 전부 펼치면 길다 | 첫 법인만 펼친 채 시작 + 트리 검색. **프로토타입 수정** |
| 25 | 낮음(직접) | 고정 == 자동 판정인 '불필요한 고정' 이 쌓인다 | 검토 탭에 '불필요한 고정 n' 목록(되돌리기 일괄) — 구현 시 |
| 26 | 낮음(직접) | 태그 카테고리를 법인별 필드로 두면 전역 `tag-policy.json` 과 두 벌 | 이름은 전역 하나, 법인별은 `tagEnabled` 만 |

반증이 **확인하지 못한 것**(원문 그대로): vSphere 실환경에서 `config.instanceUuid` 의 vCenter 간 유일성·재등록 시 보존 여부 · `invCache.getInventory` 가 엣지 보고 서버에 주는 값 · `bmusage latestUsage()` 키가 서비스태그 없는 엣지 서버에서 중앙 키와 어긋나는 문제(집계를 같은 함수로 쓰면 자동으로 따라온다) · 태그 카테고리 cardinality MULTIPLE 처리(설계: 첫 태그 + `multi:true`) · 한 DataCenter 안 스캔 라벨 중복(코드가 막지 않음).

## 정직 기록 — 확인하지 못한 것

- 실제 vCenter 의 VM 폴더 체계가 서비스 단위로 나뉘어 있는지(목 데이터로는 알 수 없다 — 아니라면 폴더 규칙 대신 이름 규칙·고정이 주 경로가 된다).
- `bareos/vmView.js` 가 '최근 24h 잡 결과' 를 VM 단위로 주는지는 머리말만 봤다.
- iDRAC 전원 제어(원격 리셋)는 소스에서 찾지 못했다 — '관리' 를 전원 제어까지로 본다면 별도 설계다.
- `classifyFleet()` 가 중앙 등록부에 없는 엣지 보고 서버의 iDRAC 주소를 싣는지 확인하지 않았다(없으면 모달 후보의 주소는 '—').
- `config.instanceUuid` 속성 추가가 수집 시간에 미치는 영향은 측정하지 않았다(속성 1개, VM 당 수십 바이트 — 추정).
- 프로토타입의 합산식·판정 코어는 각 모듈 머리말 규약을 옮긴 것이고 그 모듈 코드와 같은 입력으로 대조하지는 않았다 — 구현 테스트가 대조한다.

## 서비스별(전 법인) 축 — 사용자 아이디어(2026-11-04) · 두 결정마다 시안 A/B

> "법인별로 DB 라는 서비스가 있고 그 서비스에 속한 인프라 자원들이 있는데, 전체 법인에서 특정 서비스에 대해서만 보는 화면 — 지금이 법인별 인프라 뷰라면,
> 전체 법인 뷰에서 서비스에 투입된 인프라 자원을 한눈에 보는 기능." 같은 저장소·판정 코어·집계 함수를 **서비스 → 법인 → 구성원**으로 돌려 보는 두 번째 축이다. 새 수집·새 저장 구조 없음.
> 프로토타입 상단의 축 전환 **[법인별 인프라] ↔ [서비스별(전 법인)]** 으로 들어가고, 안에서 두 결정의 A/B 를 토글로 비교한다. 3차의 '서비스명으로 묶기' 토글은 이 축으로 대체했다.

### 결정 1 — 서비스의 전역 정체성

| | A · 카탈로그 + globalId (권장) | B · 이름 일치 |
|---|---|---|
| 모양 | 전체 범위 관리자가 전역 서비스(`globals:[{id,name,tier,owner,note}]`)를 만들고, 법인 서비스에 `globalId` 를 붙인다. 이름이 같으면 자동 제안, 다르면 사람이 연결('DB-Oracle'·'Database' → 'DB'). 연결 없는 법인 서비스는 '그 법인에만 있는 서비스' 로 따로 | 법인 서비스 이름(대소문자 무시)이 같으면 같은 서비스 |
| 장점 | 본사가 표준 이름을 정하고 법인은 자기 이름을 쓴다 · 전역 담당자·등급을 둘 수 있다 · 이름이 달라도 한 서비스 | 설정 0 · 즉시 동작 |
| 단점 | 연결 작업 한 번(법인 28 × 서비스 수십 = 수백 건 — 자동 제안으로 대부분) | 'DB'·'DB-Oracle'·'Database' 가 세 조각(프로토타입 B 모드에서 실제로 그렇게 보인다) · 전역 속성 둘 곳 없음 |
| 범위 계정 | 자기 법인에 있는 전역 서비스만 보이고 자기 법인 열만 | 같음 |

### 결정 2 — 서비스별 축의 첫 화면

| | A · 커버리지 매트릭스 (권장) | B · 전역 서비스 목록 |
|---|---|---|
| 모양 | 행 = 전역 서비스, 열 = 법인(지역별 머리글), 칸 = 구성원 수(붉은 배지 = 열린 부품 장애, '?' = 엣지 보고 오래됨, '–' = 없음). 칸 클릭 → 그 서비스·그 법인의 구성원 | 서비스 · 등급 · 전역 담당자 · 법인 수 · VM · 베어메탈 · 호스트 · vCPU · 메모리 GB · 스토리지 GB · BM 코어 · 장애 · 백업 실패 · 못 읽음(`STable`) |
| 답하는 질문 | "DB 가 없는 법인은?", "ERP 가 가장 큰 법인은?", "장애가 어디에?" 를 한눈에 | "전사에서 가장 많이 투입된 서비스는?" 정렬로 |
| 폭 | 28개 법인이면 가로 스크롤 — 지역 머리글 클릭으로 접는다(구현) | 1440px 에 14열이 들어간다(프로토타입 실측) |

둘 다 '한눈에' 의 다른 면을 답하므로 **첫 화면은 A, B 는 같은 축의 토글**로 두는 것을 권한다(프로토타입이 그렇게 되어 있다).

### 공통 — 서비스 하나를 고르면

- KPI 7장: 법인 n · 구성원(VM/베어메탈/영향 호스트) · **vCPU 합 · 메모리 GB 합 · 스토리지 GB 합**(= '투입된 자원' — 할당 합계. VM `cpuCount`·`memMB`·`storageGB` + 베어메탈 코어·메모리) · 장애·백업 실패 · **제외**(못 읽음 n대 · 엣지 오래됨 n법인).
- **법인별 투입 자원 표**(`STable minWidth={1040}`): 법인(툴팁 지역) · 법인 서비스명(전역 이름과 다르면 '연결' 배지) · 담당자 · VM · 베어메탈 · 호스트 · vCPU · 메모리 GB · 스토리지 GB · CPU/메모리(가중) · 부품 장애 · 백업 24h · 못 읽음. 엣지 보고가 오래된 법인은 사용률·장애가 '—'. 행 클릭 → 그 법인의 구성원 표 + 영향 호스트 표(법인별 축과 같은 부품).
- 할당 합계에는 못 읽은 서버도 들어간다(할당은 스냅샷 값) — 사용률 합산에서만 빠진다. 이 차이를 각주가 말한다.

### 데이터 모델·API 추가

- `service-map.json` 에 `globals:[{id,name,tier,owner,note}]`, 법인 `services[].globalId`(선택). 전역 서비스 CRUD 는 `fullScopeOnly`. 전역 삭제 시 법인 서비스의 `globalId` 만 비운다(법인 서비스는 남는다).
- `GET /api/tools/svc-inventory/global?mode=catalog|name` → `{ services:[{key,name,tier,owner,corps:[...],members:{vm,bm},hosts,alloc:{vcpu,memGB,storageGB,bmCores},cpu,mem,faults,bkFail,unread,stale}], local:[{serviceId,corp,name}], matrix:{corps:[...],cells:{[key]:{[corp]:{n,faults,stale}}}} }` · `…/global/:key?corp=` → 법인별 표 + 구성원·호스트 · `…/global.csv`. 모두 `scopedVcenterIds` 교집합 먼저 + `memoJson`/`scopeKey`.
- `PUT /api/admin/svc-inventory/globals` · `PUT …/services/:id/global`(법인 관리자도 자기 법인 서비스의 연결은 바꿀 수 있다 — 전역 서비스 생성은 전체 범위만).
- 테스트: `svcInvGlobal.test.js`(이름 일치 vs globalId 묶음 · 할당 합계 = 구성원 합 · 매트릭스 셀 = 법인별 표 행 · 범위 계정 열 절단 · stale 법인 '?'/'—').

### 결정 필요(추가)

5. 전역 정체성 A(카탈로그) / B(이름 일치) — 시안은 둘 다, 권장 A.
6. 첫 화면 A(매트릭스) / B(목록) — 시안은 둘 다, 권장 A + B 토글.

## 구현(v2.887) — 시안과 달라진 점

결정: 전역 정체성 **A(카탈로그 globalId)** · 첫 화면 **A(커버리지 매트릭스) + 목록 토글** · 독립 도구 `svc-inventory` · 법인 관리자 = 기존 쓰기 범위(writeVcenters) · 전력 열 없음.

- **파일을 줄였다**: 서버는 `servicemap/{store,resolve,build,ops}.js` 네 개(tree·queues·candidates·access 는 build 와 라우트에 합침) + `routes/api/svcInventory.js` 하나. 별도 admin 라우터·설정 화면은 만들지 않았다.
  전역 서비스 추가·수정·삭제와 태그 카테고리는 도구 안(왼쪽 '전역 서비스' · 소속 규칙 탭)에서 **전체 범위 관리자에게만** 열린다. 쓰기는 `POST /tools/svc-inventory/op` 한 경로에 연산 이름(`service.add`·`pins.set`·`global.add` …)으로 보낸다.
- **API 를 합쳤다**: 전역 축 데이터(`global: {globals, cells, unlinked}`)와 법인별 큐 수(`queuesByCorp`)를 본 응답 `GET /tools/svc-inventory` 에 싣는다(별도 `/global` 없음). 구성원·큐·후보는 `…/members`·`…/queues`·`…/candidates`, CSV 는 `…/svc-inventory.csv` 하나.
- **태그 카테고리**는 별도 설정 파일이 아니라 `service-map.json` 의 `settings.tagCategory`. **이름 규칙은 법인별**(전역 아님).
- **법인 없는 구성원은 고정할 수 없다** — 법인 귀속은 통합 서버 인벤토리에서 먼저 정한다(범위 계정에 법인 미지정 구성원을 싣지 않는 규칙과 맞춘다).
- **엣지 fleet push 는 `scanRangeId` 만** 싣는다(라벨 원문 `service` 가 아니라 중앙 스캔 엔트리 id — 라벨은 중앙 등록부에서 읽는다). 중앙 정제 화이트리스트에도 넣었다.
- **이름 일치(B)는 만들지 않았다** — 대신 전역에 연결 안 된 법인 서비스 목록에서 이름이 같은 전역을 '제안' 으로 보여 주고 사람이 연결한다.
- **화면(1440px 실측으로 조정)**: 좌측 메뉴를 편 1440px 에서 표 열이 가로 스크롤 뒤로 숨지 않게 사용률을 CPU·MEM 한 칸, 구성원을 'VM n · BM n / 호스트 · 켜짐' 한 칸으로 합쳤다.
  매트릭스는 법인 수·합계 열을 등급 바로 뒤에 두고 서비스명 열을 붙잡는다(28법인이면 가로 스크롤). 법인을 고르면 탭 숫자도 그 법인 기준이다.
- 테스트: 시안의 여섯 파일 대신 `server/test/svcInventory2887.test.js` 18건 + 웹 `svcInventoryText.test.js` 5건.

## 5차 검토(2026-11-05) — 구현본(v2.887.0) 재검토: 메인 직접 대조 + 반증 1인

"검토 결과 나오면 반영해서 시안 보여줘"(검토 규모 '표준' 선택). 대상은 **구현된 화면·판정**(4차 검토는 시안 단계라 이미 반영됨 — 같은 지적은 뺐다).
코드 근거는 `파일:줄`, 화면 근거는 2026-11-05 재촬영 스크린샷(1440/400, 콘솔 오류 0 · 가로 넘침 0). 반영 시안은 `review5.dc.html`(아티팩트 링크는 PR noainred/The.DVC#911 본문).

### 메인 직접 대조(확정/추정 표시)

| # | 축 | 심각도 | 확정 | 발견(근거) | 제안 |
|---|---|---|---|---|---|
| M1 | 화면·집계 | 중간 | 확정 | **백업 24h 가 Bareos 를 쓰지 않는 법인에도 '잡 없음 N'** — `backupMeta.used` 가 함대 전체(`jobDigests().length`) 기준(`routes/api/svcInventory.js:124-141`). 스크린샷 d-corp: ap-northeast 4개 서비스 전부 '잡 없음'. 법인·vCenter·Bareos 1:1 규칙과 어긋난다 | `bareos/settings.js sites[].vcenterId` 로 **법인별** Director 유무를 보고, 없는 법인의 VM 은 `undefined`(화면 '해당 없음') · 법인 행·전역 칸도 같은 기준 |
| M2 | 운영 | 중간 | 확정 | **'새로고침' 이 입력을 다시 읽지 않는다** — `gather` 캐시 키 = 스냅샷 `generatedAt` + 태그 카테고리(`:77-83`). 등록부 법인 귀속 변경·iDRAC 화면에서 바꾼 스캔 라벨·부품 장애·Bareos 원장은 **다음 스냅샷 세대까지** 옛값(이 화면의 `scan.label` 만 `_inputRev` 로 넘긴다). memoJson 12초 | 새로고침 → `fresh=1`(쓰기 계정 · 프로세스당 30초 1회 상한)로 gather 무효화 · 응답 `meta.inputsAt` 을 화면 하단에 '입력 읽은 시각' 으로 |
| M3 | 운영 큐 | 중간 | 확정(정정) | **'불필요한 고정(redundant)' 을 정리할 수단이 없다** — ~~서버만 센다 · 검토 탭에 없다~~ **정정(2026-11-05 1차 구현 중)**: 검토 탭 맨 아래 회색 한 줄로 개수는 나왔다(`Queues.jsx:178`). 없는 것은 **정리 동작과 법인 필터(R9)** 다. 고정이 쌓이면 드리프트 원천이 된다 | 검토 탭에 '불필요한 고정 N — 자동 판정과 같다' 카드 + **한 번에 지우기**(`pins.clear keys`) · 큐 응답 `redundant` 에 `corp` 필터 |
| M4 | 판정 | 낮음 | 확정 | **이름 규칙은 등록 순 첫 일치**(`servicemap/resolve.js:46-48`, `ops.js namerule.add` 는 끝에 추가) — 'erp-' 와 'erp-db-' 를 둘 다 두면 등록 순서가 결과를 정한다 | 폴더 규칙처럼 **값 길이 내림차순**(긴 값 우선)으로 색인 + 소속 규칙 표에 '적용 순서' 열 |
| M5 | 판정 | 낮음 | 확정 | **태그 2개 이상(multi)은 첫 값만** 쓰고 표시가 없다(`resolve.js:63-69` 의 `multi` 가 `memberRow` 에 안 실린다) | 구성원 행에 '태그 2+' 표지(툴팁에 값 전부) · 검토 탭 소계(선택) |
| M6 | 범위·운영 | 낮음 | 확정 | **후보(`candidates`)·CSV 경로에 손상 저장소 503 가드가 없다**(`:370-383`·`:386-408` — `members`·`queues` 는 `:315`·`:352` 에 있다). 손상 시 빈 트리 기준으로 전부 '미지정' 인 CSV 가 나간다 | 두 경로에 `storeLoadError()` → 503 |
| M7 | 화면 | 중간 | 확정 | **미지정 구성원의 '왜' 가 배지 툴팁에만**(`svcInventory/parts.jsx:88 title`) — (미지정) 구성원 표에서 마우스를 올려야 이유가 보인다 | (미지정) 구성원 표에 '이유' 열(`REASON_TEXT`) — 미지정 묶음 제목과 같은 문구로 |
| M8 | 화면 | 중간 | 확정 | **서비스별 현황 표·트리에 검색/필터가 없다** — 28법인이면 '전체 법인' 표가 수백 행(`SvcInventory.jsx` 에 입력칸 없음 · 3차 시안의 검색칸이 구현에서 빠졌다) | 표 위 검색칸(서비스·폴더·담당자·법인) + '등급 1만'·'담당자 미지정만' 토글 · 트리 필터(법인·서비스명) |
| M9 | 화면 | 낮음 | 추정(설계 선택) | 매트릭스 칸이 구성원 수·장애뿐이라 법인 간 **사용률·할당 비교가 안 된다**(`GlobalAxis.jsx MatrixCell`) · 28열이면 1440px 에 12열쯤 보인다 | 칸 모드 토글(구성원 수 · 부품 장애 · CPU 가중 · vCPU 할당) · 지역 머리글 접기(지역 합계 칸) |
| M10 | 성능 | 중간 | 확정(반증 R5 실측) | `members`·`queues`·`candidates` 가 **호출마다 `buildInventory` 전체 재계산**(`:254-261` memo 없음) · 후보는 키 입력(250ms)마다. 반증 벤치: 6,500대 77ms · pins 깊은 복사 114ms · 요청당 80~230ms 블로킹 | `inventoryFor` 결과를 (스냅샷 세대 · rev · inputRev · 범위 · 관리자) 키로 12초 memo · 읽기 경로는 pins 동결 참조 |
| M11 | 화면 | 낮음 | 확정 | CSV 에 **전역 서비스·등급·담당자 열이 없다**(`:394`) | 열 추가 |

확인했지만 문제 없음(메인): 폴더 접두 끝 '/' 제거(`store.js:70-78`) · 조회 밖 404 → 쓰기 밖 403 순서(`:234-239`) · 응답 캐시 키에 범위·쓰기 범위·관리자·rev·inputRev(`:282`) · 비관리자 CIDR·주소형 이름 가림이 큐·후보·구성원·CSV 전부에(`maskName`) · 판정은 구성원당 1회·결과 공유(`build.js:79-80`) · 유령 '판정 보류'(4차 반증 5) · 고정은 살아 있는 같은 법인 구성원만(`:472`) · 1440/400 재촬영 오류 0·넘침 0 · 범위 계정 2법인 화면(2026-11-04 확인).

### 반증 에이전트(5축 · 별도 세션, 제 결론을 모른 채 코드·실행 대조 — 19건 + 문제 없음 18건)

메인 재확인 열은 제가 코드로 다시 본 결과다(실행 재현은 에이전트 것). 번호 R. M 과 겹치는 것은 괄호에 적었다.

| # | 축 | 심각도 | 확정 | 발견(근거) | 제안 | 메인 재확인 |
|---|---|---|---|---|---|---|
| R1 | 운영 | **높음** | 확정(재현) | **고정(pins) 한 번마다 '설정 변경' 자동 백업 아카이브가 생긴다** — `backup/service.js:186 CHANGE_WATCH_EXCLUDE` 에 `service-map-pins.json` 이 없다(pins 파일을 나눈 목적이 코드에 없다). 재현: `pins.set` 1건 → 15초 뒤 `portal-backup-…-change.json.gz` 939KB, `pins.clear` → 또 1개 | `CHANGE_WATCH_EXCLUDE` 에 추가(번들에는 그대로) + 지문 불변 테스트 | 코드 확인 — 목록에 없음. 한 대씩 고정 10번이면 자동 사유 보관 슬롯(10)이 고정 백업으로 찬다(v2.590 P1 과 같은 사고 유형) |
| R2 | 범위·운영 | **높음** | 확정(재현) | **지워진 vCenter 의 법인 항목·고정이 트리·검토 큐에 남고 어떤 연산으로도 못 지운다** — `build.js:97` corpIds = map.corps 키 ∪ 구성원 법인(스냅샷 없어도 법인 행) · `writableOf` 는 쓰기 범위만 보는데 모든 쓰기는 `corpWriteAccess` 가 스냅샷에 없으면 404. 재현: `vc-gone` 법인 + 고정 → `writable:true` · `ghosts:1` · `service.remove`·`ghosts.prune` 404 | 법인 행에 '등록 해제된 vCenter' 표지 + 버튼 잠금 · 전체 범위 관리자 전용 `corp.purge`(확인창) | 코드 확인 — `:97`·`:236` 일치. KPI '검토 필요' 가 영원히 붉다 |
| R3 | 판정 | 중간 | 확정(실행) | **서비스 개명 시 스캔 라벨·태그 값 소속이 조용히 끊긴다** — `resolve.js:81·65` 는 서비스명·별칭으로 찾고 `ops.js service.update` 는 이름만 바꾼다. 라벨 'DB' 로 소속된 BM 이 'DB'→'Database' 뒤 `scan-label-unmapped` | 개명 시 옛 이름을 scan·tag 별칭으로 자동 추가, 또는 '영향 n대' 확인창 | 코드 확인 — `ops.js:49-52` 이름만 교체 |
| R4 | 판정 | 중간 | 확정(실행) | **별칭 값이 다른 서비스 이름과 같으면 별칭이 조용히 무시된다** — `resolve.js:81-84` 서비스명 조회 우선 · `alias.add`·`service.add/update` 에 충돌 검사 없음 | 양쪽에서 '별칭 값 ↔ 서비스명' 충돌 409 | 코드 흐름 일치 |
| R5 | 성능 | 중간 | 확정(실측) | `/members`·`/queues`·`/candidates`·CSV 는 요청마다 전체 판정·집계 + pins 깊은 복사. 벤치(6,500 구성원·658 호스트·28 법인): buildInventory 중앙값 77ms(pins 5만이면 112ms) · getPins 복사 114ms · 화면은 쓰기마다 3요청 → **요청당 80~230ms 이벤트 루프 블로킹** | (snap 세대·rev·inputRev·범위) 키로 12초 memo · 읽기 경로는 동결 참조 | = M10(추정 → 확정으로 올린다) |
| R6 | 운영·판정 | 중간 | 확정(코드) | **수집 서버(pull) 경로 베어메탈은 스캔 엔트리를 영원히 못 찾는다** — `svcInventory.js:208` 은 edge 가 아니면 중앙 등록부만 보는데 원격 서버는 `source:'remote'` · `collector/remoteInventory.js:198 SERVER_STR_KEYS` 에 `scanRangeId` 없음(README §판정 2 가 예고한 변경 누락) | `SERVER_STR_KEYS` + 수집기 push 에 `scanRangeId` · 원격은 그 값으로 조인 · 임시로 reason 분리 | 코드 확인 — 키 목록에 없음. 수집 서버 법인의 BM 전부가 '묶을 출처 없음' 으로 오분류 |
| R7 | 범위 | 중간 | 확정(재현) | **범위 계정에 베어메탈 서비스태그가 그대로 간다**(키 `st:<태그>` · `serviceTag` · 후보 · 파생 호스트) — README §권한 '서비스태그를 싣지 않는다' 와 `servicemap/CLAUDE.md`(CIDR·주소 이름만) 가 다르다. 같은 계정에 `/insights/fleet` 은 403 | 결정 후 한쪽으로: 가릴 거면 키를 해시로, 아니면 README 수정 | 두 문서 불일치 확인 — **결정 필요 ⑤** |
| R8 | 판정 | 중간 | 확정(실행) | **'고정 유지(reviewed)' 가 제3의 서비스로 바뀐 새 드리프트도 영원히 숨긴다** — `resolve.js:105` `drift = differs && !pin.reviewed`(검토 시점의 자동 판정을 저장하지 않음). 문구 '같은 드리프트는 다시 묻지 않습니다' 와 다르다 | `reviewedAuto` 저장 · `drift = differs && reviewedAuto !== auto.serviceId` | 코드 확인 — 3차 판단 5('조용히 이기지 않는다') 위반 |
| R9 | 범위·화면 | 낮음 | 확정(재현) | `queues.redundant` 에 법인 필터 없음(`:363`) | 법인별 필터 | = M3 |
| R10 | 운영 | 낮음 | 확정(코드) | 유령 '판정 보류' 에 시한이 없다(루트 규약 '보류에는 시한') · `bmBlocked` 는 출처 하나만 막혀도 전 법인 BM 고정 보류 | 보류 시작 시각·출처 표시 · 관리자 `includeHeld` · bmBlocked 법인별 | 메인은 4차 반증 5 반영으로 봤으나 '시한 없음' 지적은 맞다 |
| R11 | 화면·운영 | 낮음 | 확정(코드) | 유령 정리 버튼이 확인창·미리보기 없이 즉시 삭제(`dry:true` API 미사용) | dry 결과로 확인창 | 코드 확인 |
| R12 | 판정 | 낮음 | 확정(실행) | 폴더 규칙 접두 대소문자 구분(머리말 '전부 소문자' 와 다름) · `/ERP`·`/erp` 둘 다 저장됨 | 통일 또는 머리말 정정 | vSphere 폴더명은 대소문자를 구분하므로 '구분' 이 맞고 머리말을 고친다 |
| R13 | 판정 | 낮음 | 확정(실행) | 이름 규칙 입력 순서 승 — 먼저 넣은 '포함' 이 뒤의 '접두' 를 가린다 | 접두·접미 > 포함, 긴 값 우선 | = M4(정렬 규칙에 '종류' 우선순위 추가) |
| R14 | 판정 | 낮음 | 확정(실행) | 태그 여럿이면 첫 태그만 · `multi` 표지 없음 | 서비스에 걸리는 태그 선택 + 모호 표시 | = M5(판정을 '서비스에 걸리는 태그 우선' 으로) |
| R15 | 판정 | 낮음 | 추정 | 키 등급 전환(`vm:`→`iu:` · `fl:`→`st:`)이 옛 고정을 '정리 대상 유령' 으로 만든다(엣지 업그레이드 · 서비스태그 뒤늦은 읽힘) | 등급 간 승계 또는 보류 사유 `key-upgraded` | 코드상 맞다(실제 업그레이드 재현 없음) |
| R16 | 화면 | 낮음 | 확정(스크린샷) | 서비스 노드 선택 시 KPI 가 서비스 기준(1·22)과 법인 기준(미지정 115·검토 1)을 섞는다 | KPI meta 에 '법인 기준' | 스크린샷 일치 |
| R17 | 화면 | 낮음 | 확정(코드) | '검토 필요' 수에 mismatch 포함인데 부제는 드리프트·유령만 · 503 화면 '초기화' 버튼이 `canReset` 무관하게 보임 | meta 보강 · `canReset` 조건 | 코드 확인 |
| R18 | 운영 | 낮음 | 확정(코드) | 엣지 `scanRangeId` 가 중앙 등록부에 없을 때 '엣지 구버전' 으로 뭉뚱그림 · nocorp 묶음에 사유 미표시 | reason 분리 · 사유 싣기 | 코드 확인 |
| R19 | 운영 | 낮음 | 확정(코드) | CSV 백업 열이 영문 코드 · 드리프트·키 등급 열 없음 | 화면 문구표 재사용 | = M11 에 합침 |

확인했지만 문제 없음(반증 18건 요지): 폴더 경계·최장 접두 · 범위 밖 서비스 id 우회 404 · 조회 전용 법인 쓰기 403 · `FLEET_OPS` 게이트 · 입력 상한 서버 강제(이름 65·경로 11단계·keys 501 … 전부 400) · 고정은 살아 있는 같은 법인만 · createLinked 원자성 · remove 연쇄 · 캐시 키 · 손상 503 · 집계 = corpusage · 유령 보류 · 비관리자 가림 4경로 · 폴링 없음·늦은 응답 폐기 · 스크린샷 KPI/탭 일치 · 감사 로그 요지 · 성능 상한 · 엣지 화이트리스트 · 묶음 연결 뒤 갱신.
확인하지 못한 것: R15 실제 엣지 업그레이드 · 데모 계정 판본 · 스캔 엔트리 라벨 화면 흐름(목 데이터에 엔트리 없음).

### 결정 필요(5차)

① M9 매트릭스 칸 모드 토글 ② M2 '입력 다시 읽기' 대상(쓰기 계정 전부 vs 전체 범위 관리자) ③ M4·R13 이름 규칙 정렬 변경(기존 규칙 결과가 바뀔 수 있음 — 릴리스 노트 고지) ④ M3 불필요한 고정 자동 정리 여부(권장: 버튼) ⑤ R7 범위 계정에 서비스태그를 가릴지(통합 서버 인벤토리와 같은 기준으로 가림 권장 — 키는 해시) ⑥ R3 개명 시 옛 이름 별칭 자동 생성 vs 확인창(권장: 확인창 + 기본 '별칭 남김') ⑦ R2 지워진 법인 항목 정리 권한(권장: 전체 범위 관리자 · 손상 초기화와 같은 등급).

구현 순서(제안): 1차 = R1·R2·R8·R3·R4·M1·M6 + M3·R9(서버 작음 · 사고 방지) → 2차 = M2·R6·R5/M10(입력·수집기·memo) → 3차 = 화면(M7·M8·M9·R16·R17·R11) · 판정 정렬(M4·R13·R14 — 변이 검증).

**사용자 결정(2026-11-05)**: "권장안대로 전부 가고, 1차부터 구현 시작해줘" — ①~⑦ 모두 권장안. 검증 '표준 + 반증 1인'.

### 1차 반영(v2.890.0) — 무엇을 어떻게

| # | 반영 |
|---|---|
| R1 | `backup/service.js CHANGE_WATCH_EXCLUDE` 에 `service-map-pins.json`(번들·복원은 그대로) |
| R8 | `pins.review` 가 그 순간 자동 판정을 `reviewedAuto` 로 저장 · `drift = differs && !(reviewed ∧ reviewedAuto = 지금 자동 판정)` · 화면 '바뀜 X → Y' 표지. **옛 검토 표지(reviewedAuto 없음)는 업그레이드 뒤 한 번 다시 드리프트로 나온다**(모르는 것을 같다고 보지 않는다 — 릴리스 노트 고지) |
| R2 | 스냅샷에 없는 법인 = `orphan`(트리 '등록 해제' 표지 · 쓰기 버튼 잠금) · 그 법인 고정은 `orphaned`(유령과 분리) · 전체 범위 관리자 `corp.purge`(개수 미리보기 → 지우기 · 등록된 vCenter·빈 스냅샷 거부) — 결정 ⑦ |
| R3 | 서비스 행에 `stat.byName{scan,tag}`(이름으로 걸린 대수) · 개명 시 화면이 영향 대수를 보이고 '별칭 남기고 저장'(기본)·'별칭 없이 저장'·취소 · 서버 `keepAlias` — 결정 ⑥ |
| R4 | `alias.add` 값 = 다른 서비스 이름 → 409(자기 이름이면 만들지 않음) · `service.add/update` 이름 = 다른 서비스 별칭 → 409 · '서비스로 만들기' 는 별칭 없이 이름으로 건다 |
| M1 | 백업 칸 = 법인 Director 매핑(`bareos.json sites`) 기준 · 매핑 없는 법인 VM '해당 없음'(`stat.backup.na`) · Bareos 설정을 못 읽으면 '모름' · CSV '해당 없음' |
| M6 | `/candidates` · CSV 에 손상 저장소 503 |
| M3·R9 | 큐 응답 `redundant` = 고른 법인 것만 `{n, items}` · 검토 탭 카드 + 법인별 '불필요한 고정 n건 지우기'(사람이 누름 — 결정 ④) |

회귀 `server/test/svcInventoryReview5.test.js` 10건(수정 전 코드에서 10/10 실패 · 지금 10/10 통과 — A/B). 기존 `svcInventory2887` 의 '검토하면 해제' 단언 한 줄을 새 규칙으로 고쳤다.

**1차 반영 검증(표준 + 반증 1인)에서 더 고친 것** — Chromium 재판독 4건 + 반증 10건(높음 0 · 중간 4 · 낮음 6, 다른 2건은 재판독과 겹침):

| # | 발견 | 고침 |
|---|---|---|
| 반증 1 | '등록 해제' 를 스냅샷만으로 판단 — 등록 직후(스냅샷 갱신 전 약 16초 실측)·mock 데이터 소스에서 등록된 vCenter 의 법인 항목이 정리로 지워졌다(재현) | 스냅샷 ∪ 등록부(vcenters.json)에 없을 때만 · 어느 쪽이든 비었거나 못 읽으면 판단 안 함 · purge 409 |
| 반증 2 | bareos.json 손상이 '해당 없음' 으로 보였다(`loadSettings` 는 던지지 않음 — 손상 분기가 죽은 코드) | `settingsLoadError()` 로 판단 → 모름 |
| 반증 3 | '고정 유지' 가 사람이 본 판정이 아니라 누르는 순간 판정을 저장 — 그 사이 생긴 새 드리프트를 숨김(재현) | 화면이 `expectAuto` 를 보내고 다르면 409 |
| 반증 4·5 | 옛 충돌 별칭이 있으면 개명 시 구성원이 다른 서비스로 조용히 옮겨 감 · 이름 그대로인 속성 저장도 409 | 옛 이름이 다른 서비스 별칭이면 개명 409 · 이름이 바뀔 때만 충돌 검사 |
| 반증 6 | 원장을 못 읽으면 Bareos 미사용 법인 칸도 '모름' | na 만 있는 칸은 '해당 없음' |
| 반증 7 | 정리 미리보기 응답에 순번 가드 없음 — 다른 법인 화면에 개수가 뜨고 그 법인을 지울 수 있었다 | 늦은 응답 버림 · `expect` 개수 다르면 409 |
| 반증 8 | '불필요한 고정 지우기' 가 지금도 불필요한지 안 봄 | `onlyIfRedundant` |
| 반증 9 | '설정 백업에는 남습니다' — 고정은 이제 변경 백업에 안 남는다 | 문구 정정 |
| 반증 10 | 매핑이 지워진 법인의 옛 잡이 '해당 없음' 으로 가려짐 | 원장에 잡이 있는 법인도 백업 칸을 센다 |
| 재판독 | 옛 검토 표지가 '바뀜' 으로 · 범위 계정 백업 메타에 함대 수 · 1440 조치 열 가림 · 트리 이름 가림 | '다시 확인' · `backupMetaFor` · 표지 줄 분리 · 표지 축약 |

회귀는 `svcInventoryReview5.test.js` 13건(라우트 직접 호출 포함)으로 늘었다. 반증이 '문제 없음' 으로 확인한 것: 수집 실패·unreachable·위임 pending 은 스냅샷에서 빠지지 않는다(store.js) · 범위 계정 purge 403 · 대소문자 우회 불가 · keepAlias 상한 반쪽 상태 없음 등 19건.
### 2차 반영(v2.893.0)

| # | 반영 |
|---|---|
| M2 | '입력 다시 읽기'(쓰기 계정 · 결정 ②) — `GET ?fresh=1` 이 입력 수집(gather)을 비우고 입력 세대를 올린다 · 프로세스당 30초 한 번(429 + 몇 초 뒤) · 화면 하단 '입력 읽은 시각 · 인벤토리 스냅샷' |
| R6 | 수집 서버(엣지) export 에 `scanRangeId`(필드 항상 — '' = 엔트리 없음, 필드 없음 = 구버전) · 중앙 정제 화이트리스트(128자) · `remote:<수집기>:<서버>` 로 원격 인벤토리와 조인 |
| R18 | 스캔 엔트리 없는 베어메탈 사유 분리 — 중앙 등록부에 없는 엔트리 · 구버전 엣지·수집 서버(필드 없음) · 수동 등록. 미지정 묶음도 이유별. 엣지 push 의 '필드 없음' 을 '' 와 구분(null) |
| M10/R5 | 판정 결과 memo(스냅샷 세대 · rev · 입력 세대 · 알려진 법인 · 범위 · 관리자 키 · 12초 · 4개) · 저장소 읽기는 깊게 동결한 참조(복사 없음 — 고치면 던진다) |

회귀 `server/test/svcInventoryReview5b.test.js` 6건 — 수정 전 main 에서 6/6 실패(단, 새 export 가 없어 파일 불러오기에서 깨진 것이라 A/B 로는 약하다 — 반증 검증으로 보완).

#### 2차 반증(1인) — 높음·중간 0 · 낮음 5 · 전부 반영

반증이 '문제 없음' 으로 확인한 것: memo 키가 판정 입력을 모두 덮음 · 동결 참조를 고치는 경로 없음(GET 9종 + ops 24종 실측) · 수집 서버 조인 키 일치(대소문자·공백·숫자 id) · 수신 계약(신·구 버전 조합) 등 14건.

| # | 지적 | 반영 |
|---|---|---|
| 1 | 원격 인벤토리에 그 서버가 없으면(OME 장치 · 서버 목록을 보내지 않는 수집 서버 · 아직 못 받음) '수동 등록' 으로 단정 | `scanWhy:'not-reported'` → 사유 `source-unreported` · 묶음 '등록 정보가 오지 않은 엣지·수집 서버 출처 — 수동 등록인지 모릅니다' |
| 2 | '입력 다시 읽기' 두 번 누르면 성공 응답을 버리고도 성공 문구 · 429 를 일시 오류로 두 번 더 물음 · 트리와 큐가 다른 세대 | load 가 '실었는가' 를 돌려줌 · fresh 는 재시도 0 · 진행 중·상한 동안 버튼 잠금(`meta.limits.freshMinMs` · 429 `waitSec`) · 429 면 일반 새로고침으로 이미 읽힌 입력을 받음 |
| 3 | 상한은 포탈 전체에 하나인데 429 문구가 '방금 다시 읽었습니다' 뿐 | 사유에 '몇 초 전에 이미 다시 읽음(다른 사용자일 수 있음) — 새로고침하면 보임' + `agoSec` |
| 4 | `forceFresh` 가 진행 중 입력 수집을 두고 `_gather` 만 비워 두 벌이 겹쳐 돔 | 입력 세대(`_inputRev`)를 gather 캐시 키에 넣고, 같은 스냅샷의 진행 중 수집이 끝난 뒤(상한 15초) 새로 모은다 — 겹침 0(시험용 계수 `maxInFlight`) |
| 5 | 수집 서버 경로가 엔트리 id 를 안 주면(구버전) 같은 서버의 엣지 push 값이 있어도 '구버전' | 같은 서비스 태그의 엣지 push 값으로 폴백(태그가 둘 이상의 값이면 쓰지 않음 — `edgeScanByTagOf`) |
| R18 둘째 절 | 2차 반영표에서 빠졌던 'nocorp 묶음 사유 미표시'(반증이 찾음) | 법인 귀속 없음을 이유별로 — 귀속 판정 오류(`no-corp-error`) · 같은 서비스 태그가 두 법인에 걸려 보류(`no-corp-conflict` — `buildVcIndex.conflictTags`) · 어느 규칙에도 맞지 않음 |

A/B: 수정 전 코드(fab5b76)에 시험용 계수·순수 보조 함수만 옮겨 심고 새 단언을 돌리면 4건 실패(못 받음 사유 · 엣지 폴백 · 이유별 묶음 · 수집 겹침 `maxInFlight` 2), 수정 후 통과.

#### 사용자 요청(2026-11-05) — 전 법인 구성원 한 번에 보기

'서비스별(전 법인)' 축에서 서비스를 고르면 법인별 투입 자원 표 머리에 **'전 법인 구성원 모두 보기 · N대'** 버튼 — 누르면 그 전역 서비스의 VM·베어메탈을
법인 열과 함께 한 표로(영향 호스트 표에도 법인 열). 법인 행을 누르면 예전처럼 그 법인만(유지). API 는 원래 `members?global=<id>` 만으로 범위 안 전 법인을 줬다 —
화면만 없었다. 범위 계정은 자기 법인만(테스트 고정).

**정정 — 함께 고친 기존 결함(v2.887 부터)**: 영향 호스트의 '함께 떠받치는 서비스' 에 **그 서비스 자신**이 나왔다(전역 서비스로 볼 때 `svc` 가 비어 자기 법인 서비스 id 를
빼지 못했다 — 사용자 화면 'NTP' 호스트에 'NTP'). 이제 전역 서비스의 법인 서비스 id 를 모두 뺀다. 호스트별 VM 묶음도 한 번만 만든다(호스트 수 × 구성원 수로 돌지 않게).

**정정(사용자 질문 '총 몇차' 에 답하며 정리)**: 계획은 1~3차였고 아래 8건은 차수가 없었다 — 문구·표시 6건(M5·R10·R12·R18·R19·M11)은 3차에, 권한·키를 바꾸는 R7·R15 는 4차로 권했다. R18 은 R6 과 같은 경로라 2차에서 함께 고쳤다.
3차는 아래 '3차 반영(v2.894.0)', 4차(R7·R15)는 '4차 반영(v2.897.0)' 에 반영했다 — 5차 검토 M1~M11·R1~R19 전부 반영(반영하지 않은 것은 근거와 함께 각 표에).

### 3차 반영(v2.894.0)

사용자 '3차 진행해줘' — 검증 '표준 + 반증 1인' · 한 번에 릴리스.

| # | 반영 |
|---|---|
| M4·R13 | 이름 규칙 적용 순서 = **접두·접미 > 포함 · 같은 등급이면 긴 값 먼저 · 그다음 등록 순**(`resolve.js sortNameRules`) · 소속 규칙 표에 'N번째' |
| M5·R14 | 태그 여럿 — 값을 소문자 정렬해 **서비스(이름·별칭)에 걸리는 첫 값**(예전에는 첫 값만 보고 안 걸리면 이름 규칙으로 갔다) · 둘 이상의 서비스에 걸리면 `tagAmbiguous`(검토 탭 '태그가 둘 이상의 서비스에 걸림' · '이대로 고정') · 구성원 행 '태그 N'/'태그 모호' 표지 |
| R10 | 판정 보류에 **시작 시각**(이 프로세스가 처음 본 시각 — 저장하지 않는다) · 막힌 베어메탈 출처 목록(관리자만 문구) · 보류는 여전히 지우지 않는다 |
| R11 | 유령 정리 = dry 로 개수 → 확인 → `expect` 개수(다르면 409) |
| R16 | 서비스·폴더를 고르면 법인 기준 KPI 에 '<법인> 법인 기준' |
| R17 | '검토 필요' 수 = 드리프트 + 법인 불일치 + 유령 + 태그 모호(부제에 전부 · 판정 보류는 수에 넣지 않음) · 저장소 손상 화면의 초기화 버튼은 `canReset` 일 때만 |
| M7 | (미지정) 구성원 표에 '이유' 열(미지정 묶음 제목과 같은 문구) |
| M8 | 서비스별 현황 표 찾기(서비스·폴더·담당자·법인) + '등급 1만'·'담당자 미지정만' · 트리 찾기(법인·서비스·폴더 — 맞는 것만 평평하게) |
| M9 | 매트릭스 칸 모드(구성원 수 · 부품 장애 · CPU 가중 · vCPU 할당) · 지역 머리글을 누르면 접어 합계 한 칸(CPU 는 Σ사용÷Σ용량 — 법인 평균을 다시 평균하지 않는다 · 못 읽는 법인 제외) |
| M11·R19 | CSV 에 전역 서비스·등급·담당자·키 종류·드리프트 열 · 백업은 화면과 같은 말 |
| R12 | 머리말 정정 — 폴더 규칙은 **대소문자를 구분한다**(vSphere 폴더 이름이 구분) · 이름 규칙·태그·라벨은 구분하지 않는다 |

**업그레이드 영향(릴리스 노트 고지)**: 이름 규칙이 둘 이상 걸리는 VM·**베어메탈**과 태그가 여럿인 VM 은 업그레이드 뒤 **자동 소속이 바뀔 수 있다**. 고정한 구성원의 소속은 그대로지만
자동 판정이 바뀌면 드리프트로 다시 묻는다('고정 유지' 해 둔 것도 — R8 규칙 그대로 · 불필요한 고정이었던 것도). 바뀐 구성원은 검토 탭 '이름 규칙이 겹침'(`ruleOverlap`)·'태그가 둘 이상의
서비스에 걸림'(`tagAmbiguous`)에 모두 올라온다 — 단, '첫 태그는 안 걸렸고 다른 태그 하나만 걸린' VM(예전엔 이름 규칙·미지정, 지금은 태그)은 모호가 아니라서 목록에 없다(소속 근거 '태그 N' 표지로만 보인다).

#### 3차 반증(1인) — 높음 0 · 중간 5 · 낮음 5 · 전부 반영

| # | 지적 | 반영 |
|---|---|---|
| 1 | 업그레이드 뒤 고정 안 된 구성원이 드리프트·모호 어디에도 없이 옮겨 감(재현: VM 3 · 베어메탈 1) · 릴리스 노트가 베어메탈·드리프트 재등장을 빠뜨림 | 이름 규칙 둘 이상(다른 서비스)이 걸리면 `ruleOverlap` → 검토 탭 '이름 규칙이 겹침'('이대로 고정') · 구성원 '규칙 겹침' 표지 · 릴리스 노트 정정 |
| 2 | 범위가 지정된 관리자에게 다른 법인 수집 서버 이름(`bmBlockedSources` 문구) | 문구는 `admin && !allowed`(전체 범위 관리자)만 — `sourceErrors` 와 같은 기준 |
| 3 | 유령 정리 `expect` 가 개수만 비교 — 확인창에 없던 키가 끼어 지워짐 · '2'·[2] 통과 | 화면이 dry 의 **키**를 보내고 서버는 키 ∩ 지금 유령만 지움(insights fleet/prune 방식) · expect 는 정수만(옛 화면용) |
| 4 | '이대로 고정' 한 키를 '불필요한 고정' 일괄 정리가 지워 다시 모호로(순환) | 자동 판정이 모호(태그 모호·규칙 겹침)인 고정은 불필요한 고정에서 뺀다 |
| 5 | 매트릭스 '부품 장애' 칸이 못 읽은 장애를 0 으로 · 전부 못 읽는 지역을 접으면 '0' | `faultsUnknown` 이 있으면 '?'·'N+?' · 전부 stale 이면 '—' |
| 6 | `heldSince` 는 보류 시작이 아니라 '큐를 처음 연 시각' · 상한 뒤 새 보류 null | 화면 문구를 사실대로 · 상한이면 가장 오래 넣은 것부터 버림 |
| 7 | 태그 표시값(8개)이 잘려 모호의 원인이 안 보일 수 있음 | 걸린 값을 먼저 싣는다 |
| 8 | 지역 CPU 합계가 칸의 0.1코어 반올림을 더해 '0%' | 칸에 반올림 전 `cpuUsed`·`cpuTotal`(소수 3자리) |
| 9 | CSV 드리프트 칸이 '자동 판정 모름' 과 '드리프트 없음' 을 구별하지 않음 | 고정 구성원만: 다름 · 같음 · 모름(태그 못 읽음) · 자동 판정 없음 |
| 10 | 'DB'·'db' 가 '태그 2' | 대소문자만 다른 값은 한 값 |

A/B: 반증 대상(661c8946)에서 새 단언 5건 실패 → 수정 후 9/9 통과.

**반영하지 않음(근거)**: R10 의 'bmBlocked 법인별 분리' — 막힌 출처(iDRAC 등록부 · OME · 수집 서버)가 어느 법인의 베어메탈을 갖고 있는지는 그 출처를 읽어야 안다.
법인별로 좁히면 실제로 살아 있는 고정을 유령으로 지울 수 있어 전 법인 보류(fail-closed)를 유지한다.

회귀 `server/test/svcInventoryReview5c.test.js` · 웹 `svcInventoryText.test.js`(칸 모드·지역 합·찾기·검토 요약). 판정 순서 변이 9종(포함 등급 · 길이 · 동률 순서 · 색인 정렬 · 태그 정렬 · 첫 태그만 ·
모호 표지 · 고정의 모호 큐 · 법인 행 정렬)을 모두 테스트가 잡는다(처음엔 '포함을 접두와 같은 등급' 변이를 놓쳐 단언을 보탰다).
Chromium 1440/400 에서 소속 규칙 표가 1440 에 122px 가로 스크롤(지우기 열 가림 — 대부분 원래 있던 것) → 두 카드를 1440 에서 위아래로 쌓아 0.

### 4차 반영(v2.897.0)

사용자 '4차 진행해줘' — 검증 '표준 + 반증 1인'. (처음 2.895.0 으로 준비했으나 그 사이 main 에 다른 작업 두 건(vCenter 상세 PR #912 = 2.895.0 · Bareos 재해 복구 PR #919 = 2.896.0)이 먼저 들어가 2.897.0 으로 냈다.)

| # | 반영 |
|---|---|
| R7(결정 ⑤) | 범위가 지정된 계정 판본은 베어메탈 서비스태그를 싣지 않는다 — `serviceTag` 비움 · 베어메탈 키(`st:`·`fl:`)는 `maskedIdToken`(프로세스 HMAC — 재시작하면 바뀐다) · 이름이 태그면 이름도 가림 · 파생 호스트 태그 비움 · 후보 찾기는 태그를 보지 않음 · CSV 키 열도 토큰. 쓰기(`pins.*` keys·expectAuto · 유령 정리 keys)는 `keyResolverFor` 로 그 법인 구성원·고정 키 안에서만 되돌리고 **원문 베어메탈 키는 받지 않는다**(태그를 맞혀 보는 길). VM 키는 그대로 |
| R15 | 키 등급이 오르면(VM moref → instanceUuid · 베어메탈 fleetId → 서비스태그) 구성원에 낮은 등급 키를 `aliasKeys` 로 싣고 그 고정을 승계한다(같은 법인만 · 유령 아님 — 베어메탈 별칭은 **태그가 없을 때의 fleetId**: 일반 행 serverId · ESXi 호스트 행 name) · 검토 탭 '옛 키로 저장된 고정' + `pins.rekey`(법인 단위 · 새 키에 이미 있으면 옛 키만 지움) · 고정 쓰기는 옛 키를 새 키로 옮긴다 · VM instanceUuid 를 하나도 못 읽는 법인(REST 폴백)의 `iu:` 고정은 판정 보류 `uuid-unread` |

회귀 `server/test/svcInventoryReview5d.test.js` 7건 — 수정 전 main 에 '가리지 않는' 대역(pubKey·keyResolverFor·stripTag)만 심어 돌리면 7/7 실패(불러오기 실패가 아니라 동작 차이로).

#### 4차 반증(1인) — 높음 0 · 중간 3 · 낮음 5

| # | 지적 | 반영 |
|---|---|---|
| 1(중간) | **베어메탈 승계가 실제로는 동작하지 않음** — 별칭을 lc(fleetId) 로 만들었는데 태그가 읽힌 뒤 fleetId 는 태그라 옛 `fl:` 키와 맞지 않았다(시험은 별칭을 손으로 넣어 놓쳤다) | 별칭 = 태그가 없을 때의 fleetId(함대 분류와 같은 규칙) · 실제 라우트로 fl: → st: 승계를 시험 |
| 2(중간) | **회귀**: `key-changed` 보류가 함대 키 집합(ESXi 호스트 태그 포함)을 써서 가상화 호스트가 된 서버의 고정을 영원히 붙잡음(지울 버튼 없음) | `key-changed` 를 되돌렸다(예전처럼 유령 — 정리 가능). 반대 방향 승계는 근거가 좁아 하지 않는다 |
| 3(중간) | 이름에 태그가 부분 문자열로 들어 있으면(‘idrac-<태그>’) 범위 계정에 그대로 · 찾기로 맞혀 봄 | 범위 계정 판본은 이름 안의 태그를 '•••' 로(`stripTag` — 정규식 없이 선형) · 찾기·CSV 도 가린 이름 기준 |
| 4(낮음) | 이름 규칙을 추측해 넣고 소속 변화로 태그를 되찾음(쓰기 권한 · 감사 로그에 남음 · 504 요청) | ~~반영하지 않음(잔여 위험)~~ → **v2.989 에 닫음** — 베어메탈 이름 규칙을 가린 뒤 이름으로(`util/ruleName.js` — 판본 공통이라 판정 코어는 하나 그대로)  — 막으려면 판정 자체를 판본마다 바꿔야 한다(판정 코어는 하나). 쓰기 권한·감사 로그가 경계 |
| 5(낮음) | REST 폴백 수집(instanceUuid 없음) 법인의 `iu:` 고정이 바로 유령 | 그 법인 VM 이 있는데 instanceUuid 가 하나도 없으면 `iu:` 고정을 판정 보류 `uuid-unread` |
| 6(낮음) | 별칭 고정의 드리프트 행에 고정한 사람·시각이 '?' | `pins[r.pinKey ‖ m.key]` |
| 7(낮음) | 같은 키를 두 번 보내면 건너뜀 1 · 감사 문구 틀림 | 원본 키를 먼저 중복 제거 |
| 8(낮음) | 옛 키 고정이 200건을 넘으면 뒤 법인의 '새 키로 옮기기' 버튼이 없음 | 서버가 잘리기 전 법인 목록(`aliasPins.corps`)을 싣는다 |

A/B: 반증 대상(6e75cd9a)에서 새 단언 3건 실패(베어메탈 승계 · 부분 문자열 가림 · 보류 기준) → 수정 후 7/7.
**실화면 검증(2026-11-05 '다음 스텝' — 위 '범위 계정 화면 Chromium 미실측' 정정)**: 인증을 켠 목 서버(시험 서버에서만 `OTP_ROLE_ENFORCE=false`)에 범위 운영자·범위 관리자·범위 조회·전체 범위 관리자·데모 계정으로
실제 로그인해 확인했다. ① 실제 토큰으로 9개 경로(메인 · 구성원 3 · 큐 2 · 후보 2 · CSV · 태그 찾기) — 범위 운영자·범위 관리자 응답에 서비스태그·원문 베어메탈 키 0건 ② Chromium 1440/400 — 화면 HTML 과
화면이 받은 응답 전부에 태그 0건 · 오류 0 · 가로 넘침 0 ③ 범위 운영자가 '한 대씩 고정' 으로 베어메탈을 고정 → 저장소에는 원래 키(`st:…`)·고정한 사람으로 남는다(토큰 되돌리기 실동작).
범위 조회 계정은 이 도구 자체가 403(`tools` 권한 없음 — 역할 매트릭스) · **데모 계정은 서비스태그가 보인다** — 데모는 범위 없는 계정이고 통합 서버 인벤토리도 같은 계정에 17대 태그를 모두 보이므로
결정 ⑤ 기준(범위 계정만)과 일치(결함 아님 · 데모 데이터는 합성). 찾은 것(표시만 — 고침, 다음 기능 릴리스에 포함): 고정 창 찾기 안내가 범위 계정에도 '서비스태그' 를 말함 → '이름·폴더·IP' ·
키 칸·검토 탭 키 칸에 'masked-…' 토큰 문자열 → '(가림)'(`keyText`).

**남은 것(근거)**: VM 키가 거꾸로 내려가는 경우(instanceUuid 를 잃음)는 승계하지 않고 위 `uuid-unread` 보류로만 막는다(법인 전체가 못 읽을 때만 — 일부 VM 만 잃는 경우는 추정상 드물다, 재현 없음). 4번은 잔여 위험. 범위 계정 화면의 Chromium 실측은 인증을 켠 범위 계정이 필요해 라우트 테스트(응답 전체 문자열 검사)로 대신했다.

## 6차 검토(2026-11-05 · main 466da7b9 · 표준 5축 × 반증 1인) — 반영(아래 §6차 반영)

사용자 '다음 스텝 진행해'(후보 B) · 규모 '표준'. 메인 직접 대조(판정·범위·저장소·화면·성능) + 반증 1인(라우트 직접 호출 재현) + 현재 main 전 화면 Chromium 1440/400(오류 0 · 페이지 넘침 0).

| # | 심각도 | 확정 | 지적 | 제안 |
|---|---|---|---|---|
| 1 | **높음** | 확정(실행) | **수집 대기(pending — 기동 직후 첫 수집 전)·꺼진(disabled) vCenter 의 VM 고정이 전부 '유령 — 정리 대상' 이 되고 정리 버튼으로 지워진다** — 판정 보류는 `metrics/unreadVcenters.js` 의 '못 읽음'(점검·연결 실패·오래됨)만 보는데 그 모듈은 pending 을 일부러 뺀다(다른 합계를 막지 않으려고). 재현: pending 법인 VM 0대 · `iu:` 고정 300 → 유령 300 → 정리 → 고정 0. 자동 업그레이드로 재시작할 때마다 첫 수집이 끝날 때까지 열린다. 고정은 설정 변경 백업 밖(R1)이라 번들 백업으로만 되돌린다 | pending·disabled·스냅샷 initial 법인, 또는 'VM 0대인데 VM 고정이 있는' 법인을 보류로 · 회귀 시험 두 경우 |
| 2 | 중간 | 확정(실행) | 엣지가 보낸 베어메탈은 태그가 나중에 읽혀도 옛 `fl:` 고정을 승계하지 못한다(4차 반증 1 의 엣지 판본) — 엣지 serverId 가 `edge:<agent>:<fleetId>` 이고 fleetId 가 태그가 되므로 serverId 자체가 바뀐다 | 엣지 push 에 '태그 없을 때 id' 를 싣고 중앙 정제 화이트리스트에도 · 그때까지 R15 문구는 '등록부·수집 서버 경로만' 으로 정정 |
| 3 | 낮음 | 확정(실행) | REST 폴백(instanceUuid 없음) 중 새로 단 `vm:` 고정이 SOAP 복구 뒤 옛 `iu:` 고정에 조용히 진다(어디에도 안 보임) | 새 키 고정과 별칭 고정이 함께 있고 서비스가 다르면 검토 큐 |
| 4 | 낮음 | 확정(실행) | 다른 법인으로 옮겨 간 베어메탈의 옛 `fl:` 별칭 고정이 유령·불일치·옛 키 큐 어디에도 없고 지울 수도 없다(R15 로 생긴 회귀 — 전에는 유령) | 별칭은 같은 법인일 때만 live |
| 5 | 낮음 | 확정(실행) | 범위 계정 큐의 `mismatch[]` 에 범위 밖 법인 id(`pinCorp`)·서비스 id 가 실린다(태그 아님) | 범위 밖이면 비움 |
| 6 | 낮음 | 확정(실행) | 트리 '(법인 미지정)' → 서비스별 탭의 미지정 패널이 `corp:''` 를 보내는데 빈 값이 빠져 전 법인 미지정 구성원이 나온다 | '법인 미지정만' 전용 질의 |
| 7 | 낮음 | 확정(코드) | 쓰기가 아무것도 바꾸지 않아도(`changed:0 · skipped:N`) 성공 문구 — 범위 계정은 재시작 뒤 토큰이 무효라 '고정했습니다' 가 뜨지만 0건 | 0건이면 경고 문구(또는 409) |
| 8 | 낮음 | 확정(실측) | 고정 5만 건이면 쓰기 1건이 이벤트 루프를 약 130ms(전체 195ms) 막는다(`mutatePins` 전체 깊은 복사·동결) · 유령 목록 상한 없음(4.8MB) | 쓰기는 바뀐 키만 · 유령은 법인별 개수 + 앞 N건 · 표 `limit` |
| 9 | 낮음 | 확정(코드 — 메인) | 같은 구성원에 새 키 고정과 옛 키 고정이 함께 있으면 옛 키 고정이 어디에도 안 보인다(판정 영향 없음 · 다음 쓰기 때 정리) | 3 과 함께 — 함께 있으면 옛 키 큐에 '중복' 으로 |
| 10 | 낮음 | 확정(실측 — 메인) | '전체 법인' 서비스별 현황 표가 1440 에서 3px 표 안 가로 스크롤(잘린 글자는 없음) | 열 폭 조정 |

반증이 '문제 없음' 으로 확인: memo·응답 캐시 키 · R7 쓰기 경로(원문 키 변형으로 맞혀 보기 불가) · 별칭 이동의 409 원자성 · expectAuto·onlyIfRedundant × 별칭 · corp.purge · 업그레이드 키 함수 불변 · heldWithSince 44,000건 14ms · 범위 계정 5명 번갈아 memo 놓침 43.9ms.
확인하지 못한 것: 1 의 실제 지속 시간(첫 수집 '수 분' — 추정) · 2·3 의 실제 빈도 · OME 장치 serverId 안정성(코드만).

## 6차 반영(사용자 '전부(쓰기 성능 포함)' · 예약 버그 수정 '이번에 함께' — 표준 + 반증 1인 + 변이)

| # | 반영 | 회귀 |
|---|---|---|
| 1 | 판정 보류 사유 4개 추가 — 골격 스냅샷(`snapshot-initial`)·첫 수집 대기(`corp-pending`)·수집 꺼짐(`corp-disabled`)·**VM 0대인 법인의 VM 키**(`corp-no-vms`). 보류는 정리 dry·실행 어디서도 지우지 않는다 | `svcInventoryReview6` 1·2 (기존 5c R11·5d R15 시험은 'VM 0대 법인' 입력이 이제 보류라 살아 있는 VM 1대를 더했다 — 시험 의도는 그대로) |
| 2 | 엣지 push 에 `untaggedId`(엣지 `fleetUntaggedId`) → 중앙 정제(글자만·소문자·256자) → `untaggedServerId` → 함대 행 → `bmAliasKeys`. 구버전 엣지는 null(승계 없음 — 예전과 같다) | 6차 2 + 실제 push 경로 `audit2744d` 단언 |
| 3·9 | `aliasPins` 에 `state: alias·dup·conflict` · 충돌은 카드에서 '지금 것 유지'(`pins.rekey keys+keepNew`)·'옛 키 서비스로'(`pins.set`) · 법인 단위 '새 키로 옮기기' 는 충돌을 건너뛰고 개수로 알린다 | 6차 3 |
| 4 | 다른 법인에 남은 옛 키(별칭) 고정은 **법인 불일치**로 보인다(직접 키와 같은 규칙 · 일괄 정리 대상 아님) · 불일치 카드는 표로 바꾸고, 고정이 있는 법인에 쓰기 권한이 있으면 '고정 지우기'(한 건) · 개수는 구성원 수 | 6차 3·9 · 6차 4 라우트 시험 (처음 반영안 '유령으로' 는 반증 F1 로 되돌림 — 아래) |
| 5 | 범위 계정 큐 `mismatch` 의 범위 밖 `pinCorp`·서비스 id 를 비우고 `pinCorpHidden` | 6차 5 |
| 6 | 트리 '(법인 미지정)' — `members?nocorp=1` · `queues?nocorp=1` · 탭 숫자·KPI 도 '' 법인 기준. **반영 중 Chromium 에서 둘째 경로를 찾았다**: 지적은 서비스별 탭 질의였지만 그 노드를 누르면 먼저 열리는 '미지정' 탭도 같은 원인으로 전 법인 2,031대를 보였다(목 데이터) → 함께 고침 | 6차 5 |
| 7 | 쓰기 결과가 0건이면 성공 문구 대신 경고(`writeResultNote` — changed 0 · 옮긴 것 0 · 지운 것 0 · 일부 건너뜀) | 웹 단위 시험 |
| 8 | `mutatePins` 는 바뀐 키만 정리·동결(얕은 사본 — 안 바뀐 항목은 같은 객체) · `pins.review` 의 제자리 수정 제거 · 유령·보류 응답은 앞 500행 + `ghostsN`·`ghostsByCorp` · 정리 dry 키 5000건 상한(`total`) · 표 `limit` | 6차 8 두 시험 |
| 10 | '소속 근거' 칸이 통째로 줄바꿈 금지라 출처가 셋 이상이면 넘쳤다(지적 3px — 재현 27px). 항목 사이에서 줄바꿈되게 고쳐 1440px 표 폭 = 감싼 폭(878px) | Chromium 실측 |

예약 버그 수정(아래 표) 1-a·1-b·1-d·2 도 이번에 함께 했다 — 새 연산 `folder.rename` · `folder.remove { moveUp, expect }` · `rule.update`·`alias.update`·`namerule.update`(서버) + 전역 서비스 수정·삭제(전체 범위 관리자) ·
폴더 노드 '이름 바꾸기'·'폴더 삭제…'(아래 서비스가 있으면 한 단계 걷어 냄) · 규칙 행 '대상 바꾸기' · '＋ 전역 서비스'·'＋ 폴더 규칙'·'＋ 이름 규칙' 을 눌러야 입력칸이 열림.

검증: 새 시험 10건(수정 전 466da7b9 에서 10/10 실패 · 지금 통과 — 반증 반영으로 시험은 13건으로 늘었다) · 변이 32/32(반영 뒤 다시 — 1건은 코드가 바뀌어 새 변이로 대체) ·
Chromium 1440/400(오류 0 · 페이지 넘침 0 · 400px 표는 표 안 가로 스크롤 — 기존 규약) · 반증 1인 2회(아래).

### 6차 반영 반증(1인 · 2회)

| # | 심각도 | 확정 | 지적 | 조치 |
|---|---|---|---|---|
| F1 | 중간 | 확정(실행) | 처음 반영안(6차 4 — 별칭은 같은 법인일 때만 live)이 **법인 귀속이 잠시 빈 베어메탈**(귀속 오류·태그가 두 법인에 걸림)의 옛 키 고정을 유령으로 만들어 정리 버튼으로 지웠다(같은 입력을 466da7b9 build.js 로 돌리면 유령 0 — 회귀). 직접 키 고정은 같은 상황에서 불일치로 남는다 | 별칭은 다시 모두 live · 다른 법인 별칭 고정은 법인 불일치로(법인 '' 구성원은 판단하지 않음) · 회귀 2건(순수 + 라우트) |
| F2 | 중간 | 확정(실행) | 새 함대 필드 `untaggedServerId` 가 `/insights/fleet` 응답에 실려 비관리자 주소 가림을 비켜 갔다 — IP 스캔 등록 iDRAC 은 id 가 곧 IP(`edge:<agent>:10.x.x.x`) | 응답에서 빼고(관리자 포함 — 내부용) 가림 목록에도 추가 · `svcInventoryReview6b`(실제 express 라우터 · 수정 전 관리자·운영자 모두 IP 노출 확인) |
| F3 | 낮음 | 확정(실행) | `folder.rename` 이 대소문자만 다른 형제 폴더와 조용히 합쳤다 | 있는 이름이면 409(대소문자만 바꾸는 개명은 허용) |
| F4 | 낮음 | 확정(실행) | `folder.remove moveUp` 이 올라가는 하위 폴더를 부모 아래 같은 이름 폴더와 조용히 합쳤다 | 겹치면 409(반증 2회차가 정상 경우 8가지를 막지 않음 확인) |
| F5 | 낮음 | 확정(코드+실행) | 판정 보류 고정을 화면에서 지울 길이 없는데 문구는 '직접 지웁니다' | 보류 행에 '고정 지우기'(한 건 — `pins.clear`) |
| F6 | 낮음 | 확정(코드) | `pins.rekey` 가 다른 법인의 새 키 고정을 '이미 있음' 으로 보고 이 법인 옛 키 고정을 지웠다 | `otherCorp` 로 세고 건너뜀 |
| 메인 | 중간 | 확정(실측) | 메인 Chromium: 트리 '(법인 미지정)' 의 기본 탭(미지정 묶음)도 전 법인 묶음을 보였다(6차 6 의 둘째 경로) | `queues?nocorp=1` · 탭 숫자·KPI |
| 메인 | 낮음 | 확정(코드) | 반증 2회차 요청 중 메인이 찾음: 불일치 행에 새로 실린 `aliasKey`(`fl:` 원문)가 범위 계정 가림(R7)을 지나지 않았다 | `pubKey` 로 토큰 · 회귀(범위 계정 응답에 `fl:`·태그·범위 밖 법인 0건) |
| R1 | 낮음 | 확정(코드) | 불일치 개수가 구성원이 아니라 행 수 | 구성원 수로(주 화면·법인별 둘 다) |
| R2 | 낮음 | 확정(실행) | 다른 법인 옛 키 고정이 보이지만 지울 길이 없음 | 불일치 카드 '고정 지우기'(고정이 있는 법인 쓰기 권한 — 범위 밖이면 버튼 없음) |

반증이 '문제 없음' 으로 확인: 보류 법인 고정이 다른 경로(`corp.purge`·`service.remove`·`pins.rekey`)로 지워지지 않음 · `mutatePins` 호출부 5곳 제자리 수정 없음·던지면 상태 그대로·저장 모양 같음 ·
범위 계정 토큰은 그 법인 후보 안에서만 되돌림 · 새 응답 값(`ghostsByCorp`·`ghostsN`·dry `total`·`aliasServiceId`)은 범위 판정 뒤 · 엣지 별칭은 `edge:<인증된 agent>:` 로 나뉘어 다른 에이전트·등록부 키를 가로챌 수 없음.
남긴 것(아래 §남긴 것 정리에서 처리): 같은 엣지 안 두 서버의 untaggedId 충돌(이론상 — 추정·낮음) · 보류 행 '고정 지우기' 버튼을 화면으로 보지 못함(불일치 카드는 1440 스크린샷으로 확인).

## 6차 남긴 것 정리(사용자 '버그 수정이나 개선을 위한 작업 진행' → '서비스 인벤토리 남은 것' · 표준)

| # | 남긴 것 | 결과 |
|---|---|---|
| ① | 같은 엣지 안 두 서버의 '태그 없을 때 id' 충돌 | **점검 결과 그 경로는 생기지 않는다**: 중앙 함대 병합(`getFleetInventory` 엣지 병합의 호스트 이름 중복 제거)이 '태그 없을 때 id' 가 같은 엣지 서버 둘 중 하나만 남긴다(랙 74회차부터 — 이름만 같고 태그가 다른 둘은 둘 다 남는다 · 시험으로 고정 — 전제가 바뀌면 시험이 먼저 깨진다). 처음 넣은 '어느 서버인지 모름' 처리는 되돌렸다(그 경로가 없으니 쓰이지 않는 코드). **대신 실제로 생기는 경우를 찾아 고쳤다**: 이름이 같은 ESXi 호스트가 두 법인(vCenter)에서 베어메탈로 분류되면 태그 읽기 전 옛 키가 같다 — 고정 법인 쪽 서버가 승계하는데, 다른 법인 쪽 서버에 **거짓 '법인 불일치' 행**이 뜨고 그 행의 '고정 지우기' 가 원래 서버의 고정을 지웠다(v2.900 의 6차 4 반영이 만든 경로). 고정 법인에 같은 옛 키를 가진 구성원이 있으면 불일치로 싣지 않는다 |
| ② | 보류 행 '고정 지우기' 화면 | Chromium 1440/400(큐 응답에 보류 2건을 끼워 화면만) — 버튼 2 · 오류 0 · 페이지 넘침 0. 보류 사유 줄이 '…10:39:09 A…' 로 잘려 '부터' 가 안 보였다 → 그 줄만 줄바꿈 |
| ③ | 옮길 것이 없는데 보이는 '새 키로 옮기기' | 서버 `aliasPins.movable`(옛 키만 있음·중복이 있는 법인) — 충돌만 남은 법인에는 버튼이 없다 |
| ④ | 스캔 엔트리 라벨 화면 흐름(목 데이터에 엔트리 없음) | 목 설정에 엔트리 1 + 그 엔트리 소속 iDRAC 2대를 넣어 처음 끝까지 확인 — 미지정 '스캔 엔트리' 묶음 → 서비스 고르고 라벨 붙이기 → 두 서버가 '스캔 엔트리 → ERP' 로 자동 소속(미지정 209 → 207 · API 로도 확인) |

검증: 새 시험 2건(수정 전 main v2.901.0 에서 2/2 실패) · 변이 3/3 · Chromium 1440/400 · 전량 verify.

## 7차 검토(2026-11-11 · main v2.968.0 · 표준 5축 × 반증 1인) — 반영(v2.969)

사용자 '다음 스텝 진행해' → '서비스 인벤토리 7차 검토 + 반영' · 검증 '표준'. 서비스 인벤토리 파일은 v2.902 이후 다른 세션 변경 없음(main 522커밋).
메인 직접 대조: 시험 74건 main 그대로 통과 · 성능 실측(6,700 구성원 · 고정 5만: 판정·집계 중앙값 96ms · 고정 쓰기 50ms + 디스크 약 40ms — 6차 지적 때 130ms(전체 195ms)) ·
전 화면 Chromium 1440/400(오류 0 · 페이지 넘침 0 · 1440 표 안 넘침 0 · CSV 2,122줄). 반증 1인 7건(중간 3 · 낮음~중간 1 · 낮음 3):

| # | 심각도 | 확정 | 지적 | 조치 |
|---|---|---|---|---|
| 1 | 중간 | 확정(실행) | 태그 없는 ESXi 호스트의 **지금 키** `fl:sha1(이름)` 이 같은 이름의 태그 있는 호스트 **옛 키**와 같다 — v2.902 가드(옛 키만 봄)를 비켜 거짓 '법인 불일치' 행이 뜨고 그 '고정 지우기' 가 쓰이는 고정을 지웠다(두 변형: 직접 키 행 · 옛 키 행) | 키 → 그 키를 지금 키·옛 키로 가진 구성원 법인(`keyCorps`) 하나로 두 행 모두 거름 · 불일치·보류·없는 서비스 행의 지우기는 `pins.clear onlyIfUnused`(지금 판정에 쓰는 고정이면 409 · 옛 키로 되짚지 않음) |
| 2 | 중간 | 확정(실행 · vSphere 동작은 추정) | instanceUuid 를 **일부** VM 만 못 읽으면(접근 불가 VM 등) 그 VM 의 옛 `iu:` 고정이 유령 — 정리 대상 | 지금 키가 moref 인 VM 이 있는 법인의 `iu:` 고정은 보류 `uuid-partial`(행에서 한 건씩 지울 수 있음) |
| 3 | 중간 | 확정(실행) | '고정 유지'·'불필요한 고정 지우기'·고정 지정이 서비스가 다른(충돌) 옛 키 고정을 묻지 않고 지우고 감사에 없음 · onlyIfRedundant 로 건너뛴 키도 옛 키가 먼저 지워짐 | 고정 유지는 같은 서비스(중복)만 · 지정·지우기는 지금처럼 함께 지우되 `aliasRemoved` 를 결과·감사에 · 건너뛸지 먼저 정한 뒤 옮김 |
| 4 | 낮음~중간 | 확정(코드+실행) | 법인 귀속을 모르는 구성원의 직접 키 고정이 '법인이 바뀐 구성원' 행 + 지우기 버튼으로 | 법인 '' 구성원은 불일치로 싣지 않음(F1 과 같은 규칙) |
| 5 | 낮음 | 확정(코드) | 없는 서비스를 가리키는 고정(dangling)이 어디에도 안 보임 · 고정 지정 확인과 쓰기 사이에 서비스가 지워지면 생김 | 검토 탭 '없는 서비스를 가리키는 고정' 카드(지우기) · 개수(`dangling` — 검토 필요 수에 포함) · 쓰는 순간 서비스 존재 재확인(409) |
| 6 | 낮음 | 확정(코드) | 새 수정 연산 감사에 되돌릴 근거가 없음 | 규칙·별칭·이름 규칙 대상 바꾸기 `from` · 전역 수정 `before` · 전역 삭제 이름·풀린 연결 수 |
| 7 | 낮음 | 추정 | vCenter 재설치로 moref 가 재사용되면 `vm:` 옛 키 고정을 다른 VM 이 승계 | **남김** — 옛 키에 다른 식별 근거가 없다(vmclone 도 같은 위험을 다룸). 조건이 좁다 |

검증: 새 시험 8건(수정 전 main 에서 7/7 실패 — 경합 시험은 반영 뒤 추가) · 변이 13/13(처음 11/13 — 남은 2건은 시험을 더해 잡음) · Chromium 1440/400 · 전량 verify.
반증이 '문제 없음' 으로 확인: 폴더 개명 깊이·길이 · 걷어 내기 합침 409 · 대상 바꾸기 같은 법인 확인 · 전역 연산 게이트 · 법인 쓰기 404→403 · 범위 계정 가림 · memo 키 · ghosts.prune 교집합.

## 8차 검토(2026-12-02 · main v3.64.1 · 표준 — 반증 1인) — 반영(v3.66.0 — 열린 PR #1199 가 v3.65.0 을 쓰고 있어 그다음 번호)

사용자 '서비스 인벤토리 8차 진행해, 표준으로'. 7차(v2.969) 이후 다른 세션 변경(+542/−71줄 — 물리서버 폴더 규칙 연동 v2.984~2.990 · 범위 서명 v3.23.2 · 158회차 · 데모 v3.31.0 · 163회차 글자 칸 400)을 반증 1인이 대조했다.
메인 직접 대조: 기존 시험 156건이 최신 main 에서 그대로 통과 · 반증의 재현 스크립트 5개를 메인에서 다시 돌려 F1 · F1b · F2 · F4 · F5 를 확인. 반증 실측 성능(30법인 · 구성원 6,600 · 고정 5만 · 법인당 물리서버 폴더 규칙 500):
`bmFolderMapOf` 중앙값 8.1ms · `buildInventory` 76.4 → 93.4ms — O(N²) 없음.

| # | 심각도 | 확정 | 지적 | 조치 |
|---|---|---|---|---|
| F1 | 중간 | 확정(실행) | 물리서버 폴더 저장소를 못 읽으면 그 규칙을 '없음' 처럼 건너뛰어, 규칙을 뒤집은 고정이 '불필요한 고정' 으로 보였고 그 지우기가 사람이 정한 소속을 지웠다(복구 뒤 규칙 쪽 서비스로). 같은 계열(기존): VM 태그를 못 읽는데 이름 규칙으로 정해진 판정 | 윗 순위 입력을 못 읽고 아래 순위로 정한 판정에 `unchecked` — 드리프트 · 불필요한 고정이 아님 · 그 지우기와 '고정 유지' 는 409(전용 문구) · 메인 `meta.bmFoldersUnread` + 화면 띠 · CSV 드리프트 칸 '모름' |
| F2 | 중간 | 확정(실행) | mock 에서 넣은 데모 트리(전역 15 · 법인 20 · 고정 18 · 태그 카테고리)가 live 로 바꾼 뒤에도 운영 저장소에 남아 실제 판정 · 응답에 섞였다 | mock 이 아니면 **사람 손이 닿지 않은 법인의** 데모 표지 항목만 걷어 낸다(`purgeSvcInvDemoIfLive` — 저장소 세대마다 한 번 · 아래 재확인 G1~G3). 사람이 만든 서비스 · 그것이 연결한 데모 전역 · 사람의 고정은 남긴다 |
| F5 | 중간 | 확정(실행) · 기존 | 비관리자(전체 범위) 판본이 이름은 가리면서 키 `fl:sha1(주소)` 를 원문으로 실었다 — 대역 전수로 주소 복원(16ms) | 가림 판정 `keyMask(admin, hide)` 하나 — 범위 'bm' · 비관리자 'fl' · 관리자 '' · 서비스 인벤토리와 물리서버 폴더 라우트 전부 · 원문 fl: 쓰기 거부 |
| F3 | 낮음 | 확정(코드) | 물리서버 폴더 경로 · 규칙 미리보기(경로별 서버 수)를 `bm-folders` 도구 접근 없이 열었다(물리서버 폴더 쪽은 svcLinks 를 svc-inventory 접근으로 거른다) | 접근이 없으면 경로 목록 [] + `bmFoldersDenied` · 규칙 만들기 · 바꾸기 403(지우기는 허용) · 캐시 열쇠에 접근 여부 |
| F4 | 낮음 | 확정(실행) | `bmrule.*` prefix 가 객체 · 배열이면 '[object Object]' · 'DB,X' 규칙으로 저장되거나 500 | 쓰기 라우트 `textFields` 를 글자 칸 전부로(op · corp · prefix · path · name · value · id · serviceId · entryId · label · kind · match · globalId · owner · note) |
| F6 | 낮음 | 확정(코드) | 법인 항목 정리 미리보기 개수에 물리서버 폴더 규칙이 없었다(지우기는 지운다) | `counts.bmFolderRules` · 확인 문구에 표시 |

남김(결함 아님): '수집 서버 목록에 있음' 보류의 시한은 서버가 아니라 수집 서버의 마지막 성공 기준(설계 의도) · 캐시를 놓친 메인 GET 이 `bmFolderMapOf` 를 두 번 계산(약 8ms).

사용자 요청 함께 반영 — **서비스 속성은 '⚙ 설정' 을 눌렀을 때만**(평소 숨김 — 표를 넓게): 트리에서 서비스를 고르면 툴바(＋ 폴더 · ＋ 서비스 · ⊕ 한 대씩 고정) 옆에 '⚙ 설정' 이 생기고,
누르면 툴바 바로 아래에 속성 카드가 열린다(조회 전용 · 등록 해제 법인은 조회 전용 카드). 다른 서비스를 고르거나 저장에 성공하거나 '닫기' 를 누르면 닫힌다.

#### 8차 반영 반증(같은 1인 재확인) — 높음 1 · 중간(추정) 1 · 낮음 3 · 전부 반영

| # | 심각도 | 확정 | 지적 | 조치 |
|---|---|---|---|---|
| G1 | 높음 | 확정(실행) | F2 정리가 고정을 `by === 'demo'` 로 골랐다 — `by` 는 쓴 사람의 사용자 이름이라 **'demo' 라는 실제 계정의 고정이 조회마다 지워졌다** | 고정은 가리키는 서비스(s_demo_)와 지운 법인으로만 고른다 · 정리 결과를 감사 로그(system)에 |
| G3 | 중간 | 추정 | 데모 트리를 실제로 써 온 포탈(실제 vCenter id 가 목 id 와 같음)은 업그레이드 직후 사람이 쌓은 소속을 잃는다 | **사람 손이 닿은 법인은 통째로 건너뛴다**(`touchedDemoCorps` — 데모 서비스 속성이 시드와 다름 · 시드에 없는 규칙 · 사람의 고정) |
| G2 | 낮음 | 확정(코드) | 런타임 설정을 잠깐 못 읽으면 getDataSource 가 live 로 판정해 데모 포탈의 데모 트리를 지웠다 | `dataSourceUnread()` 면 건너뛴다 |
| G4 | 낮음 | 확정(실행) | 미지정 베어메탈 묶음이 '태그 확인 안 됨' 으로 보였다 | 묶음에 `uncheckedBm`(물리서버 폴더 확인 안 됨) 따로 |
| G5 | 낮음 | 확정(코드) | 가린 키 안내 문구가 범위 계정 · 서비스태그만 말함 · 도구 권한 없는 계정의 물리서버 폴더 규칙 '대상 바꾸기' 가 열림(서버 403) · `meta.bmFoldersUnread` 가 저장소 손상만 봄 | 문구 · 버튼 잠금 · 판정에 쓴 것과 같은 기준(`bmFolderMapOf` null) |

남김: 'demo' 라는 실제 계정이 손대지 않은 데모 법인의 데모 서비스에 건 고정은 데모 고정과 구별되지 않아 그 법인과 함께 걷힌다(데모 서비스를 가리키므로 그 서비스와 운명이 같다 — 조건이 좁다).

검증: 새 시험 `svcInventoryReview8`(13건 — 수정 전 9/9 실패 · 재확인분 4건) · 변이 28/28(20 + 재확인 8) · 기존 시험 1건 갱신(5 R2 — 정리 개수에 `bmFolderRules: 0`) · 반증이 돌린 관련 시험 31파일 338/338.

## 8차 보강(2026-12-02 · main v3.66.0 · 5축 점검 + 반증 1인) — 3단계 릴리스

사용자 '서비스 인벤토리 8차 진행해, 표준으로'(같은 요청이 다시 옴) → 8차 보강 '5축 점검'(8차는 반증 1인뿐이었다 — 2026-11-27 규칙 '기능 작업의 기본 검증 = 5축 + 반증') →
확정 약 40건 · '전부 · 3단계 릴리스(A 데이터 손실 · 쓰기 안전 → B 표시 정확성 · 화면 → C 성능 구조)'. 5축(판정 · 범위·가림 · 쓰기 안전 · 성능 · 화면)은 각각 기본 모델 에이전트 1인이 읽기 전용으로 보고,
메인이 재현 스크립트를 다시 돌려 확정분만 받았다(2축 재현 시험 C 의 실패는 viewer 에 '도구' 권한이 없어 403 을 받은 시험 데이터 문제였다 — 결함 아님).

**정정(8차 반영분의 결함)**: 8차가 넣은 데모 정리가 지울 것이 0건이어도 저장소 세대마다 쓰기 · 감사를 되풀이했고(쓰기 5회에 '0건' 감사 5줄 · 매번 약 100ms),
사람이 고친 데모 전역을 걷었다. 8차 반증 · 재확인이 잡지 못했다 — A13 · A14 로 고쳤다.

### A단계(데이터 손실 · 쓰기 안전 — 18건)

| # | 축 · 심각도 | 지적(확정 · 재현) | 조치 |
|---|---|---|---|
| A1 | 판정 · 중간 | 스캔 대역 파일을 못 읽으면 스캔 라벨 순위를 '없음' 처럼 건너뛰어, 라벨을 뒤집은 고정이 '불필요' 로 보이고 지워졌다(복구 뒤 소속이 옮겨 감) | `scanRangesLoadError` → `scanWhy 'entries-unread'` · 아래 순위 판정 `unchecked` · sourceErrors · 미지정 묶음 '스캔 대역을 못 읽음' |
| A2 | 판정 · 중간 | 수동 분류(fleet-tags)를 못 읽으면 '베어메탈' 로 정한 서버가 목록에서 빠져 그 고정이 유령 → 정리로 지워짐 | fleet-tags · fleet-assign 읽기 오류를 `bmBlockedSources` 에(보류) |
| A3 | 쓰기 · 중간 | 서버 분류가 던지면 베어메탈 목록이 통째로 비어 고정이 유령 → 정리 | 분류 실패를 `bmBlocked`(fail-closed) |
| A4 | 판정 · 낮음~중간 | VM 폴더 경로를 모르면(REST 폴백 · 구버전 엣지) 폴더 규칙 순위를 확인하지 못했는데 '불필요한 고정' 이 됨 | undefined(모름)와 null(vApp)을 나눠 폴더 규칙이 있는 법인에서 `unchecked` |
| A5 | 판정 · 낮음 | 다른 법인 직접 고정이 같은 법인 옛 키 고정을 가려, 불일치 행 지우기 뒤 숨은 고정이 살아남 | 같은 법인 별칭 고정을 쓰고 다른 법인 직접 고정은 불일치 행으로 |
| A6 | 범위 · 중간 | 한 대씩 고정이 쓰기 범위 밖 다른 법인 고정을 덮어씀(지우기는 막히는데 지정은 통과) | 그 법인 쓰기 범위가 있을 때만 덮어씀(`otherCorp` · 409) |
| A7 | 쓰기 · 낮음 | 디스크 쓰기 실패 뒤 재저장이 없어 재시작 때 변경 유실 · '다시 시도' 문구로 다시 누르면 409 · store.reset 실패가 200 | 점점 늘려 재저장(1~60초) · 500 `applied` 와 사실대로 문구 · `meta.storeUnsaved` 띠 · reset 실패 500 |
| A8 | 쓰기 · 낮음 | 법인 id `__proto__` · `constructor` 가 Object.prototype 을 오염 · `toString` 등은 500 | `unsafeCorpId` 400 · `corpOf` 는 자기 키만 · normalizeMap 이 그런 키를 싣지 않음 |
| A9 | 쓰기 · 낮음 | keys 원소 · key · expect 의 강제 변환 함정이 500 | op 라우트에 `stripCoercionTraps` |
| A10 | 쓰기 · 잠재 | 판정에 기대는 고정 쓰기가 판정 세대와 쓰는 세대를 대조하지 않음(지금은 gather 가 양보하지 않아 재현 불가) | 세대가 다르면 409 · 시험용 끼어들기 지점 |
| A11 | 쓰기 · 낮음 | 지운 · 덮어쓴 고정의 이전 서비스가 감사에 없음(고정 파일은 변경 백업 밖) | 서비스별 개수 + 앞 15건 이전 값(`prevPinsText`) |
| A12 | 쓰기 · 낮음 | 법인 항목 정리가 expect 없이 지움 · 물리서버 폴더 규칙 추가가 미리보기와 대조하지 않음 | expect 필수(400) · 추가는 `expect { members, kept }` 대조(409) |
| A13 | 성능 · 쓰기 · 중간 | (8차 결함) 데모 정리가 0건 쓰기 · 감사를 세대마다 되풀이 | 계획 먼저(`planDemoPurge`) · 0건이면 쓰지 않음 · 깨끗하면 고정 훑기 생략 |
| A14 | 쓰기 · 낮음 | (8차 결함) 사람이 고친 데모 전역을 걷음 | 시드 값과 다르면 남김 |
| A15 | 성능 · 쓰기 · 낮음 | 0건 쓰기도 세대를 올려 판정 memo 를 깨고 파일 전체를 다시 씀 | mutate fn `{ noop }` — 고정 · 유령 정리 · 옛 키 옮기기 · 서비스 삭제의 고정 정리 |
| A16 | 범위 · 낮음 | 범위 계정 큐에 함대 전체의 못 읽은 출처 수 · 종류 | 범위 계정에는 [](보류 여부만) |
| A17 | 범위 · 낮음 | 스캔 라벨 403 문구가 같은 DataCenter 의 쓰기 밖(조회 밖 포함) 법인 수를 알려 줌 | 개수 없는 문구 |
| A18 | 범위 · 낮음 | 입력 오류 원문(sourceErrors)이 비관리자에게 감 | 전체 범위 관리자만 |

#### A단계 반증(같은 1인 · 4회) — 1회차에서 구조 결정 1건

**1회차(N1~N8)** — 고친 결함 9건은 모두 막혔으나 수정이 새 문제를 만들었다:
- **N1(낮음~중간 · A6 의 부작용 · 사용자 결정)**: 덮어쓰기를 막자 귀속이 B → A 로 바뀐 서버를 범위 계정끼리는 아무도 고정할 수 없었다(전체 범위 관리자만 풂).
  사용자 선택 **'법인별 고정으로 구조 변경'** — 고정은 (법인, 키) 쌍이다. 키 하나의 기록 = 대표 고정 + `others`(법인별 · 파일 형식 호환), 판정 · 쓰기는 순수 모듈
  `servicemap/pins.js`(`pinFor` · `withPin` · `withoutPin` · `pinEntries`)만 쓴다. A 는 바로 고정하고, B 의 고정은 잠든 채 남아 귀속이 돌아오면 다시 쓰인다(막힘도 손실도 없다).
  판정 · 유령 · 보류 · 등록 해제 · 불일치는 (법인, 키)마다, 쓰기(지정 · 지우기 · 고정 유지 · 옛 키 옮기기 · 유령 정리 · 법인 정리 · 서비스 삭제 · 데모 정리)는 그 법인 고정만 고친다.
- N2(옛 키 행 버튼이 아무 일도 안 함 — 법인별 고정으로 해소) · N3(초기화가 손상본을 못 옮겨도 진행해 재저장이 원본을 덮음 — 옮기지 못하면 초기화하지 않고 500)
  · N4(폴더 경로 null 도 vApp 만이 아님) · N5(유령 정리 · 규칙 추가도 판정 세대 대조) · N6(감사의 바뀐 키 목록) · N7(확인 안 됨 원인 `uncheckedBy` · 고정 구성원 `autoUnchecked`) · N8(물리서버 폴더 쓰기의 법인 id).

**2회차(B1~B7)** — 법인별 고정 구조에서 다른 법인 고정을 건드리거나 사람 고정을 잃는 경로는 없었다. 낮음 7건:
- B1(**N6 수정의 회귀** — 대량 쓰기에서 이전 값이 감사 상한에 잘림 → 이전 값을 먼저 · 글자 수 상한) · B2(다른 법인 고정 9개째부터 조용히 버려짐 → 상한 16 · 가장 오래된 것을 뺌)
  · B3(구버전으로 되돌리면 대표만 읽어 지금 쓰는 고정이 사라짐 → 쓴 법인이 대표) · B4(N4 로 vApp VM 이 영원히 확인 안 됨 → 수집기 `vmParentless` 로 '위치 없음' 만 null)
  · B5(쓰기 뒤 others 가 동결되지 않음) · B6(한 키 여러 행의 React 열쇠 · 보류 시작 시각) · B7(범위 계정에 범위 밖 법인의 잠든 고정 행 — 법인 수 단서 · 처리할 수 없는 행 → 싣지 않음).

**3회차(C1~C3)** — 낮음 3건: C1(범위 계정 구성원 행의 불일치 표지가 범위 밖 법인 고정에도 섬 → 범위 안 법인이 있을 때만 · `pinMismatch.corps`) ·
C2(parent 를 못 읽은 VM 도 '위치 없음' 으로 단정 → 모름) · C3(다른 법인 고정 상한을 넘어 빠진 잠든 고정이 감사에 없음 → 감사).
**4회차 — 빈틈 3개**: 여러 잠든 고정의 범위 표지 · 증분 수집 경로(`updateSession` — `missingUnknown`)는 위치 없음을 단정하지 않음 · 옛 키 옮기기 감사.
(정정 2026-12-02 B단계: 이 절은 처음에 '3회' 로 적고 3 · 4회차를 빠뜨렸다 — v3.68.0 커밋 6bbee4f6 · 76c50a9a 기준으로 채움.)

시험: `svcInventoryReview8b`(24건) · 기존 시험 갱신 4건(5c 3차 반증 2 — A16 · 6 '6차 3' r6 — 법인별 고정으로 옆에 옮김 · 6 '6차 4' · '6차 5' — B7). 변이 A 28/28 · 법인별 고정 · N 20/20 · B 8/8 · C 2/2 · 4회차 2/2.

### B단계(표시 정확성 · 화면 — 판정 9건 D1~D9 · 화면 13건 W1~W13)

| # | 축 · 심각도 | 지적(확정 · 재현) | 조치 |
|---|---|---|---|
| D1 | 판정 · 중간 | 백업 칸이 Bareos 판정 코어와 따로 놀아 사람이 멈춘 실행 · 꺼 둔 잡 · 막 등록한 잡 · 첫 실행 중 · Director 를 못 읽는 법인(옛 성공 시각)을 모두 '실패·지연' 으로 셌다 | `backupOf` 가 `bareosClass` 와 `directorInfo`(→ `directorState` resultsKnown · partial)를 그대로 쓴다 — 실패·지연 · 백업 전 · 잡 꺼짐 · 취소 · 성공 · 잡 없음 · 모름. 잡 유무 · 꺼짐은 결과를 몰라도 센다(corpCounts 와 같음) · `meta.backup.resultsUnknown`(범위 안 법인 수) |
| D2 | 판정 · 중간 | 전역 서비스 합계 · 칸이 못 읽은 법인 · 첫 수집 전 법인을 표지 없이 뺐다(부분 합) | 연결된 법인 전부에 칸(`empty` · `stale` · `held`) · `globals[].partial` · 법인 행 `held` · `meta.heldCorps`(범위 안) · 화면 '…' 칸 · '+?' 합계 · '일부 모름' · 할당 · 장애 '—' |
| D3 | 판정 · 낮음 | CSV 드리프트 칸이 '고정 유지' 로 검토한 드리프트를 '같음' 으로 적었다 | '다름 — 고정 유지 검토함(자동: …)' · 백업 칸 모르는 값은 '모름'(영문 코드 금지) |
| D4 | 판정 · 낮음 | 폴더 경로를 256자에서 자른 뒤 비교 — 세그먼트 경계가 아닌 곳에서 걸리고 257자 규칙은 영영 안 걸렸다 | 자르지 않는다(비교는 접두 길이에 비례) · 4096자를 넘는 경로는 모름(폴더 규칙이 있으면 확인 안 됨) |
| D5 | 판정 · 낮음 | 중앙 OME 장치 · 베어메탈로 정한 vCenter 호스트가 '수동 등록' 으로 표기 | `scanWhy 'outside-registry'` → 사유 'iDRAC 등록부 밖 출처' |
| D6 | 판정 · 낮음 | vCPU · VM 메모리 · 베어메탈 메모리의 모름을 세지 않아 부분 합이 표지 없이 나왔다 | `alloc.vcpuUnknown · vmMemUnknown · bmMemUnknown` · 카드 '모름 n대' |
| D7 | 범위 · 낮음 | 오류 원문(sourceErrors)을 받지 않는 계정은 '확인 안 됨' 의 이유를 알 수 없었다 | `meta.uncheckedBy`(범위 안 원인별 수) → 화면 띠 |
| D8 | 판정 · 낮음 | 수동 소속(fleet-assign)을 못 읽는 동안 귀속이 빈 서버가 '어느 규칙에도 맞지 않음' | `corpWhy 'assign-unread'` → 사유 · 묶음 '수동 소속을 읽지 못함' |
| D9 | 판정 · 낮음(추정 → 확정) | 태그 인벤토리(약 6시간마다)를 읽은 뒤 생긴 VM 의 빈 태그를 '읽었고 없음' 으로 봐 이름 규칙 판정이 확인 안 됨이 아니었다 | 태그 수집기가 연결을 읽을 때 있던 VM 목록(`tagInv.tagVms` — 엣지 push 는 `sanitizeTagInv` 가 정제)에 없는 VM 의 빈 태그 = 모름(`tagVmKnown`). 목록이 없는 보고(구버전 엣지 · 목)는 지금까지처럼 |
| W1 | 화면 · 중간 | 데이터가 있는 상태에서 재조회가 실패하면 표시가 없었고, 그 상태로 저장하면 옛 값 화면으로 카드가 닫혔다 | 한 줄 띠(원인 요약 · '자세히' 로 ErrorBox · 다시 읽기) · 쓰기 뒤 재조회 실패면 경고 + 카드 유지(`reloadFailed`) |
| W2 | 화면 · 낮음 | 물리서버 폴더 저장소를 못 읽었는데 '폴더가 없습니다' | 소속 규칙 탭에 `bmUnread` — '저장소를 읽지 못해 폴더 목록을 모릅니다' |
| W3 | 화면 · 낮음(8차) | 늦게 끝난 저장이 그 사이 연 다른 서비스 카드를 닫음 · 삭제도 선택을 옮김 | `onClose(id)` 함수형 갱신 · 삭제는 그 서비스가 골라져 있을 때만 |
| W4 | 화면 · 낮음(8차) | 축 왕복 뒤 카드가 다시 그려져 저장 안 한 편집이 사라짐 · 같은 노드 재선택이 카드를 닫음 | 축을 바꾸면 닫는다 · 같은 서비스 재선택은 유지 |
| W5 | 화면 · 낮음~중간 | 400px 에서 공백 없는 64자 이름이 페이지를 317px 넘침(구성원 표 머리 · 법인 전용 서비스 목록 · 전역 머리) · 1440 서비스 표 이름 열이 넓어져 뒤 열이 숨음 · 매트릭스 고정 열 616px | 굵은 이름에 `overflowWrap: anywhere` · 서비스 이름 열 최대 300px · `.svcinv-stick` 최소 min(30vw,170px) · 최대 min(40vw,220px) |
| W6 · W7 | 화면 · 낮음 | 베어메탈 확인 안 됨 원인 · 서비스 행 확인 안 됨 수 · 결과 문구의 stale · unknown | 이유 칸 원인 · 서비스 행 '확인 안 됨 n' 배지(W7 은 A단계 문구에서 함께 해소) |
| W8 | 화면 · 낮음 | 띠가 없어진 화면 이름 '물리서버 폴더 화면' 으로 안내 | '특수 기능 › Bare Metal Server' · 초기화는 전체 범위 관리자 |
| W9 | 화면 · 낮음 | 트리 노드 · 전역 목록 · 매트릭스 · KPI 카드에 키보드가 닿지 않음 | `pressable`(공용 `shared.jsx Card` 포함 — 누르는 카드만) · 포커스 테두리 |
| W10 | 화면 · 낮음 | 백업을 못 읽거나 Bareos 미사용이어도 '백업 실패 0' | `backupFailOf` — 해당 없음 · 모름 · 모름 n대 |
| W11 | 화면 · 낮음 | 400px 에서 서비스를 고르면 ⚙ 설정이 트리 아래로 밀려 보이지 않음 | 좁은 화면(< 1100px)에서 서비스를 고르면 툴바로 스크롤 · 트리 상자 34vh |
| W12 | 화면 · 낮음 | 1440 미지정 구성원 표(이유 칸)에서 '호스트 · IP' 열이 표 안 스크롤 뒤로 숨음(97px) | 이유 칸 최소 130px · 표 최소 폭 +60 · 호스트 칸 줄바꿈 → 0px |
| W13 | 화면 · 낮음 | 500 applied(반영했지만 디스크에 못 씀)를 실패로 그려 다시 읽지 않음 | 반영된 것이라 다시 읽고 경고로 알린다 |

#### B단계 반증(같은 1인)

**1회차** — 깨진 것 넷 + 낮음 여섯(모두 반영):
- **1(중간 · 이번 수정이 만든 결함)**: D9 첫 설계(처음 본 시각 `_vmSeen`)는 '처음 본 시각' 이 화면을 처음 연 시각이라, VM 이 생긴 뒤 아무도 안 열었다가 태그를 다시 읽은 경우 · REST 폴백으로 키가 `iu:` ↔ `vm:` 로 바뀐 경우 ·
  vCenter 를 껐다 켠 경우 오래된 VM 까지 '확인 안 됨' 이었다(실행 재현 3건). 부분 수정을 멈추고 **수집기 자료로 재설계** — 태그를 읽을 때의 VM 목록(`tagVms`).
- 2(중간 · 기존): 매트릭스 고정 열이 긴 이름 하나로 616px — 폭 상한(처음 넣은 줄바꿈만으로는 글자 단위로 꺾여 26px 가 됐다 — Chromium 실측으로 잡아 최소 폭을 더함).
- 3 지역 합계 장애가 보류 빈 칸을 '읽은 법인' 으로 세어 '0' · 4 데모에서 Bareos 사용 법인을 파일 설정으로, Director 를 데모 설정으로 봄(출처 둘 → `effectiveSettings` 하나) ·
  5 좁은 화면 스크롤 여백(머리글 약 90px) · 6 저장 뒤 재조회 실패 경고가 카드 위치에서 안 보임(카드 안에도) · 7 `resultsUnknown` 을 화면이 안 씀 ·
  8 '+?' 문구가 사실과 다름(못 읽는 법인은 마지막 값이 합계에 들어 있다 · 보류 법인에 베어메탈만 있으면 표지 없이 숫자) · 9 '모름' 칸을 누르면 '구성원이 없습니다' · 10 `VM_SEEN_MAX` 주석(재설계로 해당 없음).
- 추가(메인 측정): 연결 법인 전부에 칸을 만들면서 빈 칸 하나가 404B 라 전역 응답이 현실 규모 0.75 → 1.6MB — 빈 칸을 짧은 형태로(약 90B).
- 고치지 않은 것(타협): Director 상태 변화는 입력 수집(스냅샷 세대 단위)에 묶여 늦게 반영된다 — 상한은 **수집 한 주기(그 주기의 vCenter 수집이 모두 끝나야 세대가 바뀐다 ·
  고RTT 법인이 있으면 90초 이상) + 응답 memo 12초**(Bareos 화면은 폴러 틱마다 — 폴러 기본 60초라 같은 차수). '입력 다시 읽기' 로 바로 넘길 수 있다. 고친다면 입력 수집은 VM 마다
  Bareos 원값만 모으고 분류(`backupOf`)를 판정 memo(키에 `pollerStatus().at`)로 옮긴다(2회차 반증 제안 — C단계 후보).

**2회차** — 1회차 10건 반영은 실행으로 모두 확인(D9 재설계로 1회차 오판 셋이 구조적으로 사라짐). 새로 생긴 낮음 3건 반영:
- 1 저장 뒤 재조회 실패 경고가 그 뒤 다시 읽기에 성공해도 카드 안에 남음 → 화면을 다시 읽으면(`loadedAt`) 내린다.
- 2 `tagVms` 가 상시 폴링 응답(`/vcenters` 60초 · `/overview` 15초 — 롤업 sites)에 실림(원문 +13.6% · gzip +31%) → 롤업 sites 에서 뺀다(판정용 원본은 그대로).
  같은 응답의 나머지 `tagInv`(약 83% · 웹은 읽지 않음)는 원래부터 있던 별건 — 이번에 손대지 않았다.
  → **정정(v3.74.0 에서 고침)**: 롤업 sites 에서 `tagInv` 를 통째로 뺐다(소비처 0건 전수 확인 · 원본 `snap.vcenters[].tagInv` 는 그대로). 목 20 vCenter 실측
  `/vcenters` 476,434B → 79,350B(gzip 64,608B → 6,253B) · `/overview` 481,614B → 84,503B. 회귀 `server/test/rollupSitesTagInv3740.test.js` · 규칙 `docs/rules/perf-db.md` '롤업 O(N)'.
- 3 `tagVms` 상한(50,000)에서 잘리면 뒤쪽 VM 이 '그 뒤에 생김' 으로 굳음 → `tagVmsTruncated` 이면 목록에 없는 VM 은 모름(null).
- 문서로 남길 것: 엣지가 구버전(`tagVms` 를 보내지 않음)인 동안 그 엣지가 맡은 vCenter 는 D9 이전 동작(빈 태그 = 읽었고 없음) · REST 폴백 주기는 원래부터 전 VM 태그 확인 안 됨.

시험: `svcInventoryReview8c`(서버 17건 — 수집기 진입 · 엣지 정제 · 롤업 응답 포함) · 웹 `svcInventoryText8c`(19건 — 서버 CSV 문구와 화면 문구 대조 · 서버 사유 전수 대조 · 화면 배선 소스) · 계약이 바뀐 기대값 2곳(5 'M1' · 웹 backupView). 변이 서버 25/25 + 반증 반영 9/9 + 2회차 4/4 · 웹 11/11 + 5/5.
Chromium(1440 · 400, 목 서버 + 응답 주입): 페이지 넘침 0 · 오류 0 · 띠 · '…' 칸 · '+?' · 카드 문구 · 재조회 실패 띠 49px(1440) · 카드 유지 · 늦은 저장 · 축 왕복 · 같은 노드 · 키보드(Tab → 노드 → Enter 선택) · 400 ⚙ 화면 안 · 1440 미지정 표 스크롤 0.


### C단계(성능 구조 — 4축 F1 · F2 · F4~F6 · F8, F3 · F7 은 A단계)

전형 규모(30법인 · 구성원 6,520 · 서비스 9,000 · 고정 5만) 실측 — 반증이 기준 · 변경을 두 번씩 다시 재 확인한 값:

| 항목 | 전 | 후 | 조치 |
|---|---|---|---|
| 메인 조회 판정 miss 최장 블록 | 313~373ms | 64~70ms | C5 판정 · 집계 · 큐를 **생성기 하나**로 — 동기 판(시험)과 15ms 조각 양보 판(라우트 `createYielder`)이 같은 코드 · C9 입력 수집 반복도 양보 |
| 같은 조회 총 시간 | 247~316ms | 217~259ms | **같은 수준**(잡음 범위 — 처음 '316 → 234' 로 보고했다가 반증이 재현하지 못해 정정) |
| 판본 6개 번갈아 18요청 | miss 18 · 블록 합 2,757~3,244ms | miss 6 · 226ms | C1 판정 core(색인 · resolveMember)를 판본 밖 키로 한 번 · C4 판본 memo LRU 8 + 세대 축출 + 진행 중 약속 공유 |
| 큐(운영자 · 전 법인) | 43~75ms · 850KB | 6.6~10ms · 359KB | C6 유령 · 보류의 보이는 키 순 정렬은 판본마다 한 번 · 드리프트 · 불일치는 '전체 수 + 앞 500' |
| 메인 응답 | 11.1MB | 6.9MB | C10 빈 서비스 · 전역 집계는 null + `emptyStat` 한 벌(새 화면이 `?compact=1` 로 청할 때만 — 옛 번들 보호) · C3 빈 집계 공유 · C2 전역별 서비스 묶음 한 번 |
| 같은 세대 쓰기 10회 뒤 힙 | +92~129MB | +0~1MB | C7 `memoJson` `genKey`(저장소 rev 를 세대 조각으로) · `dropSuperseded`(서비스 인벤토리만) |
| 고정 1건 쓰기(5만) | 46~52ms | 38~41ms | C8 개수를 한 번 센 목록으로(나머지는 얕은 복사 · 동결 — 구조 변경은 타협) |

**반증(같은 1인 · 2회)** — 판정을 틀리게 만드는 결함 없음. 1회차: 판정 도중 쓰기가 끼면 옛 rev 응답 한 벌이 캐시에 남음 · 압축 응답이 업그레이드 전 탭(옛 번들)을 깨뜨림 ·
드리프트 상한 문구 · core 상한 상수 · 측정 문구(총 시간 과장 — 정정). 2회차: 1회차 반영의 '마지막에 시작한 세대' 규칙을 공용 캐시에 두면 앞서 잡은 스냅샷으로
`await` 뒤에 부르는 호출부(insights fleet-corp)에서 새 세대 값을 버림 → **opt-in**(키를 요청 시작에 동기로 만드는 서비스 인벤토리만).
남긴 것(타협): F2 고정 저장 구조(Map · 법인 조각 · 증분 저장)는 범위 밖 — 5만 건에서 쓰기 1건 약 40ms + 저장 직렬화 약 35ms가 남는다 ·
F8 등록부 3회 복제(`loadRegistry` structuredClone — 입력 수집의 약 17%)는 iDRAC 등록부(자격증명 포함) 모듈 API 변경이라 범위 밖 ·
Director 상태 반영 지연(B단계)은 그대로.

시험: `svcInventoryReview8d`(서버 8건 — 동기 판 = 양보 판 · core 재사용 · 판본 공유 · 동시 요청 · 세대 축출 · 압축 · 캐시 경합 · 큐 상한 · 고정 개수) · 웹 8c 에 C10 2건 ·
기존 시험 갱신 1곳(5b memo 상한 4 → 8). 변이 C 17/17.

## 예약된 버그 수정 — 6차와 함께 반영함(사용자 2026-11-05 '향후 버그 수정 작업으로 예약해줘' → '이번에 함께')

> 사용자 원문: "1. 서비스별 인프라, 법인별 인프라에 추가된 항목에 대한 수정/삭제 기능 추가 2. 추가에 필요한 입력창은 항상 open 하지 말고, 추가 버튼을 누를때만 보여지고
> 입력할 수 있게, 이 작업은 지금 수행하지 말고, 향후 버그 수정 작업으로 예약해줘". 아래 현황은 예약 시점(main 466da7b9) 코드에서 확인한 것이다.

| # | 대상 | 지금 | 할 일(제안 — 착수 때 확정) |
|---|---|---|---|
| 1-a | 전역 서비스(서비스별 인프라 · 왼쪽 목록) | 추가(`global.add`)만 화면에 있다. 서버에는 `global.update`·`global.remove` 가 있는데 버튼이 없다 | 전역 서비스 행에 수정(이름·등급·담당자)·삭제 — 전체 범위 관리자만(`FLEET_OPS` 와 같음) · 삭제는 연결된 법인 서비스 수를 보이고 확인(연결만 풀린다 — 법인 서비스는 남는다) |
| 1-b | 폴더(법인별 인프라 · 트리) | 추가(`folder.add`)만 있다. 서버에 `folder.remove` 는 있으나 버튼이 없고, 이름 바꾸기는 서버에도 없다 | 폴더 노드에 이름 바꾸기·삭제 — 이름 바꾸기는 새 연산(`folder.rename`: 그 아래 서비스 경로까지 함께 · 개수 미리보기) · 삭제는 비어 있을 때만 또는 안의 서비스를 상위로 옮길지 확인 |
| 1-c | 법인 서비스 | 속성 카드에 수정·삭제가 **이미 있다**(`service.update`·`service.remove`) | 손대지 않음(필요하면 목록 행에서도 열리게) |
| 1-d | 소속 규칙(폴더 규칙 · 별칭 · 이름 규칙) | 지우기만 있고 수정은 없다 | 행에서 대상 서비스 바꾸기(같은 값 유지) — 지우고 다시 넣는 두 단계 사이에 소속이 비지 않게 한 연산으로 |
| 2 | 항상 열려 있는 입력칸 | '새 전역 서비스' 입력칸(`GlobalAxis.jsx`)·소속 규칙 탭의 폴더 규칙·이름 규칙 추가칸(`Queues.jsx RulesView`)이 늘 펼쳐져 있다. 법인 폴더·서비스 추가는 이미 '＋ 폴더'·'＋ 서비스' 를 눌러야 열린다 | '＋ 추가' 버튼을 눌렀을 때만 입력칸을 연다(취소·저장 뒤 닫힘) — 법인 축의 기존 방식과 같게 |

착수 전 확인할 것: 미지정 묶음의 '이 폴더를 연결'·'서비스로 만들기' 와 '그 법인에만 있는 서비스 — 전역에 연결' 선택칸은 항목마다 붙은 연결 동작이라 '추가 입력칸' 에 넣지 않았다(필요하면 함께). 검증 수준은 착수 때 사용자에게 묻는다.

## 폴더 규칙 상세(servicemap/CLAUDE.md 에서 옮김 — 8차, 그 파일 크기 상한)

- **스캔 엔트리 id 는 세 경로**: 등록부 `scanRangeId` · 엣지 push(`fleetPush` → `central/fleet.js` — 필드 없음 = null) · 수집 서버 pull(`collector/agent.js buildExport` →
  `remoteInventory.js SERVER_STR_KEYS` — 필드 없음 = 구버전). 판정은 `scanInfoOf` 하나(모르는 엔트리 · 구버전 · **못 받음(not-reported)** · 수동 등록을 나눈다 — R6·R18).
  엣지·수집 서버 출처인데 그 서버 기록이 없으면 '못 받음' 이지 수동 등록이 아니다(2차 반증 1). 수집 서버 경로가 id 를 주지 않으면 같은 서비스 태그의 엣지 push 값을 쓴다(값이 갈리면 쓰지 않는다 — 2차 반증 5).
  v2.901(점검 E4 · E5): 엣지 push 의 **등록부 밖 장치(OME · 수집 서버 경유 — 중앙 fleet `edgeSource`)** 의 빈 scanRangeId 도 '못 받음'(`edgeScanReportable`) · 태그 폴백은
  그 엔트리의 DataCenter 가 서버 법인의 DataCenter 와 같을 때만(모르거나 중앙에 없는 엔트리면 쓰지 않는다 · 빈 값은 그대로).

## 이력

- 1차(2026-11-03): 서비스 축 + 서비스별 표. 태그 1순위.
- 2차: 폴더 트리 · 법인별 관리 · iDRAC 식별 서버 추가 모달 · 호스트를 구성원에 포함 · 수동 1순위.
- 구현(2026-11-04, v2.887): 시안 2(카탈로그 + 매트릭스) · 1+2단계 전부 — §구현(v2.887).
- 3차(2026-11-04): "한번 더 생각해서" — 폴더 규칙 1순위 · 자동 생성 금지 · 출처별 묶음 · 호스트 파생 · 고정 + 드리프트 · instanceUuid · 속성 3개 · 서비스명 묶기 · 이름 변경. 이 문서와 프로토타입은 3차 기준.
- 8차(2026-12-02): 반증 1인 6건(중간 3 · 낮음 3) + 재확인 5건(높음 1 · 중간 1 · 낮음 3) 전부 반영 + 서비스 속성 '⚙ 설정' 토글 — §8차 검토.
- 8차 보강(2026-12-02): 5축 점검 확정 약 40건 — A단계(데이터 손실 · 쓰기 안전 18건 · v3.68.0) · B(표시 · 화면 22건 · v3.70.0) · C(성능 구조 · v3.72.0 — 3.71.0 은 그사이 실제 OS 4단계 #1205 가 씀) 순서로 릴리스 — §8차 보강.

# 설계: 실제 설치 OS 인벤토리 — VM 에 설치된 OS 의 종류 · 버전 전수

작성 2026-11-27 · 상태 **1단계 v3.54.0 · v3.61.0 · 2단계(판정 코어 · 지원 상태 · 원인 미상 분해) v3.62.0 구현 — 시안(§9) 컨펌 2026-12-01 · 4단계(Summary · Guest OS 화면) 대기**
시안 캔버스(2판 · 2026-12-01 실측 기준): https://claude.ai/artifact/Kd52KRaQrUhh9zhyQVxbQs — 아트보드 4장, 이 폴더의 `*.dc.html` 이 같은 내용의 레퍼런스.
(1판 캔버스 https://claude.ai/artifact/YKugB6tw11xShCVV4B9QxA 는 가상값으로 그린 것이다 — 2판이 대체한다. 색 · 글자는 `web/src/styles.css` 토큰.)
## 1. 요구(사용자 2026-11-26 ~ 27)

> "왜 ROCKY 리눅스는 없어?" → "나는 VM 에 실제로 설치된 OS 의 모든 종류와 버전을 보고 싶어, 임시로 하는 작업 방법 말고, 제대로 수행하는 방법을 찾아서 제안해줘"

## 2. 지금 코드에서 확인한 것

| 사실 | 위치 |
|---|---|
| Summary ‘OS별 합계’ 는 `osFamily()` 로 분류 — Windows · RHEL · Ubuntu · CentOS · SUSE · Debian 6종 + Other. Rocky · Alma 분기가 없다 | `server/src/routes/api/shared.js` `osFamily` · `routes/api/inventory.js` OS 합계 |
| 분류 입력 `vm.guestOS` 는 `summary.config.guestFullName` — **사람이 VM 에 설정한 게스트 OS 유형**이고 게스트 안에서 확인한 값이 아니다(못 읽으면 자리표시 'unknown') | `server/src/vcenter/soapClient.js` `guestOS:` 대입 · `inventory/osKind.js` 머리말 |
| VM 구성 수집(vmcfg)이 Tools 가 보고한 `guest.guestId` · `guest.guestFullName` 을 이미 읽는다(`cfg.guestIdTools` · `guestNameTools`) — 합계 표는 쓰지 않는다 | `server/src/vmcfg/parse.js:22,75` |
| ‘실제 OS 스캔’ 이 이미 있다 — 게스트 계정으로 `/etc/os-release` · `Win32_OperatingSystem` 을 읽는다. 기본 **꺼짐** · 12시간 주기 · 회당 200대 · 계정 필요 · JSON 파일 저장 · 중앙 직접 수집 대상만 | `server/src/inventory/{osScanner,osDetect,osStore}.js` |
| 실제 OS 분류기(`classifyOs`)에는 Rocky · AlmaLinux · Oracle · Amazon · Fedora 가 있다 — `osFamily()` 와 **판정이 두 벌** | `server/src/inventory/osDetect.js:30` |
| 없는 속성 경로를 요청하면 요청 전체가 InvalidProperty 가 된다 | `server/src/vmcfg/parse.js:19` 주석 |
| 엣지가 올린 VM 원소는 `sanitizeInventoryList` 가 **모르는 필드를 그대로 통과**시키고, `INV_TEXT_KEYS` 등은 모양만 좁힌다(객체 → null). 구조 필드(`vm.gos` 등)는 **전용 정제기**(`sanitizeVmGos`)를 이 함수에 더해 아는 키 · 상한으로 좁힌다 — 새 구조 필드도 같은 방식(27회차 정정: 예전 이 줄은 '화이트리스트로 정제' 라 적었다) | `server/src/routes/central.js` `sanitizeInventoryList` |

## 3. 외부 사실(2026-11-27 Broadcom API 문서 · William Lam 글로 확인)

- `GuestInfo.guestDetailedData` — **vSphere API 8.0.2.0(8.0 U2)부터**. 공백으로 나눈 `name='value'` 목록: `architecture` · `bitness` · `distroName` · `distroVersion` ·
  `distroAddlVersion` · `familyName` · `kernelVersion`(Windows 는 빌드/패치 번호) · `prettyName`. VMware Tools **11.2.0 이상**(일부 필드는 12.2.0 이상).
- 한 번 기록되면 **VM 이 꺼져 있어도 읽힌다**(VM 고급 설정 `guestinfo.detailed.data` 에 마지막 값이 남는다). 한 번도 켜지지 않은 VM 에는 없다.
- 게스트 계정이 필요 없다(Tools 가 스스로 보고) — 속성 수집기(PropertyCollector)로 읽는다.
- **확인하지 못한 것**: ① Windows Server 의 실제 `prettyName` 예시 ② 8.0 U2 미만 vCenter 에서 `config.extraConfig` 의 `guestinfo.detailed.data` 로 같은 값을 읽을 수 있는지
  ③ 28개 vCenter 의 버전 분포와 Tools 11.2 이상 비율. 셋 다 현장 실측이 필요하다(§7 1단계).

## 4. 설계 — 출처 3단 + 판정 코어 하나

```
① Tools 보고(주 출처)   vCenter 8.0 U2+ : guest.guestDetailedData  — 계정 불필요 · 전 VM · 꺼진 VM 은 마지막 값
② 게스트 조회(보완)      ①이 없는 VM 만 : 기존 osScanner(os-release · Win32_OperatingSystem) — 계정 필요 · 법인 로컬 실행
③ 확인 안 됨            ① ②가 모두 없음 : vCenter 설정값은 ‘참고’ 로만 — 다른 종류에 섞지 않고 따로 센다(사유별 개수)
```

- **판정 코어 하나** `inventory/osIdentity.js`(신규 · 순수): 입력(상세 문자열 · os-release · Windows 캡션/빌드) → `{ distro, version, major, kernel, build, arch, source, observedAt }`.
  `osFamily()` · `classifyOs()` 두 벌을 이 모듈로 합친다. Windows 는 빌드 번호 → 릴리스(14393=2016 · 17763=2019 · 20348=2022 · 26100=2025) 표로 읽는다.
  모르는 배포판은 ‘Other’ 로 뭉치지 않고 **보고된 이름 그대로**(distroName) 한 종류로 센다 — ‘모든 종류’ 요구.
- **수집**: vCenter 버전이 8.0.2 이상일 때만 속성 경로를 요청한다(미만에 요청하면 수집 전체가 깨진다). 매 폴링이 아니라 **VM 구성 수집(vmcfg) 주기**에 싣는다 —
  OS 는 자주 바뀌지 않고, 문자열이 VM 당 약 150~250바이트(추정)라 5,850대 기준 주 폴링 응답에 약 1MB 가 더해지는 것을 피한다.
- **엣지(법인 로컬)**: 수집은 그 법인 엣지가 로컬 vCenter 에서 하고 결과만 올린다. 새 필드는 중앙 정제 화이트리스트에 추가하고 길이 상한 · 아는 키만 받는다.
  ② 게스트 조회도 엣지가 로컬에서 묶어 돌리고 요약만 올리도록 옮긴다(지금은 중앙 직접 수집 대상만 — WAN 800ms 구간을 VM 수만큼 왕복하지 않게).
- **저장**: SQLite ‘VM 별 최신 1행’ 표(`vm_os_latest` — 키 `vcenterId + instanceUuid`) + 변경 이력 표(`vm_os_change` — OS 가 바뀐 때만 1행). 트랜잭션으로 묶어 쓴다.
  지금의 `os-inventory.json`(전체를 통째로 다시 쓰는 맵)은 이 표로 옮긴다. 꺼진 VM 은 마지막 확인값 + 확인 시각을 유지한다.
- **표시**: 종류 → 버전 2단(펼침) · 확인 출처 막대(Tools 보고 · 게스트 조회 · 확인 안 됨 + 사유) · ‘설정값과 다름’ · 기준 전환(실제 설치 OS ↔ vCenter 설정값).
  못 읽은 값은 0 도 ‘Other’ 도 아니다 — 따로 센다.

## 4-1. 사용자 결정(2026-11-27)

- **전 vCenter 가 8.0.3 이상**(사용자 확인) → vCenter 버전 게이트 · 8.0 U2 미만 대체 경로(§3 ②)는 **필요 없다**. 남는 조건은 VM 의 Tools 11.2 이상뿐.
- **OS 종류와 VM 성격은 다른 축**: Photon OS 는 ‘Other’ 로 뭉치지 않고 독립 종류(버전도 그대로). 성격은 일반 VM / 어플라이언스 / 시스템 VM —
  시스템 VM 은 `config.managedBy`(vmcfg 가 이미 읽는다), 어플라이언스는 `config.vAppConfig.product`(제품명 · 제조사 · 버전 — 수집 추가 필요)로 판정한다. 이름으로 추측하지 않는다.
- **합계 표 기본값 = 전체 VM**(성격 필터: 전체 VM / 일반 VM 만 / 어플라이언스 · 시스템 VM 만).
- **수동 ‘어플라이언스’ 지정 기능을 넣는다** — 제품 정보가 없는 어플라이언스(ISO 설치 · 제품 정보가 지워진 복제본)용. 자동 판정과 구분해 ‘수동 지정’ 으로 표시하고,
  키는 `vcenterId + instanceUuid`, 쓰기는 쓰기 범위(writeVcenters) 검사 + 감사 로그, 법인 범위 밖 VM 은 404.

## 5. 화면 — 아트보드 3장

```
① Main    Summary ‘OS 종류 · 버전별 합계’ 1440 — 기준 전환 · 확인 출처 막대 · 종류/버전 펼침 표 · ‘확인 안 됨’ 행 분리
② VmList  Guest OS 도구의 VM 목록 1440 — 실제 OS · 버전 · 커널/빌드 · vCenter 설정값(다르면 강조) · 확인 출처 · 확인 시각
③ Narrow  400px — 표 대신 종류 카드(버전은 카드 안 행)
```

## 6. 하지 않는 것 · 한계

- Tools 가 없거나 11.2 미만이고 게스트 계정도 없는 VM 은 **확인할 방법이 없다** — ‘확인 안 됨’ 으로 남는다(설정값으로 채워 넣지 않는다).
- Tools 보고값은 게스트가 스스로 말한 값이다(게스트 관리자가 os-release 를 바꾸면 그대로 보고된다) — 자산 대장용으로는 충분하나 보안 증빙은 아니다.
- ~~지원 종료(EOL) 표시는 이번 범위에 넣지 않았다~~ — **정정(2026-11-27 사용자 결정)**: EOL 표시는 이번 범위에 포함한다(2단계 · 날짜 표 유지보수 필요 · §8).

## 7. 단계(컨펌 뒤)

1. **실측(읽기 전용 점검 스크립트)** — 법인별 vCenter 버전 · `guestDetailedData` 채움 비율 · Windows 샘플 문자열 · 8.0 U2 미만에서의 대체 경로. 결과로 ① 의 실제 적용 범위를 확정.
2. 판정 코어(`osIdentity.js`) + 테스트(실측 문자열을 고정 입력으로) · `osFamily`/`classifyOs` 합치기 · **EOL 표**(§8 사용자 결정).
3. 수집(vmcfg 경로 · 버전 게이트) + 엣지 정제 + SQLite 표 + 기존 JSON 이전.
4. 집계 API(`/summary` OS 합계 · `/tools/guest-os`) + 화면 3장 · Chromium 1440/400.
5. ② 게스트 조회를 ‘①이 없는 VM 만’ 으로 좁히고 엣지 로컬 실행으로 이전.

## 8. 진행 기록

- 2026-11-27 사용자 결정: 출처 3단으로 진행 · **EOL 표시는 이번 범위에 포함** · 1단계 실측은 A(점검 기능을 먼저 릴리스) · 검증 수준 '표준'.
- v3.54.0 — 1단계: 수집 계층(`vm.gos` — Tools 보고 · 어플라이언스 제품 정보) + 엣지 정제 + 점검 카드(‘실제 OS 확인’ 도구 맨 위 · JSON 내려받기).
  수집 계층은 일회용이 아니라 2단계 이후가 그대로 쓴다. 규칙은 `docs/rules/vcenter.md` (v3.54.0 추가) 절.
- v3.61.0 — 1단계 정밀화: 결함 점검 14~39회차(연속 2회 새 결함 0건으로 종료). 못 읽은 값(REST 폴백 · auto 폴백 데모 · 보고 0 · 인벤토리 없는 vCenter)을 0 으로 말하지 않고,
  수집 상태 칸은 원인을 아는 만큼만 말한다. 점검 JSON 판 16. 상세는 `docs/rules/vcenter.md` (v3.54.0 추가) 절의 14~37회차.
- 다음: 사용자가 내려받은 점검 JSON 으로 판정 코어(`osIdentity.js`)의 고정 입력을 만든 뒤 2단계(판정 코어 · EOL 표) → 3단계(SQLite · 수동 성격 지정) → 4단계(Summary · Guest OS 화면).
- 2026-12-01 실측 캡처를 받았다(파일 내보내기는 보안으로 막혀 화면 캡처 15장) → `measured-2026-12-01.md`. 2판 시안을 만들었다(§9).
- 2026-12-01 사용자 결정(§9 컨펌): ① 어플라이언스는 지원 상태 경고에서 따로 ② 버전 행 단위는 시안 그대로 ③ 원인 미상 분해를 2단계보다 먼저 ④ 검증 '전체'.
- v3.62.0 — 2단계: 판정 코어(`inventory/osIdentity.js`) · 지원 상태(`inventory/osLifecycle.js` — 기준 표 출처 `lifecycle-sources.md`) · 점검 JSON 판 17(`otherBreakdown` · `classify`) ·
  점검 화면 카드 두 장(`web/src/views/tools/RealOsClassify.jsx`). 기준 표의 공식 원문 상당수는 이 환경의 네트워크에서 열지 못해 확인 등급(official · indirect)을 달았다.
  규칙은 `docs/rules/vcenter.md` (v3.62.0 추가) 절. 다음: 운영 점검 화면의 '원인 미상 분해' 와 '분류하지 못한 이름' 캡처 → 4단계(Summary · Guest OS 화면을 판정 코어 기준으로).
- v3.66.1 — 점검 카드 소품(칸 판정 하나로 · 원문 줄 문구) · CI 표 폭 측정 작업(ui-fit).
- v3.69.0 — 3단계(저장): `os-inventory.db`(`inventory/osDb.js` — Tools 보고 최신값 · OS 변경 이력 · 게스트 조회 결과) · 기록기(`inventory/osRecorder.js` — 스냅샷만 읽음 · 중앙 전용) ·
  `os-inventory.json` 들여오기(원본은 둠). 수집 · 버전 게이트 · 엣지 정제는 1단계(v3.54)에 이미 들어가 있었다. 규칙은 `docs/rules/vcenter.md` (v3.69.0 추가) 절. 다음: 4단계 화면.
- v3.71.0 — 4단계(화면): Summary 'OS 종류 · 버전별 합계' 의 실제 설치 OS 기준(기준 전환 · 확인 출처 막대 · 지원 상태 4칸 · 종류/버전 펼침 표 · 좁은 화면 카드) · Guest OS 도구의 실제 설치 OS VM 목록(칩 · 종류 · 성격 · 이름) ·
  설정값 종류 이름을 판정 코어 한 벌로. 반증 1회차 14건 · 5축 반영. 규칙은 `docs/rules/vcenter.md` (v3.71.0 추가).
- v3.73.0 — 5단계: 게스트 조회를 'Tools 로 확인되지 않은 VM 만' 으로(`osScanner.toolsCoversVm` · 수는 상태 · 화면) · 게스트 결과도 판정 코어(`osIdentity.detailOfGuest` — 옛 글자 비교의 거짓 불일치 해소) ·
  Summary · VM 목록의 보완 출처 '게스트 조회' · 엣지 로컬 실행(설정 pull · 결과 push · 중앙 정제 · 병합 · 보고 없는 엣지). 규칙은 `docs/rules/vcenter.md` (v3.73.0 추가).
- 2026-12-06 — VM 성격 수동 지정(§4-1) 시안: `docs/design/real-os-nature/`(아트보드 4장) · 컨펌 '모두 제안대로' · v3.80.0 구현.

## 9. 2판 시안 — 2026-12-01 실측 기준(컨펌 2026-12-01 · 2단계 v3.62.0 구현)

실측 요약: 전체 6,004대 중 **Tools 보고로 확인 3,018대(50%)** · 확인 안 됨 2,986대(Tools 11.2 미만 1,182 · 전원 꺼짐 1,075 · 원인 미상 418 · 템플릿 296 · 그 밖 15).
확인된 것 중 판독한 2,958대는 Rocky Linux 923 · Windows Server 892 · Ubuntu 482 · CentOS 404 · Photon OS 168 · RHEL 26 · Windows 10 25 · AlmaLinux 22 · SLES 16.
세부와 판정 코어 요구 7가지는 `measured-2026-12-01.md`.

```
① Main      합계표 1440 — 확인 출처 막대(사유별) · 지원 상태 요약 4칸 · 종류/버전 펼침 표 + ‘지원 상태’ · ‘설정값과 다름’ 열 · ‘그 밖의 종류’ · ‘확인 안 됨’ 행
② VmList    Guest OS 도구의 VM 목록 1440 — 실제 OS · 커널/빌드 · 지원 상태 · 설정값(다르면 강조) · 성격 · 확인 출처와 시각
③ NoReport  확인 안 된 VM — 사유별 ‘무엇을 하면 확인되는가’ + 원인 미상 418대 분해(vCenter · ESXi 판 · Tools 판 · 설정 OS 계열)
④ Narrow    합계표 400px — 표 대신 종류 카드
```

**1판에서 달라진 것(실측이 바꾼 설계)**

- **지원 상태 열**(EOL · 사용자 결정 §8)을 표에 넣었다. 시안의 상태는 6가지 — 지원 중 · 최신 마이너(서비스 팩) 아님 · 표준 지원 종료(유료 연장 별도) · 지원 종료 · 연장 지원 커널 · 제조사 관리.
  (구현 v3.62.0 은 판정 보류 셋 — 마이너 모름 · 에디션 모름 · 기준 없음 — 을 더해 8가지이고, 제조사 관리는 상태가 아니라 어플라이언스 수로 따로 센다.)
  기준 표는 포탈에 함께 실어 릴리스 때 갱신한다(오프라인 설치 — 인터넷 조회 없음). 기준 표에 없는 버전은 ‘기준 없음’ 으로 말한다(지원 중으로 채우지 않는다).
- **마이너 버전까지 본다** — Rocky 는 주 버전(9)이 지원 중이어도 9.4 는 최신 마이너가 아니다. 표의 버전 행은 Rocky · RHEL · AlmaLinux · SLES 는 마이너(서비스 팩)까지,
  Windows Server 는 릴리스(2019 · 2022)까지, Ubuntu 는 LTS(20.04 · 22.04)까지로 묶는다. 패치 판(17763.1879 등) · 포인트 릴리스(22.04.4)는 행을 가르지 않고 옆에 요약한다.
- **어플라이언스는 지원 상태 경고에서 따로 센다**(제안) — 제품 업데이트로 올라가는 VM 이라 운영자가 OS 를 올릴 수 없다. 표에는 ‘어플라이언스 N’ 으로 보이고 요약 칸의 경고 수에는 넣지 않는다.
- **확인 안 됨이 절반(2,986대)** 이라 1판처럼 한 줄 설명으로 끝낼 수 없다 → 사유별 화면(③)을 따로 두고, 원인 미상 418대(AZ 한 곳에 137대)는 분해 칸으로 원인을 좁힌다.
- **‘그 밖의 종류’ 행** — 대수가 적은 종류를 한 행으로 접는다(펼치면 보고된 이름 그대로). 판정 코어가 모르는 이름도 여기에 보고된 이름 그대로 나온다(‘Other’ 로 뭉치지 않는다).

**시안의 수치** — VM 수 · 확인 출처 · 설정값과 다름 · 어플라이언스 수 · 합계 행은 실측. 종류 · 버전별 vCPU · 메모리 · 디스크와 VM 이름, ‘그 밖의 종류’ 의 내용, ③의 [집계 전] 칸은 그림용 값이다.
‘확인 안 됨’ 행의 ‘설정값 참고’(CentOS 약 1,150 등)는 설정값 기준 합계표에서 확인된 VM 의 설정값을 뺀 계산값이다(판독 못 한 60대만큼 오차).
지원 상태의 날짜는 작성자의 지식 기준이며 구현할 때 공식 출처로 확정한다 — Photon OS 4.0 · 5.0 의 종료일과 Rocky 9 의 현재 최신 마이너는 확인하지 못했다.

**컨펌이 필요한 결정** — ① 어플라이언스를 지원 상태 경고에서 따로 세는 것 ② 버전 행을 묶는 단위(마이너 · 릴리스 · LTS) ③ 원인 미상 분해 칸(③)을 2단계보다 먼저 넣을지 ④ 2단계 검증 수준.


# 설계: Hyper-V 를 vCenter 처럼 등록 · 조회하고 서비스 인벤토리에 넣기

작성 2026-12-25 (브랜치 `claude/vmware-global-monitoring-portal-nrnpnt`) · 상태 **구현됨 — v2.915**(2026-12-25 사용자 컨펌 ‘기본값대로 구현 — SSH 수집 · 조회만’. 시안과 달라진 곳은 §8) ·
시안 캔버스: https://claude.ai/artifact/BxHjz1odeusU5DCNKyV2yZ (아트보드 6장). 이 폴더의 `*.dc.html` 이 같은 내용의 레퍼런스(HTML 프로토타입 — 복사 대상이 아님).
**이름(HVC-KR1 · hv-kr1-02 · erp-db-kr1-02 …)과 수치는 전부 가상**이다. 색 · 글자는 `web/src/styles.css` `:root` 토큰 그대로이고,
Hyper-V 표지는 기존 `--accent-2`(#22d3ee) 계열을 썼다(새 hex 없음). 계정의 ‘Design System’ 아티팩트는 비어 있어(목록 `empty:true`) 쓰지 않았다.

## 1. 요구(사용자 2026-12-25 11:34 KST)

> "windows hyper-v 도 있어, vcenter 처럼 관리하고 서비스 인벤토리에 넣을 수 있게 만들어줘 · 시안 보여줘"

## 2. 코드에서 확인한 것(2026-12-25)

| 사실 | 위치 |
|---|---|
| vCenter 등록부는 `config/vcenters.json`(0600 · 비밀 봉인 · 응답은 `redact` · 접속처가 바뀌면 비밀 폐기) | `server/src/vcenter/registry.js` |
| 서버 의존성은 `ssh2` · `ldapjs` · `undici` · `ws` · `express` · `exceljs` · `cors` — **WinRM · NTLM · Kerberos 구현은 없다**(`winrm\|wsman\|5985\|5986` grep 은 xlsx · ipam 파일뿐, `ntlm\|kerberos` 는 `svcmon/templates.js` 뿐 — 내용은 읽지 않았다) | `server/package.json:17` |
| 서비스 인벤토리 구성원은 `kind:'vm'\|'bm'` 두 종류 · VM 키 `iu:<vcenterId>:<instanceUuid>`(없으면 `vm:<moref>`) · 베어메탈 `st:<서비스태그>`/`fl:<sha1>` | `server/src/servicemap/build.js:12` · `routes/api/svcInventory.js:53~63` |
| 소속 판정 순서: 고정 → vCenter 폴더 규칙 → 스캔 엔트리 라벨 → vSphere 태그 → 이름 규칙 → 미지정(코어 `resolve.js` 하나) · 법인 = vCenter id · 범위는 `scopedVcenterIds` | `server/src/servicemap/CLAUDE.md` |
| ESXi 호스트는 서비스 태그 · 호스트명으로 iDRAC 서버와 맞춰 ‘가상화 호스트’ 로 분류(구성원이 아니라 영향 호스트) | `server/src/insights/fleetInventory.js:2~19·90·160` |
| Windows 원격 실행 경로는 지금 없다 — ‘현재 사용자’ 는 게스트가 `vmtoolsd` 로 VMX 에 쓰고 포탈이 vCenter 에서 읽는 방식(Hyper-V 에는 못 쓴다) | `server/src/curuser/agentScript.js` |
| 화면: Platform 목록 `views/VCenters.jsx` · 등록 `views/VCenterAdmin.jsx` · 도구 키 `svc-inventory` | `web/src/views/specialToolsList.js:27` |

## 3. 정직하게 밝히는 것

1. **실 Hyper-V 장비에서 확인한 것은 없다.** 아래는 일반 지식이고 구현 전에 실 장비 1대에서 확인해야 한다: OpenSSH 서버가 Windows Server 2019 이상의 선택 기능이라는 것 ·
   `Get-VM` 이 `VMId` · `State` · `CPUUsage` · `MemoryAssigned` · `MemoryDemand` · `Generation` · `Notes` 를 준다는 것 · `VMId` 가 클러스터 안 실시간 이동에서 유지된다는 것 ·
   Hyper-V 에 읽기 전용 기본 그룹이 없다는 것(명령을 묶으려면 JEA).
2. **CPU 사용률의 뜻이 vCenter 와 다르다** — `Get-VM` 의 값은 읽은 순간의 값이다(vCenter 는 주기 평균). 같은 서비스 합계에 섞이면 그 차이가 숨는다 → 화면에 밝혔다(③④).
3. **Hyper-V 에는 폴더 · 태그가 없다** → 소속은 고정 · 이름 규칙 두 단계만 걸린다. 미지정이 vCenter 보다 많이 나올 것으로 **추정**한다(질문 4 가 그 보완).
4. **백업 칸은 ‘해당 없음’** — 지금 백업 칸은 법인 Bareos 매핑 기준이다. Veeam 이 Hyper-V VM 을 백업하는지는 확인하지 않았다(`veeam/parse.js` 에 hyper-v 문자열이 있다는 것만 grep 으로 봤다).
5. 조회만이다 — 전원 · 체크포인트 · 이동, 성능 이력, 알람은 이 시안에 없다.

## 4. 설계 요약(기본값)

- **등록부** `config/hyperv.json`: `{ id, name, corp(= vcenterId), kind: cluster|standalone, hosts[], via: ssh, port, username, password(봉인), hostKeys{}, collectAt: edge|central }` — vCenter 등록부와 같은 규칙(0600 · 봉인 · redact · 접속처 변경 시 비밀 폐기 · 전체 범위 관리자만).
- **수집**: 법인 엣지가 로컬에서 SSH + PowerShell(`Get-ClusterNode` → 노드별 `Get-VMHost` · `Get-VM` · `Get-VMNetworkAdapter` · `Get-VHD` · `Win32_BIOS` → JSON 한 덩어리)로 읽고 요약을 중앙에 올린다(WAN 왕복은 Hyper-V 당 1회).
  호스트 병렬 + 호스트당 시한 · 세션 예산 < 시한 · 인증 실패는 주기 수집 정지(`authGuard`) · 호스트 키는 처음 본 값을 관리자가 확인해 기억하고 바뀌면 보류.
  엣지 push 필드는 중앙 정제 화이트리스트에 넣는다 · 0건이어도 상태를 올린다.
- **구성원**: `kind:'vm'` 그대로 + `platform:'hyperv'` · 키 `hv:<등록 id>:<VMId>` · `corp` 는 등록 때 고른 법인 → 범위 · 쓰기 권한 · 캐시 키가 기존 경로를 그대로 탄다.
  판정 코어(`resolve.js`)는 고치지 않는다 — `folderPath` · `tags` 가 비어 있으면 그 단계는 저절로 지나간다(구현 때 ‘태그 못 읽음(unchecked)’ 으로 빠지지 않는지 테스트로 고정).
- **호스트**: `Win32_BIOS.SerialNumber` 로 iDRAC 서버와 맞춰 가상화 호스트로 분류 → 베어메탈 구성원에서 빠지고 ‘영향 호스트’ 로 파생(ESXi 와 같은 규칙).
- **못 읽음**: 호스트 일부만 읽었으면 합계 · 사용률을 내지 않고 ‘부분’ 으로 따로 센다 · 못 읽은 호스트의 VM 고정은 유령이 아니라 판정 보류.

## 5. 아트보드

| 보드 | 파일 | 내용 |
|---|---|---|
| ① | `Main.dc.html` | Platform 목록(1440) — 종류 칸(vCenter · Hyper-V) · 세그먼트 · 요약 타일(읽은 것 / 못 읽음 따로) · ‘부분’ 행 |
| ② | `Register.dc.html` | Hyper-V 등록 — 소속 법인 · 구성 · 접속 방식 · 수집 위치 + 접속 시험 6단계 + 호스트에서 미리 할 것 |
| ③ | `Detail.dc.html` | Hyper-V 상세 › 호스트 및 VM — 클러스터 › 노드 › VM 트리 + VM 패널(세대 · 동적 메모리 · 체크포인트 · VM ID · 서비스) |
| ④ | `SvcInventory.dc.html` | 서비스 인벤토리 — 구성원 표에 Hyper-V VM · 판정 순서에서 걸리는 단계 · 미지정 묶음 · 영향 호스트 |
| ⑤ | `States.dc.html` | 상태 6종 — 인증 정지 · 부분 · 오래됨 · 권한/모듈 · 호스트 키 바뀜 · 엣지 구버전(못 받음) |
| ⑥ | `Narrow.dc.html` | ① 의 400px — 표 대신 카드 |

## 6. 컨펌 질문(기본값 — ‘기본값대로’ 면 이대로)

1. **접속 방식** — 기본: SSH + PowerShell(새 의존성 없음). 대안: WinRM(NTLM/Kerberos 구현 또는 의존성 추가 필요) · 둘 다.
2. **SCVMM 이 있는가** — 있으면 SCVMM 한 곳에서 읽는 길이 호스트마다 접속하는 것보다 단순하다. 기본: 없다고 보고 호스트/클러스터 직접.
3. **vCenter 가 없는 법인에도 Hyper-V 가 있는가** — 기본: 없다(법인 = 기존 vCenter id). 있다면 법인 키를 vCenter id 에서 떼는 작업이 먼저다(범위가 커진다).
4. **VM 메모(Notes)의 `service=ERP` 표기를 태그처럼 읽을까** — 기본: 읽지 않는다(고정 · 이름 규칙만).
5. **백업 칸** — 기본: Hyper-V VM 은 ‘해당 없음’.
6. **이번 범위** — 기본: 등록 · Platform 목록 · Hyper-V 상세 · 서비스 인벤토리. 가상화 서버(VM 목록) · 호스트 목록 · 법인 사용률 · 통합 검색에 섞는 것은 다음 단계.
7. **검증 수준** — 기본: 표준 + 자격증명 · 엣지 수신 · 범위 경로는 변이 검증 1회(위험한 수정에 해당).

## 7. 화면 확인(2026-12-25 · 시안 자체)

x-dc 껍질을 벗긴 정적 HTML 을 로컬에서 띄워 Chromium 으로 봤다(시안에 구멍 · 반복이 없어 같은 화면이다).
1440: 6장 모두 가로 넘침 0. 400: ①②④⑥ 넘침 0 · ③ 은 트리 열이 고정 폭이라 582px 로 넘쳤다 → 트리 카드 안 가로 스크롤로 고침(고친 뒤 400 재확인은 하지 않았다).
찾아 고친 것: ② 의 ‘구성’ · ‘접속 방식’ 아래 130px 빈 간격(세로 flex 에 basis 가 높이로 먹음) · 라디오 단추가 입력 칸 크기로 커진 것 · 표 행 머리 칸에 머리글 배경이 겹친 것.

## 8. 구현 판독 기록(v2.915 · 2026-12-25) — 시안 · §4 와 달라진 곳

**정정(시안 · 설계 요약이 틀렸거나 바뀐 것)**

| 시안 · §4 | 구현 | 까닭 |
|---|---|---|
| ① Platform 목록을 **표**로 그렸다 | **카드**(vCenter 카드 격자 끝에 Hyper-V 카드) | 실제 Platform 화면(`VCenters.jsx`)은 표가 아니라 카드 격자다 — 시안을 그릴 때 화면을 잘못 옮겼다 |
| 요약 타일에 Hyper-V 카드 하나 | ‘전체 vCenter’ 카드 안 한 줄(`Hyper-V N · 호스트 · VM`) | KPI 줄이 1440px 에서 이미 두 줄이다 — 카드를 늘리지 않았다 |
| 등록부에 `hostKeys{}` · 처음 본 호스트 키를 관리자가 확인 | 기존 `security/peerTrust.js`(설정 › 장비 신뢰) 그대로 | 같은 일을 하는 공용 모듈이 이미 있다 — 따로 만들지 않았다 |
| `collectAt: edge\|central` · `via` · `corp` | `agent`(빈 값 = 중앙 직접, 값 = 그 엣지) · `sshPort` · `vcenterId` | PDU · SAN 등록부와 같은 필드 이름(엣지 pull · 중앙 수신 필터가 그 이름을 쓴다) |
| ‘판정 코어(`resolve.js`)는 고치지 않는다’ | 사유 한 줄(`hyperv-no-name-rule`)을 더했다 | 판정 순서는 그대로다. 폴더 · 태그가 없는 Hyper-V VM 의 미지정 사유를 ‘폴더 규칙 없음’ 으로 적지 않으려고 |
| ③ 상세의 클러스터 › 노드 › VM **트리** + VM 패널 | 호스트 표 + VM 표(검색 · 정렬) | 기존 표 컴포넌트(STable)로 충분했다. VM 패널(동적 메모리 범위 등)은 만들지 않았다 |
| ‘호스트 일부만 읽었으면 합계 · 사용률을 내지 않는다’ | 읽은 호스트 기준 합계를 내고 ‘일부만 읽음 · N/M’ 을 함께 적는다 | 한 노드가 꺼졌다고 클러스터 전체 숫자를 지우면 쓸 수 없다. 서비스 인벤토리 고정은 그대로 판정 보류다 |
| 질문 6 ‘법인 사용률은 다음 단계’ | Hyper-V 호스트의 **지금 사용률**은 법인별 서버 사용량에 실린다(출처 ‘Hyper-V’) | 가상화 호스트 목록에 넣은 순간 그 화면이 Hyper-V 호스트를 ‘못 읽음’ 으로 세기 시작했다(소비처 전수 확인에서 발견) — ESXi 의 vCenter 값과 같은 자리를 채웠다 |

**만들지 않은 것**(다음 단계 후보): 엣지에 맡긴 등록의 중앙 ‘접속 시험’ · ‘지금 수집’ 대행(그 엣지의 다음 주기 결과로 확인) · 수집 주기 설정 화면(env `HYPERV_POLL_MS`) · CSV ·
범위 제한 관리자의 자기 법인 등록 · 가상화 서버(VM 목록) · 호스트 목록 · 통합 검색 · VM 메모(Notes) 읽기 · 전원/체크포인트/이동 · 성능 이력 · 알람.
Platform 의 ‘전체 호스트 · 전체 VM’ KPI 는 vCenter 수량 그대로다(Hyper-V 를 더하지 않고 따로 적는다).

**확인하지 못한 것**: 이 개발 장비에 PowerShell · Hyper-V 가 없어 수집 스크립트(`hyperv/collect.js HYPERV_SCRIPT`)는 **실 장비에서 한 번도 돌리지 않았다**.
파서 · 폴러 · 등록부 · 수신 라우트는 가짜 출력으로 단위 테스트했다(`server/test/hyperv2915.test.js`). §3-1 의 일반 지식(OpenSSH 조건 · `Get-VM` 속성 이름 ·
`Win32_PerfFormattedData_HvStats_*` 클래스 이름 · VMId 유지 · PowerShell 5.1 출력 인코딩 · 권한 부족일 때의 오류 모양)은 그대로 미검증이다 — 첫 실 장비에서 ‘접속 시험’ 결과를 볼 것.
재시작 직후 첫 수집(기동 50초 뒤) 전에는 중앙 직접 수집분이 ‘수집 전’ 이다(엣지 수집분은 `central-hyperv.json` 에서 되읽는다).

**화면 확인**(Chromium 1440 · 400, mock 데모 3건): Platform 목록 · 상세 · 설정 › Hyper-V 등록·관리(목록 · 모달) · 서비스 인벤토리(구성원 배지 · 영향 호스트) · 법인별 서버 사용량(출처).
찾아 고친 것 — 상세 호스트 표가 12열이라 1440 에서 끝 열이 가로 스크롤 뒤로 숨음(접속 주소를 이름 아래로 · 못 읽은 사유를 표 밖으로) · 등록 표 11열 → 8열(‘작업’ 열 숨음) ·
카드의 호스트 수 `2/3` 줄바꿈 · 계정 placeholder 의 역슬래시 두 개 · 클러스터 이름이 등록 이름과 같을 때 두 번 적힘 · 영향 호스트 표의 Hyper-V 호스트 사용률이 ‘—’.


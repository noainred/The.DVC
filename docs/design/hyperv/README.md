# 설계: Hyper-V 를 vCenter 처럼 등록 · 조회하고 서비스 인벤토리에 넣기

작성 2026-12-25 (브랜치 `claude/vmware-global-monitoring-portal-nrnpnt`) · 상태 **구현됨 — v3.133**(2026-12-25 사용자 컨펌 ‘기본값대로 구현 — SSH 수집 · 조회만’. 시안과 달라진 곳은 §8) ·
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

## 8. 구현 판독 기록(v3.133 · 2026-12-25) — 시안 · §4 와 달라진 곳

**정정 — 시안은 낡은 화면을 보고 그렸다.** 시안을 만든 로컬 브랜치(`claude/vmware-global-monitoring-portal-nrnpnt` · v2.914)가 main(v3.132)보다 **3,070 커밋 뒤**였다.
그 사이 Platform 은 허브(탭) 구조가 됐고, 서비스 인벤토리는 v3.120 에 ‘vCenter VM 폴더 = 서비스’ 트리(`svctree/`)로 바뀌었다. 구현은 최신 main 위에서 했고, 그래서 ① · ④ 가 시안과 다르다.

| 시안 · §4 | 구현 | 까닭 |
|---|---|---|
| ① Platform 목록의 **표** · 요약 타일 · 플랫폼 세그먼트 | vCenter 탭의 카드 격자 끝에 **Hyper-V 카드**만 | main 의 Platform 은 허브가 KPI · 세그먼트를 그리고 vCenter 탭은 카드 격자다 — 그 자리에 요약 줄 · 세그먼트를 둘 곳이 없다. 허브 요약 수량에는 Hyper-V 를 더하지 않았다 |
| ④ 서비스 인벤토리 구성원 표의 ‘Hyper-V’ 배지 · 이름 규칙 분류 · 고정 | **서비스 트리**에 VM 장비로: 등록의 법인(vCenter) **맨 위**에 놓이고(종류 ‘Hyper-V VM’), 폴더(서비스)에는 사람이 넣는다(‘VM 찾아 넣기’ · 옮기기) | main 의 화면이 폴더 트리다. Hyper-V VM 에는 vCenter 폴더가 없으므로 맨 위(어느 폴더에도 들지 않은 몫)에 둔다. 옛 구성(`servicemap/` — 이름 규칙 · 고정)에도 연동해 두었지만 그 구성은 지금 화면이 없다 |
| 백업 칸 ‘해당 없음’(질문 5) | 서비스 트리의 ‘VM 백업’ 에서 **‘백업 솔루션과 이어지지 않은 VM’(미연동)** 으로 센다 — ‘안 됨’ 에 넣지 않지만 분모에는 든다 | 트리의 백업 칸에는 ‘해당 없음’ 칸이 없다. 사실대로인 기존 칸(Veeam · Bareos 어느 쪽과도 이어지지 않음)을 썼다 |
| 등록부에 `hostKeys{}` · 처음 본 호스트 키를 관리자가 확인 | 기존 `security/peerTrust.js`(설정 › 장비 신뢰) 그대로 | 같은 일을 하는 공용 모듈이 이미 있다 |
| `collectAt: edge\|central` · `via` · `corp` | `agent`(빈 값 = 중앙 직접, 값 = 그 엣지) · `sshPort` · `vcenterId` | PDU · SAN 등록부와 같은 필드 이름(엣지 pull · 중앙 수신 필터가 그 이름을 쓴다) |
| ③ 상세의 클러스터 › 노드 › VM **트리** + VM 패널 | 호스트 표 + VM 표(검색 · 정렬) | 기존 표 컴포넌트(STable)로 충분했다 |
| ‘호스트 일부만 읽었으면 합계 · 사용률을 내지 않는다’ | 읽은 호스트 기준 합계를 내고 ‘일부만 읽음 · N/M’ 을 함께 적는다 | 한 노드가 꺼졌다고 클러스터 전체 숫자를 지우면 쓸 수 없다. 서비스 트리의 배치 기록 · 고정은 판정 보류다 |
| 질문 6 ‘법인 사용률은 다음 단계’ | Hyper-V 호스트의 **지금 사용률**은 법인별 서버 사용량에 실린다(출처 ‘Hyper-V’) | 가상화 호스트 목록에 넣은 순간 그 화면이 Hyper-V 호스트를 ‘못 읽음’ 으로 세기 시작했다(소비처 전수 확인) |

**main 에 이미 있던 것 — 쓰지 않은 것**: 그 사이 main 에 WinRM(`winrm/`) · 공용 접속 계정(`sshaccess/` · `serverinfo/`)이 생겼다. 컨펌한 기본값(SSH + 자체 등록부)대로 만들었고, 그 인프라로 옮기는 것은 검토하지 않았다(다음 단계 후보).

**만들지 않은 것**(다음 단계 후보): 엣지에 맡긴 등록의 중앙 ‘접속 시험’ · ‘지금 수집’ 대행 · 수집 주기 설정 화면(env `HYPERV_POLL_MS`) · CSV · 범위 제한 관리자의 자기 법인 등록 ·
가상화 서버(VM 목록) · 호스트 목록 · 통합 검색 · 허브 요약 수량 합산 · 서비스 트리의 저장소 · 네트워크 자동 이음(Hyper-V VM 은 ‘구성을 못 읽은 VM’ 으로 센다) · 운영체제 이름 ·
VM 메모(Notes) 읽기 · 전원/체크포인트/이동 · 성능 이력 · 알람 · 중앙 직접 수집분의 디스크 보관(재시작 직후 첫 수집 전에는 ‘수집 전’ — 엣지 수집분은 `central-hyperv.json` 에서 되읽는다).

**확인하지 못한 것**: 이 개발 장비에 PowerShell · Hyper-V 가 없어 수집 스크립트(`hyperv/collect.js HYPERV_SCRIPT`)는 **실 장비에서 한 번도 돌리지 않았다**.
파서 · 폴러 · 등록부 · 수신 라우트 · 서비스 트리 연동은 가짜 출력으로 단위 테스트했다(`server/test/hyperv3133.test.js` 15건). §3-1 의 일반 지식(OpenSSH 조건 · `Get-VM` 속성 이름 ·
`Win32_PerfFormattedData_HvStats_*` 클래스 이름 · VMId 유지 · PowerShell 5.1 출력 인코딩 · 권한 부족일 때의 오류 모양 · `-InputFormat None` 이 SSH 세션의 stdin 대기를 푸는지)은 그대로 미검증이다 —
첫 실 장비에서 ‘접속 시험’ 결과를 볼 것. VM 이 아주 많은 호스트는 호스트당 명령 시한(env `HYPERV_EXEC_TIMEOUT_MS`)을 넘길 수 있다(그때는 그 호스트가 통째로 실패다).

**버그 점검(2026-12-25 — 서버 · 웹 읽기 전용 점검 2건, 재현 스크립트 포함)에서 고친 것**: 건너뛴 호스트의 표지가 인증 실패로 읽혀 시한 초과 한 번에 등록이 인증 정지로 굳던 것 ·
등록부를 못 읽으면 `hv:` 고정이 전부 유령이 되던 것 · 비관리자 판본의 오류 문구에 접속 주소가 실리던 것 · 풀린 인증 정지가 화면에 남던 것 · 등록에 없는 노드가 있어도 보류하지 않던 것 ·
한 호스트 실패에 그 호스트의 iDRAC 서버가 베어메탈로 되돌아가던 것 · 유령 판정 보류에 시한이 없던 것 · `cpuCores` 에 논리 프로세서를 넣던 것 · 빈 비밀번호로 로그인하던 것 ·
등록 모달의 늦은 응답이 다른 등록의 폼에 들어가던 것 · 화면 전체 잠금 · 사유 없는 오류 문구 · 목록에 없는 법인/엣지의 선택지 · 설정 표 넘침(본문 896px 에 995px).

**화면 확인**(Chromium 1440 · 400, mock 데모 3건, main 기준): Platform 카드 3장 · 상세 · 설정 › Hyper-V 등록·관리(표 896 = 896 · 수정 모달) · 서비스 인벤토리(전체 6,076 VM = vCenter 5,991 + Hyper-V 85 ·
종류 ‘Hyper-V VM’ · 찾기 · 폴더에 넣기 1건: Production 152 → 153). 가로 넘침 0. 보지 않은 것: 접속 시험 버튼(실 SSH 접속이라 누르지 않았다) · 법인별 서버 사용량(옛 기준에서만 봤다).

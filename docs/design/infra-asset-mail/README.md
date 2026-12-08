# 설계: 법인 인프라 자산 주간 메일

작성 2026-12-07 · 상태 **구현됨 2026-12-07**(컨펌 ‘구현해, 한번에 전체’ · 검증 수준 ‘전체 검증’ — 아래 ‘5. 구현 결과 · 시안과 달라진 것’) · 시안 캔버스: https://claude.ai/artifact/5BhKqQnrtCzQEioFS73KmT
(아트보드 10장 — 이 폴더의 `*.dc.html` 이 같은 내용의 레퍼런스. 법인명·수치·주소는 가상이고 색은 `web/src/styles.css` `:root` 토큰.)

## 1. 요구 (사용자 요청 2026-12-07)

- "각각의 법인별 모든 VM/가상화 호스트/베어메탈 서버/모든 물리서버/IP 사용 스켄 자료/IP 대장의 가장 상세한 리스트를 보는 기능이 특수기능의 어떤 기능인지 확인하고,
  그 기능을 사용해서 매주 1회 지정한 사용자들에게 전체 법인의 인프라 담당자에게 메일로 보내는 기능 만들어줘 시안 보여줘"
- 추가: "엑셀로 보내는데, 법인별로 1개의 파일에 모든 정보를 넣어서 sheet 별로 구분해줘, 엑셀 시안도 보여줘"

## 2. 자료별 출처 도구(코드 근거)

| 자료 | 도구(키) | 근거 |
|---|---|---|
| 모든 VM | VM 전체 정보 내보내기(`vm-export`) | `server/src/routes/api/vmExport.js` — 항목 선택·CSV·xlsx |
| 가상화 호스트 · 베어메탈 | 통합 서버 인벤토리(`fleet`) | `server/src/routes/insights.js:167` · 화면 CSV 는 7열뿐(`FleetInventory.jsx:169`) — 상세 사양은 서버 분석 값을 붙인다 |
| 모든 물리 서버 | 서버 분석(`serveranalysis`, 관리자) | iDRAC 수집 하드웨어 |
| IP 스캔 | IP관리(`ipam`) › 스캔 | `server/src/routes/api/ipamExport.js:234` `scan-report.csv` 8열 |
| IP 대장 | IP관리(`ipam`) › 대역별 대장 | `ipamExport.js:484` `ipam.xlsx` |

## 3. 시안

- ① `Main.dc.html` — 설정 화면(일정 · 담을 자료 · 받는 사람(전체 수신자 / 법인 담당자) · 최근 발송 · 보안·크기)
- ② `Mail.dc.html` — 법인 담당자가 받는 메일 본문(수 6칸 · 지난주와 달라진 것 · 시트 목록 · 못 읽은 자료)
- ③ `Xlsx.dc.html` — 법인당 엑셀 1개, 시트 7장(요약 · VM · 가상화 호스트 · 베어메탈 · 물리 서버 전체 · IP 스캔 · IP 대장)

- ④ `Columns.dc.html` — 시트별 열 명세(열 · 출처 · 내용 · ‘새로 붙임’ 표시). 근거: VM 은 `vcenter/vmExportCatalog.js` 11묶음, 서버는 `FleetInventory.jsx:169` 7열 +
  `insights/fleetInventory.js` 행 필드 + `idrac/redfish.js` 인벤토리(bios · idrac · cpu · memory · nics · gpus · psus · 디스크), IP 스캔은 `ipamExport.js:235` 8열, IP 대장은 `ipam/excel.js:36` 9열.
  하드웨어 열의 정확한 필드 이름(코어 합계 · 최고 링크 속도 등)은 인벤토리 객체에서 유도해야 하며 구현 때 확정한다(시안은 판독 기준).
- ⑤ `VmXlsx.dc.html` — VM 부분 엑셀 목업(‘VM 전체 정보 내보내기’ 기준, 사용자 요청 2026-12-07). `vcenter/vmExportXlsx.js` 의 시트 4장(요약 · 폴더 트리 · 데이터 · 읽는 법)과
  `vmXlsxStyle.js PAL` · `GROUP_STYLE` 색, KPI 7칸 · 클러스터별 · Guest OS 상위 · 확인할 것 구성을 그대로 옮겼다. 법인 파일 안에서는 시트 이름을 ‘VM 요약 · VM 폴더 트리 · VM 데이터’ 로 바꾼다.
  파티션 · 디스크(슬롯 5열: 용량 · 타입 · 모드 · 데이터스토어 · 파일) · GPU(‘종류 x장수 (프로파일)’ 한 칸) 열을 목업에 보였다.
- 조사 추가(같은 날): 호스트 상세는 ‘호스트 · 클러스터 엑셀’(`vcenter/hostExport.js` · `/tools/host-export.xlsx`)이 가장 자세하다 — 가상화 호스트 시트의 출처로 삼을 것(④ 는 아직 통합 서버 인벤토리 기준).
  GPU 의 호스트 · 장치별 할당은 `/tools/gpu-alloc.xlsx`(`gpu/allocTreeXlsx.js`)에만 있다 — ‘GPU 할당’ 시트 추가를 제안함(미확정).
- ⑥ `HostXlsx.dc.html` — 가상화 호스트 부분 목업(‘호스트 · 클러스터 엑셀’ 기준). `vcenter/hostExportXlsx.js` 의 `LIST_HEAD` 20열 · `LIST_BANDS` 6묶음 · 클러스터 시트 20열 ·
  호스트 한 대 시트(KPI 8칸 · 기본 · 클러스터 · 구성/보안 점검 · 네트워크 · 스토리지 · 하드웨어(iDRAC) · 최근 재부팅 · `VM_HEAD` 13열)를 옮겼다. 점검 문구는 자리표시다.
  제안: 호스트별 시트는 설정으로 끌 수 있게(끄면 목록 · 클러스터 두 장). 하드웨어 묶음은 지금도 관리자 판본에만 들어간다(`hostExport.js:145`) — 메일 수신자에게 넣을지는 미확정.
- ⑦ `GpuXlsx.dc.html` — GPU 할당 부분 목업(‘GPU 할당율’ 엑셀 기준). 계층 표(법인 › 데이터센터 › 클러스터 › 호스트 › GPU › VM)와 평면 표 `gpu/allocTree.js FLAT_COLUMNS` 25열.
  계층 표의 열 순서 · KPI 5칸의 정확한 이름은 `allocTreeXlsx.js` 를 구현 때 대조할 것(목업은 평면 표 열과 승인 시안 설명 기준).
- ⑧ `PhysXlsx.dc.html` — 베어메탈 · 물리 서버 전체 목업. 이 내용의 엑셀은 지금 없다(새로 만드는 시트). 앞 열은 `FleetInventory.jsx:169` CSV 7열, 하드웨어 15열은 `idrac/redfish.js` 인벤토리에서 유도.
- ⑨ `IpXlsx.dc.html` — IP 스캔 · IP 대장 목업. 스캔은 `ipamExport.js:235` 8열(상태 값은 `scanStore.js` 의 up · down) + ‘대장’ 대조 열. 대장은 `ipam/excel.js` 의 9열과 색
  (제목 FFC000 · 머리 F3D9C9 · 사용 D9F2D9 · 멀티홈 D6E4FF · 중복 F8D7DA · Network ID E2E2E2) 그대로이고, 대역별 시트 대신 한 시트에 대역 제목 줄로 잇는 안.
  서버종류 값은 `ledger.js` 의 VM · BareMetal · Scanned · Manual. ‘분류’ 칸 값은 확인하지 않아 자리표시.

## 3-1. 사용자 결정(2026-12-07 12:2x) — 이것이 최종 방향이다(③ · ④ 는 이전 안)

1. 설정에 **법인 인프라/서비스 담당자를 추가하는 기능**. 받는 사람은 **전체 법인 담당자 · 법인 담당자** 두 묶음.
2. IP 스캔 — **스캔 대역의 agent(엣지)가 속한 법인** 기준, **대역별 시트**. (`ipam/scanRangeRows.js` 가 agent 의 `datacenterId` · `vcenterIdsOf(agent)` 를 이미 쓴다.)
3. IP 대장 — **대역별 시트**(지금 `ipam.xlsx` 그대로).
4. 가상화 호스트 — **호스트별 시트 포함**.
5. iDRAC 하드웨어 정보 — **관리자에게만 발송**(담당자에 판본 ‘관리자 · 일반’ 을 둔다).
6. **GPU 포함**. 7. 제안한 추가 항목 **모두 포함**(데이터스토어 · 스토리지 · 네트워크 장비 · 만료 · 백업 · 주간 변경 · 위생 · 전력).
8. **법인마다 엑셀 여러 개를 압축 파일 1개로** 묶어 보낸다 → ⑩ `Package.dc.html`(엑셀 13개 · 시트 목록 · 출처 · 판본 · 지금 내보내기 유무).

- ① `Main.dc.html` · ② `Mail.dc.html` 을 위 결정에 맞게 고쳤다(담당자 표: 묶음 · 이름 · 메일 · 역할 · 판본 / 파일 13개 / 첨부 = zip).
- 구현 메모: 서버 의존성에 압축 라이브러리가 없다(`server/package.json` — exceljs 만). `node:zlib` 로 최소 zip 기록기를 직접 쓰거나 의존성을 더해야 한다(오프라인 패키지 영향 검토).
  지금 서버 내보내기가 없는 것: 00 요약 · 03 물리서버 · 12 전력 · PDU · 데이터스토어 목록 · 라이선스/인증서 만료 · 스냅샷 나이 · 버전/EOL · 중복 IP 시트(화면 값으로 새로 만든다 — 열은 구현 때 그 화면의 표에서 가져온다. ⑩ 의 ‘담는 내용’ 은 그 전까지 안이다).
  전체 법인 담당자에게 28개 압축 파일을 보내는 방식(여러 통 분할)과 SMTP 첨부 상한은 구현 전에 실측할 것.

## 4. 재사용할 것 · 확인이 남은 것

- 일정·받는 사람 규칙은 `isidu/digestRules.planDigestTick` · `isidu/mailRules.js`(스토리지 사용량 메일 `storage/usageMailRules.js` 와 같은 방식), 발송은 `mail/service.js sendPortalMail`(첨부 지원) + `mail/kinds.js` 에 종류 추가.
- 확인 남음: IP 스캔 결과는 vCenter 귀속이 없다(`ipamExport.js:236` 주석) — 법인별로 나누는 기준(스캔 대역의 법인 지정)을 구현 전에 확인할 것.
  IP 대장은 현재 `ipam.xlsx` 의 9열(`ipam/excel.js:36`)에 ‘대역’ 열을 앞에 더해 한 시트로 잇는다. 통합 서버 인벤토리는 범위 계정에 403(`insights.js:174`) — 베어메탈은 귀속이 없으면 ‘미지정’ 이라 법인 파일에 못 넣는다. 법인 담당자 주소 등록부는 새로 만든다(`datacenters.json` 에 담당자 필드 없음).

## 5. 구현 결과 · 시안과 달라진 것 (2026-12-07)

- 화면: 특수 기능 › 인프라 자산 주간 메일(`#/tools/asset-mail` · 관리자 + 전체 범위). 서버 `server/src/assetmail/`(불변조건 `CLAUDE.md`) · 라우트 `routes/api/assetMail.js`.
- **법인 = DataCenter**(구현 중 사용자 결정 — ‘법인(DataCenter) 단위’): 시안은 법인 = vCenter 였다. 지금은 DataCenter 마다 압축 파일 하나이고,
  vCenter 가 둘 이상이면 01 VM · 02 가상화 호스트 · 07 IP 대장은 vCenter 마다 파일(이름 뒤 `_<vCenter>`), 나머지는 법인 기준 한 파일(시트에 vCenter 열).
  DataCenter 에 지정되지 않은 vCenter 는 혼자 한 법인으로 보낸다 — 그 법인 파일에는 DataCenter 로 고르는 장비(스토리지 · 네트워크 · IP 스캔)가 없다.
- 일반 판본은 하드웨어(iDRAC) 열 · ‘물리 서버 전체’ 시트를 빼고, **주소로 된 서버 이름은 가린다**(포탈 비관리자 판본과 같은 규칙 — 시안에는 ‘뺌’ 만 있었다. 반증 F1).
- 시안에 있었으나 넣지 않은 것: 04 GPU 의 ‘GPU 인벤토리’ 시트(지금 GPU 할당율 엑셀의 계층 · 평면 · 안내 시트만) · 09 백업의 ‘Bareos 실행’ 시트(Veeam 기준만 —
  09 의 읽는 법에 ‘Bareos 는 Backup 현황 › Bareos 법인별에서’ 라고 적었다). 장비 수집 오류 원문은 싣지 않는다(관리 주소가 든다 — ‘수집 실패(사유는 포탈 화면)’).
- 반증 2회차(15건 확정 — 사용자 결정 '전부 고침 · 구조 재설계')로 바꾼 구조: vCenter 상태 판정 하나(못 읽음 · **오래된 값** · 비활성 제외) · 등록부 · 설정을 못 읽으면
  '없음' 대신 '못 읽음'(장비 시트) · 회차 건너뜀(법인 등록부) · 조회 503 · 저장은 화면이 연 판의 표지(rev)가 같을 때만 · 일반 판본에 장비 이름 주소 · NIC MAC 가림 ·
  베어메탈 법인은 서버 분석과 같은 판정 · README 는 압축 묶기 뒤 · 한도로 건너뛴 메일은 기다렸다 다시 · 바쁜 동안 온 예약 회차는 미뤘다 보냄 · 재시작 중단 기록 · 워커 줄 조각.
- 검증: 서버 시험 `server/test/assetMail.test.js` 24개(반증 1인 1 · 2회차 재현을 회귀로) · 웹 `assetMailText.test.js` 12개(서버 판정과 같은 입력 대조) · 변이(1회차 18 · 2회차 22건 — 결과는 PR).


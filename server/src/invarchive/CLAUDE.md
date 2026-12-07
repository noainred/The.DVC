# 인벤토리 보관 · 오프라인 포함 전체 내보내기(`invarchive/`) 불변조건

> 사용자 요청 2026-12-07 "포탈에서 vcenter 데이터를 가지고 있으니까 특수기능에 off 라인 상태를 포함한 모든 정보를 온라인과 동일한 상태로 export".
> 시안 · 결정 D1~D8 `docs/design/offline-inventory-export/README.md` · 회귀 `server/test/invArchive.test.js` · 웹 `web/src/views/tools/offlineExportText.test.js`.

- **왜 보관이 먼저인가**: store.js 는 끊긴 vCenter 의 마지막 정상 값(lastGood)을 메모리에 6시간만(`LASTGOOD_HOLD_MS`) 들고 재시작하면 잃는다.
  실시간 전용 칸(NIC MAC · UUID · 생성일 · 디스크 파일)은 어디에도 저장하지 않는다(내보낼 때 조회). 보관본이 없으면 '온라인과 같은 모양' 은 불가능하다.
- **세대 네 종류**(`rules.KINDS`): 최근본(간격마다 덮어씀 · vCenter 마다 하나) · 일 세대(하루 한 번 · 실시간 칸 함께) · 장애 직전(정상 → 끊김) · 급변 직전(VM · 호스트 급감).
  상태 판정은 공용 판정 둘을 잇는 `rules.vcStateOf` 하나(사본 금지 — `metrics/unreadVcenters` · `vmtrack/diff.inventoryUnreadReason`, 시각은 `publicapi/time.vcCollectedAtOf`).
- **못 읽은 값은 0 이 아니다**: 끊긴 동안(old · none)에는 새 세대를 만들지 않고 앞 세대를 덮지 않는다(빈 목록 · lastGood 이월 값으로 최근본을 덮지 않는다).
  장애 직전은 서빙 중인 lastGood 이 최근본보다 새것이면 그 값을, 아니면 최근본을 복사한다 · 재시작 뒤 처음 본 끊김도(색인의 state 가 파일에 남는다).
- **급변은 덮기 전에**: 최근본을 쓸 때마다 `rules.dropOf`(작은 vCenter 제외 — `DROP_MIN_*`)로 앞 최근본과 비교해 급감이면 앞 최근본을 '급변 직전' 으로 복사한 뒤 덮는다.
- **마지막 한 벌은 지우지 않는다**(`rules.prunePlan`): vCenter 마다 가장 새 세대 · 최근본은 나이 · 상한으로 지우지 않는다. 상한(maxMB)은 **일 세대만** 오래된 것부터 지우고,
  그래도 넘으면 `overCap`(서비스 점검 · 화면에 알림 — 보관을 멈추지 않는다). 등록 해제된 vCenter 도 세대를 남긴다(보기는 전체 범위만).
- **색인**(`store.js` — `inv-archive/index.json`): 파일을 다 쓴 **뒤에** 색인을 고친다 · 읽기 오류(EACCES · EIO · EISDIR)면 **쓰지도 내보내지도 않는다**(503 `archiveUnreadable`) ·
  손상 · 없음이면 각 파일의 머리 줄(meta)로 다시 세운다(색인이 없다고 파일을 고아로 지우지 않는다 — 고아 정리는 색인이 온전할 때 하루 지난 것만).
  지문(sha256)을 색인에 적고 읽을 때 대조한다(다르면 그 vCenter 만 '만들지 못함' — 손으로 고친 · 손상된 파일을 보관본으로 내보내지 않는다). vCenter id 는 폴더 이름에 쓰지 않는다(해시).
- **이벤트 루프**: 파일은 gzip 줄 묶음(`format.js` — 250개씩)이라 직렬화 · 파싱을 줄마다 양보하고 압축 · 쓰기는 스레드 풀. 틱은 스냅샷만 읽는다(vCenter 왕복 없음) ·
  재진입 가드 · 일 세대는 따로 도는 실행기(vCenter 마다 실시간 조회 한 번, 차례로) · 보존은 스로틀(기동 첫 틱 아님).
- **실시간 칸(D1 · D2)**: 직접 수집 vCenter 는 일 세대에서 `vmExport.liveAvailability` → `buildVmExport`(로그인 문 — 점검중 · 인증 정지 · 위임 · 데모면 조회하지 않고 사유 코드만).
  엣지 위임 vCenter 는 중앙이 로그인하지 않는다 — 엣지(`agent/invLivePush.js`)가 하루 한 번 떠서 `/api/central/inv-live` 로 올리고 중앙은 수신함(최신 한 벌)에 둔다.
  수신 경계는 `/guest-disk` 와 같다(개별 토큰 → agent · site vCenter 만 · TOFU 소유 · mock 차단) + **정제 화이트리스트**(`liveSanitize.js` — `vmExport.ENRICH_PROPS` · `soapParse` 모양.
  그쪽에 필드를 더하면 여기도 — 시험 ⑤ 가 compactLive 결과가 그대로 지나는지 대조) + **중앙 스냅샷에 있는 그 vCenter 의 VM 만**. 시각은 중앙 수신 시각.
  실시간 칸이 없는 세대(최근본 · 장애 직전 · 급변 직전)는 앞선 가장 새 일 세대의 조회분을 붙인다(그 뒤 생긴 VM 은 '수집 안 됨').
- **내보내기는 빌더 한 벌**(`export.js`): 자산 메일의 `vmFile` · `hostFile` · `ipLedgerFile`(→ vmExport · hostExport · ipam)에 **넣는 스냅샷만** 바꾼다. 보관본(`ctx.archived`)이면
  실시간 칸은 보관된 조회분(지금 조회하지 않는다) · 호스트 파일에서 보관 시점과 다른 지금 값(최근 재부팅 · iDRAC · Veeam)을 뺀다. 보관된 vCenter 항목의 상태는 그 시점(정상)으로 둔다.
  **시점 표시 세 군데**: 파일 이름(`…_보관본_YYYYMMDD-HHMM`) · 기준 줄(`meta.asOf` → `vmExportXlsx.invNotCurrentText`) · 행 끝 '자료 시점' 열. 00 읽는법은 자료 종류별로 따로 센다(더하지 않는다).
  보관본이 없는 vCenter 는 VM 추적 기록 축약 9열(D8 — `vmtrack/db.rosterAsOf` 는 '반영 시각' 이지 '지금 값이었던 시각' 이 아니다 · 문구도 그렇게).
- **라우트**(`routes/api/offlineExport.js`): 조회 = 관리자 + tools(범위 계정은 자기 vCenter 만 · 등록 해제는 전체 범위만) · 내려받기 = + data.csv · 범위 밖 404 · 관리자 판본은
  `isAdminDetailUser` · 동시 1건 · 감사 한 줄(누가 · 어느 vCenter · 어느 시점) · 설정 저장 · 세대 삭제 = 전체 범위 + 설정 소유자(rev 일치). 응답에 지문 · 경로를 싣지 않는다.
- **백업**: `inv-archive/` 는 설정 백업 · 엣지 설정 push 에 들지 않는다(둘 다 CONFIG_DIR 을 재귀하지 않는다 — 크기). 설정 파일 `inv-archive.json` 만 백업된다.
- **엣지는 보관하지 않는다**(틱 · 화면 모두 엣지면 멈춤/안내) — 중앙이 받은 값으로 보관한다.

## 반증 1회차(2026-12-07 — 19건 확정 · 시험 invArchive ⑨ ⑩) 뒤 바뀐 것 — 되돌리지 말 것

- **세대는 스스로 완결**: 장애 직전 · 급변 직전은 굳힐 때 그 **데이터 시각(at) 이전**의 가장 새 일 세대 실시간 칸을 함께 복사한다(`store.nearestDailyWithLive` — 보관 시각
  savedAt 으로 자르면 급감 뒤 조회분을 빌렸다 · M3). 빌려 쓰던 일 세대가 보존으로 지워져도 칸이 남는다(H1). 최근본이 빌리는 가장 새 일 세대는 `prunePlan` 이 지킨다.
- **복사한 세대는 머리 줄을 다시 쓴다**(`format.rewriteHead` — kind · savedAt · drop). 색인 재구성은 종류를 **세대 id 접두**로 읽는다(M4 — 장애 직전이 최근본으로 돌아갔다).
- **색인에 없는 파일은 지우지 않고 편입한다**(`store.sweepOnce` · 한 번에 하나 — `_sweepP`). 다시 세우기 전에는 **색인을 저장하지 않는다**(`saveIndex` 가 rebuild 중 거절) ·
  모든 쓰기 경로는 `ensureIndex()` 를 먼저(틱은 보관을 끈 동안에도) — H2: 반쪽 색인 저장 → 고아 정리가 보관본 전체를 지웠다.
- **장애 직전 중복 억제**: 같은 데이터 시각을 이미 굳혔거나 마지막 장애 직전에서 `FAIL_COOLDOWN_MS`(6시간) 안이면 새로 굳히지 않는다 · vCenter 마다 `EVENT_MAX_PER_VC` 상한(M1).
- **0 대로 줄면 급변**(규모 무관 — L7) · 최근본 파일이 없어 급변 직전을 굳히지 못해도 최근본은 쓴다(L2) · 시계가 튄 흔적(미래 savedAt · dailySlotDone)은 '방금' 으로 보지 않는다(L1).
- **일 세대**: 실시간 조회 뒤 그 vCenter 가 아직 정상인지 다시 보고 아니면 쓰지 않는다(M2) · 쓰기 실패는 물러남 15분 → 6시간(그동안 다시 조회 · 로그인하지 않는다 · M9).
- **등록 해제 → 다시 등록(끊긴 채)** 은 표지를 거둔다 · 화면 목록은 vCenter 한 줄씩(비활성 포함 — 비활성의 지금 값은 없음 · M5).
- **보관본에 지금 값을 섞지 않는다**(M6): VM 파일에서 Veeam 묶음 제외 · 게스트 디스크 DB 폴백 끔 · '지금 기준' 계산(가동 · 스냅샷 경과)은 보관 시각(`ctx.now = archived.at`).
- **정상이 아닌 vCenter 의 '지금 값' 은 로그인하지 않는다**(M8 — 장악된 주소일 수 있다) · 자료 시점은 '마지막 값 · 지금 값 아님'(L4) · 00 의 모르는 수는 —, 수 합계는 지금 값(정상)만(L3).
- **오류 문구에서 서버 경로를 뺀다**(`rules.safeErrText` — 화면 · 00 읽는법 · 감사 · M7 · L6) · 범위 계정의 상태 응답에는 함대 값(사용량 · 오류 · 진행 중 이름)을 싣지 않는다(M7).
- 남긴 것: 05 IP 대장 파일 안에는 시점 표시가 없다(ipam 엑셀 렌더러를 바꾸지 않았다 — 파일 이름 · 00 읽는법이 말한다 · L5).

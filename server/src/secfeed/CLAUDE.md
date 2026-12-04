# 보안 자료 꾸러미(`server/src/secfeed/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/secfeed-bundle/README.md`(3판 · §9 검토 반영 · §10 구현 · §12 5축 점검 반영) — 사용자 2026-12-04 '컨펌'(결정 1 · 3 · 4 · 5 · 6 · 8 권장안) · '①~④ 전부' · '기존 config 호출에 싣기' · '전체 검증'.
만드는 쪽: `packaging/secfeed-bundle/`(build.mjs · sources.mjs · deny-names.txt · allow-names.txt) · `scripts/secfeed-bundle-sign.mjs` · `scripts/secfeed-keygen.mjs` · `.github/workflows/secfeed-bundle.yml`.
회귀: `server/test/secfeed{Bundle,Producer,Service,Routes,Ossec}379.test.js`.

## 형식 · 검증(`bundleDoc.js` — CI 와 포탈이 같은 코드)
- **서명이 맞고 해시가 같고 형식이 맞을 때만** 쓴다(`verifyBundle` 하나 — 받기 · 파일로 가져오기 · 앞 판으로 · 기동 읽기 · CI 서명 뒤 자기 검증 · 직전 판 물려받기). 경고 폴백 없음.
- manifest 용도(product)는 `SECFEED_PRODUCT`('vmware-portal-secfeed') — 서명 · 검증 양쪽(`signatureCore` product 인자). 포탈 업그레이드 · Bareos 검증('vmware-portal')과 **교차 통과 불가**(키 목록이 섞여도 — 점검 A1-03).
- 판 = `<FORMAT_V>.<YYYYMMDD>.<실행 번호>` · **정규형만**(앞자리 0 거부 — 표기만 다른 같은 판으로 보류를 비켜 가지 못하게 · A1-05). 첫 조각이 FORMAT_V 가 아니면 다른 제품(`not-secfeed`).
- **미래 판 · 미래 시각 거부**(`futureIssue` — 판 날짜 · 만든 시각 · 서명 시각 > 지금 + 하루 · A1-01). 확인(confirm)으로도 넘지 못한다.
- 본체는 줄 단위 JSON(gzip) — 비동기 압축 해제 + `maxOutputLength` · **줄 수는 글로 바꾸기 전에 바이트에서 센다**(A2-06) · 깨진 UTF-8 · 잘린 파일 거부 · 머리 줄만 `headChars`(출처 사유 · 기준 칸) ·
  줄 사이 시간 기준 양보 · **아는 칸만**(상한 · 타입 · https 링크 · 달력 날짜) · 선언한 칸이 하나라도 틀리면 전체 거부.
- 모르는 줄 종류는 세고 버림 — 같은 형식 판에서 묶음을 더할 수 있는 것은 **모르는 줄 `unknownLines` · 전체 `lines` · 풀린 `bodyBytes` 안에서만**(A2-04).
- **칸 규칙 · 상한 · 정규식 · enum 을 넓히는 것도 형식 변경**이다 — CI 는 main 규칙, 법인 포탈은 설치된 판 규칙으로 읽는다. `formatFingerprint()` 를 시험이 FORMAT_V 와 함께 고정한다
  (넓혔으면 FORMAT_V 올리고 포탈 릴리스 먼저 · 좁히기만 했으면 지문만 갱신).
- 실행 파일 이름은 소문자 고정 문자열(와일드카드 · 경로 없음) — 명령 · 스크립트 · 정규식을 싣지 않는다.

## 만드는 쪽(`packaging/secfeed-bundle/` · `scripts/secfeed-*` · 워크플로 — 점검 A1 · A2)
- 받기 잡은 비밀 · 쓰기 권한 없음(node 내장만) · 서명 잡은 새 체크아웃 + Environment `secfeed-publish` — **서명 잡은 받기 잡의 판 · 시각을 믿지 않는다**:
  판 = 이 실행 번호 · 오늘/어제(UTC) 로 다시 계산 · 만든 시각 [지금 − 6시간, + 10분] · 판 날짜 = 만든 시각의 UTC 날짜 · 출처 시각 ≤ 만든 시각 · 거부 목록 재대조(`consistencyIssues`).
- 한 출처의 이상은 그 출처만 실패(물려받기) — 사유는 한 줄 · 상한 자르기 · 긴 항목만 버림 · 묶음 합 초과는 그 출처만 · BOM 제거. 전부 실패면 꾸러미를 내지 않는다.
- 급증 · 급감 · 핵심 칸 결측은 출처별 **기준값**(`baseCount` · `baseFilled` · `baseAt` — 마지막 정상 판)과 견준다 — 물려받기 기한(14일)과 함께 풀리지 않는다. 큰 변화는 입력 `accept_sources` 로만.
- 새 실행 파일 이름(직전 판에 없던)은 `allow-names.txt`(PR) 없이는 싣지 않는다(`withheld`) · 거부 목록은 OS 기본 · 공용 · 일반 이름(근거 주석).
- 직전 판 '못 읽음 ≠ 없음' — 포인터 404 만 첫 게시 · 그 밖의 실패 · 검증 실패면 빌드 중단(입력 `allow_no_prev` 로만 진행). 게시 단계도 포인터 자산이 있는데 못 받으면 중단 · 포인터 업로드 재시도.
- 수동 입력은 **env 로만**(run 안에 `${{ inputs.* }}` 금지) · 빌드가 앵커 정규식 + 아는 출처 id 로 검사. 미래 lastOkAt 은 물려받지 않는다.
- 키 생성 도구 둘은 다른 용도의 목록 파일(`--add-to`)을 키를 만들기 전에 거부 · 릴리스 서명 사전 점검도 꾸러미 목록과의 겹침을 본다(대칭).

## 신뢰 키(`trust.js`)
- **전용 키**(`secfeed-signing-keys.json` · CI Environment `secfeed-publish` 의 비밀 `SECFEED_SIGNING_KEY`) — 업그레이드 신뢰와 **겹치면 fatal**: 저장소 릴리스 목록(회수 포함) ·
  **호스트 `CONFIG_DIR/release-signing-keys.conf` 의 키 추가**(서버 런타임이 `configureSecfeedTrust` 로 경로를 넣는다 · A1-03). 릴리스 · 호스트 목록을 못 읽거나 형식이 틀려도 fatal.
- 호스트 파일의 **회수**는 꾸러미 키에도 적용한다(현장 긴급 회수 — 더 엄격해질 뿐). 그 밖에 호스트 · 화면 · env 로 꾸러미 키를 **더하는** 길은 없다.
- 키가 없으면 **네트워크로 나가지 않는다**(상태에 'no-trust' 만). 개인키는 사용자가 `secfeed-keygen.mjs` 로 만든다 — Claude · CI 는 만들지 않는다.

## 보관 · 상태(`store.js` — 점검 A3 구조 제안)
- **상태 파일 하나가 확정 지점** — 판마다 폴더 `v-<판>-<sha8>/` 를 fsync 해 먼저 쓰고(확정 아님), 상태 파일(`secfeed-state.json`) 한 번의 원자적 쓰기로 지금 판 · 앞 판 · 보류를 바꾼다.
  실패 결과는 '확정 전' · '확정 후' 둘뿐 · 가리키지 않는 폴더는 정리(gcSlots — 멈춘 동안은 지우지 않는다). 폴더 이름은 판 · 해시에서 다시 만든다(파일에 적힌 이름을 믿지 않는다).
- 같은 판 다시 받기(수리)는 **앞 판을 그대로** 둔다 · 앞 판 = 지금 판인 상태는 없다(A3-04 · A3-05).
- 상태 파일: 읽기 오류면 바꾸지 않음(503) · 손상이면 보존 + **autoBlock**('state-corrupt') · **없는데 판 폴더나 손상 보존본이 있으면** autoBlock('state-missing') — 멈춘 동안 기준 판은 디스크 판 폴더(A3-06) ·
  파일이 바뀌면(inode · 크기 · 시각) 다시 읽는다(A3-09) · 보류는 판이 높은 순으로 상한 — 넘치면 **낮은 판부터** 버린다(A3-08) · 보류 판정은 숫자 비교.
- 복원: `RESTORE_KEEP_CURRENT`(지금 파일이 있으면 백업으로 덮지 않는다 — 보류가 되돌아가지 않게 · A3-01). 설정 파일은 그대로 복원 · 키 파일은 저장소 파일.
- 보관 위치 `<패키지 폴더>/secfeed/`(설정 백업 밖) · 심링크 · 일반 파일이 아닌 것은 쓰지 않는다.

## 포탈(`service.js` · `settings.js`)
- 중앙만 — 엣지 판정은 bareos · edgelog 와 같은 `centralUrl` 하나(토큰 없음도 엣지 · 매 주기 다시 본다 · A3-12). 받는 곳은 릴리스 한 곳(포인터 → manifest → 본체 — 본체 전에 서명 · 크기 · 해시 · 미래 · 오래됨).
- **기준 판 = max(메모리의 검증된 판 · 상태 파일의 지금 판 · 멈춘 동안 디스크 판)** — 낮은 판은 자동으로 받지 않는다(A3-03). 같은 판 다른 내용 거부.
- **서명 시각(createdAt — 서명 잡이 정한 값)이 STALE_DAYS(14일, ms 비교) 넘은 꾸러미는 자동으로 받지 않는다**(옛 정상 판 재생 · 멈춤 · A1-06) — 가져오기 + 확인으로만. 이미 받아들인 같은 판의 수리는 예외.
- **앞 판으로 = 지금 판 보류** — 자동 확인은 보류한 판 중 가장 높은 판보다 높은 판만. 보류 · 낮은 판 · 오래된 판은 가져오기 + `confirm` · 앞 판이 보류 판이거나 지금 판보다 높으면 '앞 판으로' 도 `confirm`(A3-10).
- 손으로 한 일(지금 확인 성공 · 가져오기 · 같은 판 가져오기 · 앞 판으로)이 autoBlock 을 푼다(A3-11).
- 받기 · 가져오기 · 앞 판으로 · 보류 풀기는 동시에 하나(busy 409) · 기동 읽기가 끝나기 전에는 기다린다 · 상태 파일을 못 읽어 미뤘으면 다음 동작이 다시 읽는다(그동안 보안 서비스 표를 지우지 않는다).
- 오류 응답 · 기록에는 **고정 문구 + 코드만**(fs 경로 · 받는 주소 원문 없음 · A4-02 · A4-03). 받는 주소는 유도한 것도 `normBundleUrl` 판정(A4-02).
- 설정을 못 읽거나 손상이면 **주기 확인을 끈 것으로** 본다(A3-14).
- 서비스 점검(health `CENTRAL_ONLY_SPEC` `collect.secfeed`)은 짧은 `secfeedStatus()` — 신뢰 키 없음 · 주기 끔이면 꺼짐, 멈춤 · 낮은 포인터(older) · 실패 · 오래됨 · 시계 어긋남 · 보관본 못 씀은 warnText.

## 관리 API(`routes/admin/secfeed.js`)
- 조회: 관리자 + 조회 범위 전체 + **관리자 판본**(데모 차단 — 라우트 detailOnly + `auth/demoGuest.js` READ_DENY 두 겹 · A4-01) · `canWrite` = 조회 ∧ 쓰기 전체.
- 바꾸기: 관리자 + 조회 ∧ 쓰기 전체(`fullScopeOnlyWith` 가 메서드로 가른다) + 관리자 판본 · 파일 가져오기는 `data.csv` 권한도.
- 가져오기 본문은 게이트 뒤에서만 읽는다 — Content-Length 없음 411 · 상한 초과 413(읽지 않음) · octet-stream 만 · **보낸 바이트 그대로**(inflate:false · A2-12) · manifest 는 헤더 `x-secfeed-manifest`(base64 · `strictBase64`).
- 감사: 성공은 자동 감사 줄 하나에 세부(`res.locals.auditDetail`), 실패는 라우트 줄(A4-04) — 판 · 결과 코드 · 크기만(본체 · manifest 원문 없음).

## OS 보안 점검 연결(`ossecSync.js` → `ossec/service/handlers.js` config op 'lifecycle')
- 호출 수는 다섯 그대로 — `config` 호출에 연산 하나. 보안 서비스가 `ossec/lifecycle.js normLifecycleTable` 로 **다시 검사**(틀리면 거부 · 지금 표 유지) · DB 에서 읽을 때도 다시 검사.
- 판정은 꾸러미 표 먼저 · 없는 판은 내장 표. 어느 표로 판정했는지는 항목의 `life`(src · hash)와 '읽는 방법' 끝에 — **읽은 값(observed)에 꾸러미 판 번호를 넣지 않는다**(A5-04).
- 표가 바뀌면 보안 서비스가 저장된 수명 판정을 **다시 판정**한다(읽은 칸 `f` 를 함께 저장 · 조각 + 양보 · 기록은 그대로 · v3.78 저장분은 '다른 표로 판정' 만 밝힌다 — A5-02).
- 보내는 값: os-release ID 로 바꿀 수 있는 배포판의 주 번호 판(Ubuntu YY.MM) · Windows Server 빌드. **SLES 제외**(서비스 팩별 수명) · 날짜 없는 종료 제외 ·
  **같은 빌드의 판이 여럿이면 lts 판이 하나면 그 판 · 아니면 [이름, 이른 날, 늦은 날] 범위**(판정은 후보가 모두 같은 쪽일 때만 · 날짜 없는 후보가 끼면 뺀다 — A5-03).
- 대조: 판이 바뀔 때 + 5분마다 health 의 lifecycle.hash 와 비교 — 같으면 보내지 않음 · 도는 중에 온 마지막 요청은 기억했다가 다시(A5-05) · 결과가 바뀔 때만 콘솔 한 줄 ·
  포탈 쪽 정규화 실패는 `norm-failed`(A5-06) · 설치 필요면 아무 데도 연결하지 않음 · **엣지는 대조하지 않는다**(엣지 OS 보안 점검은 내장 표 — A5-10).

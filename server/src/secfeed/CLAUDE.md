# 보안 자료 꾸러미(`server/src/secfeed/`) 불변조건 — 되돌리지 말 것

설계 `docs/design/secfeed-bundle/README.md`(3판 · §9 검토 반영 · §10 구현) — 사용자 2026-12-04 '컨펌'(결정 1 · 3 · 4 · 5 · 6 · 8 권장안) · '①~④ 전부' · '기존 config 호출에 싣기' · '전체 검증'.
만드는 쪽: `packaging/secfeed-bundle/`(build.mjs · sources.mjs · deny-names.txt) · `scripts/secfeed-bundle-sign.mjs` · `scripts/secfeed-keygen.mjs` · `.github/workflows/secfeed-bundle.yml`.
회귀: `server/test/secfeed{Bundle,Service,Routes,Ossec}379.test.js`.

## 형식 · 검증(`bundleDoc.js` — CI 와 포탈이 같은 코드)
- **서명이 맞고 해시가 같고 형식이 맞을 때만** 쓴다(`verifyBundle` 하나 — 받기 · 파일로 가져오기 · 앞 판으로 · 기동 읽기 · CI 서명 뒤 자기 검증 · 직전 판 물려받기). 경고 폴백 없음.
- 판 = `<FORMAT_V>.<YYYYMMDD>.<실행 번호>` — 첫 조각이 FORMAT_V 가 아니면 다른 제품(포탈 3.x · Bareos 24.x)의 manifest 다(`not-secfeed`). manifest 항목은 이름 `secfeed-<판>.json.gz` · kind 'other'.
- 본체는 줄 단위 JSON(gzip) — 압축 해제는 비동기 + `maxOutputLength` · 깨진 UTF-8 · 잘린 파일 거부 · 줄 사이 시간 기준 양보 · **아는 칸만**(상한 · 타입 · https 링크 · 달력 날짜) ·
  선언한 칸이 하나라도 틀리면 전체 거부 · 모르는 줄 종류는 세고 버림(같은 형식 판에서 묶음을 더할 수 있게 — 형식이 바뀌면 FORMAT_V 를 올리고 포탈 릴리스를 먼저).
- 실행 파일 이름은 소문자 고정 문자열(와일드카드 · 경로 없음) — 명령 · 스크립트 · 정규식을 싣지 않는다.

## 신뢰 키(`trust.js`)
- **전용 키**(`secfeed-signing-keys.json` · CI 비밀 `SECFEED_SIGNING_KEY`) — 포탈 릴리스 키와 **겹치면 fatal**(회수 목록의 키도 겹침). 릴리스 목록을 못 읽어 겹침을 확인하지 못해도 fatal.
  이유: signatureCore 의 신뢰 키에는 용도 구분이 없다 — 사람이 누르지 않는 예약 실행이 포탈 업그레이드를 서명할 수 있는 키를 쥐면 안 된다(§9 S-01).
- 키가 없으면 **네트워크로 나가지 않는다**(상태에 'no-trust' 만). 개인키는 사용자가 `secfeed-keygen.mjs` 로 만든다 — Claude · CI 는 만들지 않는다.

## 포탈(`service.js` · `store.js` · `settings.js`)
- 중앙만(엣지는 409 'edge') · 받는 곳은 릴리스 한 곳(포인터 → manifest → 본체 — 본체 전에 서명 · 포인터의 크기 · 해시 대조) · 응답은 읽는 중에 자른다.
- **낮은 판은 자동으로 받지 않는다** — 기준은 메모리(검증된 판)가 없으면 상태 파일의 판(기동 직후 · 보관한 판이 검증되지 않아도). 같은 판 다른 내용은 거부.
- **앞 판으로 = 지금 판 보류**(held) — 자동 확인은 보류한 판 중 가장 높은 판보다 높은 판만. 보류 · 낮은 판은 가져오기 + `confirm` 으로만(낮은 판을 확인하면 그때까지의 판을 보류).
- 상태 파일(`secfeed-state.json` — 상태 파일 등록 · RUNTIME_STATE_NAMES): 읽기 오류면 바꾸지 않음(503) · 손상이면 보존 + **autoBlock**(관리자 손 확인 전까지 자동 적용 멈춤 — 보류 목록을 잃었을 수 있다).
- 받기 · 가져오기 · 앞 판으로 · 보류 풀기는 동시에 하나(busy 409) · 기동 읽기가 끝나기 전에는 기다린다.
- 보관은 `<패키지 폴더>/secfeed/{current,previous}`(설정 백업 밖) · 심링크 · 일반 파일이 아닌 것은 쓰지 않는다.

## 관리 API(`routes/admin/secfeed.js`)
- 조회: 관리자 + 조회 범위 전체 · 바꾸기: 관리자 + 조회 ∧ 쓰기 전체(`fullScopeOnlyWith` 가 메서드로 가른다) + 관리자 판본(`isAdminDetailUser`).
- 가져오기 본문은 게이트 뒤에서만 읽는다 — Content-Length 없음 411 · 상한 초과 413(읽지 않음) · octet-stream 만 · manifest 는 헤더 `x-secfeed-manifest`(base64 · `strictBase64`).
- 감사: 판 · 결과 코드 · 크기만(본체 · manifest 원문 없음).

## OS 보안 점검 연결(`ossecSync.js` → `ossec/service/handlers.js` config op 'lifecycle')
- 호출 수는 다섯 그대로 — `config` 호출에 연산 하나. 보안 서비스가 `ossec/lifecycle.js normLifecycleTable` 로 **다시 검사**(틀리면 거부 · 지금 표 유지) · DB 에서 읽을 때도 다시 검사.
- 판정은 꾸러미 표 먼저 · 없는 판은 내장 표 — 근거 글에 출처(꾸러미 · '내장 표(기억 기준 — 꾸러미에 없는 판)') · 꾸러미가 없으면 글은 예전 그대로.
- 보내는 값: os-release ID 로 바꿀 수 있는 배포판의 주 번호 판(Ubuntu YY.MM) · Windows Server 빌드. **SLES 제외**(서비스 팩별 수명 — 판정 함수가 주 번호로만 찾는다) · 날짜 없는 종료 제외 · 겹친 빌드 제외.
- 대조: 판이 바뀔 때 + 5분마다 health 의 lifecycle.hash 와 비교 — 같으면 보내지 않음 · 설치 필요면 아무 데도 연결하지 않음.

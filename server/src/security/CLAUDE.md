# 통합 계정 관리(`security/credentialStore.js`, v2.419) 불변조건 — 되돌리지 말 것

> `server/CLAUDE.md` 에서 옮긴 절(2026-10-20). 이 폴더 파일을 읽을 때 자동으로 로드된다. 원문 그대로다.

- **비밀 값은 어떤 API 응답에도 싣지 않는다**(목록/단건/테스트 응답은 hasPassword/hasKey/지문만). '보기'·'내보내기'
  경로를 만들지 말 것. 백업 아카이브만 예외(기존 설정 소유자 전용 규약).
- **변경은 재인증**: 로컬 OTP 계정은 `verifyUserOtp`(1회용·잠금), OTP 없는 계정은 설정 소유자만. 등록/수정/삭제/
  연결 테스트/브로커 인출 전부 `logAudit`(비밀 미기재).
- **브로커(`/api/central/rma-credential`)는 개별 토큰 전용** + 계정의 `agents`·`hosts` 범위를 **둘 다** 검사 + 분당 상한 +
  `Cache-Control: no-store`. 잡/스케줄/outbox 에 비밀을 싣지 않는다 — 엣지는 실행 직전 브로커에서 받아 메모리에만
  (`RMA_CRED_CACHE_MS`) 두고 파일에 쓰지 않는다. 1회 입력 계정(`spec.secret`)은 `takeJobs` 인출 즉시 중앙에서 삭제.
- **엣지 opt-in**: `ssh-exec`/`ssh` 는 `RMA_ALLOW_SSH=true` + `RMA_SSH_TARGETS`(엣지 정책) 안에서만. 중앙 설정으로 켜지게
  만들지 말 것. `credentials.json` 은 SECRET_FILES 등록(password/privateKey/passphrase 봉인) + 0600 + atomicWrite +
  preserveCorrupt — 정직한 한계: 키 파일이 같은 호스트에 있어 at-rest 보호이며 호스트 완전 장악은 못 막는다.

# users.json OTP 시드 봉인(`secretVault.js` 레코드 단위 봉인 — 보안 잔여 11-27 M3) — 되돌리지 말 것

- users.json = `SECRET_FILES` + 파일 한정 필드(`USER_SECRET_FIELDS`)지만 load/save 는 **일반 경로가 아니라** `openRecordFields`/`sealRecordFields`(auth.js) —
  일반 경로는 키 없음에서 로그인 · 비밀번호 변경 저장을 거절하고, 복호 실패를 '' 로 열어 암호문 소거 + OTP 전용 계정을 비밀번호로 내린다.
- 복호 실패 시드는 **암호문 그대로** 메모리에 둔다(소비처는 `isSealed` 가드 · TOTP 는 엄격 base32) · 시드를 안 바꾸는 저장은 잠금 · 키 없음에서도 디스크 원문 승계 ·
  새 시드만 사전 판정(`newSecretSealIssue`)으로 거절 · 평문 정책은 같은 배열(바이트 동일). 콘솔 도구는 `disallowKeyCreation`(키 생성 · 키 확인 값 쓰기 · 자동 봉인 없음)
  + 포탈이 남긴 `secrets-keycheck` 로 같은 키일 때만 새로 봉인. 회귀 `test/secResidual1127TotpSeal.test.js`.
- 반증 1회차(되돌리지 말 것): 흔적 판정(`encryptionEvidence`)은 users.json 을 **파싱해 시드 칸만** 본다(원문 정규식이면 봉인 모양 표시 이름 한 줄이 평문 설치를 정책 잠금으로 만든다) —
  G2 후속([7] 재현 — operator 의 quick-connect 매핑 이름이 remote-access.json 으로 같은 잠금)에서 **모든 SECRET_FILES** 로 일반화: 판정 코어 `fileTextHasSealed`(칸 = `sealedFieldsOf` —
  SECRET_FIELDS ∪ FILE_EXTRA_SECRET_FIELDS[파일]의 객체 키 값 · users.json 은 레코드 칸 · 배열 원소 제외 · 파싱 실패는 원문 정규식). 새 봉인 칸은 FILE_EXTRA 에 — 회귀 `secResidual1127G2Evidence` G8 · G8b 가 대조 ·
  root 소유 래퍼가 portal.env 의 SECRETS_KEY 를 **환경으로** 넘긴다(`release-verify-lib.sh vp_launcher_secrets_key` — 명령줄 금지 · `vp_env_key_value` 사본 3개는 글자 동일) ·
  권한 내림은 runuser → setpriv(`vp_as_user` 사본 3개 글자 동일 · 내리기 전에 root 셸 export 를 `vp_env_scrub`(사본 3개 글자 동일 — git 소스 래퍼 둘 + **root 소유 실행 래퍼**, 반증 2회차)으로 정리 — 허용 목록에 감사 호출자 SUDO_USER · umask 는 022 와 합침 · 정리 실패면 `|| exit 126` 으로 내리지 않음 · 반증 S-1 · N-1 · N-2 ·
  래퍼 셋은 `#!/bin/bash -p` 이고 scrub 은 -p 가 아니면 실패 — 환경의 `BASH_FUNC_export%%` 류가 정리를 가렸다(반증 2회차 R-4 재현 · 시험 G2d · G3d) ·
  `vp_as_user` 는 이 셸이 내보내는 변수만 넘긴다 — bash 가 모르는 환경 글자(식별자가 아닌 이름 · 줄바꿈이 든 이름 · -p 가 가져오지 않은 함수 글자)는 이름만 `env -u` 로 뗀다(값을 명령줄에 싣는 env -i 금지 · bash 가 버리는 '=값' · '=' 없는 글자는 건너뜀 · 반증 3 · 4회차 · 시험 G2e · G2f) · scrub 은 떼고 나서 다시 읽어 남으면 1(`< <(…)` /dev/fd 금지 · 시험 G2g · G2h)) — **sudo 금지**(G2 후속: `--preserve-env=SECRETS_KEY` 도
  sudo 기록의 'ENV=SECRETS_KEY=<값>' 으로 /var/log/secure · journald 에 남는다 — 회귀 `secResidual1127G2Sudo`) ·
  봉인 흔적이 있는데 키가 없으면 포탈 · 도구 · 복원 경고 · 자가 점검이 `KEY_LOST_GUIDE`(SECRETS_KEY_LOST=true 재시작)를 싣는다 · '기존 OTP 로그인은 그대로' 는 그 계정 시드를 열 수 있을 때만.
- **신뢰 경계 입력의 봉인 모양 값은 400 `SEALED_INPUT`**(G2 후속 반증 S-3 — 엣지 자기등록 `collectorToken:'enc$1$…'` 한 줄 → collectors.json → `_keyMissing` → 설치 전체 비밀 저장 정지 · 범위 admin guest-scans guestPass 도):
  판정 `sealedInputPath`(칸 = `inputSecretKeys()` — SECRET_FIELDS ∪ 모든 FILE_EXTRA 칸 ∪ 본문 별칭 `INPUT_ALIAS_FIELDS`(rmaPassword · iloPassword — 본문 비밀류 이름 전수는 시험 I6 이 소스 대조) · 문자열은 앞 공백 뗀 `isSealed` · 배열은 첫 원소 머리 ·
  순회는 지금 경로 위의 틀만 — 원소마다 틀을 미리 만들면 16MB 본문에 힙 +587MB 였다 · I1b) 하나 ·
  배선 `sealedInput.js`(전역 JSON 파서 바로 뒤 한 번 + `verify: sealScanVerify` 원문 사전 거름 · 자기 파서 라우터는 핸들러 첫 문장 `rejectSealedInput` — 수집기 /idrac-scan · 게이트 목록에 넣지 않는다: API 문서 생성기가 읽는다) · 제외 `SEALED_INPUT_SKIP`(login · vCenter JSON 가져오기)만.
  키 없음 · 정책 잠금 문구는 봉인 값이 든 파일 이름(`evidenceFile`)과 `FORGED_SEAL_GUIDE` 를 싣는다. 회귀 `test/secResidual1127G2Input.test.js`.

- **저장 방식 저장(암호화) · 일괄 전환은 메모리 임시 키면 503 `key-ephemeral`**(`assertKeyDurable`) · 일괄 전환은 못 푼 암호문을 그대로 두고 나머지만 봉인한다(하나 때문에 그 파일의 나머지가 평문으로 남았다) · 키 분실 확정은 `keyLostConfirmed` 하나 ·
  `sealedTally` = 설치의 봉인 값이 지금 키로 몇 개 열리는가(부작용 없음 — 키볼트의 열쇠 판정 근거). 회귀 `test/keyvaultJudge.test.js`.

# 연결 테스트의 '지문을 등록하시겠습니까?' 제안(`tlsTrust.js tlsApprovalOffer` — v3.112 사용자 요청) — 되돌리지 말 것

- 제안은 **구조로** 싣는다(`tlsPeer` — 대상 · 지문 · 사유 · `approvable` · `why`). 화면은 오류 문구를 파싱하지 않는다 — 화면 폭에서 잘린 지문을 승인하면 안 된다.
  지문은 `normalizeFingerprint` 를 거친 장비가 실제로 낸 값(= peerTrust 대기 지문)이고 비밀은 싣지 않는다.
- `approvable` 은 **허용 목록**(unknown · not-approved · changed) ∧ 엄격 모드 아님 ∧ 지문 · 호스트 · 포트 있음 — 관리자 거부(rejected) · 재개 세션 · 판정 불가는 열지 않는다(사유에 맞는 이유만 — 판정 중 오류를 '장비가 지문을 내지 않았다' 로 말하지 않는다).
  여는 것 ⊆ 설정 › 장비 신뢰 '최근 거부' 승인(web `peerTrustText.js rejectApprovable` — 확인 대화상자를 거쳐 rejected 도 연다). 시험 ④ 가 같은 입력 격자로 대조한다.
  지문이 **바뀐** 경우(changed)는 화면이 확인 체크 상자를 받아야 '예' 가 열린다 · 사이트 위임 vCenter 는 `siteCollect` 표지로 '이 포탈 접속에만' 을 말한다(승인 저장소는 포탈마다 따로).
- 응답 직전 라우트가 `scopeTlsOffer(result, req.user)` 로 승인 API 게이트(adminOnly + fleetOnly — POST 는 `isFullReadWriteScope`)와 **같은 판정**을 한다 — 조회 범위만 보는 사본 금지(v2.733 함정).
  등록은 장비 신뢰 화면과 같은 승인 API(`confirmVerified:true` · 감사 · 추가 승인)이고, 연결 테스트 자체는 아무것도 승인하지 않는다. 회귀 `test/tlsApproveOffer3112.test.js`(실제 자체서명 HTTPS · 서버 변이 13건 · 웹 `web/src/views/tlsApprove3112.test.jsx` 변이 17건).

# 지금 키로 못 연 암호문 — 저장이 지우지 않는다(`keepSealed.js` · v3.123)

- 못 연 값은 메모리에서 빈 값이고 등록부는 파일을 통째로 다시 쓴다. 그래서 키가 바뀐 엣지에서 한 대를 저장하자 나머지 69대의 암호문이 빈 값이 됐고 원래 키를 되돌려도 살아나지 않았다(재현 — 3.122 까지).
  iDRAC 등록부 · 스캔 대역 · 게스트 설정 · 엣지 배포 사본의 쓰기는 모두 `keepLostSeals(파일, 내용, slots)` 을 거친다. **빼지 말 것** — ‘키가 바뀌었는가’ 를 판정해 막는 길만으로는 다른 키로 저장된 값이 많아지면 뚫린다.
- 남기는 조건은 넷 모두다: 새 내용의 그 칸이 비었음 · 항목 id · 접속처와 계정이 글자까지 같음 · 지금 키로 못 엶. 위치나 이름으로 짐작해 되돌려 쓰지 말 것(21 · 22회차 반증 — 엉뚱한 항목에 옛 비밀을 붙였다).
  사람이 바꾸거나 지운 것 · 비밀번호 없는 계정 · `SECRETS_KEY_LOST=true` 는 남기지 않는다. 메모리에는 넣지 않는다(봉인문을 비밀번호로 쓴다).
- 못 연 값은 프로세스가 기억한다(`secretVault.js lostSeals` — 인증 실패만). 빼면 값마다 salt 가 다른 옛 봉인이 많은 설치에서 저장마다 전부 다시 유도한다(2,100개에 약 80초 멈춤 — 재현). 옛 파일을 못 읽으면(ENOENT 말고) 던진다 — 덮으면 암호문을 잃는다.
  전체 교체(`importServers` replace)는 남기지 않는다 · 옛 파일에 같은 항목의 사본이 둘일 수 있는 등록부(엣지 배포 사본)는 slots 가 **로더와 같은 함수로 먼저 합쳐서** 낸다 — 칸마다 따로 고르면 로더와 다른 값이 남는다(재현).
  그 확인이 저장 뒤가 아니라 **장비를 바꾸기 전에** 나야 한다: `registryCore.writeRefusal`(이 함수를 쓰는 등록부만 — `makeLoadError({ mustOpen: true })`)과 `fileWriteProblem` 이 지금 읽히는지도 본다(로더는 수정 시각만 보고 캐시를 써서 권한만 바뀐 것을 모른다 — 재현).
  새 등록부가 `keepLostSeals` 를 쓰면 `mustOpen` 도 준다(시험이 둘을 대조). **나머지 등록부에는 주지 않는다** — 전부에 걸었더니 저장이 거절될 줄 모르는 길이 깨졌다(재현 — Director 비밀번호를 바꾼 뒤 저장 거절 · 예약 백업이 표시 없이 멈춤).
- 비밀을 담는 새 칸은 이름이 `SECRET_FIELDS` 에 있어야 봉인된다(정확히 같은 이름) — `winPassword` 가 빠져 있어 ‘암호화’ 포탈에서도 평문이었다. 회귀 `test/keepSealed.test.js`.

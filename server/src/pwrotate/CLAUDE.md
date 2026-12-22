# 서버 관리자 비밀번호 일괄 변경(`pwrotate/`, v3.92) 불변조건 — 되돌리지 말 것

침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾸고, 바꾼 값을 원장에 남겨 다음 회차에 쓴다.
설계 · 시안은 `docs/design/admin-password-rotation/README.md`(§4-1 설계 점검 · §4-2 저장 암호화 점검). 회귀 `test/pwrotate3920.test.js`.

## 비밀 값

- **항상 암호화 · 암호화 정책인 포탈에서만 동작**: 원장(cur · prev · plan) · 후보(op_cands) · AD 읽기 계정 비밀번호는 `vault.sealAlways` 로만 쓴다(봉인 수준은 고정).
  전역 저장 정책이 '암호화' 가 아니면 **저장하지 않고 거절**한다(`keyReady` code `passwords-need-encryption` → 409 · `sealAlways` 도 스스로 던진다) — 평문 설치에서 이 기능만
  따로 봉인하려고 키 파일을 만들면 S-07 흔적 판정이 포탈 전체의 비밀 저장을 잠근다(A1). `keyReady` 는 조회 경로에서도 불리므로 평문 · 잠긴 정책에서는 **아무것도 만들지 않는다**(암호화 정책의 새 설치에서는 secretVault 가 키를 만든다).
  판정은 **`ledger.vaultOk` 하나** — 회차 만들기 · 새 값 만들기(`planValues` 안) · 단계 시작 · **변경 묶음마다**(도는 중에 저장 방식 · 키가 바뀌면 보내기 전에 멈춘다) · 상태 조회.
  이전 값 봉인 실패는 본 반영을 막지 않는다(`sealOldSoft` — 서버는 이미 바뀌었다). 키를 되돌릴 수 없는 설치의 탈출은 pwrotate.db 를 보관하고 새로 시작(문구가 안내 — 화면 기능은 없다).
  원장을 만들 때의 키와 지금 키가 같은지는 `ledger.keyCheck`(meta.keyCheck)가 본다 — 다르면 새 값을 기록하지 않는다(A2 · `secResidual1127G2Evidence` DIRECT_SEAL 의 db 항목).
  봉인에 실패하면 던진다(평문으로 내려가지 않는다). 읽기는 `openStrict` — 못 읽은 값을 빈 문자열로 바꾸지 않는다.
  `pwrotate.db` 는 `SECRET_FILES` 에 넣지 않는다(JSON 봉인 대상이 아니다 — 칸 단위로 이미 봉인).
- **값을 싣는 응답은 셋뿐**(아래 v3.94 요약): `/ledger/reveal`(한 대 · 한 칸 · 본인 OTP · no-store · 감사 · 이력) 과 `/ledger/offsite`(사람이 넣은 문구로 봉인한 사본).
  목록 · 상태 · CSV · 감사 로그 · 오류 문구 · 콘솔에는 값도 지문도 없다. '전체 보기' · 평문 내보내기를 만들지 말 것.
- 지문(`ledger.fingerprint`)은 설치본마다 다른 키의 HMAC(base64url 22자)이다 — 같은 값인지 대조하는 데만 쓴다. `sanitize.js` 의 지문 정규식을
  16진 전용으로 되돌리면 시도 기록 · 이전 값이 전부 버려진다(테스트가 고정).
- 서버로 가는 값은 **표준 입력**(SSH: `chpasswd` · `sudo -S` · `su`)이나 **0600 일회용 파일**(게스트: 스크립트가 읽자마자 지운다)로만. 명령줄 · 환경 변수 금지.
- 회차를 닫거나 취소하면 후보를 지운다. 회차 비밀 문구 · 씨앗 · 단일 비밀번호는 저장하지 않는다(풀 수 없는 지문만 — 같은 회차에서 같은 값인지 대조).

## 순서 · 상태

- **원장 선기록**: 새 값은 `planValues` 로 원장에 먼저 쓰고(plan) → 보내기 직전 `markSent` → 새 값으로 로그인이 확인된 뒤에만 `commitVerified`(cur 로 승격 · 이전 값은 prev).
  결과를 모르면(sent · check) plan 을 지우지 않는다 — 그 값이 서버에 살아 있을 수 있다. 사람이 '미변경' 으로 정리할 때만 버린다(`resolveUnchanged`).
- 프로세스가 죽었다 뜨면 `runner.recover` 가 running → paused, 돌던 대상은 보냈으면 sent · 아니면 pending 으로 돌린다. 자동으로 이어 돌리지 않는다.
- **사전 점검은 아무것도 바꾸지 않는다**(`linux.probeScript` · `windows.winProbeScript` 에 바꾸는 명령 금지 — 테스트가 스크립트를 실제로 돌린다).
- **시험 단계는 시험 대수까지**: 서버를 직접 골라도(`keys`) `pickWave` 가 시험 대수에서 자르고 러너가 넘는 요청을 400 으로 거부한다. 키 목록은 시험 단계에서만 듣는다(반증 D1).
- **변경 명령의 종료 코드를 못 받으면 '결과 모름'**(`{ok:false, unknown:true}` — Linux · Windows 같다). '바뀌지 않음' 으로 단정하지 않고 새 값 인증으로 확정한다(D2).
- 다시 돌리는 부분 변경 서버는 이 회차가 이미 검증한 계정(`input.done` — 원장 이력 기준)을 건너뛴다(D5). `recover` 는 '보냄' 이력이 있으면 대기로 되돌리지 않는다(D6).
- 대상 상태 12종 · 사유는 `classify.js` 하나. 못 읽음 · 결과 모름을 '미변경' 이나 '변경됨' 에 넣지 않는다(따로 센다 · `ATTENTION`).

## 계정 잠금 방지

- 시도 예산: 계정당 · 서버당 · 시간 창(`settings.js` — 상한은 `LIMITS`). 판정은 `ops.pickTries` 하나. 한 번 거부된 (계정, 지문)은 그 서버에 다시 넣지 않는다.
  su 로 넣는 root 값은 계정 `su:root` 로 따로 센다(최악의 root 실패 = 계정당 상한 × 2 — 화면 · 문서에 적어 둔 한계).
- **자동 재시도 없음**. 실패한 서버는 사람이 '다시 대기로' 돌려야 한다. 엣지가 가져간 변경 묶음이 회신하지 않으면 `unknown` → sent(재전송 없음 — 검증이 확정).
- 차단기(`classify.breakerVerdict`): 연속 실패 · 같은 사유 · 실패율 · 닿지 못함 과반. 닿으면 회차를 멈추고 사람이 볼 때까지 새 묶음을 보내지 않는다.

## 권한

- 전 라우트 `adminOnly ∧ fleetOnly(전체 범위) ∧ requireSettingsOwner`. 상태 변경 · 값 열람 · 설정 · AD 연결 저장은 **본인 OTP**(1회용 · 잠금).
  OTP 없이 받는 쓰기는 멈춤 · 승인 요청 취소 · 사본 복원 시험뿐(테스트의 `NO_OTP_WRITES` — 늘리려면 이유를 적을 것).
- **2인 승인**(설정 · 기본 켬): 전체 단계는 요청자 ≠ 승인자, 승인은 대상 키 목록의 다이제스트에 묶이고(`approvalDigest`) 30분 뒤 무효. 설정을 끄는 것도 OTP + 감사.
- 데모 계정은 `/api/admin/pwrotate` 를 읽지 못한다(`demoGuest.js READ_DENY`). mock 모드는 `mock/demo/pwrotate.js` 의 가짜 통로 — 서버에 접속하지 않는다.

## 엣지 위임

- 실행 위치는 `vmclone/dispatch.execTargets`(local | edge:<agent>). 엣지 큐(`edgeOps.js`)는 메모리 전용 · **비밀은 인출 응답 한 번에만** 싣고 곧바로 지운다 ·
  엣지마다 한 번에 한 묶음 · 인출 대기 시한 ≥ 비밀 보류 시한. 회신은 인증된 agent 에 묶이고(`routes/central.js`), 결과는 `sanitize.js` 로 정제한다
  (요청한 key 만 · 아는 상태만 · 모르는 필드 폐기 · 모르는 상태는 점검이면 '닿지 못함', 변경이면 '결과 모름').
- 엣지 회신의 `ok:false` 는 성공 회신이 아니다(D3): 승인 전 `notStarted` 만 대기로 되돌리고, 승인 뒤(`afterGo`) · 그 밖은 '결과 모름' + **고정 문구**
  (엣지가 보낸 사유 문구는 회차 메모에 싣지 않는다).
- 엣지 워커(`agent/pwrotateWorker.js`)는 받은 비밀을 메모리에만 두고 파일 · 로그에 쓰지 않는다. 시한이 지난 묶음은 시작하지 않는다. 오류 원문을 회신에 싣지 않는다.

## 그 밖

- AD 연결(`ad.js`)은 `ldaps://` 만. 주소 · 계정이 바뀌면 저장 비밀번호를 승계하지 않는다. 목록을 끝까지 못 읽은 법인은 '미가입' 으로 단정하지 않는다(모름).
- 포탈 수집 계정 갱신(`credsync.js`)은 **검증이 끝난 뒤** · **계정 이름이 같은 저장 항목만**. 서버 등록부(bmstor)는 **그 서버만의 저장 비밀번호일 때만**(`bmSharedReason` — 공통 계정 credRef ·
  SSH 키 keyRef · 계층 지정 inherit · 주소만 addrOnly 는 건너뛰고 사유를 대상 메모에 남긴다. A6 — 건드리면 다른 서버의 값이 바뀌거나 승인 · 표지가 지워진다).
- 서버 등록부의 Windows 서버(`os:'windows'`)는 `bm-windows` · 법인은 그 서버의 `vcenterId`(A7). SSH 는 `singlePasswordAttempt: true`(A8 — k-i 로 같은 값을 한 번 더 보내면 시도 예산이 틀어진다).
- 파일 유무는 `fileMissing` · 곧바로 읽어 ENOENT 만 없음(A3). 라우트 오류 래퍼는 `pwSafe`(미들웨어가 아니다 — `scripts/api-doc.mjs` GUARD_NOTE · A4).
- 대상 목록(`targets.loadTargets`)은 등록부를 못 읽으면 503 — 빈 목록으로 답하지 않는다. 2만 대 기준: 대상 수만큼 SQL 을 돌리지 말 것(집합으로).

## v3.93 · v3.94 — 요약(근거는 `docs/design/admin-password-rotation/README.md` '규칙 기록 v3.93 · v3.94')

회귀 `pwrotate{Winrm,Hunt}3930` · `pwrotateLeft3940{a~e}`.
- **WinRM 통로(`chWinrm.js`)**: 물리 Windows · HTTPS + NTLMv2 · 포트는 설정 `winrmPort` · 값은 표준 입력(Send)으로만 · 인증서 미승인은 `hostkey` · 로그인 계정이 아닌 계정의 확인은 열린 로그인 안에서(`validateNeedsLogin` — 그 계정으로 직접 로그인하지 않는다).
- **단계는 법인마다 유도**(`ops.stageTally` · `corpStage`) · 시험은 회차에 한 번 · 남은 서버 전부는 전체 단계(2인 승인) · 시험 대수 상한(`pilotCap`). `ops.wave` 로 다음 단계를 계산하지 말 것(화면은 `opView.stages`).
- **검증은 보낸 계정만 · 보낸 값으로만**(`verifyInput`) · 보낸 계정이 없는 '변경 보냄' 은 원장으로 판정 · 잠긴 Linux 계정은 바꾸지 않고(`rootChangeSh`) 예정 값을 버리며 메모를 남긴다.
- **시한은 호출을 실제로 끊는다**(`exec.sessionView` — 게스트 · ESXi): 보내기 전에 끊기면 미변경(`unreachable/timeout`), 보낸 뒤면 결과 모름(`sent`). 시한 뒤에는 검증 · 되돌리기 · 다음 계정을 시작하지 않는다.
- **nologin 셸 계정**은 su 로 확인할 수 없다 — root 권한에서 shadow 해시 대조(`linux.hashCheckSh` · 값은 표준 입력)로 확인하고 사유(`nologin-hash` · `nologin-changed`)를 남긴다. root 의 `su` 는 검증이 아니다(비밀번호를 묻지 않는다).
- **약화하는 설정 변경은 다른 설정 소유자의 승인**(`settings.weakenings` · `proposeSettings` — 2인 승인 끔 · 단계 줄임 · 비율 올림(**승인 없이 닿는 최대 비율** = 끝에서 둘째 값도) · 시도 상한 올림 · 차단기 완화 · 허용 창 끔 · 넓힘 · 옮김(시간대 포함) · 되돌리기 끔 · 재검증 끔 · Windows 재설정 · 새 값 기준 낮춤). 대기는 메모리 전용 · 시한 · 요청자 ≠ 승인자 · 다른 사람의 대기 요청은 덮어쓰지 않음(409) · 승인 상자는 바뀌는 칸 전부(`settingsDiff`) · 승인자가 없으면 즉시 적용 + 감사. 약화 칸을 더하면 `WEAKEN_TEXT` 와 시험에 함께.
- **값을 싣는 응답은 셋**: `/ledger/reveal`(`dropped` = 버린 예정 값 포함) · `/ledger/offsite` · `/ledger/rederive`(씨앗을 본문으로 다시 받아 한 대 재계산 — 씨앗은 저장 · 감사 · 로그에 없다 · 지문 열쇠를 못 열면 대조 없이 계산하고 `seedChecked:false`).
- **이력 정리(`prune.js`)**: 진행 중 회차의 이력 · 시도 기록과 계정별 가장 최근 값 행은 지우지 않는다 · `ledger` 표는 지우지 않는다 · 6시간 스로틀(기동 첫 틱 금지).
- **같은 작전의 다음 회차**는 바꿀 계정이 전부 검증된 서버만 건너뛴다(`campaignDone`) · 같은 통로 · 실행 위치 · 주소 · 포트의 중복 등록은 뒤의 것을 제외(`duplicate-address`) · 차단기는 집계로 읽는다(`breakerInput` — `classify.breakerVerdict` 와 대조 시험).
- **디렉터리 계정 꼴(`DOMAIN\user` · `user@domain`)은 거절**(회차 만들기 · 설정 — 말없이 거르지 않는다).
- **저장 계정 갱신**: 서버만의 값은 검증 뒤(중앙 `credsync` · 엣지는 자기 등록부를 그 묶음이 받은 값으로 — SSH 면 **포트까지** 대조) · **회차가 접속한 곳 = 항목의 지금 접속처일 때만**(`endpointMoved`) · 등록부에 없으면 **이동 보관 항목**(`moveHold.heldEntries`)에 · 공통 계정 · iDRAC 스캔 대역은 **단일 비밀번호 회차에서 그 계정을 쓰는 서버가 전부(보관 포함) 같은 새 값으로 검증됐을 때만**(`syncSharedForOp`).
- **재검증에서 거부된 계정**은 `ledger_stale` 표지(`markStale`) — '끝난 서버 · 끝난 계정' 을 묻는 질의는 전부 `NOT_STALE` 을 붙인다(지우는 길은 새 값 검증 하나 — 거부된 서버는 '확인 필요' 가 되어 다시 재검증되지 않는다).
- 줄 선 묶음은 인출 직전에 다시 판정(`guard`).
- 엣지: 인출은 재시도 없음 · 앞 묶음 실행 중에는 인출 대기 시한이 멈춘다(상한 `HOLD_MAX_MS`) · AD 조회는 시한 + gzip 회신 · 정제 형식 검사는 글자일 때만 · 사유 문구는 고정.
- 인증이 꺼진 포탈은 409 `auth-required` · 설정 파일 읽기 오류 중 저장은 503 `settings-unreadable` · 추가 대상 · AD 주소는 `ssrfBlockReason` · iDRAC 연속 401 뒤의 401 은 `lockout`.
- **v3.95**(`pwrotateLeft3950` · README): 공통 값 갱신 3곳(게스트 공용 · 조사 작업 `setGuestScanPassword` · iDRAC 공통 `saveIdracCommonAccount`) · 대상 행 `alt`(표시만) · 도는 회차는 `inflight.js` 에 적고 끝에서 지운다.
- **v3.116**(`pwrotateHunt3116a~e` · README): 진입 함수는 첫 await 전 `claim` · 계정 목록은 `mergeAccounts` 로만 · VM 전용 항목은 모아 쓰기(`opId`) · iDRAC 은 https 만 · 503 코드는 `-unreadable`.
- **v3.118**(`pwrotateTwinMemo3118` · README): **짝(같은 서버의 다른 통로) 값을 읽거나 서버에 넣지 않는다** — 서버 단위 잠금 + 메모(`op_targets.hint` · 거부된 그 계정을 짝이 검증했을 때만 · 인증 0회)뿐 · 검증 경유를 시도 상한으로 막지 않는다 · 경유가 막힌 계정은 통로에 보내지 않는다.
- **접속처(`endpoint.js` · README '랙 72 · 73회차')**: 주소 + 장비(iDRAC · ESXi 는 서비스 태그 · VM 은 고유 번호). 현재 값에는 그 값을 **확인한 접속처**(`cur_ep`)를 적는다 — 보낼 값은 `currentValueAt` 으로만(다르거나 모르면 보내지 않는다) · '끝난 계정'(`verifiedAt`) · 거부된 조합 · 같은 값 거절 · 짝 메모 · 공통 값 판정도 그 접속처의 것만(거부 **수**는 가리지 않는다).
- **저장하지 못한 서버 수**는 대상 행의 `unsaved` 칸(`unsaved.js`)에서만 센다 — 메모 글자로 세지 않는다.
- **알고 남긴 것** · 실장비 미확인: 설계 README — 다음 점검의 첫 후보.

# 서버 정보(`server/src/serverinfo/`) · 서버 접속 코어 `sshaccess/readServer.js` 불변조건 — 되돌리지 말 것

설계 `docs/design/server-access/README.md` §4.5 · §8.3. 계정 · 비밀 판정은 `server/src/sshaccess/CLAUDE.md`(1단계) 그대로다.

## v3.25 서버 접속 2단계 — 코어 `readServer` · 기능 ‘서버 정보’(설계 §4.2 · §4.5 · D3 · D5)

회귀: `server/test/serverInfo325.test.js`(읽기 묶음 산수 · 해석 · 가짜 sshd 코어(k-i 겸용 서버 · 멈추는 명령) · 실제 라우터 · 보관 파일) · 웹 `serverInfoText.test.js`.

- **서버에 붙어 명령을 돌리는 새 기능은 `readServer` 하나를 부른다**(자격 해석 → 탐침 → 로그인 한 번 → 명령 하나 → 결과 기록). 기능은 **고정 명령 묶음**(OS 마다 하나)만 넘긴다 —
  주소 · 계정 · 명령 글자를 요청에서 받지 않는다. 엣지 서버 · 수집을 끈 서버는 붙지 않는다 · 자격이 없으면 붙지 않는다(빈 비밀번호 시도 금지) · 거부면 다시 시도하지 않는다.
- **비밀번호는 한 번만 보낸다**(`sshExec` `singlePasswordAttempt` — ssh2 기본 처리기는 password 거부 뒤 같은 비밀번호로 keyboard-interactive 를 또 보내 시도가 2회였다 · 반증 F1).
  계정 정지를 쓰는 경로(코어 · 한 대 확인 · 연결 시험 · 베어메탈 사용률 · 스토리지 수집)가 켠다 — 다른 장비 수집기는 예전 그대로(k-i 만 받는 장비 호환).
- 탐침: 공통 계정 비밀번호는 `accountGate` · **서버 단독 비밀번호는 일괄 문**(`makeCredGate` — 같은 계정명 · 비밀번호 해시로 일괄 안에서 탐침 하나 · F2). 일괄은 하나씩(진행 중 429 · F3) ·
  시작만 하고 202(진행은 화면 조회 · F4).
  v3.30: 일괄 틀(하나씩 · 202 · 일괄 문 · 등록부 id 만)은 **`sshaccess/batch.js` 하나**로 뽑았다 — 서버 정보 · 서버 명령 실행(`server/src/servercmd/CLAUDE.md`)이 같이 쓴다(새 기능도 이것을).
  점검 3회차 R3S-2(재현 — 일괄 4대는 1번인데 이어진 bm-storage 주기 한 번이 7대에 7번): 일괄 문은 **`sshaccess/credGate.js` 하나**(무의존 leaf — readServer 가 다시 내보낸다 · 연결 실패 상한 `PROBE_MISS_MAX` 와 문구도 여기 하나).
  bm-storage 는 **`bmstor/collect.js collectMany` 안**(중앙 주기 · 엣지 위임 잡 · 중앙 PUSH 세 경로 — 엣지 잡은 전부 서버 단독 비밀번호다 · 반증 F8) · bm-usage 는 주기마다(`usesOwnPassword` — 공통 계정 · 키 · 자격 해석이 막은 서버는 문 밖).
  거부 표지는 접속 단계의 `authFailed`(두 폴러 · 엣지 회신 — 표지가 없는 결과만 글 `isSshAuthError`) · 보내지 않음은 `same-cred-rejected` · 연결 실패 3연속이면 `same-cred-unreached`(사유 `gate-held` · 서버별 정지 없음) · 호스트키 불신은 연결 실패로 세지 않는다(`skip`).
  반증 1인 확정분: **탐침 순서는 닿음 → 기록 없음 → 비밀번호를 보내지 않음 → 연결 실패(이 둘은 본 지 오래된 것부터) → 거부 · 보낸 뒤 모름**(맨 앞이던 때 답하지 않는 서버 · 그 서버만 비밀번호가 다른 로컬 계정이 매 주기 · 수동 탐침이 되어 정상 서버를 막았다 — F1 · F2) ·
  탐침은 **로그인 순간** 대기자를 푼다(`hooks.loggedIn` — F5) · 폴러는 `recheck`(성공 뒤 확실한 거부면 남은 서버 멈춤 — F3) · SSH 소요 통계(`osMs`)는 접속 시작부터(F7 — 문 대기 제외).
  ⚠ 서버 한 대 소요 `ms`(피크 창 예산 실측)는 대기를 **넣는다** — 대기자도 풀 자리를 쥔다(재반증 정정 — 한때 뺐다). 재반증: bm-usage 오류 문구 자르기는 호스트키 표지를 남긴다(`sshExec.clipSshError` — R1) ·
  엣지 워커는 한 번 받은 잡 여럿이 문 하나(`makeBmstorCredGate` — R4). 수동 일괄(서버 정보 · 명령)은 연결 실패 상한 · 재확인 없음(예전 그대로).
  한계(사용자 결정 — F4): AD 계정인지 로컬 계정인지 저장값으로 가릴 수 없어 주기를 넘어 막지 않는다 — N대가 모두 서버별 정지되기까지 **폴러마다 주기당 1번**(같은 AD 계정은 공통 계정으로).
  같은 이유로 `recheck` 는 로컬 계정에서 한 대만 비밀번호가 어긋난 주기에 그 뒤 서버를 한 번 보류한다(R2 — 다음 주기는 그 서버가 정지 · 맨 뒤) · 순서 기억은 메모리라 재시작 뒤 첫 주기에 한 번 보류될 수 있다(R3) ·
  블랙홀 법인은 첫 주기에 연결 시한 × 3(F6). 회귀 `serverAccessR3S2.test.js`.
- 시한: **로그인 + 명령 < 장비 시한**(두 OS — 시험) · 바깥 프로그램은 전부 `timeout N`(시험이 맨몸 호출을 잡는다 · F5) · Windows 는 조회마다 `-OperationTimeoutSec`.
  명령 시한 · 출력 상한이면 던지지 않고 받은 만큼(`exec(..., { partial: true })` — `exec-timeout` · 탐침은 성공 · F6).
- 해석(`serverinfo/profiles.js`): 상수 · sudo 없음 · 표지는 순서대로만 · 못 읽은 칸은 null + 이유(0 이 아니다) · **빈 디스크 목록 · 머리줄 없는 df · 실패한 CIM 조회는 못 읽음**(‘0개 · 읽음’ 이 아니다 — F7) ·
  열거값은 Map(‘__proto__’ — F9) · 끝 표지가 없으면 잘림(온 칸만).
- 보관(`server-info.json`)은 해석한 칸만(원문 없음) · 실패해도 마지막 성공 값은 `lastOk`(화면은 ‘지난 값’ · 일부만 읽은 값은 ‘일부만’ 으로 밝힌다 — F10) ·
  읽기 단계를 가른다(손상 = 보존 후 빈 값 · 읽기 오류 = 원본 그대로 · 쓰지 않음 · 30초 뒤 다시 읽고 그동안의 결과를 얹는다 — F11).
- 허용 기능 id 는 `server-info`(KEY_FEATURES · FEATURE_CATALOG · FEATURE_LABEL 셋을 같이 — 시험이 대조). 기능 목록이 있는 키 · 계정은 이 기능을 켜야 쓴다.
- 라우트는 관리자 + 전체 범위(베어메탈 스토리지와 같은 등록부) · **데모 계정은 관리자 게이트를 통과한다**(요청 문맥 role admin) — 막는 것은 `auth/demoGuest.js` READ_DENY 의 '/api/tools/server-info' · '/api/tools/server-cmd' 줄이다(보안 잔여 11-27 L7 · 지우면 데모가 사람이 등록한 서버 주소를 받는다 — `secResidual1127DemoLogs.test.js` ③-i) · 감사에 비밀 · 출력 없음 · 한 번에 50대 · 동시 4대.

## 점검 1회차(2026-11-20) — 되돌리지 말 것(회귀 `serverInfo325.test.js` ⑧ · `serverAccessHunt1.test.js` · 웹 `serverInfoText.test.js`)
- 디스크: 같은 WWN(없으면 시리얼)은 한 디스크로 묶고 경로 수(`paths`)를 단다(멀티패스가 디스크 수를 부풀렸다) · zram · ram 은 디스크가 아니다 · 빈 WWN · 시리얼은 묶지 않는다.
- Windows JSON 의 `{ value:[…], Count:N }`(PS 5.1 확장 형식 배열)은 푼다(그 꼴 — 다른 칸이 없을 때만 · 실제 서버 미확인 방어).
- 코어: 계획의 `stderrMax`(기본 2,000) · 로그인 뒤 실패는 `loggedIn`(계정 탐침이 성공으로 본다) · 효력 계정 없음은 `not-configured`(credCode `no-account`) · WinRM 거부 안내는 권한 가능성을 밝힌다.
- `sshExec.exec` 는 흐름마다 StringDecoder(덩어리 경계의 한글이 깨졌다) · partial 상한에 걸린 마지막 덩어리도 상한까지 싣는다.
- 화면: 늦게 온 이전 응답 버림 · 한 번 본 뒤 실패는 화면을 지우지 않고 알림 · 진행 중 폴링은 실패 뒤에도 이어짐(서버 명령 실행 화면과 같은 틀).

## 점검 2회차(2026-11-20) — 되돌리지 말 것(회귀 `serverInfo325.test.js` ⑤ ⑧ · `serverAccessHunt2.test.js`)
- 디스크 묶기: NVMe 는 시리얼로 묶지 않는다(이름공간끼리 컨트롤러 시리얼이 같다) · 시리얼 열쇠에는 크기도.
- 코어: **서버 단독 비밀번호는 스토리지 수집 인증 정지(bmstor-auth-stops — 접속 방식마다 자리 둘: id · `id#winrm`) 하나를 본다**(정지면 보내지 않음 `server-auth-stopped` · 거부 · 성공도 거기에 적는다 — 사람 실행마다 틀린 비밀번호가 나가던 것 · 재현) ·
  비밀번호를 보낸 뒤 판정을 받지 못한 실패는 `passwordSent`(탐침 문 · 일괄 문이 남은 서버에 보내지 않는다) · 걸린 시간은 접속을 시작한 때부터(탐침 대기 제외).
- 3회차: 서버 단독 비밀번호 정지는 로그인만 돼도(df 실패 · Windows) 스토리지 ‘지금 수집’ 이 푼다(`noteAuth` logged — 코어와 같은 기준) · 정지 문구는 `authStopText`(못 읽음 정지를 ‘거부’ 로 지어내지 않는다) ·
  탐침 문이 보내지 않은 bm-usage 결과는 결측 사유를 사실대로(`missReason` — 계정 정지 auth-stopped · 망 끊김 건너뜀 unreachable · 판정 모름 보류 timeout · 키 설정 cred-config 아님).
- 4회차: 탐침 문이 보내지 않은 결과의 결측 사유는 전용 `gate-held`(HEALTH_REASON_CODES · FOCUS_MISS · 중앙 bmPerfOpsPull MISS · 웹 문구 표 넷을 같이 — 키만 받는 서버의 `no-password-login` 도) — ‘iDRAC 미도달’ · ‘SSH 시한 초과’ 로 단정하지 않는다 ·
  스토리지 중앙 수집은 장비 시한 안에서(`collect.collectDeadlineMs` + signal — 탐침 대기는 시한 밖).

/**
 * ossec/acctGate.js — **게스트 계정 판정 코어**(공용 — OS 보안 점검 실행기 · OS 판별 `inventory/osScanner.js` · 게스트 조사 `security/guestScanScheduler.js` ·
 *   13회차부터 심층 검색 게스트 탐침 `search/deepSearch.js` · GPU 게스트 수집 `gpu/poller.js` ·
 *   14회차부터 GPU 게스트 테스트 `routes/admin/gpuGuest.js` · 게스트 계정 추가 `guest/accountService.js` — 두 수동 길의 공용 손잡이는 `guest/acctManual.js`).
 * I/O(게스트 호출 · 디스크 정지 기록 · 확인 호출 · 다시 로그인)는 하지 않는다 — 넘겨받은 함수로만 한다(이 파일은 I/O 모듈을 import 하지 않는다 — 시험이 가짜로 바꾼다).
 *
 * ── 12회차 재설계(사용자 결정 2026-12-13 '포탈 전체 하나의 장부') ───────────────────────────────────────────────────────────────────────────
 * 3회차부터 회차마다 덧댄 줄(실행마다 따로 센 장부 · 11회차의 실행끼리 30분 창 vcLanes · 게스트 조사의 30분 장부 수명)이 새 결함을 만들었다(R12-M1 · M2 · M3 · K1).
 * 이제 계정 키(acctKeyOf — 표기와 무관한 이름 + 암호)마다 **프로세스에 장부 하나**(아래 LEDGER)를 두고 세 도구 · 모든 실행이 함께 쓴다. 실행은 장부에 붙는 손잡이다.
 *
 *   장부(계정 키 하나 · 포탈 전체)                       실행(createAcctRun 한 번 — 회차 · 스캔 · 작업 한 번)
 *   ─ 근거 없음 D: 서로 다른 VM 의 거부(vCenter 마다)      ─ 실행 문: 그 실행의 동시 수(그 실행에서 거부가 나면 1 — R12-M3)
 *   ─ 근거: 통했던 VM(확인 후보) · vCenter 마지막 통함     ─ 세션 공급자: 살아 있는 세션 · 다시 로그인(확인 호출 — R12-M2)
 *   ─ 끊김(cut) · vCenter 멈춤 · 줄 · 장부 문 · 미룬 결정  ─ 기록 쓰기(그 도구의 가드 · 기록 id) · 계획(D5) · 알림
 *                                                          ─ 본 결정: 붙어 있을 때 난 끊김 · 멈춤은 그 실행이 끝날 때까지 막는다(예전 한 회차 규칙)
 *
 * 마당(episode): 그 계정 키에 붙은 실행이 하나라도 있는 동안. **마지막 실행이 닫히면(close)** 마당이 끝난다 — 상태로 정리하지 시각으로 정리하지 않는다(R12-K1:
 *   11회차의 '만든 지 30분' 장부 수명 경계에서 30분 1초 떨어진 작업마다 3번씩 다시 셌다).
 *   · 마당이 끝나면 지우는 것: vCenter 마다의 마당 안 거부 셈 · 장부 안 vCenter 멈춤 · 줄 · 장부 문(첫 깨끗한 통함 전 1 로 돌아감). 그 결정은 디스크 기록 · 메모리 식힘이 잇는다.
 *   · 마당을 넘어 잇는 것: 근거 없음 D(통함으로만 지운다 — 시각으로 지우지 않는다) · 끊김(통함으로만) · 근거(통했던 VM · vCenter 마지막 통함 시각).
 *   · 메모리 상한: 장부 LEDGERS_MAX(넘으면 붙은 실행이 없는 장부를 가장 오래 쓰지 않은 것부터 덜어낸다) · 장부 안 vCenter VC_MAX · vCenter 마다 서로 다른 VM DISTINCT_MAX
 *     (그 뒤로는 수만 센다 — 문턱이 3 · 4 라 판정은 같다) · 통했던 VM vCenter 마다 GOOD_PER_VC. 아무것도 들지 않은 장부(근거 · 근거 없음 · 끊김 없음)는 마당이 끝날 때 지운다.
 *
 * 셈 — vCenter 멈춤은 **서로 다른 VM**(사용자 결정 · R12-M1): 같은 VM 의 되풀이 거부는 그 vCenter 의 셈에 한 번만 든다(수동 '이 대상만 다시' 세 번이 vCenter 를 멈추던 길).
 *   계정 단위(어디서도 안 통함 · 확인)는 **거부 로그온 하나하나**를 센다 — 같은 VM 을 겹친 수동 실행이 다시 두드려도 실제 실패 로그온이라 상한 4 에 든다
 *   (서로 다른 VM 으로 세면 수동 실행 셋이 같은 VM 들을 다시 두드려 4 를 넘었다 — 무작위 시험이 찾음). VM id 를 주지 않은 거부는 저마다 다른 VM 으로 센다.
 *   D(근거 없음): 마지막 '깨끗한 통함'(대상을 시작한 뒤 그 키에 거부가 없던 통함) · 확인 통함 뒤의 거부(vCenter 마다 서로 다른 VM 기억 · 계정 합은 consec). 지우는 것은 깨끗한 통함 · 확인 통함 · 관리자 해제뿐.
 *   vCenter 마당 거부: 그 vCenter 가 BASIS_TTL(6시간) 안에 통하지 않았을 때의 서로 다른 VM 거부 — 마당 안에서만(겹친 실행은 함께 · 겹치지 않은 실행은 따로 — 11회차 ② 의 거짓 멈춤).
 *
 * 판정(거부 하나마다 · 4회차 R3-B 의 '확인 없이 연속 거부만으로 계정 전체를 끊지 않는다' 그대로):
 *   어디서도 통한 적 없음(anyOk 거짓 — 이 프로세스가 그 키의 통함을 본 적 없음): 장부 문이 처음부터 1 이라 포탈 전체에 대상 하나씩이다.
 *     · 그 vCenter 의 D(서로 다른 VM · 마당을 넘어 이어진 것 포함 — 작은 실행이 마당마다 둘씩 쌓는 길) ≥ 3 → 그 vCenter 만 멈춤(vc-only)
 *     · 거부 합 ≥ 4 이고 vCenter 둘 이상 → 계정 전체(nobasis — 확인할 '통했던 VM' 이 없다).
 *   통한 적 있음:
 *     · 그 vCenter 의 마당 거부 ≥ 3 → 그 vCenter 만 멈춤(안에 그 키의 다른 대상이 있으면 미룸 — 4회차 F1).
 *     · 거부 합 ≥ 3 → 통했던 VM 으로 확인(ValidateCredentialsInGuest — 붙은 실행들의 살아 있는 세션 · 없으면 다시 로그인 · 확인 한 번에 최대 CONFIRM_TRIES 곳).
 *   확인: 통함 → D · 끊김 지움 · 문 엶 / 계정 거부 → 계정 전체(confirmed) /
 *     판정 못 함 → 거부 합 ≥ 4 이고 vCenter 둘 이상이면 계정 전체(nobasis — 확인할 길이 없는 '어디서도 안 통함') · 거부가 모두 같은 VM 하나면 끊지 않음(계정 셈만 처음부터) ·
 *       아니면 이번만 끊음(unconfirmed — 통함 없는 vCenter 에만 기록).
 *   이어진 굳은 끊김(nobasis · confirmed)이 있는데 거부가 오면(수동이 식힘 뒤 다시 시도) 바로 다시 끊는다(거부 1).
 *
 * 문 · 줄(교착 없음 — 줄 → 실행 문 → 장부 문 한 방향 · 장부 문을 쥔 대상은 아무것도 기다리지 않는다):
 *   · 장부 문(포탈 전체): 마당에서 첫 깨끗한 통함 전 · 미룬 결정이 있는 동안 · 확인하는 동안 1 · 그 밖에는 막지 않는다.
 *   · 실행 문: 그 실행의 동시 수. 그 실행에서 그 키의 거부가 나면 1 — 어느 실행이든 깨끗한 통함 · 확인 통함이면 다시 넓힌다.
 *   · 줄(vCenter 마다 · 포탈 전체 · 마당 안): 그 vCenter 에 마당 거부가 있고 6시간 안에 통하지 않았거나(의심) 다시 시도(probation)로 들어갔으면 한 번에 하나.
 *     그 vCenter 에서 통하면 · 그 vCenter 가 멈추면 · 계정이 끊기면 연다. 거부 아닌 오류(Tools · 시한)는 열지 않는다(계정이 맞는지 모른다 — 타협 그대로).
 *     11회차 L4 의 '+ 2'(그 vCenter 연속 2 인 채로 다른 곳의 통함이 문을 넓혀 동시 수만큼 함께 들어감)는 줄이 막는다.
 *
 * 결정 미루기(4회차 F1 — 포탈 전체로): vCenter 멈춤 · 확인은 그 키로 시작해 아직 안 끝난 대상이 포탈에 없을 때만 내린다. 있으면 미루고 마지막 대상이 끝날 때(end) 다시 본다.
 *   미루는 동안 장부 문은 1 이고 안에 대상이 있어 새 대상은 들어오지 않는다. 대상은 모두 대상 시한으로 끝나므로 미루기는 반드시 끝난다.
 *
 * 한 계정 키가 받는 게스트 거부 로그온의 상한(어떤 겹침에서도 — 세 도구 · 실행 여럿 · 수동 · 주기 · 다시 시도 · 세션 다시 로그인. 정리 호출의 거부는 따로 — 끝난 대상마다 최대 1):
 *   · 어디서도 통하지 않는 계정: vCenter 하나 3 · 둘 이상 **4**(장부 문이 1 이라 포탈 전체에서 차례로 · D 가 마당을 넘어 이어진다).
 *     여기에 soft 기록의 '한 번 다시'(사용자 결정)가 끼면 다시 시도 첫 거부에서 다시 멈춰 +1(어디서도 통함 없음 — 그 vCenter 의 D 가 이미 3) — 최악 5.
 *   · 통하던 계정이 지금은 어디서도 거부: 첫 거부 순간 실행들이 안에 둔 대상(≤ 실행별 동시 수의 합) + 문턱까지 3 + 확인 1~2 · 그 뒤 0(굳은 끊김이 이어짐).
 *   · 계정은 다른 곳에서 통하는데 한 vCenter 에서만 전부 거부(처음 멈춤): 그 vCenter 의 첫 거부 순간 그곳에 안에 있던 대상 수와 3 중 큰 쪽(줄이 한 번에 하나로) + 확인 1~2
 *     (예전 max(3, 동시 수 + 2) — '+ 2' 를 줄이 없앴다). 다시 시도는 그 vCenter 당 ≤ 3(줄).
 *   증명 · 시험: ossecDbg12R(무작위 겹침 수백 회의 최악값 포함).
 *
 * ── 13회차(반증 R13 — 구조는 그대로 · 가장자리를 닫음 · 시험 ossecDbg13R) ──────────────────────────────────────────────────────────────
 *   · 확인 후보는 **사실**: 통했고 그 뒤 거부하지 않은 VM(거부하면 그 VM 을 후보에서 뺀다 · 통함에 vmId 를 함께 넘긴다). 계정 확인은 **거부가 없던 vCenter 의 후보부터**
 *     (거부한 vCenter 의 후보가 거부해도 그것만으로는 계정 전체가 아니다 — 다른 vCenter 의 후보가 있으면 그것까지 본다 · R13-M1: 방금 통했던 같은 vCenter 의 바뀐 VM 으로
 *     확인해 정상 계정을 포탈 전체에서 끊던 길).
 *   · vCenter 셈은 **그 vCenter 의 마지막 통함 뒤** 서로 다른 VM(그 vCenter 에서 통하면 지움 · 마당 끝에 지움). 셋이면: 6시간 안에 통한 후보가 그 vCenter 에 있으면
 *     그 후보로 확인(통함 → 일부 VM 만 다름 · 거부 · 판정 못 함 → 그 vCenter 만 멈춤) · 없으면 바로 멈춤(예전 규칙).
 *   · 장부 문은 이어진 끊김(cut)이 있는 동안 1(R13-M3 — 마당이 이어지는 동안 끊김을 다시 여는 실행이 대상을 한꺼번에 들이던 길) — 통함이 끊김을 지우면 넓어진다.
 *   · 무른 끊김(판정 못 함)이 이어진 채 다시 판정 못 하면 **수동 회복**(굳은 끊김 · 표지 — 사용자 결정 2 · R13-M2).
 *   · cap: 마지막 깨끗한 통함 뒤 거부가 나면 장부 안 수를 늘리지 않는다(거부한 자리는 채우지 않음) · 닫힌 줄은 '그 vCenter 셈 + 그곳 안 < 3' 일 때만 들인다 —
 *     넓은 무작위(빠른 양보)가 찾은 원본의 넘침 둘(놀던 실행이 새로 들임 · 차례를 얻은 대상이 닫힌 줄에 더 들어감)을 닫아 '그 순간 안 + 3' · 'max(3, 그곳 안)' 이 참이 된다.
 *   · 장부에 붙는 도구는 다섯: 실행기 · OS 판별 · 게스트 조사 + 심층 검색 게스트 탐침 · GPU 게스트 수집(사용자 결정 1).
 * ── 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에') ── 장부에 붙는 도구는 **일곱**: + GPU 게스트 테스트 · 게스트 계정 추가(둘 다 수동 실행 — 식힘 안 0 · 그 뒤 누를 때마다 1).
 *   GPU 게스트 수집의 SSH 거부는 비밀번호가 실제로 서버에 닿아 거부됐을 때만 장부의 거부(R14-M1) · SSH 비밀번호는 로그인 한 번에 한 번(R14-M2 — 상한 표의 수가 SSH 길에서도 실패 로그온 수).
 * ── 16회차(사용자 결정 2 · 반증 R14-L1) ── 다른 통로(SSH)의 거부는 손잡이 channelRejected 하나로: 그 거부를 먼저 세고, 안에 있는 대상이 모두 거부해도 문턱 안일 때만(roomForCheck)
 *   같은 VM 의 게스트 작업 확인을 하나 보낸다 — 받아들이면 확인 통함(verifiedOk) · 거부면 거부 하나 더(서로 다른 셈 자리) · 판정 못 함은 그대로. 상한 표의 수는 그대로다(확인도 셈).
 *   계정 확인에서 후보가 거부한 vCenter 에만 있으면(비교할 다른 vCenter 가 없음) 같은 vCenter 의 다음 후보를 한 번 더(CONFIRM_TRIES 안 — 확인 ≤ 2 그대로).
 * ── 17회차(사용자 결정 1 · 4 · 반증 R16-M2 · R16-L6 · P-1 · 시험 ossecDbg17Ra) ──
 *   · 판정 대기(checkPending): 앞선 폴이 다른 통로의 거부를 셌지만 자리가 없어 확인을 보내지 못한 대상 — 이번에는 그 통로를 보내지 않고 같은 VM 의 확인 하나만(자리가 있을 때만).
 *   · 어디서도 통한 적 없는 계정은 그 vCenter 의 거부 로그온 수(같은 VM 되풀이 포함 · 근거 없음 D 와 같이 마당을 넘어 이어진다)가 VC_REPEAT_MAX 에 닿아도 그 vCenter 를 멈춘다
 *     (서로 다른 VM 3 규칙은 그대로 — 그 계정의 VM 이 그 vCenter 에 둘 이하이면 수동 누름이 누를 때마다 VM 수만큼 쌓였다).
 *   · 확인 후보의 낡음: forgetVm(저장 계정을 바꾼 쪽이 알린다 — pwrotate credsync) · 확인 고리가 후보를 고를 때 그 VM 의 **지금 저장 계정 키**가 장부 키와 다르면 건너뛰고 뺀다
 *     (도구가 넘기는 credsOf — 저장 계정 출처 'vm' · 'vc' · 'vc-win' 의 후보만 본다 · 손으로 넣은 계정 · 작업 계정의 후보는 그대로).
 *   · 읽기 전용 acctBlockOf — 장부 밖 도구(pwrotate)가 로그인 전에 그 계정 키의 끊김 · 식힘을 본다(장부에 넘기지는 않는다).
 *   · 기록 자리: 같은 자리(같은 이름 · 같은 출처)를 서로 다른 키가 쓰면 갈래 자리(|#2 …)를 키마다 가른다 — 번호는 쓴 차례(메모리) · id 에 비밀번호 파생 값 없음 · 읽기는 갈래 모두(같은 지문만 보인다).
 * ── 19회차(반증 R18-M1 · R18-M2 — 메인 판단 '사람이 시작하는 실행은 장부의 수동 실행 규칙' · 시험 ossecDbg19M1 · ossecDbg19M2) ──
 *   · 장부 밖 도구(pwrotate)의 로그인: acctOutsideTry → (보냈으면) acctOutsideTold. 굳은 끊김이라도 식힘이 지났으면 **실행(pass) 하나에 그 키로 한 번**(한 번에 하나만 날아감 —
 *     다른 대상은 그 결과를 기다림) · 거부면 장부가 세고 다시 끊김(식힘 다시) · 그 실행의 나머지는 막음 · 통하면 끊김을 푼다(근거 없음 D · 계정 셈은 VM 의 일이라 잇는다 —
 *     다음 도구 거부에서 바로 다시 끊긴다) · 변경을 보낸 뒤 그 새 값의 확인(afterSend)은 막지 않고 결과만 알린다. 그 밖의 로그인은 예전처럼 읽기만(acctBlockOf).
 *   · 저장 계정이 바뀐 VM · vCenter(GPU 게스트 설정 저장)는 옛 키의 확인 후보에서 뺀다 — VM 은 forgetVm · 공용 계정은 forgetShared(그 vCenter · 그 출처의 후보).
 *
 * ── 표기(2026-12-24 — 같은 계정을 `도메인\이름` · `이름@도메인` 처럼 다르게 적은 대상들 · 시험 acctSpelling · acctSpellingCore) ──────────────────
 * 계정 키는 표기와 무관하다(잠금은 계정 하나의 것). 그런데 틀리게 적은 표기의 거부는 그 표기만의 일이라, 맞는 표기의 통함이 셈을 지울 때마다 틀린 표기가 다시 두드렸고(33 ~ 44분마다)
 * 그 거부로 맞는 표기까지 쉬었다. 그래서 **위 상태 기계는 그대로 두고 표기마다 같은 장치를 하나 더 겹친다**:
 *   · 계정 장부(main) — 모든 표기의 사건. 위에 적은 규칙 · 상한 그대로.
 *   · 표기 장부(own[표기]) — 표기가 둘 이상 나타나면 생긴다. 그 표기의 사건만 · 같은 상태 기계 · 첫 표기의 것은 그때까지의 계정 장부를 베낀다(fork). 표기가 하나면 없다(예전과 같은 길).
 *   · **두 장부가 모두 허락해야 시도한다**(줄 · 자리 · 멈춤 · 끊김 · 식힘). 자리는 모두 같은 차례로 쥔다 — 표기 줄 → 표기 자리 → 계정 줄 → 실행 문 → 계정 자리(교착 없음).
 *   · 표기 장부의 확인은 그 표기로 통했던 VM 에 그 표기로 보낸다 · 계정 장부가 판정을 마친 뒤에만(ownReady — 한 거부로 확인을 두 번 보내지 않게).
 *   · 굳은 끊김은 거부한 표기만 수동 회복까지 막는다(cut.by). 거부하지 않은 표기는 30분 쉰 뒤 한 번 볼 수 있다. 어디서도 통한 적 없이 주기 실행의 거부 합이 AUTO_MAX 에 닿으면 모든 표기(cut.all).
 *   · 기록: 표기 장부의 것은 OWN_MARK(다른 표기가 통해도 남는다) · 거부하지 않은 표기의 자리에는 무른 OTHER_MARK · 계정 전체의 끊김(isConfirmedStop)은 어느 표기든 통하면 풀린다.
 *   · 계정이 끊겨 **함께 식힌** 표기 장부(cut.quiet)는 계정이 다시 깨끗하게 통하면 '한 번 다시' 를 돌려받는다(relax) — 두 표기가 다 맞는데 계정이 잠깐 잠긴 것일 수 있다. 제 판정으로 끊긴 표기는 돌려받지 않는다.
 *   · **언제나 끝난다** — 표기 장부의 미룬 결정은 대상이 끝날 때마다 · 내릴 것이 없을 때까지 내린다(settleOwn). 하나라도 남으면 닫힌 줄을 풀 사람이 없어 기다리는 대상과 그 도구의 실행이 영영 끝나지 않는다.
 *   · 계정 확인에서 **다른 표기의 후보**가 거부했으면 거부를 부른 표기의 후보까지 묻고 정한다(그 표기만 조용히 바뀐 것일 수 있다 — runChecks 의 blamed).
 *     끝내 답을 듣지 못했으면(판정 못 함 · 세션 없음) 계정이 바뀌었다고 하지 않는다 — 그때만 확인을 한 번 더 보내고(거부는 그래도 둘까지), 그래도 없으면 판정 못 함(30분 뒤 한 번 다시).
 *     통한 표기가 거부한 vCenter 만 멈춤 후보로 남는다(다른 표기의 거부로 맞는 vCenter 를 멈추지 않는다).
 *   · 확인의 거부 상한(CONFIRM_TRIES)은 **장부마다** 센다. 두 장부를 합쳐 세지 말 것 — 다른 판정 · vCenter 확인의 거부가 몫을 다 써 맞는 표기에게 묻지 못하고 수동 회복까지 끊는다(재현 셋). 대신 드물게 한 대상이 부른 확인의 거부가 셋이다.
 *   · 표기 장부는 거부가 없던 vCenter 가운데 **최근에 통한 곳부터** 묻는다(candidates) — 통함이 그 표기의 거부 셈을 모두 지워, 방금 바뀐 vCenter 도 '거부가 없던 곳' 으로 보인다.
 *   · 끊긴 표기 장부에는 미룬 결정(due)이 없다(trip · fork) — 남으면 굳은 끊김이 뒤에 무르게 바뀐다.
 * 하지 말 것: 한 장부 안에 표기별 칸을 덧대거나(1 · 3판) 장부의 단위를 (vCenter, 표기)로 바꾸는 것(2판) — 계정의 일과 표기의 일이 한 상태에 섞여 맞는 계정을 끊었다(docs/rules/ossec.md '같은 계정의 다른 표기').
 *
 * ── 병합(OS 보안 16 · 17 · 19 · 20회차 장치 × 표기 장부) — 표기 장부는 '같은 상태 기계' 이므로 장치도 같은 뜻으로 두 장부에 건다 ──
 *   · VC_REPEAT_MAX(근거 없음의 거부 로그온 수 — box.hits)는 장부마다(fork 가 베낀다). 계정 장부의 '표기가 여럿이면 30분 쉼'(tripRun)과 함께 건다.
 *   · 다른 통로의 확인(channelRejected · checkPending)은 두 장부가 모두 자리를 줄 때만(roomForCheck · stopSeen) · 확인 통함(verifiedOk)은 장부마다 · 기록은 그 표기의 장부가 통함으로 볼 때만 지운다.
 *   · 같은 vCenter 의 다음 후보 한 번 더(sameVcAgain)는 표기 고리의 '한 번 더'(open)가 걸리지 않을 때만 — 확인 ≤ 2 그대로.
 *   · 확인 후보의 낡음(credsOf · forgetVm · forgetShared)은 계정 키(g.acct)로 견주고 계정 장부 · 표기 장부 모두에서 뺀다.
 *   · 기록 자리 갈래(slotWriteId)는 계정 키마다 — 표지(OWN_MARK · OTHER_MARK)는 그 갈래에 그대로 · 지우기는 통한 표기를 넘긴다(by).
 *   · 장부 밖 도구(acctOutsideTry · acctOutsideTold · acctBlockOf)는 계정 장부와 **그 표기의 장부**를 본다 — 어느 쪽이든 굳은 끊김이면 실행마다 한 번(주기 재검증은 0) ·
 *     시도 하나는 굳은 끊김이 걸린 장부 모두에 걸고 · 거부는 두 장부에 세며 그 표기를 by 에 넣는다 · 통함은 두 장부의 끊김만 푼다.
 */
import crypto from 'node:crypto';

export const ACCT_THRESHOLD = 3;
/** 17회차(사용자 결정 4 · 반증 R16-L5): 어디서도 통한 적 없는 계정의 vCenter 멈춤 — 그 vCenter 의 거부 로그온 수(같은 VM 되풀이 포함)가 이 수에 닿으면(글이 수를 박지 않게 내보낸다). */
export const VC_REPEAT_MAX = 4;
/** 확인(ValidateCredentialsInGuest)을 보내는 '통했던 VM' 수 상한 — 판정하지 못하는 오류(도구 꺼짐 · 시한)면 다른 VM 으로 한 번 더. */
export const CONFIRM_TRIES = 2;
/** vcStop 의 디스크 정지 기록 사유 머리 — 계정 전체 식힘(diskTripAt)은 이 기록을 계정 끊김으로 세지 않는다(그 vCenter 만의 일). */
export const VC_ONLY_REASON = '이 vCenter 에서 통한 적 없이 게스트 계정 거부 연속';
/**
 * 6회차 R5-L3: '판정 못 함'(tripRun)의 디스크 기록 사유 머리 — 계정 단위 기록이다(계정 전체 식힘에 센다 · 세대 규칙으로만 지움 · 잠금 쪽으로 보수적).
 * 다만 화면 사유는 '계정을 고친 뒤' 가 아니라 사실(확인하지 못해 멈춤)로 — runner 가 이 머리로 실패 코드 'acct-unconfirmed' 를 고른다.
 */
export const UNCONFIRMED_REASON = `게스트 계정 거부 연속 ${ACCT_THRESHOLD}회(통했던 VM 으로 확인하지 못함)`;
const GOOD_PER_VC = 3;
const GOOD_SPELLS = 4;
/** 12회차: vCenter 의 '통함' 근거가 유효한 시간 — 실행기 한 회차의 상한(runner RUN_MAX_MS)과 같다(예전 '이 회차에 통함' 이 이보다 오래 갈 수 없었다 · 시험이 대조). */
export const BASIS_TTL_MS = 6 * 3_600_000;
/** 12회차 메모리 상한(머리말 '마당'). */
export const LEDGERS_MAX = 4_096;
/** 13회차 R13-L5: 끊김 · 근거 없음이 든 장부를 덜어내기 시작하는 장부 수(그 전까지는 통함 근거만 든 장부만 덜어내고 모자라면 늘린다). */
export const LEDGERS_HARD = 2 * LEDGERS_MAX;
export const VC_MAX = 1_024;
export const DISTINCT_MAX = 16;
/** 13회차 R13-L2: vCenter 마다 기억하는 기록 쓰기(가드 · 기록 이름공간) 상한 — 멈춤 · 판정 못 함 기록을 붙은 도구의 이름공간 모두에 쓴다. */
export const WR_MAX = 16;
/**
 * 19회차(R18-M1): 장부 밖 시도 하나가 결과를 알리지 않은 채 이만큼 지나면 '보냈는데 결과 모름' 으로 본다(그 실행은 한 번을 쓴 것 · 다른 실행은 그 시각부터 식힘) —
 * 기다리던 대상이 영영 묶이지 않게. 통로의 로그인 시한(SSH 접속 15초 · 게스트 확인 수십 초)보다 넉넉히.
 */
export const OUT_FLY_MS = 5 * 60_000;
/** 19회차: 그 키의 한 번을 쓴 장부 밖 실행(pass)을 기억하는 수 — 넘으면 가장 오래된 것부터(끝난 실행). */
export const OUT_PASSES_MAX = 64;
/** 장부 밖 실행 표지(회차 id 꼴 — 비밀번호 파생 값을 담지 않는다 · 다른 꼴은 표지 없음으로 본다). */
const OUT_PASS_RE = /^[\w.:|-]{1,160}$/;
/** 그 실행이 그 키의 한 번을 썼다(상한 — 오래된 것부터 덜어냄). */
function spendPass(o, pass, t) {
  if (pass == null) return;
  o.spent.delete(pass); o.spent.set(pass, t);
  while (o.spent.size > OUT_PASSES_MAX) o.spent.delete(o.spent.keys().next().value);
}
/** 표기 장부 상한(계정 하나 안) — 넘으면 붙은 실행도 거부도 끊김도 없는 것부터 덜어낸다(없으면 늘린다). */
export const OWN_MAX = 1_024;
/** 표기가 여럿인 계정이 통함 없이 주기 실행에서 받는 거부의 합 상한(4 + 한 번 다시 — 사용자 결정) — 여기에 닿으면 표기와 무관하게 모두 수동 회복까지 멈춘다. */
export const AUTO_MAX = ACCT_THRESHOLD + 2;
/**
 * 계정의 **표기** — 도메인이 붙은 이름(`도메인\\이름` · `이름@도메인`)은 대소문자를 가리지 않는다(AD). 도메인이 없으면 적힌 그대로(리눅스의 로컬 계정은 대소문자가 다르면 다른 계정이다).
 * 앞뒤 빈칸은 게스트에 그대로 나가므로 다른 표기로 본다.
 */
export function spellOf(creds) { const u = String(creds?.username ?? ''); return /[\\@]/.test(u) ? u.toLowerCase() : u; }
export const sameSpelling = (a, b) => spellOf(a) === spellOf(b);
/** 표기 장부의 열쇠 — 메모리 식힘 · 다시 시도 표시가 계정 장부의 것과 섞이지 않게. */
const ownKeyOf = (k, sp) => `${k}\u0000${sp}`;
/** 기록 쓰기 기억에 하나 더한다(가드 번호 · 표기마다 하나 · 상한을 넘으면 가장 오래된 것부터). */
function addWr(map, wr, creds) {
  if (!wr) return;
  const id = `${wr.gid}\u0000${spellOf(creds)}`;
  map.delete(id); map.set(id, { wr, creds });
  while (map.size > WR_MAX) map.delete(map.keys().next().value);
}

/* ───────────────────────────────────────── 상태 기계(계정 키마다 g) ───────────────────────────────────────── */
let seq = 0;
const nextId = () => { seq += 1; return seq; };
/** 서로 다른 VM 집합 — DISTINCT_MAX 까지 id 를 기억하고 그 뒤로는 수만 늘린다(새 id 로 본다 — 세는 쪽으로 보수적). @returns {boolean} 새 VM 인가 */
function addDistinct(box, id) {
  if (box.vms.has(id)) return false;
  if (box.vms.size < DISTINCT_MAX) box.vms.add(id);
  box.n += 1;
  return true;
}

/**
 * 계정 상태 기계 — 계정 키마다 장부 g(of). 머리말의 판정 · 문 · 줄 · 마당.
 * @param {{ concurrency: number, now?: () => number, narrowOnReject?: boolean }} o
 *   narrowOnReject — 참이면(기본 · 단독으로 쓰는 시험) 장부 문이 거부마다 1 로 좁아진다(예전 한 회차 문). 포탈 전체 장부(LEDGER)는 거짓 — 거부 뒤 좁히기는 실행 문이 한다.
 */
export function createAcctBook({ concurrency, now = () => Date.now(), narrowOnReject = true } = {}) {
  const books = new Map();
  const conc = Math.max(1, Number(concurrency) || 1);
  const hasDue = (g) => g.due.vcs.size > 0 || g.due.confirm;
  const limitOf = (g) => {
    // 미룬 결정 · 확인 중에는 넓히지 않는다(4회차 F1) · 13회차 R13-M3: 이어진 끊김(굳은 · 무른)이 있는 동안도 1 — 식힘 뒤 끊김을 다시 여는 실행(수동 · 주기)은
    //   마당이 이어져 문이 열린 적 있어도 대상 하나만 들인다(그 대상의 거부에서 다시 끊김 · 통하면 끊김이 지워져 넓어진다)
    if (hasDue(g) || g.state === 'confirming' || g.cut) return 1;
    const lim = (narrowOnReject ? g.ok : g.opened) ? conc : 1;
    // 13회차(무작위 상한 B — 물결을 넘어 붙어 있는 실행이 있을 때): 마지막 깨끗한 통함 뒤 거부가 나면 안에 있는 수를 늘리지 않는다(cap — 거부한 자리는 채우지 않고
    //   통함 · 다른 오류로 빈 자리만 채움 · 깨끗한 통함 · 확인 통함에서 풂). 예전에는 그 순간 놀던 실행이 제 동시 수만큼 새로 들여 '그 순간 안 + 3' 을 넘었다(원본도 같음).
    //   한 실행의 거부가 다른 실행의 동시 수를 1 로 줄이지는 않는다(R12-M3 — 안에 있는 만큼은 그대로 돈다).
    return !narrowOnReject && g.cap != null ? Math.max(1, Math.min(lim, g.cap)) : lim;
  };
  const pump = (g) => { while (g.waiters.length && g.active < limitOf(g)) { g.active += 1; g.waiters.shift()(); } };
  const setOk = (g, ok) => { g.ok = ok; if (ok) pump(g); };
  /** 그 vCenter 가 BASIS_TTL 안에 통했나(시계가 뒤로 가 미래 시각이면 아니라고 본다 — 세는 쪽으로 보수적). */
  const okFresh = (v, t) => !!v && Number.isFinite(v.okAt) && t >= v.okAt && t - v.okAt < BASIS_TTL_MS;
  /** 통했던 VM 하나가 BASIS_TTL 안의 것인가(같은 보수 규칙). */
  const young = (x, t) => Number.isFinite(x.at) && t >= x.at && t - x.at < BASIS_TTL_MS;
  const emptyRej = () => ({ vms: new Set(), n: 0, sps: new Set() });   // sps — 그 셈에 든 표기(그 vCenter 의 멈춤 기록을 거부한 표기에만 쓴다)
  const vcOf = (g, vcId) => {
    let v = g.vcs.get(vcId);
    if (!v) {
      if (g.vcs.size >= VC_MAX) { for (const [id, x] of g.vcs) if (!x.stopped && !g.due.vcs.has(id)) { g.vcs.delete(id); break; } }
      v = { okAt: -Infinity, rej: emptyRej(), stopped: false, stopId: 0, stopAt: -Infinity, creds: null, by: new Map() /* 표기 → 그 vCenter 에서 마지막으로 쓴 계정 */, wrs: new Map(), msg: '', inflight: 0 };
      g.vcs.set(vcId, v);
    }
    return v;
  };
  /** 그 vCenter 의 확인 후보(6시간 안에 통했고 그 뒤 거부하지 않은 VM). */
  const vcYoung = (g, vcId, t) => (g.good.get(vcId) || []).filter((x) => young(x, t));
  /** 통했던 VM 목록에서 그 VM 을 뺀다(거부함 — 13회차 R13-M1 '후보는 사실'). */
  const dropGood = (g, vcId, pred) => {
    const list = g.good.get(vcId);
    if (!list) return;
    const rest = list.filter((y) => !pred(y));
    if (rest.length) g.good.set(vcId, rest); else g.good.delete(vcId);
  };
  const dOf = (g, vcId) => g.D.get(vcId) || null;
  /** 그 표기의 거부가 계정에 대해 새로 말해 주는 것이 있나 — 이번 의심이 시작되기 전부터 거부가 이어지던 표기면 아니다(그 표기만 바뀐 것일 수 있다). */
  const tells = (g, sp) => !((g.own.get(sp)?.consec || 0) > 0 && !g.X.has(sp));
  /**
   * 확인 후보의 표기 차례 — 거부가 새로 말해 주는 표기 먼저 · 그 안에서 마지막으로 통한 뒤 거부가 적은 표기부터(표기가 하나면 늘 0). 그 표기만 굳게 끊겼으면(-1) 후보가 아니다:
   * 바뀐 표기의 후보에 확인을 다 써 맞는 표기까지 끊던 길 · 전부터 틀린 표기로 확인해 정말 바뀐 계정을 판정하지 못하던 길(3판 · 4판 반증).
   */
  const rankOf = (g, sp) => { const o = g.own.get(sp); return !o ? 0 : o.cut?.hard ? -1 : (tells(g, sp) ? 0 : 1e9) + o.consec; };
  const ranks = (g) => (g.own.size ? [...new Set([...g.good.values()].flat().map((x) => rankOf(g, x.sp)))].filter((w) => w >= 0).sort((a, b) => a - b) : [0]);
  const dVcs = (g) => { let n = 0; for (const b of g.D.values()) if (b.n > 0) n += 1; return n; };
  /** 근거 없음의 서로 다른 VM 수(vCenter 를 통틀어). */
  const dDistinct = (g) => { let n = 0; for (const b of g.D.values()) n += b.n; return n; };
  // 19회차: 끊김이 지워지면 장부 밖 시도의 기억(한 번을 쓴 실행 · 날아가는 시도)도 지운다 — 기다리던 대상은 깨어 다시 본다(끊김 없음 → 예전 규칙)
  //   병합(표기 장부): 표기의 셈(auto · X · since)도 같이 지운다 — 두 쪽 모두 '마지막 지움 뒤' 의 기억이다.
  const clearNegative = (g) => { g.D.clear(); g.consec = 0; g.cut = null; g.cap = null; g.auto = 0; g.X.clear(); g.since.clear(); if (g.out) { g.out.fly?.resolve(); g.out = null; } };
  /* 줄(vCenter 마다) — 닫히면 한 번에 하나. 세대(gen)로 늦은 놓기를 가른다. */
  const laneOf = (g, vcId) => { let l = g.lanes.get(vcId); if (!l) { l = { closed: false, gen: 0, busy: false, waiters: [], g, vcId }; g.lanes.set(vcId, l); } return l; };
  /**
   * 13회차(무작위 상한 — 처음 멈춤): 닫힌 줄이 다음 대상을 들여도 되나 — 그 vCenter 의 셈(마지막 통함 뒤 서로 다른 VM)에 지금 안에 있는 그 vCenter 대상을 더해도 문턱 아래일 때만.
   * 예전에는 닫힌 뒤 하나씩만 막아, 닫힐 때 안에 있던 대상이 다 끝나기 전에 차례를 얻은 대상이 더 들어가 'max(3, 첫 거부 순간 그곳 안)' 을 1 ~ 2 넘었다(원본도 같음 — 빠른 양보 하네스 1,000회 중 34).
   * 안에 있던 대상이 통하면 줄이 열려(laneOpen) 기다림이 끝나므로 일부 VM 만 다른 vCenter 의 처리량은 거의 그대로다.
   */
  const laneRoom = (g, vcId) => { const v = g.vcs.get(vcId); return !v || v.rej.n + v.inflight < ACCT_THRESHOLD; };
  /** 닫힌 줄의 다음 차례 — 비어 있고 자리가 있으면 기다리는 대상 하나에게(그 vCenter 의 대상이 끝날 때 · 차례를 놓을 때). */
  const laneKick = (l) => {
    if (!l.closed || l.busy || !l.waiters.length || !laneRoom(l.g, l.vcId)) return;
    l.busy = true;
    l.waiters.shift()({ lane: l, gen: l.gen });
  };
  const laneClose = (g, vcId) => { const l = laneOf(g, vcId); if (!l.closed) { l.closed = true; l.gen += 1; l.busy = false; } };   // 열린 줄에는 대기자가 없다
  const laneOpen = (g, vcId) => {
    const l = g.lanes.get(vcId);
    if (!l || !l.closed) return;
    l.closed = false; l.gen += 1; l.busy = false;
    for (const w of l.waiters.splice(0)) w(null);
  };
  const openAllLanes = (g) => { for (const id of [...g.lanes.keys()]) laneOpen(g, id); };
  /**
   * 계정 끊김. hard — 굳은 끊김(통함까지 이어져 식힘 뒤 주기는 건너뜀 · 수동은 거부 1 에서 다시 끊음). spent — '다시 시도해도 판정 못 함'(13회차 R13-M2 — 기록에 표지).
   * recorded — 이 끊김을 남긴 (가드 · vCenter · 출처 자리) → 그때 쓴 계정(원래 표기 — 관리자 해제를 그 표기로 다시 본다 · R13-L1).
   */
  const trip = (g, why, t, { hard = why !== 'unconfirmed', spent = false, by = [], all = !!g.cut?.all } = {}) => {
    g.state = 'tripped'; g.trip = why;
    // by — 굳은 끊김이 막는 표기(거부한 표기 · 다시 시도를 쓴 표기 — 이어진 굳은 끊김의 것도). 다른 표기는 식힘 30분 뒤 한 번 볼 수 있다(머리말 '표기') · all — 합이 상한에 닿아 모든 표기를 막는다.
    g.cut = { id: nextId(), kind: why, at: t, hard, spent, recorded: new Map(), all: hard && all, by: new Set(hard ? [...(g.cut?.hard ? g.cut.by : []), ...by] : []) };
    g.since.clear();
    if (g.main) { g.due.vcs.clear(); g.due.confirm = false; }   // 끊긴 표기 장부에는 미룬 결정이 남지 않는다
    openAllLanes(g);
  };
  const stopVc = (g, vcId, v, t) => { v.stopped = true; v.stopId = nextId(); v.stopAt = t; laneOpen(g, vcId); };
  /** 계정 전체 끊김을 남길 vCenter — 이 마당에서 시도한 vCenter + 이어진 근거 없음의 vCenter. */
  const cutVcs = (g) => [...new Set([...g.vcs.keys(), ...[...g.D].filter(([, b]) => b.n > 0).map(([id]) => id)])];
  const none = () => ({ vcStop: [], tripAll: null, tripRun: null, confirm: false, vcCheck: [] });
  /**
   * 미룬 결정을 내린다 — 미루는 동안 그 vCenter 에서 통했으면(셈이 지워짐) 멈추지 않는다(미룬 까닭).
   * 13회차: 그 vCenter 에 6시간 안에 통한 후보가 있으면 멈추지 않고 확인할 vCenter(vcCheck)로 — 후보로 확인해 정한다(일부 VM 만 다른 vCenter 를 거짓으로 멈추지 않게).
   */
  const settle = (g, t) => {
    const out = none();
    for (const id of g.due.vcs) {
      const v = g.vcs.get(id);
      if (!v || v.stopped || v.rej.n < ACCT_THRESHOLD) continue;
      if (vcYoung(g, id, t).length) out.vcCheck.push(id);
      else { stopVc(g, id, v, t); out.vcStop.push(id); }
    }
    g.due.vcs.clear();
    if (g.due.confirm && g.state === 'open' && g.consec >= ACCT_THRESHOLD) out.confirm = true;
    g.due.confirm = false;
    if (g.state === 'tripped') return none();
    if (out.confirm || out.vcCheck.length) g.state = 'confirming';
    pump(g);
    return out;
  };
  /**
   * 장부를 덜어낼 차례(R13-L5 — 끊김 · 근거 없음을 먼저 잃지 않게): 붙은 실행이 없는 장부 가운데 ① 끊김 · 근거 없음이 없는 것(통함 근거만)을 가장 오래 쓰지 않은 것부터.
   * 그런 장부가 없으면 LEDGERS_HARD 까지는 덜어내지 않고 늘린다 · 그 위에서만 ② 끊김이 없는 것 ③ 그 밖(메모리 상한 — 손으로 넣는 계정이 끝없이 장부를 만들지 않게).
   */
  const evictOne = (hard) => {
    const all = (x, f) => f(x) && [...x.own.values()].every(f);   // 표기 장부의 끊김 · 근거 없음도 같이 본다
    const clean = (x) => all(x, (y) => !y.cut && !y.D.size);
    const tiers = hard ? [clean, (x) => all(x, (y) => !y.cut), () => true] : [clean];
    for (const ok of tiers) {
      for (const [k2, x] of books) if (!x.runs.size && ok(x)) { books.delete(k2); return true; }
    }
    return false;
  };
  /** 빈 장부 — main 이 있으면 그 계정의 표기 장부(sp). own · sps 는 계정 장부에만 쓴다. */
  const blank = (k, main = null, sp = null) => ({
    k, acct: main ? main.k : k, main, sp, own: new Map(), sps: new Set(), ownDue: new Set(), auto: 0 /* 마지막 지움 뒤 주기 실행의 거부 수 */, X: new Set() /* 마지막 지움 뒤 거부한 표기 */, since: new Set() /* 마지막 끊김 뒤 거부한 표기 */, lastVc: null, rejAt: -Infinity,
    active: 0, waiters: [], ok: false, opened: false, cap: null, rejGen: 0, consec: 0, anyOk: false, state: 'open', trip: null, cut: null,
    vcs: new Map(), good: new Map(), D: new Map(), lanes: new Map(), inflight: 0, due: { vcs: new Set(), confirm: false }, runs: new Set(), epoch: 0,
  });
  /**
   * 둘째 표기가 나타났을 때 **첫 표기의 장부** — 그때까지 계정 장부의 일은 모두 그 표기의 것이므로 그대로 베낀다(자리 · 차례만 새로 — 이미 들어간 대상은 계정 장부의 자리를 쥐고 있다).
   */
  const fork = (g, sp) => {
    const o = blank(ownKeyOf(g.k, sp), g, sp);
    const boxOf = (b) => ({ ...b, vms: new Set(b.vms), ...(b.sps ? { sps: new Set(b.sps) } : {}), ...(b.wrs ? { wrs: new Map(b.wrs) } : {}) });
    Object.assign(o, { ok: g.ok, opened: g.opened, cap: g.cap, rejGen: g.rejGen, consec: g.consec, anyOk: g.anyOk, trip: g.trip, inflight: g.inflight, lastVc: g.lastVc, rejAt: g.rejAt });
    o.state = g.state === 'tripped' ? 'tripped' : 'open';
    o.cut = g.cut ? { ...g.cut, recorded: new Map(g.cut.recorded), by: new Set(g.cut.by) } : null;
    for (const [id, v] of g.vcs) o.vcs.set(id, { ...v, rej: boxOf(v.rej), by: new Map(v.by), wrs: new Map(v.wrs) });
    for (const [id, b] of g.D) o.D.set(id, boxOf(b));
    for (const [id, list] of g.good) o.good.set(id, [...list]);
    for (const [id, l] of g.lanes) if (l.closed) laneClose(o, id);
    // 끊긴 장부(굳은 끊김을 다시 연 것도 — 첫 거부에서 바로 다시 끊는다)에는 미룬 결정이 없다(trip) — 셈만 보고 넣으면 굳은 끊김이 '함께 식힌' 무른 것으로 바뀐다(재현)
    if (o.state !== 'tripped' && !o.cut?.hard) {
      o.due = { vcs: new Set(g.due.vcs), confirm: g.due.confirm || g.state === 'confirming' };
      // 계정 장부가 지금 그 vCenter 를 확인하는 중이면 미룬 목록에서는 이미 빠졌다 — 닫힌 줄과 셈만 베끼면 그 줄을 풀 사람이 없다(기다리는 대상이 영영 멈춤)
      for (const [id, v] of o.vcs) if (!v.stopped && v.rej.n >= ACCT_THRESHOLD) o.due.vcs.add(id);
      if (hasDue(o)) g.ownDue.add(o);
    }
    for (const x of ['X', 'since', 'runs']) o[x] = new Set(g[x]);
    return o;
  };
  const book = {
    okFresh,
    /**
     * 그 계정에서 그 표기를 처음 봤다 — 표기가 둘 이상이면 표기마다 제 장부를 둔다(하나면 두지 않는다 — 계정 장부 하나로 예전 그대로).
     * 메모리 식힘(credTrips · vcTrips)은 옮기지 않는다 — 계정 장부의 식힘이 끝날 때까지 어느 표기도 들어가지 못해 그것을 먼저 지울 통함이 없다.
     */
    seen(g, sp) {
      if (g.sps.has(sp)) return;
      if (g.sps.size === 1) { const first = g.sps.values().next().value; g.own.set(first, fork(g, first)); }
      g.sps.add(sp);
      if (g.sps.size > 1) {
        if (g.own.size >= OWN_MAX) for (const [id, o] of g.own) if (!o.runs.size && !o.cut && !o.D.size && !o.good.size) { g.own.delete(id); g.sps.delete(id); break; }
        g.own.set(sp, blank(ownKeyOf(g.k, sp), g, sp));
        if (g.cut?.hard && !g.anyOk && g.auto >= AUTO_MAX) g.cut.all = true;   // 표기가 하나일 때 이미 다시 시도까지 다 썼다 — 새 표기도 수동 회복까지
      }
    },
    /** 그 끊김이 그 표기를 수동 회복까지 막나. */
    holds(cut, sp) { return !!cut?.hard && (cut.all || cut.by.has(sp)); },
    /** 표기 장부의 미룬 결정을 지금 내려도 되나 — 안에 그 표기의 대상이 없고 · 계정 장부가 판정을 마쳤을 때(계정이 죽었으면 계정 장부가 끊는다 — 확인을 두 번 보내지 않게). */
    ownReady(o) { return hasDue(o) && o.inflight === 0 && o.state === 'open' && !hasDue(o.main) && o.main.state !== 'confirming'; },
    settle,
    /** 계정이 끊긴 동안의 표기 장부 결정 — 확인하지 않고 그 표기도 식힌다(기록은 계정 장부가 남겼다). 줄을 열어 기다리는 대상이 나오게 한다. */
    settleQuiet(o, t = now()) {
      o.due.vcs.clear(); o.due.confirm = false;
      trip(o, 'unconfirmed', t);   // 굳은 끊김이 있는 장부에는 미룬 결정이 없다(다시 시도한 첫 거부에서 바로 다시 끊는다 — reject) — 여기 오는 것은 무른 것뿐이다
      o.cut.quiet = true;   // 그 표기의 제 판정이 아니라 계정이 끊겨 함께 식힌 것 — 계정이 다시 통하면 relax 가 한 번 더 보게 한다
      pump(o);
    },
    /**
     * 계정이 다시 깨끗하게 통했다(sp — 통한 표기): 계정이 끊겨 함께 식힌 다른 표기에게 '한 번 다시' 를 돌려준다 — 그 거부가 계정의 일(잠금 등)이었는지 그 표기의 일이었는지 아직 모른다.
     * 정말 틀린 표기면 그 한 번의 거부에서 제 판정으로 멈춘다(그 뒤는 돌려주지 않는다).
     */
    relax(g, sp) { for (const o of g.own.values()) if (o.sp !== sp && o.cut?.quiet) o.consec = Math.min(o.consec, ACCT_THRESHOLD); },
    /** 계정 키의 장부(없으면 만든다 — 상한을 넘으면 붙은 실행이 없는 장부를 가장 오래 쓰지 않은 것부터 덜어낸다). */
    of(k) {
      let g = books.get(k);
      if (g) { books.delete(k); books.set(k, g); return g; }
      while (books.size >= LEDGERS_MAX && evictOne(books.size >= LEDGERS_HARD)) { /* 하나씩 */ }
      g = blank(k);
      books.set(k, g);
      return g;
    },
    /** 있으면 그 장부(만들지 않는다). */
    peek(k) { return books.get(k) || null; },
    /** 실행이 장부에 붙는다 — 붙은 실행이 없던 장부면 새 마당(장부 문은 첫 깨끗한 통함 전 1 — 마당이 끝날 때 detach 가 되돌려 두었다). */
    attach(g, r) { if (!g.runs.size) g.epoch += 1; g.runs.add(r); },
    /**
     * 실행이 떨어진다 — 마지막이면 마당 끝: vCenter 마당 거부 · 장부 안 멈춤 · 줄 · 문 · 미룬 결정을 지운다(근거 없음 D · 끊김 · 근거는 잇는다).
     * 아무것도 들지 않은 장부는 지운다.
     */
    detach(g, r) {
      if (!g.runs.delete(r) || g.runs.size) return;
      if (g.state !== 'open') { g.state = 'open'; g.trip = null; }
      g.due.vcs.clear(); g.due.confirm = false; g.inflight = 0; g.ok = false; g.opened = false; g.lanes.clear();   // cap 은 근거 없음과 함께 잇는다(다음 깨끗한 통함 · 확인 통함 · 관리자 해제에서 풂 — 문이 다시 열리는 길은 모두 그것을 지난다)
      for (const [id, v] of g.vcs) {
        v.rej = emptyRej(); v.stopped = false; v.stopId = 0; v.stopAt = -Infinity; v.msg = ''; v.wrs.clear(); v.inflight = 0;
        if (!Number.isFinite(v.okAt)) g.vcs.delete(id);
      }
      if (g.main) { g.main.ownDue.delete(g); return; }
      const idle = (x) => !x.D.size && !x.cut && !x.good.size && !x.vcs.size;
      if (idle(g) && [...g.own.values()].every(idle)) books.delete(g.k);
    },
    /** 자리(장부 문 · FIFO) — 놓는 함수를 돌려준다(한 번만 놓인다). */
    acquire(g) {
      return new Promise((resolve) => { g.waiters.push(resolve); pump(g); })
        .then(() => { let done = false; return () => { if (done) return; done = true; g.active = Math.max(0, g.active - 1); pump(g); }; });
    },
    /** 줄 — 열려 있으면 바로(null) · 닫혀 있으면 차례(토큰). */
    laneTake(g, vcId) {
      const l = laneOf(g, vcId);
      if (!l.closed) return Promise.resolve(null);
      if (!l.busy && !l.waiters.length && laneRoom(g, vcId)) { l.busy = true; return Promise.resolve({ lane: l, gen: l.gen }); }
      return new Promise((res) => l.waiters.push(res));   // 받는 값 — 차례(토큰) · 줄이 열렸으면 null
    },
    /** 차례를 놓는다 — 다음 대기자에게 넘긴다(같은 세대일 때만 — 줄이 열렸다 닫힌 뒤의 늦은 놓기는 아무것도 하지 않는다). */
    laneRelease(tok) {
      if (!tok) return;
      const l = tok.lane;
      if (l.gen !== tok.gen || !l.busy) return;
      l.busy = false;
      laneKick(l);
    },
    /** 이 대상이 줄 규칙을 지키고 있나 — 줄이 닫혔으면 지금 세대의 토큰을 쥐어야 한다. */
    laneHolds(g, vcId, tok) { const l = g.lanes.get(vcId); return !l || !l.closed || (!!tok && tok.lane === l && tok.gen === l.gen && l.busy); },
    laneClosed(g, vcId) { return !!g.lanes.get(vcId)?.closed; },
    /** 다시 시도(probation)로 든 vCenter — 6시간 안에 통하지 않았고 멈추지 않았으면 줄을 닫는다. */
    laneProbation(g, vcId, t = now()) {
      const v = g.vcs.get(vcId);
      if (g.state === 'tripped' || v?.stopped || okFresh(v, t)) return;
      laneClose(g, vcId);
    },
    /** 이 vCenter 에서 이 키로 시도해도 되나 — 아니면 사유('tripped' · 'vc-stopped'). */
    blocked(g, vcId) {
      if (g.state === 'tripped') return 'tripped';
      if (g.vcs.get(vcId)?.stopped) return 'vc-stopped';
      return null;
    },
    /**
     * 식힘이 지난 끊김에 실행이 다시 시도한다(수동 · 무른 끊김) — 상태를 다시 열되 근거 없음 · 끊김은 그대로(거부면 그 자리에서 다시 판정).
     * 13회차: 장부 문은 limitOf 가 이어진 끊김을 보고 1 로 둔다(여기서 문을 되돌리던 줄은 마당이 이어질 때 늦었다 — R13-M3 · 변이 Mu5).
     */
    rearm(g) { if (g.state === 'tripped') { g.state = 'open'; g.trip = null; } },
    /** 식힘이 지난 vCenter 멈춤에 실행이 다시 시도한다 — 그 vCenter 의 마당 거부를 새로 센다(다시 시도 ≤ 3 — 사용자 결정). */
    rearmVc(g, vcId) { const v = g.vcs.get(vcId); if (v) { v.stopped = false; v.stopId = 0; v.stopAt = -Infinity; v.rej = emptyRej(); } },
    /** 관리자가 기록을 지웠다(기록한 vCenter 의 기록이 사라짐) — 이어진 근거 없음 · 끊김을 버린다(그 계정은 처음부터 — 장부 문도 첫 깨끗한 통함 전 1 로). */
    dropCarried(g) { clearNegative(g); g.opened = false; g.ok = false; if (g.state === 'tripped') { g.state = 'open'; g.trip = null; } },
    /** 시도를 시작한다 — 거부 세대(돌아왔을 때 견준다). creds 는 그 vCenter 에서 쓴 원래 표기 · wr 는 그 실행의 기록 쓰기({ fn, gid — 가드 } — 가드마다 기억 · R13-L2). */
    begin(g, vcId, creds, wr = null) { const v = vcOf(g, vcId); v.creds = creds; v.by.set(spellOf(creds), creds); addWr(v.wrs, wr, creds); g.inflight += 1; v.inflight += 1; return g.rejGen; },
    /**
     * 통함. good — 확인에 쓸 '통했던 VM'({ vcId, moref, creds, vmId, client }). 세대가 그대로일 때만 계정 단위 '깨끗한 통함'(D · 끊김을 지운다 · 문을 엶).
     * 그 vCenter 의 셈(마지막 통함 뒤 서로 다른 VM)은 세대와 무관하게 지운다 — 그 vCenter 가 계정을 받아들였다(13회차).
     * @returns {{ accountClear: boolean }}
     */
    succeed(g, vcId, gen0, good = null, t = now(), sp = '') {
      const v = vcOf(g, vcId);
      v.okAt = t; v.rej = emptyRej(); g.anyOk = true;
      if (good) {
        const same = good.vmId == null ? null : String(good.vmId);
        const list = (g.good.get(vcId) || []).filter((y) => same == null || y.vmId !== same || y.sp !== sp);   // 같은 VM · 같은 표기는 한 줄(새 시각으로)
        list.unshift({ ...good, vmId: same, at: t, sp });
        g.good.delete(vcId);
        if (g.good.size >= VC_MAX) g.good.delete(g.good.keys().next().value);   // vCenter 상한 — 가장 오래 통하지 않은 vCenter 의 후보부터
        const per = new Map();   // 표기마다 GOOD_PER_VC — 한 표기의 통함이 다른 표기의 후보를 밀어내지 않게(표기는 최근 GOOD_SPELLS 개까지)
        g.good.set(vcId, list.filter((y) => { const n = (per.get(y.sp) || 0) + 1; per.set(y.sp, n); return n <= GOOD_PER_VC && per.size <= GOOD_SPELLS; }));
      }
      laneOpen(g, vcId);
      if (gen0 < g.rejGen) return { accountClear: false };   // 표기 장부의 rejGen 은 그 표기가 마지막으로 거부됐을 때의 계정 장부 세대
      clearNegative(g);
      if (g.state === 'open') { g.opened = true; setOk(g, true); }
      return { accountClear: true };
    },
    /**
     * 거부(이 대상은 아직 inflight 에 들어 있다 — end 전). msg 는 멈춤의 기록 사유 · vmId 는 서로 다른 VM 셈(없으면 저마다 다른 VM) · wr 는 그 실행의 기록 쓰기.
     * 돌려주는 할 일: { vcStop: vcId[], tripAll: vcId[]|null, confirm: boolean } — 결정을 미뤘으면 빈 할 일(end 가 돌려준다).
     */
    reject(g, vcId, msg = '', vmId = null, t = now(), wr = null, sp = '', manual = false) {
      if (!manual) g.auto += 1;
      g.rejAt = t;
      if (g.main) g.rejGen = g.main.rejGen; else g.rejGen += 1;   // 부르는 쪽이 계정 장부를 먼저 부른다
      g.X.add(sp); g.since.add(sp); g.lastVc = vcId;
      if (narrowOnReject) setOk(g, false); else { g.ok = false; g.cap = (g.cap == null ? g.active : g.cap) - 1; }   // 거부한 자리는 채우지 않는다(limitOf)
      const v = vcOf(g, vcId);
      v.msg = String(msg || '');
      const real = !(vmId == null || vmId === '');
      const id = real ? String(vmId) : `\u0000${nextId()}`;
      if (real) dropGood(g, vcId, (y) => y.vmId === id && y.sp === sp);   // 13회차 R13-M1: 거부한 VM 은 더는 '통했던 VM' 이 아니다(확인 후보에서 뺀다 · 그 표기의 것만 — 다른 표기로 통한 사실은 그대로)
      let box = dOf(g, vcId);
      if (!box) {
        if (g.D.size >= VC_MAX) g.D.delete(g.D.keys().next().value);   // vCenter 상한(이어진 근거 없음 — 등록부 vCenter 수보다 훨씬 큼)
        box = { vms: new Set(), n: 0, hits: 0, creds: null, wrs: new Map() }; g.D.set(vcId, box);
      }
      const used = v.by.get(sp) || v.creds;
      box.creds = used || box.creds;
      for (const x of v.wrs.values()) addWr(box.wrs, x.wr, x.creds);
      addWr(box.wrs, wr, used);
      addDistinct(box, id);
      box.hits += 1;   // 17회차(R16-L5): 그 vCenter 의 거부 로그온 하나하나(같은 VM 되풀이 포함 — 근거 없음과 같이 이어지고 같이 지워진다)
      g.consec += 1;   // 계정 단위는 거부 로그온 하나하나를 센다(같은 VM 의 되풀이도 실제 실패 로그온 — 상한 4 · 그 vCenter 의 멈춤은 서로 다른 VM 으로)
      // 13회차: 그 vCenter 의 셈은 그 vCenter 의 마지막 통함 뒤 서로 다른 VM — 6시간 안에 통한 vCenter 도 센다(멈출지는 settle 이 후보로 확인해 정한다)
      addDistinct(v.rej, id); v.rej.sps.add(sp);
      if (g.state === 'tripped') return none();
      const full = () => g.own.size > 0 && !g.anyOk && g.auto >= AUTO_MAX;   // 표기가 여럿인 채 어디서도 통한 적 없이 다시 시도까지 다 씀 — 새 표기도 막는다
      if (!v.stopped) laneClose(g, vcId);   // 의심 vCenter — 그 vCenter 에서 통할 때까지 한 번에 하나(줄)
      // 이어진 굳은 끊김(통함 없이) — 다시 시도한 첫 거부에서 다시 끊는다(표지도 그대로 — R13-M2)
      if (g.cut?.hard) { const out = none(); trip(g, g.cut.kind, t, { hard: true, spent: !!g.cut.spent, by: [sp], all: g.cut.all || full() }); out.tripAll = cutVcs(g); return out; }
      if (!g.anyOk) {
        // 어디서도 통한 적 없음 — 장부 문이 처음부터 1 이라 안에 있는 대상은 이것 하나(미룰 것이 없다) · 확인할 길도 없다.
        // 그 vCenter 만 멈춤: 그 vCenter 의 근거 없음(마당을 넘어 이어진 것 포함 — 작은 실행이 마당마다 둘씩 쌓는 길을 막는다)이 서로 다른 VM 3.
        // (이어진 것을 4 로 올리면 '앞 실행이 거부 VM 둘만 남긴 vCenter' 의 거짓 멈춤 확률은 p → p² 로 줄지만, 그 vCenter 4 + 다른 vCenter 1 = 5 로 상한 4 를 넘는다 —
        //  사용자 목표 '포탈 전체 4' 를 따른다. 이 갈래는 그 계정이 이 프로세스에서 아직 한 번도 통하지 않았을 때만이다 — 통한 뒤에는 마당 안 셈만 쓴다)
        // 17회차(사용자 결정 4 · R16-L5): 그 계정의 VM 이 그 vCenter 에 둘 이하이면 서로 다른 VM 이 3 에 닿지 않아, 수동 누름(게스트 테스트 · 계정 추가 · 심층 검색 — VM 단위 기록이
        //   있어도 시도)이 누를 때마다 VM 수만큼 쌓였다(재현 core_press: 다섯 번 = 10). 그 vCenter 의 거부 로그온 수(되풀이 포함)가 VC_REPEAT_MAX 에 닿아도 멈춘다.
        const out = none();
        if (!v.stopped && (Math.max(box.n, v.rej.n) >= ACCT_THRESHOLD || box.hits >= VC_REPEAT_MAX)) { stopVc(g, vcId, v, t); out.vcStop.push(vcId); }
        if (g.consec >= ACCT_THRESHOLD + 1 && dVcs(g) >= 2) { trip(g, 'nobasis', t, { by: g.X }); out.tripAll = cutVcs(g); }
        // 표기가 여럿이면 차례가 표기끼리 돌아 한 vCenter 에서 같은 VM 을 두 표기가 두드릴 수 있다(서로 다른 VM 은 셋인데 거부는 넷) — 다른 vCenter 가 다섯째가 되지 않게 계정을 30분 쉬게 한다
        else if (g.own.size && g.consec >= ACCT_THRESHOLD + 1) { trip(g, 'unconfirmed', t); out.tripRun = []; }
        return out;
      }
      if (!v.stopped && v.rej.n >= ACCT_THRESHOLD) g.due.vcs.add(vcId);
      if (g.consec >= ACCT_THRESHOLD && g.state === 'open') g.due.confirm = true;
      if (g.main) { if (hasDue(g)) g.main.ownDue.add(g); return none(); }   // 표기 장부는 대상이 끝난 뒤 · 계정 장부가 판정을 마친 뒤에(ownReady)
      return g.inflight > 1 ? none() : settle(g, t);
    },
    /**
     * 대상 하나가 끝났다(통함 · 거부 · 다른 오류 모두 — 호출처 finally, 자리를 놓기 전). 안에 남은 대상이 없으면 미룬 결정을 내린다.
     * @returns {{ vcStop: string[], tripAll: string[]|null, confirm: boolean }}
     */
    end(g, vcId, t = now()) {
      if (g.inflight > 0) g.inflight -= 1;
      const v = g.vcs.get(vcId);
      if (v && v.inflight > 0) v.inflight -= 1;
      const l = g.lanes.get(vcId);
      if (l) laneKick(l);
      if (g.main || g.inflight > 0 || !hasDue(g)) return none();
      return settle(g, t);
    },
    /**
     * 확인에 쓸 '통했던 VM'(통했고 그 뒤 거부하지 않은 VM — 13회차 R13-M1) — 6시간 안의 것 먼저 · 그 안에서 **마지막 깨끗한 통함 뒤 거부가 없던 vCenter** 먼저
     * (거부가 난 vCenter 의 후보는 그 vCenter 가 바뀌었을 수 있다 — 계정을 확인하는 데 가장 약한 증거) · 그 안에서 세션이 살아 있는 vCenter 먼저(R4-C) ·
     * 거부가 없던 무리는 vcId 먼저(거부 없이 묻는 경우의 예전 차례) · 거부가 난 무리는 vcId 를 맨 뒤로 · 그다음 6시간보다 오래된 것(같은 규칙).
     * alive(vcId) — 그 vCenter 세션이 살아 있나. 기본은 CONFIRM_TRIES 대까지 · all 이면 모두(확인 고리가 세션 없음 · 판정 못 함을 건너뛰며 고른다).
     */
    candidates(g, vcId, alive = () => true, t = now(), { all = false } = {}) {
      const inD = (id) => (g.D.get(id)?.n || 0) > 0;
      const others = [...g.good.keys()].filter((id) => id !== vcId);
      const orderClean = [vcId, ...(g.main ? [...others].reverse() : others)];   // 표기 장부는 최근에 통한 곳부터(머리말 '표기')
      const orderDirty = [...others, vcId];
      const out = [];
      for (const w of ranks(g)) for (const yg of [true, false]) for (const clean of [true, false]) for (const live of [true, false]) {
        for (const id of clean ? orderClean : orderDirty) {
          if (inD(id) === clean || !!alive(id) !== live) continue;
          for (const x of g.good.get(id) || []) if (young(x, t) === yg && rankOf(g, x.sp) === w) out.push(x);
        }
      }
      return all ? out : out.slice(0, CONFIRM_TRIES);
    },
    /** 그 vCenter 의 확인 후보(6시간 안에 통했고 그 뒤 거부하지 않은 VM — 거부가 적은 표기 먼저 · 새것 먼저). */
    vcCandidates(g, vcId, t = now()) { const list = vcYoung(g, vcId, t); return ranks(g).flatMap((w) => list.filter((x) => rankOf(g, x.sp) === w)); },
    /** 그 후보의 거부를 근거로 세나(위 tells). */
    tells(g, x) { return tells(g, x.sp); },
    /**
     * 17회차(반증 R16-M2): 그 VM 을 확인 후보에서 뺀다(그 VM 이 이 키로 더는 로그온하지 않는다 — 저장 계정이 바뀜). vcId 가 없으면 모든 vCenter 에서.
     * @returns {boolean} 뺀 것이 있나
     */
    forget(g, vcId, vmId) {
      if (vmId == null || vmId === '') return false;
      const id = String(vmId);
      let hit = false;
      // 병합(표기 장부): 그 VM 은 이 계정 키로 더는 로그온하지 않는다 — 어느 표기의 후보든 낡았다. 계정 장부와 표기 장부 모두에서 뺀다(표기 장부의 확인도 그 후보를 쓴다)
      const root = g.main || g;
      for (const y of [root, ...root.own.values()]) {
        for (const k2 of vcId == null ? [...y.good.keys()] : [vcId]) {
          if ((y.good.get(k2) || []).some((z) => z.vmId === id)) { hit = true; dropGood(y, k2, (z) => z.vmId === id); }
        }
      }
      return hit;
    },
    /**
     * 19회차(R18-M2 ②): 그 vCenter 에서 그 출처(공용 'vc' · 'vc-win')로 통했던 후보를 뺀다 — 공용 저장 계정이 바뀌었다(그 VM 들은 이 키로 더는 로그온하지 않는다).
     * keep — 그 vCenter 에서 VM 전용 칸이 이 키와 같은 VM(출처가 바뀌었을 뿐 값은 그대로)은 남긴다. @returns {number} 뺀 후보 수
     */
    forgetSource(g, vcId, source, keep = null) {
      const pick = (y) => y.creds?.source === source && !(y.vmId != null && keep?.has(String(y.vmId)));
      const root = g.main || g;
      // 병합(표기 장부): 표기 장부의 후보도 같은 사실이다 — 같이 뺀다(돌려주는 수는 계정 장부의 것 — 표기 장부는 그 베낌 · 일부라 겹쳐 세지 않는다)
      for (const o of root.own.values()) { const l = o.good.get(vcId); if (l?.some(pick)) dropGood(o, vcId, pick); }
      const list = root.good.get(vcId);
      if (!list) return 0;
      const gone = list.filter(pick);
      if (gone.length) dropGood(root, vcId, (y) => gone.includes(y));
      return gone.length;
    },
    /**
     * 19회차(R18-M1): 장부 밖 시도의 상태(없으면 만든다) — 시한이 지난 날아가는 시도는 '보냈는데 결과 모름' 으로 접는다(그 실행은 한 번을 씀 · 그 시각부터 식힘).
     * @returns {{ at: number, spent: Map<string, number>, fly: null|{ id: number, at: number, pass: string|null, done: Promise<void>, resolve: () => void } }}
     */
    outOf(g, t = now()) {
      if (!g.out) g.out = { at: -Infinity, spent: new Map(), fly: null };
      const f = g.out.fly;
      if (f && !(t - f.at < OUT_FLY_MS)) { g.out.fly = null; spendPass(g.out, f.pass, f.at); g.out.at = Math.max(g.out.at, f.at); f.resolve(); }
      return g.out;
    },
    /** 19회차: 장부 밖 시도 하나가 날아간다(한 번에 하나 — 다른 대상은 done 을 기다린다). */
    outClaim(g, t, pass, shared = null) {
      const o = book.outOf(g, t);
      if (shared) { o.fly = shared; return shared; }   // 병합(표기 장부): 굳은 끊김이 걸린 장부(계정 · 그 표기) 모두에 같은 시도 하나
      let resolve = () => {};
      const done = new Promise((r) => { resolve = r; });
      o.fly = { id: nextId(), at: t, pass, done, resolve };
      return o.fly;
    },
    /**
     * 19회차: 장부 밖 시도의 결과 — x = { kind: 'try'|'after', id, pass }.
     *   'reject' 실패 로그온 — 장부가 센다(거부 세대 · 계정 셈) · 굳은 끊김이면 바로 다시 끊는다(그 시각부터 식힘 — 수동 실행이 식힘 뒤 거부 1 에서 다시 끊기는 것과 같다) · 그 실행은 한 번을 씀.
     *   'sent'   보냈는데 판정 못 함(시한 · 끊김) — 세지 않되 그 실행은 한 번을 쓰고 그 시각부터 식힘(잠금 쪽으로 보수적).
     *   'ok' · 'none' 여기서는 날아가는 표지만 거둔다(통함은 outsidePass · 보내지 않음은 다음 대상이 다시 본다).
     */
    outTold(g, x, verdict, t = now()) {
      const o = g.out;
      const f = x.kind === 'try' && o?.fly?.id === x.id ? o.fly : null;
      if (f) o.fly = null;
      if (verdict === 'reject') {
        if (x.kind === 'try' && o) spendPass(o, x.pass, t);
        // 병합(표기 장부): 표기 장부의 세대는 계정 장부의 것(reject 와 같다 — 부르는 쪽이 계정 장부를 먼저) · 거부한 표기를 적는다(X · 굳은 끊김의 by — 그 표기를 수동 회복까지 막는다)
        if (g.main) g.rejGen = g.main.rejGen; else g.rejGen += 1;
        g.consec += 1; g.rejAt = t;
        const sp = typeof x.sp === 'string' ? x.sp : null;
        if (sp != null) g.X.add(sp);
        // 20회차(반증 R20-M2 — 재현): 같은 끊김을 다시 거는 것이다 — 끊김 id 를 잇고 시각만 새로(trip 은 새 id 를 만든다). 새 id 면 붙어 있던 실행이 본 적 없는 끊김이 되어
        //   '끊김을 본 실행은 끝날 때까지 막힘'(blockedWhy 'tripped' · seenCuts)이 풀렸다 — 누르지 않은 수동 실행이 식힘마다 한 번 더 냈다. 새 수동 실행은 예전처럼 식힘 뒤 한 번.
        //   21회차(반증 R21-M2 — 재현): 기록 자리(recorded)는 잇지 않는다 — 이으면 관리자 해제(기록이 디스크에서 사라짐) 뒤에 들어온 이 거부까지 '해제됨' 으로 읽혀 버려졌다(vanished → dropCarried).
        if (g.cut?.hard) { const was = g.cut; trip(g, was.kind, t, { hard: true, spent: !!was.spent, by: sp != null ? [sp] : [] }); g.cut.id = was.id; }
      } else if (verdict === 'sent' && x.kind === 'try' && o) { spendPass(o, x.pass, t); o.at = Math.max(o.at, t); }
      f?.resolve();
    },
    /**
     * 19회차(R18-M1 — 메인 판단 '통하면 장부의 통함이 끊김을 푼다'): 장부 밖 도구가 그 키로 로그온해 받아들여졌다 — 끊김을 푼다.
     *   근거 없음 D · 계정 셈 · cap 은 잇는다: 그것은 VM 들의 거부이고(물리 서버의 통함은 VM 의 근거가 아니다) 확인 후보 · anyOk 도 만들지 않는다 — 다음 도구 거부는 예전 셈 그대로
     *   판정한다(어디서도 통하지 않음이면 거부 1 에서 다시 끊김). 결정이 걸려 있으면(확인 중 · 미룬 결정) 그 결정에 맡긴다.
     * @returns {boolean} 풀었나(끊김이 없었으면 false)
     */
    outsidePass(g) {
      if (!g.cut || g.state === 'confirming' || hasDue(g)) return false;
      g.cut = null;
      if (g.out) { g.out.fly?.resolve(); g.out = null; }
      if (g.state === 'tripped') { g.state = 'open'; g.trip = null; }
      pump(g);
      return true;
    },
    /**
     * 확인 호출 하나의 결과를 장부에 — 'ok': 그 VM 의 vCenter 가 계정을 받아들였다(그 vCenter 의 셈을 지우고 줄을 엶 — 근거 시각(6시간)은 실제 통함만 잇는다 · 12회차 규칙) ·
     * 'rejected': 그 VM 은 더는 '통했던 VM' 이 아니다(후보에서 뺀다). 그 밖은 아무것도.
     */
    validated(g, x, result) {
      if (!x) return;
      if (result === 'rejected') { for (const y of [g, g.main, g.own.get(x.sp)]) if (y) dropGood(y, x.vcId, (z) => z === x || (x.vmId != null && z.vmId === x.vmId && z.sp === x.sp)); return; }
      if (result !== 'ok') return;
      const v = g.vcs.get(x.vcId);
      if (v) v.rej = emptyRej();
      laneOpen(g, x.vcId);
    },
    /** 확인이 그 vCenter 를 멈추라 했다(후보가 거부 · 판정 못 함 · 후보 없음) — 이미 멈췄거나 계정이 끊겼으면 아무것도. @returns {boolean} 멈췄나 */
    vcCheckStop(g, vcId, t = now()) {
      const v = g.vcs.get(vcId);
      if (!v || v.stopped || g.state === 'tripped') return false;
      stopVc(g, vcId, v, t);
      return true;
    },
    /** 확인 고리가 끝났다(어떤 길로 끝나든 — 호출처 finally) — 확인 중이면 열고 기다리는 대상을 들인다. */
    checksDone(g) { if (g.state === 'confirming') g.state = 'open'; pump(g); },
    /**
     * 확인 결과 — 'ok' | 'rejected' | 'unknown'. 돌려주는 할 일: { tripAll: vcId[]|null, tripRun: vcId[]|null, kind }.
     * tripRun 의 목록은 6시간 안에 통하지 않은 vCenter(그곳에만 디스크 기록 — 통하는 vCenter 의 주기 실행을 확인 없이 막지 않는다 — 첫 번만).
     * hold — 뒤에 vCenter 확인이 남았다(확인 중 상태를 유지 · 문을 넓히지 않음 — checksDone 이 연다).
     */
    confirmed(g, result, t = now(), { hold = false, sps = [] } = {}) {
      const out = { tripAll: null, tripRun: null, vcStop: [], kind: null };   // vcStop — 늘 빈 목록(5회차의 '확인 뒤 정지' 를 되돌림 · 실행기 호환)
      if (g.state === 'tripped') return out;
      if (result === 'ok') { clearNegative(g); g.opened = true; if (hold) g.ok = true; else { g.state = 'open'; setOk(g, true); } out.kind = 'ok'; return out; }
      if (result === 'rejected') { trip(g, 'confirmed', t, { by: [...g.X, ...sps] }); out.tripAll = cutVcs(g); out.kind = 'confirmed'; return out; }
      // 12회차: 판정 못 함이고 근거 없음이 '어디서도 안 통함' 기준(거부 4 · vCenter 둘 이상)이면 — 확인할 길이 없는 어디서도 안 통함과 같다(상한 4 를 지키는 자리)
      if (g.consec >= ACCT_THRESHOLD + 1 && dVcs(g) >= 2) { trip(g, 'nobasis', t, { by: g.X }); out.tripAll = cutVcs(g); out.kind = 'nobasis'; return out; }
      // 12회차: 마지막 통함 뒤의 거부가 모두 **같은 VM 하나**(수동 '이 대상만 다시' 를 거듭 누름)면 계정을 판정할 근거가 아니다 — 끊지 않고 계정 셈만 처음부터
      //   (그 VM 은 VM 단위 정지 · 계정 셈을 거부 로그온마다 세면서 생긴 거짓 끊김 — 재현 lane_manual: 같은 VM 세 번 → 계정 식힘 30분으로 정상 29대를 건너뜀)
      if (dDistinct(g) < 2) { g.consec = 0; if (!hold) { g.state = 'open'; pump(g); } out.kind = 'same-vm'; return out; }
      // 13회차 R13-M2(사용자 결정 2): 무른 끊김(판정 못 함)이 통함 없이 이어진 채 식힘 뒤 다시 연 실행이 또 판정하지 못하면 — 주기 다시 시도는 그 한 번으로 끝 ·
      //   수동 회복(굳은 끊김 · '다시 시도해도 거부' 표지 · 시도한 vCenter 모두에 기록). 예전에는 식힘마다 무른 끊김을 되풀이했다(vCenter 하나면 31분마다 1 · 6시간 반 동안 15).
      if (g.cut?.kind === 'unconfirmed') { trip(g, 'unconfirmed', t, { hard: true, spent: true, by: [...g.since] }); out.tripAll = cutVcs(g); out.kind = 'unconfirmed-spent'; return out; }
      trip(g, 'unconfirmed', t);
      out.tripRun = [...g.vcs].filter(([, x]) => !okFresh(x, t)).map(([id]) => id);
      out.kind = 'unconfirmed';
      return out;
    },
    /**
     * 16회차(사용자 결정 2): 다른 통로(SSH)가 거부한 대상을 같은 VM 의 게스트 작업 확인(ValidateCredentialsInGuest)이 받아들였다 — 계정은 맞다(확인 통함과 같은 뜻:
     * 근거 없음 · 끊김을 지우고 문을 엶). 결정이 걸려 있거나(확인 중 · 미룬 결정) 끊겼으면 그 결정에 맡긴다(아무것도 — 호출처가 그 vCenter 의 통함은 따로 넘긴다).
     * @returns {boolean} 계정 단위로 지웠나
     */
    verifiedOk(g) {
      if (g.state !== 'open' || g.cut || hasDue(g)) return false;
      clearNegative(g); g.opened = true; setOk(g, true);
      return true;
    },
    /**
     * 16회차(사용자 결정 2): 다른 통로의 거부 뒤 같은 VM 으로 확인 호출을 하나 더 보내도 상한 표가 깨지지 않나 — 그 확인이 거부되면 실패 로그온이 하나 는다.
     * 장부가 열려 있고(확인 중 · 미룬 결정 · 끊김 없음 · 그 vCenter 멈추지 않음) 안에 있는 대상이 모두 거부해도 문턱 안일 때만(계정: 거부 합 + 안 · vCenter: 그 vCenter 셈 + 그곳 안 —
     * 13회차 닫힌 줄의 '셈 + 안 < 3' 과 같은 셈법 · 이 대상은 이미 안에 있다).
     */
    roomForCheck(g, vcId) {
      if (g.state !== 'open' || g.cut || hasDue(g)) return false;
      const v = g.vcs.get(vcId);
      if (v?.stopped) return false;
      return g.consec + g.inflight <= ACCT_THRESHOLD && (v?.rej.n ?? 0) + (v?.inflight ?? 0) <= ACCT_THRESHOLD;
    },
    /** 그 vCenter 의 마지막 거부 문구(멈춤의 기록 사유). */
    msgAt(g, vcId) { return g.vcs.get(vcId)?.msg || ''; },
    /** 그 vCenter 에서 마지막으로 쓴 계정(원래 표기) — 디스크 기록 id 용. */
    credsAt(g, vcId) { return g.vcs.get(vcId)?.creds || g.D.get(vcId)?.creds || null; },
    /** 시험 전용 — 모든 장부를 비운다. */
    _clear() { books.clear(); },
    /** 시험 · 진단 — 장부 수. */
    _size() { return books.size; },
  };
  return book;
}

/**
 * 디스크 정지 기록이 '근거 없음' vCenter 정지(그 vCenter 만 · VC_ONLY_REASON)인가 — 못 읽음 정지(isUnreadStop)는 아니다.
 * 소비처: 주기 회차의 건너뜀 사유(R4-L8 'vc-nobasis') · 통하면 지우기(R4-B) · 계정 전체 식힘에서 빼기(diskTripAt).
 * @param {null|{reason?:string, attempts?:number, unread?:boolean}} rec
 */
export function isVcOnlyStop(rec) {
  return !!rec && rec.unread !== true && rec.attempts !== 0 && String(rec.reason || '').startsWith(VC_ONLY_REASON);
}

/** 디스크 정지 기록이 '판정 못 함'(tripRun) 기록인가 — 못 읽음 정지는 아니다(6회차 R5-L3). */
export function isUnconfirmedStop(rec) {
  return !!rec && rec.unread !== true && rec.attempts !== 0 && String(rec.reason || '').startsWith(UNCONFIRMED_REASON);
}

/* ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 * 10회차 D2(사용자 결정 '세 도구를 한 판정 코어로') — 세 도구가 **같은 계정 상태 기계 · 같은 디스크 기록 뜻**을 쓴다(예전 두 도구는 확인 없는 '연속 3회' 차단기로
 * 같은 기록(acct|<vCenter>|<계정>)을 써서 일부 VM 만 계정을 거부하는 환경에서 그 vCenter 의 OS 보안 주기 회차까지 무기한 멈췄다).
 *
 * 디스크 기록(계정 단위 · 그 vCenter 에서 쓴 원래 표기의 id — gpu/sshCollect.js guestAccountStopDev)의 갈래(acctStopKind):
 *   'vc-only'      VC_ONLY_REASON — 그 vCenter 에서 통한 적 없이 연속 3(다른 VM 은 맞을 수 있음)
 *   'unconfirmed'  UNCONFIRMED_REASON — 연속 거부 뒤 통했던 VM 으로 확인하지 못함 · 옛 판(10회차 전) 두 도구의 '게스트 계정 거부 연속 N회 — …'(확인한 적 없음)
 *   'account'      CONFIRMED_REASON(확인해도 거부) · NOBASIS_REASON(어디서도 통하지 않음 — vCenter 둘 이상) · 그 밖 모르는 글(보수적으로)
 * 12회차 R12-K2 — 기록 자리: 같은 vCenter 의 같은 이름 · 다른 암호(공용 root 와 VM 별 root)가 한 자리를 서로 덮어 '한 번 다시' 가 주기마다 되풀이됐다.
 *   이제 계정의 출처(resolveVmCreds source)가 VM 별('vm') · Windows 공용('vc-win')이면 id 뒤에 `|vm` · `|vc-win` 을 붙인 자리에 쓴다(공용 Linux 'vc' 는 예전 자리 그대로 —
 *   옛 기록을 그대로 읽는다). 읽기는 세 자리를 다 본다(같은 지문일 때만 보인다 — 옛 판이 예전 자리에 쓴 VM 별 계정의 기록도 읽는다). 기록 id 에 비밀번호 파생 값을 넣지 않는다.
 *   남는 갈래: 같은 이름의 VM 별 계정이 서로 다른 암호로 각각 VM 3대 이상에 있고 둘 다 통째로 거부되면 `|vm` 한 자리를 함께 쓴다(그 계정들의 VM 단위 정지가 대상을 다 덮으면 끝).
 * 주기 실행의 건너뜀(periodicVerdict — 사용자 결정 '다음 주기에 한 번 다시'):
 *   'account' → 건너뜀(수동 회복 · 계정을 고치면 자동 재개 — authGuard 규칙 2).
 *   'vc-only' · 'unconfirmed' → 멈춘 지 SOFT_RETRY_AFTER_MS(30분) 뒤 첫 주기 실행이 **한 번** 다시 시도(그 vCenter 는 첫 통함까지 한 번에 하나 — 줄). 다시 멈추면
 *   '다시 시도함' 표지(RETRY_SPENT_MARK)를 달고 그 뒤로는 수동 회복이다. 표지를 다는 것은 다시 시도가 다시 멈췄을 때뿐(주기 판단이 다시 시도로 들여보낸 실행 ·
 *   앞선 soft 기록이 식힘보다 오래됨 · 이미 표지 — 11회차 R11-L2). 확인된 끊김(account)을 soft 로 덮어 낮추지 않는다. 주기의 기록 판단은 **보기만**(peek — 11회차 R11-L1).
 * 계정 잠금 상한(자동 재시도 예외 1 — 사용자 결정): 다시 시도 한 번이 받는 추가 거부는 그 vCenter 에서 최대 3(줄 · 그 계정이 어디서도 통한 적 없으면 첫 거부에서 다시 멈춤 — 1).
 * 정지 기록 파일을 못 읽는 동안(가드의 unreadable)은 계정 기록을 보지 않는다 — VM 단위 기록의 탐침(authGuard 127회차 · 지문마다 한 대상)이 판정한다.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

/* ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * 11회차 R11-M1: 대상 준비의 세 완충을 세 도구가 같이 쓴다(도구마다 복제하지 않는다).
 *   ① vSphere 시스템 VM(vCLS)은 대상에서 뺀다 ② Windows VM 에 Linux 공용 계정을 쓰지 않는다 ③ vCenter 안 대상 차례를 실행마다 섞는다.
 * ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
/**
 * vSphere 가 관리하는 시스템 VM(vCLS — 고객이 로그온할 수 없다)인가. 판정은 `veeam/backupStatus.js isSystemVm` 의 이름 규칙과 같다(이름이 vCLS 로 시작 ·
 * 대소문자 무시 — 스냅샷 VM 에는 managedBy 칸이 없어 이름으로만 본다). (11회차: ossec/runner.js 에서 옮김 — 세 도구 공용)
 */
export const isSystemVm = (v) => /^vcls/i.test(String(v?.name || ''));
/**
 * 이 VM 에 쓸 게스트 계정 — resolveVmCreds 의 결과를 받아 Windows VM 에 Linux 공용 계정(source 'vc')이면 null(설계 6차 점검 — 그 계정으로 Windows 에 로그온하면
 * 실패 로그온만 쌓인다). 계정 이름이 없어도 null. VM 별 계정(source 'vm') · Windows 공용 계정(source 'vc-win')은 그대로.
 * @param {null|{username?:string, password?:string, source?:string}} cr @param {boolean} isWindows
 */
export function guestCredsOf(cr, isWindows) {
  return !cr?.username || (isWindows && cr.source === 'vc') ? null : cr;
}
/**
 * vCenter 안 대상 차례 섞기(Fisher–Yates · 제자리). rnd 는 [0, 1) — 시험이 고정한다(실행기 deps.random). 범위 밖 값은 가장자리로.
 * @template T @param {T[]} list @param {() => number} [rnd] @returns {T[]} 같은 배열
 */
export function shuffleTargets(list, rnd = Math.random) {
  if (!Array.isArray(list)) return list;
  for (let i = list.length - 1; i > 0; i -= 1) {
    const r = Number(rnd());
    const j = Math.min(i, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * (i + 1))));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
/**
 * 11회차 R11-L8: VM 단위 정지 기록(`vm|<vCenter>|<VM>` 등 — 그 VM · 그 계정)을 주기 실행이 보는 법 — 세 도구 공용.
 *   grant true(일꾼 — 게스트 작업 바로 앞): authStopFor — 정지 기록 파일을 못 읽는 동안 지문마다 한 대상이 탐침으로 지나간다(authGuard 127회차).
 *   grant false(대상 고르기): peekAuthStop — 탐침을 주지 않는다(고른 대상이 돌지 않으면 탐침 자리를 붙잡는다).
 * 돌려주는 값: null(정지 아님) · { unread: true }(못 읽음 정지 — 인증 실패가 아니다) · { unread: false, rec }(실제 정지). 가드가 던지면 못 읽음으로 본다.
 * @param {{authStopFor: Function, peekAuthStop: Function}} guard @param {{id: string, username?: string, password?: string}} dev @param {{grant?: boolean}} [o]
 */
export function vmStopOf(guard, dev, { grant = true } = {}) {
  let rec = null;
  try { rec = grant ? guard.authStopFor(dev) : guard.peekAuthStop(dev); } catch { return { unread: true }; }
  if (!rec) return null;
  return liveRec(rec) ? { unread: false, rec } : { unread: true };
}

/**
 * 2회차 R2-M4: 계정 문 · 장부 · 식힘(메모리)의 **계정 키** — 같은 AD 계정을 vCenter 마다 다른 표기로 넣어도(`CORP\svc` · `corp\svc` · `svc@corp.local`)
 * 한 계정으로 센다. 소문자 · `도메인\이름` 과 `이름@도메인` 은 이름 부분만. **게스트에 보내는 계정 · 디스크의 정지 기록 id 는 원래 표기 그대로**다.
 */
export function acctKeyUser(u) {
  let s = String(u ?? '').trim().toLowerCase();
  const bs = s.lastIndexOf('\\');
  if (bs >= 0) s = s.slice(bs + 1);
  const at = s.lastIndexOf('@');
  if (at > 0) s = s.slice(0, at);
  return s;
}
export const acctKeyOf = (creds) => crypto.createHash('sha256').update(`${acctKeyUser(creds?.username)}\u0000${creds?.password ?? ''}`).digest('hex');

/** 확인해도 거부(계정 전체 — 수동 회복). 사유 머리 — 옛 판이 쓴 글과 같다(디스크에 남은 기록을 같은 갈래로 읽는다). */
export const CONFIRMED_REASON = `게스트 계정 거부 연속 ${ACCT_THRESHOLD}회 · 이 회차에 통했던 VM 으로 확인해도 거부`;
/** 어디서도 통하지 않음(vCenter 둘 이상 · 계정 전체 — 수동 회복). 옛 판과 같은 글. */
export const NOBASIS_REASON = '게스트 계정 거부 — 이 회차에 어디서도 통하지 않음(vCenter 둘 이상)';
/** 옛 판(10회차 전) OS 판별 · 게스트 조사의 확인 없는 차단기 기록 — 'unconfirmed' 로 읽는다(확인한 적이 없다). */
const LEGACY_BREAKER_RE = /^게스트 계정 거부 연속 \d{1,3}회 — /;
/** soft 기록이 '다음 주기의 한 번 다시' 를 이미 썼다는 표지(사유 머리 바로 뒤 — 200자 자르기에 잘리지 않게). */
export const RETRY_SPENT_MARK = '(다시 시도해도 거부 — 수동 회복)';
/** 표기 장부가 남긴 기록의 표지 — 그 표기만의 사실이라, 같은 계정의 다른 표기가 통해도 지우지 않는다. */
export const OWN_MARK = '(이 계정 이름만)';
/** 거부하지 않은 표기에 남기는 무른 기록의 표지 — 같은 계정을 다른 이름으로 쓴 거부 때문에 쉰다(30분 뒤 한 번 다시). */
export const OTHER_MARK = '(같은 계정을 다른 이름으로 쓴 거부)';
export const isOwnStop = (rec) => String(rec?.reason || '').includes(OWN_MARK);
export const isOtherStop = (rec) => String(rec?.reason || '').includes(OTHER_MARK);
/** 계정 전체의 끊김(통했던 VM 으로 확인해도 거부) — 어느 표기든 다시 통하면 그 판정은 끝난 것이다(잠금이 풀림 · 같은 비밀번호로 되돌림). 확인하지 못한 계정 전체의 멈춤은 isSharedUnconfirmed. */
export const isConfirmedStop = (rec) => { const r = String(rec?.reason || ''); return r.startsWith(CONFIRMED_REASON) && !r.includes(OWN_MARK); };
/** 계정 장부가 '확인하지 못함' 으로 남긴 멈춤(그 표기만의 것 · 다른 표기 때문에 쉬는 것이 아님) — 계정의 일이었는지 그 표기의 일이었는지 모른다. */
export const isSharedUnconfirmed = (rec) => isUnconfirmedStop(rec) && !isOwnStop(rec) && !isOtherStop(rec);
/** soft 기록을 주기 실행이 다시 시도하기까지의 최소 시간 — 계정 식힘(CRED_COOLDOWN_MS)과 같다(주기가 짧은 도구가 곧바로 다시 두드리지 않게). */
export const CRED_COOLDOWN_MS = 30 * 60_000;
export const SOFT_RETRY_AFTER_MS = CRED_COOLDOWN_MS;
/** 12회차 C9: 화면 글이 식힘 길이를 박지 않게 — 두 도구의 건너뜀 응답에 싣는 값(분). */
export const COOL_MIN = Math.round(CRED_COOLDOWN_MS / 60_000);
const liveRec = (rec) => !!rec && rec.unread !== true && rec.attempts !== 0;
/** @returns {null|'vc-only'|'unconfirmed'|'account'} 못 읽음 정지 · 없음이면 null */
export function acctStopKind(rec) {
  if (!liveRec(rec)) return null;
  const r = String(rec.reason || '');
  if (r.startsWith(VC_ONLY_REASON)) return 'vc-only';
  if (r.startsWith(UNCONFIRMED_REASON) || LEGACY_BREAKER_RE.test(r)) return 'unconfirmed';
  return 'account';
}
export const isRetrySpent = (rec) => String(rec?.reason || '').includes(RETRY_SPENT_MARK);
/** 갈래 · 거부 문구 · 표지 → 디스크 기록 사유(200자 — authGuard 가 자른다). */
export function acctReason(kind, msg, spent = false, note = '') {
  const m = String(msg || '게스트 계정 거부').replace(/\s+/g, ' ').slice(0, 160);
  const mark = `${spent ? RETRY_SPENT_MARK : ''}${note}`;
  if (kind === 'vc-only') return `${VC_ONLY_REASON} ${ACCT_THRESHOLD}회${mark} — ${m}`;
  if (kind === 'unconfirmed') return `${UNCONFIRMED_REASON}${mark} — ${m}`;
  if (kind === 'confirmed') return `${CONFIRMED_REASON}${note} — ${m}`;
  return `${NOBASIS_REASON}${note} — ${m}`;
}
/**
 * 한 기록을 여러 표기의 작업에 나눠 쓰는 가드(게스트 조사의 작업 무리)가 **다른 표기의 작업**에 쓸 사유 — 표기 장부의 기록이면 없음(null) · 계정 장부의 멈춤 · 끊김이면 표지 없는 무른 기록
 * (그 표기는 아직 거부한 적이 없다 — 30분 뒤 한 번 볼 수 있다).
 */
export function otherSpellingReason(reason) {
  const r = String(reason || '');
  if (r.includes(OWN_MARK) || r.includes(OTHER_MARK)) return null;
  const t = r.replace(NOBASIS_REASON, '').replace(RETRY_SPENT_MARK, '');   // 머리 · 표지 안의 ' — ' 에서 자르지 않게
  const i = t.indexOf(' — ');
  return acctReason(acctStopKind({ reason: r }) === 'vc-only' ? 'vc-only' : 'unconfirmed', i < 0 ? '' : t.slice(i + 3), false, OTHER_MARK).slice(0, 200);
}
/**
 * 주기 실행이 계정 단위 기록 하나를 보고 할 일 — { skip, kind, retry, unread }.
 *  · 기록 없음 → 돈다 · 못 읽음 정지(unread) → 건너뜀(호출처는 결과를 넣지 않는다 — 인증 실패가 아니다)
 *  · account → 건너뜀 · soft(vc-only · unconfirmed) → 표지 없고 멈춘 지 30분 지났으면 한 번 다시(retry) · 그 밖 건너뜀
 * @param {null|object} rec  authStopFor 의 반환 @param {{ now: number }} o
 */
export function periodicVerdict(rec, { now }) {
  if (!rec) return { skip: false, kind: null, retry: false, unread: false };
  if (!liveRec(rec)) return { skip: true, kind: null, retry: false, unread: true };
  const kind = acctStopKind(rec);
  if (kind !== 'account' && !isRetrySpent(rec) && Number.isFinite(rec.at) && now - rec.at >= SOFT_RETRY_AFTER_MS) return { skip: false, kind, retry: true, unread: false };
  return { skip: true, kind, retry: false, unread: false };
}
/** 기록의 무게 — 확인된 끊김 > 다시 시도를 쓴 soft > soft > 없음 · 못 읽음(같은 무게면 늦은 것). 잠금 쪽으로 보수적. */
export function heavierRec(a, b) {
  const w = (r) => { const k = acctStopKind(r); return k === 'account' ? 3 : k ? (isRetrySpent(r) ? 2 : 1) : (r ? 0.5 : 0); };
  if (!a) return b || null;
  if (!b) return a;
  return w(b) > w(a) || (w(b) === w(a) && Number(b.at) > Number(a.at)) ? b : a;
}

/**
 * R12-K2: 출처별 기록 자리 — 공용 Linux('vc' · 출처 없음)는 예전 자리 · VM 별 · Windows 공용은 뒤에 출처를 붙인다(비밀번호 파생 값 없음).
 * 13회차(사용자 결정 1): 심층 검색에 손으로 넣은 계정('input')도 제 자리 — 같은 이름 · 다른 암호의 공용 계정 기록을 덮지 않는다(같은 지문이면 세 도구가 읽는다).
 */
export const SLOT_SOURCES = Object.freeze(['vm', 'vc-win', 'input']);
/** 17회차(R16-M2 ②): 저장 계정 출처(resolveVmCreds) — 이 출처의 확인 후보만 '지금 저장 계정' 과 대조한다. */
const STORED_SOURCES = new Set(['vm', 'vc', 'vc-win']);
export const slotIdOf = (baseId, source) => (SLOT_SOURCES.includes(source) ? `${baseId}|${source}` : String(baseId));
/**
 * 17회차(반증 R16-L6 — 14회차 #5 · 13회차 방향 '기록 id 에 비밀번호 파생 값 없이 키마다 자리를 가른다'): 같은 자리(같은 vCenter · 같은 이름 · 같은 출처)를 서로 다른 키
 *   (같은 이름 · 다른 암호 — pwrotate 의 '단일 비밀번호' 회차를 값을 바꿔 두 번 돌린 VM 별 계정 등)가 쓰면 한 기록을 서로 덮어 주기마다 거부 1씩 되풀이했다(재현 samename A1/B1 ×6).
 *   이제 자리마다 갈래 자리 SLOT_ALTS 개 — 첫째는 예전 자리 그대로 · 둘째부터 `<자리>|#2` …. 번호는 **그 키가 그 자리에 처음 쓴 차례**(이 프로세스 메모리 slotOwners)다.
 *   읽기는 갈래 모두(같은 지문일 때만 보인다 — 재시작 뒤에도 제 기록은 찾는다). 남는 갈래: 재시작 뒤 아직 쓰지 않은 키는 어느 갈래가 다른 키의 것인지 모른다 —
 *   그 키의 첫 쓰기가 다른 키의 기록이 있는 첫 자리를 한 번 덮을 수 있다(재시작마다 한 번 · 그 뒤로는 갈린다). 갈래가 모두 다른 키의 것이면 첫 자리를 덮는다(예전 동작).
 */
export const SLOT_ALTS = 4;
export const slotAltId = (id, i) => (i <= 0 ? String(id) : `${id}|#${i + 1}`);
const slotOwners = new Map();   // `${가드 번호}\u0000${자리 id}` → 계정 키[](갈래 번호 → 그 갈래를 쓴 키)
const SLOT_OWNERS_MAX = 16_384;
/** 그 자리의 갈래 id 모두(첫째 = 예전 자리). */
const altIdsOf = (id) => Array.from({ length: SLOT_ALTS }, (_, i) => slotAltId(id, i));
/**
 * 13회차 R13-L4: 그 vCenter · 그 계정의 **보이는** 계정 단위 기록(자리 모두 — 같은 지문일 때만 보인다) 가운데 가장 무거운 것. 장부 손잡이와 실행기의 차례 열쇠가 같이 쓴다
 * (예전 실행기는 기본 자리만 봐서 VM 별 · Windows 공용 계정의 기록을 놓쳤다). 가드가 던지면 그 자리는 없는 것으로. 17회차: 자리마다 갈래 자리(slotAltId)도 본다.
 * @param {{peekAuthStop: Function}} guard @param {(vcId: string, creds: object) => {id: string}} baseStopDev @returns {{ id: string, rec: object }[]}
 */
export function visibleAcctStops(guard, baseStopDev, vcId, creds) {
  const d = baseStopDev(vcId, creds);
  const out = [];
  for (const id0 of [d.id, ...SLOT_SOURCES.map((s) => slotIdOf(d.id, s))]) {
    for (const id of altIdsOf(id0)) {
      let rec = null;
      try { rec = guard.peekAuthStop({ ...d, id }); } catch { rec = null; }
      if (rec) out.push({ id, rec });
    }
  }
  return out;
}
/**
 * 17회차(R16-L6): 그 키가 쓸 갈래 자리 — ① 그 키의 기록이 이미 보이는 갈래 ② 이 프로세스에서 그 키가 맡은 갈래 ③ 아무 키도 맡지 않은 첫 갈래(맡는다) ④ 모두 맡겨졌으면 첫 자리.
 * @param {object} guard @param {number} gid 가드 번호 @param {{id: string}} dev 출처 자리 dev @param {string} k 계정 키 @returns {string} 쓸 id
 */
function slotWriteId(guard, gid, dev, k) {
  const ids = altIdsOf(dev.id);
  for (const id of ids) { let rec = null; try { rec = guard.peekAuthStop({ ...dev, id }); } catch { rec = null; } if (rec && rec.unread !== true) return id; }
  const mk = `${gid}\u0000${dev.id}`;
  let owners = slotOwners.get(mk);
  if (!owners) {
    if (slotOwners.size >= SLOT_OWNERS_MAX) slotOwners.delete(slotOwners.keys().next().value);
    owners = []; slotOwners.set(mk, owners);
  }
  const mine = owners.indexOf(k);
  if (mine >= 0) return ids[mine];
  for (let i = 0; i < SLOT_ALTS; i += 1) if (owners[i] == null) { owners[i] = k; return ids[i]; }
  return ids[0];
}
/** 17회차(R16-L6): 그 키가 그 갈래를 지웠다(통함) — 그 갈래를 놓는다(다른 키가 쓸 수 있게). id 는 갈래 id. */
function slotRelease(gid, id, k) {
  const s = String(id);
  const at = s.lastIndexOf('|#');
  const n = at >= 0 ? Number(s.slice(at + 2)) : NaN;
  const alt = Number.isInteger(n) && n >= 2 && n <= SLOT_ALTS && slotAltId(s.slice(0, at), n - 1) === s;
  const owners = slotOwners.get(`${gid}\u0000${alt ? s.slice(0, at) : s}`);
  const i = alt ? n - 1 : 0;
  if (owners && owners[i] === k) owners[i] = null;
}
/** 위의 가장 무거운 기록(없으면 null). */
export const peekAcctStop = (guard, baseStopDev, vcId, creds) => visibleAcctStops(guard, baseStopDev, vcId, creds).reduce((a, x) => heavierRec(a, x.rec), null);

/* 포탈 전체 장부 · 메모리 식힘(세 도구 공용 · 이 프로세스). 계정 키 → 끊긴 시각 · `계정 키|vCenter` → 그 vCenter 만 멈춘 시각. */
const LEDGER = createAcctBook({ concurrency: Infinity, narrowOnReject: false });
const credTrips = new Map();
const vcTrips = new Map();
/** 메모리 식힘 상한 — 넘으면 식힘이 끝난(30분 지난) 것부터 · 그래도 넘으면 가장 오래된 것을 덜어낸다(식힘은 디스크 기록의 시각도 본다 — blockedWhy · diskTripAt). */
export const TRIPS_MAX = 4_096;
export function boundedTripPut(map, key, at, max = TRIPS_MAX) {
  map.delete(key); map.set(key, at);
  if (map.size <= max) return;
  for (const [k2, x] of map) { if (map.size <= max) break; if (!(Math.abs(at - x) < CRED_COOLDOWN_MS)) map.delete(k2); }
  while (map.size > max) map.delete(map.keys().next().value);
}
let runSeq = 0;
/** 기록 이름공간(가드)마다 번호 — 같은 끊김을 같은 자리에 두 번 쓰지 않게 · 관리자 해제 판정(같은 가드의 기록만 본다). */
const guardIds = new WeakMap();
const gidOf = (guard) => { let x = guardIds.get(guard); if (!x) { x = nextId(); guardIds.set(guard, x); } return x; };
/** 시험 전용. */
export function _resetAcctMemoryForTest() { credTrips.clear(); vcTrips.clear(); LEDGER._clear(); slotOwners.clear(); }
/**
 * 그 표기만 거부가 이어지고 있나(표기 장부의 거부가 문턱에 닿음 · 끊김) — 같은 계정을 다른 표기로 쓰는 작업이 통했다고 그 표기의 정지까지 풀어 주면 틀린 표기가 같은 VM 을 끝없이 다시
 * 두드린다(게스트 조사의 작업 무리가 묻는다). 이 프로세스의 기억이다 — 표기가 하나뿐이거나 모르면 아니오.
 * now 를 주면 '한 번 다시' 를 아직 쓰지 않은 표기는 마지막 거부 뒤 30분까지만 예(VM 단위 정지 — 그 뒤에는 풀어 주어 그 한 번을 볼 수 있게).
 */
export function spellingHeld(creds, now = null) {
  const o = LEDGER.peek(acctKeyOf(creds))?.own.get(spellOf(creds));
  if (!o || (o.consec < ACCT_THRESHOLD && !o.cut)) return false;
  return now == null || o.consec > ACCT_THRESHOLD || !!o.cut?.hard || now - o.rejAt < CRED_COOLDOWN_MS;
}
/** 이 프로세스의 장부가 그 표기를 본 적 없나 — 재시작 뒤에는 디스크 기록만 남아 있어 그 정지가 그 표기만의 일인지 알 수 없다. */
export const spellingUnseen = (creds) => !LEDGER.peek(acctKeyOf(creds))?.sps.has(spellOf(creds));
/** 이 프로세스에서 그 표기가 그 vCenter 에서 통한 적 있나 — 틀린 표기면 있을 수 없다(표기가 하나뿐이거나 모르면 아니오). */
export const spellingPassed = (creds, vcId) => Number.isFinite(LEDGER.peek(acctKeyOf(creds))?.own.get(spellOf(creds))?.vcs.get(vcId)?.okAt);
/** 시험 · 진단 — 그 계정의 장부(없으면 null · 만들지 않는다). */
export function _ledgerOfForTest(creds) { return LEDGER.peek(acctKeyOf(creds)); }
/** 시험 · 진단 — 그 계정의 그 표기 장부(표기가 하나뿐이면 없음 = null). */
export function _ownLedgerForTest(creds) { return LEDGER.peek(acctKeyOf(creds))?.own.get(spellOf(creds)) || null; }
/** 시험 · 진단 — 메모리 크기. */
export function _acctMemSizesForTest() { return { ledgers: LEDGER._size(), credTrips: credTrips.size, vcTrips: vcTrips.size }; }

/**
 * 한 실행의 계정 판단 — 포탈 전체 장부(LEDGER)에 붙는 손잡이(머리말). 실행기는 대상마다:
 *   g = gateOf(creds) → release = await acquire(g, vcId) → (주기면) periodic(vcId, creds) → blockedWhy(g, vcId, creds) → gen0 = begin(g, vcId, creds, vmId) →
 *   통함: succeed(g, vcId, gen0, creds, good) · 거부: await reject(g, vcId, msg, vmId) · 그 밖: 아무것도 → finally: await end(g, vcId) → release()
 *   실행이 끝나면 **close()**(finally) — 장부에서 떨어진다(마지막이면 마당 끝).
 * @param {object} o
 * @param {number} o.concurrency  이 실행의 같은 계정 동시 수(실행 문 — 그 실행에서 거부가 나면 1)
 * @param {object} o.guard  authGuard — markAuthStopped · clearAuthStop · peekAuthStop · authStopFor · unreadable · (있으면) clearOthers(id, 통한 계정)
 * @param {(vcId: string, creds: object) => {id: string, username?: string, password?: string}} o.stopDev  계정 단위 기록의 dev(기본 자리 — 출처 자리는 여기서 붙인다)
 * @param {(session: object, moref: string, creds: object, opts?: object) => Promise<unknown>} o.validate  계정 확인(ValidateCredentialsInGuest) — 거부면 e.guestAuth
 * @param {(vcId: string) => object|null} [o.sessionOf]  이 실행의 살아 있는 vCenter 세션(확인 호출 — 장부가 붙은 실행 모두에서 찾는다)
 * @param {(vcId: string) => object|null} [o.managersOf]  그 vCenter 의 게스트 작업 관리자 참조(authManager — 확인 호출에 넘김 · L5)
 * @param {null|((vcId: string) => Promise<null|{session: object, managers?: object}>)} [o.relogin]  세션이 닫힌 vCenter 에 확인용으로 다시 로그인(makeVcRelogin — 세 도구 모두 · R12-M2)
 * @param {number} [o.reloginMax]  확인 한 번의 다시 로그인 상한
 * @param {() => boolean} [o.canCall]  이 실행이 확인 호출을 보내도 되나(멈춘 회차 · 길 바뀜이면 false — 그러면 붙은 다른 실행이 보낸다)
 * @param {Map<string, Map<string, object>>} [o.planned]  계정 키 → (vCenter → 그 vCenter 에서 쓸 계정) — 계정 전체 끊김을 남길 vCenter(D5)
 * @param {string[]} [o.regIds]  계정 식힘(디스크)을 볼 vCenter id(등록부 전체)
 * @param {boolean} [o.manual]  수동 실행인가(식힘이 지난 굳은 끊김을 한 번 시도할 수 있다 — authGuard 규칙 3 · 주기는 건너뛴다)
 * @param {() => number} [o.now]
 * @param {{ onCheck?: () => void, onCut?: (kind: string, vcId: string, k: string, o: {own: boolean}) => void, onVcStop?: (vcId: string, k: string, o: {own: boolean}) => void }} [o.hooks]
 *   own — 이 실행의 거부가 그 결정의 근거에 들었나(화면 글 — R12-L1)
 * @param {null|((x: {vcId: string, vmId: string, moref?: string, creds?: object}) => null|undefined|{username: string, password?: string})} [o.credsOf]
 *   17회차(R16-M2 ②): 그 VM 의 **지금 저장 계정**(모르면 null · undefined) — 확인 고리가 저장 계정 출처('vm' · 'vc' · 'vc-win')의 후보를 고를 때 그 키가 장부 키와 다르면 건너뛰고 뺀다.
 *   장부에 붙은 실행 가운데 하나라도 넘기면 쓴다(선택 — 넘기지 않는 도구는 예전과 같다).
 */
export function createAcctRun({ concurrency, guard, stopDev: baseStopDev, validate, sessionOf = () => null, managersOf = () => null, relogin = null, reloginMax = 2, canCall = () => true, planned = null, regIds = [], now = () => Date.now(), hooks = {}, manual = false, credsOf = null }) {
  const N = Math.max(1, Number(concurrency) || 1);
  /** 그 vCenter · 그 계정의 기록 자리(쓰기) — R12-K2 출처 자리. */
  const stopDev = (vcId, creds) => { const d = baseStopDev(vcId, creds); return { ...d, id: slotIdOf(d.id, creds?.source) }; };
  /** 그 계정의 보이는 기록(자리 모두 — 같은 지문일 때만 보인다) — [{ id, rec }] · 판정은 visibleAcctStops 하나(R13-L4). */
  const visible = (vcId, creds) => visibleAcctStops(guard, baseStopDev, vcId, creds);
  const peekKey = (vcId, creds) => visible(vcId, creds).reduce((a, x) => heavierRec(a, x.rec), null);
  const wk = (ad, creds) => `${ad.id}\u0000${spellOf(creds)}`;
  const written = new Map();   // 이 실행에서 쓴 soft 기록(id · 표기) → 표지를 달았나(같은 실행 안의 두 번째 쓰기는 다시 시도로 세지 않는다)
  const retried = new Set();   // 11회차 R11-L6: 이 실행이 다시 시도로 **실제로 시작한** vCenter(노트)
  const retryKeys = new Set(); // 주기 · 수동 판단이 다시 시도로 들여보낸 `계정 키 · 표기|vCenter`(이 실행)
  const pk = (k, vcId) => `${k}|${vcId}`;
  const rk = (creds, vcId) => pk(ownKeyOf(acctKeyOf(creds), spellOf(creds)), vcId);
  const handles = new Map();   // 계정 키 · 표기 → 이 실행의 손잡이 { k, sp, L — 계정 장부, O — 그 표기의 장부(표기가 하나뿐이면 없음), door — 실행 문(계정 키 하나에 하나) }
  const doors = new Map();
  const R = {
    id: (runSeq += 1), manual: !!manual, closed: false, planned, hooks,
    sessionOf, managersOf, relogin, reloginMax, canCall, validate, credsOf: typeof credsOf === 'function' ? credsOf : null,
    seenCuts: new Set(), ownCuts: new Set(),
    /** 13회차 R13-L3: 이 실행이 붙어 있을 때 본 vCenter 멈춤(`계정 키|vCenter` → { own, at }) — 다른 실행이 그 멈춤을 다시 열어도 이 실행이 끝날 때까지 막는다(불변식 9). */
    stopSeen: new Map(),
    rejK: new Map(), rejKV: new Map(), touched: new Map(), disk: new Map() /* 계정 키 → (원래 표기 → 디스크 계정 식힘 시각) */,
    /** 깨끗한 통함 · 확인 통함 — 이 실행의 그 키 문을 다시 넓힌다. */
    onClean(k) { const d = doors.get(k); if (d) { d.narrow = false; pumpDoor(d); } },
    /** 결정 알림(이 실행이 붙어 있을 때 난 끊김 · 멈춤) — 이 실행이 끝날 때까지 막는다. */
    onCutNote(g, cut, vcId) {
      if (!g.runs.has(R)) return;
      R.seenCuts.add(cut.id);
      const own = (R.rejK.get(g.k) || 0) > 0;
      if (own) R.ownCuts.add(cut.id);
      if (g.main?.state !== 'tripped') hooks.onCut?.(cut.kind, vcId, g.acct, { own });   // 계정 장부가 이미 알린 끊김을 두 번 알리지 않는다
    },
    onStopNote(g, vcId, at) {
      if (!g.runs.has(R)) return;
      const own = (R.rejKV.get(pk(g.k, vcId)) || 0) > 0;
      R.stopSeen.set(pk(g.k, vcId), { own, at });
      const mine = R.touched.get(g.k)?.has(vcId) || !!R.planned?.get(g.acct)?.has(vcId);
      if (mine && !g.main?.vcs.get(vcId)?.stopped && g.main?.state !== 'tripped') hooks.onVcStop?.(vcId, g.acct, { own });
    },
    wr: null,
  };
  /* 실행 문(계정 키마다 — 표기를 합쳐 이 실행의 동시 수 · 그 실행에서 거부가 나면 1) */
  const pumpDoor = (d) => { const lim = d.narrow ? 1 : N; while (d.waiters.length && d.active < lim) { d.active += 1; d.waiters.shift()(); } };
  const takeDoor = (d) => new Promise((res) => { d.waiters.push(res); pumpDoor(d); })
    .then(() => { let done = false; return () => { if (done) return; done = true; d.active = Math.max(0, d.active - 1); pumpDoor(d); }; });
  const handleOf = (creds) => {
    const k = acctKeyOf(creds); const sp = spellOf(creds); const hk = ownKeyOf(k, sp);
    let h = handles.get(hk);
    if (!h) {
      const L = LEDGER.of(k);
      let door = doors.get(k); if (!door) { door = { active: 0, waiters: [], narrow: false }; doors.set(k, door); }
      h = { k, sp, L, door, get O() { return L.own.get(sp) || null; } };
      handles.set(hk, h);
      LEDGER.seen(L, sp);
      if (!R.closed) { LEDGER.attach(L, R); if (h.O) LEDGER.attach(h.O, R); }
    }
    return h;
  };
  /** 그 손잡이의 장부들 — 계정 장부 · (표기가 둘 이상이면) 그 표기의 장부. */
  const books = (h) => (h.O ? [h.L, h.O] : [h.L]);
  /**
   * 그 soft 기록 쓰기가 '다시 시도가 다시 멈춤'(표지)인가 — 11회차 R11-L2: 다시 시도로 들여보낸 실행(retryKeys) · 앞선 soft 기록이 식힘보다 오래됨 · 앞선 기록에 이미 표지.
   * 같은 실행 안의 두 번째 쓰기는 첫 쓰기와 같은 값(written).
   */
  const spentOf = (ad, prev, vcId, creds) => {
    if (written.has(wk(ad, creds))) return written.get(wk(ad, creds));
    const prevKind = acctStopKind(prev);
    if (prevKind !== 'vc-only' && prevKind !== 'unconfirmed') return false;
    const old = Number.isFinite(prev.at) && now() - prev.at >= SOFT_RETRY_AFTER_MS;
    return isRetrySpent(prev) || old || retryKeys.has(rk(creds, vcId));
  };
  /**
   * 계정 단위 기록 쓰기 — kind: 'vc-only' | 'unconfirmed' | 'confirmed' | 'nobasis'. 장부가 이 실행을 기록 쓰기로 부른다(실행이 끝난 뒤에도 — 이 도구의 가드 · 자리).
   * o.spent — 표지를 단다(13회차 R13-M2: 다시 연 무른 끊김이 또 판정 못 함 — 이 실행의 다시 시도 판단과 무관하게 사실이 '다시 시도해도 거부').
   * o.own — 표기 장부의 기록(OWN_MARK) · o.other — 거부하지 않은 표기에 남기는 무른 기록(OTHER_MARK · 이미 있는 기록은 건드리지 않는다).
   */
  const reasonOf = (ad, prev, vcId, creds, kind, msg, o) => {
    const soft = kind === 'vc-only' || kind === 'unconfirmed';
    if (o.other) return liveRec(prev) ? null : acctReason(kind, msg, false, OTHER_MARK);
    if (soft && acctStopKind(prev) === 'account') return o.own ? null : String(prev.reason || acctReason(kind, msg));   // 확인된 끊김을 낮추지 않는다(시각만 새로)
    const spent = soft && (o.spent === true || spentOf(ad, prev, vcId, creds));
    if (soft) written.set(wk(ad, creds), spent);
    return acctReason(kind, msg, spent, o.own ? OWN_MARK : '');
  };
  const record = (vcId, creds, kind, msg, o = {}) => {
    if (!creds) return;
    const ad = stopDev(vcId, creds);
    ad.id = slotWriteId(guard, gidOf(guard), { ...ad }, acctKeyOf(creds));   // 17회차 R16-L6: 키마다 갈래 자리(stopDev 는 새 객체) · 병합: 표지(표기 장부)는 그 갈래에 그대로
    const text = reasonOf(ad, peekKey(vcId, creds), vcId, creds, kind, msg, o);
    if (text) guard.markAuthStopped(ad.id, ad, text.slice(0, 200));
  };
  R.wr = { fn: record, gid: gidOf(guard) };
  /** 붙은 실행들에 결정을 알린다. */
  const noteCut = (g, vcId) => { for (const r of [...g.runs]) r.onCutNote(g, g.cut, vcId); };
  const noteStop = (g, vcId) => { const v = g.vcs.get(vcId); if (!v) return; for (const r of [...g.runs]) r.onStopNote(g, vcId, v.stopAt); };
  const noteClean = (g) => { if (!g.main) for (const r of [...g.runs]) r.onClean(g.k); };
  /** 굳은 끊김의 기록 — 아직 남기지 않은 (도구 · vCenter · 출처 자리)에 한 번(D5 · 늦게 든 vCenter 포함). 그때 쓴 계정(원래 표기)을 함께 둔다(R13-L1). */
  const cutKey = (gid, vcId, creds) => `${gid}\u0000${vcId}\u0000${slotIdOf('', creds?.source)}\u0000${spellOf(creds)}`;
  const recordCut = (g, wr, vcId, creds, msg) => {
    const cut = g.cut;
    if (!cut || !wr || !creds) return;
    const key = cutKey(wr.gid, vcId, creds);
    if (cut.recorded.has(key)) return;
    cut.recorded.set(key, creds);
    // 거부하지 않은 표기에는 무른 기록만 — 그 표기는 30분 뒤 한 번 볼 수 있다(그때도 거부면 by 에 들어 굳은 기록이 된다)
    const held = LEDGER.holds(cut, spellOf(creds)) || (!cut.hard && !!g.main);
    try { wr.fn(vcId, creds, held ? cut.kind : 'unconfirmed', msg, held ? { spent: !!cut.spent, own: !!g.main } : { other: true }); } catch { /* 기록 실패가 판정을 막지 않는다 */ }
  };
  /**
   * 13회차 R13-L2: 그 vCenter 에 기록을 쓸 곳 — 그 vCenter 를 시도한 실행들의 기록 쓰기(가드마다 하나 · 마당 안 v.wrs + 이어진 근거 없음 b.wrs).
   * 예전에는 마지막에 시작한 실행 하나의 이름공간에만 써, 같은 계정 키를 쓰는 다른 이름공간(작업 계정 무리)의 도구가 식힘 뒤 기록 없이 다시 시도했다.
   */
  const writersOf = (g, id) => {
    const m = new Map();
    for (const src of [g.D.get(id)?.wrs, g.vcs.get(id)?.wrs]) for (const [gid, x] of src || []) m.set(gid, x);
    return [...m.values()];
  };
  /** 기록 쓰기마다 쓴다(없으면 이 실행 — 그 vCenter 에서 쓴 계정으로). sps — 거부한 표기(그 표기로 쓴 기록 쓰기만 — 거부하지 않은 표기의 자리에 거부 기록을 남기지 않는다). */
  const writeAll = (g, id, kind, msg, sps) => {
    const all = writersOf(g, id);
    const ws = all.filter((x) => sps.has(spellOf(x.creds)));
    const fallback = g.vcs.get(id)?.creds || LEDGER.credsAt(g, id);
    for (const x of all.length ? ws : [{ wr: R.wr, creds: fallback }]) { try { x.wr.fn(id, x.creds || fallback, kind, msg, { own: !!g.main }); } catch { /* 기록 실패가 판정을 막지 않는다 */ } }
  };
  /** 계정 전체 끊김 — 이 마당에서 시도한 vCenter + 이어진 근거 없음의 vCenter + 붙은 실행마다 그 키로 돌 예정이던 vCenter(D5). 이름공간마다(R13-L2). */
  const tripAll = (g, vcIds, msg, vcId) => {
    boundedTripPut(credTrips, g.k, g.cut.at);
    for (const id of vcIds || []) {
      const ws = writersOf(g, id);
      const fallback = g.vcs.get(id)?.creds || g.D.get(id)?.creds;
      for (const x of ws.length ? ws : [{ wr: R.wr, creds: fallback }]) recordCut(g, x.wr, id, x.creds || fallback, msg);
    }
    for (const r of [...g.runs]) for (const [id, c] of r.planned?.get(g.acct) || []) if (!g.main || spellOf(c) === g.sp) recordCut(g, r.wr, id, c, msg);
    noteCut(g, vcId);
  };
  /** 이번만 끊음(판정 못 함) — 6회차 R5-L3: 기록은 계정 단위 꼴(계정 식힘 · 세대 규칙) · 6시간 안에 통하지 않은 vCenter 에만(첫 번) · 화면 사유는 사실대로(unconfirmed). */
  const tripRun = (g, ids, msg, vcId, sps) => {
    boundedTripPut(credTrips, g.k, g.cut.at);
    for (const id of ids) writeAll(g, id, 'unconfirmed', msg, sps);
    noteCut(g, vcId);
  };
  const stopVcs = (g, ids) => {
    for (const id of ids || []) {
      const v = g.vcs.get(id);
      boundedTripPut(vcTrips, pk(g.k, id), v?.stopAt ?? now());
      writeAll(g, id, 'vc-only', LEDGER.msgAt(g, id), v?.rej.sps || new Set());
      noteStop(g, id);
    }
  };
  /** 확인할 vCenter 의 세션 — 붙은 실행들 가운데 살아 있는 세션을 가진 실행. */
  const liveSession = (g, vcId) => { for (const r of [...(g.main || g).runs]) { let s = null; try { s = r.sessionOf(vcId); } catch { s = null; } if (s) return { s, mg: (() => { try { return r.managersOf(vcId); } catch { return null; } })() }; } return null; };
  /**
   * 확인 고리 — 계정 확인(act.confirm)과 vCenter 확인(act.vcCheck)을 한 번에(상태 'confirming' · 장부 문 1 · 끝나면 checksDone).
   * 세션은 장부에 붙은 **실행들의 세션 공급자**에서 찾고, 없으면 확인을 보내는 실행의 다시 로그인으로(R12-M2 — 고리 한 번에 reloginMax 번까지 · 끝나면 로그아웃).
   * 멈춘 실행이면 붙은 다른 실행이 보낸다 · 보낼 실행이 없으면 판정 못 함.
   *
   * 계정 확인(13회차 R13-M1): 후보는 '통했고 그 뒤 거부하지 않은 VM' · 거부가 없던 vCenter 의 후보부터(LEDGER.candidates). 확인 호출은 CONFIRM_TRIES 번까지(다른 표기의 후보만 거부했으면 한 번 더 — 머리말 '표기').
   *   통함 → 계정은 맞다. 거부가 없던 vCenter 의 후보가 거부 → 계정 전체(confirmed). 거부가 난 vCenter 의 후보가 거부 → 그것만으로는 그 vCenter 의 일일 수 있다:
   *   다른 vCenter 의 후보가 있으면 그것을 보고(둘째 vCenter 도 거부 → confirmed) · 그 계정의 후보가 그 vCenter 들에만 있으면(비교할 곳이 없음) confirmed ·
   *   다른 후보가 있었는데 판정하지 못했으면 판정 못 함(+ 그 vCenter 는 멈춤).
   * vCenter 확인(settle 의 vcCheck — 6시간 안에 통한 후보가 있는 vCenter 의 마지막 통함 뒤 서로 다른 VM 셋): 그 vCenter 의 후보로 — 통함 → 그 vCenter 는 맞다(일부 VM 만 다름) ·
   *   거부 · 판정 못 함 · 후보 없음 → 그 vCenter 만 멈춤. 계정이 끊기면 vCenter 확인은 하지 않는다.
   * 확인 호출의 거부도 실패 로그온이다(상한 표의 '+ 확인').
   */
  const runChecks = async (g, vcId, act) => {
    const temp = new Map();
    let logins = 0;
    const runs = [...g.runs];
    const can = (r) => { try { return !!r.canCall(); } catch { return false; } };
    const exec = can(R) ? R : (runs.find((r) => can(r)) || null);
    const tried = new Map();   // 후보 → 결과
    /** 후보 하나 — 'ok' | 'rejected' | 'unknown' | 'skip'(세션을 얻지 못함) | 'stop'(보낼 실행이 없음 · 멈춤) */
    const tryOne = async (x) => {
      if (!exec || !can(exec)) return 'stop';
      const ls = liveSession(g, x.vcId);
      let sc = ls?.s || null; let mg = ls?.mg || null;
      if (!sc) {
        if (!temp.has(x.vcId)) {
          let r = null;
          const rl = exec.relogin || runs.find((q) => typeof q.relogin === 'function')?.relogin || null;
          if (rl && logins < exec.reloginMax) { logins += 1; try { r = await rl(x.vcId); } catch { r = null; } }
          temp.set(x.vcId, r);
        }
        const r = temp.get(x.vcId);
        if (!r?.session) return 'skip';
        sc = r.session; mg = r.managers || null;
      }
      if (!can(exec)) return 'stop';   // 다시 로그인을 기다리는 사이 멈춘 실행은 확인 호출을 보내지 않는다(5회차 R4-L3 · 변이 Mu12)
      exec.hooks?.onCheck?.();
      let res;
      try {
        const p = exec.validate(sc, x.moref, x.creds, mg?.authManager ? { authManager: mg.authManager } : undefined);
        if (typeof sc.holdLogout === 'function') sc.holdLogout(p);
        await p; res = 'ok';
      } catch (e) { res = e?.guestAuth === true ? 'rejected' : 'unknown'; }   // 게스트 계정 거부만 · 그 밖은 판정 못 함
      tried.set(x, res);
      LEDGER.validated(g, x, res);
      return res;
    };
    const rejVcs = new Set();   // 후보가 거부한 vCenter
    const vcOk = (id) => [...tried].some(([x, r]) => x.vcId === id && r === 'ok');
    /*
     * 17회차(반증 R16-M2 ② — 재현 rv §V5): 후보는 '통했고 그 뒤 거부하지 않은 VM' 인데, 저장 계정이 장부 밖에서 바뀐 VM(pwrotate credsync 가 VM 전용 칸으로 옮김)은
     *   이 키로 더는 로그온하지 않아 '거부가 없던 vCenter' 의 후보로 남았다 — 옛 비밀번호가 거부되면 맞는 계정이 포탈 전체에서 굳게 끊겼다(confirmed).
     *   붙은 실행의 credsOf 가 그 VM 의 지금 저장 계정을 알려 주면 그 키가 이 장부 키와 다를 때 후보에서 뺀다(저장 계정 출처의 후보만 — 손으로 넣은 계정 · 작업 계정은 저장 계정이 아니다).
     *   모르면(null · undefined · 던짐) 그대로 둔다.
     */
    const staleCand = (x) => {
      if (x?.vmId == null || !STORED_SOURCES.has(x.creds?.source)) return false;
      for (const r of runs) {
        if (!r.credsOf) continue;
        let cur = null;
        try { cur = r.credsOf({ vcId: x.vcId, vmId: x.vmId, moref: x.moref, creds: x.creds }); } catch { cur = null; }
        if (!cur?.username) continue;
        return acctKeyOf(cur) !== g.acct;   // 병합: 표기 장부의 k 는 '계정 키 + 표기' — 견주는 것은 계정 키(g.acct)
      }
      return false;
    };
    const live = (arr) => arr.filter((x) => { if (!staleCand(x)) return true; LEDGER.forget(g, x.vcId, x.vmId); return false; });
    let cutDone = false;
    try {
      if (act.confirm) {
        const dirty = new Set([...g.D].filter(([, b]) => b.n > 0).map(([id]) => id));   // 확인을 시작할 때 거부가 난 vCenter
        const list = live(LEDGER.candidates(g, vcId, (id) => !!liveSession(g, id), now(), { all: true }));
        // 표기: 확인의 거부는 그 표기에 대한 답이다 — 거부를 부른 표기의 답을 듣기 전에는 계정이 바뀌었다고 하지 않고, 통한 표기가 거부한 곳만 그 vCenter 의 일로 본다.
        // 거부를 부른 표기가 여럿이면 하나의 답으로 정한다(저마다 물으면 비밀번호가 정말 바뀐 흔한 때의 거부가 평균 5.3 → 6.7 로 는다 — 정한 것).
        const by = new Set(g.X); const blamed = (y) => by.has(y.sp);   // 이 확인을 부른(거부하던) 표기의 후보
        const rejBy = [];   // 확인의 거부 [vCenter, 표기]
        let verdict = 'unknown'; let n = 0; let rej = 0; let okSp = null;
        let rest = [...list];
        let open = false;   // 다른 표기의 후보만 거부했고 거부를 부른 표기의 답은 아직 없다 — 그때만 확인을 한 번 더 보낸다(확인의 거부는 그래도 CONFIRM_TRIES 까지)
        // 16회차(반증 R14-L1): 그 계정의 후보가 거부한 vCenter 에만 있으면(비교할 다른 vCenter 가 없음 — 계정 = vCenter 하나인 법인 계정) 맨 앞 후보 하나의 거부로
        //   계정 전체를 끊지 않고 **같은 vCenter 의 다음 후보를 한 번 더** 본다(CONFIRM_TRIES 안 — 상한 표의 '확인 ≤ 2' 그대로). 예전에는 맨 앞 후보가 그사이 바뀐 VM 이면
        //   멀쩡한 후보 둘을 보지 않고 굳은 끊김(confirmed — 수동 회복)이었다. 둘째 후보도 거부면 계정 전체 · 통하면 계정은 맞다(그 vCenter 도 맞다 — 아래 vCenter 확인이 멈추지 않음).
        //   병합(표기 장부): 위 '한 번 더'(open — 다른 표기의 후보만 거부)가 걸리지 않을 때만 쓴다(둘이 겹쳐 확인이 셋이 되지 않게) · 다음 후보는 거부를 부른 표기의 것을 먼저.
        const sameVcAgain = new Set();   // 같은 vCenter 의 다음 후보를 한 번 더 보기로 한 vCenter
        while (rest.length && n < CONFIRM_TRIES + (open && rej < CONFIRM_TRIES ? 1 : 0)) {
          const x = rest.shift();
          if (verdict !== 'rejected' && rejVcs.has(x.vcId) && !sameVcAgain.has(x.vcId)) continue;
          const r = await tryOne(x);
          if (r === 'stop') break;
          if (r === 'skip') continue;
          n += 1;
          if (r === 'ok') { verdict = 'ok'; okSp = x.sp; break; }
          if (r !== 'rejected') continue;
          rej += 1;
          if (!LEDGER.tells(g, x)) continue;   // 전부터 거부가 이어지던 표기 — 그 표기만 바뀐 것일 수 있다(계정 · vCenter 에 대해 말해 주는 것이 없다)
          rejVcs.add(x.vcId); rejBy.push([x.vcId, x.sp]);
          if (sameVcAgain.has(x.vcId)) { verdict = 'rejected'; break; }   // 16회차: 같은 vCenter 의 둘째 후보도 거부 → 계정 전체
          // 거부가 없던 vCenter 에서 거부 · 서로 다른 vCenter 둘에서 거부 · 그 계정의 후보가 거부한 vCenter 에만 있음(비교할 곳이 없음) → 계정의 근거
          if (dirty.has(x.vcId) && rejVcs.size < 2 && list.some((y) => !rejVcs.has(y.vcId))) {
            // 그 vCenter 만의 일인지 다른 vCenter 에서 본다 — 거부한 것이 다른 표기면 거부를 부른 표기의 후보부터(같은 거부 하나로 더 많이 안다)
            const first = blamed(x) ? [] : rest.filter((y) => blamed(y) && !rejVcs.has(y.vcId));
            if (first.length) { rest = [...first, ...rest.filter((y) => !first.includes(y))]; open = true; }
            continue;
          }
          const opens = !blamed(x) && list.some(blamed);
          // 16회차: 비교할 다른 vCenter 가 없다(거부가 난 vCenter 하나뿐) — 같은 vCenter 의 다음 후보가 있고 확인 자리가 남았으면 한 번 더(위 open 이 걸리면 그쪽이 한 번 더를 맡는다)
          if (!opens && verdict !== 'rejected' && dirty.has(x.vcId) && rejVcs.size < 2 && n < CONFIRM_TRIES) {
            const same = rest.filter((y) => y.vcId === x.vcId && !tried.has(y));
            const pick = same.find(blamed) || same[0];
            if (pick) { sameVcAgain.add(x.vcId); rest = [pick, ...rest.filter((y) => y !== pick)]; continue; }
          }
          // 거부한 것이 다른 표기면 그 표기만 조용히 바뀐 것일 수 있다 — 거부를 부른 표기의 후보가 있으면 그것까지 보고 정한다(재현: 맞는 표기가 다른 vCenter 에서까지 수동 회복 때까지 멈췄다). 표기가 하나면 여기서 끝난다.
          verdict = 'rejected'; open = opens;
          if (!open) break;
          rest = rest.filter(blamed);
        }
        // 끝내 답을 듣지 못했다(판정 못 함 · 세션 없음 · 거부를 둘 다 씀) — 30분 쉬었다 한 번 다시 본다(재현: 확인 한 번의 시간 초과로 맞는 표기가 수동 회복까지 0대)
        const unheard = open && verdict === 'rejected';
        if (unheard) verdict = 'unknown';
        if (verdict !== 'rejected') { rejVcs.clear(); for (const [id, sp] of rejBy) if (verdict === 'ok' ? sp === okSp : !unheard && by.has(sp)) rejVcs.add(id); }   // 그 vCenter 만 멈출 곳
        const msg = LEDGER.msgAt(g, vcId) || '게스트 계정 거부';
        const hold = act.vcCheck.length > 0;
        const x0 = new Set(g.X);
        const a = LEDGER.confirmed(g, verdict, now(), { hold, sps: rejBy.map(([, sp]) => sp) });
        if (verdict === 'ok') { credTrips.delete(g.k); noteClean(g); }
        else if (a.tripAll) { tripAll(g, a.tripAll, msg, vcId); cutDone = true; }
        else if (a.tripRun) { tripRun(g, a.tripRun, msg, vcId, x0); cutDone = true; }
      }
      if (cutDone || g.state === 'tripped') return;
      // vCenter 확인 — 계정 확인에서 후보가 거부한 vCenter 는 바로 멈춤 · 통한 vCenter 는 그대로 · 나머지는 그 vCenter 의 후보로
      for (const id of new Set([...act.vcCheck, ...rejVcs])) {
        if (g.state === 'tripped') break;
        let stop = rejVcs.has(id) && !vcOk(id);   // 16회차 R14-L1: 같은 vCenter 의 다음 후보가 받아들였으면 그 vCenter 는 맞다(일부 VM 만 다름)
        if (!stop && !vcOk(id)) {
          stop = true;
          let n = 0;
          for (const x of live(LEDGER.vcCandidates(g, id, now()))) {
            if (n >= CONFIRM_TRIES) break;
            if (tried.has(x)) continue;
            const r = await tryOne(x);
            if (r === 'stop') break;
            if (r === 'skip') continue;
            n += 1;
            if (r === 'ok') { stop = false; break; }
            if (r === 'rejected') break;
          }
          // 그 vCenter 의 후보가 받아들였다 — 그 vCenter 는 맞다(LEDGER.validated 가 그 셈을 지웠다) · 계정도 맞다(확인 통함과 같이 근거 없음을 지운다 — 문은 checksDone 이 연다)
          if (!stop) { LEDGER.confirmed(g, 'ok', now(), { hold: true }); credTrips.delete(g.k); noteClean(g); }
        }
        if (stop && LEDGER.vcCheckStop(g, id, now())) stopVcs(g, [id]);
      }
    } finally {
      for (const r of temp.values()) if (r?.session) await r.session.logout().catch(() => {});
      // 살아 있음: 확인을 마치지 못하고 빠져나왔어도(뜻밖의 오류) 셈이 찬 vCenter 는 멈춘다 — 닫힌 줄이 '셈 + 안 < 3' 을 기다리며 영영 서 있지 않게(보수 쪽 · 계정이 끊겼으면 아무것도)
      for (const id of act.vcCheck || []) if ((g.vcs.get(id)?.rej.n ?? 0) >= ACCT_THRESHOLD && LEDGER.vcCheckStop(g, id, now())) stopVcs(g, [id]);
      LEDGER.checksDone(g);
    }
  };
  const doActs = async (g, vcId, act, tail = false) => {
    stopVcs(g, act.vcStop);
    if (act.tripAll) tripAll(g, act.tripAll, LEDGER.msgAt(g, vcId), vcId);
    if (act.tripRun) tripRun(g, act.tripRun, LEDGER.msgAt(g, vcId), vcId, g.X);
    if (act.confirm || act.vcCheck?.length) await runChecks(g, vcId, act);
    if (tail && g.ownDue.size) await settleOwn(g);
  };
  /**
   * 표기 장부들의 미룬 결정 — 계정 장부가 판정을 마친 뒤. 계정이 끊겼으면 확인하지 않고 그 표기도 식힌다.
   * **대상이 끝날 때마다 · 내릴 것이 없을 때까지** 본다(살아 있음): 결정 하나의 확인을 기다리는 사이에 다른 결정이 미뤄지거나 · 그 표기의 장부가 그때 생길 수 있다. 한 번만 훑거나 표기 장부가 있던
   * 대상만 보면 닫힌 줄을 풀 사람이 없어 기다리는 대상이 영영 멈추고 그 도구의 실행이 끝나지 않는다(반증 4차 — 무작위 1,500장면에 10).
   */
  const settleOwn = async (L) => {
    for (;;) {
      const o = [...L.ownDue].find((x) => LEDGER.ownReady(x));
      if (!o) return;
      L.ownDue.delete(o);
      const id = o.lastVc;
      if (L.state === 'tripped') { LEDGER.settleQuiet(o, now()); boundedTripPut(credTrips, o.k, o.cut.at); noteCut(o, id); } else await doActs(o, id, LEDGER.settle(o, now()));
    }
  };
  /** 디스크 계정 식힘 — 등록부의 vCenter 마다 계정 기록(그 vCenter 만의 vc-only 는 빼고 · 세 자리)의 가장 늦은 시각. 못 읽음은 끊김으로 세지 않는다. */
  const diskTripAt = (creds) => {
    const out = { at: null, shared: null };   // shared — 다른 표기도 쉬게 하는 것(그 표기만의 기록 · 다른 표기 때문에 남긴 기록은 뺀다)
    for (const id of regIds) {
      const rec = peekKey(id, creds);
      const k = acctStopKind(rec);
      if (!k || k === 'vc-only' || !Number.isFinite(rec.at)) continue;
      if (out.at == null || rec.at > out.at) out.at = rec.at;
      if (!isOwnStop(rec) && !isOtherStop(rec) && (out.shared == null || rec.at > out.shared)) out.shared = rec.at;
    }
    return out;
  };
  /** 이 실행이 그 vCenter 를 그 키로 다시 시도(probation)에 넣는다 — 줄을 닫는다(포탈 전체 · 6시간 안에 통한 vCenter 면 열린 채). */
  const enterProbation = (creds, vcId) => {
    retryKeys.add(rk(creds, vcId));
    for (const g of books(handleOf(creds))) LEDGER.laneProbation(g, vcId, now());
  };
  /** 굳은 끊김이 이어지는데 기록한 vCenter 의 기록이 사라졌으면(관리자 해제) 이어진 근거를 버린다 — 그 계정은 처음부터. @returns {boolean} 버렸나 */
  const vanished = (g, vcId, creds) => {
    const cut = g.cut;
    if (!cut?.hard) return false;
    // R13-L1: 그 자리에 기록을 쓴 계정(원래 표기)으로 다시 본다 — 같은 계정을 다른 표기(대소문자 · 도메인\이름)로 쓰는 대상의 눈에는 그 기록이 안 보여 '관리자 해제' 로 오판했다
    const rc = cut.recorded.get(cutKey(R.wr.gid, vcId, creds));
    if (!rc || peekKey(vcId, rc)) return false;
    // 표기가 달라도 같은 자리를 쓰는 기록 이름공간이면 뒤에 쓴 표기의 기록이 이 표기의 것을 덮었을 뿐이다 — 그 자리에 기록이 보이면 해제가 아니다
    const id = stopDev(vcId, rc).id; const at = `${R.wr.gid}\u0000${vcId}\u0000`;
    for (const [key, c] of cut.recorded) if (key.startsWith(at) && stopDev(vcId, c).id === id && peekKey(vcId, c)) return false;
    LEDGER.dropCarried(g);
    credTrips.delete(g.k);
    return true;
  };
  /** 장부 하나(계정 장부 · 그 표기의 장부)가 이 시도를 막는 까닭 — 없으면 null(blockedWhy 의 설명). */
  function whyOf(g, sp, vcId, creds) {
    const t = now();
    const cut = g.cut;
    if (cut) {
      if (R.seenCuts.has(cut.id)) {
        if (cut.hard) recordCut(g, R.wr, vcId, creds, LEDGER.msgAt(g, vcId) || '게스트 계정 거부(같은 계정이 끊긴 채)');   // D5 — 끊긴 뒤에 처음 보는 vCenter 도(한 번)
        return { why: 'tripped', until: 0, spent: false, own: R.ownCuts.has(cut.id), at: cut.at };
      }
      if (t - cut.at < CRED_COOLDOWN_MS) {
        if (cut.hard) recordCut(g, R.wr, vcId, creds, LEDGER.msgAt(g, vcId) || '게스트 계정 거부(같은 계정이 끊긴 채)');   // D5 — 끊긴 뒤 처음 보는 vCenter(이 실행이 늦게 붙었어도)
        return { why: 'acct-cool', until: cut.at + CRED_COOLDOWN_MS, spent: false, own: false, at: cut.at };
      }
      if (cut.hard && !R.manual && LEDGER.holds(cut, sp) && !vanished(g, vcId, creds)) {
        recordCut(g, R.wr, vcId, creds, LEDGER.msgAt(g, vcId) || '게스트 계정 거부(같은 계정이 끊긴 채)');
        return { why: 'acct-stopped', until: 0, spent: false, own: false, at: cut.at };
      }
      if (g.state === 'tripped') LEDGER.rearm(g);
    }
    let until = 0;
    const ct = credTrips.get(g.k);
    if (ct != null && t - ct < CRED_COOLDOWN_MS) until = ct + CRED_COOLDOWN_MS;
    // 디스크 식힘 기억은 계정 키마다(그 키를 쓴 원래 표기마다 한 번 읽음 — 다른 계정의 식힘이 섞이지 않게)
    let dk = R.disk.get(g.k); if (!dk) { dk = new Map(); R.disk.set(g.k, dk); }
    const u = String(creds?.username || '');
    if (!dk.has(u)) dk.set(u, diskTripAt(creds));
    for (const [u2, d2] of dk) { const dat = u2 === u ? d2.at : d2.shared; if (dat != null && t - dat < CRED_COOLDOWN_MS) until = Math.max(until, dat + CRED_COOLDOWN_MS); }
    if (until) return { why: 'acct-cool', until, spent: false, own: false, at: until - CRED_COOLDOWN_MS };
    const rec = peekKey(vcId, creds);
    const kd = acctStopKind(rec);
    const spent = (kd === 'vc-only' || kd === 'unconfirmed') && isRetrySpent(rec);
    const v = g.vcs.get(vcId);
    // 13회차 R13-L3(불변식 9): 붙어 있을 때 본 그 vCenter 의 멈춤은 이 실행이 끝날 때까지 — 다른 실행이 식힘 뒤 그 멈춤을 다시 열었어도(rearmVc)
    const seen = R.stopSeen.get(pk(g.k, vcId));
    if (seen) return { why: 'vc-stopped', until: 0, spent, own: seen.own, at: seen.at };
    if (v?.stopped) {
      if (t - v.stopAt < CRED_COOLDOWN_MS) return { why: 'vc-cool', until: v.stopAt + CRED_COOLDOWN_MS, spent, own: false, at: v.stopAt };
      LEDGER.rearmVc(g, vcId);
    }
    let vu = 0;
    const vt = vcTrips.get(pk(g.k, vcId));
    if (vt != null && t - vt < CRED_COOLDOWN_MS) vu = vt + CRED_COOLDOWN_MS;
    if (liveRec(rec) && Number.isFinite(rec.at) && t - rec.at < CRED_COOLDOWN_MS) vu = Math.max(vu, rec.at + CRED_COOLDOWN_MS);
    return vu ? { why: 'vc-cool', until: vu, spent, own: false, at: vu - CRED_COOLDOWN_MS } : null;
  }
  const unreadNow = () => { try { return !!guard.unreadable?.(); } catch { return true; } };
  /**
   * 보이는 기록 하나(이 키의 것)를 지운다 — 17회차: 그 갈래 자리도 놓는다(R16-L6).
   * 병합(표기 장부): 지우기는 통한 계정(표기)을 넘긴다(by — 기록 하나를 여러 표기의 작업에 나눠 쓰는 가드가 같은 표기의 작업만 지운다).
   */
  const clearOne = (x, k, creds) => { guard.clearAuthStop(x.id, { by: creds }); slotRelease(gidOf(guard), x.id, k); };
  /**
   * 통함(succeed 의 본체) — 두 장부의 결과를 함께 돌려준다(r — 계정 장부 · ro — 그 표기의 장부, 표기가 하나면 r 과 같다). checkOnce 가 ro 를 본다.
   */
  const passed = (h, vcId, gen0, creds, good) => {
    const g = h.L; const o = h.O;
    const r = LEDGER.succeed(g, vcId, gen0, good, now(), h.sp);
    const ro = o ? LEDGER.succeed(o, vcId, gen0, good, now(), h.sp) : r;
    for (const x of books(h)) vcTrips.delete(pk(x.k, vcId));
    const mine = visible(vcId, creds);
    if (r.accountClear) credTrips.delete(g.k);
    if (o && ro.accountClear) credTrips.delete(o.k);
    // 기록은 그 표기의 것 — 그 표기의 깨끗한 통함이면 지운다(표기가 하나면 계정 장부의 판정 그대로) · 17회차: 지운 갈래 자리는 놓는다
    for (const x of mine) if (ro.accountClear || acctStopKind(x.rec) === 'vc-only') clearOne(x, g.k, creds);
    if (r.accountClear) LEDGER.relax(g, h.sp);
    if (r.accountClear) guard.clearOthers?.(baseStopDev(vcId, creds).id, creds);   // 기록 하나를 여러 표기의 작업에 나눠 쓰는 가드(게스트 조사)만
    if (r.accountClear) noteClean(g);
    return { r, ro };
  };
  /**
   * 17회차: 다른 통로의 거부를 가르는 확인 호출 하나(channelRejected 의 ② · checkPending) — 자리(roomForCheck)가 있을 때만 · 'ok' 는 그 VM 이 확인한 통함
   * (gen 이 그대로면 깨끗한 통함 · 아니면 verifiedOk) · 'rejected' 는 장부의 거부 하나(vmId 없이 — 서로 다른 셈 자리) · 그 밖은 아무것도.
   * 병합(표기 장부 — 머리말 '두 장부가 모두 허락해야 시도한다'): 자리 · 멈춤은 두 장부 모두를 본다(하나라도 없으면 보내지 않는다) · 확인 통함(verifiedOk)은 장부마다 ·
   *   기록은 그 표기의 장부가 통함으로 본 때만 지운다(표기가 하나면 계정 장부). 확인 통함은 계정 확인의 통함과 같이 다른 표기에 '한 번 다시' 를 돌려주지 않는다(relax · clearOthers 없음 — 로그온이 덜 나가는 쪽).
   */
  const checkOnce = async (h, vcId, creds, { check, good, rejectMsg, gen }) => {
    if (R.closed || !books(h).every((g) => LEDGER.roomForCheck(g, vcId)) || books(h).some((g) => R.stopSeen.has(pk(g.k, vcId)))) return { verdict: 'skipped', why: 'room' };
    const gen1 = Number.isFinite(gen) ? gen : h.L.rejGen;
    let res;
    try { await check(); res = 'ok'; } catch (e) { res = e?.guestAuth === true ? 'rejected' : 'unknown'; }
    if (res === 'rejected') { await api.reject(h, vcId, rejectMsg, null); return { verdict: 'rejected' }; }
    if (res !== 'ok') return { verdict: 'unknown', why: 'check' };
    const { r, ro } = passed(h, vcId, gen1, creds, good);
    const vL = !r.accountClear && LEDGER.verifiedOk(h.L);
    const vO = !!h.O && !ro.accountClear && LEDGER.verifiedOk(h.O);
    if (vL) credTrips.delete(h.L.k);
    if (vO) credTrips.delete(h.O.k);
    if (h.O ? vO : vL) for (const x of visible(vcId, creds)) clearOne(x, h.k, creds);
    if (vL) noteClean(h.L);
    return { verdict: 'ok' };
  };
  const api = {
    /** 이 실행이 다시 시도로 실제로 시작한 vCenter id(노트 — 11회차 R11-L6). */
    retried,
    /** 수동 실행인가(노트 · 화면). */
    manual: !!manual,
    gateOf: (creds) => handleOf(creds),
    /** 그 손잡이가 이 계정(같은 계정 키 · 같은 표기)의 것인가. */
    fits: (h, creds) => h.k === acctKeyOf(creds) && h.sp === spellOf(creds),
    /**
     * 자리 — 줄(그 vCenter 가 의심 · 다시 시도면 한 번에 하나) → 실행 문 → 장부 문. 놓는 함수 하나(셋 다 · 한 번만).
     * 기다리는 사이 줄이 닫혔고 이 대상이 차례를 쥐지 않았으면 다 놓고 줄에 다시 선다(줄 규칙을 지나 들어간 대상이 동시에 여럿 들어가지 않게).
     */
    async acquire(h, vcId = null) {
      for (;;) {
        // 표기 장부의 줄 · 자리를 먼저 — 모든 대상이 같은 차례(표기 줄 → 표기 자리 → 계정 줄 → 실행 문 → 계정 자리)로 쥐므로 서로를 기다리지 않는다
        const O = h.O;
        const tokO = O && vcId != null ? await LEDGER.laneTake(O, vcId) : null;
        const relO = O ? await LEDGER.acquire(O) : null;
        const tok = vcId != null ? await LEDGER.laneTake(h.L, vcId) : null;
        const relDoor = await takeDoor(h.door);
        const relGate = await LEDGER.acquire(h.L);
        const free = () => { relGate(); relDoor(); LEDGER.laneRelease(tok); if (O) { relO(); LEDGER.laneRelease(tokO); } };
        if (h.O !== O || (vcId != null && (!LEDGER.laneHolds(h.L, vcId, tok) || (O && !LEDGER.laneHolds(O, vcId, tokO))))) { free(); continue; }
        let done = false;
        return () => { if (done) return; done = true; free(); };
      }
    },
    /** 이 실행이 이 vCenter 를 이 키로 다시 시도 중이고 아직 통하지 않았나(시험 · 진단). */
    inProbation: (h, vcId) => retryKeys.has(pk(ownKeyOf(h.k, h.sp), vcId)) && books(h).some((g) => LEDGER.laneClosed(g, vcId)),
    /**
     * 주기 실행의 계정 기록 판단(periodicVerdict) — 다시 시도로 들어가면 줄을 닫는다. 기록 파일을 못 읽는 중이면 보지 않는다(VM 단위 탐침이 판정 · 표기가 둘 이상이면 표기 장부의 셈도). **보기만**(11회차 R11-L1).
     * 12회차: 굳은 끊김이 이어지고(통함 없음) 식힘이 지났으면 주기는 그 계정의 모든 vCenter 를 건너뛴다(account) — 기록이 없는 vCenter 에는 남긴다(D5).
     * 돌려주는 값에 spent — 건너뛰는 기록에 '다시 시도해도 거부' 표지가 있나(11회차 C6).
     */
    periodic(vcId, creds) {
      const L = LEDGER.peek(acctKeyOf(creds));
      const sp = spellOf(creds);
      if (unreadNow()) {
        // 못 읽는 동안에는 '한 번 다시를 썼다' 는 기록이 보이지 않는다 — 표기 장부가 그것을 안다(재현: 맞는 표기가 통할 때마다 풀린 VM 으로 틀린 표기가 33분마다 거부 하나씩). 표기가 하나면 VM 단위 탐침만으로 멈춘다.
        const o = L?.own.get(sp);
        const spent = !!o && o.consec > ACCT_THRESHOLD && o.D.has(vcId);
        return { skip: spent, kind: spent ? 'vc-only' : null, retry: false, unread: false, spent };
      }
      const t = now();
      for (const g of [L, L?.own.get(sp)]) {
        if (!LEDGER.holds(g?.cut, sp) || R.seenCuts.has(g.cut.id) || t - g.cut.at < CRED_COOLDOWN_MS || vanished(g, vcId, creds)) continue;
        recordCut(g, R.wr, vcId, creds, LEDGER.msgAt(g, vcId) || '게스트 계정 거부(같은 계정이 끊긴 채)');
        return { skip: true, kind: 'account', retry: false, unread: false, spent: false };
      }
      const rec = peekKey(vcId, creds);
      const v = periodicVerdict(rec, { now: t });
      if (v.retry) enterProbation(creds, vcId);
      return { ...v, spent: v.skip && !v.unread && isRetrySpent(rec) };
    },
    /**
     * 사용자 결정(2026-12-12 '수동 회차에도 probation'): 수동 실행도 멈춰 있던 vCenter(soft 기록 · 멈춘 지 30분 지남)는 그 vCenter 에서 첫 통함까지 한 번에 하나(줄).
     * 확인된 끊김(account) 기록은 대상이 아니다. 기록 파일을 못 읽는 중이면 보지 않는다. @returns {boolean} 한 번에 하나로 들어갔나
     */
    manualProbation(vcId, creds) {
      if (unreadNow()) return false;
      const rec = peekKey(vcId, creds);
      const kd = acctStopKind(rec);
      if ((kd !== 'vc-only' && kd !== 'unconfirmed') || !Number.isFinite(rec.at) || now() - rec.at < SOFT_RETRY_AFTER_MS) return false;
      enterProbation(creds, vcId);
      return true;
    },
    /**
     * 시도해도 되나 — 아니면 { why, until, spent, own, at }:
     *   'tripped'      이 실행이 붙어 있을 때 계정이 끊김(이 실행이 끝날 때까지 — 예전 한 회차 규칙) · own — 이 실행의 거부가 근거에 들었나(R12-L1)
     *   'acct-cool'    계정 식힘 30분(장부의 끊김 · 메모리 · 디스크 — 이 실행이 붙기 전에 난 끊김 포함) · until — 풀리는 시각
     *   'acct-stopped' 굳은 끊김이 이어짐(식힘 지남) · 주기 실행 — 그 계정 전체를 건너뜀(account)
     *   'vc-stopped'   이 실행이 붙어 있을 때 그 vCenter 만 멈춤 · 'vc-cool' 그 vCenter 식힘 30분(spent — 그 vCenter 기록에 '다시 시도해도 거부' 표지 · 11회차 C6)
     * 식힘이 지난 끊김 · 멈춤에 붙지 않았던 실행(수동 · 무른 끊김 · 다시 시도)은 장부를 다시 연다(rearm — 근거 없음 · 끊김은 그대로 → 거부면 그 자리에서 다시 판정).
     */
    blockedWhy(h, vcId, creds) { return (h.O && whyOf(h.O, h.sp, vcId, creds)) || whyOf(h.L, h.sp, vcId, creds); },
    /** 시작 — 이 실행이 다시 시도로 들어간 vCenter 면 노트용으로 적는다(11회차 R11-L6). */
    begin(h, vcId, creds) {
      if (retryKeys.has(rk(creds, vcId))) retried.add(vcId);
      for (const g of books(h)) {
        let m = R.touched.get(g.k); if (!m) { m = new Map(); R.touched.set(g.k, m); }
        m.set(vcId, creds);
        LEDGER.begin(g, vcId, creds, R.wr);
      }
      return h.L.rejGen;
    },
    /**
     * 통함 — 계정 단위 '깨끗한 통함'(근거 없음 · 끊김 · 식힘 · 계정 기록 지움 · 문 엶)은 세대가 그대로일 때만(3회차 R3-1) · 그 vCenter 의 vc-only 기록은 세대와 무관하게 지움(5회차 R4-B).
     * 지우는 기록은 **이 계정(같은 암호)의 것**(11회차 R11-L1 — 같은 지문일 때만 보인다 · 세 자리 모두). 11회차 K1: 게스트가 계정을 받아들인 뒤의 오류도 호출처가 여기로 넘긴다.
     */
    succeed(h, vcId, gen0, creds, good = null) { return passed(h, vcId, gen0, creds, good).r; },
    /**
     * 거부 하나(그 대상은 아직 안에 있다 — end 는 finally). vmId — 서로 다른 VM 셈(같은 VM 의 되풀이 거부는 한 번 · R12-M1). 이 실행의 그 키 문은 1 로(실행 문).
     */
    reject: (h, vcId, msg, vmId = null) => {
      for (const g of books(h)) {
        R.rejK.set(g.k, (R.rejK.get(g.k) || 0) + 1);
        R.rejKV.set(pk(g.k, vcId), (R.rejKV.get(pk(g.k, vcId)) || 0) + 1);
      }
      h.door.narrow = true;
      const acts = books(h).map((g) => [g, LEDGER.reject(g, vcId, msg, vmId, now(), R.wr, h.sp, R.manual)]);   // 두 장부의 셈을 먼저(그 사이에 다른 대상이 끼지 않게) · 할 일은 계정 장부부터
      const p = doActs(h.L, vcId, acts[0][1]);
      return acts[1] ? p.then(() => doActs(acts[1][0], vcId, acts[1][1])) : p;
    },
    /** 대상 하나가 끝남 — 자리를 놓기 **전에**(다음 대상이 미룬 결정을 보게). */
    end: (h, vcId) => {
      if (h.O) LEDGER.end(h.O, vcId, now());
      return doActs(h.L, vcId, LEDGER.end(h.L, vcId, now()), true);
    },
    /** 실행이 끝났다 — 장부에서 떨어진다(마지막 실행이면 마당 끝 · 머리말). 여러 번 불러도 한 번. */
    close() {
      if (R.closed) return;
      R.closed = true;
      for (const h of handles.values()) for (const g of books(h).reverse()) LEDGER.detach(g, R);
    },
    /**
     * 16회차(사용자 결정 2 — 반증 15회차 남긴 것 #A · #B): **다른 통로(SSH)가 비밀번호를 받고 그 계정을 거부한 대상**(그 대상은 아직 안에 있다 — end 는 호출처 finally).
     *   sshd 가 그 계정만 막는 경우(AllowUsers · PermitRootLogin prohibit-password 등)에는 비밀번호가 맞아도 거부된다 — 같은 VM 의 게스트 작업(ValidateCredentialsInGuest)으로 한 번 확인해 가른다.
     *   ① 그 거부를 먼저 장부에 센다(실패 로그온이다 — 상한 표 그대로 · 거부가 낸 결정도 그대로).
     *   ② 확인을 보내도 상한 표가 깨지지 않을 때만(roomForCheck — 장부가 열려 있고 안에 있는 대상이 모두 거부해도 문턱 안) 확인 호출 하나(check):
     *      'ok'       게스트가 계정을 받아들임 → SSH 쪽 문제다. 그 VM 이 확인한 통함(그 vCenter 통함 · 확인 후보 good · 계정 단위는 확인 통함과 같이 근거 없음 · 끊김 지움)
     *      'rejected' 게스트도 거부 → 그 확인 로그온도 장부의 거부(서로 다른 셈 자리 — vmId 없이: '그 vCenter 3 · 어디서도 4' 가 실패 로그온 수 그대로)
     *      'unknown'  확인하지 못함(Tools · 시한 · GuestAuthManager 모름 · check 없음) → ①만(지금처럼)
     *      'skipped'  보내지 않음(장부가 막음 · 결정이 걸림 · 자리 없음) → ①만 · why 'room'
     *   확인 호출의 거부도 실패 로그온이므로 장부에 센다(사용자 결정 — 상한 4 안).
     * @param {{ vmId: string, msg?: string, check?: null|(() => Promise<unknown>), good?: object|null, rejectMsg?: string }} o
     * @returns {Promise<{ verdict: 'ok'|'rejected'|'unknown'|'skipped', why?: string }>}
     */
    async channelRejected(h, vcId, creds, { vmId, msg = '', check = null, good = null, rejectMsg = '' } = {}) {
      await api.reject(h, vcId, msg, vmId);
      if (typeof check !== 'function') return { verdict: 'unknown', why: 'no-check' };
      return checkOnce(h, vcId, creds, { check, good, rejectMsg: rejectMsg || msg, gen: h.L.rejGen });
    },
    /**
     * 17회차(사용자 결정 1 · 반증 R16-M1): **판정 대기** — 앞선 실행(폴)이 다른 통로(SSH)의 거부를 장부에 셌지만 자리가 없어 같은 VM 의 확인을 보내지 못한 대상
     * (그 대상은 이미 안에 있다 — begin 뒤 · end 는 호출처 finally). 이번에는 그 통로를 다시 보내지 않고 **확인 하나만**(자리가 있을 때만 — roomForCheck):
     *   'ok' 게스트가 계정을 받아들임(그 VM 이 확인한 통함 — gen 은 begin 의 세대: 그사이 거부가 없었으면 깨끗한 통함) · 'rejected' 게스트도 거부(장부의 거부 하나 — 실패 로그온 수 그대로) ·
     *   'unknown' 확인하지 못함 · 'skipped' 보내지 않음(장부가 막음 · 자리 없음 — 대기 그대로) · check 가 없으면 'unknown'(why 'no-check').
     * @param {{ check?: null|(() => Promise<unknown>), good?: object|null, rejectMsg?: string, gen?: number }} o
     * @returns {Promise<{ verdict: 'ok'|'rejected'|'unknown'|'skipped', why?: string }>}
     */
    async checkPending(h, vcId, creds, { check = null, good = null, rejectMsg = '', gen } = {}) {
      if (typeof check !== 'function') return { verdict: 'unknown', why: 'no-check' };
      return checkOnce(h, vcId, creds, { check, good, rejectMsg: rejectMsg || '게스트 계정 거부(판정 대기의 확인)', gen });
    },
  };
  return api;
}

/**
 * 17회차(반증 R16-M2 ① — 메인 결정): 그 계정 키의 확인 후보(통했던 VM)에서 그 VM 을 뺀다 — 저장 계정을 장부 밖에서 바꾼 쪽(pwrotate credsync 가 VM 의 저장 계정을
 * VM 전용 칸으로 옮김)이 부른다(그 VM 은 이 키로 더는 로그온하지 않는다 — 옛 비밀번호의 거부로 계정 전체를 굳게 끊지 않게). 장부 메모리만 · I/O 없음 · 던지지 않는다.
 * @param {{username?: string, password?: string}} creds 바꾸기 **전** 계정(장부 키) @param {string|null} vcId 그 VM 의 vCenter(없으면 모든 vCenter) @param {string} vmId 스냅샷 VM id(v.id)
 * @returns {boolean} 뺀 것이 있나(장부가 없거나 후보가 아니면 false)
 */
export function forgetVm(creds, vcId, vmId) {
  try {
    if (!creds?.username || vmId == null || vmId === '') return false;
    const g = LEDGER.peek(acctKeyOf(creds));
    return g ? LEDGER.forget(g, vcId == null || vcId === '' ? null : String(vcId), vmId) : false;
  } catch { return false; }
}

/**
 * 17회차(사용자 결정 P-1): 장부 밖 도구(pwrotate — 게스트 작업 · SSH 로그온)가 로그인 **전에** 그 계정 키의 장부 끊김 · 식힘을 본다 — 읽기 전용(장부 메모리 · 메모리 식힘만 · I/O 없음 ·
 * 장부를 만들거나 바꾸지 않는다 · 던지지 않는다). 디스크 정지 기록은 보지 않는다(그 도구의 기록 판단은 그 도구가 — 재시작 뒤에는 장부 기억이 없다 · 사용자 결정 3).
 *   'acct-cut'  굳은 끊김이 이어짐(확인해도 거부 · 어디서도 통하지 않음 · 다시 판정 못 함 — 통함 · 관리자 해제까지) · until null
 *   'acct-cool' 계정 식힘 안(무른 끊김 · 메모리 식힘 — 끊긴 지 CRED_COOLDOWN_MS 안) · until 풀리는 시각
 *   'vc-stop'   vcId 를 줬고 그 vCenter 만 멈춘 지 식힘 안 · until 풀리는 시각
 * 관리자가 디스크 기록을 지운 뒤에도 메모리의 굳은 끊김은 장부에 붙는 도구가 그 vCenter 를 다시 볼 때(vanished)까지 남는다(잠금 쪽으로 보수적).
 * 19회차: pwrotate 통로는 이것 대신 acctOutsideTry 를 쓴다(굳은 끊김에 실행마다 한 번 · 보낸 뒤 확인 — R18-M1). 이 함수는 '지금 굳은 끊김인가' 를 그대로 답한다(시험 · 진단).
 * @param {{username?: string, password?: string}} creds @param {{vcId?: string, now?: number}} [o] @returns {null|{why: 'acct-cut'|'acct-cool'|'vc-stop', until: number|null}}
 */
export function acctBlockOf(creds, { vcId, now: t0 } = {}) {
  try {
    if (!creds?.username) return null;
    const k = acctKeyOf(creds);
    const t = Number.isFinite(t0) ? t0 : Date.now();
    const gs = outBooks(k, spellOf(creds));
    if (gs.some((x) => x.cut?.hard)) return { why: 'acct-cut', until: null };
    return coolAll(k, gs, t, vcId);
  } catch { return null; }
}
/**
 * 병합(표기 장부 — main v3.131.3): 장부 밖 도구가 보는 장부 — 계정 장부와(그 계정에 표기가 둘 이상이면) **그 표기의 장부**. 장부 밖 도구도 표기를 안다(spellOf — 로그인에 쓰는 이름).
 *   두 장부가 모두 허락해야 보낸다(머리말 '표기'). 계정 장부의 굳은 끊김은 거부한 표기만 막는(cut.by) 갈래가 있지만, 장부 밖 도구에는 **어느 표기든 굳은 끊김으로** 본다
 *   (실행마다 한 번 · 주기 재검증은 0 — 로그온이 덜 나가는 쪽 · 보고서 '결정 필요').
 */
function outBooks(k, sp) { const g = LEDGER.peek(k); if (!g) return []; const o = sp == null ? null : g.own.get(sp); return o ? [g, o] : [g]; }
/** 장부들의 식힘(coolOf) 가운데 가장 무거운 것 — 계정 식힘이 하나라도 있으면 그것(늦게 풀리는 것) · 아니면 그 vCenter 멈춤. 장부가 없으면 계정 키의 메모리 식힘만. */
function coolAll(k, gs, t, vcId) {
  const list = gs.length ? gs.map((x) => coolOf(x.k, x, t, vcId)) : [coolOf(k, null, t, vcId)];
  for (const why of ['acct-cool', 'vc-stop']) {
    let best = null;
    for (const b of list) if (b?.why === why && (!best || b.until > best.until)) best = b;
    if (best) return best;
  }
  return null;
}
/** acctBlockOf 의 식힘 갈래(굳은 끊김 밖 — 무른 끊김 · 메모리 식힘 · 그 vCenter 멈춤) — 장부 밖 시도(acctOutsideTry)도 같은 판정을 쓴다. */
function coolOf(k, g, t, vcId) {
  const cut = g?.cut || null;
  let until = 0;
  if (cut && t - cut.at < CRED_COOLDOWN_MS) until = cut.at + CRED_COOLDOWN_MS;
  const ct = credTrips.get(k);
  if (ct != null && t - ct < CRED_COOLDOWN_MS) until = Math.max(until, ct + CRED_COOLDOWN_MS);
  if (until) return { why: 'acct-cool', until };
  if (vcId == null || vcId === '') return null;
  const v = g?.vcs.get(String(vcId));
  let vu = 0;
  if (v?.stopped && t - v.stopAt < CRED_COOLDOWN_MS) vu = v.stopAt + CRED_COOLDOWN_MS;
  const vt = vcTrips.get(`${k}|${vcId}`);
  if (vt != null && t - vt < CRED_COOLDOWN_MS) vu = Math.max(vu, vt + CRED_COOLDOWN_MS);
  return vu ? { why: 'vc-stop', until: vu } : null;
}

/** 날아가는 장부 밖 시도의 결과를 기다린다 — 결과 · 신호(대상 시한) · 남은 시한 가운데 먼저 오는 것까지(던지지 않는다). */
function waitFly(fly, signal, t) {
  return new Promise((resolve) => {
    let timer = null;
    const done = () => { if (timer) clearTimeout(timer); signal?.removeEventListener?.('abort', done); resolve(); };
    timer = setTimeout(done, Math.max(1, OUT_FLY_MS - Math.max(0, t - fly.at)));
    timer.unref?.();
    signal?.addEventListener?.('abort', done, { once: true });
    fly.done.then(done, done);
  });
}

/**
 * 19회차(반증 R18-M1 — 메인 판단 '사람이 시작하는 실행은 장부의 수동 실행 규칙을 따른다' · acctGate 의 수동 실행 '식힘 뒤 누를 때마다 한 번'): 장부 밖 도구(pwrotate —
 * 게스트 작업 · SSH 로그온)가 로그인 **전에** 묻는다. 장부 메모리만 · I/O 없음 · 장부를 만들지 않는다 · 던지지 않는다(오류면 막지 않음 — 17회차 heldOf 와 같다).
 *   afterSend 참 — 그 값은 pwrotate 가 바로 그 대상 · 그 계정에 변경으로 보낸 새 값이다(원장 선기록 sent): 막지 않는다 · 결과는 알린다(ticket kind 'after').
 *   굳은 끊김(acct-cut)이 아니면 예전 그대로(acctBlockOf — 막히면 { go:false, why, until } · 아니면 { go:true, ticket:null } — 결과를 알리지 않는다).
 *   굳은 끊김이면:
 *     · 끊긴 뒤(또는 그 키의 마지막 '보냈는데 결과 모름' 뒤) CRED_COOLDOWN_MS 안 → 막음 { why:'acct-cut', until: 한 번을 넣을 수 있는 시각 }
 *     · 이 실행(pass)이 그 키의 한 번을 이미 썼다(거부 · 결과 모름) → 막음 { why:'acct-cut', until:null } — 그 실행의 나머지 대상은 보내지 않는다
 *     · 다른 대상이 그 키로 시도 중 → 그 결과를 기다린 뒤 다시 본다(통하면 끊김이 풀려 예전 규칙 · 거부면 위 둘 · 신호가 오면 막음)
 *     · 그 밖(식힘 · 그 vCenter 멈춤이 아니면) → 이 대상이 그 한 번 { go:true, ticket:{ kind:'try' } } — 결과를 반드시 acctOutsideTold 로 알린다.
 *   pass 가 없으면(옛 엔진 · 표지 없음) 실행 경계를 모른다 — 한 번에 하나 · 거부(결과 모름)마다 그 시각부터 식힘만 남는다(실행 경계 대신 시간 경계 — 그 키 하나에 식힘마다 한 번).
 * @param {{username?: string, password?: string}} creds
 * @param {{ vcId?: string|null, pass?: string|null, afterSend?: boolean, signal?: AbortSignal|null, now?: () => number }} [o]
 * @returns {Promise<{ go: true, ticket: null|{k: string, kind: 'try'|'after', id: number, pass: string|null} } | { go: false, why: 'acct-cut'|'acct-cool'|'vc-stop', until: number|null }>}
 */
export async function acctOutsideTry(creds, { vcId = null, pass = null, afterSend = false, periodic = false, signal = null, now: clock = null } = {}) {
  const at = typeof clock === 'function' ? clock : () => Date.now();
  try {
    if (!creds?.username) return { go: true, ticket: null };
    const k = acctKeyOf(creds);
    const sp = spellOf(creds);   // 병합(표기 장부): 그 표기의 장부도 본다(outBooks) · 결과도 그 표기로 알린다(ticket.sp)
    if (afterSend === true) return { go: true, ticket: { k, sp, kind: 'after', id: nextId(), pass: null } };
    const p = typeof pass === 'string' && OUT_PASS_RE.test(pass) ? pass : null;
    for (let i = 0; i < 4; i += 1) {
      const t = at();
      const gs = outBooks(k, sp);
      const hard = gs.filter((x) => x.cut?.hard);   // 굳은 끊김이 걸린 장부(계정 · 그 표기) — 아래 규칙은 그 모두가 허락할 때만 보낸다
      if (!hard.length) { const b = coolAll(k, gs, t, vcId); return b ? { go: false, ...b } : { go: true, ticket: null }; }
      // 20회차(반증 R20-L5 · 사용자 결정 2026-12-25 '자동은 보내지 않음'): 사람이 누르지 않은 실행(주기 재검증)은 굳은 끊김 키로 보내지 않는다 — 장부 자신의 주기 규칙(굳은 끊김이면 0)과 같다
      if (periodic === true) return { go: false, why: 'acct-cut-auto', until: null };
      const outs = hard.map((x) => LEDGER.outOf(x, t));
      if (p != null && outs.some((o) => o.spent.has(p))) return { go: false, why: 'acct-cut', until: null };   // 이 실행은 한 번을 썼다 — 식힘이 지나도 이 실행에는 없다
      const from = Math.max(...hard.map((x, j) => Math.max(x.cut.at, outs[j].at)));
      if (t - from < CRED_COOLDOWN_MS) return { go: false, why: 'acct-cut', until: from + CRED_COOLDOWN_MS };
      const flying = outs.find((o) => o.fly)?.fly || null;
      if (flying) {
        if (signal?.aborted || i === 3) return { go: false, why: 'acct-cut', until: null };
        await waitFly(flying, signal, t);
        continue;
      }
      const rest = coolAll(k, gs, t, vcId);
      if (rest) return { go: false, ...rest };
      let fly = null;
      for (const x of hard) fly = LEDGER.outClaim(x, t, p, fly);
      return { go: true, ticket: { k, sp, kind: 'try', id: fly.id, pass: p } };
    }
    return { go: false, why: 'acct-cut', until: null };
  } catch { return { go: true, ticket: null }; }
}

/**
 * 19회차: 장부 밖 시도의 결과를 장부에 — verdict 'ok'(그 키로 로그온이 받아들여짐 — 끊김을 푼다 · 메모리 식힘도) · 'reject'(실패 로그온 — 장부가 센다 · 굳은 끊김이면 다시 끊김) ·
 * 'sent'(보냈는데 판정 못 함) · 'none'(보내지 않음). 장부가 없으면 아무것도(만들지 않는다). 던지지 않는다. 디스크 정지 기록은 건드리지 않는다(그 도구의 기록 — 도구가 판단한다).
 * @param {null|{k: string, kind: 'try'|'after', id: number, pass: string|null}} ticket @param {'ok'|'reject'|'sent'|'none'} verdict @param {{now?: number}} [o]
 */
export function acctOutsideTold(ticket, verdict, { now: t0 } = {}) {
  try {
    if (!ticket || typeof ticket.k !== 'string') return;
    const t = Number.isFinite(t0) ? t0 : Date.now();
    // 병합(표기 장부): 계정 장부를 먼저(표기 장부의 세대가 계정 장부의 것을 따른다) · 그 표기의 장부도. 통함은 두 장부의 끊김을 푼다 — 다른 표기의 장부는 그대로(그 표기의 통함이 아니다)
    const gs = outBooks(ticket.k, typeof ticket.sp === 'string' ? ticket.sp : null);
    if (!gs.length) return;
    for (const g of gs) LEDGER.outTold(g, ticket, verdict, t);
    if (verdict === 'ok') for (const g of gs) if (LEDGER.outsidePass(g)) credTrips.delete(g.k);
  } catch { /* 장부 오류는 그 도구를 멈추지 않는다 */ }
}

/**
 * 19회차(반증 R18-M2 ② — 저장 계정이 장부 밖에서 바뀜): 그 vCenter 에서 공용 저장 계정(출처 'vc' · 'vc-win')으로 통했던 확인 후보를 옛 키에서 뺀다 — 공용 계정 값이 바뀌면
 * 그 vCenter 의 VM 들은 옛 키로 더는 로그온하지 않는다(낡은 후보로 확인하면 맞는 계정이 굳게 끊긴다). VM 전용 칸은 forgetVm. 장부 메모리만 · 던지지 않는다.
 * @param {{username?: string, password?: string}} creds 바꾸기 **전** 공용 계정 @param {string} vcId @param {'vc'|'vc-win'} source @param {Iterable<string>} [keep] 그 키 그대로인 VM id(전용 칸)
 * @returns {number} 뺀 후보 수
 */
export function forgetShared(creds, vcId, source, keep = []) {
  try {
    if (!creds?.username || vcId == null || vcId === '' || (source !== 'vc' && source !== 'vc-win')) return 0;
    const g = LEDGER.peek(acctKeyOf(creds));
    return g ? LEDGER.forgetSource(g, String(vcId), source, new Set([...keep].map(String))) : 0;
  } catch { return 0; }
}

/**
 * 계정 키 → (vCenter → 계정) — 실행이 돌 대상의 계정을 미리 모은다(D5 의 '그 키로 돌 예정이던 vCenter'). credsOf(t) 가 null 이면 뺀다.
 * @param {Iterable<{vcenterId: string}>} targets @param {(t: object) => object|null} credsOf
 */
export function planAccounts(targets, credsOf) {
  const out = new Map();
  for (const t of targets) {
    let c = null;
    try { c = credsOf(t); } catch { c = null; }   // 대상 하나의 계정 풀이 오류가 회차를 멈추지 않게(그 대상은 일꾼에서 'error' — 반증 3c-3)
    if (!c?.username) continue;
    const k = acctKeyOf(c);
    let m = out.get(k); if (!m) { m = new Map(); out.set(k, m); }
    if (!m.has(t.vcenterId)) m.set(t.vcenterId, c);
  }
  return out;
}

/**
 * 확인용 · 세션 끊김 뒤 vCenter 다시 로그인(세 도구 공용 규칙 — 5회차 R4-C · 10회차 D4 · 12회차 R12-M2 게스트 조사도): 등록부를 다시 읽고 · 위임 · 끔 · 점검중(skipReason)이면 ·
 * vCenter 인증 정지면 로그인하지 않는다(수동이어도 — 덤으로 하는 일이라 정지를 넘지 않는다) · 로그인 거부는 vCenter 인증 정지에 남긴다. vCenter 계정 로그인이지 게스트 로그온이 아니다.
 * @param {{ loadVcenterConfig: () => any, newClient: (vc: object) => any, vcAuthGuard: object, isVcAuthError: (e: any) => boolean, skipReason: (vc: object) => any,
 *   managersOf?: (vcId: string) => object|null, onLogin?: () => void }} o
 * @returns {(vcId: string) => Promise<null|{session: object, managers: object|null}>}
 */
export function makeVcRelogin({ loadVcenterConfig, newClient, vcAuthGuard, isVcAuthError, skipReason, managersOf = () => null, onLogin = () => {} }) {
  return async (vcId) => {
    let vc = null;
    try {
      const reg = loadVcenterConfig();
      if (!reg?.readError) vc = (reg?.vcenters || []).find((v) => v?.id === vcId) || null;
    } catch { vc = null; }
    if (!vc || skipReason(vc) || vcAuthGuard.peekAuthStop(vc)) return null;
    const c = newClient(vc);
    try { await c.login(); onLogin(); return { session: c, managers: managersOf(vcId) || null }; }
    catch (e) {
      if (isVcAuthError(e)) vcAuthGuard.markAuthStopped(vc.id, vc, e.message);
      await c.logout().catch(() => {});
      return null;
    }
  };
}

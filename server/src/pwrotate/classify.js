/**
 * pwrotate/classify.js — 상태 분류의 **단일 코어**(순수). 모든 화면 · 요약 · 차단기가 이 파일의 분류만 쓴다(설계 §4-1 M7).
 *
 * 원칙(루트 CLAUDE.md '못 읽은 값은 0 이 아니다'):
 *  · 닿지 못함 · 못 읽음은 '실패' 에도 '정상' 에도 넣지 않고 **따로 센다**.
 *  · 시도조차 안 한 것(pending)과 시도해서 안 맞은 것(mismatch)을 같은 칸에 넣지 않는다.
 *  · '검증 실패' 는 **인증 거부가 분명할 때만**이다. 시한 초과 · 접속 실패 · 잠금 표지는 '검증 대기' 다(§4-1 H3 — 정상 변경을 되돌리지 않게).
 */

/** 대상(서버) 상태. */
export const STATES = Object.freeze([
  'pending',        // 대기 — 아직 시도하지 않음
  'running',        // 진행 중(변경 명령을 보내기 전)
  'sent',           // 변경 보냄 — 결과를 받지 못함(재개하면 다시 보내지 않고 검증부터)
  'changed',        // 변경 · 검증됨
  'verify-pending', // 변경함 · 검증 대기(닿지 못함 · 시한 초과 · 잠금 표지 — 되돌리지 않는다)
  'check',          // 확인 필요 — 변경했으나 새 값으로 인증 거부
  'reverted',       // 되돌림 — 옛 값(침해 가정)으로 남음. 확인 필요 중 최우선
  'mismatch',       // 후보 불일치 — 미변경
  'unreachable',    // 닿지 못함 — 미변경
  'failed',         // 변경 명령이 거절됨 — 미변경(정책 위반 등)
  'excluded',       // 제외 — 바꾸면 안 되거나 바꿀 수 없음(사유 코드)
  'skipped',        // 건너뜀 — 같은 작전에서 이미 변경 · 검증됨
]);

/** 끝 상태(그 단계에서 더 할 일이 없다 — §4-1 M4 단계 완료 정의). */
export const TERMINAL = new Set(['changed', 'verify-pending', 'check', 'reverted', 'mismatch', 'unreachable', 'failed', 'excluded', 'skipped']);
/** 서버의 값이 바뀌었(을 수 있)다 — 원장의 '변경 예정' 값을 버리면 안 되는 상태. */
export const MAYBE_CHANGED = new Set(['sent', 'changed', 'verify-pending', 'check']);
/** 사람이 봐야 하는 상태(우선순위 순). */
export const ATTENTION = Object.freeze(['reverted', 'check', 'sent', 'verify-pending', 'failed', 'mismatch']);

export const STATE_LABEL = Object.freeze({
  pending: '대기', running: '진행 중', sent: '변경 보냄 · 결과 모름', changed: '변경 · 검증됨', 'verify-pending': '변경함 · 검증 대기',
  check: '확인 필요', reverted: '되돌림 · 확인 필요', mismatch: '후보 불일치', unreachable: '닿지 못함', failed: '변경 거절', excluded: '제외', skipped: '건너뜀',
});

/** 제외 · 실패 사유 코드(엣지가 보낸 값은 이 목록으로 정제한다). */
export const REASONS = Object.freeze({
  'no-channel': '통로 없음(전원 꺼짐 · Tools 없음 · 주소 없음 · 계정 등록 없음)',
  // v3.141 H24 · H16: 예전에는 넷 다 위의 '통로 없음' 이었다 — 할 일이 다르다(담당 엣지 설정 · 바꿀 필요 없는 대상)
  'exec-conflict': '실행할 곳이 어긋남 — 등록된 담당 엣지와 실제로 자료를 올린 엣지가 달라 어느 쪽에도 보내지 않습니다',
  'exec-none': '실행할 곳을 모름 — 이 법인을 맡은 엣지를 모르거나 등록되지 않은 법인입니다',
  // 3차 반증 Z-D1: 회차를 만든 뒤 그 이름의 엣지가 다른 법인으로 옮겨 갔는데 등록 줄에는 옛 이름이 남았다 — 그대로 보내면 다른 법인 망의 같은 주소로 간다
  //   ‘그 법인의 담당을 이 엣지로 되돌려 검증하라’ 고 하지 말 것 — 이름만 같은 다른 기계가 맡게 된다(8차 재현: 그 글대로 하면 다른 회사 장비로 새 비밀번호가 갔다)
  'exec-moved': '담당 엣지가 바뀜 — 이 서버를 맡아 온 엣지나 등록에 적힌 엣지의 이름이 회차를 만든 뒤 다른 엣지의 것이 됐을 수 있습니다. 그 망에 있는 같은 주소의 다른 서버로 가지 않게 보내지 않습니다. 등록의 엣지나 법인이 비었거나 틀렸으면 바로잡은 뒤 다시 하고, 맞으면 회차를 닫고 새로 만드세요(변경 결과를 모르는 서버는 변경 예정 값을 열람해 서버에서 직접 확인한 뒤 정리하세요)',
  // v3.141 반증 D-3: 비밀번호는 **개별 토큰으로 인증된** 담당 엣지에만 보낸다 — 공유 토큰으로는 이름만 바꿔 올려도 담당이 됐다(재현: 다른 엣지가 그 법인의 후보 비밀번호를 받았다)
  'edge-old': '법인 엣지의 판이 낮음 — 공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 두지 못하는 판이라, 이 회차의 변경을 보내지 않습니다. 그 엣지를 최신판으로 올린 뒤 다시 시작하세요',
  'exec-unverified': '담당 엣지를 확인하지 못함 — 이 서버를 맡은 엣지가 지금의 엣지별(개별) 토큰으로 이 법인의 자료를 올린 적이 없습니다. 비밀번호는 확인된 담당 엣지에만 보냅니다. 엣지가 자료를 한 번 올리면 확인됩니다(보통 1~2분 · vCenter 를 읽지 못하거나 담당 이름이 바뀐 직후면 몇 시간). 토큰만 새로 받고 자료는 올리지 않는 엣지면 회차를 닫고 새로 만드세요(변경 결과를 모르는 서버는 서버에서 직접 확인한 뒤 정리하세요)',
  // v3.141 반증 E-2: 0 을 채운 칸 · 빠진 칸이 있는 IP 는 프로그램마다 다르게 읽는다(재현: 010.0.0.5 → 8.0.0.5 로 접속)
  'bad-address': '등록한 IP 표기가 모호함(0 으로 시작하는 칸 · 빠진 칸) — 다른 서버로 접속할 수 있어 쓰지 않습니다. 0 을 채우지 않은 네 칸으로 고치세요',
  'demo-server': '데모(시험용) 등록 — 실제 서버가 아니라 보내지 않습니다',
  'system-vm': 'vCenter 가 만든 시스템 VM(vCLS) — 바꾸지 않습니다',
  'not-idrac': 'OME 관리 서버 — iDRAC 이 아닙니다',
  template: '템플릿',
  'powered-off': '전원 꺼짐',
  'tools-off': 'VMware Tools 가 돌고 있지 않음',
  'kind-unknown': '서버 종류를 모름',
  'winrm-none': '물리 Windows — 접속 모듈(WinRM)이 아직 없음',   // v3.92 까지의 회차 기록에 남아 있다(v3.93 부터 WinRM 통로)
  'input-missing': '서버가 값을 받지 못함(WinRM 표준 입력) — 바꾸지 않음',
  'domain-controller': '도메인 컨트롤러 — 로컬 계정이 없어 바꾸면 도메인 계정이 바뀝니다',
  'directory-account': '로컬 파일 계정이 아님(LDAP · SSSD 등)',
  'account-missing': '그 계정이 서버에 없음',
  'nothing-to-change': '이 회차에서 바꿀 계정이 없음(로그인에 쓴 계정은 바꾸지 않기로 함)',
  'no-escalation': '로그인되나 root 가 될 수 없음',
  // v3.141(실제 배포판에서 확인 — 설계 README '규칙 기록 v3.141'): 할 일이 다른 것들을 '될 수 없음' · '내부 오류' 에서 갈라냈다
  'su-blocked': '로그인되나 root 가 될 수 없음 — su 로 가는 길이 막혀 있고(wheel 그룹 전용 · 실행 권한 · root 셸 잠금) sudo 도 되지 않습니다',
  'sudo-log-input': 'sudo 가 입력을 기록하는 서버(log_input)이거나, 기록하지 않는다고 확인하지 못한 서버 — 새 비밀번호가 그 기록에 평문으로 남을 수 있어 바꾸지 않습니다',
  'password-expired': '비밀번호가 만료돼 로그인은 되지만 명령을 받지 않음 — 그 서버에서 먼저 바꾼 뒤 다시 점검하세요',
  'blocked-address': '등록한 이름이 쓸 수 없는 주소(이 포탈 자신 또는 링크로컬)로 풀려 접속하지 않음 — DNS 와 등록한 이름을 확인하세요',
  'no-password-login': '서버가 비밀번호를 받지 않음(sshd 설정 또는 계정 잠금 · 접속 제한) — 비밀번호를 보내지 않았습니다',
  // v3.141 반증 A-8 · A-12: 앞은 서버가 아니라 DNS 의 일이고(예전 '시한 초과' · '접속 실패'), 뒤는 비밀번호가 틀린 것이 아니다(예전 '인증 거부')
  dns: '등록한 이름을 주소로 풀지 못함(DNS) — 접속하는 쪽(중앙 또는 그 법인의 엣지)에서 이 이름이 풀리는지 확인하세요',
  'more-auth': '비밀번호 말고 다른 확인을 더 요구하는 서버(두 단계 인증 등) — 자동으로 들어갈 수 없습니다. 그 서버에서 직접 바꾸세요',
  // v3.141(재현 `pwrotateHunt3123c`): 아래 둘은 '될 수 없음' 이 아니다 — 아직 다 넣어 보지 않았거나(상한) 답을 받지 못했다. 예전에는 둘 다 제외로 굳었다
  'su-budget': '로그인되나 root 의 시도 상한에 닿아 남은 확인(root 후보 · sudo)을 하지 않음 — 시도 창이 지난 뒤 다시 점검하면 이어서 합니다',
  'su-changed': '로그인되나 점검 때 맞던 root 비밀번호가 거부됨 — 그 뒤에 바뀌었을 수 있습니다. 다시 대기로 돌려 점검하면 남은 후보를 넣습니다',
  'unknown-escalation': '로그인되나 승격(sudo · su) 여부를 확인하지 못함 — 다시 점검하세요',
  'not-admin': '로그인되나 관리자가 아님',
  laps: 'LAPS 가 값을 다시 덮어쓰는 서버',
  'in-other-op': '다른 회차가 잡고 있음',
  'duplicate-address': '같은 서버가 먼저 등록돼 있음(주소가 같음 · 같은 vCenter 를 두 번 등록함) — 그 서버 쪽에서 바꿉니다. 주소만 같은 다른 서버이면 두 등록에 각자의 법인을 적어 구분하세요',
  'duplicate-unsure': '같은 주소로 등록된 iDRAC 이 있음 — 같은 장비인지 알 수 없어 뺐습니다. 등록을 확인하세요',   // 새 비밀번호를 이 줄에 적지 않는다 — ‘그 서버 쪽에서 바꾼다’ 고 하지 않는다(targets.js dupClash)
  'idrac-plain-http': 'iDRAC 주소가 http:// 로 등록돼 있습니다 — 평문으로는 보내지 않습니다',   // v3.116 점검 C2 — 웹 `REASON_EXTRA` · `views.js VIEW_REASONS` 와 같은 문구
  'not-surveyed': '사전 점검 결과가 없음',
  'unknown-local': '로컬 계정 여부를 읽지 못함',
  'unknown-dc': '도메인 컨트롤러 여부를 읽지 못함',
  'unknown-admin': '관리자 권한 여부를 읽지 못함',
  'auth-reject': '인증 거부',
  budget: '시도 상한에 닿아 더 넣지 않음',
  // v3.141 — 아래 둘은 서버에 아무것도 보내지 않았다: 짝(같은 서버의 다른 통로)에 보낸 새 값이 들어갔는지 모른다(runner.js) · 회차에 적힌 접속처가 원장의 그 서버가 아니다(`records.isServerOf`) · 그 vCenter 번호가 다른 vCenter 를 가리킨다(`targets.execNow`)
  'other-path-open': '같은 서버의 다른 통로로 보낸 변경의 결과를 아직 모름 — 그 서버를 먼저 검증하고 나서 다시 점검하거나 다시 대기로 돌리세요',
  'other-server': '이 회차를 만든 뒤 등록이 다른 서버를 가리키게 됨 — 접속 주소가 바뀌었거나, 그 주소의 iDRAC 이 알려 준 서비스 태그가 바뀌었거나(다른 장비), 주소는 같아도 법인과 실행하는 엣지가 함께 바뀌었습니다. 원장의 비밀번호가 그 서버의 것인지 알 수 없어 보내지 않았습니다. 이 회차를 닫은 뒤 새 회차를 만드세요',
  'reg-gone': '이 회차를 만든 뒤 등록이 지워짐 — 지금 등록에 없는 서버에는 보내지 않습니다. 계속 바꾸려면 서버를 다시 등록하고 새 회차를 만드세요',
  // v3.141(재현 `pwrotateHunt3123f`): 엣지 회신이 사라졌거나 도는 중에 포탈이 다시 시작됐다 — 거부였을 수 있어 상한에 넣어 세고, 시도 창이 지날 때까지 접속하지 않는다
  'try-hold': '앞서 보낸 로그인 시도의 답을 받지 못함 — 계정이 잠기지 않게 시도 창이 지난 뒤 다시 점검하세요',
  'no-candidate': '넣을 후보가 없음',
  timeout: '시한 초과',
  network: '접속 실패',
  hostkey: '호스트 키 · 장비 인증서를 신뢰할 수 없음',
  // SSH 서버가 비밀번호를 받기 **전에** 로그인을 받아 줬다(none 수락 · 질문 없는 keyboard-interactive) — 넣은 값이 맞다는 근거가 아니다(chSsh.js). 숫자 · 백틱을 박지 않는다
  //   19회차 PN-M1: 세션 안의 su 가 비밀번호를 읽지 않고 받아 준 것(빈 비밀번호 + nullok · pam_wheel trust — linux.js trySu)도 같은 사유다
  'pw-unasked': '서버가 비밀번호를 묻지 않고 로그인이나 su 를 받아 줌(빈 비밀번호 허용 · 질문 없는 PAM) — 값이 맞는지 확인할 수 없어 쓰지 않았습니다. sshd 와 PAM 설정을 확인하세요',
  lockout: '계정 잠금 표지',
  // v3.141 ⑥: vCenter 쪽에서 막힌 것 — 서버의 계정 문제가 아니고, 후보 값은 서버로 나가지 않았다(예전에는 전부 '접속 실패' 였고 넣은 값으로 세어 그 VM 의 시도 창을 썼다)
  'vc-login': 'vCenter 에 로그인하지 못함 — vCenter 등록 · 계정 · 인증서 · 접속을 확인하세요',
  'vc-permission': 'vCenter 계정에 이 작업(게스트 작업 · 호스트 로컬 계정 관리)의 권한이 없음',
  'guest-ops-off': 'VMware Tools 가 게스트 작업을 받지 않음 — Tools 의 설정 · 판본을 확인하세요',
  'target-gone': 'vCenter 에 이 VM · 호스트가 없음(지워졌거나 옮겨짐)',
  // v3.141(chEsxi.js otherVcenter): 등록의 주소를 다른 vCenter 로 고치면 같은 번호(moref)가 다른 VM · 호스트를 가리킨다
  'other-vcenter': '접속한 vCenter 가 회차를 만들 때의 vCenter 와 다름 — 번호가 같은 다른 서버일 수 있어 그 vCenter 의 서버에는 아무것도 보내지 않습니다. vCenter 등록을 확인하세요',
  'edge-unknown': '법인 엣지가 가져간 뒤 결과를 보내지 않음',
  'edge-notsent': '법인 엣지가 가져가지 않음',
  'policy-reject': '서버가 새 값을 거절(비밀번호 정책)',
  'change-error': '변경 명령 오류',
  'partial-left': '일부 계정만 바뀜 — 다시 대기로 돌리면 남은 계정만 바꿉니다',
  'account-locked': '잠긴 계정 — 바꾸지 않음(바꾸면 잠금이 풀린다)',
  'nologin-hash': '로그인할 수 없는 계정(nologin 셸) — 로그인 대신 새 값의 해시가 shadow 와 같은 것으로 확인',
  'nologin-changed': '로그인할 수 없는 계정(nologin 셸) — 값은 확인하지 못함 · 변경 명령 성공과 shadow 해시가 바뀐 것으로 판정',
  'hash-changed': '값은 확인하지 못함 · 변경 명령 성공과 shadow 해시가 바뀐 것으로 판정',
  'su-unasked-hash-differ': '그 계정으로의 su 가 비밀번호를 묻지 않아 shadow 해시로 대조했으나 새 값과 다름 — 바뀌지 않았거나 승격 확인이 어긋났을 수 있어 바꾼 것으로도 되돌릴 것으로도 보지 않았습니다. 서버에서 그 계정의 비밀번호를 확인하세요',
  'su-unasked-hash': '그 계정으로의 su 가 비밀번호를 묻지 않아(빈 비밀번호 허용 · pam_wheel trust 등) 로그인 대신 새 값의 해시가 shadow 와 같은 것으로 확인 — su 의 PAM 설정을 확인하세요',
  'edge-after-go': '법인 엣지가 시작 승인 뒤 시작하지 않았다고 알림 — 다음 변경 전에 검증하세요',   // v3.118 점검 한계11 — 승인이 나간 뒤라 '보내지 않음' 으로 단정하지 않는다
  // v3.118 3차 T3 — 검증의 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증을 보내지 않고 기다린다(고정 문구 · 주기 · 상한 숫자를 박지 않는다 · 자동으로 다시 넣지 않는다)
  'via-rejected': '로그인 계정의 값이 이 서버에서 거부되어 검증을 보내지 않고 기다림 — 그 계정의 값을 확인하세요 · 시도 창이 지난 뒤 검증을 누르면 한 번 다시 시도합니다',
  // v3.141(재현 `pwrotateHunt3123d`) — 회신이 앞뒤가 맞지 않으면 어느 쪽도 믿지 않는다(변경됨도 미변경도 아니다 — 검증이 확정한다)
  'result-conflict': '받은 결과의 내용이 서로 맞지 않음 — 검증으로 확인하세요',
  'precheck-conflict': '점검 결과의 내용이 서로 맞지 않음(보내지 않은 계정으로 로그인됐다고 답함) — 다시 점검하세요',
  'partial-closed': '일부 계정만 바뀜 — 회차를 닫으며 남은 계정의 새 값을 거뒀습니다. 같은 작전으로 새 회차를 만들면 남은 계정만 바꿉니다',
  // v3.141 반증 C-6: 로그인 계정을 거쳐야 확인할 수 있는데 그 계정의 맞는 값을 모른다 — 직접 로그인이 막힌 계정(root)에 값을 넣어 보지 않는다(재현: 재검증이 root 직접 로그인을 5번 시도)
  'no-via': '거쳐 들어갈 로그인 계정의 값을 몰라 확인하지 못함 — 새 값은 원장에 있습니다. 서버에서 직접 확인하세요',
  // 17회차(사용자 결정 P-1 — acctHold.js): 게스트 작업 · SSH 로그온 전에 OS 보안 게스트 계정 장부가 그 계정(이름 · 값)을 끊었거나 식히는 중이면 보내지 않는다 —
  //   시도가 아니다(시도 기록 · 거부 셈에 들지 않음 · '후보 불일치' 가 아니다). 숫자 · 백틱을 박지 않는다(풀리는 시각은 대상 메모에).
  'acct-held': 'OS 보안 게스트 계정 장부가 그 계정(이름과 값)을 계정 잠금 방지로 멈춘 동안이라 로그인을 보내지 않음 — 시도로 세지 않았습니다, 끊긴 값은 식힘이 지난 뒤 실행마다 한 번 시도하고(통하면 풀림) 식힘, vCenter 멈춤은 시각이 지나면 풀립니다(갈래와 시각은 대상 메모), 그 뒤 다시 대기로 돌리거나 검증을 다시 돌리세요',
  'verify-reject': '새 값으로 인증 거부',
  'verify-unknown': '새 값을 확인하지 못함(맞는지 거부인지 가리지 못함) — 검증을 다시 돌리세요',   // v3.116 점검 C3: 예전에는 '접속 실패' 로 찍혔다
  'old-unknown': '이전 값을 몰라 되돌릴 수 없음',
  'plan-missing': '변경 예정 값을 읽지 못함',
  window: '허용 시간 창 밖',
  breaker: '차단기가 멈춤',
  manual: '사람이 미변경으로 정리',
  internal: '내부 오류',
});
export const reasonText = (code) => REASONS[code] || '';
/** 통로가 '회차의 그 서버가 아니다' 라고 답한 사유 — 아무것도 보내지 않았다. 검증도 이 둘은 까닭을 싣는다(엔진 → 정제 → 대상 줄): '검증 대기' 만으로는 vCenter 등록을 고쳐야 풀린다는 것을 알 수 없다. */
export const WRONG_SERVER = new Set(['other-vcenter', 'target-gone']);
/**
 * '바꿀 수 없다' 고 **확정한** 건너뜀 사유 — 이 사유로 빠진 계정은 '남은 계정' 이 아니다(못 읽음 unknown-local 은 넣지 않는다 — 모름은 끝난 것이 아니다).
 * 쓰는 곳: 같은 작전에서 끝난 서버인지(`ops.campaignDone`) · 변경 결과의 확정(`outcome.settleChange`) · 결과 반영(`runner.applyChange`).
 */
export const SETTLED_SKIP = new Set(['account-missing', 'directory-account', 'account-locked']);

/**
 * 로그인 시도 결과(통로가 돌려주는 값). 아래 넷은 값이 틀렸다는 뜻이 아니다 —
 *  no-password = 서버가 비밀번호 방식을 받지 않아 보내지 않았다 ·
 *  more-auth = 서버가 비밀번호 밖의 인증(2단계)을 요구한다. 보낸 뒤 서버가 그 값이 맞다고 밝힌 때(RFC 4252 의 partial success)는 통로가 `accepted` 를, 첫 대화가 코드를 함께 물어 아무것도 보내지 않은 때는
 *    `sent: false` 를 함께 준다(19회차 결정 ③ · chSsh) — 러너와 비용 표는 **보낸** more-auth 만 맞은 값으로 읽는다 ·
 *  held = 보내지 않음(게스트 계정 장부가 그 계정 키를 막음 — 시도가 아니다 · 17회차 P-1) ·
 *  pw-unasked = 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(SSH — 보내지 않았다). 값이 맞다는 근거도 틀렸다는 근거도 아니고 그 세션은 쓰지 않는다(chSsh.js). 세션 안의 su 가 비밀번호를 읽지 않고
 *    받아 준 것도 같다(linux.js trySu — 19회차 PN-M1).
 */
export const LOGIN = Object.freeze(['ok', 'reject', 'unreachable', 'timeout', 'hostkey', 'lockout', 'no-password', 'more-auth', 'pw-unasked', 'error', 'held']);

/**
 * 값을 넣었는데 맞는지 답을 받지 못한 끝(시한 · 도중에 끊김 · 잠금 표지 · 다른 확인을 더 요구함 · 가리지 못함) — 서버에 실패 하나로 쌓였을 수 있어 시도 상한에 넣어 센다(engine.js · holds.js).
 * 'unreachable'(연결 전) · 'hostkey'(값을 보내기 전) · 'no-password' 는 넣지 않은 것이다. 통로가 보냈는지(`sent`)를 알려 주면 그것이 먼저다.
 */
export const UNANSWERED_LOGIN = new Set(['timeout', 'error', 'lockout', 'more-auth', 'unknown']);
/** 그 가운데 답은 왔는데 **값에 대한 말이 아닌** 것(계정이 잠김 · 비밀번호 밖의 확인을 더 요구함). 실패로는 세되 후보의 차례를 바꾸는 근거로 쓰지 않는다 — 다른 값을 넣어도 같은 답이다(holds.js 의 'told'). */
export const TOLD_LOGIN = new Set(['lockout', 'more-auth']);

/**
 * 통로 오류를 로그인 결과로 분류한다(순수 — 통로마다 판정 함수를 넘긴다).
 * ⚠ 'reject' 는 **인증 거부가 분명할 때만**. 모르는 오류는 'error'(= 닿지 못함 쪽)로 보낸다 — 거부로 넘겨짚으면
 *   시도 예산을 헛되이 쓰고, 검증 단계에서는 정상 변경을 되돌린다.
 */
export function classifyLoginError(e, { isAuth = () => false, isHostKey = () => false } = {}) {
  if (!e) return 'error';
  if (isHostKey(e)) return 'hostkey';
  // 길이를 먼저 자른다(외부 오류 문구에 정규식을 무제한으로 돌리지 않는다). fetch 는 ‘fetch failed’ 로만 말하고 까닭을 cause 에 둔다 — 안 보면 답 없이 끊긴 것이 ‘모르는 오류’ 가 된다
  const msg = [e.message || (typeof e === 'string' ? e : ''), e.cause?.code, e.cause?.message].map((x) => (typeof x === 'string' ? x.slice(0, 600) : '')).filter(Boolean).join(' ');
  if (/account (is )?locked|locked out|ERROR_ACCOUNT_LOCKED|pam_faillock|too many (authentication )?failures|계정이 잠|RAC0212/i.test(msg)) return 'lockout';
  if (isAuth(e)) return 'reject';
  if (e.name === 'AbortError' || /abort|타임아웃|시한 초과|timed? ?out|ETIMEDOUT/i.test(msg)) return 'timeout';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|ECONNRESET|EAI_AGAIN|closed|닫혔|끊/i.test(msg)) return 'unreachable';
  return 'error';
}

/** 검증 로그인 결과 → 대상 상태. reject 만 '확인 필요'. */
export function verifyState(login) {
  if (login === 'ok') return 'changed';
  if (login === 'reject') return 'check';
  return 'verify-pending';
}

/**
 * 로그인 탐색이 끝난 뒤(한 번도 못 들어감) 상태.
 * held = 장부가 막아 보내지 않은 후보 수(17회차 P-1) — 하나라도 있으면 '닿지 못함'(시도하지 않은 후보가 남았다 · 거부가 함께 있어도 '후보 불일치' 로 단정하지 않는다).
 */
export function discoveryState({ rejects = 0, last = '', held = 0 } = {}) {
  if (held > 0) return 'unreachable';
  if (rejects > 0 && (last === 'reject' || last === 'budget' || last === 'no-candidate')) return 'mismatch';
  if (last === 'no-candidate' || last === 'budget') return 'mismatch';
  return 'unreachable';
}

/* ── 계정 이름 ─────────────────────────────────────────────────────────── */

/**
 * 계정 이름의 **대조 열쇠**(순수 · v3.141 — 재현 `pwrotateHunt3123a` W1~W3). Windows 는 계정 이름의 대소문자를 가리지 않는다(Administrator = administrator).
 *   글자 그대로 견주면 ① 원장에 'Administrator' 로 남은 현재 값을 'administrator' 로 적은 다음 회차가 찾지 못해 옛 후보만 넣고(불일치 · 거부가 쌓임)
 *   ② 같은 (계정, 값)을 이름만 바꿔 다시 넣어 시도 상한 산수가 틀어진다. Linux · 장비 계정은 가린다(admin 과 Admin 은 다른 계정이다).
 */
export const accountKey = (family, name) => (family === 'windows' ? String(name ?? '').toLowerCase() : String(name ?? ''));
/** 이름 목록의 중복 제거(순수) — 앞의 것이 남는다. `spell`(대조 열쇠 → 쓸 표기)이 있으면 그 표기로 바꾼다. */
export function uniqAccounts(family, names, spell = null) {
  const seen = new Set(); const out = [];
  for (const n of Array.isArray(names) ? names : []) { const k = accountKey(family, n); if (!k || seen.has(k)) continue; seen.add(k); out.push(spell?.get(k) || n); }
  return out;
}

/* ── 서버 종류 ─────────────────────────────────────────────────────────── */

/** vCenter 게스트 OS 이름 → 'windows' | 'linux' | null(모름 — Linux 로 넘겨짚지 않는다). ‘Oracle Linux’ 는 linux 글자로 잡힌다 — 'oracle' 만으로는 Oracle Solaris 가 Linux 가 된다(v3.116). */
export function osFamilyOf(guestOS) {
  const s = String(guestOS || '').trim();
  if (!s || /^unknown$/i.test(s) || /^other\b/i.test(s) && !/linux/i.test(s)) return null;
  if (/ms-?dos/i.test(s)) return null;   // v3.141 H24: 'Microsoft MS-DOS' 는 Windows 가 아니다(계정 · PowerShell 이 없다)
  if (/windows|microsoft/i.test(s)) return 'windows';
  // vSphere guestFullName 에 'Linux' 글자가 없는 배포판(v3.141: Novell Open Enterprise Server · Pardus · FusionOS) — 확실한 것만 더한다
  if (/linux|red ?hat|rhel|centos|rocky|alma|ubuntu|debian|suse|sles|fedora|photon|amazon|kylin|asianux|coreos|open enterprise server|pardus|fusionos/i.test(s)) return 'linux';
  return null;
}

/* ── 로그인 정보 종합(⑦) 분류 ──────────────────────────────────────────── */

export const SURVEY_CLASS = Object.freeze(['root-direct', 'admin-escalate', 'custom-escalate', 'no-escalation', 'win-admin', 'win-not-admin', 'no-login', 'unknown']);
export const SURVEY_LABEL = Object.freeze({
  'root-direct': 'root 직접', 'admin-escalate': 'admin → 승격', 'custom-escalate': '입력 계정 → 승격', 'no-escalation': '들어갔으나 승격 불가',
  'win-admin': '관리자로 로그인', 'win-not-admin': '로그인되나 관리자 아님', 'no-login': '로그인 안 됨', unknown: '모름(닿지 못함 · 확인 못 함)',
});
export const ESCALATIONS = Object.freeze(['none', 'root', 'sudo-nopasswd', 'sudo', 'su']);
export const ESCALATION_LABEL = Object.freeze({ none: '없음', root: '필요 없음(root)', 'sudo-nopasswd': 'sudo(비밀번호 없이)', sudo: 'sudo(그 계정 비밀번호)', su: 'su(root 비밀번호)' });

/**
 * 점검 결과 한 건 → 분류.
 * @param {{family:'linux'|'windows', login:string, account?:string, escalation?:string, isAdmin?:boolean|null}} r
 */
export function surveyClass(r = {}) {
  if (r.login === 'reject' || r.login === 'mismatch') return 'no-login';
  if (r.login !== 'ok') return 'unknown';
  if (r.family === 'windows') return r.isAdmin === true ? 'win-admin' : r.isAdmin === false ? 'win-not-admin' : 'unknown';
  if (r.escalation === 'root') return 'root-direct';
  if (r.escalation === 'sudo-nopasswd' || r.escalation === 'sudo' || r.escalation === 'su') return String(r.account || '').toLowerCase() === 'admin' ? 'admin-escalate' : 'custom-escalate';
  if (r.escalation === 'none') return 'no-escalation';
  return 'unknown';
}
/** 변경 대상이 될 수 있는 분류인가. */
export const surveyChangeable = (cls) => cls === 'root-direct' || cls === 'admin-escalate' || cls === 'custom-escalate' || cls === 'win-admin';

/* ── 요약 ──────────────────────────────────────────────────────────────── */

/** 상태별 대수 — 모르는 상태 값은 버리지 않고 'other' 에 센다(조용히 사라지지 않게). */
export function summarize(rows = []) {
  const by = {}; for (const s of STATES) by[s] = 0; by.other = 0;
  // 행마다 n(묶음 수)을 줄 수 있다 — 회차 목록은 SQL 로 묶어 센 결과를 넘긴다(대상 전량을 읽지 않는다).
  let total = 0;
  for (const r of rows) { const s = r?.state; const w = Number.isInteger(r?.n) && r.n >= 0 ? r.n : 1; total += w; if (Object.prototype.hasOwnProperty.call(by, s) && s !== 'other') by[s] += w; else by.other += w; }
  const done = by.changed + by.skipped;
  const attention = ATTENTION.reduce((n, s) => n + by[s], 0);
  const untouched = by.pending + by.unreachable + by.excluded;
  return { total, by, done, attention, untouched, active: by.running };
}

/** 단계(wave) 하나가 끝났는가 — 전부 끝 상태(M4). */
export const waveDone = (rows = []) => rows.every((r) => TERMINAL.has(r.state));

/** 차단기가 실패로도 성공으로도 세지 않는 상태 — 닿지 못함 · 제외 · 건너뜀 · **결과 모름 · 검증 대기**(v3.141 — 재현 r08: 확인된 성공이 한 대도 없는데 결과 모름이 '성공' 쪽으로 세어져 단계 끝까지 멈추지 않았다). */
export const BREAKER_SKIP = new Set(['unreachable', 'excluded', 'skipped', 'sent', 'verify-pending']);
/**
 * 차단기(§안정성 11) — 연속 실패 · 같은 원인 누적 · 실패율. 닿지 못함 · 결과 모름 · 검증 대기는 실패로 세지 않고 **과반이면** 따로 멈춘다(통로 · 망 문제로 본다).
 * `runner.breakerVerdictAgg`(집계 입력)와 같은 판정이다 — 기준을 바꿀 때는 두 곳을 함께 바꿀 것(시험 `pwrotateLeft3940a` 가 무작위 입력으로 대조한다).
 * @param {Array<{state:string, reason?:string}>} recent 처리 순서대로(오래된 것 → 최신)
 * @param {{consecutive?:number, sameReason?:number, minSample?:number, failPct?:number, pendingOk?:boolean}} [set] pendingOk = 검증 대기를 사람이 살펴보고 이어 했다 — 과반에 넣지 않는다
 */
export function breakerVerdict(recent = [], { consecutive = 3, sameReason = 5, minSample = 10, failPct = 30, pendingOk = false } = {}) {
  const bad = (r) => r.state === 'check' || r.state === 'reverted' || r.state === 'failed' || r.state === 'mismatch';
  const counted = recent.filter((r) => !BREAKER_SKIP.has(r.state));
  let run = 0;
  for (let i = counted.length - 1; i >= 0 && bad(counted[i]); i--) run += 1;
  if (run >= consecutive) return { trip: true, why: 'consecutive', n: run };
  const byReason = new Map();
  for (const r of counted) if (bad(r) && r.reason) byReason.set(r.reason, (byReason.get(r.reason) || 0) + 1);
  for (const [reason, n] of byReason) if (n >= sameReason) return { trip: true, why: 'same-reason', reason, n };
  const fails = counted.filter(bad).length;
  if (counted.length >= minSample && (fails * 100) / counted.length > failPct) return { trip: true, why: 'rate', n: fails, of: counted.length };
  // 닿지 못함 · 결과 모름 · 검증 대기가 절반을 넘으면(통로 · 망 문제) 실패는 아니지만 멈춰서 알린다.
  const n = (s) => recent.filter((r) => r.state === s).length;
  const unreach = n('unreachable'); const unknown = n('sent'); const waiting = n('verify-pending'); const dark = unreach + unknown + (pendingOk ? 0 : waiting);
  if (recent.length >= minSample && dark * 2 > recent.length) return { trip: true, why: 'unreachable', n: dark, of: recent.length, unreach, unknown, waiting };
  return { trip: false };
}

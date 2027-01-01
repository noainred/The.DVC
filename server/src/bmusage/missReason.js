/**
 * bmusage/missReason.js — 수집 결과(OS · iDRAC) → **못 읽은 사유 code**(순수 · 코어 하나).
 *   5단계 집중 모니터링(분 결측 사유)과 6단계 수집 건강(주기 실패 사유)이 같은 함수를 쓴다(두 벌 금지 — focus/run.js 에서 옮겼다).
 *   code 는 FOCUS_MISS 와 같은 열거(웹 문구 표 1:1) — 경로가 없으면 'no-path'(결측이 아니다 · 호출부가 그렇게 다룬다) · 읽었으면 ''.
 */
import { isAuthFailureText, isPeerRejectText } from '../util/authGuard.js';

/** OS 결과 → 사유(없으면 ''). authStopped(주기 수집이 인증 정지로 시도하지 않음)는 'auth-stopped'. */
export function osMissOf(os) {
  if (!os) return 'no-path';
  if (os.ok) return '';
  if (os.authStopped) return 'auth-stopped';
  // v3.9.0(점검 B-8): 접속 전에 자격 해석이 막았다(키 사용 중지 · 폴더 · 허용 기능 · 퇴역 · 바꿔치기 · 저장소 못 읽음) — 접속 오류(ssh-error)가 아니라 ‘설정 때문에 시도 안 함’.
  // 재확인 N4: 집중 모니터링 분마다 다시 해석이 등록 꺼짐 · 엣지 지정으로 막은 것은 그 사유 그대로(대상 해석과 같은 code — 키 · 계정 설정이 아니다).
  if (os.authErrorCode === 'os-disabled' || os.authErrorCode === 'os-edge') return os.authErrorCode;
  // 3회차 F3: 계정 탐침 문이 보내지 않은 것은 키 · 계정 설정 문제가 아니다 — 계정 정지는 인증 정지(서버별 정지와 같은 깃발 · 알림) ·
  //   망 끊김 추정 건너뜀은 접속 불가 · 송신 뒤 판정 모름 보류는 시한(예전: 셋 다 cred-config ‘키 설정 확인’ — 원인이 망인데 키를 보라고 했다)
  if (os.authErrorCode === 'account-stopped' || os.authErrorCode === 'account-refused-here') return 'auth-stopped';   // refused-here: 이 서버만 그 계정을 거부해 멈췄다 — 서버별 인증 정지와 같은 뜻
  // 4회차 F4-1 · F4-2(재현): 3회차의 unreachable(‘iDRAC 미도달’ · ‘응답 없음’) · timeout(‘SSH 시한 초과 · 집중 모니터링 후보’)은 접속 0회 서버를 실패로 단정했다 —
  //   탐침 문이 보내지 않은 것은 전용 code(gate-held — ‘같은 계정 탐침 문이 이번엔 보내지 않음’)
  if (os.authErrorCode === 'account-probe-unreached' || os.authErrorCode === 'account-login-unknown' || os.authErrorCode === 'account-moved') return 'gate-held';   // account-moved: 접속 계정 · 비밀번호가 그 사이 바뀌어 이번 주기만 건너뜀(다음 주기에 지금 계정으로)
  // 점검 3회차 R3S-2: 서버 단독 비밀번호 일괄 문(sshaccess/credGate.js)이 보내지 않은 것도 같은 code — 접속 0회(키 · 계정 설정 문제가 아니다 · 서버별 인증 정지도 아니다)
  if (os.authErrorCode === 'same-cred-rejected' || os.authErrorCode === 'same-cred-unreached') return 'gate-held';
  if (os.authErrorCode) return 'cred-config';
  const e = String(os.error || '');
  if (os.busy) return 'pool-busy';
  // 1회차 점검 D5(a): 수집 명령 exec 자체가 실패(osSsh execError) — 시한이면 timeout · 채널 오류는 ssh-error · 출력 상한은 error(OS 종류 문제가 아니다).
  if (os.execError === 'timeout') return 'timeout';
  if (os.execError === 'channel') return 'ssh-error';
  if (os.execError) return 'error';
  if (os.noPwLogin === true) return 'no-password-login';   // 서버가 비밀번호 로그인을 받지 않는다(osSsh 의 표지) — 망 · 포트 문제가 아니다(8E-6 — 예전에는 ssh-error ‘포트 · 방화벽 확인’)
  if (isPeerRejectText(e)) return 'host-key';
  if (os.authFailed === true || isAuthFailureText(e)) return 'auth';   // 표지 — 글로는 거부로 읽히지 않는 거부(osSsh · 8E-3)
  if (/시한 초과|timeout|타임아웃/i.test(e)) return 'timeout';
  if (/어느 형식으로도|Linux/i.test(e)) return 'not-linux';
  return 'ssh-error';
}
/**
 * iDRAC 텔레메트리 결과 → 사유(없으면 '').
 *   1회차 점검 D5(b): 예전에는 아래 셋이 모두 'unreachable'(‘iDRAC 미도달 — 네트워크 · 서비스 확인’)이었다 — 조치가 다르다.
 *     'forbidden'      — 403(인증은 통했고 그 리포트가 허락되지 않음: 라이선스 · 계정 권한 — redfish.js redfishFailKind 가 auth 와 따로 둔 값)
 *     'ids-unmatched'  — 리포트는 왔는데 아는 메트릭 id 가 없다(상세의 응답 id 목록이 근거)
 *     'cert-untrusted' — 장비 인증서를 신뢰하지 않아 연결을 끊었다(장비 신뢰 — PEER_REJECT_MARKERS)
 */
export function idracMissOf(idr) {
  if (!idr) return 'no-path';
  if (idr.ok) return '';
  if (idr.busy) return 'pool-busy';
  if (idr.kind === 'auth') return 'auth';
  if (idr.kind === 'auth-stopped') return 'auth-stopped';
  if (idr.kind === 'timeout') return 'timeout';
  if (idr.kind === 'no-telemetry' || idr.kind === 'empty-report') return 'no-telemetry';
  if (idr.kind === 'forbidden') return 'forbidden';
  if (idr.kind === 'ids-unmatched') return 'ids-unmatched';
  if (isPeerRejectText(String(idr.error || ''))) return 'cert-untrusted';
  return 'unreachable';
}

/**
 * central/verifiedEvidence.js — 엣지 이름의 '검증된 근거' 를 내리는 한 곳(v3.130.1 반증 2차).
 *
 * 데이터 흐름 지도 · 통신 지도 · 3단 지도는 **개별 토큰으로 확인된 근거가 하나라도 있으면 그것만으로** 판정한다
 * (공유 토큰이 이름을 주장해 산 엣지를 '실패' 로, 죽은 엣지를 '정상' 으로 바꾸지 못하게 — `docs/rules/edge.md`).
 * 그 규칙의 뒷면: 개별 토큰을 **회수**한 뒤에도 옛 검증 기록이 남아 있으면, 공유 토큰으로 내려가 멀쩡히 통신하는 엣지가
 * 중앙 재시작 전까지 '낡음' 으로 보인다(재현 — 연결 2개 모두 '낡음 · 마지막 30분 전', 실제로는 1분 간격 통신).
 * 토큰이 없어진 이름에는 '확인된 근거' 가 더 이상 없다 — 회수 때 세 기록기의 검증 표지를 내려 그 이름의 기록 전체를 미검증 근거로 돌린다.
 *
 * ── 불변: 검증 표지는 **지금 개별 토큰이 있는 이름에만** 선다(반증 3차) ──
 *  · 내리는 곳은 회수 함수 하나(`agentTokens.js revokeAgentToken`) — 호출부(관리자 라우트 · 자동 적용 작업의 발급 취소)마다 부르지 않는다.
 *  · 세우는 곳은 기록 이름 판정 하나(`routes/central.js centralRecordAgent`) — 응답 끝에서 그 이름에 토큰이 아직 있는지 다시 본다
 *    (요청은 시작할 때 인증한다 — 회수 뒤에 끝난 요청 하나가 표지를 되살리면 위의 '낡음' 으로 굳는 일이 다시 생긴다).
 *  남는 한계: 회수 → **재발급**을 거치면 회수 전의 확인된 실패는 미검증 근거가 되어, 새 토큰의 첫 확인된 요청 뒤에는 '판정 제외' 로 밝혀질 뿐 카드에서 빠진다
 *   (그 경로를 새 토큰으로 다시 부를 때까지 — 주기 경로는 한 주기 안에 다시 실패로 선다). 표지를 내리는 방식의 귀결이다.
 *
 * ⚠ 기록(횟수 · 시각 · 사유)은 지우지 않는다 — 토큰이 회수돼 요청이 막힌 엣지는 옛 기록이 시간이 지나며 '낡음' 이 되어야 한다
 *   (지우면 '기록 없음' 회색이 되어 끊긴 사실이 가려진다).
 * ⚠ 재발급(같은 이름에 새 토큰)은 부르지 않는다 — 그 이름의 검증은 이어진다.
 */
import { forgetVerifiedIngest } from './ingestStats.js';
import { forgetVerifiedPulls } from './pullStats.js';
import { forgetVerifiedRejects } from './ingestReject.js';

/** @returns {{ingest:boolean, pulls:boolean, rejects:boolean}} 표지를 내린 기록기 */
export function forgetVerifiedEvidence(agent) {
  const name = typeof agent === 'string' ? agent : '';
  if (!name) return { ingest: false, pulls: false, rejects: false };
  return { ingest: forgetVerifiedIngest(name), pulls: forgetVerifiedPulls(name), rejects: forgetVerifiedRejects(name) };
}

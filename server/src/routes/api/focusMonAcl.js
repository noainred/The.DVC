/**
 * routes/api/focusMonAcl.js — 서버 집중 모니터링 **그룹별 쓰기 권한**의 라우트 쪽 연결(v3.59.0 묶음 C ⑨). 판정은 `focusmon/groupAcl.js groupWriteIssue` 하나.
 *  · 등록부 쓰기 함수에는 `aclGate(req)` 를 넘긴다(실제로 바뀌는 대상은 등록부가 정한다 — 노드 옮기기 · CSV 의 고르기 규칙을 두 벌 두지 않는다).
 *  · 등록부를 바꾸지 않는 서버 조작(수집 시작 · 더하기 · 빼기 · 끝 · 연장 · 연결 시험 · 다시 연결 · 일괄 시험 · 사건 적기/지우기 · 디스크 점검 실행)은 `aclDenied` 로 먼저 본다.
 *  · 설정 소유자 등급(`settingsOwnerGradeDenial` — 소유자 ∧ 전체 범위)은 늘 통과한다(목록을 고치는 쪽 · 모두 잠기는 사고의 복구 길).
 */
import * as registry from '../../focusmon/registry.js';
import { groupWriteIssue } from '../../focusmon/groupAcl.js';
import { settingsOwnerGradeDenial } from '../admin/shared.js';

export const isOwnerTierReq = (req) => !settingsOwnerGradeDenial(req);

/** 이 요청의 판정 함수 — q = { targets, moveTo?, removeGroup? } → 막는 사유 | null. 목록 · 등급은 만들 때 한 번 읽는다. */
export function aclGate(req) {
  const username = String(req?.user?.username || '');
  const ownerTier = isOwnerTierReq(req);
  const acl = ownerTier ? {} : registry.groupAcl();
  return (q = {}) => groupWriteIssue({ username, ownerTier, acl, ...q });
}

/** 이 계정이 바꿀 수 없는 서버 id(화면 잠금 — 같은 기계 판정까지 서버가 한다). 소유자 등급이면 빈 목록. */
export function aclBlockedIds(req) {
  if (isOwnerTierReq(req)) return [];
  const gate = aclGate(req);
  return registry.aclTargetsOf(registry.listTargets()).filter((t) => gate({ targets: [t] })).map((t) => t.id);
}

/** 대상들을 바꾸는 서버 조작을 막았으면 403 을 보내고 true. targets 는 등록부(보이는) 대상 — group 칸을 본다. */
export function aclDenied(req, res, targets) {
  // 반증 acl-2: 같은 기계의 다른 항목(별칭)이 든 제한 그룹도 함께 본다 — 등록부가 별칭 그룹을 붙인다
  const d = aclGate(req)({ targets: registry.aclTargetsOf((Array.isArray(targets) ? targets : []).filter(Boolean)) });
  if (!d) return false;
  res.status(d.status || 403).json(d);
  return true;
}

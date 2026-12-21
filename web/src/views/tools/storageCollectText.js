/**
 * 스토리지 '수집' · '전체 새로고침' · '수정 저장' 결과 문구(순수 — v3.114).
 *
 * 사용자 신고(2026-12-21): 엣지 위임 아이실론의 비밀번호를 고쳐도 반영이 안 되고, '수집' 버튼을 눌러도 반응이 없었다.
 *   - 엣지 장비의 수집 API 는 202 `{ok:true, requested:true}` 로 '요청만 등록' 을 알렸는데 화면은 `r.ok` 만 보고 '수집 완료 — 갱신됨' 이라 썼다(거짓 성공).
 *   - 이제 서버가 엣지에 바로 전달한 결과를 문장(reason · edgeText · autoCollect.text)으로 주고, 화면은 그 문장을 그대로 보인다 —
 *     문구 판정을 화면에 한 벌 더 두지 않는다(판정 코어는 서버 central/storageRemote.js 하나).
 */

/** 장비 한 대 '수집' 결과 — 202 요청 등록(엣지)은 서버 사유를 그대로, 중앙 장비는 끝난 수집(실패했으면 그 사유). */
export function collectResultText(r, { done = '수집 완료 — 갱신됨' } = {}) {
  if (!r || typeof r !== 'object') return '수집 실패';
  if (r.requested) return String(r.reason || '재수집 요청을 등록했습니다 — 엣지가 수집하면 표에 반영됩니다.');
  // 수집은 끝났지만 장비 응답이 실패(주소 · 인증 등) — '완료 — 갱신됨' 이라고 하지 않는다(서버 사유 그대로)
  if (r.failed) return String(r.reason || '수집했지만 장비 응답이 실패했습니다');
  if (r.ok) return done;
  return String(r.reason || '수집 실패');
}

/** '전체 새로고침' 결과 — 중앙 재수집 + 엣지 문장(서버 edgeText). 옛 서버(edgeText 없음)는 예전 문구로. */
export function refreshAllText(r) {
  if (!r || typeof r !== 'object') return '새로고침 실패';
  if (!r.ok) return String(r.reason || '새로고침 실패');
  const res = r.result || {};
  let edgeText = '';
  if (r.edge) {
    edgeText = r.edgeText
      ? ` · ${r.edgeText}`
      : ` · 엣지 ${r.edge}대는 요청 등록 ${r.requested ?? 0}건${r.alreadyQueued ? `(이미 대기 ${r.alreadyQueued}건)` : ''} — 다음 설정 pull 때 수집·push`;
  }
  return res.skipped
    ? `이미 수집이 진행 중입니다 — 잠시 후 반영됩니다${edgeText}`
    : `중앙 ${r.central ?? 0}대 재수집 완료(성공 ${res.ok || 0}·실패 ${res.fail || 0})${edgeText}`;
}

/**
 * 장비 저장 결과 — 자격증명(비밀번호 · 주소 · 계정 · SSH 포트)을 바꾼 수정이면 서버가 바로 수집을 시작하고 그 문장을 준다(autoCollect).
 * 그 밖의 저장(새 등록 · 이름 · 법인만)은 null — 화면은 아무 말도 덧붙이지 않는다.
 */
export function savedCollectText(r) {
  const t = r && typeof r === 'object' ? r.autoCollect?.text : null;
  return t ? `저장했습니다 — ${String(t)}` : null;
}

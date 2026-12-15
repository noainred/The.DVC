/**
 * 13회차(사용자 결정 1 — GPU 게스트 수집도 포탈 전체 계정 장부): vCenter 진단 한 칸의 '계정 판정' 안내(순수).
 *
 * 폴러(server/src/gpu/poller.js)가 진단에 싣는 칸: acctSkippedVms(계정 판정으로 건너뛴 VM — 로그온하지 않음) ·
 * acctUnread(정지 기록을 못 읽어 건너뛴 VM — 인증 실패가 아니다) · vcAcctStopped(이 vCenter 만 멈춤) · acctCut(이 폴이 낸 계정 끊김).
 * 결과 행의 acctSkipped 는 '실패' 가 아니라 '건너뜀' 이다(시도하지 않음) — 실패 수에 넣지 않는다.
 * 못 읽은 값(null · 글자)은 0 이 아니다 — 수가 양수일 때만 말한다.
 */
const posInt = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null);

/** 결과 행이 계정 판정으로 건너뛴 행인가. */
export const isAcctSkipped = (r) => !!r && r.acctSkipped === true;

/** 실패 수(건너뜀은 빼고) · 건너뜀 수 — 결과 행 기준. */
export function resultCounts(results) {
  const all = Array.isArray(results) ? results : [];
  let fail = 0, skip = 0;
  for (const r of all) { if (!r || r.ok) continue; if (isAcctSkipped(r)) skip += 1; else fail += 1; }
  return { fail, skip };
}

/** 안내 문장 목록(BoldText — 백틱 없음). 말할 것이 없으면 빈 배열. */
export function gpuAcctLines(d) {
  if (!d || typeof d !== 'object') return [];
  const out = [];
  if (d.vcAcctStopped === true) {
    out.push('**같은 게스트 계정이 이 vCenter 의 서로 다른 VM 에서 거부돼 이 vCenter 의 수집을 멈췄습니다.** 같은 계정으로 계속 로그온하면 계정이 잠길 수 있어서입니다 — 멈춘 뒤 한 번 다시 시도하고, 그래도 거부되면 계정을 고친 뒤에 다시 시작합니다.');
  }
  const cut = Array.isArray(d.acctCut) ? d.acctCut.length : 0;
  if (cut > 0) {
    // 14회차: 장부를 쓰는 도구는 일곱(게스트 테스트 · 게스트 계정 추가가 더해짐) · 장부는 이 수집을 돌린 포탈(중앙 또는 그 엣지) 프로세스 안의 것(R14-L8 — 엣지가 보낸 진단에도 이 글이 뜬다)
    out.push('**같은 게스트 계정의 거부가 이어져 그 계정을 끊었습니다.** 계정 판정은 이 수집을 돌린 포탈(중앙 또는 그 엣지) 안에서 함께 씁니다 — 그 안에서 같은 계정을 쓰는 OS 보안 점검 · OS 판별 · 게스트 조사 · 심층 검색 · 게스트 테스트 · 게스트 계정 추가도 같은 판정을 따릅니다.');
  }
  const skip = posInt(d.acctSkippedVms);
  if (skip != null) {
    out.push(`계정 판정으로 VM ${skip}대의 수집을 건너뛰었습니다(로그온하지 않음 — 실패가 아닙니다). 사유는 아래 표의 그 VM 행에 있습니다.`);
  }
  const unread = posInt(d.acctUnread);
  if (unread != null) {
    out.push(`계정 정지 기록을 읽지 못해 VM ${unread}대는 이번 수집에서 건너뛰었습니다(인증 실패가 아닙니다 — 다음 수집이 다시 봅니다).`);
  }
  return out;
}

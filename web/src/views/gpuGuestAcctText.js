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

/**
 * 16회차(반증 W14-5): '실패한 VM만' 거르기 — 머리 표지(resultCounts)와 같은 판정이다. 계정 판정으로 건너뛴 행(로그온하지 않음)은 실패가 아니라 빼고,
 * 뺀 건너뜀 수를 함께 돌려준다(빈 표의 글이 '실패한 VM 없음' 뒤에 숨긴 행이 있다는 사실을 말한다).
 */
export function failOnlyRows(results) {
  const all = Array.isArray(results) ? results : [];
  const rows = all.filter((r) => r && !r.ok && !isAcctSkipped(r));
  return { rows, hiddenSkips: all.filter(isAcctSkipped).length };
}
/** 거른 표가 비었을 때의 글. */
export function failOnlyEmptyText(hiddenSkips) {
  const n = posInt(hiddenSkips);
  return n != null ? `실패한 VM 없음(계정 판정으로 건너뛴 ${n}대는 실패가 아니라 이 거르기에서 뺐습니다)` : '실패한 VM 없음';
}

/** 실패 수(건너뜀은 빼고) · 건너뜀 수 — 결과 행 기준. */
export function resultCounts(results) {
  const all = Array.isArray(results) ? results : [];
  let fail = 0, skip = 0;
  for (const r of all) { if (!r || r.ok) continue; if (isAcctSkipped(r)) skip += 1; else fail += 1; }
  return { fail, skip };
}

/**
 * 16회차(반증 W14-6): 결과 표가 행 상한에 닿았나 — 폴러가 vCenter 당 싣는 행에 상한이 있어(값은 API resultsCap) 그 뒤의 VM 은 표에 없다.
 *   capped — 표 행이 상한에 닿음(표에 없는 VM 이 있을 수 있다) · omitted — 중앙이 정제하며 뺀 행 수(알 때) ·
 *   skipMissing — 서버가 센 계정 판정 건너뜀(acctSkippedVms)이 표의 건너뜀 행보다 많음(그 VM 행은 표에 없다 — 확실).
 * @param {object} d 진단 한 칸 @param {{cap?: number|null}} [o]
 */
export function resultsView(d, { cap = null } = {}) {
  const all = Array.isArray(d?.results) ? d.results : [];
  const skipRows = all.filter(isAcctSkipped).length;
  const capN = posInt(cap);
  const omitted = posInt(d?.resultsOmitted);
  const skipTotal = posInt(d?.acctSkippedVms);
  return { rows: all.length, skipRows, cap: capN, omitted, capped: (capN != null && all.length >= capN) || omitted != null, skipMissing: skipTotal != null && skipTotal > skipRows };
}
/** 표가 잘렸을 수 있으면 그 사실 한 줄(BoldText) — 머리의 실패 · 건너뜀 수는 표에 실린 행 기준이다. 말할 것이 없으면 null. */
export function resultsCapLine(view) {
  if (!view || !(view.capped || view.skipMissing)) return null;
  const head = view.cap != null ? `결과 표는 vCenter 마다 앞 ${view.cap}건까지만 싣습니다` : '결과 표는 vCenter 마다 정해진 수까지만 싣습니다';
  const more = view.omitted != null ? ` — 표에 싣지 않은 결과가 ${view.omitted}건 있습니다` : ' — 이 vCenter 는 그 상한에 닿아 표에 없는 VM 이 있을 수 있습니다';
  return `${head}${more}(머리의 실패 · 건너뜀 수는 표에 실린 행 기준입니다).`;
}

/** 안내 문장 목록(BoldText — 백틱 없음). 말할 것이 없으면 빈 배열. view — resultsView(16회차 W14-6: 표가 잘렸으면 '그 VM 행에 있습니다' 라고 단정하지 않는다). */
export function gpuAcctLines(d, view = null) {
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
    const where = view?.skipMissing
      ? `아래 표에는 건너뜀 행이 ${view.skipRows}개만 있습니다(결과 표의 행 상한 — 나머지 VM 의 행은 표에 없습니다).`
      : view?.capped ? '사유는 아래 표에 보이는 그 VM 행에 있습니다(표에 없는 VM 은 결과 표의 행 상한 밖입니다).' : '사유는 아래 표의 그 VM 행에 있습니다.';
    out.push(`계정 판정으로 VM ${skip}대의 수집을 건너뛰었습니다(로그온하지 않음 — 실패가 아닙니다). ${where}`);
  }
  const unread = posInt(d.acctUnread);
  if (unread != null) {
    out.push(`계정 정지 기록을 읽지 못해 VM ${unread}대는 이번 수집에서 건너뛰었습니다(인증 실패가 아닙니다 — 다음 수집이 다시 봅니다).`);
  }
  return out;
}

/**
 * 16회차(반증 R15-L3): VM 단위 인증 실패 정지 안내. 예전 글 '같은 화면의 VM별 테스트는 막지 않습니다' 는 14회차부터 사실이 아니다 —
 *   VM별 테스트도 포탈 전체 계정 장부에 붙어, 같은 계정의 거부가 이어져 계정 판정이 그 계정을 끊었으면 끊긴 지 식힘(coolMin 분 — API 값) 안에는 로그온하지 않고 '건너뜀' 으로 답한다.
 * @param {object} d 진단 한 칸(authStoppedVms) @param {{coolMin?: number|null}} [o]
 */
export function gpuAuthStopLine(d, { coolMin = null } = {}) {
  const n = posInt(d?.authStoppedVms);
  if (n == null) return null;
  const cool = posInt(coolMin);
  const within = cool != null ? `끊긴 지 ${cool}분 안에는` : '끊긴 직후(식힘 동안)에는';
  return `**게스트 계정 인증 실패로 VM ${n}대의 주기 수집을 멈췄습니다.** 같은 계정으로 반복 로그인하면 계정이 잠기기 때문입니다. 설정 › GPU 게스트 수집에서 그 VM의 계정(비밀번호)을 고치면 자동으로 다시 시작합니다. `
    + `같은 화면의 VM별 테스트로 다시 확인할 수도 있습니다 — 저장된 계정으로 성공하면 정지가 풀립니다. 다만 같은 계정의 거부가 이어져 계정 판정이 그 계정을 끊었으면 ${within} 테스트도 로그온하지 않고 ‘건너뜀’ 으로 답하고, 그 뒤에는 누를 때마다 한 번만 시도합니다(거부되면 다시 끊깁니다).`;
}

/**
 * 16회차(반증 R15-L4): SSH 폴백 전용 기록(ssh|)이 있어 SSH 로 넘어가지 않은 행인가 — 폴러가 그 행의 오류에 싣는 글(server/src/gpu/poller.js SSH_HELD_TEXT)의 머리로 알아본다
 *   (서버 시험 ossecDbg16Rb 가 그 글과 이 판정을 대조한다 — 글이 바뀌면 시험이 깨진다).
 */
const SSH_HELD_RE = /SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다/;
export const isSshHeldRow = (r) => !!r && !r.ok && typeof r.error === 'string' && SSH_HELD_RE.test(r.error.slice(0, 2000));
/** SSH 로 넘어가지 않은 VM 이 있으면 푸는 길을 한 줄(BoldText) — sshd 만 고치면(계정 · 비밀번호는 그대로) 기록이 남는다. 없으면 null. */
export function sshHeldLine(results) {
  const all = Array.isArray(results) ? results : [];
  const n = all.filter(isSshHeldRow).length;
  if (!n) return null;
  return `**VM ${n}대는 SSH 로 넘어가지 않았습니다** — 게스트 작업(VMware Tools)은 계정을 받아들였는데 SSH 가 그 계정을 거부한 기록이 있어서입니다(그 VM 의 SSH 폴백만 멈춤 — 계정은 맞습니다). `
    + 'sshd 설정(허용 계정 · PAM)만 고치면 계정 · 비밀번호가 같아 기록이 그대로 남습니다 — 설정 › GPU 게스트 수집의 VM별 테스트에서 방식 ‘SSH 직접’ 으로 테스트해 성공하면 기록이 풀리고 다음 수집부터 SSH 로 넘어갑니다(계정 · 비밀번호를 바꿔도 풀립니다). '
    + 'Windows VM 은 ‘SSH 직접’ 이 auto 로 바뀌어 이 길이 없습니다 — 계정 · 비밀번호를 바꾸면 풀립니다.';
}

/**
 * 16회차(반증 R15-L6): GPU 게스트 테스트 실행 로그 한 줄의 색 갈래 — 'hdr' | 'skip' | 'info' | 'ok' | 'bad' | 'cmd' | ''.
 *   계정 판정으로 건너뛴 줄(⏭ · 그 행이 acctSkipped)은 실패 색이 아니다 — 예전 판정은 '건너뜀' 낱말을 실패로 칠했다.
 *   표지(⏭ · ℹ · ✗ · ✓)가 낱말보다 먼저다 — '✗ SSH 로 넘어가지 않음 … 성공하면 …' 이 '성공' 낱말로 성공 색이 되지 않게.
 */
export function testLogTone(line, { skip = false } = {}) {
  const s = String(line ?? '');
  if (s.startsWith('━━━')) return 'hdr';
  if (skip || s.includes('⏭')) return 'skip';
  if (s.includes('ℹ')) return 'info';
  if (/✗|❌/.test(s)) return 'bad';
  if (/✓|✅/.test(s)) return 'ok';
  if (/성공|준비 완료/.test(s)) return 'ok';
  if (/실패|타임아웃|오류/.test(s)) return 'bad';
  if (s.includes('명령:')) return 'cmd';
  return '';
}

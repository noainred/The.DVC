/**
 * v3.82(반증 S2) — VM 성능 트래킹 설정 저장 뒤 '데이터 파일 삭제' 안내(MetricsSettings 저장 문구의 접미사).
 *   dropped      : 지운 대상(대상에서 뺀 vCenter · 끈 전체 합계) — 용량을 회수했다.
 *   dropDeferred : 지우려 했지만 미룬 대상 — 확인하는 사이 그 파일이 다시 열렸다(수집 · 조회) 또는 체크포인트 워커의 답이 시한 안에 오지 않았다.
 *                  서버는 다음 저장 때 다시 지운다(routes/api/toolsCapacity.js). 예전에는 응답에 없어 '저장되었습니다' 만 보였다.
 *                  전체 합계는 미룬 표지가 있는 동안만 다시 지운다(다시 켜면 지우지 않는다).
 *   dropDeferredTimeout : dropDeferred 중 까닭이 '체크포인트 워커가 시한 안에 답하지 않음' 인 것(반증 R3 — 예전에는 모두 '다시 열려' 라고 말했다).
 *                  나머지는 '그 사이 다시 열림(수집 · 조회 중)'. 서버는 다음 저장이 실제로 다시 지울 것만 미룸으로 싣는다(반증 R2).
 *   dropRetryLost : 미뤘지만 다시 지울 표지를 남기지 못한 것(반증 4차 E1 — 전체 합계뿐: 디스크 쓰기 실패) — 다음 저장은 지우지 않으므로
 *                  '다음 저장 때 다시' 라고 말하지 않고 사용자가 할 일(켰다가 다시 끄기)을 말한다.
 * 값이 배열이 아니면 없는 것으로 본다(옛 서버 응답 · 실패 본문).
 */
const TOTAL = '(전체 합계)';   // 서버(routes/api/toolsCapacity.js)가 전체 합계에 붙이는 표시 이름

/** 'vCenter N개 · 전체 합계' 처럼 — 전체 합계는 vCenter 로 세지 않는다(반증 N1: '제외된 1개 vCenter' 로 잘못 말했다). 없으면 ''. */
function whatText(list) {
  const a = Array.isArray(list) ? list : [];
  const n = a.filter((x) => x !== TOTAL).length;
  const parts = [];
  if (n) parts.push(`제외된 vCenter ${n}개`);
  if (a.includes(TOTAL)) parts.push('전체 합계');
  return parts.join(' · ');
}

export function vmperfDropSuffix(r) {
  const done = whatText(r?.dropped);
  const deferred = Array.isArray(r?.dropDeferred) ? r.dropDeferred : [];
  const slow = new Set(Array.isArray(r?.dropDeferredTimeout) ? r.dropDeferredTimeout : []);
  const reopened = whatText(deferred.filter((x) => !slow.has(x)));
  const timedOut = whatText(deferred.filter((x) => slow.has(x)));
  const lost = whatText(r?.dropRetryLost);
  let s = '';
  if (done) s += ` ${done}의 데이터를 삭제해 용량을 회수했습니다.`;
  if (reopened) s += ` ${reopened}의 데이터는 그 사이 파일이 다시 열려(수집 · 조회 중) 아직 지우지 못했습니다 — 다음 저장 때 다시 지웁니다.`;
  if (timedOut) s += ` ${timedOut}의 데이터는 파일 연결이 닫혔는지 시한 안에 확인하지 못해 아직 지우지 못했습니다(디스크가 바쁠 때 날 수 있습니다) — 다음 저장 때 다시 지웁니다.`;
  if (lost) s += ` ${lost}의 데이터는 아직 지우지 못했고 다시 지울 표시도 남기지 못했습니다(디스크 쓰기 실패) — 전체 합계를 켜서 저장한 뒤 다시 끄고 저장하면 지웁니다.`;
  return s;
}
